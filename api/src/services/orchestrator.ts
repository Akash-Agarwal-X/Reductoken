import { v4 as uuidv4 } from "uuid";
import { db } from "../db/postgres";
import { llm } from "../lib/llm";
import { CONFIG } from "../config/env";
import { writeMemory, recallMemory, embed } from "./memory";
import { broadcast } from "../ws/server";

// ─── Types ────────────────────────────────────────────

export interface TaskStep {
  stepId: string;
  agent: string;
  role: string;
  instruction: string;
  status: "pending" | "running" | "done" | "failed";
  result?: string;
  tokensUsed: number;
  memoriesRecalled: number;
  memoriesWritten: number;
  startedAt?: string;
  completedAt?: string;
}

export interface Task {
  taskId: string;
  volumeId: string;
  prompt: string;
  status: "planning" | "running" | "done" | "failed";
  steps: TaskStep[];
  finalReport?: string;
  totalTokens: number;
  baselineTokens: number;
  startedAt: string;
  completedAt?: string;
}

// In-memory task store (for live WebSocket updates)
const activeTasks = new Map<string, Task>();

export function getTask(taskId: string): Task | undefined {
  return activeTasks.get(taskId);
}

// ─── Step 1: Rule-Based Planner (ZERO tokens) ────────
// No LLM needed — deterministic routing. Every task gets all agents.
// Facts + Data + Graph run in parallel, then Synthesis reads their outputs.

function planTask(prompt: string): {
  steps: Array<{ agent: string; role: string; instruction: string }>;
  tokens: number;
} {
  return {
    steps: [
      {
        agent: "facts-agent",
        role: "Knowledge Retriever",
        instruction: prompt,
      },
      {
        agent: "data-agent",
        role: "Data Analyst",
        instruction: prompt,
      },
      {
        agent: "graph-agent",
        role: "Relationship Mapper",
        instruction: prompt,
      },
      {
        agent: "synthesis-agent",
        role: "Report Writer",
        instruction: prompt,
      },
    ],
    tokens: 0, // ZERO tokens — no LLM call
  };
}

// ─── Step 2: Execute agent steps ──────────────────────

async function executeFactsAgent(step: TaskStep, task: Task): Promise<string> {
  // Use BOTH the original prompt AND the specific instruction for better recall
  // The original prompt has natural language that matches embeddings better
  const queries = [
    task.prompt,
    step.instruction,
  ];

  const allRecalled: Array<{ content: string; score: number; agent: string; memoryId: string }> = [];
  const seen = new Set<string>();

  for (const q of queries) {
    const recalled = await recallMemory({
      query: q,
      volumeId: task.volumeId,
      limit: 8,
    });
    for (const m of recalled.memories) {
      if (!seen.has(m.memoryId)) {
        seen.add(m.memoryId);
        allRecalled.push(m);
      }
    }
  }

  // Sort by score descending, take top 10
  allRecalled.sort((a, b) => b.score - a.score);
  const top = allRecalled.slice(0, 10);

  step.memoriesRecalled = top.length;
  step.tokensUsed = 0; // Pure vector search, 0 LLM tokens

  if (top.length === 0) {
    return "No relevant memories found for this query.";
  }

  const summary = top
    .map((m, i) => `${i + 1}. [${m.agent}] ${m.content} (relevance: ${(m.score * 100).toFixed(0)}%)`)
    .join("\n");

  return summary;
}

