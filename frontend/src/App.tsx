import { useState, useEffect, useCallback, type ReactNode } from "react";
import { apiFetch } from "./lib/api";

/* ── Types ──────────────────────────────────────────── */
type Page = "overview" | "volumes" | "spaces" | "keys" | "connectors" | "setup";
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
function UsageStat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="usage-stat">
      <div className="usage-stat-label">{label}</div>
      <div className="usage-stat-value" style={{ color }}>{fmt(value)}</div>
    </div>
  );
}
function StatusDot() {
  const [ok, setOk] = useState(false);
  useEffect(() => { fetch("http://localhost:3001/health").then(r => { if (r.ok) setOk(true) }).catch(() => {}) }, []);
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
    { section: "Analytics", items: [{ id: "overview", icon: I.overview, label: "Overview" }] },
    { section: "Data", items: [{ id: "volumes", icon: I.volumes, label: "Volumes" }, { id: "spaces", icon: I.spaces, label: "Spaces" }, { id: "connectors", icon: I.connectors, label: "Connectors" }] },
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
              <span className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[var(--text-3)]">
                Free
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-6">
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
              {page === "volumes" && <VolumesPage />}
              {page === "spaces" && <SpacesPage />}
              {page === "keys" && <ApiKeysPage onNav={setPage} />}
              {page === "connectors" && <ConnectorsPage />}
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
  const [tokensSaved, setTokensSaved] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([apiFetch("/memory/volumes"), apiFetch("/spaces")])
      .then(async ([v, s]) => {
        setVolumes(mapVolumes(Array.isArray(v) ? v : v.volumes || []));
        const sp = s.spaces || [];
        setSpaces(sp);
        let saved = 0;
        for (const x of sp) { try { const u = await apiFetch(`/spaces/${x.space_id}/usage`); saved += Number(u.summary?.total_tokens_saved || 0) } catch {} }
        setTokensSaved(saved);
      }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  if (loading) return <Loading />;
  const totalMem = volumes.reduce((s, v) => s + v.memoryCount, 0);
  const totalAg = new Set(volumes.flatMap(v => v.agents || [])).size;

  const cards: { icon: string; title: string; desc: string; action: (() => void) | string }[] = [
    { icon: "⚡", title: "Quick Setup", desc: "MCP config & API keys", action: () => onNav("keys") },
    { icon: "👥", title: "Spaces", desc: "Team members & access", action: () => onNav("spaces") },
    { icon: "📦", title: "Volumes", desc: "Browse memory namespaces", action: () => onNav("volumes") },
    { icon: "📖", title: "Documentation", desc: "Full API reference", action: "https://github.com/akuma496/Reductoken" },
  ];

  return (
    <div>
      <Header title="Overview" />
      <div className="mb-12 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
        <Stat label="Memories" value={totalMem} />
        <Stat label="Volumes" value={volumes.length} />
        <Stat label="Agents" value={totalAg} />
        <Stat label="Spaces" value={spaces.length} />
        <Stat label="Tokens Saved" value={tokensSaved} />
      </div>

      <h2 className="mb-4 text-base font-bold tracking-tight text-white">Explore</h2>
      <div className="mb-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(c => {
          const inner = <><span className="absolute right-3.5 top-3.5 text-[var(--text-3)] transition-colors group-hover:text-[var(--accent)]">{I.arrow}</span><div className="mb-3 text-xl">{c.icon}</div><div className="text-[14px] font-semibold">{c.title}</div><div className="mt-1 text-[13px] text-[var(--text-2)]">{c.desc}</div></>;
          const cls = "explore group relative block w-full cursor-pointer";
          return typeof c.action === "string"
            ? <a key={c.title} href={c.action} target="_blank" rel="noopener" className={cls}>{inner}</a>
            : <button key={c.title} type="button" onClick={c.action} className={cls}>{inner}</button>;
        })}
      </div>

      {volumes.length > 0 && <>
        <h2 className="mb-4 text-base font-bold tracking-tight text-white">Recent volumes</h2>
        <div className="volume-table-shell">
          <table className="volume-table">
            <thead>
              <tr>
                {["Volume", "Memories", "Agents", "Last updated"].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {volumes.slice(0, 8).map((v) => (
                <tr key={v.volumeId}>
                  <td className="volume-table-id" title={v.volumeId}>
                    <span className="volume-table-id-inner">{v.volumeId}</span>
                  </td>
                  <td className="volume-table-mem">{memoryCountLabel(v.memoryCount)}</td>
                  <td>
                    <div className="flex flex-wrap gap-1.5">
                      {(v.agents || []).slice(0, 3).map((a) => (
                        <span key={a} className="volume-agent-pill">
                          {a}
                        </span>
                      ))}
                      {(v.agents || []).length > 3 && <span className="volume-agent-more">+{v.agents.length - 3}</span>}
                    </div>
                  </td>
                  <td className="text-[12px] text-[var(--text-3)]">{fmtDate(v.latestUpdate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   VOLUMES
   ═══════════════════════════════════════════════════════ */
function VolumesPage() {
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [newId, setNewId] = useState("");
  const [newAgent, setNewAgent] = useState("");
  const [creating, setCreating] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [addAgent, setAddAgent] = useState("");

  const reload = () => apiFetch("/memory/volumes").then(d => setVolumes(mapVolumes(Array.isArray(d) ? d : d.volumes || []))).catch(() => {});
  useEffect(() => { reload().finally(() => setLoading(false)) }, []);

  const createVolume = async () => {
    const vid = newId.trim().toLowerCase().replace(/\s+/g, "-");
    if (!vid) return;
    setCreating(true);
    try {
      await apiFetch("/memory/write", {
        method: "POST",
        body: JSON.stringify({
          content: `Volume "${vid}" initialized.`,
          volume_id: vid,
          agent: newAgent.trim() || "system",
          category: "init",
        }),
      });
      await reload();
      setNewId("");
      setNewAgent("");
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
            <div className="modal-field">
              <label htmlFor="new-volume-id">Volume ID</label>
              <input id="new-volume-id" value={newId} onChange={e => setNewId(e.target.value)} onKeyDown={e => e.key === "Enter" && createVolume()} placeholder="my-project" className="input-field w-full font-mono" autoFocus />
              <p className="modal-field-hint">Lowercase; hyphens ok.</p>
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
  const cp = (k: string) => { navigator.clipboard.writeText(k); setCopied(k); setTimeout(() => setCopied(null), 2000) };

  if (loading) return <Loading />;
  return (
    <>
      <Header title="Spaces">
        <button type="button" onClick={() => setShowNew(true)} className="btn-primary">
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

      <div className="spaces-layout">
        <div className="spaces-list-col">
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
                  <span className="text-[14px] font-semibold text-[var(--text)]">{s.name}</span>
                  <span className="shrink-0 rounded-full border border-[rgba(255,255,255,0.08)] bg-[var(--surface-inset)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-2)]">
                    {s.member_count === 1 ? "1 member" : `${s.member_count} members`}
                  </span>
                </div>
                <div className="mt-2 truncate font-mono text-[11px] leading-none text-[var(--text-3)]">{s.space_id}</div>
              </button>
            ))
          )}
        </div>

        <div className="spaces-detail-col">
          <div className={`space-detail-panel${!sel ? " is-empty" : ""}`}>
            {!sel ? (
              <div className="empty-state max-w-sm px-6 py-12">
                <div className="empty-state-icon text-[1.05rem]">⌁</div>
                <p className="text-base font-semibold text-[var(--text)]">Select a space</p>
                <p className="text-sm leading-relaxed text-[var(--text-3)]">Choose a space from the list to view members, keys, and usage.</p>
              </div>
            ) : (
              <div className="space-detail-scroll">
                {usage && (
                  <section>
                    <div className="space-section-label">Usage</div>
                    <div className="usage-stat-grid">
                      <UsageStat label="Tokens in" value={Number(usage.summary.total_tokens_in)} color="var(--blue)" />
                      <UsageStat label="Tokens out" value={Number(usage.summary.total_tokens_out)} color="var(--green)" />
                      <UsageStat label="Tokens saved" value={Number(usage.summary.total_tokens_saved)} color="var(--accent)" />
                      <UsageStat label="Operations" value={Number(usage.summary.total_writes)} color="var(--orange)" />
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
                  <section className="space-subcard">
                    <h3 className="mb-4 text-[15px] font-semibold tracking-tight text-[var(--text)]">Usage by agent</h3>
                    <div className="space-y-3">
                      {usage.byAgent.map((a) => {
                        const t = Number(a.tokens_in) + Number(a.tokens_saved);
                        const mx = Math.max(...usage.byAgent.map((x) => Number(x.tokens_in) + Number(x.tokens_saved)));
                        const p = mx > 0 ? (t / mx) * 100 : 0;
                        return (
                          <div key={a.agent} className="space-y-1.5">
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="font-semibold text-[var(--text)]">{a.agent}</span>
                              <span className="tabular-nums text-[var(--text-3)]">
                                {fmt(Number(a.tokens_in))} in · {fmt(Number(a.tokens_saved))} saved
                              </span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-[rgba(0,0,0,0.35)]">
                              <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${p}%`, opacity: 0.75 }} />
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
              <div key={k.key} className="api-key-card">
                <div className="api-key-card-body">
                  <div className="api-key-card-name">{k.name}</div>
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
  const [ghConnected, setGhConnected] = useState(false);
  const [ghRepo, setGhRepo] = useState("");
  const [ghVolume, setGhVolume] = useState("");
  const [ghToken, setGhToken] = useState("");
  const [ghDetail, setGhDetail] = useState("");
  const [ghSynced, setGhSynced] = useState<{ type: string; title: string; status: string }[]>([]);
  const [showGH, setShowGH] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState("");

  useEffect(() => { apiFetch("/memory/volumes").then(d => setVolumes(mapVolumes(Array.isArray(d) ? d : d.volumes || []))).catch(() => {}) }, []);

  const connectGH = async () => {
    if (!ghRepo.trim() || !ghVolume.trim() || !ghToken.trim()) return;
    setSyncing(true);
    setSyncError("");
    try {
      const res = await apiFetch("/connectors/github", {
        method: "POST",
        body: JSON.stringify({ token: ghToken, repo: ghRepo, volume_id: ghVolume }),
      });
      setGhConnected(true);
      setGhDetail(`${res.repo} → ${ghVolume} (${res.synced} items)`);
      setGhSynced(res.items || []);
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
   SETUP
   ═══════════════════════════════════════════════════════ */
const SETUP_MCP_JSON = `{
  "mcpServers": {
    "reductoken": {
      "command": "node",
      "args": ["mcp-server/index.js"],
      "env": {
        "REDUCTOKEN_API": "http://localhost:3001",
        "REDUCTOKEN_VOLUME": "your-project"
      }
    }
  }
}`;

const SETUP_API_BASE = "http://localhost:3001";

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

  const endpoints: readonly (readonly ["GET" | "POST", string, string])[] = [
    ["POST", "/context", "Compressed context for agents"],
    ["POST", "/memory/write", "Write a memory"],
    ["POST", "/memory/recall", "Hybrid search + rerank"],
    ["POST", "/memory/decide", "Log a decision"],
    ["GET", "/memory/volumes", "List volumes"],
  ];

  const tools: readonly (readonly [string, string])[] = [
    ["get_context", "Compressed project context for the current task"],
    ["remember", "Write a memory into a volume"],
    ["recall", "Semantic search with optional reranking"],
    ["decide", "Log a decision with reasoning"],
    ["list_volumes", "List memory volumes"],
    ["memory_stats", "Stats for one volume"],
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
                <p className="setup-panel-url">{SETUP_API_BASE}</p>
              </div>
            </div>
            <button type="button" className="setup-copy-btn" onClick={() => copy(SETUP_API_BASE, "url")}>
              {copied === "url" ? "Copied" : "Copy URL"}
            </button>
          </div>
          <div className="setup-endpoint-list">
            {endpoints.map(([m, p, d]) => (
              <div key={p} className="setup-endpoint-row">
                <span className={`setup-method ${m === "POST" ? "setup-method--post" : "setup-method--get"}`}>{m}</span>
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
