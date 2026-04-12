import { useState } from "react";
import { NerveCenter } from "./components/NerveCenter/NerveCenter";
import { AnalyticsDashboard } from "./components/Analytics/AnalyticsDashboard";
import { useAnalytics } from "./hooks/useAnalytics";

const VOLUME_ID = "hackathon-demo";

export default function App() {
  const [tab, setTab] = useState<"nerve" | "analytics">("nerve");
  const { data: analytics, loading: analyticsLoading, refresh: refreshAnalytics } = useAnalytics(VOLUME_ID);

  return (
    <div className="min-h-screen bg-[var(--bg-primary)]">
      {/* Top Nav */}
      <nav className="border-b border-[var(--border)] px-6">
        <div className="max-w-7xl mx-auto flex items-center gap-6 h-12">
          <div className="flex items-center gap-2 mr-6">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-bold text-xs">R</div>
            <span className="text-sm font-semibold text-[var(--text-primary)]">Reductoken</span>
          </div>
          <button
            onClick={() => setTab("nerve")}
            className={`text-xs font-medium pb-0.5 border-b-2 transition-all ${
              tab === "nerve"
                ? "text-[var(--accent)] border-[var(--accent)]"
                : "text-[var(--text-muted)] border-transparent hover:text-[var(--text-secondary)]"
            }`}
          >
            Nerve Center
          </button>
          <button
            onClick={() => { setTab("analytics"); refreshAnalytics(); }}
            className={`text-xs font-medium pb-0.5 border-b-2 transition-all ${
              tab === "analytics"
                ? "text-[var(--accent)] border-[var(--accent)]"
                : "text-[var(--text-muted)] border-transparent hover:text-[var(--text-secondary)]"
            }`}
          >
            Analytics
          </button>
        </div>
      </nav>

      {/* Content */}
      {tab === "nerve" && <NerveCenter />}
      {tab === "analytics" && (
        <div className="max-w-7xl mx-auto p-6">
          {analyticsLoading && !analytics ? (
            <div className="text-center py-20 text-[var(--text-muted)]">Loading analytics...</div>
          ) : analytics ? (
            <AnalyticsDashboard data={analytics} onRefresh={refreshAnalytics} />
          ) : (
            <div className="text-center py-20 text-[var(--text-muted)]">No data yet — run some tasks first</div>
          )}
        </div>
      )}
    </div>
  );
}
