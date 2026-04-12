/**
 * Multi-Agent Workflow Test
 * 
 * Demonstrates independent agents communicating ONLY through Reductoken.
 * No shared memory, no chain, no conversation history between agents.
 * Each agent starts cold → reads context → works → writes back.
 * 
 * Flow:
 *   Agent 1 (Architect)  → reads empty context → designs system → writes plan
 *   Agent 2 (Backend)    → reads context (sees architect's plan) → implements → writes
 *   Agent 3 (Frontend)   → reads context (sees plan + backend) → implements → writes
 *   Agent 4 (Deployer)   → reads context (sees everything) → deploys → writes
 *   
 * Token savings: Each agent gets a ~200-500 token summary instead of 
 * re-reading the full conversation history from all previous agents.
 */

const API = "http://localhost:3001";
const VOLUME = "multi-agent-test";

// ─── Helpers ──────────────────────────────────────────

async function fetchJSON(path: string, body: any) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status} ${path}: ${text}`);
  }
  return res.json();
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function tokenEstimate(text: string): number {
  return Math.ceil(text.split(/\s+/).length * 1.3);
}

// ─── Agent Runner ─────────────────────────────────────
// Each agent is completely independent. It only communicates through Reductoken.

interface AgentResult {
  agent: string;
  role: string;
  contextTokens: number;
  contextCached: boolean;
  workOutput: string;
  writeResult: any;
  durationMs: number;
}

async function runAgent(opts: {
  name: string;
  role: string;
  task: string;
  workSimulator: (context: string) => string; // Simulates agent doing work based on context
}): Promise<AgentResult> {
  const start = Date.now();
  console.log(`\n${"═".repeat(60)}`);
  console.log(`🤖 AGENT: ${opts.name} (${opts.role})`);
  console.log(`${"═".repeat(60)}`);

  // Step 1: Agent starts cold — asks Reductoken "what do I need to know?"
  console.log(`\n📥 Step 1: Reading context from Reductoken...`);
  const context = await fetchJSON("/context", {
    task: opts.task,
    volume_id: VOLUME,
    role: opts.role,
    max_tokens: 500,
  });
  const contextText = context.context || "";
  const contextTokens = context.tokenEstimate || tokenEstimate(contextText);
  console.log(`   Context received: ${contextTokens} tokens (cached: ${context.cached})`);
  console.log(`   Context preview: "${contextText.slice(0, 200)}..."`);

  // Step 2: Agent does its work (simulated — in real life this would be LLM calls)
  console.log(`\n⚙️  Step 2: Working on task...`);
  const workOutput = opts.workSimulator(contextText);
  console.log(`   Output: ${tokenEstimate(workOutput)} tokens`);

  // Step 3: Agent writes its results back to shared memory
  console.log(`\n📤 Step 3: Writing results to Reductoken...`);
  // Wait a bit for rate limit headroom
  await sleep(3000);
  const writeResult = await fetchJSON("/memory/write", {
    content: workOutput,
    volume_id: VOLUME,
    agent: opts.name,
    category: opts.role,
    metadata: { task: opts.task, agent: opts.name, role: opts.role },
  });
  console.log(`   Write result: ${writeResult.decision} (${writeResult.reason})`);

  // Step 4: Agent makes a decision (optional but shows trust chain)
  await sleep(2000);
  const decision = await fetchJSON("/memory/decide", {
    volume_id: VOLUME,
    agent: opts.name,
    decision: `${opts.role} phase complete`,
    reasoning: `Completed ${opts.task}. Output: ${workOutput.slice(0, 100)}...`,
    context: contextText.slice(0, 200),
  });
  console.log(`   Decision logged: ${decision.decisionId}`);

  const durationMs = Date.now() - start;
  console.log(`\n✅ ${opts.name} done in ${(durationMs / 1000).toFixed(1)}s`);

  return {
    agent: opts.name,
    role: opts.role,
    contextTokens,
    contextCached: context.cached,
    workOutput,
    writeResult,
    durationMs,
  };
}

// ─── Main Test Flow ───────────────────────────────────

async function main() {
  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║         REDUCTOKEN MULTI-AGENT WORKFLOW TEST            ║");
  console.log("║   4 Independent Agents • Shared Memory Only • 0 Chain  ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log(`\nVolume: ${VOLUME}`);
  console.log(`API: ${API}`);

  const results: AgentResult[] = [];
  const baselineTokensPerAgent = 4000; // What agents would normally consume re-reading full history

  // ─── Agent 1: Architect ─────────────────────────────
  results.push(await runAgent({
    name: "architect-agent",
    role: "architecture",
    task: "Design a real-time chat application with authentication",
    workSimulator: (_ctx) => {
      // Architect starts with empty context (first agent)
      return `Architecture Design for Real-Time Chat App:
