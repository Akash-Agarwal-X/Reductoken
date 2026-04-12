import { v4 as uuidv4 } from "uuid";
import axios from "axios";
import { db } from "../db/postgres";
import { CONFIG } from "../config/env";
import { llm } from "../lib/llm";
import { embed } from "./memory";
import { analyzeMigration, isConfigured as isAutoDBConfigured } from "./autodb";
import { writeMemory } from "./memory";

// ─── Types ────────────────────────────────────────────

export interface DependencyNode {
  node_id: string;
  repo: string;
  file_path: string;
  symbol: string;         // function name, class, export, API endpoint
  symbol_type: string;    // function | class | export | endpoint | event | schema | package
  signature?: string;     // e.g. "calculateTotal(items: Item[]): number"
  description?: string;
  volume_id: string;
}

export interface DependencyEdge {
  edge_id: string;
  source_node_id: string;
  target_node_id: string;
  dep_type: string;       // calls | imports | inherits | implements | consumes | publishes | depends_on
  weight: number;         // 0-1, how critical
  metadata?: Record<string, any>;
}

export interface ImpactResult {
  node: DependencyNode;
  edge: DependencyEdge;
  depth: number;
  impact_type: string;    // direct | transitive
  risk: "high" | "medium" | "low";
  explanation: string;
}

// ─── Init tables ──────────────────────────────────────

export async function initDependencyTables() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS rt_dep_nodes (
      node_id UUID PRIMARY KEY,
      repo TEXT NOT NULL,
      file_path TEXT NOT NULL,
      symbol TEXT NOT NULL,
      symbol_type TEXT NOT NULL DEFAULT 'function',
      signature TEXT,
      description TEXT,
      volume_id TEXT NOT NULL,
      embedding vector(384),
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now(),
      UNIQUE(repo, file_path, symbol)
    );
    CREATE INDEX IF NOT EXISTS idx_dep_nodes_repo ON rt_dep_nodes(repo);
    CREATE INDEX IF NOT EXISTS idx_dep_nodes_volume ON rt_dep_nodes(volume_id);
    CREATE INDEX IF NOT EXISTS idx_dep_nodes_symbol ON rt_dep_nodes(symbol);
    CREATE INDEX IF NOT EXISTS idx_dep_nodes_type ON rt_dep_nodes(symbol_type);

    CREATE TABLE IF NOT EXISTS rt_dep_edges (
      edge_id UUID PRIMARY KEY,
      source_node_id UUID NOT NULL REFERENCES rt_dep_nodes(node_id) ON DELETE CASCADE,
      target_node_id UUID NOT NULL REFERENCES rt_dep_nodes(node_id) ON DELETE CASCADE,
      dep_type TEXT NOT NULL DEFAULT 'calls',
      weight REAL NOT NULL DEFAULT 0.5,
      metadata JSONB,
      created_at TIMESTAMPTZ DEFAULT now(),
      UNIQUE(source_node_id, target_node_id, dep_type)
    );
    CREATE INDEX IF NOT EXISTS idx_dep_edges_source ON rt_dep_edges(source_node_id);
    CREATE INDEX IF NOT EXISTS idx_dep_edges_target ON rt_dep_edges(target_node_id);
    CREATE INDEX IF NOT EXISTS idx_dep_edges_type ON rt_dep_edges(dep_type);
  `);

  try {
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_dep_nodes_embedding
      ON rt_dep_nodes USING hnsw (embedding vector_cosine_ops)
      WITH (m = 16, ef_construction = 64);
    `);
  } catch {
    // index may already exist
  }
}

// ─── Upsert Node ──────────────────────────────────────

function vectorToSql(v: number[]): string {
  return `[${v.join(",")}]`;
}

