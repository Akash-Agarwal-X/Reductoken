import { Request, Response, NextFunction } from "express";
import { validateApiKey } from "../services/spaces";

export interface ApiMember {
  member_id: number;
  name: string;
  role: "admin" | "member" | "viewer";
  space_id: string;
  space_name: string;
}

// Extend Express Request
declare global {
  namespace Express {
    interface Request {
      apiMember?: ApiMember;
    }
  }
}

// Cache validated keys for 60 s to avoid hitting DB on every request
const keyCache = new Map<string, { member: ApiMember; expiresAt: number }>();
const CACHE_TTL = 60_000;

function extractKey(req: Request): string | undefined {
  const hdr = req.headers["x-api-key"];
  if (typeof hdr === "string" && hdr.startsWith("rtk_")) return hdr;

  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer rtk_")) return auth.slice(7);

  return undefined;
}

async function handleAuth(roles: string[], req: Request, res: Response, next: NextFunction) {
  const key = extractKey(req);
  if (!key) {
    res.status(401).json({ error: "Missing API key. Pass x-api-key header or Authorization: Bearer <key>." });
    return;
  }

  const cached = keyCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    req.apiMember = cached.member;
  } else {
    const member = await validateApiKey(key);
    if (!member) {
      res.status(401).json({ error: "Invalid API key." });
      return;
    }
    req.apiMember = member as ApiMember;
    keyCache.set(key, { member: req.apiMember, expiresAt: Date.now() + CACHE_TTL });
  }

  if (roles.length > 0 && !roles.includes(req.apiMember!.role)) {
    res.status(403).json({ error: `Requires role: ${roles.join(" or ")}. You have: ${req.apiMember!.role}` });
    return;
  }

  next();
}

/** Plain middleware — any valid API key */
export function requireKey(req: Request, res: Response, next: NextFunction) {
  handleAuth([], req, res, next);
}

/** Factory — restrict to specific roles: requireRole("admin") */
export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => handleAuth(roles, req, res, next);
}

/** Clear cache entry (e.g. after member removal) */
export function invalidateKeyCache(apiKey?: string) {
  if (apiKey) keyCache.delete(apiKey);
  else keyCache.clear();
}
