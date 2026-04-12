import { Router } from "express";
import { getContext, updateProjectSummary } from "../services/context";

export const contextRouter = Router();

// ─── GET CONTEXT (the killer endpoint) ────────────────
// Returns minimum tokens needed for an agent to do its job
contextRouter.post("/", async (req, res) => {
  const { task, volume_id, role, session_id, max_tokens } = req.body;
  if (!task || !volume_id) {
    return res.status(400).json({ error: "task and volume_id required" });
  }

  try {
    const result = await getContext({
      task,
      volumeId: volume_id,
      role,
      sessionId: session_id,
      maxTokens: max_tokens,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Refresh project summary ──────────────────────────
contextRouter.post("/summarize/:volumeId", async (req, res) => {
  try {
    const summary = await updateProjectSummary(req.params.volumeId);
    res.json({ summary, status: "updated" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
