import OpenAI from "openai";
import { CONFIG } from "../config/env";

export const llm = new OpenAI({
  apiKey: CONFIG.LLM_API_KEY,
  ...(CONFIG.LLM_BASE_URL ? { baseURL: CONFIG.LLM_BASE_URL } : {}),
});
