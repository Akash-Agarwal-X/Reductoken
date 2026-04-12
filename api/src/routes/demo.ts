import { Router } from "express";
import { writeMemory, recallMemory, storeDecision } from "../services/memory";
import { getDecayStats, sweepDecayed } from "../services/decay";
import { broadcastAll } from "../ws/server";
import { executeTask } from "../services/orchestrator";

export const demoRouter = Router();

const VOLUME = "agent-demo";

// ─── Scenario Scripts ─────────────────────────────────
// Each agent is a sequence of realistic actions

interface Action {
  agent: string;
  type: "write" | "recall" | "decide" | "drift" | "task" | "pause";
  content?: string;
  query?: string;
  decision?: string;
  reasoning?: string;
  driftOld?: string;
  driftNew?: string;
  prompt?: string;
  delayMs: number;
}

const SCENARIO: Action[] = [
  // ── Phase 1: Code Agent explores & stores architecture knowledge ──
  { agent: "code-agent", type: "pause", delayMs: 0 },
  { agent: "code-agent", type: "write", delayMs: 600,
    content: "The API gateway uses Express.js with JWT RS256 auth. Access tokens expire in 15min, refresh tokens in 7 days. Rate limit: 1000 req/min per key." },
  { agent: "code-agent", type: "write", delayMs: 800,
    content: "Payment service integrates Stripe for credit cards. Webhook handler at POST /webhooks/stripe with signature verification using STRIPE_WEBHOOK_SECRET." },
  { agent: "code-agent", type: "write", delayMs: 500,
    content: "Database is PostgreSQL 16 with pgvector extension. Connection pool via PgBouncer, max 100 connections. Migrations managed by Prisma, current schema v47." },
  { agent: "code-agent", type: "write", delayMs: 700,
    content: "Redis 7 handles session caching, rate limiting counters, and pub/sub messaging between microservices. Deployed as Redis cluster with 3 nodes." },

  // ── Phase 2: Research Agent reads docs, stores findings ──
  { agent: "research-agent", type: "recall", delayMs: 1200,
    query: "What database and caching setup do we use?" },
  { agent: "research-agent", type: "write", delayMs: 900,
    content: "Performance analysis: p99 latency is 340ms on /api/search endpoint. Root cause: missing GIN index on search_vector column. Adding index expected to reduce to <50ms." },
  { agent: "research-agent", type: "write", delayMs: 600,
    content: "Security audit found: Stripe webhook endpoint lacks IP allowlisting. Stripe sends webhooks from known IP ranges. Recommend adding middleware to validate source IP." },
  { agent: "research-agent", type: "decide", delayMs: 800,
    decision: "Add GIN index on search_vector for rt_memories table",
    reasoning: "p99 latency 340ms is unacceptable. GIN index reduces full-text search from sequential scan to index scan. Expected improvement: 7x faster." },

  // ── Phase 3: Ops Agent discovers infra details ──
  { agent: "ops-agent", type: "write", delayMs: 700,
    content: "Kubernetes deployment on EKS 1.28 across 3 AZs in us-east-1. Auto-scaling: min 2 pods, max 8 pods, target CPU 70%." },
  { agent: "ops-agent", type: "write", delayMs: 500,
    content: "CI/CD pipeline: GitHub Actions → build Docker image → push to ECR → deploy via ArgoCD. Average deploy time: 4 minutes." },
  { agent: "ops-agent", type: "recall", delayMs: 1000,
    query: "What monitoring and alerting do we have?" },
  { agent: "ops-agent", type: "write", delayMs: 600,
    content: "Monitoring stack: Datadog for metrics and APM traces. PagerDuty for on-call alerts. Sentry for error tracking. Uptime Robot for external health checks." },

  // ── Phase 4: Code Agent discovers a change → DRIFT CORRECTION ──
  { agent: "code-agent", type: "drift", delayMs: 1500,
    driftOld: "Redis 7 handles session caching, rate limiting counters, and pub/sub messaging between microservices. Deployed as Redis cluster with 3 nodes.",
    driftNew: "Redis 7 handles session caching and rate limiting. Pub/sub migrated to Kafka for better throughput. Redis still runs as 3-node cluster but pub/sub topics are deprecated." },
  { agent: "code-agent", type: "decide", delayMs: 800,
    decision: "Migrate remaining pub/sub consumers from Redis to Kafka by end of sprint",
    reasoning: "Pub/sub already moved to Kafka. Three services still subscribe to Redis channels. Need to update notification-service, billing-service, and analytics-service." },

  // ── Phase 5: Research Agent asks a cross-agent question ──
  { agent: "research-agent", type: "recall", delayMs: 1200,
    query: "What changed about our messaging architecture?" },
  { agent: "research-agent", type: "write", delayMs: 700,
    content: "Impact analysis: Kafka migration affects 3 services. notification-service uses Redis SUBSCRIBE for real-time alerts. billing-service uses it for payment events. analytics-service for click tracking." },

  // ── Phase 6: Multi-agent task with orchestrator ──
  { agent: "orchestrator", type: "task", delayMs: 2000,
    prompt: "What are the top 3 risks to our deployment pipeline and how should we mitigate them?" },

  // ── Phase 7: More drift + final recall ──
  { agent: "ops-agent", type: "drift", delayMs: 1200,
    driftOld: "CI/CD pipeline: GitHub Actions → build Docker image → push to ECR → deploy via ArgoCD. Average deploy time: 4 minutes.",
    driftNew: "CI/CD pipeline: GitHub Actions → build Docker image → push to ECR → deploy via ArgoCD. Deploy time reduced from 4min to 90s after enabling parallel builds and layer caching." },
  { agent: "code-agent", type: "recall", delayMs: 1000,
    query: "deployment pipeline and infrastructure" },
];

