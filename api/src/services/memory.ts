import axios from "axios";
import { v4 as uuidv4 } from "uuid";
import { db } from "../db/postgres";
import { CONFIG } from "../config/env";
import { llm } from "../lib/llm";
import { broadcast } from "../ws/server";
import {
  getCachedRecall,
  setCachedRecall,
  invalidateVolume,
} from "./cache";
import {
  decayScoreSQL,
  reinforceMemories,
  markSuperseded,
} from "./decay";

const embedClient = axios.create({ timeout: 30000 });

// ─── Embedding ────────────────────────────────────────

export async function embed(text: string): Promise<number[]> {
  const { data } = await embedClient.post(`${CONFIG.EMBEDDING_SERVICE}/embed`, { text });
  if (!Array.isArray(data?.vector)) throw new Error("embedding_empty");
  return data.vector;
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  const { data } = await embedClient.post(`${CONFIG.EMBEDDING_SERVICE}/embed_batch`, { texts });
  if (!Array.isArray(data?.vectors)) throw new Error("embedding_batch_empty");
  return data.vectors;
}

// ─── Reranker ─────────────────────────────────────────

async function rerank(
  query: string,
  candidates: Array<{ content: string; [key: string]: any }>
): Promise<Array<{ content: string; rerankScore: number; [key: string]: any }>> {
  if (candidates.length === 0) return [];
  if (candidates.length <= 3) {
    // Too few to bother reranking
    return candidates.map((c, i) => ({ ...c, rerankScore: 1 - i * 0.1 }));
  }
  try {
    const { data } = await embedClient.post(`${CONFIG.EMBEDDING_SERVICE}/rerank`, {
      query,
      candidates: candidates.map(c => c.content),
    });
    return data.ranked.map((r: { index: number; score: number }) => ({
      ...candidates[r.index],
      rerankScore: r.score,
    }));
  } catch {
    // Fallback: return as-is
    return candidates.map(c => ({ ...c, rerankScore: 0 }));
  }
}

// ─── pgvector Helpers ─────────────────────────────────

function vectorToSql(v: number[]): string {
  return `[${v.join(",")}]`;
}

// ─── Hybrid Search ────────────────────────────────────
// Combines: pgvector cosine similarity + PostgreSQL tsvector BM25

