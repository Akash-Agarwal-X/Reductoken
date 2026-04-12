/**
 * REAL Multi-Agent Test — Every agent uses a REAL LLM (Groq)
 * 
 * Each agent:
 *   1. Calls Reductoken get_context (real API call)
 *   2. Sends context + task to Groq LLM (real LLM call, real tokens)
 *   3. Writes LLM's actual output to Reductoken (real write)
 * 
 * We measure EXACT prompt_tokens and completion_tokens from the LLM API.
 * Then compare: Reductoken context vs. full-history baseline.
 * 
 * Task: "Build a URL shortener microservice"
 *   Agent 1 (Architect)  → designs the system
 *   Agent 2 (Backend)    → implements based on architect's plan
 *   Agent 3 (Tester)     → writes tests based on the implementation
 */

const API = "http://localhost:3001";
const VOLUME = "real-agent-test-" + Date.now(); // Fresh volume each run
const GROQ_KEY = process.env.LLM_API_KEY || process.env.GROQ_API_KEY || "";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

// ─── Helpers ──────────────────────────────────────────

async function fetchJSON(path: string, body: any) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${path}: ${await res.text()}`);
  return res.json();
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

// ─── Real Agent ───────────────────────────────────────

interface AgentResult {
  agent: string;
  role: string;
  // Reductoken path
  contextTokensFromReductoken: number;
  llmPromptTokens: number;
  llmCompletionTokens: number;
  llmTotalTokens: number;
  // Baseline comparison
  baselinePromptTokens: number;
  llmOutput: string;
  durationMs: number;
}

// Accumulates all raw agent outputs for baseline comparison
const allAgentOutputs: { agent: string; output: string }[] = [];

async function runRealAgent(opts: {
  name: string;
  role: string;
  task: string;
  systemPrompt: string;
}): Promise<AgentResult> {
  const start = Date.now();
  console.log(`\n${"═".repeat(60)}`);
  console.log(`🤖 REAL AGENT: ${opts.name} (${opts.role})`);
  console.log(`${"═".repeat(60)}`);

  // ── Step 1: Get compressed context from Reductoken ──
  console.log(`\n📥 Step 1: Reading context from Reductoken...`);
  const contextRes = await fetchJSON("/context", {
    task: opts.task,
    volume_id: VOLUME,
    role: opts.role,
    max_tokens: 500,
  });
  const contextText = contextRes.context || "";
  const ctxTokens = contextRes.tokenEstimate || 0;
  console.log(`   Reductoken context: ${ctxTokens} tokens`);

  // ── Step 2: Call REAL LLM with Reductoken context ──
  console.log(`\n🧠 Step 2: Calling Groq LLM (real tokens)...`);
  
  const userMessage = contextText
    ? `Here is what previous agents have done (from shared memory):\n\n${contextText}\n\n---\nNow do your job: ${opts.task}`
    : `This is a fresh project with no previous context.\nYour task: ${opts.task}`;

  // Raw fetch to Groq — no SDK needed
  const groqRes = await fetch(GROQ_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${GROQ_KEY}`,
    },
    body: JSON.stringify({
      model: "llama-3.1-8b-instant",
      temperature: 0.3,
      max_tokens: 400,
      messages: [
        { role: "system", content: opts.systemPrompt },
        { role: "user", content: userMessage },
      ],
    }),
  });

  if (!groqRes.ok) {
    const errText = await groqRes.text();
    throw new Error(`Groq ${groqRes.status}: ${errText}`);
  }

  const llmResponse = await groqRes.json() as any;
  const llmOutput = llmResponse.choices[0].message.content || "";
  const usage = llmResponse.usage;
  console.log(`   LLM prompt_tokens:     ${usage.prompt_tokens}`);
  console.log(`   LLM completion_tokens: ${usage.completion_tokens}`);
  console.log(`   LLM total_tokens:      ${usage.total_tokens}`);
  console.log(`   LLM output preview: "${llmOutput.slice(0, 150)}..."`);

  // ── Step 3: Calculate what baseline would cost ──
  // Baseline = agent reads ALL previous agents' raw outputs instead of Reductoken summary
  const fullHistory = allAgentOutputs.map(a => `[${a.agent}]:\n${a.output}`).join("\n\n");
  const baselineUserMsg = fullHistory
    ? `Here is what previous agents have done:\n\n${fullHistory}\n\n---\nNow do your job: ${opts.task}`
    : userMessage;
  
  // Estimate baseline tokens (system + user message) — ~1.3 tokens per word
  const baselinePromptTokens = Math.ceil(
    (opts.systemPrompt.split(/\s+/).length + baselineUserMsg.split(/\s+/).length) * 1.3
  );
  console.log(`\n📊 Baseline would have used: ~${baselinePromptTokens} prompt tokens`);
  console.log(`   Reductoken actually used: ${usage.prompt_tokens} prompt tokens`);
  console.log(`   Savings: ${baselinePromptTokens > 0 ? Math.round((1 - usage.prompt_tokens / baselinePromptTokens) * 100) : 0}%`);

  // ── Step 4: Write LLM's REAL output to Reductoken ──
  console.log(`\n📤 Step 4: Writing real LLM output to Reductoken...`);
  await sleep(3000); // Rate limit buffer
  const writeRes = await fetchJSON("/memory/write", {
    content: llmOutput,
    volume_id: VOLUME,
    agent: opts.name,
    category: opts.role,
  });
  console.log(`   Write: ${writeRes.decision} (${writeRes.reason})`);

  // Store raw output for baseline comparison of next agents
  allAgentOutputs.push({ agent: opts.name, output: llmOutput });

  const durationMs = Date.now() - start;
  console.log(`\n✅ ${opts.name} done in ${(durationMs / 1000).toFixed(1)}s`);

  return {
    agent: opts.name,
    role: opts.role,
    contextTokensFromReductoken: ctxTokens,
    llmPromptTokens: usage.prompt_tokens,
    llmCompletionTokens: usage.completion_tokens,
    llmTotalTokens: usage.total_tokens,
    baselinePromptTokens,
    llmOutput,
    durationMs,
  };
}