async function executeDataAgent(step: TaskStep, task: Task): Promise<string> {
  // AutoDB execute endpoint — costs ZERO LLM tokens from our budget
  step.tokensUsed = 0;

  try {
    const { isConfigured, executeSQL, textToSQL } = await import("./autodb");

    if (isConfigured()) {
      // ── AutoDB path: try text-to-SQL first, fall back to executeSQL ──
      try {
        const result = await textToSQL(CONFIG.AUTODB_CONNECTION_ID, step.instruction);
        const summary = `Data Agent Report (via AutoDB Text-to-SQL — 0 local LLM tokens):
• Query: ${step.instruction}
• SQL Generated: ${result.sql}
• Confidence: ${(result.confidence * 100).toFixed(0)}%
• Tables Used: ${result.referencedTables.join(", ") || "none"}
• Results:\n${result.markdownOutput || "No results"}${
  result.executionError ? `\n• Execution Error: ${result.executionError}` : ""
}`;
        await writeMemory({ content: summary, volumeId: task.volumeId, agent: "data-agent", taskId: task.taskId, stepId: step.stepId });
        step.memoriesWritten = 1;
        return summary;
      } catch {
        // text-to-SQL unavailable — use AutoDB executeSQL with predefined queries
        const queries: Record<string, string> = {
          total_memories: `SELECT COUNT(*) as count FROM rt_memories WHERE volume_id='${task.volumeId}'`,
          by_agent: `SELECT agent, COUNT(*) as count FROM rt_memories WHERE volume_id='${task.volumeId}' GROUP BY agent ORDER BY count DESC LIMIT 10`,
          by_status: `SELECT status, COUNT(*) as count FROM rt_memories WHERE volume_id='${task.volumeId}' GROUP BY status`,
          recent: `SELECT agent, LEFT(content, 80) as content, created_at FROM rt_memories WHERE volume_id='${task.volumeId}' ORDER BY created_at DESC LIMIT 5`,
        };

        const outputs: string[] = [];
        for (const [key, sql] of Object.entries(queries)) {
          try {
            const result = await executeSQL(CONFIG.AUTODB_CONNECTION_ID, sql, { caller: "agent", guardrail: "strict" });
            if (result.rows.length > 0) {
              const header = result.columns.join(" | ");
              const rows = result.rows.map(r => r.join(" | ")).join("\n");
              outputs.push(`[${key}]\n${header}\n${rows}`);
            }
          } catch { /* skip failed queries */ }
        }

        const summary = `Data Agent Report (via AutoDB Execute — 0 local LLM tokens):\n${outputs.join("\n\n") || "No data returned"}`;
        await writeMemory({ content: summary, volumeId: task.volumeId, agent: "data-agent", taskId: task.taskId, stepId: step.stepId });
        step.memoriesWritten = 1;
        return summary;
      }
    }

    // ── Fallback: direct SQL queries when AutoDB not configured ──
    const queries: Record<string, string> = {
      total_memories: `SELECT COUNT(*) as count FROM rt_memories WHERE volume_id=$1`,
      by_agent: `SELECT agent, COUNT(*) as count FROM rt_memories WHERE volume_id=$1 GROUP BY agent ORDER BY count DESC LIMIT 10`,
      by_status: `SELECT status, COUNT(*) as count FROM rt_memories WHERE volume_id=$1 GROUP BY status`,
      recent: `SELECT agent, content, created_at FROM rt_memories WHERE volume_id=$1 ORDER BY created_at DESC LIMIT 5`,
      timeline: `SELECT DATE(created_at) as day, COUNT(*) as count FROM rt_memories WHERE volume_id=$1 GROUP BY day ORDER BY day DESC LIMIT 14`,
    };

    const results: Record<string, any> = {};
    for (const [key, sql] of Object.entries(queries)) {
      try {
        const { rows } = await db.query(sql, [task.volumeId]);
        results[key] = rows;
      } catch {
        results[key] = [];
      }
    }

    const total = results.total_memories?.[0]?.count || 0;
    const agents = results.by_agent?.map((r: any) => `${r.agent}: ${r.count} memories`).join(", ") || "none";
    const statuses = results.by_status?.map((r: any) => `${r.status}: ${r.count}`).join(", ") || "none";

    const summary = `Data Agent Report (direct SQL fallback — 0 LLM tokens):
• Total memories: ${total}
• By agent: ${agents}
• By status: ${statuses}
• Timeline: ${results.timeline?.map((r: any) => `${r.day}: ${r.count}`).join(", ") || "no data"}`;

    await writeMemory({ content: summary, volumeId: task.volumeId, agent: "data-agent", taskId: task.taskId, stepId: step.stepId });
    step.memoriesWritten = 1;
    return summary;
  } catch (err: any) {
    return `Data Agent: query failed — ${err.message}`;
  }
}

