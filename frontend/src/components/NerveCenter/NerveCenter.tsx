import { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useWebSocket } from "../../hooks/useWebSocket";
import type { WsMessage } from "../../hooks/useWebSocket";
import { apiFetch } from "../../lib/api";
import { AgentCard } from "./AgentCard";
import { TokenMeter } from "./TokenMeter";
import { MemoryStream } from "./MemoryStream";

interface Step {
  stepId: string;
  agent: string;
  role: string;
  instruction: string;
  status: "pending" | "running" | "done" | "failed";
  result?: string;
  tokensUsed?: number;
  memoriesRecalled?: number;
  memoriesWritten?: number;
}

export function NerveCenter() {
  const [volumeId] = useState("hackathon-demo");
  const [prompt, setPrompt] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [totalTokens, setTotalTokens] = useState(0);
  const [baselineTokens, setBaselineTokens] = useState(0);
  const [finalReport, setFinalReport] = useState("");
  const [memoryEvents, setMemoryEvents] = useState<WsMessage[]>([]);
  const [seeding, setSeeding] = useState(false);
  const [seeded, setSeeded] = useState(false);
  const [taskStatus, setTaskStatus] = useState<string>("");
  const [autodbStatus, setAutodbStatus] = useState<{ configured: boolean; connectionId: string | null } | null>(null);
  const [memoryInput, setMemoryInput] = useState("");
  const [memoryAgent, setMemoryAgent] = useState("user");
  const [writingMemory, setWritingMemory] = useState(false);
  const [showMemoryForm, setShowMemoryForm] = useState(false);

  const { messages, connected } = useWebSocket(volumeId);

  // Check AutoDB status on mount
  useEffect(() => {
    apiFetch("/autodb/status").then(setAutodbStatus).catch(() => {});
  }, []);

  // Write memory manually
  async function handleWriteMemory() {
    if (!memoryInput.trim()) return;
    setWritingMemory(true);
    try {
      await apiFetch("/memory/write", {
        method: "POST",
        body: JSON.stringify({ content: memoryInput, volume_id: volumeId, agent: memoryAgent }),
      });
      setMemoryInput("");
    } catch (err: any) {
      console.error("Write failed:", err);
    }
    setWritingMemory(false);
  }

  // Process WebSocket messages
  useEffect(() => {
    if (messages.length === 0) return;
    const latest = messages[messages.length - 1];

    switch (latest.type) {
      case "task_planning":
        setTaskStatus("Planning — decomposing task into sub-agents...");
        break;

      case "task_planned":
        setSteps(latest.steps.map((s: any) => ({ ...s, status: "pending" })));
        setTaskStatus("Plan ready — executing agents...");
        break;

      case "step_started":
        setSteps(prev => prev.map(s =>
          s.stepId === latest.stepId ? { ...s, status: "running" } : s
        ));
        setTaskStatus(`Running: ${latest.role}...`);
        break;

      case "step_completed":
        setSteps(prev => prev.map(s =>
          s.stepId === latest.stepId ? {
            ...s,
            status: "done",
            result: latest.result,
            tokensUsed: latest.tokensUsed,
            memoriesRecalled: latest.memoriesRecalled,
            memoriesWritten: latest.memoriesWritten,
          } : s
        ));
        setTotalTokens(prev => prev + (latest.tokensUsed || 0));
        break;

      case "step_failed":
        setSteps(prev => prev.map(s =>
          s.stepId === latest.stepId ? { ...s, status: "failed", result: latest.error } : s
        ));
        break;

      case "task_completed":
        setBaselineTokens(latest.baselineTokens || 0);
        setTotalTokens(latest.totalTokens || 0);
        setFinalReport(latest.report || "");
        setIsRunning(false);
        setTaskStatus(`Done — ${latest.savedPercent?.toFixed?.(1) || latest.savedPercent}% tokens saved`);
        break;

      case "task_failed":
        setIsRunning(false);
        setTaskStatus(`Failed: ${latest.error}`);
        break;

      case "memory_added":
      case "memory_rejected":
        setMemoryEvents(prev => [...prev.slice(-50), latest]);
        break;
    }
  }, [messages]);

  // Seed demo data
  async function handleSeed() {
    setSeeding(true);
    try {
      await apiFetch("/task/seed", { method: "POST", body: JSON.stringify({ volume_id: volumeId }) });
      setSeeded(true);
    } catch (err) {
      console.error("Seed failed:", err);
    }
    setSeeding(false);
  }

  // Execute task
  async function handleExecute() {
    if (!prompt.trim()) return;
    setIsRunning(true);
    setSteps([]);
    setTotalTokens(0);
    setBaselineTokens(0);
    setFinalReport("");
    setMemoryEvents([]);
    setTaskStatus("Starting task...");

    try {
      const result = await apiFetch("/task/execute", {
        method: "POST",
        body: JSON.stringify({ prompt, volume_id: volumeId }),
      });
      // Final result comes via HTTP (WebSocket updates are live during execution)
      if (result.finalReport) {
        setFinalReport(result.finalReport);
        setTotalTokens(result.totalTokens);
        setBaselineTokens(result.baselineTokens);
      }
    } catch (err: any) {
      setTaskStatus(`Error: ${err.message}`);
    }
    setIsRunning(false);
  }

  const savedPercent = baselineTokens > 0
    ? (1 - totalTokens / baselineTokens) * 100
    : 0;

  const completedSteps = steps.filter(s => s.status === "done").length;
  const progress = steps.length > 0 ? (completedSteps / steps.length) * 100 : 0;

  return (
    <div>
      {/* Sub-header with status */}
      <div className="border-b border-[var(--border)] px-6 py-2">
        <div className="max-w-7xl mx-auto flex items-center justify-end gap-4">
          <div className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[10px] font-mono ${
            autodbStatus?.configured
              ? "bg-[var(--green-soft)] text-[var(--green)]"
              : "bg-[var(--yellow-soft)] text-[var(--yellow)]"
          }`}>
            <span className="text-xs">📊</span>
            AutoDB {autodbStatus?.configured ? "Connected" : "Fallback"}
          </div>
          <div className={`flex items-center gap-2 text-xs ${connected ? "text-[var(--green)]" : "text-[var(--red)]"}`}>
            <span className={`w-2 h-2 rounded-full ${connected ? "bg-[var(--green)]" : "bg-[var(--red)]"}`} />
            {connected ? "Live" : "Disconnected"}
          </div>
          {!seeded && (
            <button
              onClick={handleSeed}
              disabled={seeding}
              className="px-3 py-1.5 text-xs rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] transition-all"
            >
              {seeding ? "Seeding..." : "Seed Demo Data"}
            </button>
          )}
        </div>
      </div>

      <div className="max-w-7xl mx-auto p-6">
        {/* Task Input */}
        <div className="mb-8">
          <div className="relative">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !isRunning && handleExecute()}
              placeholder="Enter a task for the multi-agent team... (e.g., 'Analyze our project architecture and generate a status report')"
              className="w-full px-5 py-4 bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl text-[var(--text-primary)] text-sm placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] focus:ring-1 focus:ring-[var(--accent)] transition-all"
              disabled={isRunning}
            />
            <button
              onClick={handleExecute}
              disabled={isRunning || !prompt.trim()}
              className="absolute right-2 top-1/2 -translate-y-1/2 px-5 py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-sm font-medium rounded-xl disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              {isRunning ? "Running..." : "Execute"}
            </button>
          </div>
          {taskStatus && (
            <motion.p
              initial={{ opacity: 0, y: -5 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-2 text-xs text-[var(--text-muted)] pl-2"
            >
              {taskStatus}
            </motion.p>
          )}
        </div>

        {/* Progress Bar */}
        {steps.length > 0 && (
          <motion.div
            initial={{ opacity: 0, scaleX: 0 }}
            animate={{ opacity: 1, scaleX: 1 }}
            className="mb-6 h-1 bg-[var(--bg-card)] rounded-full overflow-hidden"
          >
            <motion.div
              className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 rounded-full"
              initial={{ width: 0 }}
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.5, ease: "easeOut" }}
            />
          </motion.div>
        )}

        {/* Main Grid */}
        <div className="grid grid-cols-12 gap-6">
          {/* Left: Agent Pipeline */}
          <div className="col-span-4 space-y-4">
            <h2 className="text-sm font-medium text-[var(--text-secondary)] uppercase tracking-wider">
              Agent Pipeline
            </h2>
            <AnimatePresence>
              {steps.map((step, i) => (
                <motion.div
                  key={step.stepId}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.1 }}
                >
                  <AgentCard step={step} index={i} />
                </motion.div>
              ))}
            </AnimatePresence>
            {steps.length === 0 && !isRunning && (
              <div className="text-center py-16 text-[var(--text-muted)] text-sm">
                Enter a task above to see agents collaborate
              </div>
            )}
          </div>

          {/* Center: Token Meter + Report */}
          <div className="col-span-5 space-y-4">
            <h2 className="text-sm font-medium text-[var(--text-secondary)] uppercase tracking-wider">
              Token Economy
            </h2>
            <TokenMeter
              totalTokens={totalTokens}
              baselineTokens={baselineTokens}
              steps={steps}
              savedPercent={savedPercent}
            />

            {/* Final Report */}
            {finalReport && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5"
              >
                <h3 className="text-sm font-medium text-[var(--accent)] mb-3">Final Report</h3>
                <div className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed max-h-80 overflow-y-auto">
                  {finalReport}
                </div>
              </motion.div>
            )}
          </div>

          {/* Right: Memory Stream + Write */}
          <div className="col-span-3 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-[var(--text-secondary)] uppercase tracking-wider">
                Memory
              </h2>
              <button
                onClick={() => setShowMemoryForm(!showMemoryForm)}
                className="text-[10px] px-2 py-1 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)]/20 transition-all"
              >
                {showMemoryForm ? "Cancel" : "+ Write"}
              </button>
            </div>

            {/* Manual Memory Write Form */}
            {showMemoryForm && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-3 space-y-2"
              >
                <textarea
                  value={memoryInput}
                  onChange={(e) => setMemoryInput(e.target.value)}
                  placeholder="Write a fact, finding, or decision..."
                  className="w-full px-3 py-2 bg-[var(--bg-secondary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] resize-none h-16"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={memoryAgent}
                    onChange={(e) => setMemoryAgent(e.target.value)}
                    className="flex-1 px-2 py-1.5 bg-[var(--bg-secondary)] border border-[var(--border)] rounded-lg text-[10px] text-[var(--text-secondary)] focus:outline-none"
                  >
                    <option value="user">user</option>
                    <option value="mcp-agent">mcp-agent</option>
                    <option value="external-agent">external-agent</option>
                    <option value="researcher">researcher</option>
                  </select>
                  <button
                    onClick={handleWriteMemory}
                    disabled={writingMemory || !memoryInput.trim()}
                    className="px-3 py-1.5 text-[10px] font-medium rounded-lg bg-[var(--accent)] text-white disabled:opacity-50 transition-all"
                  >
                    {writingMemory ? "Writing..." : "Save"}
                  </button>
                </div>
              </motion.div>
            )}

            <MemoryStream events={memoryEvents} />
          </div>
        </div>
      </div>
    </div>
  );
}
