import { useEffect, useRef, useState, useCallback } from "react";
import { getWsUrl } from "../lib/api";

export interface WsMessage {
  type: string;
  [key: string]: any;
}

export function useWebSocket(volumeId: string | null) {
  const wsRef = useRef<WebSocket | null>(null);
  const [messages, setMessages] = useState<WsMessage[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!volumeId) return;

    const ws = new WebSocket(getWsUrl(volumeId));
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onerror = () => setConnected(false);
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        setMessages((prev) => [...prev, msg]);
      } catch {}
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [volumeId]);

  const clearMessages = useCallback(() => setMessages([]), []);

  return { messages, connected, clearMessages };
}
