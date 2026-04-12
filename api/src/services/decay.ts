/**
 * Memory Decay & Drift Correction Engine
 * ────────────────────────────────────────
 *
 * Implements biologically-inspired memory dynamics:
 *
 *   Effective relevance  D(t) = α · e^(-λ · age) + (1-α) · R(t)
 *
 * where:
 *   λ  = per-memory decay rate  (default 0.02 /day → half-life ≈ 35 days)
 *   α  = 0.6  (weight of time-decay vs reinforcement)
 *   R  = reinforcement from access:
 *        min(1, access_count/10) · e^(-μ · stale_days)
 *   μ  = 0.05  (access-boost half-life ≈ 14 days)
 *
 * Drift correction:
 *   When a new memory is semantically similar (0.65–0.95) to an existing
 *   memory and the guard approves it, the old memory is marked as
 *   `superseded`.  Its decay rate doubles so it fades naturally while
 *   the fresh fact rises.
 */

import { db } from "../db/postgres";
import { broadcast } from "../ws/server";

// ── Constants ────────────────────────────────────────

const ALPHA          = 0.6;   // weight: time-decay vs reinforcement
const DEFAULT_LAMBDA = 0.02;  // base decay rate (/day) → half-life ≈ 35 d
const MU             = 0.05;  // reinforcement decay (/day) → HL ≈ 14 d
const DECAY_FLOOR    = 0.05;  // minimum score — never fully invisible
const SUPERSEDE_MULT = 2.0;   // decay-rate multiplier for superseded memories
const STALE_DAYS     = 90;    // after 90 days with no access → auto-mark decayed

// ── Decay score (computed, never stored) ─────────────

export interface DecayFactors {
  ageDays: number;
  staleDays: number;
  accessCount: number;
  decayRate: number;
  reinforcement: number;
  driftStatus: string;
}

/**
 * Pure function — computes effective decay score ∈ [DECAY_FLOOR, 1.0]
 */
export function computeDecayScore(f: DecayFactors): number {
  // Time decay: e^(-λ·age)
  const timeFactor = Math.exp(-f.decayRate * f.ageDays);

  // Reinforcement factor: usage recency + access frequency
  const accessFactor = Math.min(1.0, f.accessCount / 10);
  const recencyFactor = f.staleDays > 0
    ? Math.exp(-MU * f.staleDays)
    : 1.0; // just accessed
  const reinforcementFactor = accessFactor * recencyFactor + f.reinforcement * recencyFactor;

  // Weighted combination
  let score = ALPHA * timeFactor + (1 - ALPHA) * Math.min(1.0, reinforcementFactor);

  // Superseded memories get extra penalty
  if (f.driftStatus === "superseded") {
    score *= 0.5;
  } else if (f.driftStatus === "decayed") {
    score = DECAY_FLOOR;
  }

  return Math.max(DECAY_FLOOR, Math.min(1.0, score));
}

// ── SQL fragment for inline decay scoring ────────────

/**
 * Returns a SQL expression that computes the decay score inline.
 * Use in SELECT / ORDER BY to avoid a second round-trip.
 */
export function decayScoreSQL(): string {
  return `
    GREATEST(${DECAY_FLOOR},
      LEAST(1.0,
        ${ALPHA} * exp(-COALESCE(decay_rate, ${DEFAULT_LAMBDA})
                       * EXTRACT(EPOCH FROM now() - created_at) / 86400.0)
        + ${1 - ALPHA} * LEAST(1.0,
            LEAST(1.0, COALESCE(access_count, 0) / 10.0)
            * exp(-${MU} * EXTRACT(EPOCH FROM now() - COALESCE(last_accessed, created_at)) / 86400.0)
            + COALESCE(reinforcement, 0)
              * exp(-${MU} * EXTRACT(EPOCH FROM now() - COALESCE(last_accessed, created_at)) / 86400.0)
          )
        * CASE
            WHEN COALESCE(drift_status, 'active') = 'superseded' THEN 0.5
            WHEN COALESCE(drift_status, 'active') = 'decayed'    THEN 0.0
            ELSE 1.0
          END
      )
    )`.replace(/\n\s+/g, " ").trim();
}

