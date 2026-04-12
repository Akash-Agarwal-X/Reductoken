import { Pool } from "pg";
import { CONFIG } from "../config/env";

const pool = new Pool({
  host: CONFIG.PG_HOST,
  port: CONFIG.PG_PORT,
  user: CONFIG.PG_USER,
  password: CONFIG.PG_PASSWORD,
  database: CONFIG.PG_DATABASE,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on("error", (err) => console.error("PG pool error:", err.message));

export const db = pool;
