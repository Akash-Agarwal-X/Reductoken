import { useState, useEffect, useCallback, useRef, type ReactNode } from "react";
import { apiFetch, getWsUrl, getApiKey, setApiKey } from "./lib/api";

/* ── Types ──────────────────────────────────────────── */
type Page = "overview" | "volumes" | "spaces" | "keys" | "connectors" | "dependencies" | "playground" | "setup";
interface Space { space_id: string; name: string; created_by: string; created_at: string; member_count: number }
interface Volume { volumeId: string; memoryCount: number; agentCount: number; agents: string[]; latestUpdate: string }

// Map snake_case API response to camelCase Volume
function mapVolumes(raw: any[]): Volume[] {
  return raw.map((r: any) => ({
    volumeId: r.volume_id || r.volumeId || "",
    memoryCount: Number(r.memory_count || r.memoryCount || 0),
    agentCount: Number(r.agent_count || r.agentCount || 0),
    agents: r.agents || [],
    latestUpdate: r.last_activity || r.latestUpdate || "",
  }));
}
interface Member { member_id: number; name: string; role: string; api_key: string; created_at: string }
interface SpaceDetail { space_id: string; name: string; created_by: string; members: Member[]; volumes: { volume_id: string; memory_count: number; agent_count: number }[] }
interface TokenUsage { summary: { total_writes: number; total_tokens_in: number; total_tokens_out: number; total_tokens_saved: number; unique_agents: number; volume_count: number }; daily: { day: string; tokens_in: number; tokens_out: number; tokens_saved: number; operations: number }[]; byAgent: { agent: string; tokens_in: number; tokens_out: number; tokens_saved: number; operations: number }[] }

const fmt = (n: number) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n);
const fmtDate = (d: string) => d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const memoryCountLabel = (n: number) => (n === 1 ? "1 memory" : `${n} memories`);

/* ── Icons (stroke-only, 17px) ──────────────────────── */
const ico = (d: string) => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg>;
const I = {
  overview: ico("M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z"),
  volumes:  ico("M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16zM3.27 6.96L12 12.01l8.73-5.05M12 22.08V12"),
  spaces:   ico("M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8m14 10v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"),
  keys:     ico("M21 2l-2 2m-7.61 7.61a5.5 5.5 0 11-7.778 7.778 5.5 5.5 0 017.777-7.777L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"),
  connectors: ico("M15 7h3a5 5 0 010 10h-3m-6 0H6A5 5 0 016 7h3M8 12h8"),
  dependencies: ico("M12 2v6m0 8v6M2 12h6m8 0h6M7 7L5 5m14 14l-2-2M17 7l2-2M5 19l2-2"),
  playground: ico("M13 10V3L4 14h7v7l9-11h-7z"),
  setup:    ico("M12.22 2h-.44a2 2 0 00-2 2v.18a2 2 0 01-1 1.73l-.43.25a2 2 0 01-2 0l-.15-.08a2 2 0 00-2.73.73l-.22.38a2 2 0 00.73 2.73l.15.1a2 2 0 011 1.72v.51a2 2 0 01-1 1.74l-.15.09a2 2 0 00-.73 2.73l.22.38a2 2 0 002.73.73l.15-.08a2 2 0 012 0l.43.25a2 2 0 011 1.73V20a2 2 0 002 2h.44a2 2 0 002-2v-.18a2 2 0 011-1.73l.43-.25a2 2 0 012 0l.15.08a2 2 0 002.73-.73l.22-.39a2 2 0 00-.73-2.73l-.15-.08a2 2 0 01-1-1.74v-.5a2 2 0 011-1.74l.15-.09a2 2 0 00.73-2.73l-.22-.38a2 2 0 00-2.73-.73l-.15.08a2 2 0 01-2 0l-.43-.25a2 2 0 01-1-1.73V4a2 2 0 00-2-2zM12 15a3 3 0 100-6 3 3 0 000 6z"),
  arrow:    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M7 17L17 7M7 7h10v10"/></svg>,
};

/* ── Shared components ──────────────────────────────── */
function Loading() {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-28">
      <div className="flex gap-2">
        {[0, 1, 2].map((i) => (
          <span key={i} className="dot h-2 w-2 rounded-full bg-[var(--accent)] opacity-80" />
        ))}
      </div>
      <span className="text-xs font-medium tracking-wide text-[var(--text-3)]">Loading</span>
    </div>
  );
}
function Empty({ msg, sub }: { msg: string; sub?: string }) {
  return (
    <div className="card overflow-hidden">
      <div className="empty-state py-14">
        <div className="empty-state-icon" aria-hidden>
          ◇
        </div>
        <p className="text-sm font-semibold text-[var(--text)]">{msg}</p>
        {sub && <p className="max-w-sm text-xs leading-relaxed text-[var(--text-3)]">{sub}</p>}
      </div>
    </div>
  );
}
function Header({ title, desc, children }: { title: string; desc?: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {desc && <p className="page-desc">{desc}</p>}
      </div>
      {children ? <div className="page-head-actions">{children}</div> : null}
    </div>
  );
}
function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="metric"><div className="relative z-[1] text-xs font-medium text-[var(--text-2)]">{label}</div><div className="relative z-[1] mt-1.5 text-[22px] font-semibold tabular-nums tracking-tight">{typeof value === "number" ? fmt(value) : value}</div></div>;
}
function UsageStat({ label, value, color, tone }: { label: string; value: number; color: string; tone: "blue" | "green" | "accent" | "orange" }) {
  return (
    <div className="usage-stat" data-tone={tone}>
      <div className="usage-stat-label">{label}</div>
      <div className="usage-stat-value" style={{ color }}>{fmt(value)}</div>
    </div>
  );
}
function StatusDot() {
  const [ok, setOk] = useState(false);
  useEffect(() => { apiFetch("/health").then(() => setOk(true)).catch(() => {}) }, []);
  return <div className={`flex items-center gap-1.5 text-[11px] font-medium ${ok ? "text-[var(--text-2)]" : "text-[var(--red)]"}`}><span className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-[var(--green)]" : "bg-[var(--red)]"}`} />{ok ? "Connected" : "Offline"}</div>;
}

/* ── Logo ───────────────────────────────────────────── */
function Logo() {
  return (
    <div className="flex items-center gap-3">
      <div className="logo-mark flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#a5a3ff] via-[var(--accent)] to-[#5c58d6]">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 17l10 5 10-5" />
          <path d="M2 12l10 5 10-5" />
        </svg>
      </div>
      <div className="min-w-0 leading-tight">
        <div className="text-[15px] font-bold tracking-tight text-white">Reductoken</div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-3)]">Shared memory layer</div>
      </div>
    </div>
  );
}

