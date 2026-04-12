import { useState, useEffect, useCallback, useRef, type ReactNode } from "react";
import { apiFetch } from "./lib/api";

// Types
type Page = "overview" | "volumes" | "spaces" | "keys" | "playground";

interface Space { space_id: string; name: string; created_by: string; created_at: string; member_count: number; }
interface Volume { volumeId: string; memoryCount: number; agentCount: number; agents: string[]; latestUpdate: string; }
interface Member { member_id: number; name: string; role: string; api_key: string; created_at: string; }
interface SpaceDetail { space_id: string; name: string; created_by: string; members: Member[]; volumes: Array<{ volume_id: string; memory_count: number; agent_count: number }>; }
interface TokenUsage { summary: { total_writes: number; total_tokens_in: number; total_tokens_out: number; total_tokens_saved: number; unique_agents: number; volume_count: number; }; daily: Array<{ day: string; tokens_in: number; tokens_out: number; tokens_saved: number; operations: number }>; byAgent: Array<{ agent: string; tokens_in: number; tokens_out: number; tokens_saved: number; operations: number }>; }

const fmt = (n: number) => { if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M"; if (n >= 1_000) return (n / 1_000).toFixed(1) + "k"; return String(n); };
const fmtDate = (d: string) => { if (!d) return "—"; return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };

// ─── Icons ────────────────────────────────────────────
const I = {
  grid: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>,
  box: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><path d="M3.27 6.96L12 12.01l8.73-5.05"/><path d="M12 22.08V12"/></svg>,
  users: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></svg>,
  key: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 11-7.778 7.778 5.5 5.5 0 017.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>,
  term: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><polyline points="4 16 8 12 4 8"/><line x1="11" y1="16" x2="20" y2="16"/></svg>,
  doc: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6"/></svg>,
  ext: <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>,
  search: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-3.5-3.5"/></svg>,
  arrowUpRight: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><path d="M7 17L17 7M7 7h10v10"/></svg>,
};

function SidebarSearch() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="sidebar-search-shell px-3 pb-2">
      <label className="sr-only" htmlFor="sidebar-search">
        Search navigation
      </label>
      <div className="sidebar-search-field">
        <span className="flex shrink-0 text-[#5a5a5a]" aria-hidden>
          {I.search}
        </span>
        <input
          id="sidebar-search"
          ref={ref}
          type="search"
          placeholder="Search"
          autoComplete="off"
          className="sidebar-search-native"
        />
        <kbd className="sidebar-search-kbd" title="Focus search">
          ⌘K
        </kbd>
      </div>
    </div>
  );
}