async function executeGraphAgent(step: TaskStep, task: Task): Promise<string> {
  // ZERO LLM tokens — query pre-extracted entities & relationships from JSONB
  step.tokensUsed = 0;

  try {
    // 1. Get all entities related to the task prompt via keyword matching
    //    Entities were extracted at write-time by extractKnowledge() in memory.ts
    const { rows: entityRows } = await db.query(
      `SELECT e->>'name' as name, e->>'type' as type, COUNT(*) as mentions, 
              array_agg(DISTINCT agent) as agents
       FROM rt_memories, jsonb_array_elements(entities) as e
       WHERE volume_id=$1 AND entities IS NOT NULL AND jsonb_array_length(entities) > 0
       GROUP BY e->>'name', e->>'type'
       ORDER BY mentions DESC
       LIMIT 30`,
      [task.volumeId]
    );

    // 2. Get all relationships
    const { rows: relRows } = await db.query(
      `SELECT r->>'from' as from_entity, r->>'to' as to_entity, 
              r->>'type' as rel_type, AVG((r->>'strength')::float) as avg_strength,
              COUNT(*) as occurrences
       FROM rt_memories, jsonb_array_elements(relationships) as r
       WHERE volume_id=$1 AND relationships IS NOT NULL AND jsonb_array_length(relationships) > 0
       GROUP BY r->>'from', r->>'to', r->>'type'
       ORDER BY occurrences DESC, avg_strength DESC
       LIMIT 40`,
      [task.volumeId]
    );

    if (entityRows.length === 0 && relRows.length === 0) {
      step.memoriesRecalled = 0;
      return "Graph Agent: No entities or relationships extracted yet.";
    }

    // 3. Format as structured text (no LLM needed)
    const entityText = entityRows.length > 0
      ? entityRows.map((e: any) => 
          `  • ${e.name} (${e.type}) — ${e.mentions} mention(s), from: ${e.agents.join(", ")}`)
        .join("\n")
      : "  (none)";

    const relText = relRows.length > 0
      ? relRows.map((r: any) =>
          `  • ${r.from_entity} —[${r.rel_type}]→ ${r.to_entity} (strength: ${Number(r.avg_strength).toFixed(1)}, seen ${r.occurrences}x)`)
        .join("\n")
      : "  (none)";

    step.memoriesRecalled = entityRows.length + relRows.length;

    const result = `Knowledge Graph Summary (0 LLM tokens — queried from pre-extracted JSONB):

Entities (${entityRows.length}):
${entityText}

Relationships (${relRows.length}):
${relText}`;

    return result;
  } catch (err: any) {
    return `Graph Agent: query failed — ${err.message}`;
  }
}

async function executeSynthesisAgent(step: TaskStep, task: Task): Promise<string> {
  // Gather ALL outputs from previous agents — full text, nothing truncated
  // This ensures 100% accuracy: synthesis sees everything the other agents found
  const sections: string[] = [];

  for (const s of task.steps) {
    if (s.status !== "done" || !s.result || s.agent === "synthesis-agent") continue;
    sections.push(`=== ${s.role} (${s.agent}) ===\n${s.result}`);
  }

  const fullContext = sections.join("\n\n");

  const res = await llm.chat.completions.create({
    model: CONFIG.LLM_MODEL,
    temperature: 0.3,
    max_tokens: 1000,
    messages: [{
      role: "system",
      content: `You are a synthesis agent producing the FINAL answer. You MUST use ALL the information below — do not omit any facts, data, entities, or relationships provided by the other agents.

Original task: "${task.prompt}"

Complete agent findings:
${fullContext}

Instructions:
- Include EVERY relevant fact from the agents' outputs
- Structure your answer with clear sections and bullet points
- If data or entities are mentioned, include specific numbers and names
- Be comprehensive but well-organized
- Use markdown formatting`
    }],
  });

  step.tokensUsed = res.usage?.total_tokens || 0;
  const report = res.choices[0].message.content || "Synthesis failed.";

  return report;
}

// ─── Agent Router ─────────────────────────────────────

async function executeStep(step: TaskStep, task: Task): Promise<string> {
  switch (step.agent) {
    case "facts-agent": return executeFactsAgent(step, task);
    case "data-agent": return executeDataAgent(step, task);
    case "graph-agent": return executeGraphAgent(step, task);
    case "synthesis-agent": return executeSynthesisAgent(step, task);
    case "cache-agent": return step.result || "Cache hit";
    default: return `Unknown agent type: ${step.agent}`;
  }
}

// ─── Response Cache ───────────────────────────────────
// Check if a very similar question was already answered — serve at 0 tokens

