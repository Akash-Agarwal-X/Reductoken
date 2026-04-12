/**
 * A/B TEST: Real multi-agent comparison
 * 
 * RUN A (Baseline): Agents pass FULL raw outputs to the next agent via prompt.
 *   → This is how agents work today (CrewAI, LangChain, etc.)
 *   → Token usage grows linearly with each agent.
 *
 * RUN B (Reductoken): Agents get compressed context from Reductoken.
 *   → Token usage stays flat (~200-500 tokens regardless of history).
 *
 * SAME task, SAME system prompts, SAME model, SAME temperature.
 * ONLY difference: where context comes from.
 * Token counts from Groq's usage field — zero estimation.
 */

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_KEY = process.env.LLM_API_KEY || process.env.GROQ_API_KEY || "";
const REDUCTOKEN_API = "http://localhost:3001";
const VOLUME = "ab-test-" + Date.now();

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

// ─── Groq LLM Call ────────────────────────────────────
// Returns exact token counts from the API

interface LLMResult {
  output: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

async function callGroq(system: string, user: string, retries = 3): Promise<LLMResult> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${GROQ_KEY}` },
      body: JSON.stringify({
        model: "llama-3.1-8b-instant",
        temperature: 0.3,
        max_tokens: 500,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });

    if (res.status === 429 && attempt < retries) {
      const retryAfter = Number(res.headers.get("retry-after")) || 30;
      console.log(`      [Rate limited — waiting ${retryAfter}s, attempt ${attempt + 1}/${retries}]`);
      await sleep(retryAfter * 1000);
      continue;
    }

    if (!res.ok) throw new Error(`Groq ${res.status}: ${await res.text()}`);

    const data = await res.json() as any;
    return {
      output: data.choices[0].message.content || "",
      promptTokens: data.usage.prompt_tokens,
      completionTokens: data.usage.completion_tokens,
      totalTokens: data.usage.total_tokens,
    };
  }
  throw new Error("Max retries exceeded");
}

// ─── Reductoken API Call ──────────────────────────────

async function rtFetch(path: string, body: any) {
  const res = await fetch(`${REDUCTOKEN_API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`RT ${res.status}: ${await res.text()}`);
  return res.json();
}

// ─── Agent Definitions ────────────────────────────────

const AGENTS = [
  {
    name: "architect",
    system: "You are a software architect. Output a concrete technical design: tech stack, API endpoints, database schema, key decisions. Be specific, no options — make choices. Under 400 words.",
    task: "Design a URL shortener service with analytics tracking (click counts, referrers, geo). Include rate limiting and API key auth.",
  },
  {
    name: "backend-dev",
    system: "You are a backend developer. Write actual implementation code (Node.js/Express). Show key files: server setup, routes, database queries, middleware. Follow the architect's design exactly. Trust previous decisions.",
    task: "Implement the URL shortener backend with all endpoints, database setup, and rate limiting middleware as specified in the architecture.",
  },
  {
    name: "frontend-dev",
    system: "You are a frontend developer. Write actual React component code. Show the key pages/components that connect to the backend API. Trust the backend developer's implementation and API routes.",
    task: "Build a dashboard UI for the URL shortener: create short links, view analytics (clicks over time, top referrers, geo map), manage API keys.",
  },
  {
    name: "qa-tester",
    system: "You are a QA engineer. Write actual test code (Jest + supertest). Cover happy paths, edge cases, and error handling. Base tests on what was actually implemented — trust previous agents' work.",
    task: "Write comprehensive tests for the URL shortener: API endpoint tests, rate limiter tests, analytics tracking tests, auth tests.",
  },
  {
    name: "deployer",
    system: "You are a DevOps engineer. Write actual config files: Dockerfile, docker-compose, CI/CD pipeline, and k8s manifests. Base everything on the actual tech stack and services the other agents built.",
    task: "Create the full deployment pipeline: Docker builds, docker-compose for local dev, GitHub Actions CI/CD, and Kubernetes manifests for production with autoscaling.",
  },
];

// ═══════════════════════════════════════════════════════
// RUN A: BASELINE — Full History Passing
// ═══════════════════════════════════════════════════════

interface RunResult {
  agent: string;
  promptTokens: number;
  completionTokens: number;
  output: string;
}

