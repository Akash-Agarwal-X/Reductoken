import { motion } from "framer-motion";
import {
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  AreaChart, Area,
} from "recharts";
import type { Analytics } from "../../hooks/useAnalytics";

const AGENT_COLORS: Record<string, string> = {
  "seed-agent": "#6366f1",
  "facts-agent": "#3b82f6",
  "data-agent": "#22c55e",
  "graph-agent": "#f97316",
  "synthesis-agent": "#a855f7",
  "user": "#eab308",
};
const STATUS_COLORS: Record<string, string> = {
  approved: "#22c55e",
  rejected: "#ef4444",
  merged: "#6366f1",
};
const ENTITY_COLORS: Record<string, string> = {
  person: "#3b82f6",
  tech: "#22c55e",
  project: "#f97316",
  org: "#a855f7",
  concept: "#eab308",
  place: "#ef4444",
};
const FALLBACK_COLORS = ["#6366f1", "#3b82f6", "#22c55e", "#f97316", "#a855f7", "#eab308", "#ef4444", "#14b8a6"];

function getColor(map: Record<string, string>, key: string, index: number) {
  return map[key] || FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}

function StatCard({ label, value, sub, color }: { label: string; value: string | number; sub?: string; color?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4"
    >
      <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">{label}</p>
      <p className="text-2xl font-bold" style={{ color: color || "var(--text-primary)" }}>
        {typeof value === "number" ? value.toLocaleString() : value}
      </p>
      {sub && <p className="text-[10px] text-[var(--text-muted)] mt-0.5">{sub}</p>}
    </motion.div>
  );
}

const CustomTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg px-3 py-2 text-xs shadow-lg">
      {label && <p className="text-[var(--text-muted)] mb-1">{label}</p>}
      {payload.map((p: any, i: number) => (
        <p key={i} style={{ color: p.color || p.fill }}>
          {p.name}: <span className="font-mono font-bold">{p.value?.toLocaleString()}</span>
        </p>
      ))}
    </div>
  );
};