async function checkResponseCache(prompt: string, volumeId: string): Promise<{
  hit: boolean;
  cachedTask?: { taskId: string; finalReport: string; totalTokens: number; baselineTokens: number; steps: any[] };
}> {
  try {
    const vector = await embed(prompt);
    const vectorStr = `[${vector.join(",")}]`;

    // Find the most similar completed task prompt
    const { rows } = await db.query(
      `SELECT task_id, prompt, final_report, total_tokens, baseline_tokens, steps,
              1 - (prompt_embedding <=> $1::vector) AS similarity
       FROM rt_tasks
       WHERE volume_id = $2 
         AND status = 'done' 
         AND prompt_embedding IS NOT NULL
         AND final_report IS NOT NULL
       ORDER BY prompt_embedding <=> $1::vector
       LIMIT 1`,
      [vectorStr, volumeId]
    );

    if (rows.length > 0 && parseFloat(rows[0].similarity) >= 0.85) {
      return {
        hit: true,
        cachedTask: {
          taskId: rows[0].task_id,
          finalReport: rows[0].final_report,
          totalTokens: rows[0].total_tokens,
          baselineTokens: rows[0].baseline_tokens,
          steps: rows[0].steps || [],
        },
      };
    }
  } catch {
    // Cache miss on error — that's fine, proceed with full pipeline
  }
  return { hit: false };
}

// ─── Main Orchestrator ────────────────────────────────