async function hybridSearch(
  volumeId: string,
  query: string,
  vector: number[],
  limit = 20
): Promise<Array<{
  memoryId: string;
  content: string;
  vectorScore: number;
  bm25Score: number;
  decayScore: number;
  agent: string;
  created_at: string;
  entities: any;
}>> {
  const dsSQL = decayScoreSQL();

  // Run vector search and BM25 in parallel (exclude fully decayed)
  const [vectorResults, bm25Results] = await Promise.all([
    // Vector search (semantic) with inline decay
    db.query(
      `SELECT memory_id, content, agent, created_at, entities,
              1 - (embedding <=> $1::vector) AS score,
              (${dsSQL}) AS decay_score
       FROM rt_memories
       WHERE volume_id = $2 AND embedding IS NOT NULL
         AND COALESCE(drift_status, 'active') != 'decayed'
       ORDER BY embedding <=> $1::vector
       LIMIT $3`,
      [vectorToSql(vector), volumeId, limit]
    ),
    // BM25 search (keyword) with inline decay
    db.query(
      `SELECT memory_id, content, agent, created_at, entities,
              ts_rank_cd(search_vector, plainto_tsquery('english', $1)) AS score,
              (${dsSQL}) AS decay_score
       FROM rt_memories
       WHERE volume_id = $2 
         AND search_vector @@ plainto_tsquery('english', $1)
         AND COALESCE(drift_status, 'active') != 'decayed'
       ORDER BY score DESC
       LIMIT $3`,
      [query, volumeId, limit]
    ),
  ]);

  // Merge and deduplicate
  const seen = new Map<string, {
    memoryId: string;
    content: string;
    vectorScore: number;
    bm25Score: number;
    decayScore: number;
    agent: string;
    created_at: string;
    entities: any;
  }>();

  for (const row of vectorResults.rows) {
    seen.set(row.memory_id, {
      memoryId: row.memory_id,
      content: row.content,
      vectorScore: parseFloat(row.score),
      bm25Score: 0,
      decayScore: parseFloat(row.decay_score),
      agent: row.agent,
      created_at: row.created_at,
      entities: row.entities,
    });
  }

  for (const row of bm25Results.rows) {
    const existing = seen.get(row.memory_id);
    if (existing) {
      existing.bm25Score = parseFloat(row.score);
    } else {
      seen.set(row.memory_id, {
        memoryId: row.memory_id,
        content: row.content,
        vectorScore: 0,
        bm25Score: parseFloat(row.score),
        decayScore: parseFloat(row.decay_score),
        agent: row.agent,
        created_at: row.created_at,
        entities: row.entities,
      });
    }
  }

  // Reciprocal Rank Fusion (RRF) × Decay
  const results = Array.from(seen.values());
  
  // Sort vector results by score to get ranks
  const vectorRanked = [...results].sort((a, b) => b.vectorScore - a.vectorScore);
  const bm25Ranked = [...results].sort((a, b) => b.bm25Score - a.bm25Score);
  
  const k = 60; // RRF constant
  const rrfScores = new Map<string, number>();
  
  vectorRanked.forEach((r, i) => {
    rrfScores.set(r.memoryId, (rrfScores.get(r.memoryId) || 0) + 1 / (k + i + 1));
  });
  bm25Ranked.forEach((r, i) => {
    if (r.bm25Score > 0) {
      rrfScores.set(r.memoryId, (rrfScores.get(r.memoryId) || 0) + 1 / (k + i + 1));
    }
  });

  // Multiply RRF by decay score — fresh/used memories rank higher
  for (const r of results) {
    const rrf = rrfScores.get(r.memoryId) || 0;
    rrfScores.set(r.memoryId, rrf * r.decayScore);
  }

  // Sort by decay-adjusted RRF score
  results.sort((a, b) => (rrfScores.get(b.memoryId) || 0) - (rrfScores.get(a.memoryId) || 0));

  return results.slice(0, limit);
}

// ─── Guard LLM (simplified 2-tier) ────────────────────

async function guard(existing: string, incoming: string, score: number): Promise<{
  decision: "approved" | "merged" | "rejected";
  reason: string;
  confidence: number;
}> {
  if (score < 0.5) return { decision: "approved", reason: "new_information", confidence: 0.95 };
  if (score > 0.95) return { decision: "rejected", reason: "near_duplicate", confidence: 0.95 };

  try {
    const res = await llm.chat.completions.create({
      model: CONFIG.LLM_MODEL,
      temperature: 0,
      max_tokens: 200,
      messages: [{
        role: "system",
        content: `You are a memory quality guard. Compare these two pieces of information and decide:
- "approved": new info is genuinely new and useful
- "merged": new info updates/extends existing (provide merged_content)
- "rejected": duplicate or low-value

Existing: "${existing}"
New: "${incoming}"
Similarity: ${score.toFixed(3)}

Return ONLY JSON: {"decision":"approved|merged|rejected","reason":"brief","confidence":0.0-1.0}`
      }],
    });
    const json = JSON.parse(res.choices[0].message.content || "{}");
    return {
      decision: json.decision || "approved",
      reason: json.reason || "llm_guard",
      confidence: json.confidence || 0.7,
    };
  } catch {
    return { decision: "approved", reason: "guard_fallback", confidence: 0.5 };
  }
}

// ─── Knowledge Extraction ─────────────────────────────

export interface Entity {
  name: string;
  type: string;
}

export interface Relationship {
  from: string;
  to: string;
  type: string;
  strength: number;
}

