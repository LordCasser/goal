import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown, CircleAlert, Sparkles, Square } from "lucide-react";
import { motionTokens } from "../lib/motion-tokens";
import { TextShimmer } from "../text-shimmer/TextShimmer";
import { CopyButton } from "../copy-button/CopyButton";
import styles from "./ReasoningBlock.module.css";

export type ReasoningStatus = "thinking" | "done" | "stopped" | "error";

export interface ReasoningStep {
  title?: string;
  text: string;
}

export interface ReasoningBlockLabels {
  thinking: string;
  thoughtFor: (time: string) => string;
  thoughtProcess: string;
  stopped: string;
  stoppedAfter: (time: string) => string;
  interrupted: string;
  copyReasoning: string;
  copied: string;
  done: string;
}

export interface ReasoningBlockProps {
  reasoning: string;
  status: ReasoningStatus;
  seconds?: number;
  defaultOpen?: boolean;
  variant?: "card" | "plain";
  error?: string;
  labels: ReasoningBlockLabels;
  className?: string;
}

const HEADING_LINE = /^(?:\*\*(.+?)\*\*:?|#{1,4}\s+(.+))\s*$/;
const PARTIAL_HEADING = /^\*\*([^*\n]*)\*?$/;

export function formatThinkingTime(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m}m ${rem}s` : `${m}m`;
}

/** Splits streamed reasoning into clean titled/untitled steps without flashing half-streamed markdown headings. */
export function parseReasoning(reasoning: string): ReasoningStep[] {
  if (!reasoning.trim()) return [];
  const steps: ReasoningStep[] = [];
  const blocks = reasoning.replace(/\r\n/g, "\n").split(/\n{2,}/);
  blocks.forEach((raw, index) => {
    const block = raw.trim();
    if (!block) return;
    const [first = "", ...rest] = block.split("\n");
    const match =
      first.match(HEADING_LINE) ??
      (index === blocks.length - 1 && rest.length === 0 ? first.match(PARTIAL_HEADING) : null);
    if (match) {
      steps.push({
        title: (match[1] ?? match[2] ?? "").trim(),
        text: rest.join("\n").trim(),
      });
      return;
    }
    const last = steps[steps.length - 1];
    if (last && !last.text && last.title) {
      last.text = block;
    } else if (last) {
      last.text = `${last.text}\n\n${block}`;
    } else {
      steps.push({ text: block });
    }
  });
  return steps;
}

/**
 * Compact collapsible reasoning block for Coach turns.
 * Streams a 2-line preview while thinking and unfolds quietly on a slim hairline rail.
 */
export function ReasoningBlock({
  reasoning,
  status,
  seconds: secondsProp,
  defaultOpen = false,
  variant = "plain",
  error,
  labels,
  className,
}: ReasoningBlockProps) {
  const reduced = useReducedMotion() ?? false;
  const panelId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [elapsed, setElapsed] = useState<number | undefined>(secondsProp);
  const startedAtRef = useRef<number | null>(null);
  const prevStatusRef = useRef<ReasoningStatus>(status);

  useEffect(() => {
    if (secondsProp !== undefined) {
      setElapsed(secondsProp);
      return;
    }
    if (status === "thinking") {
      if (startedAtRef.current === null) startedAtRef.current = Date.now();
      setElapsed(Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)));
      const id = window.setInterval(() => {
        if (startedAtRef.current !== null) {
          setElapsed(Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)));
        }
      }, 1000);
      return () => window.clearInterval(id);
    }
    if (prevStatusRef.current === "thinking" && startedAtRef.current !== null) {
      setElapsed(Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)));
      startedAtRef.current = null;
    }
    prevStatusRef.current = status;
  }, [status, secondsProp]);

  const steps = useMemo(() => parseReasoning(reasoning), [reasoning]);
  const expandable = steps.length > 0 || Boolean(error);
  const thinking = status === "thinking";
  const lastStep = steps[steps.length - 1];
  const tailText = lastStep ? lastStep.text || lastStep.title || "" : "";
  const showTail = thinking && !open && Boolean(tailText);

  const displaySeconds = secondsProp ?? elapsed;
  const headerText =
    status === "thinking"
      ? labels.thinking
      : status === "done"
        ? displaySeconds !== undefined
          ? labels.thoughtFor(formatThinkingTime(displaySeconds))
          : labels.thoughtProcess
        : status === "stopped"
          ? displaySeconds !== undefined
            ? labels.stoppedAfter(formatThinkingTime(displaySeconds))
            : labels.stopped
          : labels.interrupted;

  return (
    <div
      className={[styles.root, className].filter(Boolean).join(" ")}
      data-variant={variant}
      data-status={status}
      data-open={open ? "true" : undefined}
    >
      <div className={styles.top}>
        <div className={styles.headRow}>
          <button
            type="button"
            className={styles.head}
            disabled={!expandable}
            aria-expanded={expandable ? open : undefined}
            aria-controls={expandable ? panelId : undefined}
            onClick={() => {
              if (expandable) setOpen((v) => !v);
            }}
          >
            <span className={styles.mark} aria-hidden="true">
              {status === "error" ? (
                <CircleAlert size={13} strokeWidth={1.75} />
              ) : (
                <Sparkles size={13} strokeWidth={1.75} />
              )}
            </span>
            <span className={styles.labelWrap}>
              {thinking ? (
                <TextShimmer active className={styles.labelText}>
                  {headerText}
                </TextShimmer>
              ) : (
                <span className={styles.labelText}>{headerText}</span>
              )}
              {thinking && displaySeconds !== undefined && (
                <span className={styles.counter}>{formatThinkingTime(displaySeconds)}</span>
              )}
            </span>
            {expandable && (
              <ChevronDown className={styles.chevron} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
          {open && !thinking && reasoning.trim() && (
            <CopyButton
              value={reasoning}
              label={labels.copyReasoning}
              copiedLabel={labels.copied}
              iconOnly
              variant="plain"
              className={styles.copyBtn}
            />
          )}
        </div>

        <AnimatePresence initial={false}>
          {showTail && (
            <motion.p
              key="tail"
              aria-hidden="true"
              className={styles.liveTail}
              initial={reduced ? false : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={reduced ? undefined : { opacity: 0, height: 0 }}
              transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
            >
              {tailText}
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <motion.div
        id={panelId}
        role={open && expandable ? "region" : undefined}
        aria-label={open && expandable ? headerText : undefined}
        aria-hidden={!(open && expandable) || undefined}
        inert={!(open && expandable) || undefined}
        aria-busy={thinking || undefined}
        className={styles.panelClip}
        initial={false}
        animate={
          open && expandable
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
        <div className={styles.panel}>
          <ol className={styles.steps}>
            {steps.map((step, index) => (
              <li key={index} className={styles.step}>
                {step.title && <h4 className={styles.stepTitle}>{step.title}</h4>}
                {step.text && <p className={styles.para}>{step.text}</p>}
              </li>
            ))}
          </ol>
          {status === "error" && error && (
            <p className={styles.statusNote} data-status="error">
              <CircleAlert size={12} strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
          {status === "stopped" && (
            <p className={styles.statusNote} data-status="stopped">
              <Square size={8} strokeWidth={0} fill="currentColor" aria-hidden="true" />
              <span>{labels.stopped}</span>
            </p>
          )}
        </div>
      </motion.div>
    </div>
  );
}