async function upsertNode(node: Omit<DependencyNode, "node_id">): Promise<string> {
  const nodeId = uuidv4();
  const text = `${node.symbol} ${node.signature || ""} ${node.description || ""} in ${node.repo}/${node.file_path}`;
  const vector = await embed(text);

  const { rows } = await db.query(
    `INSERT INTO rt_dep_nodes (node_id, repo, file_path, symbol, symbol_type, signature, description, volume_id, embedding)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector)
     ON CONFLICT (repo, file_path, symbol)
     DO UPDATE SET signature = EXCLUDED.signature, description = EXCLUDED.description,
                   embedding = EXCLUDED.embedding, updated_at = now()
     RETURNING node_id`,
    [nodeId, node.repo, node.file_path, node.symbol, node.symbol_type,
     node.signature || null, node.description || null, node.volume_id, vectorToSql(vector)]
  );
  return rows[0].node_id;
}

// ─── Upsert Edge ──────────────────────────────────────

async function upsertEdge(sourceId: string, targetId: string, depType: string, weight: number, metadata?: Record<string, any>): Promise<string> {
  const edgeId = uuidv4();
  const { rows } = await db.query(
    `INSERT INTO rt_dep_edges (edge_id, source_node_id, target_node_id, dep_type, weight, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (source_node_id, target_node_id, dep_type)
     DO UPDATE SET weight = EXCLUDED.weight, metadata = EXCLUDED.metadata
     RETURNING edge_id`,
    [edgeId, sourceId, targetId, depType, weight, metadata ? JSON.stringify(metadata) : null]
  );
  return rows[0].edge_id;
}

// ─── LLM: Extract Dependencies from Code ──────────────

async function extractDependencies(code: string, filePath: string, repo: string): Promise<{
  exports: Array<{ symbol: string; symbol_type: string; signature: string; description: string }>;
  imports: Array<{ symbol: string; from_repo: string; from_file: string }>;
  calls: Array<{ symbol: string; target_repo: string; target_file: string; target_symbol: string }>;
}> {
  try {
    const res = await llm.chat.completions.create({
      model: CONFIG.LLM_MODEL,
      temperature: 0,
      max_tokens: 1500,
      messages: [{
        role: "system",
        content: `You are a code dependency analyzer. Extract all exported symbols, imports from other repos/files, and cross-file function calls.

File: ${repo}/${filePath}
Code:
\`\`\`
${code.slice(0, 6000)}
\`\`\`

Return ONLY valid JSON:
{
  "exports": [{"symbol":"functionName","symbol_type":"function|class|export|endpoint|event|schema","signature":"full signature","description":"what it does"}],
  "imports": [{"symbol":"importedName","from_repo":"repo-name or same","from_file":"path/to/file"}],
  "calls": [{"symbol":"localRef","target_repo":"repo-name","target_file":"path/to/file","target_symbol":"functionName"}]
}

Rules:
- symbol_type: function, class, export, endpoint (for API routes), event (for pub/sub), schema (for DB/types), package
- For API endpoints, symbol = "POST /path" or "GET /path", signature = the route handler signature
- For imports from node_modules, from_repo = package name, from_file = package name
- Only include cross-file dependencies, not internal function calls within the same file`
      }],
    });
    const content = res.choices[0].message.content || "{}";
    const json = JSON.parse(content.replace(/```json?\n?/g, "").replace(/```/g, "").trim());
    return {
      exports: Array.isArray(json.exports) ? json.exports : [],
      imports: Array.isArray(json.imports) ? json.imports : [],
      calls: Array.isArray(json.calls) ? json.calls : [],
    };
  } catch {
    return { exports: [], imports: [], calls: [] };
  }
}

// ─── Index a single file ──────────────────────────────

