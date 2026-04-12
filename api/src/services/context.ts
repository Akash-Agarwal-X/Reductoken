import { db } from "../db/postgres";
import { recallMemory, embed } from "./memory";
import { getCachedContext, setCachedContext } from "./cache";

// ─── get_context: The Killer Endpoint ─────────────────
// Returns the MINIMUM tokens needed for an agent to do its job.
// 
// Flow:
//   1. Check Redis cache
//   2. Get project summary (if exists)
//   3. Get relevant decisions
//   4. Hybrid recall of top-K memories
//   5. Compress into a working context
//   6. Track what was sent (session awareness)
//
// An agent that needs to "build the login page" gets ~500 tokens
// instead of re-reading 20 files (10,000+ tokens).

export interface ContextRequest {
  task: string;        // What the agent needs to do
  volumeId: string;    // Project memory space
  role?: string;       // Agent role (frontend, backend, devops, etc.)
  sessionId?: string;  // Track what this agent already knows
  maxTokens?: number;  // Budget limit (default: 2000)
}

export interface ContextResponse {
  context: string;           // The compressed working context
  sections: {
    projectSummary?: string;
    decisions: string[];
    relevantMemories: Array<{
      content: string;
      agent: string;
      score: number;
    }>;
    entities: Array<{
      name: string;
      type: string;
      mentions: number;
    }>;
    openQuestions: string[];
  };
  meta: {
    memoriesUsed: number;
    decisionsUsed: number;
    estimatedTokens: number;
    cached: boolean;
    volumeId: string;
  };
}

export async function getContext(req: ContextRequest): Promise<ContextResponse> {
  const { task, volumeId, role, maxTokens = 2000 } = req;

  // 1. Check cache
  const cached = await getCachedContext(volumeId, task, role);
  if (cached) {
    return { ...cached, meta: { ...cached.meta, cached: true } };
  }

  // 2. Get project summary (latest summary at project level)
  let projectSummary: string | undefined;
  try {
    const { rows } = await db.query(
      `SELECT summary_text FROM rt_summaries
       WHERE volume_id = $1 AND level = 'project'
       ORDER BY created_at DESC LIMIT 1`,
      [volumeId]
    );
    projectSummary = rows[0]?.summary_text;
  } catch {
    // Table might not exist yet
  }

  // If no project summary, generate one from memory stats
  if (!projectSummary) {
    const { rows } = await db.query(
      `SELECT COUNT(*) as count, COUNT(DISTINCT agent) as agents, 
              array_agg(DISTINCT agent) as agent_list
       FROM rt_memories WHERE volume_id = $1`,
      [volumeId]
    );
    if (rows[0]?.count > 0) {
      projectSummary = `Project "${volumeId}": ${rows[0].count} memories from ${rows[0].agents} agents (${rows[0].agent_list?.join(", ")})`;
    }
  }

  // 3. Get relevant decisions
  let decisions: string[] = [];
  try {
    const { rows } = await db.query(
      `SELECT decision, agent, status FROM rt_decisions
       WHERE volume_id = $1 AND status = 'active'
       ORDER BY created_at DESC LIMIT 10`,
      [volumeId]
    );
    decisions = rows.map((r: any) => `[${r.agent}] ${r.decision}`);
  } catch {
    // Table might not exist yet
  }

  // If we have a role, also search decisions semantically
  if (role && decisions.length < 5) {
    try {
      const vector = await embed(`${role} decisions`);
      const vectorStr = `[${vector.join(",")}]`;
      const { rows } = await db.query(
        `SELECT decision, agent, 1 - (embedding <=> $1::vector) AS score
         FROM rt_decisions
         WHERE volume_id = $2 AND status = 'active' AND embedding IS NOT NULL
         ORDER BY embedding <=> $1::vector LIMIT 5`,
        [vectorStr, volumeId]
      );
      const existing = new Set(decisions);
      for (const r of rows) {
        const d = `[${r.agent}] ${r.decision}`;
        if (!existing.has(d)) decisions.push(d);
      }
    } catch {
      // OK
    }
  }

  // 4. Hybrid recall — use task + role for better results
  const searchQuery = role ? `${role}: ${task}` : task;
  const recalled = await recallMemory({
    query: searchQuery,
    volumeId,
    limit: 12,
    reranked: true,
  });

  const relevantMemories = recalled.memories.map(m => ({
    content: m.content,
    agent: m.agent,
    score: m.score,
  }));

  // 5. Get related entities
  let entities: Array<{ name: string; type: string; mentions: number }> = [];
  try {
    const { rows } = await db.query(
      `SELECT e->>'name' as name, e->>'type' as type, COUNT(*) as mentions
       FROM rt_memories, jsonb_array_elements(entities) as e
       WHERE volume_id = $1 AND entities IS NOT NULL AND jsonb_array_length(entities) > 0
       GROUP BY e->>'name', e->>'type'
       ORDER BY mentions DESC LIMIT 15`,
      [volumeId]
    );
    entities = rows.map((r: any) => ({
      name: r.name,
      type: r.type,
      mentions: parseInt(r.mentions),
    }));
  } catch {
    // OK
  }

  // 6. Get open questions (memories tagged as questions/unknowns)
  let openQuestions: string[] = [];
  try {
    const { rows } = await db.query(
      `SELECT content FROM rt_memories
       WHERE volume_id = $1 AND (category = 'question' OR content ILIKE '%TODO%' OR content ILIKE '%unknown%' OR content ILIKE '%?%')
       ORDER BY created_at DESC LIMIT 5`,
      [volumeId]
    );
    openQuestions = rows.map((r: any) => r.content.slice(0, 200));
  } catch {
    // OK
  }

  // 7. Build compressed context string
  const parts: string[] = [];

  if (projectSummary) {
    parts.push(`## Project\n${projectSummary}`);
  }

  if (decisions.length > 0) {
    parts.push(`## Decisions\n${decisions.map(d => `- ${d}`).join("\n")}`);
  }

  if (relevantMemories.length > 0) {
    // Use summaries if available, otherwise truncate content
    const memoryLines = relevantMemories.map((m, i) =>
      `${i + 1}. [${m.agent}] ${m.content.slice(0, 300)}`
    );
    parts.push(`## Relevant Knowledge\n${memoryLines.join("\n")}`);
  }

  if (entities.length > 0) {
    const entityLine = entities.map(e => `${e.name}(${e.type})`).join(", ");
    parts.push(`## Key Entities\n${entityLine}`);
  }

  if (openQuestions.length > 0) {
    parts.push(`## Open Questions\n${openQuestions.map(q => `- ${q.slice(0, 100)}`).join("\n")}`);
  }

  let context = parts.join("\n\n");
  const estimatedTokens = Math.ceil(context.length / 4);

  // Trim if over budget
  if (estimatedTokens > maxTokens) {
    const charBudget = maxTokens * 4;
    context = context.slice(0, charBudget) + "\n\n[...truncated to fit token budget]";
  }

  const response: ContextResponse = {
    context,
    sections: {
      projectSummary,
      decisions,
      relevantMemories,
      entities,
      openQuestions,
    },
    meta: {
      memoriesUsed: relevantMemories.length,
      decisionsUsed: decisions.length,
      estimatedTokens: Math.ceil(context.length / 4),
      cached: false,
      volumeId,
    },
  };

  // Cache for 2 min
  await setCachedContext(volumeId, task, role, response);

  return response;
}

