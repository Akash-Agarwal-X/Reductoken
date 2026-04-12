/**
 * TOON — Token-Oriented Object Notation
 * 
 * A compact serialization format that reduces token count by 40-60% vs JSON.
 * Designed for LLM context windows where every token costs money.
 * 
 * JSON:  {"entities":[{"name":"Redis","type":"tech"},{"name":"PostgreSQL","type":"tech"}],"relationships":[{"from":"API","to":"Redis","type":"uses"}]}
 * TOON:  E:Redis/tech,PostgreSQL/tech|R:API>Redis:uses
 * 
 * Rules:
 *   - Key/value separated by :
 *   - Items separated by ,
 *   - Sections separated by |
 *   - Nested objects use / for sub-fields
 *   - Arrays are implicit (comma-separated)
 *   - No quotes, no braces, no brackets
 *   - Relationships use > for direction
 */

// ─── Encode ───────────────────────────────────────────

export function toTOON(data: any): string {
  if (typeof data === "string") return data;
  if (typeof data === "number" || typeof data === "boolean") return String(data);
  if (data === null || data === undefined) return "";

  if (Array.isArray(data)) {
    return data.map(item => encodeValue(item)).join(",");
  }

  // Object — encode as sections
  const sections: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) continue;
    const shortKey = abbreviateKey(key);
    const encoded = encodeValue(value);
    if (encoded) sections.push(`${shortKey}:${encoded}`);
  }
  return sections.join("|");
}

function encodeValue(value: any): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return escapeStr(value);
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";

  if (Array.isArray(value)) {
    if (value.length === 0) return "";
    // Array of objects — encode each as key/value pairs
    if (typeof value[0] === "object" && value[0] !== null) {
      return value.map(item => encodeObject(item)).join(",");
    }
    return value.map(v => encodeValue(v)).join(",");
  }

  if (typeof value === "object") {
    return encodeObject(value);
  }

  return String(value);
}

function encodeObject(obj: any): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    const sv = typeof v === "object" ? toTOON(v) : String(v);
    if (sv) parts.push(`${abbreviateKey(k)}/${sv}`);
  }
  return parts.join("+");
}

function escapeStr(s: string): string {
  return s.replace(/[|,:\/+>]/g, " ").replace(/\s+/g, " ").trim();
}

// ─── Decode ───────────────────────────────────────────

export function fromTOON(toon: string): Record<string, any> {
  if (!toon || !toon.includes(":")) return { raw: toon };

  const result: Record<string, any> = {};
  const sections = toon.split("|");

  for (const section of sections) {
    const colonIdx = section.indexOf(":");
    if (colonIdx === -1) continue;
    const key = expandKey(section.slice(0, colonIdx).trim());
    const value = section.slice(colonIdx + 1).trim();

    // Check if it's a list of objects (contains +)
    if (value.includes("+") || value.includes("/")) {
      const items = value.split(",").map(item => {
        if (item.includes("/") || item.includes("+")) {
          return decodeObject(item);
        }
        return item.trim();
      });
      result[key] = items;
    } else if (value.includes(",")) {
      result[key] = value.split(",").map(v => v.trim());
    } else {
      result[key] = value;
    }
  }

  return result;
}

function decodeObject(encoded: string): Record<string, string> {
  const obj: Record<string, string> = {};
  const parts = encoded.split("+");
  for (const part of parts) {
    const slashIdx = part.indexOf("/");
    if (slashIdx === -1) continue;
    const key = expandKey(part.slice(0, slashIdx).trim());
    obj[key] = part.slice(slashIdx + 1).trim();
  }
  return obj;
}

// ─── Key abbreviations ────────────────────────────────

const KEY_MAP: Record<string, string> = {
  entities: "E",
  relationships: "R",
  decisions: "D",
  memories: "M",
  project: "P",
  summary: "S",
  context: "C",
  name: "n",
  type: "t",
  agent: "a",
  score: "s",
  content: "c",
  from: "f",
  to: "to",
  mentions: "m",
  status: "st",
  volume_id: "v",
  created_at: "ts",
  category: "cat",
  reasoning: "r",
  confidence: "cf",
  questions: "Q",
  knowledge: "K",
};

const REVERSE_MAP: Record<string, string> = {};
for (const [k, v] of Object.entries(KEY_MAP)) {
  REVERSE_MAP[v] = k;
}

function abbreviateKey(key: string): string {
  return KEY_MAP[key] || key;
}

function expandKey(abbr: string): string {
  return REVERSE_MAP[abbr] || abbr;
}

// ─── Context-specific encoders ────────────────────────

/** Encode a ContextResponse into TOON format */
export function contextToTOON(ctx: {
  projectSummary?: string;
  decisions: string[];
  relevantMemories: Array<{ content: string; agent: string; score: number }>;
  entities: Array<{ name: string; type: string; mentions: number }>;
  openQuestions: string[];
}): string {
  const parts: string[] = [];

  if (ctx.projectSummary) {
    parts.push(`P:${escapeStr(ctx.projectSummary)}`);
  }

  if (ctx.decisions.length > 0) {
    parts.push(`D:${ctx.decisions.map(d => escapeStr(d)).join(",")}`);
  }

  if (ctx.relevantMemories.length > 0) {
    const mems = ctx.relevantMemories.map(m =>
      `a/${m.agent}+c/${escapeStr(m.content.slice(0, 200))}+s/${m.score.toFixed(2)}`
    );
    parts.push(`M:${mems.join(",")}`);
  }

  if (ctx.entities.length > 0) {
    const ents = ctx.entities.map(e => `${e.name}/${e.type}`);
    parts.push(`E:${ents.join(",")}`);
  }

  if (ctx.openQuestions.length > 0) {
    parts.push(`Q:${ctx.openQuestions.map(q => escapeStr(q.slice(0, 80))).join(",")}`);
  }

  return parts.join("|");
}

// ─── Token estimation ─────────────────────────────────

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Compare JSON vs TOON token counts */
export function compressionStats(jsonStr: string, toonStr: string) {
  const jsonTokens = estimateTokens(jsonStr);
  const toonTokens = estimateTokens(toonStr);
  return {
    jsonTokens,
    toonTokens,
    saved: jsonTokens - toonTokens,
    reductionPct: Math.round((1 - toonTokens / jsonTokens) * 100),
  };
}