export async function indexFile(opts: {
  repo: string;
  filePath: string;
  code: string;
  volumeId: string;
}): Promise<{ nodes: number; edges: number }> {
  const { repo, filePath, code, volumeId } = opts;
  const deps = await extractDependencies(code, filePath, repo);
  let nodeCount = 0;
  let edgeCount = 0;

  // 1. Create nodes for all exports
  const exportNodeIds = new Map<string, string>();
  for (const exp of deps.exports) {
    const nid = await upsertNode({
      repo, file_path: filePath, symbol: exp.symbol,
      symbol_type: exp.symbol_type, signature: exp.signature,
      description: exp.description, volume_id: volumeId,
    });
    exportNodeIds.set(exp.symbol, nid);
    nodeCount++;
  }

  // 2. Create edges for imports
  for (const imp of deps.imports) {
    const fromRepo = imp.from_repo === "same" ? repo : imp.from_repo;
    // Find or create the target node
    const { rows: targetRows } = await db.query(
      `SELECT node_id FROM rt_dep_nodes WHERE repo = $1 AND symbol = $2 LIMIT 1`,
      [fromRepo, imp.symbol]
    );
    let targetId: string;
    if (targetRows.length > 0) {
      targetId = targetRows[0].node_id;
    } else {
      targetId = await upsertNode({
        repo: fromRepo, file_path: imp.from_file, symbol: imp.symbol,
        symbol_type: "export", volume_id: volumeId,
      });
      nodeCount++;
    }

    // Find a local node that imports it (use first export or create a file-level node)
    let sourceId = exportNodeIds.values().next().value;
    if (!sourceId) {
      sourceId = await upsertNode({
        repo, file_path: filePath, symbol: `[file] ${filePath}`,
        symbol_type: "export", volume_id: volumeId,
      });
      nodeCount++;
    }
    await upsertEdge(sourceId, targetId, "imports", 0.6);
    edgeCount++;
  }

  // 3. Create edges for cross-file calls
  for (const call of deps.calls) {
    const targetRepo = call.target_repo === "same" ? repo : call.target_repo;
    const { rows: targetRows } = await db.query(
      `SELECT node_id FROM rt_dep_nodes WHERE repo = $1 AND symbol = $2 LIMIT 1`,
      [targetRepo, call.target_symbol]
    );
    let targetId: string;
    if (targetRows.length > 0) {
      targetId = targetRows[0].node_id;
    } else {
      targetId = await upsertNode({
        repo: targetRepo, file_path: call.target_file, symbol: call.target_symbol,
        symbol_type: "function", volume_id: volumeId,
      });
      nodeCount++;
    }

    let sourceId = exportNodeIds.get(call.symbol) || exportNodeIds.values().next().value;
    if (!sourceId) {
      sourceId = await upsertNode({
        repo, file_path: filePath, symbol: `[file] ${filePath}`,
        symbol_type: "export", volume_id: volumeId,
      });
      nodeCount++;
    }
    await upsertEdge(sourceId, targetId, "calls", 0.8, { via: call.symbol });
    edgeCount++;
  }

  return { nodes: nodeCount, edges: edgeCount };
}

// ─── Index a GitHub repo via API ──────────────────────

const GH_API = "https://api.github.com";

export async function indexGitHubRepo(opts: {
  token: string;
  repo: string;
  volumeId: string;
  extensions?: string[];
}): Promise<{ files_indexed: number; total_nodes: number; total_edges: number; files: string[] }> {
  const { token, repo, volumeId } = opts;
  const extensions = opts.extensions || [".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs", ".java"];
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  // Get file tree (recursive)
  const { data: tree } = await axios.get(`${GH_API}/repos/${repo}/git/trees/HEAD?recursive=1`, { headers });
  const codeFiles = (tree.tree || [])
    .filter((f: any) => f.type === "blob" && extensions.some(ext => f.path.endsWith(ext)))
    .filter((f: any) => !f.path.includes("node_modules") && !f.path.includes("dist/") && !f.path.includes(".min."))
    .slice(0, 50); // cap at 50 files

  let totalNodes = 0;
  let totalEdges = 0;
  const indexed: string[] = [];

  for (const file of codeFiles) {
    try {
      const { data: blob } = await axios.get(`${GH_API}/repos/${repo}/contents/${file.path}`, { headers });
      const code = Buffer.from(blob.content, "base64").toString("utf-8");
      if (code.length < 50 || code.length > 15000) continue; // skip tiny/huge files

      const result = await indexFile({ repo, filePath: file.path, code, volumeId });
      totalNodes += result.nodes;
      totalEdges += result.edges;
      indexed.push(file.path);
    } catch {
      // skip files that can't be read
    }
  }

  return { files_indexed: indexed.length, total_nodes: totalNodes, total_edges: totalEdges, files: indexed };
}