// ─── Update Project Summary ───────────────────────────
// Called periodically or after N writes to keep project summary fresh

export async function updateProjectSummary(volumeId: string): Promise<string> {
  // Get recent memories (last 50)
  const { rows } = await db.query(
    `SELECT content, agent, category FROM rt_memories
     WHERE volume_id = $1 AND status IN ('approved', 'merged')
     ORDER BY created_at DESC LIMIT 50`,
    [volumeId]
  );

  if (rows.length === 0) return "";

  // Get decisions
  const { rows: decisionRows } = await db.query(
    `SELECT decision FROM rt_decisions WHERE volume_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 10`,
    [volumeId]
  ).catch(() => ({ rows: [] }));

  const memorySnippets = rows.map((r: any) => `[${r.agent}] ${r.content.slice(0, 150)}`).join("\n");
  const decisionSnippets = decisionRows.map((r: any) => r.decision).join("; ");

  // Use LLM to compress (this is the one LLM call worth making)
  const { llm } = await import("../lib/llm");
  const { CONFIG } = await import("../config/env");

  const res = await llm.chat.completions.create({
    model: CONFIG.LLM_MODEL,
    temperature: 0,
    max_tokens: 300,
    messages: [{
      role: "system",
      content: `Compress the following project memories into a concise project summary (max 200 words). Include: what the project is, key technologies, architecture decisions, current state.

Memories:\n${memorySnippets}

Decisions:\n${decisionSnippets || "(none)"}

Return only the summary, no headers.`
    }],
  });

  const summary = res.choices[0].message.content || "";

  // Upsert into summaries table
  const { v4: uuidv4 } = await import("uuid");
  await db.query(
    `INSERT INTO rt_summaries (summary_id, volume_id, level, summary_text, source_count, created_at)
     VALUES ($1, $2, 'project', $3, $4, now())`,
    [uuidv4(), volumeId, summary, rows.length]
  );

  return summary;
}
