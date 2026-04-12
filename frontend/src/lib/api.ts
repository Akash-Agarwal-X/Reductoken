// In production, nginx proxies /api → backend. In dev, use localhost:3001 directly.
const isDev = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
const API_URL = isDev ? "http://localhost:3001" : `${window.location.origin}/api`;

// Store active API key — set from the UI, persisted in localStorage
const STORAGE_KEY = "rt_api_key";

export function getApiKey(): string | null {
  return localStorage.getItem(STORAGE_KEY);
}

export function setApiKey(key: string | null) {
  if (key) localStorage.setItem(STORAGE_KEY, key);
  else localStorage.removeItem(STORAGE_KEY);
}

export async function apiFetch(path: string, opts?: RequestInit) {
  const headers: Record<string, string> = {};
  if (opts?.body) headers["Content-Type"] = "application/json";
  const apiKey = getApiKey();
  if (apiKey) headers["x-api-key"] = apiKey;
  const res = await fetch(`${API_URL}${path}`, {
    headers,
    ...opts,
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

export function getWsUrl(volumeId: string) {
  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  if (isDev) return `ws://localhost:3001/ws?volume=${volumeId}`;
  return `${wsProto}//${window.location.host}/ws?volume=${volumeId}`;
}