// ─── Impact Analysis (the key feature) ────────────────

export async function analyzeImpact(opts: {
  repo: string;
  symbol: string;
  changeDescription: string;
  maxDepth?: number;
}): Promise<{
  changed: DependencyNode;
  impacts: ImpactResult[];
  summary: string;
  migrationAnalysis?: any;
}> {
  const { repo, symbol, changeDescription, maxDepth = 3 } = opts;

  // 1. Find the changed node (by exact match or semantic search)
  let changedNode: DependencyNode | null = null;

  const { rows: exactMatch } = await db.query(
    `SELECT * FROM rt_dep_nodes WHERE repo = $1 AND symbol = $2 LIMIT 1`,
    [repo, symbol]
  );
  if (exactMatch.length > 0) {
    changedNode = mapNode(exactMatch[0]);
  } else {
    // Semantic fallback — find closest symbol
    const vec = await embed(`${symbol} in ${repo} ${changeDescription}`);
    const { rows: semanticMatch } = await db.query(
      `SELECT *, 1 - (embedding <=> $1::vector) AS score
       FROM rt_dep_nodes WHERE repo = $2
       ORDER BY embedding <=> $1::vector LIMIT 1`,
      [vectorToSql(vec), repo]
    );
    if (semanticMatch.length > 0 && parseFloat(semanticMatch[0].score) > 0.3) {
      changedNode = mapNode(semanticMatch[0]);
    }
  }

  if (!changedNode) {
    return { changed: { node_id: "", repo, file_path: "", symbol, symbol_type: "unknown", volume_id: "" }, impacts: [], summary: `Symbol "${symbol}" not found in dependency graph for ${repo}.` };
  }

  // 2. BFS traversal: find all nodes that DEPEND ON the changed node (reverse edges)
  const impacts: ImpactResult[] = [];
  const visited = new Set<string>([changedNode.node_id]);
  let frontier = [changedNode.node_id];
  let depth = 0;

  while (frontier.length > 0 && depth < maxDepth) {
    depth++;
    const nextFrontier: string[] = [];

    for (const nodeId of frontier) {
      // Find edges where this node is the TARGET (i.e., something depends on it)
      const { rows: dependents } = await db.query(
        `SELECT e.*, n.* FROM rt_dep_edges e
         JOIN rt_dep_nodes n ON n.node_id = e.source_node_id
         WHERE e.target_node_id = $1`,
        [nodeId]
      );

      for (const row of dependents) {
        if (visited.has(row.source_node_id)) continue;
        visited.add(row.source_node_id);

        const depNode = mapNode(row);
        const edge: DependencyEdge = {
          edge_id: row.edge_id,
          source_node_id: row.source_node_id,
          target_node_id: row.target_node_id,
          dep_type: row.dep_type,
          weight: parseFloat(row.weight),
          metadata: row.metadata,
        };

        const risk = depth === 1 && edge.weight >= 0.7 ? "high" : depth <= 2 && edge.weight >= 0.4 ? "medium" : "low";
        const impactType = depth === 1 ? "direct" : "transitive";

        impacts.push({
          node: depNode,
          edge,
          depth,
          impact_type: impactType,
          risk,
          explanation: "", // filled by LLM below
        });

        nextFrontier.push(row.source_node_id);
      }
    }
    frontier = nextFrontier;
  }

  // 3. LLM: Generate human-readable impact explanations
  if (impacts.length > 0) {
    const impactSummaryInput = impacts.slice(0, 15).map(i =>
      `${i.node.repo}/${i.node.file_path}::${i.node.symbol} (${i.edge.dep_type}, depth=${i.depth}, risk=${i.risk})`
    ).join("\n");

    try {
      const res = await llm.chat.completions.create({
        model: CONFIG.LLM_MODEL,
        temperature: 0,
        max_tokens: 1000,
        messages: [{
          role: "system",
          content: `You are a cross-repo dependency impact analyzer. A developer is changing:

Symbol: ${changedNode.symbol} (${changedNode.symbol_type})
File: ${changedNode.repo}/${changedNode.file_path}
Signature: ${changedNode.signature || "N/A"}
Change: ${changeDescription}

These symbols depend on it (directly or transitively):
${impactSummaryInput}

For EACH affected symbol, write a brief impact explanation (1-2 sentences) about what could break and why.
Return ONLY a JSON array of strings, one per affected symbol above, in the same order.
Example: ["This function calls calculateTotal() directly — changing the return type will cause a type error here.", ...]`
        }],
      });
      const explanations = JSON.parse(res.choices[0].message.content || "[]");
      if (Array.isArray(explanations)) {
        for (let i = 0; i < Math.min(explanations.length, impacts.length); i++) {
          impacts[i].explanation = explanations[i] || "";
        }
      }
    } catch {
      // Fill with generic explanations
      for (const imp of impacts) {
        imp.explanation = `${imp.node.symbol} in ${imp.node.repo} ${imp.edge.dep_type} the changed symbol (${imp.impact_type}, depth ${imp.depth}).`;
      }
    }
  }

  // 4. Generate overall summary
  const crossRepoImpacts = impacts.filter(i => i.node.repo !== repo);
  const highRisk = impacts.filter(i => i.risk === "high");
  const summary = impacts.length === 0
    ? `No downstream dependencies found for ${symbol}.`
    : `Changing ${symbol} in ${repo} affects ${impacts.length} symbol${impacts.length > 1 ? "s" : ""} across ${new Set(impacts.map(i => i.node.repo)).size} repo${new Set(impacts.map(i => i.node.repo)).size > 1 ? "s" : ""}. ${highRisk.length} high-risk, ${crossRepoImpacts.length} cross-repo impact${crossRepoImpacts.length !== 1 ? "s" : ""}.`;

  // 5. Auto-trigger migration analysis if change looks like a schema change
  let migrationAnalysis: any = null;
  const isSchemaChange = /\b(ALTER|CREATE|DROP|RENAME|ADD COLUMN|DROP COLUMN|MODIFY|TRUNCATE|INDEX|CONSTRAINT|MIGRATION)\b/i.test(changeDescription)
    || changedNode.symbol_type === "schema"
    || changedNode.symbol_type === "endpoint" && /\b(migrate|schema|table|column)\b/i.test(changeDescription);

  if (isSchemaChange && isAutoDBConfigured() && CONFIG.AUTODB_CONNECTION_ID) {
    try {
      // Extract SQL from the change description or generate from context
      const sqlMatch = changeDescription.match(/```sql\s*([\s\S]*?)```/) || changeDescription.match(/(?:SQL|sql):\s*(.+)/);
      const migrationSql = sqlMatch ? sqlMatch[1].trim() : changeDescription;

      if (migrationSql.length > 5) {
        migrationAnalysis = await analyzeMigration(CONFIG.AUTODB_CONNECTION_ID, migrationSql);

        // Write findings to shared memory
        const riskEmoji = migrationAnalysis.riskCategory === "critical" ? "🔴" : migrationAnalysis.riskCategory === "high" ? "🟠" : migrationAnalysis.riskCategory === "medium" ? "🟡" : "🟢";
        const tables = migrationAnalysis.affectedTables.map((t: any) => `${t.table} (${t.impact})`).join(", ");
        await writeMemory({
          content: `[auto-migration] ${riskEmoji} Impact analysis for "${symbol}" triggered migration check. Risk ${migrationAnalysis.riskScore}/100 (${migrationAnalysis.riskCategory}). Affected tables: ${tables}. Sandbox: ${migrationAnalysis.sandboxResult.passed ? "PASSED" : "FAILED"}. ${migrationAnalysis.rollbackPlan.hasIrreversible ? "⚠️ HAS IRREVERSIBLE CHANGES" : "Fully reversible."}`,
          volumeId: changedNode.volume_id,
          agent: "migration-analyzer",
          category: "discovery",
        });
      }
    } catch {
      // Migration analysis is best-effort — don't block impact analysis
    }
  }

  return { changed: changedNode, impacts, summary, migrationAnalysis };
}

