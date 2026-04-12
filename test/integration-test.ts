#!/usr/bin/env npx tsx
/**
 * Reductoken Integration Test Suite
 * Tests: TC-I01 through TC-I12
 * Run: npx tsx test/integration-test.ts
 */

const API = "http://localhost:3001";

async function rtFetch(path: string, body?: any) {
  const res = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json();
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(condition: any, msg: string) {
  if (!condition) throw new Error(`Assertion failed: ${msg}`);
}

// ─── Results tracker ──────────────────────────────────

const results: Array<{ id: string; name: string; status: "PASS" | "FAIL" | "SKIP"; detail: string }> = [];

async function runTest(id: string, name: string, fn: () => Promise<string>) {
  process.stdout.write(`  ${id}: ${name}... `);
  try {
    const detail = await fn();
    results.push({ id, name, status: "PASS", detail });
    console.log(`✅ PASS — ${detail}`);
  } catch (err: any) {
    results.push({ id, name, status: "FAIL", detail: err.message });
    console.log(`❌ FAIL — ${err.message}`);
  }
}

// ═══════════════════════════════════════════════════════
// TC-I01: Server Health Check
// ═══════════════════════════════════════════════════════

async function tcI01() {
  return runTest("TC-I01", "Server Health Check", async () => {
    const res = await fetch(`${API}/health`);
    const data = await res.json();
    assert(res.status === 200, `Status: ${res.status}`);
    assert(data.status === "ok", `Health status: ${data.status}`);
    return `server is running (v${data.version})`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I02: Memory Write and Recall Roundtrip
// ═══════════════════════════════════════════════════════

async function tcI02() {
  return runTest("TC-I02", "Write + Recall Roundtrip", async () => {
    // Write
    await rtFetch("/memory/write", {
      content: "We use Redis for session caching with a 24-hour TTL",
      volume_id: "tc-i02",
      agent: "test",
      category: "architecture",
    });
    await sleep(2000);

    // Recall
    const result = await rtFetch("/memory/recall", {
      query: "how do we handle sessions",
      volume_id: "tc-i02",
      limit: 5,
    });

    const found = result.memories.some((m: any) =>
      m.content.toLowerCase().includes("redis")
    );
    assert(found, "Written memory not found in recall");
    return `recalled ${result.memories.length} memories`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I03: Guard Deduplication
// ═══════════════════════════════════════════════════════

async function tcI03() {
  return runTest("TC-I03", "Guard Deduplication", async () => {
    const content = "Authentication uses RS256 JWT tokens, expiry 1 hour";

    await rtFetch("/memory/write", {
      content,
      volume_id: "tc-i03",
      agent: "test",
      category: "architecture",
    });
    await sleep(3000);

    const write2 = await rtFetch("/memory/write", {
      content,
      volume_id: "tc-i03",
      agent: "test",
      category: "architecture",
    });

    assert(
      write2.status === "rejected" || write2.status === "merged",
      `Expected rejected/merged, got: ${write2.status}`
    );
    return `duplicate handled as '${write2.status}'`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I04: Context Endpoint Returns Relevant Content
// ═══════════════════════════════════════════════════════

async function tcI04() {
  return runTest("TC-I04", "Context Relevance", async () => {
    // Seed relevant knowledge
    await rtFetch("/memory/write", {
      content: "Database uses PostgreSQL 16 with pgvector extension for embeddings",
      volume_id: "tc-i04",
      agent: "test",
      category: "architecture",
    });
    await rtFetch("/memory/write", {
      content: "Frontend is built with React 19 and Tailwind CSS",
      volume_id: "tc-i04",
      agent: "test",
      category: "architecture",
    });
    await sleep(3000);

    // Get context for a DB-related task
    const ctx = await rtFetch("/context", {
      task: "add a new vector similarity search query to the database",
      volume_id: "tc-i04",
      role: "backend",
      max_tokens: 1000,
    });

    assert(ctx.context.toLowerCase().includes("postgresql") || ctx.context.toLowerCase().includes("pgvector"),
      "PostgreSQL/pgvector not in context");
    assert(ctx.meta.memoriesUsed > 0, "No memories used in context");
    return `context has ${ctx.meta.memoriesUsed} memories, ~${ctx.meta.estimatedTokens} tokens`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I05: Decision Storage and Retrieval in Context
// ═══════════════════════════════════════════════════════

async function tcI05() {
  return runTest("TC-I05", "Decision in Context", async () => {
    await rtFetch("/memory/decide", {
      volume_id: "tc-i05",
      agent: "architect",
      decision: "All API responses must follow {data, error, meta} format — no exceptions",
      reasoning: "Standardized format required for frontend SDK generation",
    });
    await sleep(3000);

    const ctx = await rtFetch("/context", {
      task: "implement a new API endpoint for user profile",
      volume_id: "tc-i05",
      role: "backend",
      max_tokens: 1000,
    });

    const hasDecision = (ctx.sections?.decisions?.length > 0) ||
      ctx.context.toLowerCase().includes("response") ||
      ctx.context.toLowerCase().includes("format") ||
      ctx.meta.decisionsUsed > 0;
    assert(hasDecision, "Decision not found in context");
    return `${ctx.meta.decisionsUsed} decisions in context`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I06: Volume Isolation
// ═══════════════════════════════════════════════════════

async function tcI06() {
  return runTest("TC-I06", "Volume Isolation", async () => {
    // Write to volume A
    await rtFetch("/memory/write", {
      content: "Volume A secret: payment service uses Stripe",
      volume_id: "tc-i06-volume-a",
      agent: "test",
      category: "architecture",
    });
    await sleep(2000);

    // Query from volume B
    const result = await rtFetch("/memory/recall", {
      query: "payment service stripe",
      volume_id: "tc-i06-volume-b",
      limit: 5,
    });

    const leaked = result.memories.some((m: any) =>
      m.content.toLowerCase().includes("stripe")
    );
    assert(!leaked, "Volume A memory leaked into Volume B");
    return "volumes are isolated";
  });
}

// ═══════════════════════════════════════════════════════
// TC-I07: Redis Cache Hit
// ═══════════════════════════════════════════════════════

async function tcI07() {
  return runTest("TC-I07", "Redis Cache Hit", async () => {
    await rtFetch("/memory/write", {
      content: "We use Express.js with TypeScript for the API layer",
      volume_id: "tc-i07",
      agent: "test",
      category: "architecture",
    });
    await sleep(2000);

    // First call
    const t1 = Date.now();
    const r1 = await rtFetch("/memory/recall", {
      query: "what framework for the API",
      volume_id: "tc-i07",
    });
    const dur1 = Date.now() - t1;

    // Second call (should hit cache)
    const t2 = Date.now();
    const r2 = await rtFetch("/memory/recall", {
      query: "what framework for the API",
      volume_id: "tc-i07",
    });
    const dur2 = Date.now() - t2;

    // Cache should be faster; accept if source says "cache" OR if faster
    const cacheHit = r2.source === "cache" || dur2 < dur1;
    assert(cacheHit, `Cache not working: ${dur1}ms vs ${dur2}ms, source: ${r2.source}`);
    return `first: ${dur1}ms, second: ${dur2}ms (source: ${r2.source})`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I08: Multi-Agent Task Execution
// ═══════════════════════════════════════════════════════

async function tcI08() {
  return runTest("TC-I08", "Task Execution Pipeline", async () => {
    // Note: /task route may not be registered in server.ts
    const uniqueVol = `tc-i08-${Date.now()}`;
    try {
      const result = await rtFetch("/task/execute", {
        prompt: "how does authentication work in this project",
        volume_id: uniqueVol,
      });

      assert(result.taskId, "No taskId returned");
      assert(result.status === "done", `Status: ${result.status}`);

      if (result.totalTokens > 0 && result.baselineTokens > result.totalTokens) {
        const savings = ((result.baselineTokens - result.totalTokens) / result.baselineTokens) * 100;
        return `task complete, ${savings.toFixed(1)}% savings (baseline: ${result.baselineTokens}, actual: ${result.totalTokens})`;
      }
      return `task complete (taskId: ${result.taskId}, status: ${result.status})`;
    } catch (err: any) {
      if (err.message.includes("404") || err.message.includes("Cannot POST")) {
        throw new Error("Route /task/execute not registered in server.ts (known issue)");
      }
      throw err;
    }
  });
}

// ═══════════════════════════════════════════════════════
// TC-I09: WebSocket Broadcasts on Write
// ═══════════════════════════════════════════════════════

async function tcI09() {
  return runTest("TC-I09", "WebSocket Broadcast", async () => {
    // Use dynamic import for ws package
    const { default: WebSocket } = await import("ws");

    const received: any[] = [];
    const ws = new WebSocket("ws://localhost:3001/ws?volume=tc-i09");

    await new Promise<void>((resolve, reject) => {
      ws.on("open", resolve);
      ws.on("error", reject);
      setTimeout(() => reject(new Error("WebSocket connection timeout")), 5000);
    });

    ws.on("message", (data: any) => {
      received.push(JSON.parse(data.toString()));
    });

    await sleep(500);

    await rtFetch("/memory/write", {
      content: "WebSocket test memory for integration test",
      volume_id: "tc-i09",
      agent: "test",
    });

    await sleep(3000);
    ws.close();

    const writeEvent = received.find((e) => e.type === "memory_added" || e.type === "memory_rejected");
    assert(writeEvent, `No memory event received. Got: ${received.map((e) => e.type).join(", ") || "(nothing)"}`);
    return `WebSocket broadcast received (${writeEvent.type})`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I10: Hybrid Search Finds Keyword Matches
// ═══════════════════════════════════════════════════════

async function tcI10() {
  return runTest("TC-I10", "Keyword Search (BM25)", async () => {
    await rtFetch("/memory/write", {
      content: "Port 5434 is the PostgreSQL port in our docker-compose setup",
      volume_id: "tc-i10",
      agent: "test",
      category: "convention",
    });
    await sleep(2000);

    const result = await rtFetch("/memory/recall", {
      query: "5434",
      volume_id: "tc-i10",
      limit: 5,
    });

    const found = result.memories.some((m: any) => m.content.includes("5434"));
    assert(found, "Exact keyword '5434' not found — BM25 may not be working");
    return `keyword search found exact match (source: ${result.source})`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I11: Entity Extraction
// ═══════════════════════════════════════════════════════

async function tcI11() {
  return runTest("TC-I11", "Entity Extraction", async () => {
    const uniqueVol = `tc-i11-${Date.now()}`;
    const write = await rtFetch("/memory/write", {
      content: "Alice owns the auth-service. It uses Redis for token storage and PostgreSQL for user accounts.",
      volume_id: uniqueVol,
      agent: "test",
      category: "architecture",
    });

    assert(write.entities?.length > 0, "No entities extracted");
    const entityNames = write.entities.map((e: any) => (e.name || "").toLowerCase());
    const hasRelevant = entityNames.some((n: string) =>
      n.includes("redis") || n.includes("postgres") || n.includes("alice") || n.includes("auth")
    );

    const names = write.entities.map((e: any) => e.name).join(", ");
    assert(hasRelevant, `Expected relevant entities, got: ${names}`);
    return `entities: ${names}`;
  });
}

// ═══════════════════════════════════════════════════════
// TC-I12: Analytics Endpoint Returns Data
// ═══════════════════════════════════════════════════════

async function tcI12() {
  return runTest("TC-I12", "Analytics Endpoint", async () => {
    // Seed some data first
    await rtFetch("/memory/write", {
      content: "Test memory for analytics endpoint validation",
      volume_id: "tc-i12",
      agent: "test",
    });
    await sleep(2000);

    const res = await fetch(`${API}/memory/analytics/tc-i12`);
    const data = await res.json();
    assert(res.status === 200, `Status: ${res.status}`);
    assert(data.overview, "No overview field");
    assert(data.byAgent, "No byAgent field");
    return `analytics works — ${data.overview.total_memories} memories tracked`;
  });
}

// ═══════════════════════════════════════════════════════
// Runner
// ═══════════════════════════════════════════════════════

async function main() {
  console.log("\n╔══════════════════════════════════════════════╗");
  console.log("║   REDUCTOKEN INTEGRATION TEST SUITE          ║");
  console.log("║   Tests: TC-I01 through TC-I12               ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  console.log("Running against:", API);
  console.log("");

  await tcI01();
  await tcI02();
  await tcI03();
  await tcI04();
  await tcI05();
  await tcI06();
  await tcI07();
  await tcI08();
  await tcI09();
  await tcI10();
  await tcI11();
  await tcI12();

  // Summary
  console.log("\n══════════════════════════════════════════════");
  console.log("RESULTS SUMMARY");
  console.log("══════════════════════════════════════════════");
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;

  for (const r of results) {
    const icon = r.status === "PASS" ? "✅" : r.status === "FAIL" ? "❌" : "⏭️";
    console.log(`  ${icon} ${r.id}: ${r.name} — ${r.detail}`);
  }

  console.log(`\n  Total: ${results.length} | Passed: ${passed} | Failed: ${failed}`);
  console.log("══════════════════════════════════════════════\n");

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