// ─── App ──────────────────────────────────────────────
export default function App() {
  const [page, setPage] = useState<Page>("overview");
  return (
    <div className="flex h-screen min-h-0 gap-4 overflow-hidden bg-[var(--bg-primary)] px-4 py-3 text-[var(--text-primary)]">
      {/* Sidebar */}
      <aside className="sidebar-surface flex w-[16rem] shrink-0 flex-col rounded-xl border border-[var(--border)]">
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 pb-4 pt-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br from-[#2d2d2d] to-[#141414] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] ring-1 ring-white/[0.06]">
            <span className="text-[13px] font-bold leading-none tracking-tight text-white">R</span>
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[15px] font-semibold tracking-[-0.04em] text-white">reductoken</div>
            <div className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-[#5c5c5c]">Memory layer</div>
          </div>
        </div>
        <SidebarSearch />
        <nav className="flex-1 overflow-y-auto px-2 pb-5 pt-3" aria-label="Main navigation">
          <div className="sidebar-nav-group">
            <SectionLabel text="Analytics" />
            <div className="mt-1 space-y-px">
              <NavItem icon={I.grid} label="Overview" active={page === "overview"} onClick={() => setPage("overview")} />
            </div>
          </div>
          <div className="sidebar-nav-group">
            <SectionLabel text="Data" />
            <div className="mt-1 space-y-px">
              <NavItem icon={I.box} label="Volumes" active={page === "volumes"} onClick={() => setPage("volumes")} />
              <NavItem icon={I.users} label="Memory Spaces" active={page === "spaces"} onClick={() => setPage("spaces")} />
            </div>
          </div>
          <div className="sidebar-nav-group">
            <SectionLabel text="Developer" />
            <div className="mt-1 space-y-px">
              <NavItem icon={I.key} label="API Keys" active={page === "keys"} onClick={() => setPage("keys")} />
              <NavItem icon={I.term} label="Playground" active={page === "playground"} onClick={() => setPage("playground")} />
            </div>
          </div>
        </nav>
        <div className="mt-auto border-t border-[var(--border)] px-4 py-2.5">
          <div className="text-[10px] font-medium tracking-wide text-[#525252]">v2.0.0</div>
        </div>
      </aside>
      {/* Main */}
      <main className="app-main-bg flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border)]">
        <header className="header-bar h-12 shrink-0 z-20 flex items-center justify-between px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[13px] font-medium text-white">Default workspace</span>
            <span className="shrink-0 rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Free</span>
          </div>
          <div className="flex items-center gap-5">
            <a href="https://github.com/akuma496/Reductoken" target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)] transition-colors hover:text-white">Docs</a>
            <a href="https://github.com/akuma496/Reductoken/issues" target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)] transition-colors hover:text-white">Support</a>
            <StatusDot />
            <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] bg-[#2a2a2a] text-[10px] font-semibold text-white">RT</div>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1360px] px-6 py-8 lg:px-10 lg:py-10">
            {page==="overview"&&<OverviewPage onNavigate={setPage} />}
            {page==="volumes"&&<VolumesPage />}
            {page==="spaces"&&<SpacesPage />}
            {page==="keys"&&<ApiKeysPage />}
            {page==="playground"&&<PlaygroundPage />}
          </div>
        </div>
      </main>
    </div>
  );
}

