#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fetch from "node-fetch";

// ─── Config ───────────────────────────────────────────

const API_BASE = process.env.REDUCTOKEN_API_URL || "http://localhost:3001";
const DEFAULT_VOLUME = process.env.REDUCTOKEN_VOLUME || "default";
const API_KEY = process.env.REDUCTOKEN_API_KEY || "";

async function apiFetch(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...opts.headers };
  if (API_KEY) headers["x-api-key"] = API_KEY;
  const res = await fetch(`${API_BASE}${path}`, {
    headers,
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

// ════════════════════════════════════════════════════════
// TOOL 7: dep_impact — Impact analysis before code changes
// ════════════════════════════════════════════════════════

server.tool(
  "dep_impact",
  `BEFORE changing any function, class, or API endpoint — check what depends on it across all indexed repos.

Returns:
- Direct dependents (things that import/call the symbol)
- Transitive dependents (things that depend on direct dependents)
- Risk levels (high/medium/low) with explanations
- Cross-repo impacts

This prevents breaking changes. Use BEFORE modifying any exported symbol.`,
  {
    repo: z.string().describe("Repository (owner/repo) containing the symbol."),
    symbol: z.string().describe("The symbol being changed (function name, class name, etc)."),
    change_description: z.string().describe("What you plan to change (e.g., 'Remove parameter', 'Change return type')."),
    max_depth: z.number().optional().describe("How deep to trace dependencies (default: 3)."),
  },
  async ({ repo, symbol, change_description, max_depth }) => {
    const result = await apiFetch("/dependencies/impact", {
      method: "POST",
      body: JSON.stringify({ repo, symbol, change_description, max_depth }),
    });

    if (!result.impacts || result.impacts.length === 0) {
      return {
        content: [{ type: "text", text: `No downstream dependencies found for "${symbol}" in ${repo}. Safe to change.` }],
      };
    }

    const impactText = result.impacts
      .map((i, idx) => {
        const crossRepo = i.node.repo !== repo ? " [CROSS-REPO]" : "";
        return `${idx + 1}. [${i.risk.toUpperCase()}] ${i.node.repo}/${i.node.file_path}::${i.node.symbol}${crossRepo}\n   ${i.impact_type} (depth ${i.depth}) — ${i.explanation}`;
      })
      .join("\n\n");

    return {
      content: [{
        type: "text",
        text: `⚠ IMPACT ANALYSIS: ${result.summary}\n\nAffected symbols:\n\n${impactText}`,
      }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 8: dep_index — Index a repo's dependency graph
// ════════════════════════════════════════════════════════

server.tool(
  "dep_index",
  `Index a GitHub repository's code into the cross-repo dependency graph. Run this once per repo to enable impact analysis.

Extracts: functions, classes, imports, API endpoints, cross-file calls.
Stores as a directed graph with semantic embeddings for each symbol.

Requires a GitHub PAT with 'repo' scope.`,
  {
    token: z.string().describe("GitHub Personal Access Token (ghp_... or github_pat_...)."),
    repo: z.string().describe("Repository to index (owner/repo)."),
    volume_id: z.string().optional().describe("Volume to associate with (default: auto-generated)."),
  },
  async ({ token, repo, volume_id }) => {
    const result = await apiFetch("/dependencies/index/github", {
      method: "POST",
      body: JSON.stringify({
        token,
        repo,
        volume_id: volume_id || `gh-${repo.replace("/", "-")}`,
      }),
    });

    return {
      content: [{
        type: "text",
        text: `Indexed ${repo}: ${result.files_indexed} files → ${result.total_nodes} symbols, ${result.total_edges} dependency edges.\nFiles: ${result.files?.slice(0, 10).join(", ")}${result.files?.length > 10 ? ` (+${result.files.length - 10} more)` : ""}`,
      }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 9: dep_search — Search the dependency graph
// ════════════════════════════════════════════════════════

server.tool(
  "dep_search",
  `Search for symbols in the cross-repo dependency graph using semantic search. Find functions, classes, and API endpoints across all indexed repos.`,
  {
    query: z.string().describe("What to search for (function name, description, etc)."),
    limit: z.number().optional().describe("Max results (default: 10)."),
  },
  async ({ query, limit }) => {
    const result = await apiFetch(`/dependencies/search?q=${encodeURIComponent(query)}&limit=${limit || 10}`);

    if (!result.results || result.results.length === 0) {
      return { content: [{ type: "text", text: "No matching symbols found in the dependency graph." }] };
    }

    const text = result.results
      .map((r, i) => `${i + 1}. ${r.repo}/${r.file_path}::${r.symbol} (${r.symbol_type}) — score: ${r.score.toFixed(3)}${r.signature ? `\n   ${r.signature}` : ""}`)
      .join("\n");

    return {
      content: [{ type: "text", text: `Found ${result.results.length} symbols:\n\n${text}` }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 10: migrate_analyze — Analyze a SQL migration
// ════════════════════════════════════════════════════════

server.tool(
  "migrate_analyze",
  `Analyze a SQL migration BEFORE executing it. Returns risk score, blast radius (FK cascades), sandbox test result, and a rollback plan.

Use this whenever you or another agent proposes:
- ALTER TABLE (add/drop/modify columns)
- CREATE/DROP INDEX
- Any DDL changes

The analysis runs in a sandboxed Postgres clone — zero risk to production. Results are automatically saved to shared memory for all agents.`,
  {
    sql: z.string().describe("The SQL migration to analyze (DDL statements)."),
    volume_id: z.string().optional().describe("Volume to save analysis results to."),
    connection_id: z.string().optional().describe("AutoDB connection ID (uses default if not set)."),
  },
  async ({ sql, volume_id, connection_id }) => {
    const result = await apiFetch("/autodb/migration/analyze", {
      method: "POST",
      body: JSON.stringify({ sql, volume_id: volume_id || DEFAULT_VOLUME, connection_id }),
    });

    const riskEmoji = result.riskCategory === "critical" ? "🔴" : result.riskCategory === "high" ? "🟠" : result.riskCategory === "medium" ? "🟡" : "🟢";
    const tables = (result.affectedTables || []).map(t => `${t.table} (${t.impact}${t.cascadePath ? ` via ${t.cascadePath.join("→")}` : ""})`).join(", ");
    const warnings = (result.warnings || []).length > 0 ? `\nWarnings: ${result.warnings.join("; ")}` : "";

    return {
      content: [{
        type: "text",
        text: `${riskEmoji} MIGRATION ANALYSIS — Risk: ${result.riskScore}/100 (${result.riskCategory})

Statements: ${result.totalStatements}
Affected tables: ${tables}
Sandbox: ${result.sandboxResult?.passed ? "✅ PASSED" : "❌ FAILED"}${result.sandboxResult?.migrationError ? ` — ${result.sandboxResult.migrationError}` : ""} (${result.sandboxResult?.durationMs}ms)
Rollback: ${result.rollbackPlan?.hasIrreversible ? "⚠️ HAS IRREVERSIBLE CHANGES" : "✅ Fully reversible"}
${result.rollbackPlan?.combinedScript ? `Rollback SQL: ${result.rollbackPlan.combinedScript}` : ""}${warnings}

${result.businessNarrative?.summary || ""}

${result.approvalToken ? `Approval token available — use migrate_execute to apply.` : ""}`,
      }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 11: migrate_execute — Execute an approved migration
// ════════════════════════════════════════════════════════

server.tool(
  "migrate_execute",
  `Execute a migration that was previously analyzed with migrate_analyze. Requires the approval token from the analysis response.

Only use this after reviewing the migration analysis results. The approval token ensures only analyzed migrations can be executed.`,
  {
    sql: z.string().describe("The exact SQL that was analyzed."),
    approval_token: z.string().describe("The approval token from migrate_analyze."),
    connection_id: z.string().optional().describe("AutoDB connection ID."),
  },
  async ({ sql, approval_token, connection_id }) => {
    const result = await apiFetch("/autodb/migration/execute", {
      method: "POST",
      body: JSON.stringify({ sql, approval_token, connection_id }),
    });

    return {
      content: [{
        type: "text",
        text: `Migration submitted. Request ID: ${result.requestId}, Status: ${result.status}`,
      }],
    };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 12: query_optimize — Optimize a SQL query
// ════════════════════════════════════════════════════════

server.tool(
  "query_optimize",
  `Submit a slow SQL query to get optimization suggestions: execution plan analysis, rewrite alternatives, and index recommendations.

Use this when queries are slow or before deploying new queries to production.`,
  {
    sql: z.string().describe("The SQL query to optimize."),
    analyze: z.boolean().optional().describe("Run EXPLAIN ANALYZE for actual timing (default: false). Caution: executes the query."),
    connection_id: z.string().optional().describe("AutoDB connection ID."),
  },
  async ({ sql, analyze, connection_id }) => {
    const result = await apiFetch("/autodb/optimize", {
      method: "POST",
      body: JSON.stringify({ sql, analyze, connection_id }),
    });

    let text = `QUERY OPTIMIZATION\n\nOriginal: ${result.originalSql}\n`;

    if (result.executionPlan?.root) {
      text += `\nExecution Plan: ${result.executionPlan.root.node_type || "unknown"} (cost: ${result.executionPlan.totalCost})`;
    }

    if (result.alternatives?.length > 0) {
      text += `\n\nRewrite Alternatives:`;
      for (const alt of result.alternatives) {
        text += `\n${alt.rank}. ${alt.explanation}\n   ${alt.rewrittenSql}\n   Improvement: ${alt.estimatedImprovement}`;
      }
    }

    if (result.indexRecommendations?.length > 0) {
      text += `\n\nIndex Recommendations:`;
      for (const idx of result.indexRecommendations) {
        text += `\n- ${idx.createSql}\n  Reason: ${idx.reason} | Storage: ${idx.estimatedStorageImpact} | Write overhead: ${idx.writeOverheadWarning}`;
      }
    }

    return { content: [{ type: "text", text }] };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 13: memory_decay — Decay & drift stats
// ════════════════════════════════════════════════════════

server.tool(
  "memory_decay",
  `Get memory decay and drift correction stats for a volume. Shows:
- How many memories are active vs superseded vs decayed
- Average decay score (freshness)
- Most reinforced memories (frequently used → protected)
- Most decayed memories (stale → fading)
- Drift events (old facts replaced by newer ones)

Use this to understand memory health and whether context drift has occurred.`,
  {
    volume: z.string().optional().describe("Volume ID. Defaults to current project volume."),
  },
  async ({ volume }) => {
    const v = volume || DEFAULT_VOLUME;
    const stats = await apiFetch(`/memory/decay/${encodeURIComponent(v)}`);

    let text = `MEMORY DECAY — ${v}\n`;
    text += `Total: ${stats.total_memories} | Active: ${stats.active} | Superseded: ${stats.superseded} | Decayed: ${stats.decayed}\n`;
    text += `Avg decay score: ${(stats.avg_decay_score || 0).toFixed(3)} | Avg access: ${(stats.avg_access_count || 0).toFixed(1)} | Avg age: ${(stats.avg_age_days || 0).toFixed(1)} days\n`;

    if (stats.drift_events?.length > 0) {
      text += `\nDRIFT CORRECTIONS (old → new):`;
      for (const d of stats.drift_events) {
        text += `\n  "${d.old_preview}" → "${d.new_preview}"`;
      }
    }

    if (stats.most_reinforced?.length > 0) {
      text += `\n\nMOST REINFORCED (protected from decay):`;
      for (const m of stats.most_reinforced) {
        text += `\n  [${m.access_count}x, score=${m.decay_score.toFixed(3)}] ${m.content_preview}`;
      }
    }

    if (stats.most_decayed?.length > 0) {
      text += `\n\nMOST DECAYED (fading out):`;
      for (const m of stats.most_decayed) {
        text += `\n  [${m.age_days.toFixed(0)}d, score=${m.decay_score.toFixed(3)}, ${m.drift_status}] ${m.content_preview}`;
      }
    }

    return { content: [{ type: "text", text }] };
  }
);

// ════════════════════════════════════════════════════════
// TOOL 14: memory_reinforce — Pin important memory
// ════════════════════════════════════════════════════════

server.tool(
  "memory_reinforce",
  `Reinforce a specific memory to protect it from decay. Use this when a memory contains critical information that should persist long-term (e.g. architecture decisions, credentials, key APIs).

Each reinforcement boosts the memory's decay resistance with diminishing returns.`,
  {
    memory_id: z.string().describe("UUID of the memory to reinforce."),
  },
  async ({ memory_id }) => {
    const result = await apiFetch("/memory/decay/reinforce", {
      method: "POST",
      body: JSON.stringify({ memory_id }),
    });
    return {
      content: [{ type: "text", text: `Memory ${result.memory_id} reinforced — it will resist decay longer.` }],
    };
  }
);

// ─── Start ────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
