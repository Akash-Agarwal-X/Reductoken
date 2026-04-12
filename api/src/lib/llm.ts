import OpenAI from "openai";
import { CONFIG } from "../config/env";

const client = new OpenAI({
  apiKey: CONFIG.LLM_API_KEY,
  ...(CONFIG.LLM_BASE_URL ? { baseURL: CONFIG.LLM_BASE_URL } : {}),
});

// Retry wrapper that handles Groq 429 rate limits with exponential backoff
function withRetry<T extends (...args: any[]) => Promise<any>>(fn: T, maxRetries = 3): T {
  return (async (...args: any[]) => {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn(...args);
      } catch (err: any) {
        const status = err?.status || err?.response?.status;
        if (status === 429 && attempt < maxRetries) {
          const retryAfter = Number(err?.headers?.["retry-after"]) || 0;
          const waitMs = retryAfter > 0 ? retryAfter * 1000 : Math.min(2000 * 2 ** attempt, 60000);
          console.log(`[LLM] Rate limited, retrying in ${(waitMs / 1000).toFixed(1)}s (attempt ${attempt + 1}/${maxRetries})`);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        throw err;
      }
    }
  }) as any;
}

// Proxy that wraps chat.completions.create with retry logic
export const llm = new Proxy(client, {
  get(target, prop) {
    if (prop === "chat") {
      return new Proxy(target.chat, {
        get(chatTarget, chatProp) {
          if (chatProp === "completions") {
            return new Proxy(chatTarget.completions, {
              get(compTarget, compProp) {
                if (compProp === "create") {
                  return withRetry(compTarget.create.bind(compTarget));
                }
                return (compTarget as any)[compProp];
              },
            });
          }
          return (chatTarget as any)[chatProp];
        },
      });
    }
    return (target as any)[prop];
  },
});