Tech Stack: Node.js + Express backend, React frontend, PostgreSQL for users, Redis for pub/sub messaging, Socket.IO for real-time.
Authentication: JWT with refresh tokens, Google OAuth2 via Passport.js.
API Design: REST for CRUD operations, WebSocket for real-time messages.
Database Schema: users(id, email, name, avatar, created_at), channels(id, name, type, created_at), messages(id, channel_id, user_id, content, created_at), channel_members(channel_id, user_id, role).
Key Decisions: Use PostgreSQL over MongoDB for relational data, Redis pub/sub for horizontal scaling of WebSocket connections, JWT stored in httpOnly cookies.
Deployment: Docker Compose for local dev, Kubernetes for production with nginx ingress.
Estimated endpoints: 12 REST + 4 WebSocket events.`;
    },
  }));

  // Wait between agents for rate limit
  console.log("\n⏳ Waiting 15s for rate limit headroom...");
  await sleep(15000);

  // ─── Agent 2: Backend Developer ─────────────────────
  results.push(await runAgent({
    name: "backend-agent",
    role: "backend",
    task: "Implement the backend API based on the architecture plan",
    workSimulator: (ctx) => {
      // Backend agent reads context — should see architect's plan
      const hasArchPlan = ctx.toLowerCase().includes("express") || ctx.toLowerCase().includes("postgresql") || ctx.toLowerCase().includes("socket");
      return `Backend Implementation Report:
${hasArchPlan ? "✓ Read architect's plan from shared memory — following prescribed tech stack" : "⚠ No architecture context found — using defaults"}
Implemented: Express server with TypeScript on port 3001.
Auth routes: POST /auth/register, POST /auth/login, POST /auth/refresh, GET /auth/me.
Channel routes: GET /channels, POST /channels, GET /channels/:id/messages, POST /channels/:id/messages.
WebSocket: Socket.IO with JWT middleware, events: join_channel, leave_channel, send_message, typing_indicator.
Database: Sequelize ORM with PostgreSQL, migrations created for all 4 tables from architect's schema.
Redis: Connected for pub/sub message broadcasting across instances.
Auth: JWT with 15min access + 7d refresh tokens, bcrypt password hashing.
Tests: 24 unit tests passing, 8 integration tests passing.
Status: Backend API fully functional and ready for frontend integration.`;
    },
  }));

  console.log("\n⏳ Waiting 15s for rate limit headroom...");
  await sleep(15000);

  // ─── Agent 3: Frontend Developer ────────────────────
  results.push(await runAgent({
    name: "frontend-agent",
    role: "frontend",
    task: "Build the frontend React app connecting to the backend API",
    workSimulator: (ctx) => {
      const hasBackend = ctx.toLowerCase().includes("backend") || ctx.toLowerCase().includes("api") || ctx.toLowerCase().includes("socket");
      const hasArch = ctx.toLowerCase().includes("react") || ctx.toLowerCase().includes("authentication");
      return `Frontend Implementation Report:
${hasArch ? "✓ Read architecture plan — using React as specified" : "⚠ No architecture context"}
${hasBackend ? "✓ Read backend API report — connecting to documented endpoints" : "⚠ No backend context"}
Implemented: React 19 + Vite + TypeScript + Tailwind CSS.
Pages: Login, Register, Channel List, Chat Room, Profile Settings.
Components: MessageBubble, ChannelSidebar, UserAvatar, TypingIndicator, MessageInput.
State: Zustand for global state (auth, channels, messages).
Real-time: Socket.IO client, auto-reconnect with exponential backoff.
Auth: JWT stored in httpOnly cookie, auto-refresh on 401, Google OAuth button.
API Client: Axios with interceptors for token refresh.
Responsive: Mobile-first design, works on 320px+ screens.
Tests: 18 component tests with Vitest + Testing Library.
Build: Production bundle 142KB gzipped.
Status: Frontend complete, connected to all backend endpoints.`;
    },
  }));

  console.log("\n⏳ Waiting 15s for rate limit headroom...");
  await sleep(15000);

  // ─── Agent 4: DevOps / Deployer ─────────────────────
  results.push(await runAgent({
    name: "deployer-agent",
    role: "devops",
    task: "Deploy the full application stack to production",
    workSimulator: (ctx) => {
      const hasAll = ctx.toLowerCase().includes("backend") && (ctx.toLowerCase().includes("frontend") || ctx.toLowerCase().includes("react"));
      return `Deployment Report:
