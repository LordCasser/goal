import { useEffect, useState } from "react";
import { Loader2, MessageCircleQuestion, Square } from "lucide-react";
import { TextShimmer } from "../text-shimmer/TextShimmer";
import styles from "./AgentStatus.module.css";

export type LiveAgentStatusKind = "working" | "needs-input";

export interface AgentStatusProps {
  status: LiveAgentStatusKind;
  label: string;
  startedAt: number | null;
  stopLabel: string;
  openTitle: string;
  onOpen: () => void;
  onStop?: () => void;
  className?: string;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Compact live status pill mounted in Goal's WindowBar while Coach runs in the background
 * or waits on an `ask_user` prompt.
 */
export function AgentStatus({
  status,
  label,
  startedAt,
  stopLabel,
  openTitle,
  onOpen,
  onStop,
  className,
}: AgentStatusProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (startedAt === null) {
      setElapsedMs(0);
      return;
    }
    const update = () => setElapsedMs(Math.max(0, Date.now() - startedAt));
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  return (
    <div
      className={[styles.pill, className].filter(Boolean).join(" ")}
      data-status={status}
      role="status"
      aria-live="polite"
    >
      <button
        type="button"
        className={styles.openButton}
        title={openTitle}
        aria-label={`${openTitle}: ${label}`}
        onClick={onOpen}
      >
        <span className={styles.orb} aria-hidden="true">
          {status === "needs-input" ? (
            <MessageCircleQuestion size={14} strokeWidth={1.75} />
          ) : (
            <Loader2 size={14} strokeWidth={1.75} className={styles.spinner} />
          )}
        </span>
        <span className={styles.label}>
          {status === "working" ? <TextShimmer active>{label}</TextShimmer> : label}
        </span>
        {startedAt !== null && <span className={styles.timer}>{formatClock(elapsedMs)}</span>}
      </button>
      {status === "working" && onStop && (
        <button
          type="button"
          className={styles.stopButton}
          aria-label={stopLabel}
          title={stopLabel}
          onClick={(event) => {
            event.stopPropagation();
            onStop();
          }}
        >
          <Square size={9} strokeWidth={0} fill="currentColor" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
