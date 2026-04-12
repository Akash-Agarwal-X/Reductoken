import { Router } from "express";
import {
  indexFile,
  indexGitHubRepo,
  analyzeImpact,
  getGraph,
  searchNodes,
  listRepos,
} from "../services/dependencies";

export const dependenciesRouter = Router();

// POST /dependencies/index/github — Index a GitHub repo's dependency graph
dependenciesRouter.post("/index/github", async (req, res) => {
  const { token, repo, volume_id, extensions } = req.body;
  if (!token || !repo || !volume_id) {
    return res.status(400).json({ error: "token, repo, and volume_id required" });
  }
  if (!/^(ghp_|github_pat_)[A-Za-z0-9_]+$/.test(token)) {
    return res.status(400).json({ error: "Invalid GitHub token format." });
  }

  try {
    const result = await indexGitHubRepo({ token, repo, volumeId: volume_id, extensions });
    res.json({ status: "indexed", ...result });
  } catch (err: any) {
    if (err.response?.status === 401) return res.status(401).json({ error: "Invalid GitHub token." });
    if (err.response?.status === 404) return res.status(404).json({ error: `Repository "${repo}" not found.` });
    res.status(500).json({ error: err.message });
  }
});

// POST /dependencies/index/file — Index a single file manually
dependenciesRouter.post("/index/file", async (req, res) => {
  const { repo, file_path, code, volume_id } = req.body;
  if (!repo || !file_path || !code || !volume_id) {
    return res.status(400).json({ error: "repo, file_path, code, and volume_id required" });
  }

  try {
    const result = await indexFile({ repo, filePath: file_path, code, volumeId: volume_id });
    res.json({ status: "indexed", ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /dependencies/impact — Analyze the impact of changing a symbol
dependenciesRouter.post("/impact", async (req, res) => {
  const { repo, symbol, change_description, max_depth } = req.body;
  if (!repo || !symbol || !change_description) {
    return res.status(400).json({ error: "repo, symbol, and change_description required" });
  }

  try {
    const result = await analyzeImpact({
      repo,
      symbol,
      changeDescription: change_description,
      maxDepth: max_depth,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /dependencies/graph — Get the full dependency graph (optionally filtered by volume)
dependenciesRouter.get("/graph", async (req, res) => {
  try {
    const result = await getGraph(req.query.volume_id as string | undefined);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /dependencies/search — Semantic search for symbols
dependenciesRouter.get("/search", async (req, res) => {
  const { q, limit } = req.query;
  if (!q) return res.status(400).json({ error: "q (query) required" });

  try {
    const results = await searchNodes(q as string, Number(limit) || 10);
    res.json({ results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /dependencies/repos — List all indexed repos
dependenciesRouter.get("/repos", async (_req, res) => {
  try {
    const repos = await listRepos();
    res.json({ repos });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