async function extractKnowledge(text: string): Promise<{ entities: Entity[]; relationships: Relationship[] }> {
  try {
    const res = await llm.chat.completions.create({
      model: CONFIG.LLM_MODEL,
      temperature: 0,
      max_tokens: 500,
      messages: [{
        role: "system",
        content: `Extract entities and relationships from the text. Return ONLY JSON.
Text: "${text.slice(0, 2000)}"
Format: {"entities":[{"name":"...","type":"person|org|tech|project|concept|place|file|service"}],"relationships":[{"from":"...","to":"...","type":"uses|works_at|related_to|part_of|depends_on|implements|calls","strength":0.8}]}`
      }],
    });
    const content = res.choices[0].message.content || "{}";
    const json = JSON.parse(content);
    return {
      entities: Array.isArray(json.entities) ? json.entities : [],
      relationships: Array.isArray(json.relationships) ? json.relationships : [],
    };
  } catch {
    return { entities: [], relationships: [] };
  }
}

// ─── Auto-Summarize ───────────────────────────────────
// Compress memory content into a short summary for hierarchical retrieval

async function summarize(content: string, level: "chunk" | "file" | "task" | "project"): Promise<string> {
  const maxLen: Record<string, number> = { chunk: 100, file: 200, task: 150, project: 300 };
  try {
    const res = await llm.chat.completions.create({
      model: CONFIG.LLM_MODEL,
      temperature: 0,
      max_tokens: maxLen[level] || 150,
      messages: [{
        role: "system",
        content: `Compress this into a ${level}-level summary. Be extremely concise. Keep key facts, names, and numbers. Max ${maxLen[level]} tokens.\n\nContent: ${content.slice(0, 3000)}`
      }],
    });
    return res.choices[0].message.content || content.slice(0, 200);
  } catch {
    return content.slice(0, 200);
  }
}

// ─── Write Memory ─────────────────────────────────────

export async function writeMemory(opts: {
  content: string;
  volumeId: string;
  agent: string;
  category?: string;
  taskId?: string;
  stepId?: string;
}): Promise<{
  memoryId: string;
  status: string;
  decision: string;
  reason: string;
  confidence: number;
  tokens_used: number;
  entities: Entity[];
  relationships: Relationship[];
}> {
  const { content, volumeId, agent, category, taskId, stepId } = opts;
  const memoryId = uuidv4();
  let tokensUsed = 0;

  // 1. Embed
  const vector = await embed(content);

  // 2. Find similar (quick vector check for guard)
  const { rows: similarRows } = await db.query(
    `SELECT memory_id, content, 1 - (embedding <=> $1::vector) AS score
     FROM rt_memories
     WHERE volume_id = $2 AND embedding IS NOT NULL
     ORDER BY embedding <=> $1::vector LIMIT 1`,
    [vectorToSql(vector), volumeId]
  );
  const topScore = similarRows[0] ? parseFloat(similarRows[0].score) : 0;
  const existingText = similarRows[0]?.content || "";

  // 3. Guard
  const guardResult = await guard(existingText, content, topScore);
  tokensUsed += 200;

  if (guardResult.decision === "rejected") {
    broadcast(volumeId, { type: "memory_rejected", memoryId, agent, reason: guardResult.reason });
    return { memoryId, status: guardResult.decision, ...guardResult, tokens_used: tokensUsed, entities: [], relationships: [] };
  }

  // 4. Extract knowledge + generate summary in parallel
  const [knowledge, chunkSummary] = await Promise.all([
    extractKnowledge(content),
    summarize(content, "chunk"),
  ]);
  tokensUsed += 600;

  // 5. Store in Postgres (with tsvector auto-generated, summary, and category)
  await db.query(
    `INSERT INTO rt_memories (memory_id, content, summary, volume_id, agent, category, status, reason, confidence, task_id, step_id, entities, relationships, embedding, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::vector,now())`,
    [
      memoryId, content, chunkSummary, volumeId, agent, category || null,
      guardResult.decision, guardResult.reason, guardResult.confidence,
      taskId || null, stepId || null,
      JSON.stringify(knowledge.entities),
      JSON.stringify(knowledge.relationships),
      vectorToSql(vector),
    ]
  );

  // 5b. Drift correction — if this memory overlaps with an existing one
  //     on the same topic (0.65–0.95), the old one is superseded.
  //     Its decay rate doubles so it fades while the new fact rises.
  if (topScore >= 0.65 && topScore <= 0.95 && similarRows[0]) {
    markSuperseded(similarRows[0].memory_id, memoryId, volumeId).catch(() => {});
  }

  // 6. Invalidate cache for this volume
  await invalidateVolume(volumeId);

  // 7. Broadcast
  broadcast(volumeId, {
    type: "memory_added",
    memoryId,
    agent,
    content: content.slice(0, 200),
    summary: chunkSummary,
    status: guardResult.decision,
    entities: knowledge.entities,
    relationships: knowledge.relationships,
    tokens_used: tokensUsed,
  });

  return {
    memoryId,
    status: guardResult.decision,
    ...guardResult,
    tokens_used: tokensUsed,
    entities: knowledge.entities,
    relationships: knowledge.relationships,
  };
}

