import { Router } from "express";
import axios from "axios";
import { writeMemory } from "../services/memory";

export const connectorsRouter = Router();

const GH_API = "https://api.github.com";

function ghHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

// POST /connectors/github — real sync: pulls README, issues, PRs from a repo
connectorsRouter.post("/github", async (req, res) => {
  const { token, repo, volume_id } = req.body;
  if (!token || !repo || !volume_id) {
    return res.status(400).json({ error: "token, repo, and volume_id required" });
  }

  // Validate token format (PAT or fine-grained)
  if (!/^(ghp_|github_pat_)[A-Za-z0-9_]+$/.test(token)) {
    return res.status(400).json({ error: "Invalid GitHub token format. Use a Personal Access Token." });
  }

  const headers = ghHeaders(token);
  const results: { type: string; title: string; status: string }[] = [];

  try {
    // 1. Verify repo access
    const repoRes = await axios.get(`${GH_API}/repos/${repo}`, { headers });
    const repoData = repoRes.data;

    // Write repo metadata
    await writeMemory({
      content: `GitHub repo: ${repoData.full_name}. Description: ${repoData.description || "N/A"}. Language: ${repoData.language || "N/A"}. Stars: ${repoData.stargazers_count}. Default branch: ${repoData.default_branch}.`,
      volumeId: volume_id,
      agent: "github-connector",
      category: "connector-metadata",
    });
    results.push({ type: "repo", title: repoData.full_name, status: "synced" });

    // 2. Fetch README
    try {
      const readmeRes = await axios.get(`${GH_API}/repos/${repo}/readme`, { headers });
      const readmeContent = Buffer.from(readmeRes.data.content, "base64").toString("utf-8");
      const trimmed = readmeContent.slice(0, 4000); // cap size
      await writeMemory({
        content: `README for ${repo}:\n${trimmed}`,
        volumeId: volume_id,
        agent: "github-connector",
        category: "documentation",
      });
      results.push({ type: "readme", title: "README.md", status: "synced" });
    } catch {
      results.push({ type: "readme", title: "README.md", status: "not_found" });
    }

    // 3. Fetch open issues (up to 15)
    try {
      const issuesRes = await axios.get(`${GH_API}/repos/${repo}/issues`, {
        headers,
        params: { state: "open", per_page: 15, sort: "updated", direction: "desc" },
      });
      for (const issue of issuesRes.data) {
        if (issue.pull_request) continue; // skip PRs in issues endpoint
        const body = (issue.body || "").slice(0, 2000);
        const labels = (issue.labels || []).map((l: any) => l.name).join(", ");
        await writeMemory({
          content: `Issue #${issue.number}: ${issue.title}\nLabels: ${labels || "none"}\nState: ${issue.state}\n\n${body}`,
          volumeId: volume_id,
          agent: "github-connector",
          category: "issue",
        });
        results.push({ type: "issue", title: `#${issue.number} ${issue.title}`, status: "synced" });
      }
    } catch {
      results.push({ type: "issues", title: "Issues", status: "error" });
    }

    // 4. Fetch recent PRs (up to 10)
    try {
      const prsRes = await axios.get(`${GH_API}/repos/${repo}/pulls`, {
        headers,
        params: { state: "all", per_page: 10, sort: "updated", direction: "desc" },
      });
      for (const pr of prsRes.data) {
        const body = (pr.body || "").slice(0, 2000);
        await writeMemory({
          content: `PR #${pr.number}: ${pr.title}\nState: ${pr.state}${pr.merged_at ? " (merged)" : ""}\nAuthor: ${pr.user?.login || "unknown"}\n\n${body}`,
          volumeId: volume_id,
          agent: "github-connector",
          category: "pull_request",
        });
        results.push({ type: "pr", title: `#${pr.number} ${pr.title}`, status: "synced" });
      }
    } catch {
      results.push({ type: "prs", title: "Pull Requests", status: "error" });
    }

    res.json({
      status: "connected",
      repo: repoData.full_name,
      volume_id,
      synced: results.filter((r) => r.status === "synced").length,
      items: results,
    });
  } catch (err: any) {
    if (err.response?.status === 401) {
      return res.status(401).json({ error: "Invalid or expired GitHub token." });
    }
    if (err.response?.status === 404) {
      return res.status(404).json({ error: `Repository "${repo}" not found. Check the name or token permissions.` });
    }
    res.status(500).json({ error: err.message });
  }
});
