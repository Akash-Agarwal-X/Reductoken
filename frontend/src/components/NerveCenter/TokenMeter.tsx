import { motion } from "framer-motion";

interface Step {
  stepId: string;
  agent: string;
  role: string;
  instruction: string;
  status: "pending" | "running" | "done" | "failed";
  tokensUsed?: number;
}

export function TokenMeter({
  totalTokens,
  baselineTokens,
  steps,
  savedPercent,
}: {
  totalTokens: number;
  baselineTokens: number;
  steps: Step[];
  savedPercent: number;
}) {
  const maxBar = Math.max(baselineTokens, totalTokens, 1);

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5">
      <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-4 flex items-center gap-2">
        <span>⚡</span> Token Economy
      </h3>

      {/* Main comparison */}
      <div className="space-y-3 mb-5">
        {/* Baseline bar */}
        <div>
          <div className="flex justify-between text-[10px] text-[var(--text-muted)] mb-1">
            <span>Without Shared Memory</span>
            <span className="font-mono">{baselineTokens.toLocaleString()} tokens</span>
          </div>
          <div className="h-6 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-red-600/80 to-red-400/80"
              initial={{ width: 0 }}
              animate={{ width: `${(baselineTokens / maxBar) * 100}%` }}
              transition={{ duration: 0.8 }}
            />
          </div>
        </div>

        {/* Actual bar */}
        <div>
          <div className="flex justify-between text-[10px] text-[var(--text-muted)] mb-1">
            <span>With Reductoken</span>
            <span className="font-mono">{totalTokens.toLocaleString()} tokens</span>
          </div>
          <div className="h-6 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[var(--accent)] to-[var(--green)]"
              initial={{ width: 0 }}
              animate={{ width: `${(totalTokens / maxBar) * 100}%` }}
              transition={{ duration: 0.8, delay: 0.3 }}
            />
          </div>
        </div>
      </div>

      {/* Savings badge */}
      {savedPercent > 0 && (
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="flex items-center justify-center mb-5"
        >
          <div className="px-4 py-2 rounded-full bg-[var(--green-soft)] border border-[var(--green)]/20">
            <span className="text-2xl font-bold text-[var(--green)]">{savedPercent.toFixed(1)}%</span>
            <span className="text-xs text-[var(--green)]/80 ml-2">tokens saved</span>
          </div>
        </motion.div>
      )}

      {/* Per-agent breakdown */}
      {steps.filter(s => s.status === "done").length > 0 && (
        <div>
          <p className="text-[10px] text-[var(--text-muted)] mb-2 uppercase tracking-wider">Per-Agent Breakdown</p>
          <div className="space-y-1.5">
            {steps
              .filter(s => s.status === "done")
              .map(s => {
                const isAutoDb = s.agent === "data-agent";
                return (
                  <div key={s.stepId} className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-secondary)]">{s.role}</span>
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                        isAutoDb
                          ? "bg-[var(--green-soft)] text-[var(--green)]"
                          : "bg-[var(--bg-secondary)] text-[var(--text-muted)]"
                      }`}
                    >
                      {isAutoDb ? "0 (AutoDB)" : `${(s.tokensUsed || 0).toLocaleString()}`}
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Idle state */}
      {totalTokens === 0 && baselineTokens === 0 && (
        <div className="text-center py-4 text-xs text-[var(--text-muted)]">
          Execute a task to see token savings
        </div>
      )}
    </div>
  );
}