/* ── App shell ──────────────────────────────────────── */
export default function App() {
  const [page, setPage] = useState<Page>("overview");
  const nav: { section: string; items: { id: Page; icon: ReactNode; label: string }[] }[] = [
    { section: "Analytics", items: [{ id: "overview", icon: I.overview, label: "Overview" }, { id: "playground", icon: I.playground, label: "Playground" }] },
    { section: "Data", items: [{ id: "volumes", icon: I.volumes, label: "Volumes" }, { id: "spaces", icon: I.spaces, label: "Spaces" }, { id: "connectors", icon: I.connectors, label: "Connectors" }, { id: "dependencies", icon: I.dependencies, label: "Dependencies" }] },
    { section: "Developer", items: [{ id: "keys", icon: I.keys, label: "API Keys" }, { id: "setup", icon: I.setup, label: "Setup" }] },
  ];
  return (
    <div className="app-root">
      <div className="app-frame">
        <aside className="app-sidebar">
          <div className="app-sidebar-brand">
            <Logo />
          </div>
          <nav className="flex-1 overflow-y-auto px-3.5 pb-6 pt-5" aria-label="Main">
            {nav.map((g) => (
              <div key={g.section} className="sidebar-group">
                <div className="sidebar-section">{g.section}</div>
                <div className="mt-1.5 space-y-0.5">
                  {g.items.map((it) => (
                    <button key={it.id} type="button" onClick={() => setPage(it.id)} data-active={page === it.id} className="nav-btn">
                      <span className="nav-icon">{it.icon}</span>
                      <span>{it.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </nav>
          <div className="sidebar-footer">v2.0.0</div>
        </aside>

        <main className="app-main">
          <header className="app-topbar">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="truncate text-[13px] font-semibold text-[var(--text)]">Default workspace</span>
            </div>
            <div className="flex shrink-0 items-center gap-6">
              {getApiKey() && <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-2)]"><span className="h-1.5 w-1.5 rounded-full bg-[var(--green)]" />Key active</span>}
              {!getApiKey() && <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-3)]"><span className="h-1.5 w-1.5 rounded-full bg-[var(--orange)]" />No key</span>}
              <a
                href="https://github.com/akuma496/Reductoken"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--text-3)] transition-colors hover:text-[var(--text)]"
              >
                Docs
              </a>
              <StatusDot />
            </div>
          </header>
          <div className="app-scroll">
            <div className="app-content">
              {page === "overview" && <OverviewPage onNav={setPage} />}
              {page === "playground" && <PlaygroundPage />}
              {page === "volumes" && <VolumesPage />}
              {page === "spaces" && <SpacesPage />}
              {page === "keys" && <ApiKeysPage onNav={setPage} />}
              {page === "connectors" && <ConnectorsPage />}
              {page === "dependencies" && <DependenciesPage />}
              {page === "setup" && <SetupPage />}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   OVERVIEW
   ═══════════════════════════════════════════════════════ */
function OverviewPage({ onNav }: { onNav: (p: Page) => void }) {
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [loading, setLoading] = useState(true);
  const [savings, setSavings] = useState<any>(null);

  useEffect(() => {
    Promise.all([
      apiFetch("/memory/volumes"),
      apiFetch("/spaces"),
      apiFetch("/memory/savings").catch(() => null),
    ])
      .then(async ([v, s, sav]) => {
        setVolumes(mapVolumes(Array.isArray(v) ? v : v.volumes || []));
        setSpaces(s.spaces || []);
        setSavings(sav);
      }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  if (loading) return <Loading />;
  const totalMem = volumes.reduce((s, v) => s + v.memoryCount, 0);
  const totalAg = new Set(volumes.flatMap(v => v.agents || [])).size;

  const ov = savings?.overview || {};
  const bd = savings?.breakdown || {};
  const savPct = ov.savings_pct || 0;

  // SVG ring chart values
  const ringR = 58;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC - (ringC * Math.min(savPct, 100)) / 100;

  const breakdownItems = [
    { color: "#60a5fa", label: "Smart Retrieval", value: bd.smart_retrieval?.saved || 0, sub: `${bd.smart_retrieval?.pct || 0}%` },
    { color: "#a78bfa", label: "TOON Format", value: bd.toon_compression?.saved || 0, sub: `${bd.toon_compression?.pct || 0}%` },
    { color: "#34d399", label: "Orchestration", value: bd.task_orchestration?.saved || 0, sub: `${bd.task_orchestration?.tasks_completed || 0} tasks` },
    { color: "#facc15", label: "Cache Hits", value: bd.cache?.saved || 0, sub: `${bd.cache?.cache_hits || 0} hits` },
    { color: "#f59e0b", label: "Dedup Guard", value: bd.dedup_guard?.saved || 0, sub: `${(bd.dedup_guard?.rejected_memories || 0) + (bd.dedup_guard?.merged_memories || 0)} caught` },
    { color: "#f87171", label: "Decay & Drift", value: bd.decay_drift?.saved || 0, sub: `${(bd.decay_drift?.superseded || 0) + (bd.decay_drift?.decayed || 0)} pruned` },
  ];
  const maxBreakdown = Math.max(...breakdownItems.map(b => b.value), 1);

  const ringStroke = savPct >= 60 ? "#34d399" : savPct >= 30 ? "#fbbf24" : "#a78bfa";

  return (
    <div>
      <Header title="Overview" desc="Savings, shortcuts, and the volumes you touch most often." />

      <div className="ov-layout">
        <section className="ov-savings">
          <div className="ov-savings-hero">
            <div className="flex flex-wrap items-center gap-6 sm:flex-nowrap">
              <div className="ov-savings-ring-wrap">
                <svg width="132" height="132" viewBox="0 0 140 140" className="block -rotate-90 drop-shadow-[0_0_24px_rgba(52,211,153,0.15)]">
                  <circle cx="70" cy="70" r={ringR} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="10" />
                  <circle
                    cx="70"
                    cy="70"
                    r={ringR}
                    fill="none"
                    stroke={ringStroke}
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={ringC}
                    strokeDashoffset={ringOffset}
                    style={{ transition: "stroke-dashoffset 1s ease" }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[26px] font-bold tabular-nums tracking-tight text-white">{savPct}%</span>
                  <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-[var(--text-2)]">saved</span>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="ov-savings-headline-label">Token savings</div>
                <div className="ov-savings-value">{fmt(ov.total_saved_tokens || 0)}</div>
                <p className="ov-savings-baseline">of {fmt(ov.total_baseline_tokens || 0)} baseline tokens</p>
                <div className="ov-mini-stats">
                  <div className="ov-mini-stat">
                    <div className="ov-mini-stat-label">Memories</div>
                    <div className="ov-mini-stat-value">{totalMem}</div>
                  </div>
                  <div className="ov-mini-stat">
                    <div className="ov-mini-stat-label">Volumes</div>
                    <div className="ov-mini-stat-value">{volumes.length}</div>
                  </div>
                  <div className="ov-mini-stat">
                    <div className="ov-mini-stat-label">Agents</div>
                    <div className="ov-mini-stat-value">{totalAg}</div>
                  </div>
                  <div className="ov-mini-stat">
                    <div className="ov-mini-stat-label">Spaces</div>
                    <div className="ov-mini-stat-value">{spaces.length}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="ov-breakdown">
            <h3 className="ov-breakdown-title">Where savings come from</h3>
            <div>
              {breakdownItems.map(b => (
                <div key={b.label} className="ov-bd-row">
                  <div className="ov-bd-dot" style={{ backgroundColor: b.color, color: b.color }} />
                  <span className="ov-bd-label">{b.label}</span>
                  <div className="ov-bd-track">
                    <div
                      className="ov-bd-fill"
                      style={{
                        width: `${Math.max(3, (b.value / maxBreakdown) * 100)}%`,
                        backgroundColor: b.color,
                        ["--ov-fill" as string]: b.color,
                      }}
                    />
                  </div>
                  <span className="ov-bd-val">{fmt(b.value)}</span>
                  <span className="ov-bd-sub">{b.sub}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <div className="ov-side">
          <div className="ov-quick-grid">
            {[
              { icon: "🧪", tone: "green" as const, label: "Playground", desc: "Live agent demo", action: () => onNav("playground") },
              { icon: "⚡", tone: "amber" as const, label: "Setup", desc: "MCP & REST", action: () => onNav("setup") },
              { icon: "📦", tone: "sand" as const, label: "Volumes", desc: "Namespaces", action: () => onNav("volumes") },
              { icon: "🔗", tone: "blue" as const, label: "Dependencies", desc: "Cross-repo graph", action: () => onNav("dependencies") },
            ].map(c => (
              <button key={c.label} type="button" onClick={c.action} className="ov-quick-card" data-tone={c.tone}>
                <div className="ov-quick-ico" aria-hidden>{c.icon}</div>
                <div className="ov-quick-title">{c.label}</div>
                <div className="ov-quick-desc">{c.desc}</div>
              </button>
            ))}
          </div>

          {volumes.length > 0 && (
            <section className="ov-volumes">
              <div className="ov-volumes-head">
                <h3 className="ov-volumes-title">Recent volumes</h3>
                <button type="button" className="ov-volumes-all" onClick={() => onNav("volumes")}>
                  View all
                </button>
              </div>
              <div className="ov-volume-rows">
                {volumes.slice(0, 5).map(v => (
                  <div key={v.volumeId} className="ov-volume-row">
                    <div className="min-w-0">
                      <div className="ov-volume-id" title={v.volumeId}>{v.volumeId}</div>
                      <div className="ov-volume-tags">
                        {(v.agents || []).slice(0, 4).map(a => (
                          <span key={a} className="volume-agent-pill">{a}</span>
                        ))}
                        {(v.agents || []).length > 4 && (
                          <span className="volume-agent-more">+{v.agents.length - 4}</span>
                        )}
                      </div>
                    </div>
                    <div className="ov-volume-meta">
                      <div className="ov-volume-count">{v.memoryCount}</div>
                      <div className="ov-volume-count-label">{v.memoryCount === 1 ? "memory" : "memories"}</div>
                    </div>
                    <div className="ov-volume-date">
                      <div>{fmtDate(v.latestUpdate)}</div>
                      <div className="ov-volume-date-label">Updated</div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {volumes.length === 0 && (
            <Empty msg="No volumes yet" sub="Write your first memory via the API or run the Playground simulation." />
          )}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   VOLUMES
   ═══════════════════════════════════════════════════════ */
function VolumeTrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2" />
      <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

function VolumesPage() {
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [spaces, setSpaces] = useState<{space_id: string; name: string}[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [selectedSpace, setSelectedSpace] = useState("");
  const [newId, setNewId] = useState("");
  const [newAgent, setNewAgent] = useState("");
  const [creating, setCreating] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [addAgent, setAddAgent] = useState("");

  const reload = () => apiFetch("/memory/volumes").then(d => setVolumes(mapVolumes(Array.isArray(d) ? d : d.volumes || []))).catch(() => {});
  useEffect(() => {
    Promise.all([
      apiFetch("/memory/volumes").then(d => setVolumes(mapVolumes(Array.isArray(d) ? d : d.volumes || []))),
      apiFetch("/spaces").then(d => setSpaces(d.spaces || [])).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, []);

  const createVolume = async () => {
    const slug = newId.trim().toLowerCase().replace(/\s+/g, "-");
    if (!slug) return;
    const vid = selectedSpace ? `${selectedSpace}/${slug}` : slug;
    setCreating(true);
    try {
      await apiFetch("/memory/write", {
        method: "POST",
        body: JSON.stringify({
          content: `Volume "${vid}" initialized.`,
          volume_id: vid,
          agent: newAgent.trim() || "system",
          category: "init",
          space_id: selectedSpace || undefined,
        }),
      });
      await reload();
      setNewId("");
      setNewAgent("");
      setSelectedSpace("");
      setShowCreate(false);
    } catch {}
    setCreating(false);
  };

  const attachAgent = async (volumeId: string) => {
    const agent = addAgent.trim();
    if (!agent) return;
    try {
      await apiFetch("/memory/write", {
        method: "POST",
        body: JSON.stringify({
          content: `Agent "${agent}" attached to volume.`,
          volume_id: volumeId,
          agent,
          category: "agent-join",
        }),
      });
      await reload();
      setAddAgent("");
      setExpanded(null);
    } catch {}
  };

  const deleteVolume = async (volumeId: string) => {
    if (!confirm(`Delete volume "${volumeId}" and all its data? This cannot be undone.`)) return;
    try {
      await apiFetch(`/memory/volumes/${volumeId}`, { method: "DELETE" });
      await reload();
    } catch {}
  };

  const filtered = volumes.filter(v => v.volumeId.toLowerCase().includes(q.toLowerCase()) || (v.agents || []).some(a => a.toLowerCase().includes(q.toLowerCase())));

  if (loading) return <Loading />;
  return (
    <div>
      <Header title="Volumes" desc={`${volumes.length} memory namespace${volumes.length === 1 ? "" : "s"}`}>
        <div className="flex items-center gap-2">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search…" className="input-field input-compact w-48 text-[var(--text)]" />
          <button type="button" onClick={() => setShowCreate(true)} className="btn-primary text-[12px]">+ New volume</button>
        </div>
      </Header>

      {showCreate && (
        <div className="modal-backdrop" role="presentation" onClick={() => { if (!creating) setShowCreate(false) }}>
          <div className="modal-panel" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
            <h2 className="modal-title">New volume</h2>
            {spaces.length > 0 && (
              <div className="modal-field">
                <label htmlFor="new-volume-space">Space (optional)</label>
                <select id="new-volume-space" value={selectedSpace} onChange={e => setSelectedSpace(e.target.value)} className="input-field w-full">
                  <option value="">No space (standalone)</option>
                  {spaces.map(s => <option key={s.space_id} value={s.space_id}>{s.name} ({s.space_id})</option>)}
                </select>
                <p className="modal-field-hint">Link this volume to a space for usage tracking.</p>
              </div>
            )}
            <div className="modal-field">
              <label htmlFor="new-volume-id">Volume name</label>
              <div className="flex items-center gap-1.5">
                {selectedSpace && <span className="shrink-0 font-mono text-[11px] text-[var(--text-3)]">{selectedSpace}/</span>}
                <input id="new-volume-id" value={newId} onChange={e => setNewId(e.target.value)} onKeyDown={e => e.key === "Enter" && createVolume()} placeholder="my-project" className="input-field w-full font-mono" autoFocus />
              </div>
              <p className="modal-field-hint">Lowercase; hyphens ok.{selectedSpace ? ` Full ID: ${selectedSpace}/${newId.trim().toLowerCase().replace(/\s+/g, "-") || "..."}` : ""}</p>
            </div>
            <div className="modal-field">
              <label htmlFor="new-volume-agent">First agent (optional)</label>
              <input id="new-volume-agent" value={newAgent} onChange={e => setNewAgent(e.target.value)} onKeyDown={e => e.key === "Enter" && createVolume()} placeholder="e.g. claude" className="input-field w-full" />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" disabled={creating} onClick={() => setShowCreate(false)}>Cancel</button>
              <button type="button" className="btn-primary" disabled={creating || !newId.trim()} onClick={createVolume}>{creating ? "Creating…" : "Create"}</button>
            </div>
          </div>
        </div>
      )}

      {filtered.length === 0 ? <Empty msg="No volumes found" sub="Create a volume or write your first memory" /> : (
        <div className="volume-list">
          {filtered.map((v) => (
            <div key={v.volumeId} className="volume-card">
              <div className="volume-card-main">
                <div className="volume-card-body">
                  <p className="volume-card-id" title={v.volumeId}>
                    {v.volumeId}
                  </p>
                  <div className="volume-card-meta">
                    <strong>{memoryCountLabel(v.memoryCount)}</strong>
                    <span className="volume-card-meta-sep">·</span>
                    <span>Updated {fmtDate(v.latestUpdate)}</span>
                  </div>
                </div>
                <div className="volume-card-agents">
                  {(v.agents || []).map((a) => (
                    <span key={a} className="volume-agent-pill">
                      {a}
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setExpanded(expanded === v.volumeId ? null : v.volumeId);
                      setAddAgent("");
                    }}
                    className="volume-add-agent-btn"
                  >
                    + Agent
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteVolume(v.volumeId)}
                    className="volume-delete-btn"
                    aria-label={`Delete volume ${v.volumeId}`}
                    title="Delete volume"
                  >
                    <VolumeTrashIcon />
                  </button>
                </div>
              </div>
              {expanded === v.volumeId && (
                <div className="volume-card-expand">
                  <input
                    value={addAgent}
                    onChange={(e) => setAddAgent(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && attachAgent(v.volumeId)}
                    placeholder="Agent name"
                    className="input-field input-compact min-w-0 flex-1 text-[var(--text)]"
                    autoFocus
                  />
                  <button type="button" onClick={() => attachAgent(v.volumeId)} disabled={!addAgent.trim()} className="btn-primary text-[12px]">
                    Attach
                  </button>
                  <button type="button" onClick={() => setExpanded(null)} className="btn-ghost text-[12px]">
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   SPACES
   ═══════════════════════════════════════════════════════ */
function SpacesPage() {
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [sel, setSel] = useState<SpaceDetail | null>(null);
  const [usage, setUsage] = useState<TokenUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [mName, setMName] = useState("");
  const [mRole, setMRole] = useState<"admin" | "member" | "viewer">("member");
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => { try { const d = await apiFetch("/spaces"); setSpaces(d.spaces || []) } catch {} setLoading(false) }, []);
  useEffect(() => { load() }, [load]);
  useEffect(() => {
    if (!showNew) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowNew(false);
        setNewName("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showNew]);

  const pick = async (id: string) => { const [d, u] = await Promise.all([apiFetch(`/spaces/${id}`), apiFetch(`/spaces/${id}/usage`)]); setSel(d); setUsage(u) };
  const create = async () => { if (!newName.trim()) return; const d = await apiFetch("/spaces", { method: "POST", body: JSON.stringify({ name: newName, created_by: "admin" }) }); setNewName(""); setShowNew(false); load(); pick(d.spaceId) };
  const addM = async () => { if (!mName.trim() || !sel) return; await apiFetch(`/spaces/${sel.space_id}/members`, { method: "POST", body: JSON.stringify({ name: mName, role: mRole }) }); setMName(""); setShowAdd(false); pick(sel.space_id) };
  const rmM = async (id: number) => { if (!sel) return; await apiFetch(`/spaces/${sel.space_id}/members/${id}`, { method: "DELETE" }); pick(sel.space_id) };
  const deleteSpace = async (id: string) => { if (!confirm(`Delete this space and all its members? This cannot be undone.`)) return; try { await apiFetch(`/spaces/${id}`, { method: "DELETE" }); setSel(null); setUsage(null); load() } catch {} };
  const cp = (k: string) => { navigator.clipboard.writeText(k); setCopied(k); setTimeout(() => setCopied(null), 2000) };

  if (loading) return <Loading />;
  return (
    <>
      <Header title="Spaces" desc="Team workspaces with members, API keys, and usage.">
        <button type="button" onClick={() => setShowNew(true)} className="btn-primary dep-header-btn text-[12px]">
          New space
        </button>
      </Header>

      {showNew && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            setShowNew(false);
            setNewName("");
          }}
        >
          <div
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-new-space"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="modal-new-space" className="modal-title">
              New space
            </h2>
            <div className="modal-field">
              <label htmlFor="new-space-name">Name</label>
              <input
                id="new-space-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && create()}
                placeholder="Engineering"
                className="input-field w-full"
                autoFocus
              />
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setShowNew(false);
                  setNewName("");
                }}
              >
                Cancel
              </button>
              <button type="button" className="btn-primary" onClick={create}>
                Create space
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="spaces-shell">
        <aside className="spaces-sidebar" aria-label="Spaces list">
          {spaces.length === 0 ? (
            <div className="spaces-zero-state px-5">
              <p className="text-sm font-semibold text-[var(--text-2)]">No spaces yet</p>
              <p className="mx-auto mt-2 max-w-[14rem] text-xs leading-relaxed text-[var(--text-3)]">Add members and keys per team.</p>
              <button type="button" className="btn-primary mt-5" onClick={() => setShowNew(true)}>
                Create space
              </button>
            </div>
          ) : (
            spaces.map((s) => (
              <button
                key={s.space_id}
                type="button"
                onClick={() => pick(s.space_id)}
                data-active={sel?.space_id === s.space_id}
                className="space-list-btn"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="space-list-name">{s.name}</span>
                  <span className="space-list-count">
                    {s.member_count === 1 ? "1 member" : `${s.member_count} members`}
                  </span>
                </div>
                <div className="space-list-id" title={s.space_id}>{s.space_id}</div>
              </button>
            ))
          )}
        </aside>

        <div className="spaces-main">
          <div className={`space-detail-panel${!sel ? " is-empty" : ""}`}>
            {!sel ? (
              <div className="empty-state max-w-sm px-6 py-12">
                <div className="empty-state-icon text-[1.05rem]">⌁</div>
                <p className="text-base font-semibold text-[var(--text)]">Select a space</p>
                <p className="text-sm leading-relaxed text-[var(--text-3)]">Choose a space from the list to view members, keys, and usage.</p>
              </div>
            ) : (
              <div className="space-detail-scroll">
                <div className="flex items-center justify-between px-[1.15rem] pt-4 pb-1">
                  <div>
                    <h2 className="text-[15px] font-bold text-[var(--text)]">{sel.name}</h2>
                    <p className="mt-0.5 font-mono text-[11px] text-[var(--text-3)]">{sel.space_id}</p>
                  </div>
                  <button type="button" onClick={() => deleteSpace(sel.space_id)} className="btn-ghost text-[12px] text-[var(--red)] hover:bg-[var(--red-soft)]">
                    Delete space
                  </button>
                </div>
                {usage && (
                  <section className="space-usage-block">
                    <div className="space-section-label">Usage</div>
                    <div className="usage-stat-grid">
                      <UsageStat label="Tokens in" value={Number(usage.summary.total_tokens_in)} color="var(--blue)" tone="blue" />
                      <UsageStat label="Tokens out" value={Number(usage.summary.total_tokens_out)} color="var(--green)" tone="green" />
                      <UsageStat label="Tokens saved" value={Number(usage.summary.total_tokens_saved)} color="var(--accent)" tone="accent" />
                      <UsageStat label="Operations" value={Number(usage.summary.total_writes)} color="var(--orange)" tone="orange" />
                    </div>
                  </section>
                )}

                <section className="space-members-shell">
                  <div className="space-members-head">
                    <h3>Team members</h3>
                    <button type="button" onClick={() => setShowAdd(!showAdd)} className="btn-secondary">
                      Add member
                    </button>
                  </div>
                  {showAdd && (
                    <div className="flex flex-wrap gap-2 border-b border-[rgba(255,255,255,0.06)] bg-[rgba(0,0,0,0.12)] px-[1.15rem] py-3">
                      <input
                        value={mName}
                        onChange={(e) => setMName(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && addM()}
                        placeholder="Name"
                        className="input-field input-compact min-w-[8rem] flex-1 text-[var(--text)]"
                        autoFocus
                      />
                      <select
                        value={mRole}
                        onChange={(e) => setMRole(e.target.value as "admin" | "member" | "viewer")}
                        className="input-field input-compact text-[var(--text)]"
                      >
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                        <option value="viewer">Viewer</option>
                      </select>
                      <button type="button" onClick={addM} className="btn-primary text-[12px]">
                        Add
                      </button>
                    </div>
                  )}
                  <div className="space-member-rows">
                    {(sel.members || []).map((m) => (
                      <div key={m.member_id} className="space-member-row">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#a5a3ff] via-[var(--accent)] to-[#5c58d6] text-[13px] font-bold text-white">
                            {m.name.charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-[14px] font-semibold text-[var(--text)]">{m.name}</div>
                            <div className="mt-0.5 text-[12px] capitalize text-[var(--text-3)]">{m.role}</div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button type="button" onClick={() => cp(m.api_key)} className="space-member-key">
                            {copied === m.api_key ? "Copied" : `${m.api_key.slice(0, 10)}…`}
                          </button>
                          {m.role !== "admin" && (
                            <button
                              type="button"
                              onClick={() => rmM(m.member_id)}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-3)] transition-colors hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                              aria-label={`Remove ${m.name}`}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {usage && usage.byAgent.length > 0 && (
                  <section className="space-subcard space-agents-card">
                    <div className="space-agents-head">
                      <h3>Usage by agent</h3>
                      <p className="space-agents-hint">Relative load by tokens in + saved</p>
                    </div>
                    <div className="space-agent-rows">
                      {usage.byAgent.map((a) => {
                        const t = Number(a.tokens_in) + Number(a.tokens_saved);
                        const mx = Math.max(...usage.byAgent.map((x) => Number(x.tokens_in) + Number(x.tokens_saved)));
                        const p = mx > 0 ? (t / mx) * 100 : 0;
                        return (
                          <div key={a.agent} className="space-agent-row">
                            <div className="space-agent-row-top">
                              <span className="space-agent-name">{a.agent}</span>
                              <div className="space-agent-metrics">
                                <span className="space-agent-metric space-agent-metric--in">
                                  <span className="space-agent-metric-label">In</span>
                                  {fmt(Number(a.tokens_in))}
                                </span>
                                <span className="space-agent-metric space-agent-metric--saved">
                                  <span className="space-agent-metric-label">Saved</span>
                                  {fmt(Number(a.tokens_saved))}
                                </span>
                              </div>
                            </div>
                            <div className="space-agent-track">
                              <div className="space-agent-fill" style={{ width: `${Math.max(p, 2)}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/* ═══════════════════════════════════════════════════════
   API KEYS
   ═══════════════════════════════════════════════════════ */
const ApiKeyIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 11-7.778 7.778 5.5 5.5 0 017.777-7.777L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
  </svg>
);

function maskApiKeyDisplay(k: string) {
  if (k.length <= 14) return "••••••••";
  return `${k.slice(0, 8)}····${k.slice(-4)}`;
}

function ApiKeysPage({ onNav }: { onNav: (p: Page) => void }) {
  const [keys, setKeys] = useState<{ name: string; key: string; role: string; space: string; created: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(getApiKey());

  useEffect(() => {
    (async () => {
      try {
        const sr = await apiFetch("/spaces");
        const out: typeof keys = [];
        for (const s of sr.spaces || []) {
          const d = await apiFetch(`/spaces/${s.space_id}`);
          for (const m of d.members || []) out.push({ name: m.name, key: m.api_key, role: m.role, space: s.name, created: m.created_at });
        }
        setKeys(out);
      } catch {
        setKeys([]);
      }
      setLoading(false);
    })();
  }, []);

  const cp = (k: string) => {
    void navigator.clipboard.writeText(k);
    setCopied(k);
    setTimeout(() => setCopied(null), 2000);
  };

  const activate = (k: string) => {
    if (activeKey === k) {
      setApiKey(null);
      setActiveKey(null);
    } else {
      setApiKey(k);
      setActiveKey(k);
    }
  };

  if (loading) return <Loading />;

  return (
    <div>
      <Header title="API Keys">
        <button type="button" className="btn-secondary" onClick={() => onNav("spaces")}>
          Spaces & members
        </button>
      </Header>

      {keys.length === 0 ? (
        <div className="api-keys-empty-feature">
          <div className="api-keys-empty-inner">
            <div className="api-keys-key-icon">
              <ApiKeyIcon />
            </div>
            <h2 className="mt-5 text-xl font-bold tracking-tight text-white">No keys yet</h2>
            <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-[var(--text-2)]">
              Keys are created when you add a member to a space. Open Spaces to invite people or add service accounts.
            </p>
            <button type="button" className="btn-primary mt-7 px-6 py-2.5 text-[13px]" onClick={() => onNav("spaces")}>
              Go to Spaces
            </button>
          </div>
        </div>
      ) : (
        <div className="api-keys-shell">
          <div className="api-keys-shell-head">
            <div>
              <h2 className="api-keys-shell-title">Secret keys</h2>
              <p className="api-keys-shell-sub">Masked in the list. Copy stores the full secret on your clipboard.</p>
            </div>
            <span className="api-keys-count">
              {keys.length} active
            </span>
          </div>
          <div>
            {keys.map((k) => (
              <div key={k.key} className="api-key-card" style={activeKey === k.key ? { borderColor: "var(--green)", boxShadow: "0 0 0 1px var(--green)" } : {}}>
                <div className="api-key-card-body">
                  <div className="api-key-card-name">
                    {k.name}
                    {activeKey === k.key && <span style={{ color: "var(--green)", fontSize: "11px", marginLeft: "8px", fontWeight: 700 }}>● ACTIVE</span>}
                  </div>
                  <div className="api-key-card-meta">
                    <span className="api-key-chip">{k.space}</span>
                    <span
                      className={`api-key-chip ${k.role === "admin" ? "api-key-chip--role-admin" : "api-key-chip--role"}`}
                    >
                      {k.role}
                    </span>
                    <span className="text-[11px] tabular-nums text-[var(--text-3)]">{fmtDate(k.created)}</span>
                  </div>
                </div>
                <div className="api-key-card-actions">
                  <code className="api-key-secret">{maskApiKeyDisplay(k.key)}</code>
                  <button type="button" className="btn-create-key btn-create-key--sm" onClick={() => cp(k.key)}>
                    {copied === k.key ? "Copied" : "Copy key"}
                  </button>
                  <button
                    type="button"
                    className="btn-create-key btn-create-key--sm"
                    style={activeKey === k.key ? { background: "var(--green)", color: "#000" } : {}}
                    onClick={() => activate(k.key)}
                  >
                    {activeKey === k.key ? "Deactivate" : "Use key"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   CONNECTORS
   ═══════════════════════════════════════════════════════ */
function ConnectorsPage() {
  const [volumes, setVolumes] = useState<Volume[]>([]);

  // Persist GitHub connection state in localStorage
  const stored = localStorage.getItem("rt_gh_connector");
  const initial = stored ? JSON.parse(stored) : null;
  const [ghConnected, setGhConnected] = useState(!!initial);
  const [ghRepo, setGhRepo] = useState("");
  const [ghVolume, setGhVolume] = useState("");
  const [ghToken, setGhToken] = useState("");
  const [ghDetail, setGhDetail] = useState(initial?.detail || "");
  const [ghSynced, setGhSynced] = useState<{ type: string; title: string; status: string }[]>(initial?.synced || []);
  const [showGH, setShowGH] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState("");

  useEffect(() => { apiFetch("/memory/volumes").then(d => setVolumes(mapVolumes(Array.isArray(d) ? d : d.volumes || []))).catch(() => {}) }, []);

  const saveGhState = (connected: boolean, detail: string, synced: typeof ghSynced) => {
    if (connected) {
      localStorage.setItem("rt_gh_connector", JSON.stringify({ detail, synced }));
    } else {
      localStorage.removeItem("rt_gh_connector");
    }
  };

  const connectGH = async () => {
    if (!ghRepo.trim() || !ghVolume.trim() || !ghToken.trim()) return;
    setSyncing(true);
    setSyncError("");
    try {
      const res = await apiFetch("/connectors/github", {
        method: "POST",
        body: JSON.stringify({ token: ghToken, repo: ghRepo, volume_id: ghVolume }),
      });
      const detail = `${res.repo} → ${ghVolume} (${res.synced} items)`;
      const items = res.items || [];
      setGhConnected(true);
      setGhDetail(detail);
      setGhSynced(items);
      saveGhState(true, detail, items);
      setShowGH(false);
      setGhToken("");
    } catch (err: any) {
      setSyncError(err?.message || "Connection failed");
    } finally {
      setSyncing(false);
    }
  };

  const ghIcon = <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>;

  return (
    <div>
      <Header title="Connectors" />

      {ghConnected && (
        <div className="connector-connected-shell mb-8">
          <div className="connector-connected-inner">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex gap-3.5">
                <div className="connector-github-icon">{ghIcon}</div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[17px] font-bold tracking-tight text-white">GitHub</h2>
                    <span className="rounded-full bg-[var(--green)] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#052e16]">Connected</span>
                  </div>
                  <p className="mt-1 font-mono text-[12px] leading-relaxed text-[var(--text-2)]">{ghDetail}</p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">
                <button type="button" onClick={() => setShowGH(true)} className="btn-secondary text-[12px]">
                  Connect another
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGhConnected(false);
                    setGhDetail("");
                    setGhSynced([]);
                    saveGhState(false, "", []);
                  }}
                  className="btn-ghost text-[12px] text-[var(--text-3)] hover:text-[var(--red)]"
                >
                  Disconnect
                </button>
              </div>
            </div>
            {ghSynced.length > 0 && (
              <div className="mt-5 border-t border-[rgba(255,255,255,0.08)] pt-4">
                <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Last sync</p>
                <div className="flex flex-wrap gap-2">
                  {ghSynced
                    .filter((i) => i.status === "synced")
                    .map((item, idx) => (
                      <span
                        key={idx}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-inset)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-2)]"
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${item.type === "issue" ? "bg-[var(--green)]" : item.type === "pr" ? "bg-[var(--blue)]" : "bg-[var(--accent)]"}`}
                        />
                        <span className="truncate">{item.title.length > 48 ? `${item.title.slice(0, 48)}…` : item.title}</span>
                      </span>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {!ghConnected && (
        <article className="connector-hero">
          <div className="connector-hero-inner">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
              <div className="connector-github-icon">{ghIcon}</div>
              <div className="min-w-0 flex-1">
                <h2 className="connector-hero-title">GitHub</h2>
                <p className="connector-hero-lead">Pull README, issues, and pull requests into a Reductoken volume so agents can search and reason over your repo.</p>
                <ul className="connector-perk-list">
                  <li>Choose any repository you can access with a personal access token.</li>
                  <li>Map sync to an existing volume or create a new namespace.</li>
                  <li>Re-run sync anytime from the connect flow.</li>
                </ul>
                <button type="button" onClick={() => setShowGH(true)} className="connector-hero-cta btn-primary py-2.5 text-[13px]">
                  Connect repository
                </button>
                <p className="connector-hero-note">Token is sent to your Reductoken server for the sync request only; it is not kept in this UI after you close the dialog.</p>
              </div>
            </div>
          </div>
        </article>
      )}

      {/* GitHub connect modal */}
      {showGH && (
        <div className="modal-backdrop" role="presentation" onClick={() => { if (!syncing) setShowGH(false) }}>
          <div className="modal-panel" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
            <div className="mb-5 flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-inset)] text-white">{ghIcon}</div>
              <div className="min-w-0 pt-0.5">
                <h2 className="text-lg font-bold leading-tight tracking-tight text-white">GitHub</h2>
                <p className="mt-1 text-[13px] leading-snug text-[var(--text-3)]">Sync into a volume.</p>
              </div>
            </div>
            <div className="modal-field">
              <label htmlFor="gh-token">Personal access token</label>
              <input id="gh-token" type="password" value={ghToken} onChange={e => setGhToken(e.target.value)} placeholder="ghp_…" className="input-field w-full font-mono" autoFocus />
              <p className="modal-field-hint">
                <a href="https://github.com/settings/tokens" target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] hover:underline">
                  New token
                </a>
                {" · "}
                <span className="font-mono">repo</span> scope
              </p>
            </div>
            <div className="modal-field">
              <label htmlFor="gh-repo">Repository</label>
              <input id="gh-repo" value={ghRepo} onChange={e => setGhRepo(e.target.value)} placeholder="owner/repo" className="input-field w-full font-mono" />
            </div>
            <div className="modal-field">
              <label htmlFor="gh-vol">Volume</label>
              {volumes.length > 0 ? (
                <select id="gh-vol" value={ghVolume} onChange={e => setGhVolume(e.target.value)} className="input-field w-full">
                  <option value="">Select…</option>
                  {volumes.map(v => <option key={v.volumeId} value={v.volumeId}>{v.volumeId}</option>)}
                </select>
              ) : (
                <input id="gh-vol" value={ghVolume} onChange={e => setGhVolume(e.target.value)} placeholder="volume-id" className="input-field w-full font-mono" />
              )}
            </div>
            {syncError && (
              <div className="mb-4 rounded-lg border border-[rgba(248,113,113,0.3)] bg-[var(--red-soft)] px-3 py-2 text-[12px] text-[var(--red)]">{syncError}</div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn-ghost" disabled={syncing} onClick={() => setShowGH(false)}>Cancel</button>
              <button type="button" className="btn-primary" disabled={syncing || !ghRepo.trim() || !ghVolume.trim() || !ghToken.trim()} onClick={connectGH}>
                {syncing ? "Syncing…" : "Connect"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   PLAYGROUND — Live Agent Simulation
   ═══════════════════════════════════════════════════════ */

interface DemoEvent {
  step: number;
  total: number;
  agent: string;
  action: string;
  timestamp: string;
  result?: any;
  error?: string;
}

interface DemoSummary {
  writes: number;
  recalls: number;
  decisions: number;
  drifts: number;
  tasks: number;
  decay_active: number;
  decay_superseded: number;
  decay_decayed: number;
  avg_decay_score: number;
}

const AGENT_COLORS: Record<string, string> = {
  "code-agent": "#a78bfa",
  "research-agent": "#60a5fa",
  "ops-agent": "#34d399",
  "orchestrator": "#f59e0b",
};

const ACTION_LABELS: Record<string, { icon: string; label: string; color: string }> = {
  write:  { icon: "✏️", label: "Write", color: "var(--accent)" },
  recall: { icon: "🔍", label: "Recall", color: "var(--blue)" },
  decide: { icon: "⚖️", label: "Decision", color: "var(--orange)" },
  drift:  { icon: "🔄", label: "Drift fix", color: "var(--red)" },
  task:   { icon: "🤖", label: "Task", color: "var(--green)" },
  pause:  { icon: "⏳", label: "Ready", color: "var(--text-2)" },
};

function PlaygroundPage() {
  const [running, setRunning] = useState(false);
  const [events, setEvents] = useState<DemoEvent[]>([]);
  const [summary, setSummary] = useState<DemoSummary | null>(null);
  const [error, setError] = useState("");
  const feedRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // Connect WebSocket for live events
  useEffect(() => {
    const ws = new WebSocket(getWsUrl("agent-demo"));
    wsRef.current = ws;

    ws.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data.type === "demo_step") {
          setEvents(prev => [...prev, data]);
        } else if (data.type === "demo_complete") {
          setSummary(data.summary);
          setRunning(false);
        } else if (data.type === "demo_started") {
          setEvents([]);
          setSummary(null);
        } else if (data.type === "demo_error") {
          setError(data.error);
          setRunning(false);
        }
      } catch {}
    };

    ws.onerror = () => {};
    ws.onclose = () => {};

    return () => { ws.close(); };
  }, []);

  // Auto-scroll feed
  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [events]);

  const startSimulation = async () => {
    setRunning(true);
    setEvents([]);
    setSummary(null);
    setError("");
    try {
      // Reset first
      await apiFetch("/demo/reset", { method: "DELETE" }).catch(() => {});
      await apiFetch("/demo/simulate", { method: "POST" });
    } catch (err: any) {
      setError(err.message);
      setRunning(false);
    }
  };

  const progress = events.length > 0 ? Math.round((events.length / (events[0]?.total || 1)) * 100) : 0;

  // Counters from events so far
  const liveWrites = events.filter(e => e.action === "write").length;
  const liveRecalls = events.filter(e => e.action === "recall").length;
  const liveDrifts = events.filter(e => e.action === "drift").length;
  const liveDecisions = events.filter(e => e.action === "decide").length;
  const liveTasks = events.filter(e => e.action === "task").length;

  return (
    <div className="play-page">
      <Header title="Agent Playground" desc="Watch code, research, and ops agents share memory in real time.">
        <button
          type="button"
          className="btn-primary dep-header-btn text-[12px]"
          disabled={running}
          onClick={startSimulation}
        >
          {running ? "Running…" : "Run simulation"}
        </button>
      </Header>

      {error && (
        <div className="mb-4 rounded-lg border border-[rgba(248,113,113,0.3)] bg-[var(--red-soft)] px-4 py-2.5 text-[12px] text-[var(--red)]">
          {error}
        </div>
      )}

      <div className="play-metrics grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Writes" value={liveWrites} />
        <Stat label="Recalls" value={liveRecalls} />
        <Stat label="Decisions" value={liveDecisions} />
        <Stat label="Drift fixes" value={liveDrifts} />
        <Stat label="Tasks" value={liveTasks} />
        <Stat label="Progress" value={`${progress}%`} />
      </div>

      {running && (
        <div className="play-progress">
          <div className="play-progress-bar transition-all duration-500" style={{ width: `${progress}%` }} />
        </div>
      )}

      <div className="play-feed mb-6">
        <div className="play-feed-head">
          <div>
            <h3 className="play-feed-title">Live agent activity</h3>
            <p className="play-feed-sub">
              {events.length === 0 && !running
                ? "Run a multi-agent scenario: writes, recalls, decisions, and drift fixes over the Reductoken API."
                : "Streamed steps from the demo volume as agents collaborate."}
            </p>
          </div>
          <span className="play-feed-badge">{events.length === 0 && !running ? "Idle" : `${events.length} events`}</span>
        </div>
        <div ref={feedRef} className="play-feed-scroll">
          {events.length === 0 && !running && (
            <div className="play-empty">
              <div className="play-empty-icon" aria-hidden>🧪</div>
              <p className="play-empty-title">No simulation yet</p>
              <p className="play-empty-desc">
                Three agents (code, research, ops) write memories, recall context, decide, and repair drift. Press Run simulation to start.
              </p>
            </div>
          )}
          {events.map((evt, i) => {
            const ac = ACTION_LABELS[evt.action] || { icon: "·", label: evt.action, color: "var(--text-3)" };
            const agentColor = AGENT_COLORS[evt.agent] || "#999";
            return (
              <div
                key={i}
                className="play-row"
                data-action={evt.action}
              >
                <div className="play-row-gutter">
                  <span className="play-row-num">{evt.step}</span>
                  <span className="play-action-ico" aria-hidden>{ac.icon}</span>
                </div>

                <div className="play-row-main">
                  <div className="play-row-top">
                    <span
                      className="play-agent-pill"
                      style={{ backgroundColor: `${agentColor}24`, color: agentColor }}
                    >
                      {evt.agent}
                    </span>
                    <span className="play-action-tag" style={{ color: ac.color }}>
                      {ac.label}
                    </span>
                    {evt.result?.decision && evt.action === "write" && (
                      <span
                        className={`play-decision-pill ${
                          evt.result.decision === "approved" ? "bg-[var(--green-soft)] text-[var(--green)]" :
                            evt.result.decision === "merged" ? "bg-[var(--accent-soft)] text-[var(--accent)]" :
                              "bg-[var(--red-soft)] text-[var(--red)]"
                        }`}
                      >
                        {evt.result.decision}
                      </span>
                    )}
                  </div>

                  {evt.action === "write" && evt.result && (
                    <div>
                      <p className="play-preview">{evt.result.content_preview}</p>
                      {evt.result.entities?.length > 0 && (
                        <div className="play-entities">
                          {evt.result.entities.map((e: any, j: number) => (
                            <span key={j} className="play-entity-pill">
                              {e.name}
                              <span className="play-entity-pill-type">{e.type}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="play-meta">
                        <span>{evt.result.tokens_used} tokens</span>
                        <span>confidence {((evt.result.confidence || 0) * 100).toFixed(0)}%</span>
                      </div>
                    </div>
                  )}

                  {evt.action === "recall" && evt.result && (
                    <div>
                      <p className="play-query">&ldquo;{evt.result.query}&rdquo;</p>
                      <p className="play-recall-meta">
                        {evt.result.found} hits via {evt.result.source}
                      </p>
                      {evt.result.top_results?.map((r: any, j: number) => (
                        <div key={j} className="play-recall-snippet">
                          <span className="font-mono text-[var(--blue)]">{(r.score || 0).toFixed(3)}</span>
                          {" "}
                          <span className="text-[var(--text-3)]">[{r.agent}]</span>
                          {" "}
                          <span className="text-[var(--text-2)]">{r.preview}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {evt.action === "decide" && evt.result && (
                    <div>
                      <p className="play-preview font-semibold text-[var(--orange)]">{evt.result.decision}</p>
                      {evt.result.reasoning && (
                        <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-2)]">{evt.result.reasoning}</p>
                      )}
                    </div>
                  )}

                  {evt.action === "drift" && evt.result && (
                    <div className="mt-2 rounded-xl border border-[rgba(248,113,113,0.22)] bg-[rgba(248,113,113,0.06)] px-3 py-2.5">
                      <div className="flex items-start gap-2">
                        <span className="shrink-0 text-[var(--red)]" aria-hidden>✗</span>
                        <p className="text-[12px] leading-snug text-[var(--text-2)] line-through">{evt.result.old_preview}</p>
                      </div>
                      <div className="mt-2 flex items-start gap-2">
                        <span className="shrink-0 text-[var(--green)]" aria-hidden>✓</span>
                        <p className="text-[12px] leading-snug text-[var(--text)]">{evt.result.new_preview}</p>
                      </div>
                    </div>
                  )}

                  {evt.action === "task" && evt.result && (
                    <div>
                      <p className="play-preview">{evt.result.report_preview}</p>
                      <div className="play-meta">
                        <span>{evt.result.steps} steps</span>
                        <span className="text-[var(--accent)]">{evt.result.tokens_used} tokens</span>
                        <span className="text-[var(--green)]">{evt.result.savings}</span>
                      </div>
                    </div>
                  )}

                  {evt.error && (
                    <p className="mt-2 text-[12px] text-[var(--red)]">Error: {evt.error}</p>
                  )}
                </div>

                <div className="play-row-time">{new Date(evt.timestamp).toLocaleTimeString()}</div>
              </div>
            );
          })}
        </div>
      </div>

      {summary && (
        <div className="play-summary">
          <div className="play-summary-head">
            <h3 className="play-summary-title">Simulation complete</h3>
            <p className="play-summary-sub">
              All agents finished. Totals below reflect the shared memory layer for this demo run.
            </p>
          </div>
          <div className="play-summary-body">
            <div className="play-stat-grid">
              <div className="play-stat-tile" data-tone="accent">
                <div className="play-stat-label">Writes</div>
                <div className="play-stat-value text-[var(--accent)]">{summary.writes}</div>
              </div>
              <div className="play-stat-tile" data-tone="blue">
                <div className="play-stat-label">Recalls</div>
                <div className="play-stat-value text-[var(--blue)]">{summary.recalls}</div>
              </div>
              <div className="play-stat-tile" data-tone="orange">
                <div className="play-stat-label">Decisions</div>
                <div className="play-stat-value text-[var(--orange)]">{summary.decisions}</div>
              </div>
              <div className="play-stat-tile" data-tone="red">
                <div className="play-stat-label">Drift fixes</div>
                <div className="play-stat-value text-[var(--red)]">{summary.drifts}</div>
              </div>
            </div>

            <div className="play-health">
              <h4 className="play-health-title">Memory health</h4>
              <div className="play-health-grid">
                <div className="play-health-tile" data-tone="green">
                  <div className="play-health-value text-[var(--green)]">{summary.decay_active}</div>
                  <div className="play-health-label">Active</div>
                </div>
                <div className="play-health-tile" data-tone="orange">
                  <div className="play-health-value text-[var(--orange)]">{summary.decay_superseded}</div>
                  <div className="play-health-label">Superseded</div>
                </div>
                <div className="play-health-tile" data-tone="red">
                  <div className="play-health-value text-[var(--red)]">{summary.decay_decayed}</div>
                  <div className="play-health-label">Decayed</div>
                </div>
                <div className="play-health-tile" data-tone="violet">
                  <div className="play-health-value text-[var(--accent)]">{(summary.avg_decay_score * 100).toFixed(0)}%</div>
                  <div className="play-health-label">Avg freshness</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   SETUP
   ═══════════════════════════════════════════════════════ */
const SETUP_MCP_JSON = `{
  "mcpServers": {
    "reductoken": {
      "command": "node",
      "args": ["mcp-server/index.js"],
      "env": {
        "REDUCTOKEN_API_URL": "http://localhost:3001",
        "REDUCTOKEN_VOLUME": "your-project",
        "REDUCTOKEN_API_KEY": "rtk_your_api_key_here"
      }
    }
  }
}`;

/* ═══════════════════════════════════════════════════════
   DEPENDENCIES — Cross-Repo Dependency RAG
   ═══════════════════════════════════════════════════════ */
interface DepNode { node_id: string; repo: string; file_path: string; symbol: string; symbol_type: string; signature?: string; description?: string }
interface DepEdge { edge_id: string; source_node_id: string; target_node_id: string; dep_type: string; weight: number }
interface ImpactItem { node: DepNode; edge: DepEdge; depth: number; impact_type: string; risk: "high" | "medium" | "low"; explanation: string }

function DependenciesPage() {
  const [repos, setRepos] = useState<{ repo: string; node_count: number; file_count: number; last_indexed: string }[]>([]);
  const [graph, setGraph] = useState<{ nodes: DepNode[]; edges: DepEdge[]; stats: { repos: number; nodes: number; edges: number; cross_repo_edges: number } } | null>(null);
  const [loading, setLoading] = useState(true);

  // Index modal
  const [showIndex, setShowIndex] = useState(false);
  const [idxToken, setIdxToken] = useState("");
  const [idxRepo, setIdxRepo] = useState("");
  const [idxVolume, setIdxVolume] = useState("");
  const [indexing, setIndexing] = useState(false);
  const [indexResult, setIndexResult] = useState<{ files_indexed: number; total_nodes: number; total_edges: number; files: string[] } | null>(null);
  const [indexError, setIndexError] = useState("");

  // Impact analysis
  const [impactRepo, setImpactRepo] = useState("");
  const [impactSymbol, setImpactSymbol] = useState("");
  const [impactChange, setImpactChange] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [impactResult, setImpactResult] = useState<{ changed: DepNode; impacts: ImpactItem[]; summary: string } | null>(null);
  const [impactError, setImpactError] = useState("");

  const reload = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiFetch("/dependencies/repos"),
      apiFetch("/dependencies/graph"),
    ]).then(([r, g]) => {
      setRepos(r.repos || []);
      setGraph(g);
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload() }, [reload]);

  const indexRepo = async () => {
    if (!idxToken.trim() || !idxRepo.trim() || !idxVolume.trim()) return;
    setIndexing(true);
    setIndexError("");
    setIndexResult(null);
    try {
      const res = await apiFetch("/dependencies/index/github", {
        method: "POST",
        body: JSON.stringify({ token: idxToken, repo: idxRepo, volume_id: idxVolume }),
      });
      setIndexResult(res);
      reload();
    } catch (err: any) {
      setIndexError(err?.message || "Indexing failed");
    } finally {
      setIndexing(false);
    }
  };

  const runImpact = async () => {
    if (!impactRepo.trim() || !impactSymbol.trim() || !impactChange.trim()) return;
    setAnalyzing(true);
    setImpactError("");
    setImpactResult(null);
    try {
      const res = await apiFetch("/dependencies/impact", {
        method: "POST",
        body: JSON.stringify({ repo: impactRepo, symbol: impactSymbol, change_description: impactChange }),
      });
      setImpactResult(res);
    } catch (err: any) {
      setImpactError(err?.message || "Analysis failed");
    } finally {
      setAnalyzing(false);
    }
  };

  if (loading) return <Loading />;

  const riskColor = (r: string) => r === "high" ? "var(--red)" : r === "medium" ? "var(--orange)" : "var(--green)";
  const riskBg = (r: string) => r === "high" ? "var(--red-soft)" : r === "medium" ? "rgba(251,146,60,0.12)" : "var(--green-soft)";
  const typeIcon = (t: string) => t === "calls" ? "→" : t === "imports" ? "⟵" : t === "inherits" ? "△" : t === "consumes" ? "◁" : "·";

  return (
    <div>
      <Header title="Cross-Repo Dependencies" desc="Index GitHub repos into a symbol graph, then see what a change would break.">
        <button type="button" className="btn-primary dep-header-btn text-[12px]" onClick={() => setShowIndex(true)}>+ Index Repo</button>
      </Header>

      {graph && graph.stats.nodes > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Repos indexed" value={graph.stats.repos} />
          <Stat label="Symbols" value={graph.stats.nodes} />
          <Stat label="Edges" value={graph.stats.edges} />
          <Stat label="Cross-repo edges" value={graph.stats.cross_repo_edges} />
        </div>
      )}

      <div className="dep-page">
        <div className="dep-shell">
          <div className="dep-shell-grid">
            <div className="dep-col">
              <div className="dep-panel-head">
                <h3 className="dep-panel-title">Indexed repos</h3>
                {repos.length === 0 ? (
                  <p className="dep-panel-sub">Build your cross-repo graph from indexed GitHub repos</p>
                ) : null}
              </div>
              {repos.length === 0 ? (
                <div className="dep-empty">
                  <div className="dep-empty-icon" aria-hidden>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="5" cy="6" r="2.25" />
                      <circle cx="12" cy="18" r="2.25" />
                      <circle cx="19" cy="7" r="2.25" />
                      <path d="M6.8 7.4L11 16.2M13 16.2l4.5-8.2" />
                    </svg>
                  </div>
                  <p className="dep-empty-title">No repos indexed yet</p>
                  <p className="dep-empty-hint">Add one repository to extract symbols and cross-repo edges.</p>
                  <ol className="dep-steps">
                    <li className="dep-step">
                      <span className="dep-step-num">1</span>
                      <span>Click <span className="text-[var(--text)]">+ Index Repo</span> and paste a GitHub token (<span className="font-mono text-[11px]">repo</span> scope).</span>
                    </li>
                    <li className="dep-step">
                      <span className="dep-step-num">2</span>
                      <span>Enter <span className="font-mono text-[11px] text-[var(--text)]">owner/repo</span> and a memory volume ID to store the graph.</span>
                    </li>
                    <li className="dep-step">
                      <span className="dep-step-num">3</span>
                      <span>Pick the repo here and run impact analysis on any symbol.</span>
                    </li>
                  </ol>
                </div>
              ) : (
                <div>
                  {repos.map(r => (
                    <div key={r.repo} className="dep-repo-row">
                      <div className="dep-repo-icon" aria-hidden>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 00-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0020 4.77 5.07 5.07 0 0019.91 1S18.73.65 16 2.48a13.38 13.38 0 00-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 005 4.77a5.44 5.44 0 00-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 009 18.13V22" /></svg>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-[13px] font-bold text-[var(--text)]" title={r.repo}>{r.repo}</div>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-3)]">
                          <span>{r.node_count} symbols</span>
                          <span>{r.file_count} files</span>
                          <span>Indexed {fmtDate(r.last_indexed)}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {graph && graph.edges.length > 0 && (
                <div className="dep-block">
                  <div className="dep-panel-head dep-panel-head--dense">
                    <h3 className="dep-panel-title">Dependency map</h3>
                    <p className="dep-panel-sub">Up to 25 sample edges</p>
                  </div>
                  <div className="dep-map-scroll">
                    {graph.edges.slice(0, 25).map(e => {
                      const src = graph.nodes.find(n => n.node_id === e.source_node_id);
                      const tgt = graph.nodes.find(n => n.node_id === e.target_node_id);
                      if (!src || !tgt) return null;
                      const crossRepo = src.repo !== tgt.repo;
                      return (
                        <div key={e.edge_id} className="dep-edge-row">
                          <span className="min-w-0 truncate font-mono text-[var(--text)]" title={`${src.repo}/${src.file_path}`}>{src.symbol}</span>
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${crossRepo ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--surface-3)] text-[var(--text-3)]"}`}>
                            {typeIcon(e.dep_type)} {e.dep_type}
                          </span>
                          <span className="min-w-0 truncate font-mono text-[var(--text)]" title={`${tgt.repo}/${tgt.file_path}`}>{tgt.symbol}</span>
                          {crossRepo && <span className="ml-auto shrink-0 rounded-full bg-[var(--blue-soft)] px-2 py-0.5 text-[9px] font-bold text-[var(--blue)]">cross-repo</span>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <hr className="dep-col-divider" />

            <div className="dep-col dep-col--impact">
              <div className="dep-panel-head">
                <h3 className="dep-panel-title">Impact analysis</h3>
                <p className="dep-panel-sub">Trace dependents before you change an API or type</p>
              </div>
              <div className="dep-form-body">
                <div className="dep-form-field">
                  <label htmlFor="dep-impact-repo">Repository</label>
                  <select id="dep-impact-repo" value={impactRepo} onChange={e => setImpactRepo(e.target.value)} className="input-field w-full text-[var(--text)]">
                    <option value="">Select repo…</option>
                    {repos.map(r => <option key={r.repo} value={r.repo}>{r.repo}</option>)}
                  </select>
                </div>
                <div className="dep-form-field">
                  <label htmlFor="dep-impact-symbol">Symbol / function</label>
                  <input id="dep-impact-symbol" value={impactSymbol} onChange={e => setImpactSymbol(e.target.value)} placeholder="e.g. calculateTotal, POST /api/billing" className="input-field w-full text-[var(--text)] font-mono" />
                </div>
                <div className="dep-form-field">
                  <label htmlFor="dep-impact-change">What are you changing?</label>
                  <input id="dep-impact-change" value={impactChange} onChange={e => setImpactChange(e.target.value)} placeholder="e.g. Return type number → object" className="input-field w-full text-[var(--text)]" />
                </div>
                {impactError && <div className="rounded-lg border border-[rgba(248,113,113,0.3)] bg-[var(--red-soft)] px-3 py-2 text-[12px] text-[var(--red)]">{impactError}</div>}
                <button type="button" className="dep-run-cta" disabled={analyzing || !impactRepo || !impactSymbol.trim() || !impactChange.trim()} onClick={runImpact}>
                  {analyzing ? "Analyzing…" : "Run impact analysis"}
                </button>
              </div>

              {impactResult && (
                <div className="dep-impact-stack">
                  <div className={`rounded-xl border px-4 py-3.5 ${impactResult.impacts.length === 0 ? "border-[rgba(74,222,128,0.22)] bg-[var(--green-soft)]" : "border-[rgba(248,113,113,0.22)] bg-[var(--red-soft)]"}`}>
                    <p className="text-[13px] font-semibold text-white">{impactResult.summary}</p>
                    {impactResult.changed.signature && (
                      <p className="mt-1 font-mono text-[11px] text-[var(--text-2)]">{impactResult.changed.signature}</p>
                    )}
                  </div>

                  {impactResult.impacts.length > 0 && (
                    <div className="dep-impact-card">
                      <div className="dep-panel-head dep-panel-head--dense">
                        <h3 className="dep-panel-title">Affected symbols</h3>
                        <p className="dep-panel-sub">{impactResult.impacts.length} downstream hit{impactResult.impacts.length === 1 ? "" : "s"}</p>
                      </div>
                      <div>
                        {impactResult.impacts.map((imp, idx) => (
                          <div key={idx} className="dep-impact-item">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: riskBg(imp.risk), color: riskColor(imp.risk) }}>{imp.risk}</span>
                              <span className="font-mono text-[13px] font-bold text-[var(--text)]">{imp.node.symbol}</span>
                              <span className="rounded bg-[var(--surface-3)] px-1.5 py-0.5 text-[10px] text-[var(--text-3)]">{imp.edge.dep_type}</span>
                              {imp.node.repo !== impactResult.changed.repo && (
                                <span className="rounded-full bg-[var(--blue-soft)] px-2 py-0.5 text-[9px] font-bold text-[var(--blue)]">cross-repo</span>
                              )}
                            </div>
                            <p className="mt-1 truncate font-mono text-[11px] text-[var(--text-3)]" title={`${imp.node.repo}/${imp.node.file_path}`}>{imp.node.repo}/{imp.node.file_path}</p>
                            {imp.explanation && <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-2)]">{imp.explanation}</p>}
                            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-[var(--text-3)]">
                              <span>Depth: {imp.depth}</span>
                              <span>Weight: {imp.edge.weight.toFixed(2)}</span>
                              <span>{imp.impact_type}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {showIndex && (
        <div className="modal-backdrop" role="presentation" onClick={() => { if (!indexing) setShowIndex(false) }}>
          <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="dep-index-title" onClick={e => e.stopPropagation()} style={{ maxWidth: "480px" }}>
            <h2 id="dep-index-title" className="modal-title">Index repository</h2>
            <p className="modal-subtitle">Scans code, extracts imports and calls, and stores the graph in your volume.</p>
            <div className="modal-field">
              <label htmlFor="dep-idx-token">GitHub token</label>
              <input id="dep-idx-token" type="password" value={idxToken} onChange={e => setIdxToken(e.target.value)} placeholder="ghp_xxxxxxxxxxxx" className="input-field w-full font-mono" autoFocus />
              <p className="modal-field-hint">Needs <span className="font-mono">repo</span> scope. <a href="https://github.com/settings/tokens" target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] hover:underline">Create token</a></p>
            </div>
            <div className="modal-field">
              <label htmlFor="dep-idx-repo">Repository</label>
              <input id="dep-idx-repo" value={idxRepo} onChange={e => setIdxRepo(e.target.value)} placeholder="owner/repo" className="input-field w-full font-mono" />
            </div>
            <div className="modal-field">
              <label htmlFor="dep-idx-volume">Volume ID</label>
              <input id="dep-idx-volume" value={idxVolume} onChange={e => setIdxVolume(e.target.value)} placeholder="e.g. org-deps" className="input-field w-full font-mono" />
              <p className="modal-field-hint">Memory volume where dependency data is stored.</p>
            </div>
            {indexError && <div className="rounded-lg border border-[rgba(248,113,113,0.3)] bg-[var(--red-soft)] px-3 py-2 text-[12px] text-[var(--red)]">{indexError}</div>}
            {indexResult && (
              <div className="mt-4 rounded-lg border border-[rgba(74,222,128,0.2)] bg-[var(--green-soft)] px-3 py-2.5">
                <p className="text-[12px] font-semibold text-[var(--green)]">Indexed {indexResult.files_indexed} files — {indexResult.total_nodes} symbols, {indexResult.total_edges} edges</p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {indexResult.files.slice(0, 10).map(f => (
                    <span key={f} className="rounded border border-[var(--border)] bg-[var(--surface-inset)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--text-3)]">{f}</span>
                  ))}
                  {indexResult.files.length > 10 && <span className="text-[9px] text-[var(--text-3)]">+{indexResult.files.length - 10} more</span>}
                </div>
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn-ghost" disabled={indexing} onClick={() => { setShowIndex(false); setIndexResult(null); setIndexError("") }}>Close</button>
              <button type="button" className="btn-primary" disabled={indexing || !idxToken.trim() || !idxRepo.trim() || !idxVolume.trim()} onClick={indexRepo}>
                {indexing ? "Indexing…" : "Index repo"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SetupPage() {
  const [copied, setCopied] = useState<string | null>(null);
  const flashCopy = (id: string) => {
    setCopied(id);
    setTimeout(() => setCopied(null), 2000);
  };
  const copy = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    flashCopy(id);
  };

  const apiBase = window.location.hostname === "localhost" ? "http://localhost:3001" : `${window.location.origin}/api`;

  const endpoints: readonly (readonly ["GET" | "POST" | "DELETE", string, string])[] = [
    ["POST", "/context", "Compressed context for agents"],
    ["POST", "/memory/write", "Write a memory (requires x-api-key)"],
    ["POST", "/memory/recall", "Hybrid search + rerank"],
    ["POST", "/memory/decide", "Log a decision"],
    ["GET", "/memory/volumes", "List volumes"],
    ["DELETE", "/memory/volumes/:id", "Delete a volume and all its data"],
    ["GET", "/memory/savings", "Token savings analytics"],
    ["GET", "/memory/decay/:volumeId", "Decay & drift stats"],
    ["POST", "/demo/simulate", "Run agent simulation"],
    ["POST", "/connectors/github", "Sync GitHub repo"],
    ["DELETE", "/spaces/:spaceId", "Delete a space"],
    ["GET", "/health", "Health check (public)"],
  ];

  const tools: readonly (readonly [string, string])[] = [
    ["get_context", "Compressed project context for the current task"],
    ["remember", "Write a memory into a volume"],
    ["recall", "Semantic search with optional reranking"],
    ["decide", "Log a decision with reasoning"],
    ["list_volumes", "List memory volumes"],
    ["memory_stats", "Stats for one volume"],
    ["memory_decay", "Decay & drift correction stats"],
    ["memory_reinforce", "Protect a memory from decay"],
    ["dep_impact", "Check what depends on a symbol"],
    ["dep_index", "Index a GitHub repo's dependency graph"],
    ["dep_search", "Search symbols across repos"],
    ["migrate_analyze", "Analyze SQL migration risk"],
    ["migrate_execute", "Execute analyzed migration"],
    ["query_optimize", "SQL query optimization suggestions"],
  ];

  return (
    <div>
      <Header title="Setup" />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
        <div className="setup-panel">
          <div className="setup-panel-head">
            <div className="setup-panel-head-main">
              <div className="setup-panel-icon setup-panel-icon--mcp">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#b4b1ff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 2L2 7l10 5 10-5-10-5z" />
                  <path d="M2 17l10 5 10-5" />
                  <path d="M2 12l10 5 10-5" />
                </svg>
              </div>
              <div>
                <h3 className="setup-panel-title">MCP server</h3>
                <p className="setup-panel-tag">Claude Desktop · .mcp.json</p>
              </div>
            </div>
            <button type="button" className="setup-copy-btn" onClick={() => copy(SETUP_MCP_JSON, "mcp")}>
              {copied === "mcp" ? "Copied" : "Copy JSON"}
            </button>
          </div>
          <pre className="setup-code-block">{SETUP_MCP_JSON}</pre>
        </div>

        <div className="setup-panel setup-panel--rest">
          <div className="setup-panel-head">
            <div className="setup-panel-head-main">
              <div className="setup-panel-icon setup-panel-icon--rest">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--green)" strokeWidth="2" strokeLinecap="round" aria-hidden>
                  <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
                </svg>
              </div>
              <div className="min-w-0">
                <h3 className="setup-panel-title">REST API</h3>
                <p className="setup-panel-url">{apiBase}</p>
              </div>
            </div>
            <button type="button" className="setup-copy-btn" onClick={() => copy(apiBase, "url")}>
              {copied === "url" ? "Copied" : "Copy URL"}
            </button>
          </div>
          <div className="setup-endpoint-list">
            {endpoints.map(([m, p, d]) => (
              <div key={p} className="setup-endpoint-row">
                <span className={`setup-method ${m === "POST" ? "setup-method--post" : m === "DELETE" ? "setup-method--delete" : "setup-method--get"}`}>{m}</span>
                <span className="setup-path">{p}</span>
                <span className="setup-endpoint-desc">{d}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="setup-tools-panel">
        <div className="setup-tools-head">
          <h3 className="setup-tools-title">MCP tools</h3>
        </div>
        <div className="setup-tools-grid">
          {tools.map(([name, desc]) => (
            <div key={name} className="setup-tool-tile">
              <div className="setup-tool-name">{name}</div>
              <p className="setup-tool-desc">{desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