// ─── Query the graph ──────────────────────────────────

export async function getGraph(volumeId?: string): Promise<{
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  stats: { repos: number; nodes: number; edges: number; cross_repo_edges: number };
}> {
  const whereClause = volumeId ? "WHERE n.volume_id = $1" : "";
  const params = volumeId ? [volumeId] : [];

  const { rows: nodeRows } = await db.query(
    `SELECT * FROM rt_dep_nodes n ${whereClause} ORDER BY repo, file_path`, params
  );
  const nodes = nodeRows.map(mapNode);

  const nodeIds = nodes.map(n => n.node_id);
  let edges: DependencyEdge[] = [];
  if (nodeIds.length > 0) {
    const { rows: edgeRows } = await db.query(
      `SELECT * FROM rt_dep_edges WHERE source_node_id = ANY($1) OR target_node_id = ANY($1)`,
      [nodeIds]
    );
    edges = edgeRows.map(mapEdge);
  }

  const repos = new Set(nodes.map(n => n.repo));
  const crossRepoEdges = edges.filter(e => {
    const src = nodes.find(n => n.node_id === e.source_node_id);
    const tgt = nodes.find(n => n.node_id === e.target_node_id);
    return src && tgt && src.repo !== tgt.repo;
  });

  return {
    nodes,
    edges,
    stats: { repos: repos.size, nodes: nodes.length, edges: edges.length, cross_repo_edges: crossRepoEdges.length },
  };
}

