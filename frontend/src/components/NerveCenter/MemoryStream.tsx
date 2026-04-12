import { useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";

interface WsMessage {
  type: string;
  agent?: string;
  content?: string;
  volumeId?: string;
  timestamp?: string;
  [key: string]: unknown;
}

export function MemoryStream({ events }: { events: WsMessage[] }) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [events.length]);

  const iconForType = (type: string) => {
    switch (type) {
      case "memory_added":
        return "💾";
      case "memory_rejected":
        return "🚫";
      case "memory_recalled":
        return "📥";
      default:
        return "📡";
    }
  };

  const colorForType = (type: string) => {
    switch (type) {
      case "memory_added":
        return "border-l-[var(--green)]";
      case "memory_rejected":
        return "border-l-[var(--red)]";
      case "memory_recalled":
        return "border-l-[var(--blue)]";
      default:
        return "border-l-[var(--text-muted)]";
    }
  };

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex flex-col max-h-[400px]">
      <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-3 flex items-center gap-2">
        <span>🧠</span> Memory Stream
      </h3>

      {events.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)] py-8">
          Memories will appear here as agents work...
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-2 scrollbar-thin pr-1">
          <AnimatePresence initial={false}>
            {events.map((ev, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className={`border-l-2 ${colorForType(ev.type)} pl-3 py-1.5`}
              >
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="text-xs">{iconForType(ev.type)}</span>
                  <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                    {ev.agent || "system"}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)] ml-auto font-mono">
                    {ev.timestamp
                      ? new Date(ev.timestamp).toLocaleTimeString()
                      : "now"}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] line-clamp-2">
                  {ev.content || JSON.stringify(ev).slice(0, 120)}
                </p>
              </motion.div>
            ))}
          </AnimatePresence>
          <div ref={bottomRef} />
        </div>
      )}
    </div>
  );
}
