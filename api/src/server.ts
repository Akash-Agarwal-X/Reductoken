import express from "express";
import cors from "cors";
import http from "http";
import { CONFIG } from "./config/env";
import { db } from "./db/postgres";
import { createWebSocketServer } from "./ws/server";
import { memoryRouter } from "./routes/memory";
import { contextRouter } from "./routes/context";
import { autodbRouter } from "./routes/autodb";
import { spacesRouter } from "./routes/spaces";
import { connectorsRouter } from "./routes/connectors";
import { initRedis } from "./services/cache";

const app = express();
app.use(cors({ origin: CONFIG.CLIENT_ORIGIN, credentials: true }));
app.use(express.json({ limit: "5mb" }));

// Routes
app.use("/memory", memoryRouter);
app.use("/context", contextRouter);
app.use("/autodb", autodbRouter);
app.use("/spaces", spacesRouter);
app.use("/connectors", connectorsRouter);

// Health
app.get("/health", (_, res) => res.json({ status: "ok", service: "reductoken-api", version: "2.0.0" }));

// Create HTTP server + WebSocket
const server = http.createServer(app);
createWebSocketServer(server);

// Initialize database tables
async function initDB() {
  // Enable pgvector
  await db.query(`CREATE EXTENSION IF NOT EXISTS vector;`);

  // Migrations for existing tables (run before index creation)
  try {
    await db.query(`ALTER TABLE rt_memories ADD COLUMN IF NOT EXISTS summary TEXT;`);
    await db.query(`ALTER TABLE rt_memories ADD COLUMN IF NOT EXISTS category TEXT;`);
    await db.query(`ALTER TABLE rt_tasks ADD COLUMN IF NOT EXISTS prompt_embedding vector(384);`);
  } catch {
    // Columns may already exist
  }
  try {
    await db.query(`ALTER TABLE rt_memories ADD COLUMN IF NOT EXISTS search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;`);
  } catch {
    // Column may already exist
  }

  await db.query(`
    CREATE TABLE IF NOT EXISTS rt_memories (
      memory_id UUID PRIMARY KEY,
      content TEXT NOT NULL,
      summary TEXT,
      volume_id TEXT NOT NULL,
      agent TEXT NOT NULL DEFAULT 'user',
      category TEXT,
      status TEXT NOT NULL DEFAULT 'approved',
      reason TEXT,
      confidence REAL DEFAULT 1.0,
      task_id UUID,
      step_id UUID,
      entities JSONB,
      relationships JSONB,
      embedding vector(384),
      search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
      created_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_rt_memories_volume ON rt_memories(volume_id);
    CREATE INDEX IF NOT EXISTS idx_rt_memories_agent ON rt_memories(agent);
    CREATE INDEX IF NOT EXISTS idx_rt_memories_status ON rt_memories(status);
    CREATE INDEX IF NOT EXISTS idx_rt_memories_created ON rt_memories(created_at);

    CREATE TABLE IF NOT EXISTS rt_summaries (
      summary_id UUID PRIMARY KEY,
      volume_id TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'chunk',
      ref_id UUID,
      summary_text TEXT NOT NULL,
      source_count INT DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_rt_summaries_volume ON rt_summaries(volume_id);
    CREATE INDEX IF NOT EXISTS idx_rt_summaries_level ON rt_summaries(level);

    CREATE TABLE IF NOT EXISTS rt_decisions (
      decision_id UUID PRIMARY KEY,
      volume_id TEXT NOT NULL,
      agent TEXT NOT NULL,
      decision TEXT NOT NULL,
      reasoning TEXT,
      context TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      embedding vector(384),
      created_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_rt_decisions_volume ON rt_decisions(volume_id);
    CREATE INDEX IF NOT EXISTS idx_rt_decisions_status ON rt_decisions(status);

    CREATE TABLE IF NOT EXISTS rt_tasks (
      task_id UUID PRIMARY KEY,
      volume_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      steps JSONB,
      final_report TEXT,
      total_tokens INT DEFAULT 0,
      baseline_tokens INT DEFAULT 0,
      started_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      prompt_embedding vector(384)
    );
    CREATE INDEX IF NOT EXISTS idx_rt_tasks_volume ON rt_tasks(volume_id);

    CREATE TABLE IF NOT EXISTS rt_spaces (
      space_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT 'admin',
      admin_key TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS rt_space_members (
      member_id SERIAL PRIMARY KEY,
      space_id TEXT NOT NULL REFERENCES rt_spaces(space_id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      api_key TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_rt_members_space ON rt_space_members(space_id);
    CREATE INDEX IF NOT EXISTS idx_rt_members_key ON rt_space_members(api_key);

    CREATE TABLE IF NOT EXISTS rt_token_log (
      log_id SERIAL PRIMARY KEY,
      space_id TEXT,
      volume_id TEXT NOT NULL,
      agent TEXT NOT NULL DEFAULT 'user',
      operation TEXT NOT NULL,
      tokens_in INT DEFAULT 0,
      tokens_out INT DEFAULT 0,
      tokens_saved INT DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_rt_token_log_space ON rt_token_log(space_id);
    CREATE INDEX IF NOT EXISTS idx_rt_token_log_volume ON rt_token_log(volume_id);
    CREATE INDEX IF NOT EXISTS idx_rt_token_log_created ON rt_token_log(created_at);
  `);

  // HNSW indexes for fast vector search
  try {
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_rt_memories_embedding
      ON rt_memories USING hnsw (embedding vector_cosine_ops)
      WITH (m = 16, ef_construction = 64);
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_rt_decisions_embedding
      ON rt_decisions USING hnsw (embedding vector_cosine_ops)
      WITH (m = 16, ef_construction = 64);
    `);
    // GIN index for full-text search
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_rt_memories_search
      ON rt_memories USING GIN(search_vector);
    `);
    // Category index (after migration adds the column)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_rt_memories_category ON rt_memories(category);`);
  } catch {
    // Indexes may already exist
  }

  console.log("[DB] Tables initialized (pgvector + tsvector + summaries + decisions)");
}

// Start
initRedis(); // Connect to Redis early

initDB()
  .then(() => {
    server.listen(CONFIG.PORT, () => {
      console.log(`\n🚀 Reductoken API running on http://localhost:${CONFIG.PORT}`);
      console.log(`   WebSocket: ws://localhost:${CONFIG.PORT}/ws`);
      console.log(`   Frontend:  ${CONFIG.CLIENT_ORIGIN}\n`);
    });
  })
  .catch((err) => {
    console.error("Failed to initialize:", err);
    process.exit(1);
  });