${hasAll ? "✓ Read all previous agent reports — deploying complete stack" : "⚠ Incomplete context — deploying what's available"}
Docker: Multi-stage builds for backend (node:20-slim, 89MB) and frontend (nginx:alpine, 24MB).
docker-compose.yml: 5 services — api, frontend, postgres, redis, nginx.
Kubernetes: Created deployments, services, HPA for api (2-10 replicas) and frontend (2-5 replicas).
Ingress: nginx-ingress with TLS via cert-manager, domain: chat.example.com.
CI/CD: GitHub Actions workflow — lint → test → build → push to GCR → deploy to GKE.
Environment: Secrets in GCP Secret Manager, ConfigMaps for non-sensitive config.
Monitoring: Prometheus + Grafana dashboards for API latency, WebSocket connections, error rates.
Health checks: /health endpoint on backend, nginx status on frontend.
Load test: Sustained 500 concurrent WebSocket connections, p99 latency < 50ms.
Status: Full stack deployed and accessible at https://chat.example.com.`;
    },
  }));

  // ─── Results Summary ────────────────────────────────
  console.log("\n\n╔══════════════════════════════════════════════════════════╗");
  console.log("║                    RESULTS SUMMARY                       ║");
  console.log("╚══════════════════════════════════════════════════════════╝\n");

  let totalReducTokens = 0;
  let totalBaselineTokens = 0;

  console.log("┌──────────────────┬────────────┬────────────┬────────┬────────────┐");
  console.log("│ Agent            │ Ctx Tokens │  Baseline  │ Saved  │ Cached     │");
  console.log("├──────────────────┼────────────┼────────────┼────────┼────────────┤");

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    // Baseline: each subsequent agent would re-read all previous agents' outputs
    const baseline = baselineTokensPerAgent * i; // Agent 1 = 0 (first), Agent 2 = 4K, Agent 3 = 8K, Agent 4 = 12K
    const saved = baseline > 0 ? Math.round((1 - r.contextTokens / baseline) * 100) : 0;
    totalReducTokens += r.contextTokens;
    totalBaselineTokens += baseline;

    const name = r.agent.padEnd(16);
    const ctx = String(r.contextTokens).padStart(10);
    const base = String(baseline).padStart(10);
    const savedStr = (baseline > 0 ? `${saved}%` : "N/A").padStart(6);
    const cached = String(r.contextCached).padStart(10);
    console.log(`│ ${name} │ ${ctx} │ ${base} │ ${savedStr} │ ${cached} │`);
  }

  console.log("├──────────────────┼────────────┼────────────┼────────┼────────────┤");
  const totalSaved = totalBaselineTokens > 0 ? Math.round((1 - totalReducTokens / totalBaselineTokens) * 100) : 0;
  console.log(`│ ${"TOTAL".padEnd(16)} │ ${String(totalReducTokens).padStart(10)} │ ${String(totalBaselineTokens).padStart(10)} │ ${(totalSaved + "%").padStart(6)} │            │`);
  console.log("└──────────────────┴────────────┴────────────┴────────┴────────────┘");

  console.log(`\n📊 Token Savings: ${totalBaselineTokens} → ${totalReducTokens} (${totalSaved}% reduction)`);
  console.log(`   Without Reductoken: Each agent re-reads ALL previous outputs`);
  console.log(`   With Reductoken: Each agent gets a compressed ${Math.round(totalReducTokens / results.length)}-token context\n`);

  // Show the trust chain
  console.log("🔗 Trust Chain Verification:");
  for (const r of results) {
    const trusted = r.workOutput.includes("✓ Read");
    console.log(`   ${trusted ? "✅" : "❌"} ${r.agent}: ${trusted ? "Trusted previous agents' work via Reductoken" : "First agent (no prior context)"}`);
  }

  // Final volume stats
  const volumes = await (await fetch(`${API}/memory/volumes`)).json();
  const vol = volumes.volumes?.find((v: any) => v.volumeId === VOLUME);
  if (vol) {
    console.log(`\n📦 Volume "${VOLUME}": ${vol.memoryCount} memories, ${vol.agentCount} agents`);
  }
}

main().catch(console.error);
