import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  CircleAlert,
  ClipboardCheck,
  Clock,
  Layers,
  ListChecks,
  Loader2,
  MessageCircleQuestion,
  Repeat,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  X,
} from "lucide-react";
import { motionTokens } from "../lib/motion-tokens";
import { TextShimmer } from "../text-shimmer/TextShimmer";
import { CopyButton } from "../copy-button/CopyButton";
import styles from "./ToolCall.module.css";

export type ToolCallStatus =
  | "running"
  | "success"
  | "proposed"
  | "confirmed"
  | "rejected"
  | "error";

export interface ToolCallItem {
  id: string;
  name: string;
  title: string;
  runningTitle?: string;
  status: ToolCallStatus;
  input?: Record<string, unknown>;
  output?: unknown;
  summary?: string;
  /** Concise impact/context line shown directly under the title when awaiting confirmation or failed. */
  message?: string;
  /** Uses subtle danger styling on inline confirmation for destructive actions (delete/stop). */
  destructive?: boolean;
  approveLabel?: string;
  denyLabel?: string;
  approveAriaLabel?: string;
  denyAriaLabel?: string;
  decisionDisabled?: boolean;
  decisionPending?: boolean;
  onApprove?: () => void;
  onDeny?: () => void;
  error?: string;
  durationMs?: number;
}

export interface ToolCallLabels {
  usingCount: (count: number) => string;
  usedCount: (count: number) => string;
  input: string;
  output: string;
  copy: string;
  copied: string;
  showMoreLines: (count: number) => string;
  showLess: string;
  statusLabels: Record<ToolCallStatus, string>;
}

const FOLD_LINES = 6;

export function formatToolDuration(ms?: number): string | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return undefined;
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

export function ToolDomainIcon({ name, size = 13 }: { name: string; size?: number }) {
  const props = { size, strokeWidth: 1.75, "aria-hidden": true as const };
  if (name.includes("calendar") || name.includes("day_move") || name.includes("period")) {
    return <Calendar {...props} />;
  }
  if (name.includes("focus_block")) return <Clock {...props} />;
  if (name.includes("reminder")) return <Bell {...props} />;
  if (name.includes("repeat")) return <Repeat {...props} />;
  if (name.includes("settings")) return <SlidersHorizontal {...props} />;
  if (name.includes("trash")) return <Trash2 {...props} />;
  if (name.includes("review")) return <ClipboardCheck {...props} />;
  if (name.includes("issue")) return <AlertTriangle {...props} />;
  if (name.includes("skill") || name.includes("recall")) return <BookOpen {...props} />;
  if (name === "search_tools") return <Search {...props} />;
  if (name === "ask_user") return <MessageCircleQuestion {...props} />;
  if (name.includes("cycle")) return <Layers {...props} />;
  if (name.includes("priorit") || name.includes("breakdown")) return <ListChecks {...props} />;
  if (name.includes("goal") || name.includes("task") || name.includes("pending")) {
    return <Target {...props} />;
  }
  return <Sparkles {...props} />;
}

function StatusGlyph({ status }: { status: ToolCallStatus }) {
  if (status === "running") {
    return <Loader2 size={13} strokeWidth={1.75} className={styles.spinner} aria-hidden="true" />;
  }
  if (status === "success" || status === "confirmed") {
    return <Check size={13} strokeWidth={2} aria-hidden="true" />;
  }
  if (status === "proposed") {
    return <ShieldAlert size={13} strokeWidth={1.75} aria-hidden="true" />;
  }
  if (status === "rejected") {
    return <X size={13} strokeWidth={2} aria-hidden="true" />;
  }
  return <CircleAlert size={13} strokeWidth={1.75} aria-hidden="true" />;
}

function formatInputValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null) return "null";
  return JSON.stringify(value);
}

