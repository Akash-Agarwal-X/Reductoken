import { Router } from "express";
import { getContext, updateProjectSummary } from "../services/context";
import { contextToTOON, compressionStats, estimateTokens } from "../services/toon";
import { logTokenUsage } from "../services/spaces";

export const contextRouter = Router();

// ─── GET CONTEXT (the killer endpoint) ────────────────
// Returns minimum tokens needed for an agent to do its job
// Pass format=toon for Token-Oriented Object Notation (extra ~40% savings)
contextRouter.post("/", async (req, res) => {
  const { task, volume_id, role, session_id, max_tokens, format } = req.body;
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

    // Log token usage
    const tokensOut = estimateTokens(result.context);
    logTokenUsage({
      spaceId: volume_id.split("/")[0],
      volumeId: volume_id,
      agent: role || "system",
      operation: "context",
      tokensIn: estimateTokens(task),
      tokensOut,
      tokensSaved: result.meta.memoriesUsed > 0 ? Math.max(0, tokensOut * 3 - tokensOut) : 0,
    }).catch(() => {});

    // If TOON format requested, also return compact version
    if (format === "toon") {
      const toon = contextToTOON(result.sections);
      const stats = compressionStats(result.context, toon);
      res.json({
        ...result,
        toon,
        toonMeta: {
          toonTokens: stats.toonTokens,
          jsonTokens: stats.jsonTokens,
          extraSavings: stats.reductionPct,
        },
      });
    } else {
      res.json(result);
    }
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
