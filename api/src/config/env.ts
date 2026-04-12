import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

export const CONFIG = {
  PORT: Number(process.env.PORT || 3001),
  PG_HOST: process.env.PG_HOST || "localhost",
  PG_PORT: Number(process.env.PG_PORT || 5434),
  PG_USER: process.env.PG_USER || "rt_user",
  PG_PASSWORD: process.env.PG_PASSWORD || "rt_password",
  PG_DATABASE: process.env.PG_DATABASE || "reductoken",
  EMBEDDING_SERVICE: process.env.EMBEDDING_SERVICE || "http://localhost:8002",
  REDIS_URL: process.env.REDIS_URL || "redis://localhost:6380",
  LLM_API_KEY: process.env.LLM_API_KEY || "",
  LLM_BASE_URL: process.env.LLM_BASE_URL || "",
  LLM_MODEL: process.env.LLM_MODEL || "llama-3.1-8b-instant",
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN || "http://localhost:5174",
  AUTODB_API_KEY: process.env.AUTODB_API_KEY || "",
  AUTODB_CONNECTION_ID: process.env.AUTODB_CONNECTION_ID || "",
};
