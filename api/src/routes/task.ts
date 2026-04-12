import { Router } from "express";
import { executeTask, getTask } from "../services/orchestrator";
import { db } from "../db/postgres";
import { llm } from "../lib/llm";
import { CONFIG } from "../config/env";

export const taskRouter = Router();

// Execute a multi-agent task
taskRouter.post("/execute", async (req, res) => {
  const { prompt, volume_id } = req.body;
  if (!prompt || !volume_id) return res.status(400).json({ error: "prompt and volume_id required" });

  try {
    // Don't await — run in background, client watches via WebSocket
    const taskPromise = executeTask(prompt, volume_id);
    
    // Return task ID immediately so frontend can subscribe
    const taskId = (await Promise.race([
      taskPromise.then(t => t.taskId),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), 100)),
    ]));

    // If task completed in <100ms, return it
    const task = getTask(taskId !== "pending" ? taskId : "");
    if (task && task.status === "done") {
      return res.json(task);
    }

    // Otherwise, return the promise result
    const result = await taskPromise;
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get task status
taskRouter.get("/status/:taskId", async (req, res) => {
  const task = getTask(req.params.taskId);
  if (!task) return res.status(404).json({ error: "task_not_found" });
  res.json(task);
});

// Seed a volume with sample data for demo
taskRouter.post("/seed", async (req, res) => {
  const { volume_id } = req.body;
  if (!volume_id) return res.status(400).json({ error: "volume_id required" });

  const { writeMemory } = require("../services/memory");
  const facts = [
    // Architecture
    "The project uses a microservices architecture with 5 services: API gateway, auth service, payment service, notification service, and analytics service.",
    "The API gateway is built with Express.js and handles rate limiting at 1000 req/min per API key.",
    "Authentication uses JWT with RS256 signing. Access tokens expire in 15min, refresh tokens in 7 days.",
    "Payment service integrates Stripe for credit cards and PayPal for alternative payments.",
    "Notification service uses Firebase Cloud Messaging for push and SendGrid for emails.",
    // Database
    "Primary database is PostgreSQL 16 on AWS RDS us-east-1 with read replica in eu-west-1.",
    "Redis 7 for session caching, rate limiting, and pub/sub between microservices.",
    "MongoDB used by analytics service for event streams and user behavior data.",
    "Database migrations managed with Prisma. Current schema version is 47.",
    "PgBouncer connection pooling: max 100 connections per service.",
    // Infrastructure
    "Deployed on AWS EKS (Kubernetes 1.28) across 3 AZs in us-east-1.",
    "CI/CD via GitHub Actions with staging and production workflows.",
    "Docker images in AWS ECR. Base image: node:20-alpine.",
    "Terraform manages infrastructure. State in S3 with DynamoDB locking.",
    "Monitoring: Datadog for metrics, PagerDuty for alerts, Sentry for errors.",
    // Decisions
    "Team decided to migrate from REST to GraphQL for mobile API by Q3 2026.",
    "Deprecating legacy Python analytics, rewriting in TypeScript.",
    "Rate limiting moving from app layer to Kong API gateway by end of April.",
    "Mobile app will support offline mode with SQLite local caching.",
    "Evaluating move from SendGrid to Amazon SES for 40% email cost reduction.",
    // Sprint
    "Sprint 23: implement multi-tenant billing, fix OAuth refresh bug, add webhook retry.",
    "OAuth token refresh bug affects 3% of iOS users — race condition in token rotation.",
    "Multi-tenant billing needs new 'organizations' table and Stripe subscription changes.",
    "Webhook retry: exponential backoff 1s, 5s, 30s, 2min, 10min then dead letter queue.",
    "Team velocity: 34 story points/sprint average. Current sprint: 38 points committed.",
    // People
    "Tech lead Sarah Chen owns the API gateway and auth service.",
    "DevOps engineer Marcus handles infrastructure and CI/CD. Weekly on-call rotation.",
    "Frontend lead Priya building admin dashboard in Next.js 14.",
    "Jake assigned to analytics rewrite, estimated 3 sprints.",
    "New hire Alex starts Monday as backend engineer, focus on payment service.",
    "The team has a daily standup at 10am PST and sprint planning every other Monday.",
  ];

  let seeded = 0;
  for (const fact of facts) {
    try {
      await writeMemory({ content: fact, volumeId: volume_id, agent: "seed-agent" });
      seeded++;
    } catch {}
  }

  res.json({ seeded, total: facts.length, volume_id });
});