async function runBaseline(): Promise<RunResult[]> {
  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║  RUN A: BASELINE — Full History Passing (no Reductoken) ║");
  console.log("╚══════════════════════════════════════════════════════════╝");

  const results: RunResult[] = [];
  const allOutputs: string[] = [];

  for (let i = 0; i < AGENTS.length; i++) {
    const agent = AGENTS[i];
    console.log(`\n── [BASELINE] ${agent.name} ──`);

    // Build context: ALL previous agents' FULL raw outputs
    const historyContext = allOutputs.length > 0
      ? `Previous agents' work:\n\n${allOutputs.map((o, j) => `=== ${AGENTS[j].name} ===\n${o}`).join("\n\n")}\n\n---\n`
      : "No previous context (you are the first agent).\n";

    const userMsg = `${historyContext}Your task: ${agent.task}`;

    console.log(`   Context size: ${historyContext.length} chars (full history from ${i} agents)`);

    const llm = await callGroq(agent.system, userMsg);
    console.log(`   Groq prompt_tokens:  ${llm.promptTokens}`);
    console.log(`   Groq completion_tokens: ${llm.completionTokens}`);

    results.push({
      agent: agent.name,
      promptTokens: llm.promptTokens,
      completionTokens: llm.completionTokens,
      output: llm.output,
    });

    allOutputs.push(llm.output);

    if (i < AGENTS.length - 1) {
      console.log(`   ⏳ Waiting 25s for rate limit...`);
      await sleep(25000);
    }
  }

  return results;
}

// ═══════════════════════════════════════════════════════
// RUN B: REDUCTOKEN — Compressed Context
// ═══════════════════════════════════════════════════════

async function runReductoken(): Promise<RunResult[]> {
  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║  RUN B: REDUCTOKEN — Compressed Context                 ║");
  console.log("╚══════════════════════════════════════════════════════════╝");

  const results: RunResult[] = [];

  for (let i = 0; i < AGENTS.length; i++) {
    const agent = AGENTS[i];
    console.log(`\n── [REDUCTOKEN] ${agent.name} ──`);

    // Step 1: Get compressed context from Reductoken
    const ctxRes = await rtFetch("/context", {
      task: agent.task,
      volume_id: VOLUME,
      role: agent.name,
      max_tokens: 500,
    });
    const context = ctxRes.context || "";
    const ctxTokenEst = ctxRes.meta?.estimatedTokens || 0;
    console.log(`   Reductoken context: ${ctxTokenEst} est. tokens, ${context.length} chars`);

    // Step 2: Call LLM with compressed context
    const userMsg = context
      ? `Shared memory from previous agents:\n\n${context}\n\n---\nYour task: ${agent.task}`
      : `No previous context (you are the first agent).\nYour task: ${agent.task}`;

    const llm = await callGroq(agent.system, userMsg);
    console.log(`   Groq prompt_tokens:  ${llm.promptTokens}`);
    console.log(`   Groq completion_tokens: ${llm.completionTokens}`);

    results.push({
      agent: agent.name,
      promptTokens: llm.promptTokens,
      completionTokens: llm.completionTokens,
      output: llm.output,
    });

    // Step 3: Write output to Reductoken for next agent
    await sleep(3000);
    const writeRes = await rtFetch("/memory/write", {
      content: llm.output,
      volume_id: VOLUME,
      agent: agent.name,
      category: agent.name,
    });
    console.log(`   Written to RT: ${writeRes.decision}`);

    // Log decision
    await sleep(2000);
    await rtFetch("/memory/decide", {
      volume_id: VOLUME,
      agent: agent.name,
      decision: `${agent.name} phase complete`,
      reasoning: llm.output.slice(0, 150),
      context: context.slice(0, 200),
    });

    if (i < AGENTS.length - 1) {
      console.log(`   ⏳ Waiting 25s for rate limit...`);
      await sleep(25000);
    }
  }

  return results;
}

// ═══════════════════════════════════════════════════════
// COMPARISON
// ═══════════════════════════════════════════════════════

