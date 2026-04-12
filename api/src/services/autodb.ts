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

// ─── Migration Analysis ───────────────────────────────

export interface MigrationAnalysis {
  connectionId: string;
  riskScore: number;
  riskCategory: "low" | "medium" | "high" | "critical";
  totalStatements: number;
  affectedTables: Array<{
    table: string;
    impact: "direct" | "cascade";
    cascadePath: string[] | null;
  }>;
  statements: Array<{
    index: number;
    sql: string;
    statementType: string;
    table: string;
    lockType: string;
    riskScore: number;
    riskCategory: string;
    warnings: string[];
    rollback: { sql: string; reversible: boolean; warning: string | null };
  }>;
  rollbackPlan: {
    steps: Array<{ statementIndex: number; sql: string; reversible: boolean; warning: string | null }>;
    combinedScript: string;
    hasIrreversible: boolean;
  };
  sandboxResult: {
    passed: boolean;
    migrationApplied: boolean;
    migrationError: string | null;
    tablesCreated: number;
    durationMs: number;
  };
  businessNarrative: {
    summary: string;
    affectedProcesses: string[];
    schemaOnly: boolean;
  };
  approvalToken: string;
  warnings: string[];
}

export async function analyzeMigration(connectionId: string, sql: string): Promise<MigrationAnalysis> {
  const { data } = await client.post(`/connections/${connectionId}/migrations/analyze`, { sql });
  if (!data.success) throw new Error(data.error?.message || "Migration analysis failed");
  const d = data.data;
  return {
    connectionId: d.connection_id || connectionId,
    riskScore: d.risk_score,
    riskCategory: d.risk_category,
    totalStatements: d.total_statements,
    affectedTables: (d.affected_tables || []).map((t: any) => ({
      table: t.table,
      impact: t.impact,
      cascadePath: t.cascade_path,
    })),
    statements: (d.statements || []).map((s: any) => ({
      index: s.index,
      sql: s.sql,
      statementType: s.statement_type,
      table: s.table,
      lockType: s.lock_type,
      riskScore: s.risk_score,
      riskCategory: s.risk_category,
      warnings: s.warnings || [],
      rollback: {
        sql: s.rollback?.sql || "",
        reversible: s.rollback?.reversible ?? true,
        warning: s.rollback?.warning || null,
      },
    })),
    rollbackPlan: {
      steps: (d.rollback_plan?.steps || []).map((s: any) => ({
        statementIndex: s.statement_index,
        sql: s.sql,
        reversible: s.reversible,
        warning: s.warning,
      })),
      combinedScript: d.rollback_plan?.combined_script || "",
      hasIrreversible: d.rollback_plan?.has_irreversible || false,
    },
    sandboxResult: {
      passed: d.sandbox_result?.passed ?? false,
      migrationApplied: d.sandbox_result?.migration_applied ?? false,
      migrationError: d.sandbox_result?.migration_error || null,
      tablesCreated: d.sandbox_result?.tables_created || 0,
      durationMs: d.sandbox_result?.duration_ms || 0,
    },
    businessNarrative: {
      summary: d.business_narrative?.summary || "",
      affectedProcesses: d.business_narrative?.affected_processes || [],
      schemaOnly: d.business_narrative?.schema_only ?? true,
    },
    approvalToken: d.approval_token || "",
    warnings: d.warnings || [],
  };
}

// ─── Migration Execution ──────────────────────────────

export async function executeMigration(connectionId: string, sql: string, approvalToken: string): Promise<{
  requestId: string;
  status: string;
}> {
  const { data } = await client.post("/migrations/execute", {
    connection_id: connectionId,
    sql,
    approval_token: approvalToken,
  });
  if (!data.success) throw new Error(data.error?.message || "Migration execution failed");
  return {
    requestId: data.data.request_id,
    status: data.data.status,
  };
}

export async function getMigrationStatus(requestId: string): Promise<{
  status: string;
  completedAt: string | null;
  error: string | null;
}> {
  const { data } = await client.get(`/migrations/requests/${requestId}`);
  if (!data.success) throw new Error(data.error?.message || "Failed to get migration status");
  return {
    status: data.data.status,
    completedAt: data.data.completed_at,
    error: data.data.error,
  };
}

// ─── Query Optimization ───────────────────────────────

export async function optimizeQuery(connectionId: string, sql: string, analyze = false): Promise<{
  originalSql: string;
  executionPlan: {
    root: any;
    totalCost: number;
    analyzed: boolean;
  };
  alternatives: Array<{
    rank: number;
    rewrittenSql: string;
    explanation: string;
    estimatedImprovement: string;
  }>;
  indexRecommendations: Array<{
    tableName: string;
    columns: string[];
    createSql: string;
    reason: string;
    estimatedStorageImpact: string;
    writeOverheadWarning: string;
    detectionMethod: string;
  }>;
  contextUsed: boolean;
}> {
  const url = analyze
    ? `/connections/${connectionId}/queries/optimize?analyze=true`
    : `/connections/${connectionId}/queries/optimize`;
  const { data } = await client.post(url, { sql });
  if (!data.success) throw new Error(data.error?.message || "Query optimization failed");
  const d = data.data || data;
  return {
    originalSql: d.original_sql || sql,
    executionPlan: {
      root: d.execution_plan?.root || null,
      totalCost: d.execution_plan?.total_cost || 0,
      analyzed: d.execution_plan?.analyzed || false,
    },
    alternatives: (d.alternatives || []).map((a: any) => ({
      rank: a.rank,
      rewrittenSql: a.rewritten_sql,
      explanation: a.explanation,
      estimatedImprovement: a.estimated_improvement,
    })),
    indexRecommendations: (d.index_recommendations || []).map((r: any) => ({
      tableName: r.table_name,
      columns: r.columns,
      createSql: r.create_sql,
      reason: r.reason,
      estimatedStorageImpact: r.estimated_storage_impact || "",
      writeOverheadWarning: r.write_overhead_warning || "",
      detectionMethod: r.detection_method,
    })),
    contextUsed: d.context_used || false,
  };
}
