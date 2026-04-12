import { Router } from "express";
import { writeMemory, recallMemory, getVolumeStats, getAnalytics, listVolumes, storeDecision } from "../services/memory";
import { logTokenUsage } from "../services/spaces";
import { estimateTokens } from "../services/toon";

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