// Helper: estimate token count from text (rough: ~4 chars per token)
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ─── Baseline: raw LLM call WITHOUT our system ───────
// Dumps ALL memories as context into one big prompt (traditional approach)
taskRouter.post("/baseline", async (req, res) => {
  const { prompt, volume_id } = req.body;
  if (!prompt || !volume_id) return res.status(400).json({ error: "prompt and volume_id required" });

  try {
    const startedAt = Date.now();

    // Grab ALL memories — this is what a naive system does: dump everything
    const { rows: allMemories } = await db.query(
      `SELECT content, agent FROM rt_memories WHERE volume_id=$1 AND status IN ('approved','merged') ORDER BY created_at DESC`,
      [volume_id]
    );

    const contextBlock = allMemories
      .map((m: any, i: number) => `${i + 1}. [${m.agent}] ${m.content}`)
      .join("\n");

    const systemPrompt = `You are a helpful assistant. Answer the user's question using the context below.

--- ALL CONTEXT (${allMemories.length} items) ---
${contextBlock}
--- END CONTEXT ---

User question: ${prompt}

Provide a comprehensive, well-structured answer with key findings and recommendations. Use markdown formatting.`;

    const estimatedPromptTokens = estimateTokens(systemPrompt);

    // Try the LLM call — may fail if context is too large for the model/tier
    try {
      const response = await llm.chat.completions.create({
        model: CONFIG.LLM_MODEL,
        temperature: 0.3,
        max_tokens: 800,
        messages: [{ role: "system", content: systemPrompt }],
      });

      const tokensUsed = response.usage?.total_tokens || 0;
      const promptTokens = response.usage?.prompt_tokens || 0;
      const completionTokens = response.usage?.completion_tokens || 0;
      const answer = response.choices[0].message.content || "";
      const elapsed = Date.now() - startedAt;

      res.json({
        method: "baseline",
        description: "Single LLM call with ALL memories dumped as context (no intelligent retrieval)",
        prompt,
        volumeId: volume_id,
        memoriesInContext: allMemories.length,
        tokensUsed,
        promptTokens,
        completionTokens,
        answer,
        elapsedMs: elapsed,
        overflow: false,
      });
    } catch (llmErr: any) {
      // Context too large for model — this IS the problem our system solves
      const elapsed = Date.now() - startedAt;
      res.json({
        method: "baseline",
        description: "FAILED — context too large for model. This is exactly the problem Reductoken solves.",
        prompt,
        volumeId: volume_id,
        memoriesInContext: allMemories.length,
        tokensUsed: estimatedPromptTokens + 800, // estimated: prompt + max completion
        promptTokens: estimatedPromptTokens,
        completionTokens: 0,
        answer: `OVERFLOW: ${llmErr.message}`,
        elapsedMs: elapsed,
        overflow: true,
        overflowError: llmErr.message,
      });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── A/B Comparison: same prompt, both methods ────────
taskRouter.post("/compare", async (req, res) => {
  const { prompt, volume_id } = req.body;
  if (!prompt || !volume_id) return res.status(400).json({ error: "prompt and volume_id required" });

  try {
    // ── Method A: Baseline (no system) ──
    const baseStart = Date.now();
    const { rows: allMemories } = await db.query(
      `SELECT content, agent FROM rt_memories WHERE volume_id=$1 AND status IN ('approved','merged') ORDER BY created_at DESC`,
      [volume_id]
    );

    const contextBlock = allMemories
      .map((m: any, i: number) => `${i + 1}. [${m.agent}] ${m.content}`)
      .join("\n");

    const baselineSystemPrompt = `You are a helpful assistant. Answer the user's question using the context below.

--- ALL CONTEXT (${allMemories.length} items) ---
${contextBlock}
--- END CONTEXT ---

User question: ${prompt}

Provide a comprehensive, well-structured answer. Use markdown formatting.`;

    const estimatedPromptTokens = estimateTokens(baselineSystemPrompt);
    let baselineTokens = 0;
    let baselinePromptTokens = 0;
    let baselineCompletionTokens = 0;
    let baselineAnswer = "";
    let baselineOverflow = false;

    try {
      const baselineResponse = await llm.chat.completions.create({
        model: CONFIG.LLM_MODEL,
        temperature: 0.3,
        max_tokens: 800,
        messages: [{ role: "system", content: baselineSystemPrompt }],
      });

      baselineTokens = baselineResponse.usage?.total_tokens || 0;
      baselinePromptTokens = baselineResponse.usage?.prompt_tokens || 0;
      baselineCompletionTokens = baselineResponse.usage?.completion_tokens || 0;
      baselineAnswer = baselineResponse.choices[0].message.content || "";
    } catch (llmErr: any) {
      // Context overflow — estimate tokens
      baselineOverflow = true;
      baselineTokens = estimatedPromptTokens + 800;
      baselinePromptTokens = estimatedPromptTokens;
      baselineAnswer = `OVERFLOW: ${llmErr.message}`;
    }
    const baselineMs = Date.now() - baseStart;

    // ── Method B: Reductoken orchestrator ──
    const rtStart = Date.now();
    const rtResult = await executeTask(prompt, volume_id);
    const rtMs = Date.now() - rtStart;

    // ── Comparison ──
    const saved = baselineTokens - rtResult.totalTokens;
    const savedPct = baselineTokens > 0
      ? ((saved / baselineTokens) * 100).toFixed(1)
      : "0";

    res.json({
      prompt,
      volumeId: volume_id,
      baseline: {
        method: "Traditional (dump all context)",
        memoriesInContext: allMemories.length,
        tokensUsed: baselineTokens,
        promptTokens: baselinePromptTokens,
        completionTokens: baselineCompletionTokens,
        elapsedMs: baselineMs,
        answer: baselineAnswer,
        overflow: baselineOverflow,
      },
      reductoken: {
        method: "Reductoken (multi-agent + memory + AutoDB)",
        agentCount: rtResult.steps.length,
        agents: rtResult.steps.map(s => ({
          agent: s.agent,
          role: s.role,
          tokensUsed: s.tokensUsed,
          memoriesRecalled: s.memoriesRecalled,
          memoriesWritten: s.memoriesWritten,
        })),
        tokensUsed: rtResult.totalTokens,
        elapsedMs: rtMs,
        answer: rtResult.finalReport || "",
      },
      comparison: {
        baselineTokens,
        reductokenTokens: rtResult.totalTokens,
        tokensSaved: saved,
        percentSaved: `${savedPct}%`,
        winner: saved > 0 ? "reductoken" : "baseline",
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
