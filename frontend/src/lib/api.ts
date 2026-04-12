const API_URL = "http://localhost:3001";

export async function apiFetch(path: string, opts?: RequestInit) {
  const headers: Record<string, string> = {};
  if (opts?.body) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API_URL}${path}`, {
    headers,
    ...opts,
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

export function getWsUrl(volumeId: string) {
  return `ws://localhost:3001/ws?volume=${volumeId}`;
}