// ─── Search nodes semantically ────────────────────────

export async function searchNodes(query: string, limit = 10): Promise<Array<DependencyNode & { score: number }>> {
  const vec = await embed(query);
  const { rows } = await db.query(
    `SELECT *, 1 - (embedding <=> $1::vector) AS score
     FROM rt_dep_nodes
     ORDER BY embedding <=> $1::vector
     LIMIT $2`,
    [vectorToSql(vec), limit]
  );
  return rows.map(r => ({ ...mapNode(r), score: parseFloat(r.score) }));
}

// ─── List indexed repos ────────────────────────────────

export async function listRepos(): Promise<Array<{ repo: string; node_count: number; file_count: number; last_indexed: string }>> {
  const { rows } = await db.query(
    `SELECT repo, COUNT(*) as node_count, COUNT(DISTINCT file_path) as file_count, MAX(updated_at) as last_indexed
     FROM rt_dep_nodes GROUP BY repo ORDER BY last_indexed DESC`
  );
  return rows;
}

// ─── Helpers ──────────────────────────────────────────

function mapNode(row: any): DependencyNode {
  return {
    node_id: row.node_id,
    repo: row.repo,
    file_path: row.file_path,
    symbol: row.symbol,
    symbol_type: row.symbol_type,
    signature: row.signature,
    description: row.description,
    volume_id: row.volume_id,
  };
}

function mapEdge(row: any): DependencyEdge {
  return {
    edge_id: row.edge_id,
    source_node_id: row.source_node_id,
    target_node_id: row.target_node_id,
    dep_type: row.dep_type,
    weight: parseFloat(row.weight),
    metadata: row.metadata,
  };
}