/** Keeps skill loads readable instead of dumping raw escaped SKILL.md prompt text. */
function formatReadableOutput(
  toolName: string,
  output: unknown,
): { summaryText?: string; rawText: string } {
  if (output === undefined) return { rawText: "" };
  if (typeof output === "string") return { rawText: output };
  if (
    toolName === "load_skill" &&
    output !== null &&
    typeof output === "object" &&
    !Array.isArray(output)
  ) {
    const rec = output as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name : typeof rec.id === "string" ? rec.id : "";
    const desc = typeof rec.description === "string" ? rec.description : "";
    const summaryText = [name, desc].filter(Boolean).join(" · ");
    if (summaryText) {
      return {
        summaryText,
        rawText: typeof rec.content === "string" ? rec.content : JSON.stringify(output, null, 2),
      };
    }
  }
  try {
    return { rawText: JSON.stringify(output, null, 2) };
  } catch {
    return { rawText: String(output) };
  }
}

function ToolCallRow({
  call,
  labels,
  onUserInteract,
}: {
  call: ToolCallItem;
  labels: ToolCallLabels;
  onUserInteract?: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const [open, setOpen] = useState(call.status === "error");
  const [showAllOutput, setShowAllOutput] = useState(false);
  const detailsId = useId();

  const inputEntries = useMemo(
    () => (call.input ? Object.entries(call.input).filter(([, v]) => v !== undefined) : []),
    [call.input],
  );
  const formattedOutput = useMemo(
    () => formatReadableOutput(call.name, call.output),
    [call.name, call.output],
  );
  const outputLines = useMemo(
    () => (formattedOutput.rawText ? formattedOutput.rawText.split("\n") : []),
    [formattedOutput.rawText],
  );
  const foldsOutput = !formattedOutput.summaryText && outputLines.length > FOLD_LINES + 1;
  const visibleOutput =
    foldsOutput && !showAllOutput
      ? outputLines.slice(0, FOLD_LINES).join("\n")
      : formattedOutput.rawText;

  const hasDetails =
    inputEntries.length > 0 || Boolean(formattedOutput.rawText) || Boolean(call.error);
  const isAwaitingApproval =
    call.status === "proposed" && Boolean(call.onApprove || call.onDeny);
  const title = call.status === "running" ? call.runningTitle ?? call.title : call.title;
  const durationText = formatToolDuration(call.durationMs);

  return (
    <div
      className={styles.call}
      data-status={call.status}
      data-awaiting={isAwaitingApproval ? "true" : undefined}
      data-destructive={isAwaitingApproval && call.destructive ? "true" : undefined}
    >
      <button
        type="button"
        className={styles.callRow}
        disabled={!hasDetails}
        aria-expanded={hasDetails ? open : undefined}
        aria-controls={hasDetails ? detailsId : undefined}
        aria-label={`${title} (${labels.statusLabels[call.status]})`}
        onClick={() => {
          if (!hasDetails) return;
          onUserInteract?.();
          setOpen((v) => !v);
        }}
      >
        <span className={styles.callIcon}>
          <ToolDomainIcon name={call.name} size={13} />
        </span>
        <span className={styles.callTitle}>
          {call.status === "running" ? <TextShimmer active>{title}</TextShimmer> : title}
        </span>
        {call.summary && !isAwaitingApproval && (
          <span className={styles.callMeta}>{call.summary}</span>
        )}
        {durationText && !isAwaitingApproval && (
          <span className={styles.duration}>{durationText}</span>
        )}
        <span
          className={styles.statusIcon}
          data-status={call.status}
          data-destructive={isAwaitingApproval && call.destructive ? "true" : undefined}
          title={labels.statusLabels[call.status]}
        >
          <StatusGlyph status={call.status} />
        </span>
        {hasDetails && (
          <ChevronDown
            className={styles.chevron}
            data-open={open ? "true" : undefined}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        )}
      </button>

      {isAwaitingApproval && (
        <div className={styles.approvalInline}>
          {call.message && <p className={styles.approvalNote}>{call.message}</p>}
          <div className={styles.approvalActions}>
            {call.onDeny && (
              <button
                type="button"
                className={styles.denyBtn}
                disabled={call.decisionDisabled || call.decisionPending}
                aria-label={call.denyAriaLabel ?? call.denyLabel}
                onClick={call.onDeny}
              >
                {call.denyLabel ?? "Dismiss"}
              </button>
            )}
            {call.onApprove && (
              <button
                type="button"
                className={styles.approveBtn}
                data-destructive={call.destructive ? "true" : undefined}
                disabled={call.decisionDisabled || call.decisionPending}
                aria-label={call.approveAriaLabel ?? call.approveLabel}
                onClick={call.onApprove}
              >
                {call.decisionPending && (
                  <Loader2 size={11} strokeWidth={2} className={styles.spinner} aria-hidden="true" />
                )}
                <span>{call.approveLabel ?? "Confirm"}</span>
              </button>
            )}
          </div>
        </div>
      )}

      <AnimatePresence initial={false}>
        {open && hasDetails && (
          <motion.div
            key="details"
            id={detailsId}
            className={styles.callDetailsClip}
            initial={reduced ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={
              reduced
                ? undefined
                : {
                    height: 0,
                    opacity: 0,
                    transition: {
                      duration: motionTokens.duration.exit,
                      ease: [...motionTokens.ease.exit],
                    },
                  }
            }
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
          >
            <div className={styles.callDetails}>
              {call.error && <p className={styles.errorLine}>{call.error}</p>}
              {inputEntries.length > 0 && (
                <div className={styles.section}>
                  <div className={styles.sectionHead}>
                    <span className={styles.sectionLabel}>{labels.input}</span>
                    <CopyButton
                      value={JSON.stringify(call.input, null, 2)}
                      label={labels.copy}
                      copiedLabel={labels.copied}
                      iconOnly
                      variant="plain"
                      className={styles.miniCopy}
                    />
                  </div>
                  <dl className={styles.kv}>
                    {inputEntries.map(([k, v]) => (
                      <div key={k} className={styles.kvRow}>
                        <dt className={styles.kvKey}>{k}</dt>
                        <dd className={styles.kvValue}>{formatInputValue(v)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
              {formattedOutput.rawText && (
                <div className={styles.section}>
                  <div className={styles.sectionHead}>
                    <span className={styles.sectionLabel}>{labels.output}</span>
                    <CopyButton
                      value={formattedOutput.rawText}
                      label={labels.copy}
                      copiedLabel={labels.copied}
                      iconOnly
                      variant="plain"
                      className={styles.miniCopy}
                    />
                  </div>
                  {formattedOutput.summaryText ? (
                    <p className={styles.summaryText}>{formattedOutput.summaryText}</p>
                  ) : (
                    <>
                      <pre className={styles.jsonPre}>{visibleOutput}</pre>
                      {foldsOutput && (
                        <button
                          type="button"
                          className={styles.moreButton}
                          onClick={() => setShowAllOutput((v) => !v)}
                        >
                          <ChevronDown
                            size={12}
                            className={styles.chevron}
                            data-open={showAllOutput ? "true" : undefined}
                            aria-hidden="true"
                          />
                          <span>
                            {showAllOutput
                              ? labels.showLess
                              : labels.showMoreLines(outputLines.length - FOLD_LINES)}
                          </span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export interface ToolCallGroupProps {
  calls: ToolCallItem[];
  active?: boolean;
  summaryOverride?: string;
  toggleAriaLabel?: (open: boolean, summary: string) => string;
  regionAriaLabel?: string;
  defaultOpen?: boolean;
  autoCollapse?: boolean;
  labels: ToolCallLabels;
  className?: string;
}

/**
 * Compact collapsible tool call group for one assistant turn: quiet inline header,
 * hairline-divided rows, and flat non-nested Input/Output inspector.
 */
export function ToolCallGroup({
  calls,
  active = false,
  summaryOverride,
  toggleAriaLabel,
  regionAriaLabel,
  defaultOpen,
  autoCollapse = true,
  labels,
  className,
}: ToolCallGroupProps) {
  const reduced = useReducedMotion() ?? false;
  const listId = useId();
  const hasRunning = active || calls.some((c) => c.status === "running");
  const hasError = calls.some((c) => c.status === "error");
  const hasInteractiveApproval = calls.some(
    (c) => c.status === "proposed" && Boolean(c.onApprove || c.onDeny),
  );
  const [open, setOpen] = useState(
    () => (defaultOpen ?? false) || hasRunning || hasError || hasInteractiveApproval,
  );
  const userTouchedRef = useRef(false);
  const wasRunningRef = useRef(hasRunning);

  useEffect(() => {
    if ((hasRunning || hasInteractiveApproval) && !userTouchedRef.current) {
      setOpen(true);
    }
    if (
      wasRunningRef.current &&
      !hasRunning &&
      !hasInteractiveApproval &&
      autoCollapse &&
      !userTouchedRef.current &&
      !hasError
    ) {
      const id = window.setTimeout(() => setOpen(false), 450);
      wasRunningRef.current = hasRunning;
      return () => window.clearTimeout(id);
    }
    wasRunningRef.current = hasRunning;
  }, [hasRunning, hasInteractiveApproval, autoCollapse, hasError]);

  const uniqueTools = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const c of calls) {
      if (!seen.has(c.name)) {
        seen.add(c.name);
        list.push(c.name);
      }
      if (list.length >= 4) break;
    }
    return list;
  }, [calls]);

  const totalMs = useMemo(() => {
    const sum = calls.reduce((acc, c) => acc + (c.durationMs ?? 0), 0);
    return sum > 0 ? sum : undefined;
  }, [calls]);

  const headerLabel = hasRunning
    ? labels.usingCount(calls.length)
    : summaryOverride ?? labels.usedCount(calls.length);
  const totalDuration = formatToolDuration(totalMs);

  if (calls.length === 0) return null;

  return (
    <div className={[styles.group, className].filter(Boolean).join(" ")}>
      <button
        type="button"
        className={styles.groupToggle}
        data-error={hasError ? "true" : undefined}
        aria-label={toggleAriaLabel ? toggleAriaLabel(open, headerLabel) : undefined}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          userTouchedRef.current = true;
          setOpen((v) => !v);
        }}
      >
        <span className={styles.markStack} aria-hidden="true">
          {uniqueTools.length === 1 ? (
            <span className={styles.markPlain}>
              <ToolDomainIcon name={uniqueTools[0]!} size={13} />
            </span>
          ) : (
            uniqueTools.map((toolName) => (
              <span key={toolName} className={styles.markChip}>
                <ToolDomainIcon name={toolName} size={10} />
              </span>
            ))
          )}
        </span>
        <span className={styles.groupLabel}>
          {hasRunning ? <TextShimmer active>{headerLabel}</TextShimmer> : headerLabel}
        </span>
        {totalDuration && <span className={styles.duration}>{totalDuration}</span>}
        <ChevronDown
          className={styles.chevron}
          data-open={open ? "true" : undefined}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </button>

      <motion.div
        id={listId}
        role={open ? "region" : undefined}
        aria-label={open ? (regionAriaLabel ?? headerLabel) : undefined}
        aria-hidden={!open || undefined}
        inert={!open || undefined}
        className={styles.groupListClip}
        initial={false}
        animate={
          open
            ? { height: "auto", opacity: 1 }
            : {
                height: 0,
                opacity: 0,
                transition: reduced
                  ? { duration: 0 }
                  : {
                      duration: motionTokens.duration.exit,
                      ease: [...motionTokens.ease.exit],
                    },
              }
        }
        transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
      >
        <div className={styles.groupList}>
          {calls.map((call) => (
            <ToolCallRow
              key={call.id}
              call={call}
              labels={labels}
              onUserInteract={() => {
                userTouchedRef.current = true;
              }}
            />
          ))}
        </div>
      </motion.div>
    </div>
  );
}