// ─── Main ─────────────────────────────────────────────

async function main() {
  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║          REAL MULTI-AGENT WORKFLOW TEST                 ║");
  console.log("║   Real LLM Calls • Real Tokens • Real Reductoken       ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log(`\nVolume: ${VOLUME} (fresh)`);
  console.log(`LLM: Groq llama-3.1-8b-instant`);

  const results: AgentResult[] = [];

  // ─── Agent 1: Architect ─────────────────────────────
  results.push(await runRealAgent({
    name: "architect",
    role: "architecture",
    task: "Design a URL shortener microservice. Define the tech stack, API endpoints, database schema, and key technical decisions.",
    systemPrompt: "You are a senior software architect. Be concise and specific. Output a clear technical design document with concrete choices (not options). Max 300 words.",
  }));

  console.log("\n⏳ Waiting 20s for Groq rate limit...");
  await sleep(20000);

  // ─── Agent 2: Backend Developer ─────────────────────
  results.push(await runRealAgent({
    name: "backend-dev",
    role: "backend",
    task: "Implement the URL shortener backend. Write the key code: server setup, routes, and database queries. Follow the architect's design.",
    systemPrompt: "You are a backend developer. Write actual code (Node.js/Express). Be concise — show the most important files/functions. Trust the architect's decisions from shared memory.",
  }));

  console.log("\n⏳ Waiting 20s for Groq rate limit...");
  await sleep(20000);

  // ─── Agent 3: QA / Tester ──────────────────────────
  results.push(await runRealAgent({
    name: "qa-tester",
    role: "testing",
    task: "Write tests for the URL shortener. Cover the API endpoints and edge cases based on the backend implementation.",
    systemPrompt: "You are a QA engineer. Write actual test code (Jest/supertest). Base your tests on what previous agents built — trust their decisions from shared memory. Be concise.",
  }));

  // ─── Results ────────────────────────────────────────
  console.log("\n\n╔══════════════════════════════════════════════════════════════════════╗");
  console.log("║                       REAL TOKEN USAGE RESULTS                       ║");
  console.log("╚══════════════════════════════════════════════════════════════════════╝\n");

  console.log("┌────────────────┬───────────────┬──────────────┬─────────────┬────────┐");
  console.log("│ Agent          │ Reductoken In │ LLM Prompt   │ Baseline    │ Saved  │");
  console.log("│                │ (context)     │ (actual)     │ (est.)      │        │");
  console.log("├────────────────┼───────────────┼──────────────┼─────────────┼────────┤");

  let totalActual = 0, totalBaseline = 0, totalCompletion = 0;
  for (const r of results) {
    const saved = r.baselinePromptTokens > r.llmPromptTokens
      ? Math.round((1 - r.llmPromptTokens / r.baselinePromptTokens) * 100)
      : 0;
    totalActual += r.llmPromptTokens;
    totalBaseline += r.baselinePromptTokens;
    totalCompletion += r.llmCompletionTokens;

    console.log(`│ ${r.agent.padEnd(14)} │ ${String(r.contextTokensFromReductoken).padStart(13)} │ ${String(r.llmPromptTokens).padStart(12)} │ ${String(r.baselinePromptTokens).padStart(11)} │ ${(saved > 0 ? saved + "%" : "N/A").padStart(6)} │`);
  }
  console.log("├────────────────┼───────────────┼──────────────┼─────────────┼────────┤");
  const totalSaved = totalBaseline > totalActual ? Math.round((1 - totalActual / totalBaseline) * 100) : 0;
  console.log(`│ ${"TOTAL".padEnd(14)} │               │ ${String(totalActual).padStart(12)} │ ${String(totalBaseline).padStart(11)} │ ${(totalSaved + "%").padStart(6)} │`);
  console.log("└────────────────┴───────────────┴──────────────┴─────────────┴────────┘");

  console.log(`\n📊 REAL Token Savings:`);
  console.log(`   Prompt tokens WITH Reductoken:    ${totalActual}`);
  console.log(`   Prompt tokens WITHOUT Reductoken: ${totalBaseline} (estimated)`);
  console.log(`   Completion tokens (same either way): ${totalCompletion}`);
  console.log(`   Prompt token reduction: ${totalSaved}%`);

  console.log(`\n🔗 Trust Chain (did agents actually use previous context?):`);
  for (const r of results) {
    console.log(`\n   [${r.agent}] output snippet:`);
    console.log(`   "${r.llmOutput.slice(0, 200)}..."`);
  }

  // Show what each agent actually got from Reductoken
  console.log(`\n📦 Volume "${VOLUME}" final state:`);
  const volumes = await (await fetch(`${API}/memory/volumes`)).json();
  const vol = volumes.volumes?.find((v: any) => v.volumeId === VOLUME);
  if (vol) {
    console.log(`   Memories: ${vol.memoryCount}, Agents: ${vol.agentCount}`);
  }
}

main().catch(console.error);
