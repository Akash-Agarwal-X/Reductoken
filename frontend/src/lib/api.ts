const API_URL = "http://localhost:3001";

export async function apiFetch(path: string, opts?: RequestInit) {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  return res.json();
}

export function getWsUrl(volumeId: string) {
  return `ws://localhost:3001/ws?volume=${volumeId}`;
}