export function AnalyticsDashboard({ data, onRefresh }: { data: Analytics; onRefresh: () => void }) {
  const ov = data.overview;
  const totalTokensSaved = Math.max(0, (Number(ov.total_baseline_tokens) || 0) - (Number(ov.total_tokens_used) || 0));
  const savedPercent = (Number(ov.total_baseline_tokens) || 0) > 0
    ? ((totalTokensSaved / Number(ov.total_baseline_tokens)) * 100).toFixed(1)
    : "0";

  const agentPieData = data.byAgent.map(a => ({ name: a.agent, value: Number(a.count) }));
  const statusPieData = data.byStatus.map(s => ({ name: s.status, value: Number(s.count) }));
  const timelineData = data.timeline.map(t => ({
    time: new Date(t.hour).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    memories: Number(t.count),
  }));
  const tokenBarData = data.tokensByAgent.map(a => ({
    agent: a.agent.replace("-agent", ""),
    tokens: Number(a.total_tokens),
    steps: Number(a.step_count),
  }));
  const taskBarData = data.tokensByTask.slice(0, 10).map(t => ({
    prompt: t.prompt.length > 25 ? t.prompt.slice(0, 25) + "…" : t.prompt,
    actual: Number(t.total_tokens),
    baseline: Number(t.baseline_tokens),
    saved: Number(t.saved_percent),
  }));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">Analytics</h2>
        <button onClick={onRefresh} className="px-3 py-1.5 text-xs rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] transition-all">
          Refresh
        </button>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
        <StatCard label="Total Memories" value={Number(ov.total_memories) || 0} color="var(--accent)" />
        <StatCard label="Unique Agents" value={Number(ov.unique_agents) || 0} color="var(--blue)" />
        <StatCard label="Tasks Completed" value={Number(ov.completed_tasks) || 0} color="var(--green)" />
        <StatCard label="Tokens Used" value={Number(ov.total_tokens_used) || 0} sub={`baseline: ${(Number(ov.total_baseline_tokens) || 0).toLocaleString()}`} />
        <StatCard label="Tokens Saved" value={totalTokensSaved} color="var(--green)" sub={`${savedPercent}% reduction`} />
        <StatCard label="Avg Confidence" value={((Number(ov.avg_confidence) || 0) * 100).toFixed(0) + "%"} color="var(--yellow)" />
      </div>

      {/* Charts Row 1: Pie Charts + Timeline */}
      <div className="grid grid-cols-12 gap-4">
        {/* Memories by Agent */}
        <div className="col-span-3 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4">
          <p className="text-xs font-medium text-[var(--text-secondary)] mb-3">Memories by Agent</p>
          {agentPieData.length > 0 ? (
            <ResponsiveContainer width="100%" height={180}>
              <PieChart>
                <Pie data={agentPieData} cx="50%" cy="50%" innerRadius={40} outerRadius={70} paddingAngle={2} dataKey="value">
                  {agentPieData.map((d, i) => (
                    <Cell key={d.name} fill={getColor(AGENT_COLORS, d.name, i)} />
                  ))}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
              </PieChart>
            </ResponsiveContainer>
          ) : <p className="text-xs text-[var(--text-muted)] py-8 text-center">No data</p>}
          <div className="flex flex-wrap gap-2 mt-2">
            {agentPieData.map((d, i) => (
              <span key={d.name} className="flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                <span className="w-2 h-2 rounded-full" style={{ background: getColor(AGENT_COLORS, d.name, i) }} />
                {d.name}
              </span>
            ))}
          </div>
        </div>

        {/* Memories by Status */}
        <div className="col-span-3 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4">
          <p className="text-xs font-medium text-[var(--text-secondary)] mb-3">Memory Status</p>
          {statusPieData.length > 0 ? (
            <ResponsiveContainer width="100%" height={180}>
              <PieChart>
                <Pie data={statusPieData} cx="50%" cy="50%" innerRadius={40} outerRadius={70} paddingAngle={2} dataKey="value">
                  {statusPieData.map((d, i) => (
                    <Cell key={d.name} fill={getColor(STATUS_COLORS, d.name, i)} />
                  ))}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
              </PieChart>
            </ResponsiveContainer>
          ) : <p className="text-xs text-[var(--text-muted)] py-8 text-center">No data</p>}
          <div className="flex flex-wrap gap-2 mt-2">
            {statusPieData.map((d, i) => (
              <span key={d.name} className="flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                <span className="w-2 h-2 rounded-full" style={{ background: getColor(STATUS_COLORS, d.name, i) }} />
                {d.name}: {d.value}
              </span>
            ))}
          </div>
        </div>

        {/* Memory Timeline */}
        <div className="col-span-6 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4">
          <p className="text-xs font-medium text-[var(--text-secondary)] mb-3">Memory Timeline</p>
          {timelineData.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={timelineData}>
                <defs>
                  <linearGradient id="memGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="time" tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} allowDecimals={false} />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="memories" stroke="#6366f1" fill="url(#memGrad)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          ) : <p className="text-xs text-[var(--text-muted)] py-8 text-center">No timeline data yet</p>}
        </div>
      </div>

      {/* Charts Row 2: Token Usage */}
      <div className="grid grid-cols-12 gap-4">
        {/* Tokens by Agent Type */}
        <div className="col-span-5 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4">
          <p className="text-xs font-medium text-[var(--text-secondary)] mb-3">Tokens by Agent Type</p>
          {tokenBarData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={tokenBarData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis type="number" tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                <YAxis dataKey="agent" type="category" tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={70} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="tokens" radius={[0, 4, 4, 0]}>
                  {tokenBarData.map((d, i) => (
                    <Cell key={d.agent} fill={getColor(AGENT_COLORS, d.agent + "-agent", i)} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : <p className="text-xs text-[var(--text-muted)] py-8 text-center">Run tasks to see token usage</p>}
        </div>

        {/* Token Savings per Task */}
        <div className="col-span-7 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4">
          <p className="text-xs font-medium text-[var(--text-secondary)] mb-3">Token Savings per Task</p>
          {taskBarData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={taskBarData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="prompt" tick={{ fill: "var(--text-muted)", fontSize: 9 }} interval={0} angle={-20} textAnchor="end" height={50} />
                <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="baseline" name="Baseline" fill="#ef4444" opacity={0.4} radius={[4, 4, 0, 0]} />
                <Bar dataKey="actual" name="Actual" fill="#22c55e" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : <p className="text-xs text-[var(--text-muted)] py-8 text-center">Complete tasks to see savings</p>}
        </div>
      </div>

      {/* Row 3: Top Entities + DB Architecture */}
      <div className="grid grid-cols-12 gap-4">
        {/* Top Entities */}
        <div className="col-span-5 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4">
          <p className="text-xs font-medium text-[var(--text-secondary)] mb-3">Top Knowledge Entities</p>
          {data.topEntities.length > 0 ? (
            <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
              {data.topEntities.map((e, i) => (
                <div key={i} className="flex items-center gap-2 text-xs">
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: getColor(ENTITY_COLORS, e.type, i) }} />
                  <span className="text-[var(--text-primary)] flex-1 truncate">{e.name}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] text-[var(--text-muted)]">{e.type}</span>
                  <span className="text-[10px] text-[var(--text-muted)] font-mono w-6 text-right">{e.mentions}</span>
                </div>
              ))}
            </div>
          ) : <p className="text-xs text-[var(--text-muted)] py-8 text-center">Entities appear after memory writes</p>}
        </div>

        {/* Database Architecture */}
        <div className="col-span-7 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4">
          <p className="text-xs font-medium text-[var(--text-secondary)] mb-3">Database Architecture</p>
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-[var(--bg-secondary)] rounded-lg p-3 border border-[var(--accent)]/20">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-sm">🐘</span>
                <span className="text-xs font-medium text-[var(--accent)]">PostgreSQL + pgvector</span>
              </div>
              <p className="text-[10px] text-[var(--text-muted)]">Memories, tasks, embeddings — single source of truth with vector similarity search</p>
            </div>
            <div className="bg-[var(--bg-secondary)] rounded-lg p-3 border border-[var(--green)]/20">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-sm">⚡</span>
                <span className="text-xs font-medium text-[var(--green)]">AutoDB</span>
              </div>
              <p className="text-[10px] text-[var(--text-muted)]">Cloud PostgreSQL — NL→SQL queries at zero local LLM tokens for the data-agent</p>
            </div>
            <div className="bg-[var(--bg-secondary)] rounded-lg p-3 border border-[var(--blue)]/20">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-sm">🧬</span>
                <span className="text-xs font-medium text-[var(--blue)]">Embedding Service</span>
              </div>
              <p className="text-[10px] text-[var(--text-muted)]">all-MiniLM-L6-v2 — 384-dim vectors for semantic memory recall</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
