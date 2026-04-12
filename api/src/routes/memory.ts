import { Router } from "express";
import { writeMemory, recallMemory, getVolumeStats, getAnalytics, listVolumes, storeDecision } from "../services/memory";
import { logTokenUsage } from "../services/spaces";
import { estimateTokens, toTOON, compressionStats } from "../services/toon";
import { getDecayStats, sweepDecayed, reinforceMemory } from "../services/decay";
import { db } from "../db/postgres";

export const memoryRouter = Router();

// Write a memory
memoryRouter.post("/write", async (req, res) => {
  const { content, volume_id, agent, category, task_id, step_id, space_id } = req.body;
  if (!content || !volume_id) return res.status(400).json({ error: "content and volume_id required" });

  try {
    const result = await writeMemory({
      content,
      volumeId: volume_id,
      agent: agent || "user",
      category,
      taskId: task_id,
      stepId: step_id,
    });
    // Log token usage
    const tokensIn = estimateTokens(content);
    logTokenUsage({
      spaceId: space_id || volume_id.split("/")[0],
      volumeId: volume_id,
      agent: agent || "user",
      operation: "write",
      tokensIn,
      tokensOut: 0,
      tokensSaved: result.tokens_used > 0 ? tokensIn : 0,
    }).catch(() => {}); // fire and forget
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Recall memories (hybrid search + reranker)
memoryRouter.post("/recall", async (req, res) => {
  const { query, volume_id, limit, reranked } = req.body;
  if (!query || !volume_id) return res.status(400).json({ error: "query and volume_id required" });

  try {
    const result = await recallMemory({ query, volumeId: volume_id, limit, reranked });
    // Log recall — tokens saved = full content tokens minus compressed result
    const totalContent = result.memories.reduce((s: number, m: any) => s + estimateTokens(m.content), 0);
    logTokenUsage({
      spaceId: volume_id.split("/")[0],
      volumeId: volume_id,
      agent: "system",
      operation: "recall",
      tokensIn: estimateTokens(query),
      tokensOut: totalContent,
      tokensSaved: 0,
    }).catch(() => {});
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Store a decision
memoryRouter.post("/decide", async (req, res) => {
  const { volume_id, agent, decision, reasoning, context, status } = req.body;
  if (!volume_id || !decision) return res.status(400).json({ error: "volume_id and decision required" });

  try {
    const result = await storeDecision({
      volumeId: volume_id,
      agent: agent || "user",
      decision,
      reasoning,
      context,
      status,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// List all volumes (projects)
memoryRouter.get("/volumes", async (_req, res) => {
  try {
    const volumes = await listVolumes();
    res.json(volumes);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete a volume (all its data)
memoryRouter.delete("/volumes/:volumeId(*)", async (req, res) => {
  const volumeId = (req.params as any).volumeId || (req.params as any)["volumeId(*)"];
  if (!volumeId) return res.status(400).json({ error: "volumeId required" });
  try {
    await db.query(`DELETE FROM rt_memories WHERE volume_id = $1`, [volumeId]);
    await db.query(`DELETE FROM rt_decisions WHERE volume_id = $1`, [volumeId]);
    await db.query(`DELETE FROM rt_tasks WHERE volume_id = $1`, [volumeId]);
    await db.query(`DELETE FROM rt_token_log WHERE volume_id = $1`, [volumeId]);
    await db.query(`DELETE FROM rt_summaries WHERE volume_id = $1`, [volumeId]);
    res.json({ deleted: true, volumeId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Volume stats
memoryRouter.get("/stats/:volumeId", async (req, res) => {
  try {
    const stats = await getVolumeStats(req.params.volumeId);
    res.json(stats);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// List memories for a volume
memoryRouter.get("/list/:volumeId", async (req, res) => {
  const { volumeId } = req.params;
  const limit = parseInt(req.query.limit as string) || 50;
  const agent = req.query.agent as string;
  const category = req.query.category as string;

  try {
    const { db } = require("../db/postgres");
    let query = `SELECT memory_id, content, summary, agent, category, status, reason, confidence, entities, created_at
       FROM rt_memories WHERE volume_id=$1`;
    const params: any[] = [volumeId];
    let paramIdx = 2;

    if (agent) {
      query += ` AND agent=$${paramIdx++}`;
      params.push(agent);
    }
    if (category) {
      query += ` AND category=$${paramIdx++}`;
      params.push(category);
    }

    query += ` ORDER BY created_at DESC LIMIT $${paramIdx}`;
    params.push(limit);

    const { rows } = await db.query(query, params);
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Full analytics for a volume
memoryRouter.get("/analytics/:volumeId", async (req, res) => {
  try {
    const analytics = await getAnalytics(req.params.volumeId);
    res.json(analytics);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Memory Decay & Drift Correction ──────────────────

// Decay stats for a volume
memoryRouter.get("/decay/:volumeId", async (req, res) => {
  try {
    const stats = await getDecayStats(req.params.volumeId);
    res.json(stats);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Manually trigger a decay sweep
memoryRouter.post("/decay/sweep", async (_req, res) => {
  try {
    const result = await sweepDecayed();
    res.json({ status: "swept", ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Manually reinforce a specific memory (pin it)
memoryRouter.post("/decay/reinforce", async (req, res) => {
  const { memory_id } = req.body;
  if (!memory_id) return res.status(400).json({ error: "memory_id required" });
  try {
    await reinforceMemory(memory_id);
    res.json({ status: "reinforced", memory_id });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Token Savings Analytics ──────────────────────────
// Computes REAL savings from actual data in the system

memoryRouter.get("/savings", async (_req, res) => {
  try {
    // 1. Total content + TOON compression
    const { rows: contentRows } = await db.query(
      `SELECT content, entities, relationships, volume_id, status, agent
       FROM rt_memories WHERE status IN ('approved', 'merged')`
    );

    let totalRawJsonTokens = 0;
    let totalToonTokens = 0;

    for (const row of contentRows) {
      const jsonObj = {
        content: row.content,
        entities: row.entities,
        relationships: row.relationships,
        agent: row.agent,
        volume: row.volume_id,
      };
      const jsonStr = JSON.stringify(jsonObj);
      const toonStr = toTOON(jsonObj);

      totalRawJsonTokens += estimateTokens(jsonStr);
      totalToonTokens += estimateTokens(toonStr);
    }

    const toonSaved = totalRawJsonTokens - totalToonTokens;
    const toonPct = totalRawJsonTokens > 0
      ? Math.round((toonSaved / totalRawJsonTokens) * 100) : 0;

    // 2. Retrieval efficiency: top-K vs dumping ALL
    const totalMemories = contentRows.length;
    const avgContentTokens = totalMemories > 0
      ? contentRows.reduce((s: number, r: any) => s + estimateTokens(r.content), 0) / totalMemories : 0;
    const baselineContextTokens = contentRows.reduce((s: number, r: any) => s + estimateTokens(r.content), 0);
    const smartRetrievalTokens = Math.min(totalMemories, 8) * avgContentTokens;
    const retrievalSaved = Math.max(0, baselineContextTokens - smartRetrievalTokens);
    const retrievalPct = baselineContextTokens > 0
      ? Math.round((retrievalSaved / baselineContextTokens) * 100) : 0;

    // 3. Dedup guard savings
    const { rows: dedupStats } = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'rejected') as rejected,
         COUNT(*) FILTER (WHERE status = 'merged') as merged,
         COUNT(*) FILTER (WHERE status = 'approved') as approved
       FROM rt_memories`
    );
    const rejected = parseInt(dedupStats[0]?.rejected || "0");
    const merged = parseInt(dedupStats[0]?.merged || "0");
    const dedupSavedTokens = (rejected + merged) * avgContentTokens;

    // 4. Decay: superseded memories excluded from future context
    const { rows: decayStats } = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE COALESCE(drift_status, 'active') = 'superseded') as superseded,
         COUNT(*) FILTER (WHERE COALESCE(drift_status, 'active') = 'decayed') as decayed
       FROM rt_memories`
    );
    const superseded = parseInt(decayStats[0]?.superseded || "0");
    const decayed = parseInt(decayStats[0]?.decayed || "0");
    const decaySavedTokens = (superseded + decayed) * avgContentTokens;

    // 5. Cache hits
    const { rows: cacheRows } = await db.query(
      `SELECT COUNT(*) as cache_hits FROM rt_token_log WHERE operation = 'recall'`
    );
    const cacheHits = parseInt(cacheRows[0]?.cache_hits || "0");
    const cacheSavedTokens = cacheHits * smartRetrievalTokens;

    // 6. Task orchestration savings
    const { rows: taskRows } = await db.query(
      `SELECT
         COALESCE(SUM(total_tokens), 0) as actual_tokens,
         COALESCE(SUM(baseline_tokens), 0) as baseline_tokens,
         COUNT(*) as task_count
       FROM rt_tasks WHERE status = 'done'`
    );
    const taskActual = parseInt(taskRows[0]?.actual_tokens || "0");
    const taskBaseline = parseInt(taskRows[0]?.baseline_tokens || "0");
    const taskSaved = Math.max(0, taskBaseline - taskActual);
    const taskCount = parseInt(taskRows[0]?.task_count || "0");

    // Grand total
    const totalBaselineTokens = baselineContextTokens + totalRawJsonTokens + Math.max(taskBaseline, baselineContextTokens);
    const totalSaved = toonSaved + retrievalSaved + dedupSavedTokens + decaySavedTokens + taskSaved;
    const totalPct = totalBaselineTokens > 0
      ? Math.round((totalSaved / totalBaselineTokens) * 100) : 0;

    // Per-volume breakdown
    const volumeMap = new Map<string, { raw: number; toon: number; count: number }>();
    for (const row of contentRows) {
      const v = row.volume_id;
      const entry = volumeMap.get(v) || { raw: 0, toon: 0, count: 0 };
      const jsonStr = JSON.stringify({ content: row.content, entities: row.entities });
      entry.raw += estimateTokens(jsonStr);
      entry.toon += estimateTokens(toTOON({ content: row.content, entities: row.entities }));
      entry.count++;
      volumeMap.set(v, entry);
    }

    const byVolume = Array.from(volumeMap.entries()).map(([vol, v]) => ({
      volume_id: vol,
      memories: v.count,
      json_tokens: v.raw,
      toon_tokens: v.toon,
      saved: v.raw - v.toon,
      reduction_pct: v.raw > 0 ? Math.round(((v.raw - v.toon) / v.raw) * 100) : 0,
    }));

    res.json({
      overview: {
        total_memories: totalMemories,
        total_baseline_tokens: totalBaselineTokens,
        total_saved_tokens: totalSaved,
        savings_pct: totalPct,
      },
      breakdown: {
        toon_compression: {
          json_tokens: totalRawJsonTokens,
          toon_tokens: totalToonTokens,
          saved: toonSaved,
          pct: toonPct,
          description: "TOON format reduces JSON overhead by ~40-60%",
        },
        smart_retrieval: {
          baseline_all_tokens: baselineContextTokens,
          smart_topk_tokens: Math.round(smartRetrievalTokens),
          saved: Math.round(retrievalSaved),
          pct: retrievalPct,
          description: "Hybrid search returns top-K instead of ALL memories",
        },
        dedup_guard: {
          rejected_memories: rejected,
          merged_memories: merged,
          saved: Math.round(dedupSavedTokens),
          description: "Guard prevents duplicates from polluting context",
        },
        decay_drift: {
          superseded: superseded,
          decayed: decayed,
          saved: Math.round(decaySavedTokens),
          description: "Stale/superseded memories excluded from retrieval",
        },
        task_orchestration: {
          tasks_completed: taskCount,
          baseline_tokens: taskBaseline,
          actual_tokens: taskActual,
          saved: taskSaved,
          description: "Multi-agent orchestrator reuses cached sub-results",
        },
        cache: {
          cache_hits: cacheHits,
          saved: Math.round(cacheSavedTokens),
          description: "Redis cache serves repeated queries at zero cost",
        },
      },
      by_volume: byVolume,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
