import { motion } from "framer-motion";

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

const agentConfig: Record<string, { icon: string; color: string; gradient: string }> = {
  "facts-agent": { icon: "📚", color: "var(--blue)", gradient: "from-blue-600 to-cyan-600" },
  "data-agent": { icon: "📊", color: "var(--green)", gradient: "from-green-600 to-emerald-600" },
  "graph-agent": { icon: "🔗", color: "var(--orange)", gradient: "from-orange-600 to-amber-600" },
  "synthesis-agent": { icon: "✍️", color: "var(--accent)", gradient: "from-indigo-600 to-purple-600" },
};

const statusConfig: Record<string, { label: string; class: string; dot: string }> = {
  pending: { label: "Waiting", class: "text-[var(--text-muted)]", dot: "bg-[var(--text-muted)]" },
  running: { label: "Working...", class: "text-[var(--yellow)]", dot: "bg-[var(--yellow)] animate-pulse" },
  done: { label: "Complete", class: "text-[var(--green)]", dot: "bg-[var(--green)]" },
  failed: { label: "Failed", class: "text-[var(--red)]", dot: "bg-[var(--red)]" },
};

export function AgentCard({ step, index }: { step: Step; index: number }) {
  const agent = agentConfig[step.agent] || agentConfig["facts-agent"];
  const status = statusConfig[step.status];

  return (
    <div
      className={`relative rounded-2xl border transition-all duration-300 overflow-hidden ${
        step.status === "running"
          ? "border-[var(--accent)] glow-pulse bg-[var(--bg-card)]"
          : step.status === "done"
          ? "border-[var(--green)]/30 bg-[var(--bg-card)]"
          : "border-[var(--border)] bg-[var(--bg-card)]"
      }`}
    >
      {/* Running indicator bar */}
      {step.status === "running" && (
        <motion.div
          className={`absolute top-0 left-0 h-0.5 bg-gradient-to-r ${agent.gradient}`}
          initial={{ width: "0%" }}
          animate={{ width: "100%" }}
          transition={{ duration: 3, repeat: Infinity }}
        />
      )}

      <div className="p-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <span className="text-lg">{agent.icon}</span>
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">{step.role}</p>
              <p className="text-[10px] text-[var(--text-muted)] font-mono">{step.agent}</p>
            </div>
          </div>
          <div className={`flex items-center gap-1.5 text-xs ${status.class}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />
            {status.label}
          </div>
        </div>

        {/* Instruction */}
        <p className="text-xs text-[var(--text-secondary)] mb-3 line-clamp-2">{step.instruction}</p>

        {/* Stats */}
        {step.status === "done" && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            className="flex items-center gap-3 text-[10px] border-t border-[var(--border)] pt-2 mt-1"
          >
            <span className={`px-1.5 py-0.5 rounded font-mono ${
              step.agent === "data-agent"
                ? "bg-[var(--green-soft)] text-[var(--green)]"
                : "bg-[var(--accent-soft)] text-[var(--accent)]"
            }`}>
              {step.agent === "data-agent" ? "0 tokens (AutoDB)" : `${step.tokensUsed || 0} tokens`}
            </span>
            {(step.memoriesRecalled || 0) > 0 && (
              <span className="text-[var(--text-muted)]">
                📥 {step.memoriesRecalled} recalled
              </span>
            )}
            {(step.memoriesWritten || 0) > 0 && (
              <span className="text-[var(--text-muted)]">
                📤 {step.memoriesWritten} written
              </span>
            )}
          </motion.div>
        )}

        {/* Result preview */}
        {step.result && step.status === "done" && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="mt-2 text-[10px] text-[var(--text-muted)] bg-[var(--bg-secondary)] rounded-lg p-2 max-h-20 overflow-y-auto font-mono"
          >
            {step.result.slice(0, 200)}{step.result.length > 200 ? "..." : ""}
          </motion.div>
        )}
      </div>
    </div>
  );
}
