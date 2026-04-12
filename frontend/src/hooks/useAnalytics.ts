import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../lib/api";

export interface Analytics {
  overview: {
    total_memories: number;
    unique_agents: number;
    avg_confidence: number;
    approved: number;
    rejected: number;
    merged: number;
    first_memory: string;
    last_memory: string;
    total_tasks: number;
    total_tokens_used: number;
    total_baseline_tokens: number;
    avg_tokens_per_task: number;
    completed_tasks: number;
    failed_tasks: number;
  };
  byAgent: Array<{ agent: string; count: number }>;
  byStatus: Array<{ status: string; count: number }>;
  timeline: Array<{ hour: string; count: number }>;
  tokensByTask: Array<{
    task_id: string;
    prompt: string;
    total_tokens: number;
    baseline_tokens: number;
    status: string;
    saved_percent: number;
  }>;
  tokensByAgent: Array<{ agent: string; total_tokens: number; step_count: number }>;
  topEntities: Array<{ name: string; type: string; mentions: number }>;
}

export function useAnalytics(volumeId: string) {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!volumeId) return;
    setLoading(true);
    try {
      const result = await apiFetch(`/memory/analytics/${volumeId}`);
      setData(result);
    } catch (err) {
      console.error("Analytics fetch failed:", err);
    }
    setLoading(false);
  }, [volumeId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { data, loading, refresh };
}