function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-toolbar mb-8">
      <div className="min-w-0 space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight text-white">{title}</h1>
        {description != null && description !== "" && <div className="max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">{description}</div>}
      </div>
      {actions != null ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

function SectionLabel({ text }: { text: string }) {
  return <div className="sidebar-section-label">{text}</div>;
}
function NavItem({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} data-active={active} className="sidebar-nav-item">
      <span className="sidebar-nav-icon" aria-hidden>
        {icon}
      </span>
      <span>{label}</span>
    </button>
  );
}
function StatusDot() {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    fetch("http://localhost:3001/health")
      .then((r) => {
        if (r.ok) setOk(true);
      })
      .catch(() => setOk(false));
  }, []);
  return (
    <div className={`hidden items-center gap-1.5 text-[11px] font-medium sm:flex ${ok ? "text-[var(--text-secondary)]" : "text-[var(--red)]"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-[var(--green)]" : "bg-[var(--red)]"}`} />
      {ok ? "Live" : "Offline"}
    </div>
  );
}
function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="metric-card">
      <div className="relative z-[1] text-xs font-medium text-[var(--text-secondary)]">{label}</div>
      <div className="relative z-[1] mt-2 text-2xl font-semibold tabular-nums tracking-tight text-white">{typeof value === "number" ? fmt(value) : value}</div>
    </div>
  );
}
function MiniStat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="surface-card p-4">
      <div className="text-[11px] font-medium text-[var(--text-secondary)]">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums tracking-tight" style={{ color }}>
        {fmt(value)}
      </div>
    </div>
  );
}
function Empty({msg,sub}:{msg:string;sub?:string}) { return <div className="surface-card p-12 text-center"><div className="text-sm font-medium text-[var(--text-secondary)]">{msg}</div>{sub&&<div className="text-[12px] text-[var(--text-muted)] mt-2 max-w-xs mx-auto leading-relaxed">{sub}</div>}</div>; }
function Loading() {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-28">
      <div className="flex gap-1.5" aria-hidden>
        <span className="loading-dot h-2 w-2 rounded-full bg-[var(--text-muted)]" />
        <span className="loading-dot h-2 w-2 rounded-full bg-[var(--text-muted)]" />
        <span className="loading-dot h-2 w-2 rounded-full bg-[var(--text-muted)]" />
      </div>
      <div className="text-xs font-medium text-[var(--text-muted)]">Loading</div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// OVERVIEW
// ═══════════════════════════════════════════════════════
function OverviewPage({ onNavigate }: { onNavigate: (p: Page) => void }) {
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<"1d" | "7d" | "30d" | "all">("all");
  useEffect(() => {
    Promise.all([apiFetch("/memory/volumes"), fetch("http://localhost:3001/spaces").then((r) => r.json())])
      .then(([v, s]) => {
        setVolumes(v.volumes || []);
        setSpaces(s.spaces || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);
  if (loading) return <Loading />;
  const totalMem = volumes.reduce((s, v) => s + v.memoryCount, 0);
  const totalAg = new Set(volumes.flatMap((v) => v.agents || [])).size;
  const explore: Array<{ icon: string; title: string; desc: string; onClick?: () => void; href?: string }> = [
    { icon: "⚡", title: "Quick Setup", desc: "Configure your workspace", onClick: () => onNavigate("keys") },
    { icon: "▶", title: "Live Demo", desc: "See reductoken in action", onClick: () => onNavigate("playground") },
    { icon: "⌨", title: "Playground", desc: "Test the API interactively", onClick: () => onNavigate("playground") },
    { icon: "📖", title: "Documentation", desc: "Read the full API reference", href: "https://github.com/akuma496/Reductoken" },
  ];
  return (
    <div>
      <div className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-white">Overview</h1>
        <div className="segmented" role="group" aria-label="Time range">
          {(["1d", "7d", "30d", "all"] as const).map((r) => (
            <button key={r} type="button" data-active={range === r} onClick={() => setRange(r)}>
              {r === "all" ? "All" : r}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-12 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Memories" value={totalMem} />
        <Stat label="Volumes" value={volumes.length} />
        <Stat label="Agents" value={totalAg} />
        <Stat label="Spaces" value={spaces.length} />
        <Stat label="Tokens Saved" value={0} />
      </div>
      <h2 className="mb-4 text-xl font-semibold tracking-tight text-white">Explore the Platform</h2>
      <div className="mb-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {explore.map((item) => {
          const body = (
            <>
              <span className="absolute right-4 top-4 text-[var(--text-muted)] transition-colors group-hover:text-white">{I.arrowUpRight}</span>
              <div className="mb-4 text-2xl" aria-hidden>
                {item.icon}
              </div>
              <div className="text-[15px] font-semibold text-white">{item.title}</div>
              <div className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{item.desc}</div>
            </>
          );
          const cls = "explore-card group relative block w-full cursor-pointer";
          return item.href ? (
            <a key={item.title} href={item.href} target="_blank" rel="noopener noreferrer" className={cls}>
              {body}
            </a>
          ) : (
            <button key={item.title} type="button" onClick={item.onClick} className={cls}>
              {body}
            </button>
          );
        })}
      </div>
      {volumes.length > 0 ? (
        <>
          <h2 className="mb-4 text-xl font-semibold tracking-tight text-white">Recent volumes</h2>
          <div className="surface-table-wrap">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[#161616]">
                  <th className="px-5 py-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Volume</th>
                  <th className="px-5 py-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Memories</th>
                  <th className="px-5 py-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Agents</th>
                  <th className="px-5 py-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Last updated</th>
                </tr>
              </thead>
              <tbody>
                {volumes.slice(0, 8).map((v) => (
                  <tr key={v.volumeId} className="border-b border-[var(--border)] transition-colors last:border-0 hover:bg-[#222]">
                    <td className="px-5 py-3.5 font-medium text-white">{v.volumeId}</td>
                    <td className="px-5 py-3.5 tabular-nums text-[var(--text-secondary)]">{v.memoryCount}</td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap gap-1.5">
                        {(v.agents || []).slice(0, 3).map((a) => (
                          <span key={a} className="rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                            {a}
                          </span>
                        ))}
                        {(v.agents || []).length > 3 && <span className="text-[11px] text-[var(--text-muted)]">+{v.agents.length - 3}</span>}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-[var(--text-muted)]">{fmtDate(v.latestUpdate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// VOLUMES
// ═══════════════════════════════════════════════════════
function VolumesPage() {
  const [volumes,setVolumes]=useState<Volume[]>([]);const [loading,setLoading]=useState(true);const [search,setSearch]=useState("");
  useEffect(()=>{apiFetch("/memory/volumes").then(d=>setVolumes(d.volumes||[])).catch(()=>{}).finally(()=>setLoading(false))},[]);
  const filtered=volumes.filter(v=>v.volumeId.toLowerCase().includes(search.toLowerCase())||(v.agents||[]).some(a=>a.toLowerCase().includes(search.toLowerCase())));
  if(loading) return <Loading/>;
  return (
    <div className="space-y-6">
      <PageHeader title="Volumes" description={`${volumes.length} memory volume${volumes.length === 1 ? "" : "s"} in this workspace.`} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <span className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">Directory</span>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by volume or agent…" className="surface-input text-[var(--text-primary)] px-4 py-2.5 text-[13px] w-full sm:w-72 placeholder:text-[var(--text-muted)]"/>
      </div>
      {filtered.length===0?<Empty msg="No volumes found" sub="Agents create volumes on first write"/>:
      <div className="surface-table-wrap"><table className="w-full text-[13px]"><thead><tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/35"><th className="text-left px-5 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Volume ID</th><th className="text-left px-5 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Memories</th><th className="text-left px-5 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Agents</th><th className="text-left px-5 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Last updated</th></tr></thead>
      <tbody>{filtered.map(v=><tr key={v.volumeId} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--bg-card-hover)]/80 transition-colors duration-150"><td className="px-5 py-3.5 font-medium text-[var(--text-primary)]">{v.volumeId}</td><td className="px-5 py-3.5"><span className="rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] font-semibold tabular-nums text-white">{v.memoryCount}</span></td><td className="px-5 py-3.5"><div className="flex gap-1.5 flex-wrap">{(v.agents||[]).slice(0,4).map(a=><span key={a} className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] text-[var(--text-secondary)] text-[11px] font-medium border border-[var(--border)]">{a}</span>)}{(v.agents||[]).length>4&&<span className="text-[var(--text-muted)] text-[11px]">+{v.agents.length-4}</span>}</div></td><td className="px-5 py-3.5 text-[var(--text-muted)]">{fmtDate(v.latestUpdate)}</td></tr>)}</tbody></table></div>}
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// SPACES
// ═══════════════════════════════════════════════════════
function SpacesPage() {
  const [spaces,setSpaces]=useState<Space[]>([]);const [sel,setSel]=useState<SpaceDetail|null>(null);const [usage,setUsage]=useState<TokenUsage|null>(null);
  const [loading,setLoading]=useState(true);const [showNew,setShowNew]=useState(false);const [newName,setNewName]=useState("");
  const [showAdd,setShowAdd]=useState(false);const [mName,setMName]=useState("");const [mRole,setMRole]=useState<"admin"|"member"|"viewer">("member");const [copied,setCopied]=useState<string|null>(null);

  const load=useCallback(async()=>{try{const d=await fetch("http://localhost:3001/spaces").then(r=>r.json());setSpaces(d.spaces||[])}catch{}setLoading(false)},[]);
  useEffect(()=>{load()},[load]);

  const pick=async(id:string)=>{const [d,u]=await Promise.all([fetch(`http://localhost:3001/spaces/${id}`).then(r=>r.json()),fetch(`http://localhost:3001/spaces/${id}/usage`).then(r=>r.json())]);setSel(d);setUsage(u)};
  const create=async()=>{if(!newName.trim())return;const r=await fetch("http://localhost:3001/spaces",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:newName,created_by:"admin"})});const d=await r.json();setNewName("");setShowNew(false);load();pick(d.spaceId)};
  const addM=async()=>{if(!mName.trim()||!sel)return;await fetch(`http://localhost:3001/spaces/${sel.space_id}/members`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:mName,role:mRole})});setMName("");setShowAdd(false);pick(sel.space_id)};
  const rmM=async(id:number)=>{if(!sel)return;await fetch(`http://localhost:3001/spaces/${sel.space_id}/members/${id}`,{method:"DELETE"});pick(sel.space_id)};
  const cp=(k:string)=>{navigator.clipboard.writeText(k);setCopied(k);setTimeout(()=>setCopied(null),2000)};

  if(loading) return <Loading/>;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Memory spaces"
        description="Isolated environments with team access, API keys, and usage metrics."
        actions={<button type="button" onClick={()=>setShowNew(true)} className="rounded-[var(--radius-md)] bg-white px-4 py-2.5 text-[13px] font-semibold text-black transition-colors hover:bg-neutral-200">+ New space</button>}
      />

      {showNew&&<div className="surface-card space-y-4 p-5"><input value={newName} onChange={e=>setNewName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&create()} placeholder="Space name…" className="surface-input w-full px-4 py-2.5 text-[13px] text-white" autoFocus/><div className="flex gap-2"><button type="button" onClick={create} className="rounded-[var(--radius-md)] bg-white px-4 py-2 text-[13px] font-semibold text-black transition-colors hover:bg-neutral-200">Create</button><button type="button" onClick={()=>setShowNew(false)} className="rounded-[var(--radius-md)] border border-[var(--border)] bg-transparent px-4 py-2 text-[13px] font-medium text-[var(--text-muted)] transition-colors hover:bg-white/5 hover:text-white">Cancel</button></div></div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-2">
          {spaces.length===0&&!showNew?<Empty msg="No spaces yet" sub="Create your first memory space"/>:
          spaces.map(s=><button type="button" key={s.space_id} onClick={()=>pick(s.space_id)} className={`w-full rounded-[var(--radius-lg)] border p-4 text-left transition-colors duration-150 ${sel?.space_id===s.space_id?"border-[var(--border)] bg-[var(--nav-active-bg)]":"surface-card hover:border-[#404040]"}`}><div className="flex items-center justify-between gap-2"><span className="text-[13px] font-semibold tracking-tight text-white">{s.name}</span><span className="shrink-0 text-[11px] font-medium text-[var(--text-muted)]">{s.member_count} members</span></div><div className="mt-2 truncate font-mono text-[11px] text-[var(--text-muted)]">{s.space_id}</div></button>)}
        </div>
        <div className="lg:col-span-8 space-y-5">
          {!sel?<Empty msg="Select a space" sub="Choose from the list to view details"/>:<>
            {usage&&<div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><MiniStat label="Tokens in" value={Number(usage.summary.total_tokens_in)} color="#60a5fa"/><MiniStat label="Tokens out" value={Number(usage.summary.total_tokens_out)} color="#4ade80"/><MiniStat label="Tokens saved" value={Number(usage.summary.total_tokens_saved)} color="#a78bfa"/><MiniStat label="Operations" value={Number(usage.summary.total_writes)} color="#fb923c"/></div>}
            <div className="surface-card p-5">
              <div className="mb-4 flex items-center justify-between"><h3 className="text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">Team members</h3><button type="button" onClick={()=>setShowAdd(!showAdd)} className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-input)] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#2a2a2a]">+ Add</button></div>
              {showAdd&&<div className="mb-4 flex flex-wrap gap-2"><input value={mName} onChange={e=>setMName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addM()} placeholder="Name…" className="surface-input min-w-[8rem] flex-1 px-3 py-2 text-[13px] text-white" autoFocus/><select value={mRole} onChange={e=>setMRole(e.target.value as any)} className="surface-input px-3 py-2 text-[13px] text-white"><option value="admin">Admin</option><option value="member">Member</option><option value="viewer">Viewer</option></select><button type="button" onClick={addM} className="rounded-[var(--radius-md)] bg-white px-4 py-2 text-[12px] font-semibold text-black transition-colors hover:bg-neutral-200">Add</button></div>}
              <div className="space-y-1">{(sel.members||[]).map(m=><div key={m.member_id} className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] px-3 py-2.5 transition-colors duration-150 hover:bg-[#1a1a1a]"><div className="flex min-w-0 items-center gap-3"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[#2a2a2a] text-[11px] font-bold text-white">{m.name.charAt(0).toUpperCase()}</div><div className="min-w-0"><div className="truncate text-[13px] font-semibold text-white">{m.name}</div><div className="text-[11px] capitalize text-[var(--text-muted)]">{m.role}</div></div></div><div className="flex shrink-0 items-center gap-2"><button type="button" onClick={()=>cp(m.api_key)} className="max-w-[9rem] truncate rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-muted)] transition-colors hover:border-[#525252] hover:text-white">{copied===m.api_key?"✓ Copied":`${m.api_key.slice(0,12)}…`}</button>{m.role!=="admin"&&<button type="button" onClick={()=>rmM(m.member_id)} className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[13px] leading-none text-[var(--text-muted)] transition-colors hover:bg-[var(--red-soft)] hover:text-[var(--red)]">×</button>}</div></div>)}</div>
            </div>
            {usage&&usage.byAgent.length>0&&<div className="surface-card p-5"><h3 className="mb-4 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">Usage by agent</h3><div className="space-y-3">{usage.byAgent.map(a=>{const t=Number(a.tokens_in)+Number(a.tokens_saved);const mx=Math.max(...usage.byAgent.map(x=>Number(x.tokens_in)+Number(x.tokens_saved)));const p=mx>0?(t/mx)*100:0;return<div key={a.agent} className="space-y-2"><div className="flex items-center justify-between gap-2 text-[11px]"><span className="truncate font-semibold text-white">{a.agent}</span><span className="shrink-0 tabular-nums text-[var(--text-muted)]">{fmt(Number(a.tokens_in))} in · {fmt(Number(a.tokens_saved))} saved</span></div><div className="h-1.5 overflow-hidden rounded-full border border-[var(--border)] bg-[var(--bg-input)]"><div className="h-full rounded-full bg-neutral-500" style={{width:`${p}%`}}/></div></div>})}</div></div>}
          </>}
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// API KEYS
// ═══════════════════════════════════════════════════════
function ApiKeysPage() {
  const [allKeys,setAllKeys]=useState<Array<{name:string;key:string;role:string;space:string}>>([]);const [loading,setLoading]=useState(true);const [copied,setCopied]=useState<string|null>(null);
  useEffect(()=>{(async()=>{try{const sr=await fetch("http://localhost:3001/spaces").then(r=>r.json());const keys:typeof allKeys=[];for(const s of sr.spaces||[]){const d=await fetch(`http://localhost:3001/spaces/${s.space_id}`).then(r=>r.json());for(const m of d.members||[])keys.push({name:m.name,key:m.api_key,role:m.role,space:s.name})}setAllKeys(keys)}catch{}setLoading(false)})()},[]);
  const cp=(k:string)=>{navigator.clipboard.writeText(k);setCopied(k);setTimeout(()=>setCopied(null),2000)};
  if(loading) return <Loading/>;
  return (
    <div className="space-y-6">
      <PageHeader title="API keys" description="MCP configuration, REST endpoints, and credentials issued to space members." />
      <div className="surface-card p-5">
        <h3 className="text-[13px] font-semibold text-[var(--text-secondary)] tracking-tight mb-1">MCP server configuration</h3>
        <p className="text-[12px] text-[var(--text-muted)] mb-4 leading-relaxed">Add to Claude Desktop or <code className="text-[var(--text-secondary)]">.mcp.json</code></p>
        <pre className="bg-[var(--bg-secondary)] rounded-[var(--radius-md)] p-4 text-[11px] text-[var(--text-secondary)] overflow-x-auto font-mono border border-[var(--border)] leading-relaxed">{`{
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
}`}</pre>
      </div>
      <div className="surface-card p-5"><h3 className="text-[13px] font-semibold text-[var(--text-secondary)] tracking-tight mb-1">REST API</h3><p className="text-[12px] text-[var(--text-muted)] mb-4">Base URL: <code className="font-mono text-[13px] text-neutral-300">http://localhost:3001</code></p>
        <div className="space-y-0.5 text-[12px]">{[["POST","/context","Get compressed context"],["POST","/memory/write","Write a memory"],["POST","/memory/recall","Hybrid search + rerank"],["POST","/memory/decide","Log a decision"],["GET","/memory/volumes","List volumes"]].map(([m,p,d])=><div key={p} className="flex items-center gap-3 py-2 px-3 rounded-[var(--radius-md)] hover:bg-[var(--bg-secondary)]/80 transition-colors duration-150"><span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md shrink-0 ${m==="POST"?"bg-[var(--green-soft)] text-[var(--green)]":"bg-[var(--blue-soft)] text-[var(--blue)]"}`}>{m}</span><span className="font-mono text-[var(--text-primary)] text-[11px]">{p}</span><span className="text-[var(--text-muted)] ml-auto text-right leading-snug pl-2">{d}</span></div>)}</div>
      </div>
      {allKeys.length>0?<div className="surface-table-wrap"><div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/25"><h3 className="text-[13px] font-semibold text-[var(--text-secondary)] tracking-tight">Active keys ({allKeys.length})</h3></div>
        <table className="w-full text-[13px]"><thead><tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/35"><th className="text-left px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Name</th><th className="text-left px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Space</th><th className="text-left px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Role</th><th className="text-left px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Key</th></tr></thead>
        <tbody>{allKeys.map((k,i)=><tr key={i} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--bg-card-hover)]/80 transition-colors duration-150"><td className="px-5 py-3 text-[var(--text-primary)] font-semibold">{k.name}</td><td className="px-5 py-3 text-[var(--text-secondary)]">{k.space}</td><td className="px-5 py-3"><span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${k.role==="admin"?"bg-white/10 text-white":"border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)]"}`}>{k.role}</span></td><td className="px-5 py-3"><button type="button" onClick={()=>cp(k.key)} className="text-left font-mono text-[11px] text-[var(--text-muted)] transition-colors hover:text-white">{copied===k.key?"✓ Copied":`${k.key.slice(0,16)}…`}</button></td></tr>)}</tbody></table></div>
      :<Empty msg="No API keys yet" sub="Create a memory space to generate keys"/>}
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// PLAYGROUND
// ═══════════════════════════════════════════════════════
function PlaygroundPage() {
  const [ep,setEp]=useState<"context"|"write"|"recall">("context");const [vol,setVol]=useState("my-project");const [input,setInput]=useState("");const [agent,setAgent]=useState("playground");const [format,setFormat]=useState<"json"|"toon">("json");const [resp,setResp]=useState("");const [busy,setBusy]=useState(false);const [ms,setMs]=useState<number|null>(null);

  const run=async()=>{setBusy(true);setResp("");const t=Date.now();try{let body:any,path:string;
    if(ep==="context"){path="/context";body={task:input||"What has been done?",volume_id:vol,role:agent,format}}
    else if(ep==="write"){path="/memory/write";body={content:input,volume_id:vol,agent}}
    else{path="/memory/recall";body={query:input,volume_id:vol,limit:5,reranked:true}}
    const r=await apiFetch(path,{method:"POST",body:JSON.stringify(body)});setMs(Date.now()-t);setResp(JSON.stringify(r,null,2))}catch(e:any){setMs(Date.now()-t);setResp("Error: "+e.message)}setBusy(false)};

  return (
    <div className="space-y-6">
      <PageHeader title="Playground" description="Send authenticated requests and inspect JSON responses side by side." />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="surface-card p-5 space-y-4">
          <h3 className="text-[13px] font-semibold text-[var(--text-secondary)] tracking-tight">Request</h3>
          <div className="flex flex-wrap gap-1 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-sidebar)] p-1">{(["context","write","recall"] as const).map(e=><button type="button" key={e} onClick={()=>setEp(e)} className={`rounded-[6px] px-3 py-2 text-[11px] font-semibold transition-colors duration-150 ${ep===e?"bg-white text-black":"text-[var(--text-muted)] hover:text-white"}`}>{e==="context"?"get_context":e}</button>)}</div>
          <div className="space-y-3">
            <div><label className="text-[11px] font-medium text-[var(--text-muted)] block mb-1.5">Volume ID</label><input value={vol} onChange={e=>setVol(e.target.value)} className="w-full surface-input text-[var(--text-primary)] px-3 py-2 text-[13px]"/></div>
            <div><label className="text-[11px] font-medium text-[var(--text-muted)] block mb-1.5">Agent</label><input value={agent} onChange={e=>setAgent(e.target.value)} className="w-full surface-input text-[var(--text-primary)] px-3 py-2 text-[13px]"/></div>
            <div><label className="text-[11px] font-medium text-[var(--text-muted)] block mb-1.5">{ep==="context"?"Task":ep==="write"?"Content":"Query"}</label><textarea value={input} onChange={e=>setInput(e.target.value)} rows={4} placeholder={ep==="context"?"What has been built?":ep==="write"?"Memory content…":"Search query…"} className="w-full surface-input text-[var(--text-primary)] px-3 py-2.5 text-[13px] resize-none min-h-[6rem] leading-relaxed"/></div>
            {ep==="context"&&<div className="flex flex-wrap items-center gap-2 pt-1"><span className="text-[11px] font-medium text-[var(--text-muted)]">Format</span><button type="button" onClick={()=>setFormat("json")} className={`rounded-[var(--radius-sm)] px-2.5 py-1 text-[11px] font-semibold transition-colors ${format==="json"?"bg-white/10 text-white":"text-[var(--text-muted)] hover:text-white"}`}>JSON</button><button type="button" onClick={()=>setFormat("toon")} className={`rounded-[var(--radius-sm)] px-2.5 py-1 text-[11px] font-semibold transition-colors ${format==="toon"?"bg-white/10 text-white":"text-[var(--text-muted)] hover:text-white"}`}>TOON</button></div>}
          </div>
          <button type="button" onClick={run} disabled={busy} className="w-full rounded-[var(--radius-md)] bg-white py-2.5 text-[13px] font-semibold text-black transition-colors hover:bg-neutral-200 disabled:pointer-events-none disabled:opacity-40">{busy?"Executing…":"Send request"}</button>
        </div>
        <div className="surface-card p-5 space-y-3 flex flex-col min-h-[22rem]">
          <div className="flex items-center justify-between"><h3 className="text-[13px] font-semibold text-[var(--text-secondary)] tracking-tight">Response</h3>{ms!==null&&<span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">{ms} ms</span>}</div>
          <pre className="flex-1 bg-[var(--bg-secondary)] rounded-[var(--radius-md)] p-4 text-[11px] text-[var(--text-secondary)] overflow-auto font-mono border border-[var(--border)] max-h-[420px] min-h-[280px] leading-relaxed">{resp||"// Response will appear here…"}</pre>
        </div>
      </div>
    </div>
  );
}
