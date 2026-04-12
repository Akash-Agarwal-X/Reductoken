import Redis from "ioredis";
import crypto from "crypto";
import { CONFIG } from "../config/env";

// ─── Redis Client ─────────────────────────────────────

let redis: Redis | null = null;
let redisReady = false;

export function initRedis(): void {
  redis = new Redis(CONFIG.REDIS_URL, {
    maxRetriesPerRequest: 3,
    retryStrategy(times) {
      if (times > 3) {
        redisReady = false;
        return null;
      }
      return Math.min(times * 200, 2000);
    },
  });
  redis.on("error", (err) => {
    redisReady = false;
    console.warn("[REDIS] Error:", err.message);
  });
  redis.on("ready", () => {
    redisReady = true;
    console.log("[REDIS] Connected and ready");
  });
}

function isConnected(): boolean {
  return redisReady && redis !== null;
}

// ─── Cache Helpers ────────────────────────────────────

function hashKey(prefix: string, ...parts: string[]): string {
  const hash = crypto.createHash("sha256").update(parts.join(":")).digest("hex").slice(0, 16);
  return `rt:${prefix}:${hash}`;
}

// ─── Recall Cache ─────────────────────────────────────
// Cache recall results for identical/near-identical queries

export async function getCachedRecall(
  volumeId: string,
  query: string
): Promise<any | null> {
  if (!isConnected()) return null;
  try {
    const key = hashKey("recall", volumeId, query.toLowerCase().trim());
    const cached = await redis!.get(key);
    return cached ? JSON.parse(cached) : null;
  } catch {
    return null;
  }
}

export async function setCachedRecall(
  volumeId: string,
  query: string,
  result: any,
  ttlSeconds = 300 // 5 min default
): Promise<void> {
  if (!isConnected()) return;
  try {
    const key = hashKey("recall", volumeId, query.toLowerCase().trim());
    await redis!.set(key, JSON.stringify(result), "EX", ttlSeconds);
  } catch {
    // Non-critical
  }
}

// ─── Context Cache ────────────────────────────────────
// Cache built context for a volume + role combination

export async function getCachedContext(
  volumeId: string,
  task: string,
  role?: string
): Promise<any | null> {
  if (!isConnected()) return null;
  try {
    const key = hashKey("ctx", volumeId, task.toLowerCase().trim(), role || "");
    const cached = await redis!.get(key);
    return cached ? JSON.parse(cached) : null;
  } catch {
    return null;
  }
}

export async function setCachedContext(
  volumeId: string,
  task: string,
  role: string | undefined,
  result: any,
  ttlSeconds = 120 // 2 min — context is fresher
): Promise<void> {
  if (!isConnected()) return;
  try {
    const key = hashKey("ctx", volumeId, task.toLowerCase().trim(), role || "");
    await redis!.set(key, JSON.stringify(result), "EX", ttlSeconds);
  } catch {
    // Non-critical
  }
}

// ─── Invalidation ─────────────────────────────────────
// Called when new memories are written to a volume

export async function invalidateVolume(volumeId: string): Promise<void> {
  if (!isConnected()) return;
  try {
    // Scan and delete all keys for this volume
    // Using pattern: rt:*:<hash> — we can't pattern match by volume directly
    // Instead, maintain a set of keys per volume
    const setKey = `rt:vol:${volumeId}`;
    const keys = await redis!.smembers(setKey);
    if (keys.length > 0) {
      await redis!.del(...keys, setKey);
    }
  } catch {
    // Non-critical
  }
}

// Track keys for invalidation
export async function trackKey(volumeId: string, key: string): Promise<void> {
  if (!isConnected()) return;
  try {
    await redis!.sadd(`rt:vol:${volumeId}`, key);
    await redis!.expire(`rt:vol:${volumeId}`, 600); // 10 min TTL on the set itself
  } catch {
    // Non-critical
  }
}

// ─── Session Store ────────────────────────────────────
// Track what context each agent session has already received

export async function getSessionContext(
  sessionId: string
): Promise<string[]> {
  if (!isConnected()) return [];
  try {
    const key = `rt:sess:${sessionId}`;
    return await redis!.lrange(key, 0, -1);
  } catch {
    return [];
  }
}

export async function addToSession(
  sessionId: string,
  memoryIds: string[],
  ttlSeconds = 3600 // 1 hour session
): Promise<void> {
  if (!isConnected()) return;
  try {
    const key = `rt:sess:${sessionId}`;
    if (memoryIds.length > 0) {
      await redis!.rpush(key, ...memoryIds);
      await redis!.expire(key, ttlSeconds);
    }
  } catch {
    // Non-critical
  }
}
