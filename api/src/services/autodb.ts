import axios from "axios";
import { CONFIG } from "../config/env";

const AUTODB_BASE = "http://api.autodb.app/api/v1";

const client = axios.create({
  baseURL: AUTODB_BASE,
  headers: {
    "Content-Type": "application/json",
    "X-API-Key": CONFIG.AUTODB_API_KEY,
  },
  timeout: 30000,
});

// ─── Connection Management ────────────────────────────

export async function registerConnection(opts: {
  name: string;
  dbType: string;
  connectionString: string;
}): Promise<{ id: string; name: string; isActive: boolean }> {
  const { data } = await client.post("/connections", {
    name: opts.name,
    db_type: opts.dbType,
    connection_string: opts.connectionString,
  });
  if (!data.success) throw new Error(data.error?.message || "Failed to register connection");
  return {
    id: data.data.id,
    name: data.data.name,
    isActive: data.data.is_active,
  };
}

export async function introspectSchema(connectionId: string): Promise<{
  tableCount: number;
  tables: string[];
  snapshotId: string;
}> {
  const { data } = await client.post(`/connections/${connectionId}/introspect`);
  if (!data.success) throw new Error(data.error?.message || "Failed to introspect schema");
  return {
    tableCount: data.data.table_count,
    tables: data.data.tables,
    snapshotId: data.data.snapshot_id,
  };
}

export async function listConnections(): Promise<Array<{
  id: string;
  name: string;
  isActive: boolean;
  tableCount?: number;
}>> {
  const { data } = await client.get("/connections");
  if (!data.success) throw new Error(data.error?.message || "Failed to list connections");
  return (data.data || []).map((c: any) => ({
    id: c.id,
    name: c.name,
    isActive: c.is_active,
    tableCount: c.table_count,
  }));
}

export async function getSchema(connectionId: string): Promise<any> {
  const { data } = await client.get(`/connections/${connectionId}/schema`);
  if (!data.success) throw new Error(data.error?.message || "Failed to get schema");
  return data.data;
}

// ─── Text-to-SQL (NL → SQL → Results) ────────────────

export async function textToSQL(connectionId: string, query: string): Promise<{
  sql: string;
  confidence: number;
  reasoning: string;
  referencedTables: string[];
  markdownOutput: string;
  sqlValid: boolean;
  executionError: string | null;
}> {
  const { data } = await client.post(`/connections/${connectionId}/queries/generate`, {
    query,
    max_schema_chunks: 5,
    max_doc_chunks: 3,
  });
  if (!data.success) throw new Error(data.error?.message || "Text-to-SQL failed");
  return {
    sql: data.data.sql,
    confidence: data.data.confidence,
    reasoning: data.data.reasoning,
    referencedTables: data.data.referenced_tables || [],
    markdownOutput: data.data.markdown_output || "",
    sqlValid: data.data.sql_valid,
    executionError: data.data.execution_error || null,
  };
}

// ─── Execute SQL ──────────────────────────────────────

export async function executeSQL(connectionId: string, sql: string, opts?: {
  caller?: "human" | "agent";
  guardrail?: "strict" | "moderate" | "permissive";
  rowLimit?: number;
}): Promise<{
  columns: string[];
  rows: any[][];
  rowCount: number;
  truncated: boolean;
}> {
  const { data } = await client.post("/execute", {
    connection_id: connectionId,
    sql,
    caller: opts?.caller || "agent",
    guardrail: opts?.guardrail || "strict",
    row_limit: opts?.rowLimit || 100,
  });
  if (!data.success) throw new Error(data.error?.message || "SQL execution failed");
  return {
    columns: data.data.columns || [],
    rows: data.data.rows || [],
    rowCount: data.data.row_count || 0,
    truncated: data.data.truncated || false,
  };
}

// ─── Graph / Blast Radius ─────────────────────────────

export async function getGraphOverview(connectionId: string): Promise<any> {
  const { data } = await client.get(`/connections/${connectionId}/graph`);
  if (!data.success) throw new Error(data.error?.message || "Failed to get graph");
  return data.data;
}

// ─── Health Check ─────────────────────────────────────

export async function autodbHealth(): Promise<boolean> {
  try {
    const { data } = await client.get("/../../health");
    return true;
  } catch {
    return false;
  }
}

export function isConfigured(): boolean {
  return Boolean(CONFIG.AUTODB_API_KEY && CONFIG.AUTODB_CONNECTION_ID);
}