function printComparison(baseline: RunResult[], reductoken: RunResult[]) {
  console.log("\n\n╔═══════════════════════════════════════════════════════════════════════════════╗");
  console.log("║                            A/B TEST RESULTS                                   ║");
  console.log("║                  Real Groq Tokens • Same Task • Same Model                    ║");
  console.log("╚═══════════════════════════════════════════════════════════════════════════════╝\n");

  console.log("Prompt tokens (input cost) — this is what Reductoken reduces:");
  console.log("┌──────────────┬─────────────────┬─────────────────┬─────────────┬────────┐");
  console.log("│ Agent        │ BASELINE prompt │ REDUCTOKEN prompt│ Saved       │ %      │");
  console.log("├──────────────┼─────────────────┼─────────────────┼─────────────┼────────┤");

  let totalBase = 0, totalRT = 0;
  for (let i = 0; i < AGENTS.length; i++) {
    const b = baseline[i];
    const r = reductoken[i];
    const saved = b.promptTokens - r.promptTokens;
    const pct = b.promptTokens > 0 ? Math.round((saved / b.promptTokens) * 100) : 0;
    totalBase += b.promptTokens;
    totalRT += r.promptTokens;

    console.log(`│ ${b.agent.padEnd(12)} │ ${String(b.promptTokens).padStart(15)} │ ${String(r.promptTokens).padStart(16)} │ ${String(saved).padStart(11)} │ ${(pct > 0 ? pct + "%" : "N/A").padStart(6)} │`);
  }

  console.log("├──────────────┼─────────────────┼─────────────────┼─────────────┼────────┤");
  const totalSaved = totalBase - totalRT;
  const totalPct = totalBase > 0 ? Math.round((totalSaved / totalBase) * 100) : 0;
  console.log(`│ ${"TOTAL".padEnd(12)} │ ${String(totalBase).padStart(15)} │ ${String(totalRT).padStart(16)} │ ${String(totalSaved).padStart(11)} │ ${(totalPct + "%").padStart(6)} │`);
  console.log("└──────────────┴─────────────────┴─────────────────┴─────────────┴────────┘");

  console.log(`\n📊 PROMPT TOKEN SAVINGS: ${totalBase} → ${totalRT} (${totalPct}% reduction, ${totalSaved} tokens saved)`);
  
  // Also show completion tokens (should be roughly similar)
  const baseComp = baseline.reduce((s, b) => s + b.completionTokens, 0);
  const rtComp = reductoken.reduce((s, r) => s + r.completionTokens, 0);
  console.log(`   Completion tokens (Baseline: ${baseComp}, Reductoken: ${rtComp}) — should be similar`);
  console.log(`   Total tokens (Baseline: ${totalBase + baseComp}, Reductoken: ${totalRT + rtComp})`);

  console.log(`\n📈 Per-agent growth curve:`);
  for (let i = 0; i < AGENTS.length; i++) {
    const b = baseline[i].promptTokens;
    const r = reductoken[i].promptTokens;
    const bBar = "█".repeat(Math.round(b / 20));
    const rBar = "▓".repeat(Math.round(r / 20));
    console.log(`   ${AGENTS[i].name.padEnd(14)} Baseline: ${bBar} (${b})`);
    console.log(`   ${"".padEnd(14)} Reductkn: ${rBar} (${r})`);
  }

  console.log(`\n💡 Key insight: Baseline grows O(n²) with agents — each agent re-reads`);
  console.log(`   ALL previous outputs. Reductoken stays O(1) — each agent gets a`);
  console.log(`   compressed ~200-500 token summary regardless of how many agents preceded it.`);
}

// ─── Main ─────────────────────────────────────────────

async function main() {
  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║       REDUCTOKEN A/B TEST — Real Token Comparison       ║");
  console.log("║  5 agents × 2 runs = 10 real Groq LLM calls            ║");
  console.log("║  ~5 minutes total (rate limit pauses)                   ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log(`\nVolume: ${VOLUME}`);

  // Run baseline first (doesn't touch Reductoken)
  const baseline = await runBaseline();

  console.log("\n\n═══ Switching to Reductoken run... waiting 30s for rate limit reset ═══");
  await sleep(30000);

  // Run with Reductoken
  const reductoken = await runReductoken();

  // Print comparison
  printComparison(baseline, reductoken);
}

main().catch(console.error);
