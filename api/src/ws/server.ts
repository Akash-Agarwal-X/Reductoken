import { WebSocketServer, WebSocket } from "ws";
import { Server } from "http";

let wss: WebSocketServer | null = null;
const volumeSubs: Record<string, Set<WebSocket>> = {};

export const createWebSocketServer = (server: Server) => {
  wss = new WebSocketServer({ server, path: "/ws" });

  // Heartbeat
  const hb = setInterval(() => {
    wss?.clients.forEach((ws: any) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);
  wss.on("close", () => clearInterval(hb));

  wss.on("connection", (ws: any, req) => {
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });

    const url = new URL(req.url || "", "ws://placeholder");
    const volume = url.searchParams.get("volume") || "default";
    ws.volumeId = volume;

    if (!volumeSubs[volume]) volumeSubs[volume] = new Set();
    volumeSubs[volume].add(ws);

    console.log(`[WS] Client connected to volume: ${volume}`);

    ws.on("close", () => {
      if (volumeSubs[volume]) {
        volumeSubs[volume].delete(ws);
        if (volumeSubs[volume].size === 0) delete volumeSubs[volume];
      }
    });
  });

  console.log("[WS] WebSocket server running");
  return wss;
};

export const broadcast = (volumeId: string, payload: any) => {
  const subs = volumeSubs[volumeId];
  if (!subs?.size) return;
  const data = JSON.stringify(payload);
  subs.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  });
};

export const broadcastAll = (payload: any) => {
  if (!wss) return;
  const data = JSON.stringify(payload);
  wss.clients.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  });
};
