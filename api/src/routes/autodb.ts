import { Router } from "express";
import {
  registerConnection,
  introspectSchema,
  listConnections,
  getSchema,
  textToSQL,
  executeSQL,
  getGraphOverview,
  isConfigured,
  analyzeMigration,
  executeMigration,
  getMigrationStatus,
  optimizeQuery,
} from "../services/autodb";
import { writeMemory } from "../services/memory";
import { CONFIG } from "../config/env";

export const autodbRouter = Router();

// Status: is AutoDB configured?
autodbRouter.get("/status", (_req, res) => {
  res.json({
    configured: isConfigured(),
    hasApiKey: Boolean(CONFIG.AUTODB_API_KEY),
    hasConnectionId: Boolean(CONFIG.AUTODB_CONNECTION_ID),
    connectionId: CONFIG.AUTODB_CONNECTION_ID || null,
  });
});

// Setup: register our Postgres DB with AutoDB + introspect
autodbRouter.post("/setup", async (req, res) => {
  try {
    if (!CONFIG.AUTODB_API_KEY) {
      return res.status(400).json({ error: "AUTODB_API_KEY not configured" });
    }

    // Build connection string from our PG config
    const connStr =
      req.body.connection_string ||
      `postgresql://${CONFIG.PG_USER}:${CONFIG.PG_PASSWORD}@${CONFIG.PG_HOST}:${CONFIG.PG_PORT}/${CONFIG.PG_DATABASE}`;

    const name = req.body.name || "Reductoken Memory DB";

    // 1. Register connection
    const conn = await registerConnection({
      name,
      dbType: req.body.db_type || "postgres",
      connectionString: connStr,
    });

    // 2. Introspect schema
    const schema = await introspectSchema(conn.id);

    res.json({
      connectionId: conn.id,
      name: conn.name,
      tables: schema.tables,
      tableCount: schema.tableCount,
      snapshotId: schema.snapshotId,
      message: `Registered and introspected. Set AUTODB_CONNECTION_ID=${conn.id} in your .env`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// List all registered connections
autodbRouter.get("/connections", async (_req, res) => {
  try {
    const connections = await listConnections();
    res.json({ connections });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get schema for a connection
autodbRouter.get("/schema/:connectionId?", async (req, res) => {
  try {
    const connId = (req.params as any).connectionId || CONFIG.AUTODB_CONNECTION_ID;
    if (!connId) return res.status(400).json({ error: "No connection ID" });
    const schema = await getSchema(connId);
    res.json({ schema });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Text-to-SQL: natural language → query → results
autodbRouter.post("/query", async (req, res) => {
  try {
    const connId = req.body.connection_id || CONFIG.AUTODB_CONNECTION_ID;
    if (!connId) return res.status(400).json({ error: "No connection ID" });
    if (!req.body.query) return res.status(400).json({ error: "query required" });

    const result = await textToSQL(connId, req.body.query);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Execute raw SQL
autodbRouter.post("/execute", async (req, res) => {
  try {
    const connId = req.body.connection_id || CONFIG.AUTODB_CONNECTION_ID;
    if (!connId) return res.status(400).json({ error: "No connection ID" });
    if (!req.body.sql) return res.status(400).json({ error: "sql required" });

    const result = await executeSQL(connId, req.body.sql, {
      caller: "agent",
      guardrail: "strict",
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Graph overview
autodbRouter.get("/graph/:connectionId?", async (req, res) => {
  try {
    const connId = (req.params as any).connectionId || CONFIG.AUTODB_CONNECTION_ID;
    if (!connId) return res.status(400).json({ error: "No connection ID" });
    const graph = await getGraphOverview(connId);
    res.json({ graph });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Seed: create tables + demo data on the AutoDB-provisioned DB via executeSQL
autodbRouter.post("/seed", async (req, res) => {
  try {
    const connId = req.body.connection_id || CONFIG.AUTODB_CONNECTION_ID;
    if (!connId) return res.status(400).json({ error: "No connection ID" });

    // 1. Create tables
    await executeSQL(connId, `
      CREATE TABLE IF NOT EXISTS rt_memories (
        memory_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        content TEXT NOT NULL,
        volume_id TEXT NOT NULL,
        agent TEXT NOT NULL DEFAULT 'user',
        status TEXT NOT NULL DEFAULT 'approved',
        reason TEXT,
        confidence REAL DEFAULT 1.0,
        task_id UUID,
        step_id UUID,
        entities JSONB,
        created_at TIMESTAMPTZ DEFAULT now()
      )
    `, { caller: "human", guardrail: "permissive" });

    await executeSQL(connId, `
      CREATE TABLE IF NOT EXISTS rt_tasks (
        task_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        volume_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        steps JSONB,
        final_report TEXT,
        total_tokens INT DEFAULT 0,
        baseline_tokens INT DEFAULT 0,
        started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ
      )
    `, { caller: "human", guardrail: "permissive" });

    // 2. Seed demo data
    const demoFacts = [
      "The project uses a microservices architecture with 5 services: API gateway, auth service, payment service, notification service, and analytics service.",
      "Backend engineer Alex is working on the payment service refactor to support multi-currency transactions.",
      "The frontend is built with Next.js and uses a component library based on Radix UI primitives.",
      "Sprint velocity has averaged 42 story points over the last 4 sprints.",
      "The analytics service is being rewritten from Python to TypeScript for better type safety.",
      "Database migration from SQLite to PostgreSQL was completed last month with zero downtime.",
      "API response times improved 3x after introducing Redis caching layer.",
      "Tech lead Sarah Chen decided to adopt GraphQL for the new admin dashboard API.",
      "The notification service handles email via SendGrid and push via Firebase Cloud Messaging.",
      "CI/CD pipeline runs on GitHub Actions with an average build time of 4 minutes.",
      "Current tech debt score is 3.2/10 — main areas: legacy auth module, analytics data pipeline.",
      "The team uses Terraform for infrastructure as code, deployed on AWS us-east-1.",
      "Frontend lead Priya is building the admin dashboard with Next.js server components.",
      "Rate limiting is implemented at the API gateway level using Kong with a 1000 req/min default.",
      "Monitoring stack: Datadog for metrics, PagerDuty for alerts, Sentry for error tracking.",
    ];

    for (const fact of demoFacts) {
      await executeSQL(connId, `
        INSERT INTO rt_memories (memory_id, content, volume_id, agent, status, confidence, created_at)
        VALUES (gen_random_uuid(), '${fact.replace(/'/g, "''")}', 'hackathon-demo', 'seed-agent', 'approved', 1.0, now())
      `, { caller: "human", guardrail: "permissive" });
    }

    // 3. Introspect so AutoDB learns our schema
    const schema = await introspectSchema(connId);

    res.json({
      seeded: demoFacts.length,
      tables: schema.tables,
      tableCount: schema.tableCount,
      message: "Tables created, demo data seeded, schema introspected",
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Migration Analysis ───────────────────────────────

// POST /autodb/migration/analyze — Analyze a SQL migration for risk
autodbRouter.post("/migration/analyze", async (req, res) => {
  try {
    const connId = req.body.connection_id || CONFIG.AUTODB_CONNECTION_ID;
    if (!connId) return res.status(400).json({ error: "No connection ID" });
    if (!req.body.sql) return res.status(400).json({ error: "sql required" });

    const analysis = await analyzeMigration(connId, req.body.sql);

    // Auto-write findings to shared memory if volume_id provided
    if (req.body.volume_id) {
      const riskEmoji = analysis.riskCategory === "critical" ? "🔴" : analysis.riskCategory === "high" ? "🟠" : analysis.riskCategory === "medium" ? "🟡" : "🟢";
      const tables = analysis.affectedTables.map(t => `${t.table} (${t.impact})`).join(", ");
      await writeMemory({
        content: `[migration-analysis] ${riskEmoji} Risk ${analysis.riskScore}/100 (${analysis.riskCategory}). SQL: ${req.body.sql.slice(0, 200)}. Affected tables: ${tables}. Sandbox: ${analysis.sandboxResult.passed ? "PASSED" : "FAILED"}. Rollback: ${analysis.rollbackPlan.hasIrreversible ? "HAS IRREVERSIBLE" : "fully reversible"}. ${analysis.businessNarrative.summary}`,
        volumeId: req.body.volume_id,
        agent: "migration-analyzer",
        category: "discovery",
      });
    }

    res.json(analysis);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /autodb/migration/execute — Execute an approved migration
autodbRouter.post("/migration/execute", async (req, res) => {
  try {
    const connId = req.body.connection_id || CONFIG.AUTODB_CONNECTION_ID;
    if (!connId) return res.status(400).json({ error: "No connection ID" });
    if (!req.body.sql) return res.status(400).json({ error: "sql required" });
    if (!req.body.approval_token) return res.status(400).json({ error: "approval_token required (from /migration/analyze)" });

    const result = await executeMigration(connId, req.body.sql, req.body.approval_token);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /autodb/migration/status/:requestId — Check migration execution status
autodbRouter.get("/migration/status/:requestId", async (req, res) => {
  try {
    const result = await getMigrationStatus(req.params.requestId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Query Optimization ───────────────────────────────

// POST /autodb/optimize — Optimize a SQL query
autodbRouter.post("/optimize", async (req, res) => {
  try {
    const connId = req.body.connection_id || CONFIG.AUTODB_CONNECTION_ID;
    if (!connId) return res.status(400).json({ error: "No connection ID" });
    if (!req.body.sql) return res.status(400).json({ error: "sql required" });

    const result = await optimizeQuery(connId, req.body.sql, req.body.analyze === true);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