// ─── Recall Memory (Hybrid + Rerank) ─────────────────

export async function recallMemory(opts: {
  query: string;
  volumeId: string;
  limit?: number;
  reranked?: boolean;
}): Promise<{
  memories: Array<{ content: string; summary?: string; score: number; agent: string; memoryId: string; entities?: any }>;
  tokens_used: number;
  source: string;
}> {
  const { query, volumeId, limit = 8, reranked = true } = opts;

  // Check cache first
  const cached = await getCachedRecall(volumeId, query);
  if (cached) {
    return { ...cached, source: "cache" };
  }

  const vector = await embed(query);

  // Hybrid search: vector + BM25
  const candidates = await hybridSearch(volumeId, query, vector, limit * 3);

  if (candidates.length === 0) {
    return { memories: [], tokens_used: 0, source: "hybrid" };
  }

  // Rerank for precision, then apply decay adjustment
  let results;
  if (reranked && candidates.length > 3) {
    const ranked = await rerank(query, candidates);
    // Build a decay-score lookup from candidates
    const decayMap = new Map(candidates.map(c => [c.memoryId, c.decayScore]));
    results = ranked
      .filter(r => r.rerankScore > -5) // cross-encoders can go negative
      .map(r => ({
        memoryId: r.memoryId,
        content: r.content,
        score: r.rerankScore * (decayMap.get(r.memoryId) || 1.0), // decay-adjusted
        agent: r.agent,
        entities: r.entities,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  } else {
    results = candidates.slice(0, limit).map(c => ({
      memoryId: c.memoryId,
      content: c.content,
      score: c.vectorScore * c.decayScore,
      agent: c.agent,
      entities: c.entities,
    }));
  }

  const response = { memories: results, tokens_used: 0, source: "hybrid+rerank" };

  // Reinforce recalled memories (they're still useful → resist decay)
  reinforceMemories(results.map(r => r.memoryId)).catch(() => {});

  // Cache the result
  await setCachedRecall(volumeId, query, response);

  return response;
}

// ─── Store Decision ───────────────────────────────────

export async function storeDecision(opts: {
  volumeId: string;
  agent: string;
  decision: string;
  reasoning?: string;
  context?: string;
  status?: string;
}): Promise<{ decisionId: string }> {
  const decisionId = uuidv4();
  const vector = await embed(opts.decision);

  await db.query(
    `INSERT INTO rt_decisions (decision_id, volume_id, agent, decision, reasoning, context, status, embedding, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::vector,now())`,
    [decisionId, opts.volumeId, opts.agent, opts.decision, opts.reasoning || null, opts.context || null, opts.status || "active", vectorToSql(vector)]
  );

  await invalidateVolume(opts.volumeId);
  broadcast(opts.volumeId, { type: "decision_added", decisionId, decision: opts.decision, agent: opts.agent });

  return { decisionId };
}

// ─── Get Volume Stats ─────────────────────────────────

export async function getVolumeStats(volumeId: string) {
  const { rows } = await db.query(
    `SELECT 
       COUNT(*) as total_memories,
       COUNT(DISTINCT agent) as unique_agents,
       COUNT(CASE WHEN status='approved' THEN 1 END) as approved,
       COUNT(CASE WHEN status='rejected' THEN 1 END) as rejected,
       COUNT(CASE WHEN status='merged' THEN 1 END) as merged
     FROM rt_memories WHERE volume_id=$1`,
    [volumeId]
  );
  return rows[0] || {};
}

// ─── List Volumes ─────────────────────────────────────

export async function listVolumes(): Promise<Array<{
  volume_id: string;
  memory_count: number;
  agent_count: number;
  agents: string[];
  last_activity: string;
}>> {
  const { rows } = await db.query(
    `SELECT volume_id, COUNT(*) as memory_count, COUNT(DISTINCT agent) as agent_count,
            array_agg(DISTINCT agent) as agents, MAX(created_at) as last_activity
     FROM rt_memories
     GROUP BY volume_id
     ORDER BY last_activity DESC`
  );
  return rows;
}

// ─── Analytics ────────────────────────────────────────

export async function getAnalytics(volumeId: string) {
  const { rows: byAgent } = await db.query(
    `SELECT agent, COUNT(*) as count FROM rt_memories WHERE volume_id=$1 GROUP BY agent ORDER BY count DESC`,
    [volumeId]
  );

  const { rows: byStatus } = await db.query(
    `SELECT status, COUNT(*) as count FROM rt_memories WHERE volume_id=$1 GROUP BY status ORDER BY count DESC`,
    [volumeId]
  );

  const { rows: byCategory } = await db.query(
    `SELECT COALESCE(category, 'uncategorized') as category, COUNT(*) as count FROM rt_memories WHERE volume_id=$1 GROUP BY category ORDER BY count DESC`,
    [volumeId]
  );

  const { rows: timeline } = await db.query(
    `SELECT date_trunc('hour', created_at) as hour, COUNT(*) as count
     FROM rt_memories WHERE volume_id=$1
     GROUP BY hour ORDER BY hour DESC LIMIT 48`,
    [volumeId]
  );

  const { rows: topEntities } = await db.query(
    `SELECT e->>'name' as name, e->>'type' as type, COUNT(*) as mentions
     FROM rt_memories, jsonb_array_elements(entities) as e
     WHERE volume_id=$1 AND entities IS NOT NULL
     GROUP BY e->>'name', e->>'type'
     ORDER BY mentions DESC LIMIT 20`,
    [volumeId]
  );

  const { rows: decisions } = await db.query(
    `SELECT decision_id, agent, decision, status, created_at
     FROM rt_decisions WHERE volume_id=$1 ORDER BY created_at DESC LIMIT 20`,
    [volumeId]
  );

  const { rows: aggStats } = await db.query(
    `SELECT
       COUNT(*) as total_memories,
       COUNT(DISTINCT agent) as unique_agents,
       AVG(confidence) as avg_confidence,
       COUNT(CASE WHEN status='approved' THEN 1 END) as approved,
       COUNT(CASE WHEN status='rejected' THEN 1 END) as rejected,
       COUNT(CASE WHEN status='merged' THEN 1 END) as merged
     FROM rt_memories WHERE volume_id=$1`,
    [volumeId]
  );

  const { rows: taskStats } = await db.query(
    `SELECT
       COUNT(*) as total_tasks,
       SUM(total_tokens) as total_tokens_used,
       SUM(baseline_tokens) as total_baseline_tokens,
       COUNT(CASE WHEN status='done' THEN 1 END) as completed_tasks
     FROM rt_tasks WHERE volume_id=$1`,
    [volumeId]
  );

  return {
    overview: { ...(aggStats[0] || {}), ...(taskStats[0] || {}) },
    byAgent,
    byStatus,
    byCategory,
    timeline: timeline.reverse(),
    topEntities,
    decisions,
  };
}
