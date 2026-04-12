import { Router } from "express";
import crypto from "crypto";
import axios from "axios";
import { indexFile, analyzeImpact, listRepos } from "../services/dependencies";
import { writeMemory } from "../services/memory";
import { CONFIG } from "../config/env";

export const webhooksRouter = Router();

const GH_API = "https://api.github.com";
const CODE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs", ".java"];

// ─── Verify GitHub webhook signature ──────────────────

function verifySignature(payload: string, signature: string | undefined, secret: string): boolean {
  if (!signature || !secret) return !secret; // skip verification if no secret configured
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

// ─── POST /webhooks/github — GitHub push webhook ──────
// Auto-reindexes changed files and runs impact analysis

webhooksRouter.post("/github", async (req, res) => {
  const event = req.headers["x-github-event"] as string;
  const signature = req.headers["x-hub-signature-256"] as string | undefined;
  const rawBody = JSON.stringify(req.body);

  // Verify signature if webhook secret is configured
  const webhookSecret = process.env.GITHUB_WEBHOOK_SECRET || "";
  if (webhookSecret && !verifySignature(rawBody, signature, webhookSecret)) {
    return res.status(401).json({ error: "Invalid signature" });
  }

  // Only handle push events
  if (event !== "push") {
    return res.json({ status: "ignored", event });
  }

  const { repository, commits, ref, installation } = req.body;
  const repo = repository?.full_name;

  if (!repo || !commits?.length) {
    return res.json({ status: "ignored", reason: "no commits" });
  }

  // Check if this repo is already indexed
  const repos = await listRepos();
  const indexed = repos.find(r => r.repo === repo);
  if (!indexed) {
    return res.json({ status: "ignored", reason: "repo not indexed" });
  }

  // Determine the GitHub token to use
  const token = process.env.GITHUB_PAT || "";
  if (!token) {
    return res.status(500).json({ error: "No GITHUB_PAT configured for webhook auto-indexing" });
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  // Collect all changed code files from commits
  const changedFiles = new Set<string>();
  for (const commit of commits) {
    for (const f of [...(commit.added || []), ...(commit.modified || [])]) {
      if (CODE_EXTENSIONS.some(ext => f.endsWith(ext))) {
        changedFiles.add(f);
      }
    }
  }

  if (changedFiles.size === 0) {
    return res.json({ status: "ok", reindexed: 0, reason: "no code files changed" });
  }

  // Determine volume_id from the first indexed entry
  // (We need the volume_id that was used when this repo was first indexed)
  const volumeId = `gh-${repo.replace("/", "-")}`;

  // Reindex changed files
  const results: Array<{ file: string; nodes: number; edges: number }> = [];
  const errors: string[] = [];

  for (const filePath of changedFiles) {
    try {
      const { data: blob } = await axios.get(`${GH_API}/repos/${repo}/contents/${filePath}?ref=${ref?.replace("refs/heads/", "")}`, { headers });
      const code = Buffer.from(blob.content, "base64").toString("utf-8");
      if (code.length < 50 || code.length > 15000) continue;

      const result = await indexFile({ repo, filePath, code, volumeId });
      results.push({ file: filePath, ...result });
    } catch (err: any) {
      errors.push(`${filePath}: ${err.message}`);
    }
  }

  // Auto-run impact analysis for each changed file's symbols
  const impacts: Array<{ symbol: string; summary: string; high_risk: number }> = [];
  for (const r of results) {
    if (r.nodes > 0) {
      // Get the commit message as change description
      const changeDesc = commits.map((c: any) => c.message).join("; ");
      try {
        // We analyze impact for the file-level node
        const impact = await analyzeImpact({
          repo,
          symbol: `[file] ${r.file}`,
          changeDescription: changeDesc,
        });
        if (impact.impacts.length > 0) {
          impacts.push({
            symbol: r.file,
            summary: impact.summary,
            high_risk: impact.impacts.filter(i => i.risk === "high").length,
          });

          // Auto-write impact findings to shared memory
          await writeMemory({
            content: `[auto-dependency] Push to ${repo} changed ${r.file}. ${impact.summary}`,
            volumeId,
            agent: "dependency-bot",
            category: "discovery",
          });
        }
      } catch {
        // Impact analysis is best-effort
      }
    }
  }

  res.json({
    status: "ok",
    repo,
    branch: ref,
    reindexed: results.length,
    total_nodes: results.reduce((s, r) => s + r.nodes, 0),
    total_edges: results.reduce((s, r) => s + r.edges, 0),
    impacts,
    errors: errors.length > 0 ? errors : undefined,
  });
});

// ─── GET /webhooks/status — Check webhook config ──────

webhooksRouter.get("/status", (_req, res) => {
  res.json({
    github_webhook: {
      endpoint: "/webhooks/github",
      secret_configured: !!process.env.GITHUB_WEBHOOK_SECRET,
      pat_configured: !!process.env.GITHUB_PAT,
    },
  });
});
