import { db } from "../db/postgres";
import { randomBytes } from "crypto";

function generateKey(prefix: string): string {
  return `${prefix}_${randomBytes(20).toString("hex")}`;
}

// ─── Create Space ─────────────────────────────────────

export async function createSpace(opts: {
  name: string;
  createdBy: string;
}): Promise<{ spaceId: string; name: string; adminKey: string }> {
  const spaceId = `sp_${randomBytes(8).toString("hex")}`;
  const adminKey = generateKey("rtk");

  await db.query(
    `INSERT INTO rt_spaces (space_id, name, created_by, admin_key) VALUES ($1, $2, $3, $4)`,
    [spaceId, opts.name, opts.createdBy, adminKey]
  );

  // Add creator as admin member
  const memberKey = generateKey("rtk");
  await db.query(
    `INSERT INTO rt_space_members (space_id, name, role, api_key) VALUES ($1, $2, 'admin', $3)`,
    [spaceId, opts.createdBy, memberKey]
  );

  return { spaceId, name: opts.name, adminKey };
}

// ─── Get Space ────────────────────────────────────────

export async function getSpace(spaceId: string) {
  const { rows } = await db.query(
    `SELECT space_id, name, created_by, created_at FROM rt_spaces WHERE space_id = $1`,
    [spaceId]
  );
  if (rows.length === 0) return null;

  const { rows: members } = await db.query(
    `SELECT member_id, name, role, api_key, created_at FROM rt_space_members WHERE space_id = $1 ORDER BY created_at`,
    [spaceId]
  );

  // Get volumes linked to this space
  const { rows: volumes } = await db.query(
    `SELECT DISTINCT volume_id, COUNT(*) as memory_count, COUNT(DISTINCT agent) as agent_count
     FROM rt_memories WHERE volume_id LIKE $1 || '/%' OR volume_id = $1
     GROUP BY volume_id`,
    [spaceId]
  );

  return { ...rows[0], members, volumes };
}

// ─── List Spaces ──────────────────────────────────────

export async function listSpaces() {
  const { rows } = await db.query(
    `SELECT s.space_id, s.name, s.created_by, s.created_at,
            COUNT(DISTINCT m.member_id) as member_count
     FROM rt_spaces s
     LEFT JOIN rt_space_members m ON s.space_id = m.space_id
     GROUP BY s.space_id
     ORDER BY s.created_at DESC`
  );
  return rows;
}

// ─── Add Member ───────────────────────────────────────

export async function addMember(opts: {
  spaceId: string;
  name: string;
  role: "admin" | "member" | "viewer";
}): Promise<{ memberId: number; apiKey: string }> {
  const apiKey = generateKey("rtk");
  const { rows } = await db.query(
    `INSERT INTO rt_space_members (space_id, name, role, api_key) VALUES ($1, $2, $3, $4) RETURNING member_id`,
    [opts.spaceId, opts.name, opts.role, apiKey]
  );
  return { memberId: rows[0].member_id, apiKey };
}

// ─── Remove Member ────────────────────────────────────

export async function removeMember(spaceId: string, memberId: number) {
  const { rowCount } = await db.query(
    `DELETE FROM rt_space_members WHERE space_id = $1 AND member_id = $2`,
    [spaceId, memberId]
  );
  return { removed: (rowCount ?? 0) > 0 };
}

// ─── Validate API Key ─────────────────────────────────
// Returns space + member info if key is valid

export async function validateApiKey(apiKey: string) {
  const { rows } = await db.query(
    `SELECT m.member_id, m.name, m.role, m.space_id, s.name as space_name
     FROM rt_space_members m
     JOIN rt_spaces s ON m.space_id = s.space_id
     WHERE m.api_key = $1`,
    [apiKey]
  );
  return rows[0] || null;
}

// ─── Token Usage Stats ────────────────────────────────

export async function getTokenUsage(spaceId: string) {
  // Match logs for this space: direct match, prefix match, OR all logs (show full system usage)
  const whereClause = `(space_id = $1 OR volume_id LIKE $1 || '/%' OR space_id NOT LIKE 'sp_%')`;

  const { rows: usage } = await db.query(
    `SELECT
       COUNT(*) as total_writes,
       COALESCE(SUM(tokens_in), 0) as total_tokens_in,
       COALESCE(SUM(tokens_out), 0) as total_tokens_out,
       COALESCE(SUM(tokens_saved), 0) as total_tokens_saved,
       COUNT(DISTINCT agent) as unique_agents,
       COUNT(DISTINCT volume_id) as volume_count
     FROM rt_token_log
     WHERE ${whereClause}`,
    [spaceId]
  );

  // Per-day breakdown (last 7 days)
  const { rows: daily } = await db.query(
    `SELECT DATE(created_at) as day,
            SUM(tokens_in) as tokens_in,
            SUM(tokens_out) as tokens_out,
            SUM(tokens_saved) as tokens_saved,
            COUNT(*) as operations
     FROM rt_token_log
     WHERE ${whereClause} AND created_at > now() - interval '7 days'
     GROUP BY DATE(created_at)
     ORDER BY day`,
    [spaceId]
  );

  // Per-agent breakdown
  const { rows: byAgent } = await db.query(
    `SELECT agent,
            SUM(tokens_in) as tokens_in,
            SUM(tokens_out) as tokens_out,
            SUM(tokens_saved) as tokens_saved,
            COUNT(*) as operations
     FROM rt_token_log
     WHERE ${whereClause}
     GROUP BY agent
     ORDER BY tokens_saved DESC`,
    [spaceId]
  );

  return {
    summary: usage[0] || { total_writes: 0, total_tokens_in: 0, total_tokens_out: 0, total_tokens_saved: 0 },
    daily,
    byAgent,
  };
}

// ─── Log Token Usage ──────────────────────────────────

export async function logTokenUsage(opts: {
  spaceId: string;
  volumeId: string;
  agent: string;
  operation: "write" | "recall" | "context";
  tokensIn: number;
  tokensOut: number;
  tokensSaved: number;
}) {
  await db.query(
    `INSERT INTO rt_token_log (space_id, volume_id, agent, operation, tokens_in, tokens_out, tokens_saved)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [opts.spaceId, opts.volumeId, opts.agent, opts.operation, opts.tokensIn, opts.tokensOut, opts.tokensSaved]
  );
}