// ── Reinforce on access ──────────────────────────────

/**
 * Called every time a memory is returned in a recall result.
 * Increments access_count, updates last_accessed, adds a small
 * reinforcement boost (diminishing returns via log).
 */
export async function reinforceMemory(memoryId: string): Promise<void> {
  await db.query(
    `UPDATE rt_memories
     SET access_count  = COALESCE(access_count, 0) + 1,
         last_accessed  = now(),
         reinforcement  = LEAST(1.0, COALESCE(reinforcement, 0) + 0.1 / (1 + LN(1 + COALESCE(access_count, 0))))
     WHERE memory_id = $1`,
    [memoryId]
  );
}

/**
 * Batch reinforce — used after a recall returns multiple memories.
 */
export async function reinforceMemories(memoryIds: string[]): Promise<void> {
  if (memoryIds.length === 0) return;
  await db.query(
    `UPDATE rt_memories
     SET access_count  = COALESCE(access_count, 0) + 1,
         last_accessed  = now(),
         reinforcement  = LEAST(1.0, COALESCE(reinforcement, 0) + 0.1 / (1 + LN(1 + COALESCE(access_count, 0))))
     WHERE memory_id = ANY($1::uuid[])`,
    [memoryIds]
  );
}

// ── Drift correction ─────────────────────────────────

/**
 * When a new memory is approved/merged that overlaps with an existing
 * one (0.65–0.95 similarity), mark the older memory as superseded.
 * Its decay_rate is doubled so it fades faster.
 */
export async function markSuperseded(
  oldMemoryId: string,
  newMemoryId: string,
  volumeId: string
): Promise<void> {
  await db.query(
    `UPDATE rt_memories
     SET drift_status   = 'superseded',
         superseded_by  = $1,
         decay_rate     = COALESCE(decay_rate, ${DEFAULT_LAMBDA}) * ${SUPERSEDE_MULT}
     WHERE memory_id = $2
       AND COALESCE(drift_status, 'active') = 'active'`,
    [newMemoryId, oldMemoryId]
  );
  broadcast(volumeId, {
    type: "drift_correction",
    old_memory_id: oldMemoryId,
    new_memory_id: newMemoryId,
    action: "superseded",
  });
}

// ── Background sweep ─────────────────────────────────

/**
 * Periodic job: marks memories as 'decayed' when their computed
 * score drops below the floor or they haven't been accessed in
 * STALE_DAYS. Returns count of newly decayed memories.
 */
export async function sweepDecayed(): Promise<{ decayed: number; superseded: number }> {
  // 1. Mark truly stale memories
  const { rowCount: decayed } = await db.query(
    `UPDATE rt_memories
     SET drift_status = 'decayed'
     WHERE COALESCE(drift_status, 'active') = 'active'
       AND COALESCE(last_accessed, created_at) < now() - interval '${STALE_DAYS} days'
       AND (${decayScoreSQL()}) < ${DECAY_FLOOR + 0.02}`
  );

  // 2. Count current superseded
  const { rows } = await db.query(
    `SELECT COUNT(*) as cnt FROM rt_memories WHERE drift_status = 'superseded'`
  );

  return {
    decayed: decayed || 0,
    superseded: parseInt(rows[0]?.cnt || "0", 10),
  };
}

// ── Decay analytics per volume ───────────────────────

export interface DecayStats {
  total_memories: number;
  active: number;
  superseded: number;
  decayed: number;
  avg_decay_score: number;
  avg_access_count: number;
  avg_age_days: number;
  most_reinforced: Array<{
    memory_id: string;
    content_preview: string;
    access_count: number;
    decay_score: number;
  }>;
  most_decayed: Array<{
    memory_id: string;
    content_preview: string;
    age_days: number;
    decay_score: number;
    drift_status: string;
  }>;
  drift_events: Array<{
    old_memory_id: string;
    new_memory_id: string;
    old_preview: string;
    new_preview: string;
    superseded_at: string;
  }>;
}