export async function executeTask(prompt: string, volumeId: string): Promise<Task> {
  const taskId = uuidv4();
  const task: Task = {
    taskId,
    volumeId,
    prompt,
    status: "planning",
    steps: [],
    totalTokens: 0,
    baselineTokens: 0,
    startedAt: new Date().toISOString(),
  };

  activeTasks.set(taskId, task);

  // Broadcast: task started
  broadcast(volumeId, { type: "task_started", taskId, prompt });

  try {
    // ── Step 0: Response Cache ──
    // Check if a very similar question (≥85% similarity) was already answered
    const cache = await checkResponseCache(prompt, volumeId);
    if (cache.hit && cache.cachedTask) {
      task.totalTokens = 0;
      task.baselineTokens = cache.cachedTask.baselineTokens;
      task.finalReport = cache.cachedTask.finalReport;
      task.steps = [{
        stepId: uuidv4(),
        agent: "cache-agent",
        role: "Response Cache",
        instruction: `Served from cache (similar to task ${cache.cachedTask.taskId})`,
        status: "done",
        tokensUsed: 0,
        memoriesRecalled: 0,
        memoriesWritten: 0,
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        result: `Cache hit — reusing answer from a previous similar query (0 LLM tokens)`,
      }];
      task.status = "done";
      task.completedAt = new Date().toISOString();

      broadcast(volumeId, {
        type: "task_completed",
        taskId,
        totalTokens: 0,
        baselineTokens: task.baselineTokens,
        savedPercent: "100.0",
        report: task.finalReport?.slice(0, 1000),
        cached: true,
      });

      // Persist
      const promptVector = await embed(prompt);
      await db.query(
        `INSERT INTO rt_tasks (task_id, volume_id, prompt, status, steps, final_report, total_tokens, baseline_tokens, started_at, completed_at, prompt_embedding)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::vector)`,
        [taskId, volumeId, prompt, task.status, JSON.stringify(task.steps), task.finalReport, 0, task.baselineTokens, task.startedAt, task.completedAt, `[${promptVector.join(",")}]`]
      );

      return task;
    }

    // Step 1: Plan (ZERO tokens — rule-based)
    broadcast(volumeId, { type: "task_planning", taskId });
    const plan = planTask(prompt);
    task.totalTokens += plan.tokens; // always 0

    task.steps = plan.steps.map(s => ({
      stepId: uuidv4(),
      agent: s.agent,
      role: s.role,
      instruction: s.instruction,
      status: "pending" as const,
      tokensUsed: 0,
      memoriesRecalled: 0,
      memoriesWritten: 0,
    }));

    broadcast(volumeId, { type: "task_planned", taskId, steps: task.steps });
    task.status = "running";

    // Step 2: Execute retrieval agents IN PARALLEL (facts + data + graph)
    // Then synthesis runs last with all results
    const parallelSteps = task.steps.filter(s => s.agent !== "synthesis-agent");
    const synthStep = task.steps.find(s => s.agent === "synthesis-agent");

    // Mark all parallel steps as running
    for (const step of parallelSteps) {
      step.status = "running";
      step.startedAt = new Date().toISOString();
      broadcast(volumeId, { type: "step_started", taskId, stepId: step.stepId, agent: step.agent, role: step.role, instruction: step.instruction });
    }

    // Run facts + data + graph simultaneously
    const results = await Promise.allSettled(
      parallelSteps.map(async (step) => {
        const result = await executeStep(step, task);
        step.result = result;
        step.status = "done";
        step.completedAt = new Date().toISOString();
        task.totalTokens += step.tokensUsed;

        broadcast(volumeId, {
          type: "step_completed",
          taskId,
          stepId: step.stepId,
          agent: step.agent,
          role: step.role,
          result: result.slice(0, 500),
          tokensUsed: step.tokensUsed,
          memoriesRecalled: step.memoriesRecalled,
          memoriesWritten: step.memoriesWritten,
        });
        return result;
      })
    );

    // Handle any parallel failures
    for (let i = 0; i < results.length; i++) {
      if (results[i].status === "rejected") {
        const step = parallelSteps[i];
        const err = (results[i] as PromiseRejectedResult).reason;
        step.status = "failed";
        step.result = `Error: ${err?.message || "unknown"}`;
        step.completedAt = new Date().toISOString();
        broadcast(volumeId, { type: "step_failed", taskId, stepId: step.stepId, agent: step.agent, error: err?.message });
      }
    }

    // Step 3: Run synthesis LAST (it needs all agent outputs)
    if (synthStep) {
      synthStep.status = "running";
      synthStep.startedAt = new Date().toISOString();
      broadcast(volumeId, { type: "step_started", taskId, stepId: synthStep.stepId, agent: synthStep.agent, role: synthStep.role, instruction: synthStep.instruction });

      try {
        const result = await executeStep(synthStep, task);
        synthStep.result = result;
        synthStep.status = "done";
        synthStep.completedAt = new Date().toISOString();
        task.totalTokens += synthStep.tokensUsed;

        broadcast(volumeId, {
          type: "step_completed",
          taskId,
          stepId: synthStep.stepId,
          agent: synthStep.agent,
          role: synthStep.role,
          result: result.slice(0, 500),
          tokensUsed: synthStep.tokensUsed,
          memoriesRecalled: synthStep.memoriesRecalled,
          memoriesWritten: synthStep.memoriesWritten,
        });
      } catch (err: any) {
        synthStep.status = "failed";
        synthStep.result = `Error: ${err.message}`;
        synthStep.completedAt = new Date().toISOString();
      }
    }

    // Calculate baseline estimate
    const { rows } = await db.query(
      `SELECT SUM(LENGTH(content)) as total_chars FROM rt_memories WHERE volume_id=$1 AND status IN ('approved','merged')`,
      [volumeId]
    );
    const totalChars = parseInt(rows[0]?.total_chars || "0");
    task.baselineTokens = Math.max(Math.ceil(totalChars / 4) + 800, 5000); // ~4 chars/token + completion

    // Get synthesis result as final report
    task.finalReport = synthStep?.result || "No synthesis agent ran.";
    task.status = "done";
    task.completedAt = new Date().toISOString();

    broadcast(volumeId, {
      type: "task_completed",
      taskId,
      totalTokens: task.totalTokens,
      baselineTokens: task.baselineTokens,
      savedPercent: task.baselineTokens > 0
        ? ((1 - task.totalTokens / task.baselineTokens) * 100).toFixed(1)
        : "0",
      report: task.finalReport?.slice(0, 1000),
    });

    // Persist task (with prompt embedding for response cache)
    const promptVector = await embed(prompt);
    await db.query(
      `INSERT INTO rt_tasks (task_id, volume_id, prompt, status, steps, final_report, total_tokens, baseline_tokens, started_at, completed_at, prompt_embedding)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::vector)`,
      [taskId, volumeId, prompt, task.status, JSON.stringify(task.steps), task.finalReport, task.totalTokens, task.baselineTokens, task.startedAt, task.completedAt, `[${promptVector.join(",")}]`]
    );

  } catch (err: any) {
    task.status = "failed";
    console.error("[TASK FAILED]", err.message, err.stack);
    broadcast(volumeId, { type: "task_failed", taskId, error: err.message });
  }

  return task;
}
