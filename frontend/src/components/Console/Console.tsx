import { useState, useEffect, useCallback } from "react";

const API = "http://localhost:3001";

interface Space {
  space_id: string;
  name: string;
  created_by: string;
  created_at: string;
  member_count: number;
}

interface Member {
  member_id: number;
  name: string;
  role: string;
  api_key: string;
  created_at: string;
}

interface SpaceDetail {
  space_id: string;
  name: string;
  created_by: string;
  created_at: string;
  members: Member[];
  volumes: Array<{ volume_id: string; memory_count: number; agent_count: number }>;
}

interface TokenUsage {
  summary: {
    total_writes: number;
    total_tokens_in: number;
    total_tokens_out: number;
    total_tokens_saved: number;
    unique_agents: number;
    volume_count: number;
  };
  daily: Array<{ day: string; tokens_in: number; tokens_out: number; tokens_saved: number; operations: number }>;
  byAgent: Array<{ agent: string; tokens_in: number; tokens_out: number; tokens_saved: number; operations: number }>;
}

interface Volume {
  volumeId: string;
  memoryCount: number;
  agentCount: number;
  agents: string[];
  latestUpdate: string;
}

export function Console() {
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<SpaceDetail | null>(null);
  const [tokenUsage, setTokenUsage] = useState<TokenUsage | null>(null);
  const [newSpaceName, setNewSpaceName] = useState("");
  const [newMemberName, setNewMemberName] = useState("");
  const [newMemberRole, setNewMemberRole] = useState<"admin" | "member" | "viewer">("member");
  const [showNewSpace, setShowNewSpace] = useState(false);
  const [showAddMember, setShowAddMember] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [view, setView] = useState<"spaces" | "volumes">("spaces");

  const loadSpaces = useCallback(async () => {
    try {
      const res = await fetch(`${API}/spaces`);
      const data = await res.json();
      setSpaces(data.spaces || []);
    } catch { /* */ }
  }, []);

  const loadVolumes = useCallback(async () => {
    try {
      const res = await fetch(`${API}/memory/volumes`);
      const data = await res.json();
      setVolumes(data.volumes || []);
    } catch { /* */ }
  }, []);

  useEffect(() => { loadSpaces(); loadVolumes(); }, [loadSpaces, loadVolumes]);

  const selectSpace = async (spaceId: string) => {
    const [spaceRes, usageRes] = await Promise.all([
      fetch(`${API}/spaces/${spaceId}`).then(r => r.json()),
      fetch(`${API}/spaces/${spaceId}/usage`).then(r => r.json()),
    ]);
    setSelectedSpace(spaceRes);
    setTokenUsage(usageRes);
  };

  const createNewSpace = async () => {
    if (!newSpaceName.trim()) return;
    const res = await fetch(`${API}/spaces`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newSpaceName, created_by: "admin" }),
    });
    const data = await res.json();
    setNewSpaceName("");
    setShowNewSpace(false);
    loadSpaces();
    selectSpace(data.spaceId);
  };

  const addNewMember = async () => {
    if (!newMemberName.trim() || !selectedSpace) return;
    await fetch(`${API}/spaces/${selectedSpace.space_id}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newMemberName, role: newMemberRole }),
    });
    setNewMemberName("");
    setShowAddMember(false);
    selectSpace(selectedSpace.space_id);
  };

  const removeMemberHandler = async (memberId: number) => {
    if (!selectedSpace) return;
    await fetch(`${API}/spaces/${selectedSpace.space_id}/members/${memberId}`, { method: "DELETE" });
    selectSpace(selectedSpace.space_id);
  };

  const copyKey = (key: string) => {
    navigator.clipboard.writeText(key);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const formatNum = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
  const formatDate = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[var(--text-primary)]">Console</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">Manage memory spaces, teams, and API keys</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setView("spaces")}
            className={`px-3 py-1.5 text-xs rounded-lg transition-all ${view === "spaces" ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"}`}
          >
            Spaces
          </button>
          <button
            onClick={() => { setView("volumes"); loadVolumes(); }}
            className={`px-3 py-1.5 text-xs rounded-lg transition-all ${view === "volumes" ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"}`}
          >
            Volumes
          </button>
        </div>
      </div>

      {view === "volumes" && (
        <div className="space-y-3">
          <h2 className="text-sm font-medium text-[var(--text-secondary)]">All Memory Volumes</h2>
          {volumes.length === 0 ? (
            <div className="bg-[var(--bg-card)] rounded-xl p-8 text-center text-[var(--text-muted)] text-sm">No volumes yet — agents will create them on first write</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {volumes.map(v => (
                <div key={v.volumeId} className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border)] hover:border-[var(--accent)] transition-all">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium text-[var(--text-primary)] truncate">{v.volumeId}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">{v.memoryCount} memories</span>
                  </div>
                  <div className="flex items-center gap-3 text-[10px] text-[var(--text-muted)]">
                    <span>{v.agentCount} agents</span>
                    <span>·</span>
                    <span>{v.agents?.slice(0, 3).join(", ")}{v.agents?.length > 3 ? ` +${v.agents.length - 3}` : ""}</span>
                  </div>
                  {v.latestUpdate && (
                    <div className="text-[10px] text-[var(--text-muted)] mt-1">Updated {formatDate(v.latestUpdate)}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {view === "spaces" && (
        <div className="grid grid-cols-12 gap-6">
          {/* Left: Spaces List */}
          <div className="col-span-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-[var(--text-secondary)]">Memory Spaces</h2>
              <button
                onClick={() => setShowNewSpace(!showNewSpace)}
                className="text-[10px] px-2 py-1 rounded-lg bg-[var(--accent)] text-white hover:opacity-90"
              >
                + New
              </button>
            </div>

            {showNewSpace && (
              <div className="bg-[var(--bg-card)] rounded-xl p-3 border border-[var(--accent)] space-y-2">
                <input
                  value={newSpaceName}
                  onChange={e => setNewSpaceName(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && createNewSpace()}
                  placeholder="Space name..."
                  className="w-full bg-[var(--bg-secondary)] text-[var(--text-primary)] px-3 py-2 rounded-lg text-xs border border-[var(--border)] focus:border-[var(--accent)] outline-none"
                  autoFocus
                />
                <div className="flex gap-2">
                  <button onClick={createNewSpace} className="text-[10px] px-3 py-1 rounded-lg bg-[var(--accent)] text-white">Create</button>
                  <button onClick={() => setShowNewSpace(false)} className="text-[10px] px-3 py-1 rounded-lg bg-[var(--bg-secondary)] text-[var(--text-muted)]">Cancel</button>
                </div>
              </div>
            )}

            {spaces.length === 0 && !showNewSpace ? (
              <div className="bg-[var(--bg-card)] rounded-xl p-6 text-center">
                <p className="text-xs text-[var(--text-muted)] mb-3">No spaces yet</p>
                <button onClick={() => setShowNewSpace(true)} className="text-xs text-[var(--accent)] hover:underline">
                  Create your first space
                </button>
              </div>
            ) : (
              spaces.map(s => (
                <button
                  key={s.space_id}
                  onClick={() => selectSpace(s.space_id)}
                  className={`w-full text-left bg-[var(--bg-card)] rounded-xl p-3 border transition-all ${
                    selectedSpace?.space_id === s.space_id ? "border-[var(--accent)] glow-accent" : "border-[var(--border)] hover:border-[var(--accent)]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-[var(--text-primary)]">{s.name}</span>
                    <span className="text-[10px] text-[var(--text-muted)]">{s.member_count} members</span>
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-1">{s.space_id}</div>
                </button>
              ))
            )}
          </div>

          {/* Right: Space Detail */}
          <div className="col-span-8 space-y-4">
            {!selectedSpace ? (
              <div className="bg-[var(--bg-card)] rounded-xl p-12 text-center border border-[var(--border)]">
                <div className="text-4xl mb-3">🔑</div>
                <p className="text-sm text-[var(--text-muted)]">Select a space to view details</p>
              </div>
            ) : (
              <>
                {/* Token Usage Cards */}
                {tokenUsage && (
                  <div className="grid grid-cols-4 gap-3">
                    {[
                      { label: "Tokens In", value: tokenUsage.summary.total_tokens_in, color: "var(--blue)" },
                      { label: "Tokens Out", value: tokenUsage.summary.total_tokens_out, color: "var(--green)" },
                      { label: "Tokens Saved", value: tokenUsage.summary.total_tokens_saved, color: "var(--accent)" },
                      { label: "Operations", value: tokenUsage.summary.total_writes, color: "var(--orange)" },
                    ].map(card => (
                      <div key={card.label} className="bg-[var(--bg-card)] rounded-xl p-3 border border-[var(--border)]">
                        <div className="text-[10px] text-[var(--text-muted)]">{card.label}</div>
                        <div className="text-lg font-semibold mt-1" style={{ color: card.color }}>{formatNum(card.value)}</div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Token usage by day mini-chart */}
                {tokenUsage && tokenUsage.daily.length > 0 && (
                  <div className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border)]">
                    <h3 className="text-xs font-medium text-[var(--text-secondary)] mb-3">Daily Token Usage (7d)</h3>
                    <div className="flex items-end gap-1 h-16">
                      {tokenUsage.daily.map((d, i) => {
                        const maxVal = Math.max(...tokenUsage.daily.map(x => Number(x.tokens_in) + Number(x.tokens_saved)));
                        const h = maxVal > 0 ? ((Number(d.tokens_in) + Number(d.tokens_saved)) / maxVal) * 100 : 0;
                        const savedH = maxVal > 0 ? (Number(d.tokens_saved) / maxVal) * 100 : 0;
                        return (
                          <div key={i} className="flex-1 flex flex-col items-center gap-0.5">
                            <div className="w-full flex flex-col items-stretch" style={{ height: "64px" }}>
                              <div className="flex-1" />
                              <div className="rounded-t" style={{ height: `${h}%`, background: "var(--blue)", opacity: 0.3 }} />
                              <div className="rounded-t" style={{ height: `${savedH}%`, background: "var(--green)", marginTop: "-" + savedH + "%" }} />
                            </div>
                            <span className="text-[8px] text-[var(--text-muted)]">{formatDate(d.day)}</span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex gap-4 mt-2 text-[9px] text-[var(--text-muted)]">
                      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm" style={{ background: "var(--blue)", opacity: 0.3 }} /> Used</span>
                      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm" style={{ background: "var(--green)" }} /> Saved</span>
                    </div>
                  </div>
                )}

                {/* Members */}
                <div className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border)]">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-medium text-[var(--text-secondary)]">Team Members</h3>
                    <button onClick={() => setShowAddMember(!showAddMember)} className="text-[10px] px-2 py-1 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition-all">
                      + Add
                    </button>
                  </div>

                  {showAddMember && (
                    <div className="flex gap-2 mb-3">
                      <input
                        value={newMemberName}
                        onChange={e => setNewMemberName(e.target.value)}
                        onKeyDown={e => e.key === "Enter" && addNewMember()}
                        placeholder="Name..."
                        className="flex-1 bg-[var(--bg-secondary)] text-[var(--text-primary)] px-3 py-1.5 rounded-lg text-xs border border-[var(--border)] outline-none"
                        autoFocus
                      />
                      <select
                        value={newMemberRole}
                        onChange={e => setNewMemberRole(e.target.value as any)}
                        className="bg-[var(--bg-secondary)] text-[var(--text-primary)] px-2 py-1.5 rounded-lg text-xs border border-[var(--border)] outline-none"
                      >
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                        <option value="viewer">Viewer</option>
                      </select>
                      <button onClick={addNewMember} className="text-[10px] px-3 py-1.5 rounded-lg bg-[var(--accent)] text-white">Add</button>
                    </div>
                  )}

                  <div className="space-y-2">
                    {selectedSpace.members?.map(m => (
                      <div key={m.member_id} className="flex items-center justify-between py-2 px-3 rounded-lg bg-[var(--bg-secondary)]">
                        <div className="flex items-center gap-3">
                          <div className="w-7 h-7 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white text-[10px] font-bold">
                            {m.name.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="text-xs font-medium text-[var(--text-primary)]">{m.name}</div>
                            <div className="text-[10px] text-[var(--text-muted)]">{m.role}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => copyKey(m.api_key)}
                            className="text-[10px] px-2 py-1 rounded bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--accent)] transition-all font-mono"
                            title="Click to copy API key"
                          >
                            {copiedKey === m.api_key ? "✓ copied" : `${m.api_key.slice(0, 8)}...`}
                          </button>
                          {m.role !== "admin" && (
                            <button
                              onClick={() => removeMemberHandler(m.member_id)}
                              className="text-[10px] px-1.5 py-1 rounded text-[var(--red)] hover:bg-[var(--red-soft)] transition-all"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Usage by Agent */}
                {tokenUsage && tokenUsage.byAgent.length > 0 && (
                  <div className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border)]">
                    <h3 className="text-xs font-medium text-[var(--text-secondary)] mb-3">Token Usage by Agent</h3>
                    <div className="space-y-2">
                      {tokenUsage.byAgent.map(a => {
                        const total = Number(a.tokens_in) + Number(a.tokens_saved);
                        const maxTotal = Math.max(...tokenUsage.byAgent.map(x => Number(x.tokens_in) + Number(x.tokens_saved)));
                        const pct = maxTotal > 0 ? (total / maxTotal) * 100 : 0;
                        return (
                          <div key={a.agent} className="space-y-1">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="text-[var(--text-primary)] font-medium">{a.agent}</span>
                              <span className="text-[var(--text-muted)]">{formatNum(Number(a.tokens_in))} in · {formatNum(Number(a.tokens_saved))} saved · {a.operations} ops</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
                              <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-500" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Linked Volumes */}
                {selectedSpace.volumes && selectedSpace.volumes.length > 0 && (
                  <div className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border)]">
                    <h3 className="text-xs font-medium text-[var(--text-secondary)] mb-3">Linked Volumes</h3>
                    <div className="grid grid-cols-2 gap-2">
                      {selectedSpace.volumes.map(v => (
                        <div key={v.volume_id} className="px-3 py-2 rounded-lg bg-[var(--bg-secondary)] text-xs">
                          <div className="font-medium text-[var(--text-primary)]">{v.volume_id}</div>
                          <div className="text-[10px] text-[var(--text-muted)]">{v.memory_count} memories · {v.agent_count} agents</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
