#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fetch from "node-fetch";

// ─── Config ───────────────────────────────────────────

const API_BASE = process.env.REDUCTOKEN_API_URL || "http://localhost:3001";
const DEFAULT_VOLUME = process.env.REDUCTOKEN_VOLUME || "default";

async function apiFetch(path, opts = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...opts.headers },
    ...opts,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json();
}

// ─── MCP Server ───────────────────────────────────────

const server = new McpServer({
  name: "reductoken",
  version: "2.0.0",
  description:
    "Shared memory layer for AI agents. Store and recall knowledge across sessions. Supports per-project volumes for isolated memory spaces.",
});

// ════════════════════════════════════════════════════════
// TOOL 1: get_context — THE MAIN TOOL
// ════════════════════════════════════════════════════════

server.tool(
  "get_context",
  `Get compressed working context BEFORE starting any task. This returns project summaries, relevant decisions, related memories, and key entities — all in minimal tokens.

Use this FIRST when:
- Starting a new task or feature
- Switching to a different part of the codebase
- Needing to understand architecture or conventions
- Before reading files (memory may already have what you need)

Returns either sufficient context (skip file reads) or tells you what to explore.`,
  {
    task: z.string().describe("What you need to do. Be specific."),
    volume_id: z.string().optional().describe("Project/memory space (default: configured volume)."),
    role: z.string().optional().describe("Your role: frontend, backend, devops, etc. Helps filter relevant context."),
    max_tokens: z.number().optional().describe("Token budget for context (default: 2000)."),
  },
  async ({ task, volume_id, role, max_tokens }) => {
    const result = await apiFetch("/context", {
      method: "POST",
      body: JSON.stringify({
        task,
        volume_id: volume_id || DEFAULT_VOLUME,
        role,
        max_tokens,
      }),
    });

    const meta = result.meta;
    const header = meta.cached
      ? `CACHED CONTEXT (instant, 0 compute):`
      : `CONTEXT (${meta.memoriesUsed} memories, ${meta.decisionsUsed} decisions, ~${meta.estimatedTokens} tokens):`;

    return {
      content: [{ type: "text", text: `${header}\n\n${result.context}` }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 2: remember — Store knowledge
// ════════════════════════════════════════════════════════

server.tool(
  "remember",
  `Save knowledge to shared memory. Use this PROACTIVELY after learning something useful.

Good things to remember:
- Architecture decisions ("Auth uses JWT RS256, middleware in src/middleware/auth.ts")
- Code patterns ("All API routes follow REST conventions, controllers in src/controllers/")
- Bug fixes ("Race condition in token refresh fixed by adding mutex in auth.ts:45")
- User preferences ("User prefers functional components, Tailwind, no class components")
- Project conventions ("DB migrations in db/migrations/, run with npm run migrate")

Memories are deduplicated automatically. Categories help retrieval.`,
  {
    content: z.string().describe("What to remember. Be specific: include paths, names, values."),
    volume_id: z.string().optional().describe("Project/memory space."),
    category: z.enum(["code", "architecture", "decision", "bug", "preference", "convention", "discovery"]).optional()
      .describe("Category helps with retrieval."),
    agent: z.string().optional().describe("Who is storing this (default: 'claude')."),
  },
  async ({ content, volume_id, category, agent }) => {
    const taggedContent = category ? `[${category}] ${content}` : content;
    const result = await apiFetch("/memory/write", {
      method: "POST",
      body: JSON.stringify({
        content: taggedContent,
        volume_id: volume_id || DEFAULT_VOLUME,
        agent: agent || "claude",
        category,
      }),
    });

    return {
      content: [{
        type: "text",
        text: result.status === "rejected"
          ? `Already known (duplicate).`
          : `Remembered (${result.status}). ${result.entities?.length ? `Entities: ${result.entities.map(e => e.name).join(", ")}` : ""}`,
      }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 3: recall — Semantic search
// ════════════════════════════════════════════════════════

server.tool(
  "recall",
  `Search memory using hybrid semantic + keyword search with cross-encoder reranking. Zero LLM tokens.

Use when you need specific information:
- "How is auth implemented?" → finds auth-related memories
- "port 5434" → BM25 catches exact matches embeddings miss
- "What did we decide about the database?" → finds decisions

Results are reranked for precision (vector search → BM25 → cross-encoder).`,
  {
    query: z.string().describe("What to search for. Natural language."),
    volume_id: z.string().optional().describe("Project/memory space."),
    limit: z.number().optional().describe("Max results (default: 8)."),
  },
  async ({ query, volume_id, limit }) => {
    const result = await apiFetch("/memory/recall", {
      method: "POST",
      body: JSON.stringify({
        query,
        volume_id: volume_id || DEFAULT_VOLUME,
        limit: limit || 8,
      }),
    });

    if (!result.memories || result.memories.length === 0) {
      return { content: [{ type: "text", text: "No relevant memories found." }] };
    }

    const text = result.memories
      .map((m, i) => `${i + 1}. [${m.agent}] ${m.content}`)
      .join("\n\n");

    return {
      content: [{
        type: "text",
        text: `Found ${result.memories.length} memories (${result.source}, 0 LLM tokens):\n\n${text}`,
      }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 4: decide — Record structured decisions
// ════════════════════════════════════════════════════════

server.tool(
  "decide",
  `Record a decision that affects the project. Decisions are stored separately from memories and are prioritized in context retrieval.

Use for:
- Architecture choices ("Use PostgreSQL with pgvector for search")
- Convention agreements ("All API responses follow {data, error, meta} format")
- Dependency choices ("Use Tailwind CSS, not styled-components")
- Process decisions ("Deploy to staging before production, always")`,
  {
    decision: z.string().describe("The decision made. Be clear and actionable."),
    volume_id: z.string().optional().describe("Project/memory space."),
    reasoning: z.string().optional().describe("Why this was decided."),
    agent: z.string().optional().describe("Who made this decision."),
  },
  async ({ decision, volume_id, reasoning, agent }) => {
    const result = await apiFetch("/memory/decide", {
      method: "POST",
      body: JSON.stringify({
        volume_id: volume_id || DEFAULT_VOLUME,
        agent: agent || "claude",
        decision,
        reasoning,
      }),
    });

    return {
      content: [{ type: "text", text: `Decision recorded (${result.decisionId}).` }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 5: list_volumes — See all project memory spaces
// ════════════════════════════════════════════════════════

server.tool(
  "list_volumes",
  "List all project memory spaces (volumes). Each project gets its own isolated memory.",
  {},
  async () => {
    const volumes = await apiFetch("/memory/volumes");

    if (!volumes || volumes.length === 0) {
      return { content: [{ type: "text", text: "No volumes yet. Write a memory to create one." }] };
    }

    const text = volumes
      .map(v => `- ${v.volume_id}: ${v.memory_count} memories, ${v.agent_count} agents (last: ${new Date(v.last_activity).toLocaleDateString()})`)
      .join("\n");

    return { content: [{ type: "text", text: `${volumes.length} volumes:\n\n${text}` }] };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 6: memory_stats — Analytics
// ════════════════════════════════════════════════════════

server.tool(
  "memory_stats",
  "Get statistics about a project's memory — total count, agents, categories, entities.",
  {
    volume_id: z.string().optional().describe("Project/memory space."),
  },
  async ({ volume_id }) => {
    const analytics = await apiFetch(`/memory/analytics/${volume_id || DEFAULT_VOLUME}`);
    const ov = analytics.overview;

    const agentBreakdown = analytics.byAgent
      .map(a => `  ${a.agent}: ${a.count}`)
      .join("\n");

    const categoryBreakdown = analytics.byCategory
      ?.map(c => `  ${c.category}: ${c.count}`)
      .join("\n") || "  (none)";

    const entityList = analytics.topEntities
      ?.slice(0, 10)
      .map(e => `  ${e.name} (${e.type}): ${e.mentions}x`)
      .join("\n") || "  (none)";

    return {
      content: [{
        type: "text",
        text: `Memory Stats for "${volume_id || DEFAULT_VOLUME}":
- Total: ${ov.total_memories} (${ov.approved} approved, ${ov.merged} merged)
- Agents: ${ov.unique_agents}

By Agent:\n${agentBreakdown || "  (none)"}

By Category:\n${categoryBreakdown}

Top Entities:\n${entityList}`,
      }],
    };
  }
);

// ─── Start ────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