export async function getDecayStats(volumeId: string): Promise<DecayStats> {
  const dsSQL = decayScoreSQL();

  const [counts, avgs, reinforced, decayedList, drifts] = await Promise.all([
    // Status counts
    db.query(
      `SELECT
         COUNT(*) as total,
         COUNT(*) FILTER (WHERE COALESCE(drift_status,'active')='active') as active,
         COUNT(*) FILTER (WHERE drift_status='superseded') as superseded,
         COUNT(*) FILTER (WHERE drift_status='decayed') as decayed
       FROM rt_memories WHERE volume_id=$1`,
      [volumeId]
    ),
    // Averages
    db.query(
      `SELECT
         AVG(${dsSQL}) as avg_score,
         AVG(COALESCE(access_count,0)) as avg_access,
         AVG(EXTRACT(EPOCH FROM now()-created_at)/86400.0) as avg_age
       FROM rt_memories WHERE volume_id=$1`,
      [volumeId]
    ),
    // Top reinforced
    db.query(
      `SELECT memory_id, LEFT(content, 80) as preview, COALESCE(access_count,0) as ac,
              (${dsSQL}) as ds
       FROM rt_memories WHERE volume_id=$1
       ORDER BY COALESCE(access_count,0) DESC LIMIT 5`,
      [volumeId]
    ),
    // Most decayed
    db.query(
      `SELECT memory_id, LEFT(content, 80) as preview,
              EXTRACT(EPOCH FROM now()-created_at)/86400.0 as age,
              (${dsSQL}) as ds,
              COALESCE(drift_status,'active') as drift
       FROM rt_memories WHERE volume_id=$1
       ORDER BY (${dsSQL}) ASC LIMIT 5`,
      [volumeId]
    ),
    // Drift events (superseded pairs)
    db.query(
      `SELECT m.memory_id as old_id, m.superseded_by as new_id,
              LEFT(m.content,60) as old_preview,
              LEFT(n.content,60) as new_preview,
              m.last_accessed as superseded_at
       FROM rt_memories m
       LEFT JOIN rt_memories n ON n.memory_id = m.superseded_by
       WHERE m.volume_id=$1 AND m.drift_status='superseded'
       ORDER BY m.last_accessed DESC NULLS LAST
       LIMIT 10`,
      [volumeId]
    ),
  ]);

  const c = counts.rows[0] || {};
  const a = avgs.rows[0] || {};

  return {
    total_memories: parseInt(c.total || "0"),
    active: parseInt(c.active || "0"),
    superseded: parseInt(c.superseded || "0"),
    decayed: parseInt(c.decayed || "0"),
    avg_decay_score: parseFloat(a.avg_score || "0"),
    avg_access_count: parseFloat(a.avg_access || "0"),
    avg_age_days: parseFloat(a.avg_age || "0"),
    most_reinforced: reinforced.rows.map(r => ({
      memory_id: r.memory_id,
      content_preview: r.preview,
      access_count: parseInt(r.ac),
      decay_score: parseFloat(r.ds),
    })),
    most_decayed: decayedList.rows.map(r => ({
      memory_id: r.memory_id,
      content_preview: r.preview,
      age_days: parseFloat(r.age),
      decay_score: parseFloat(r.ds),
      drift_status: r.drift,
    })),
    drift_events: drifts.rows.map(r => ({
      old_memory_id: r.old_id,
      new_memory_id: r.new_id,
      old_preview: r.old_preview,
      new_preview: r.new_preview,
      superseded_at: r.superseded_at,
    })),
  };
}

// ── Start background sweep timer ─────────────────────

let sweepTimer: ReturnType<typeof setInterval> | null = null;

export function startDecaySweep(intervalMs = 60 * 60 * 1000): void {
  if (sweepTimer) return;
  console.log(`[DECAY] Sweep scheduled every ${intervalMs / 60000} min`);
  sweepTimer = setInterval(async () => {
    try {
      const result = await sweepDecayed();
      if (result.decayed > 0) {
        console.log(`[DECAY] Sweep: ${result.decayed} decayed, ${result.superseded} superseded`);
      }
    } catch (err: any) {
      console.warn("[DECAY] Sweep error:", err.message);
    }
  }, intervalMs);
}