// ─── Simulation Runner ────────────────────────────────

let isRunning = false;

demoRouter.post("/simulate", async (req, res) => {
  if (isRunning) return res.status(409).json({ error: "Simulation already running" });
  isRunning = true;

  const events: any[] = [];

  // Return immediately — results stream via WebSocket
  res.json({ status: "started", volume: VOLUME, total_actions: SCENARIO.length });

  broadcastAll({ type: "demo_started", volume: VOLUME, total_actions: SCENARIO.length });

  try {
    let step = 0;
    for (const action of SCENARIO) {
      step++;

      // Pace the simulation
      await sleep(action.delayMs);

      const event: any = {
        step,
        total: SCENARIO.length,
        agent: action.agent,
        action: action.type,
        timestamp: new Date().toISOString(),
      };

      try {
        switch (action.type) {
          case "write": {
            const result = await writeMemory({
              content: action.content!,
              volumeId: VOLUME,
              agent: action.agent,
            });
            event.result = {
              memoryId: result.memoryId,
              decision: result.decision,
              reason: result.reason,
              confidence: result.confidence,
              tokens_used: result.tokens_used,
              entities: result.entities?.slice(0, 5),
              content_preview: action.content!.slice(0, 120),
            };
            break;
          }

          case "recall": {
            const result = await recallMemory({
              query: action.query!,
              volumeId: VOLUME,
              limit: 5,
            });
            event.result = {
              query: action.query,
              found: result.memories.length,
              source: result.source,
              top_results: result.memories.slice(0, 3).map(m => ({
                score: m.score,
                agent: m.agent,
                preview: m.content.slice(0, 100),
              })),
            };
            break;
          }

          case "decide": {
            const result = await storeDecision({
              volumeId: VOLUME,
              agent: action.agent,
              decision: action.decision!,
              reasoning: action.reasoning,
            });
            event.result = {
              decisionId: result.decisionId,
              decision: action.decision,
              reasoning: action.reasoning,
            };
            break;
          }

          case "drift": {
            // Write the old fact first (if it doesn't exist), then the new one
            // The new one will trigger drift correction
            await writeMemory({
              content: action.driftOld!,
              volumeId: VOLUME,
              agent: action.agent,
            });
            await sleep(300);
            const result = await writeMemory({
              content: action.driftNew!,
              volumeId: VOLUME,
              agent: action.agent,
            });
            event.result = {
              type: "drift_correction",
              old_preview: action.driftOld!.slice(0, 80),
              new_preview: action.driftNew!.slice(0, 80),
              decision: result.decision,
              memoryId: result.memoryId,
            };
            break;
          }

          case "task": {
            const result = await executeTask(action.prompt!, VOLUME);
            event.result = {
              taskId: result.taskId,
              status: result.status,
              steps: result.steps?.length || 0,
              report_preview: result.finalReport?.slice(0, 200),
              tokens_used: result.totalTokens,
              baseline_tokens: result.baselineTokens,
              savings: result.baselineTokens > 0
                ? `${((1 - result.totalTokens / result.baselineTokens) * 100).toFixed(1)}%`
                : "N/A",
            };
            break;
          }

          case "pause":
            event.result = { message: "ready" };
            break;
        }
      } catch (err: any) {
        event.error = err.message;
      }

      events.push(event);
      broadcastAll({ type: "demo_step", ...event });
    }

    // Final: decay stats
    const decay = await getDecayStats(VOLUME);
    const sweepResult = await sweepDecayed();

    broadcastAll({
      type: "demo_complete",
      volume: VOLUME,
      total_steps: events.length,
      summary: {
        writes: events.filter(e => e.action === "write").length,
        recalls: events.filter(e => e.action === "recall").length,
        decisions: events.filter(e => e.action === "decide").length,
        drifts: events.filter(e => e.action === "drift").length,
        tasks: events.filter(e => e.action === "task").length,
        decay_active: decay.active,
        decay_superseded: decay.superseded,
        decay_decayed: decay.decayed,
        avg_decay_score: decay.avg_decay_score,
        sweep: sweepResult,
      },
    });
  } catch (err: any) {
    broadcastAll({ type: "demo_error", error: err.message });
  } finally {
    isRunning = false;
  }
});

// Get current simulation status
demoRouter.get("/status", async (_req, res) => {
  try {
    const decay = await getDecayStats(VOLUME);
    res.json({ running: isRunning, volume: VOLUME, decay });
  } catch (err: any) {
    res.json({ running: isRunning, volume: VOLUME, error: err.message });
  }
});

// Reset demo volume
demoRouter.delete("/reset", async (_req, res) => {
  if (isRunning) return res.status(409).json({ error: "Cannot reset while running" });
  try {
    const { db } = require("../db/postgres");
    await db.query(`DELETE FROM rt_memories WHERE volume_id = $1`, [VOLUME]);
    await db.query(`DELETE FROM rt_decisions WHERE volume_id = $1`, [VOLUME]);
    await db.query(`DELETE FROM rt_tasks WHERE volume_id = $1`, [VOLUME]);
    res.json({ status: "reset", volume: VOLUME });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
