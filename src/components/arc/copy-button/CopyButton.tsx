import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertCircle, Check, Copy } from "lucide-react";
import { motionTokens } from "../lib/motion-tokens";
import styles from "./CopyButton.module.css";

export interface CopyButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
  failedLabel?: string;
  iconOnly?: boolean;
  variant?: "outline" | "plain";
  disabled?: boolean;
  onCopied?: () => void;
  className?: string;
}

type CopyState = "idle" | "copied" | "failed";

/**
 * Copies text to the clipboard with calm in-place state confirmation and reserved width.
 */
export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  failedLabel = "Failed",
  iconOnly = false,
  variant = "outline",
  disabled = false,
  onCopied,
  className,
}: CopyButtonProps) {
  const reduced = useReducedMotion() ?? false;
  const [state, setState] = useState<CopyState>("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (disabled) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
      onCopied?.();
    } catch {
      setState("failed");
    }
    timerRef.current = window.setTimeout(() => setState("idle"), 1800);
  };

  const currentText =
    state === "copied" ? copiedLabel : state === "failed" ? failedLabel : label;

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-label={label}
        title={currentText}
        data-variant={variant}
        data-icon-only={iconOnly ? "true" : undefined}
        data-state={state}
        className={[styles.button, className].filter(Boolean).join(" ")}
        onClick={() => void handleCopy()}
      >
        <span className={styles.iconSlot} aria-hidden="true">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={state}
              initial={reduced ? false : { opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduced ? undefined : { opacity: 0, scale: 0.85 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : { duration: motionTokens.duration.instant, ease: [...motionTokens.ease.standard] }
              }
              style={{ display: "inline-flex" }}
            >
              {state === "copied" ? (
                <Check size={14} strokeWidth={2} />
              ) : state === "failed" ? (
                <AlertCircle size={14} strokeWidth={1.75} />
              ) : (
                <Copy size={14} strokeWidth={1.75} />
              )}
            </motion.span>
          </AnimatePresence>
        </span>
        {!iconOnly && (
          <span className={styles.labelGrid}>
            <span className={styles.labelReserve} aria-hidden="true">{label}</span>
            <span className={styles.labelReserve} aria-hidden="true">{copiedLabel}</span>
            <span className={styles.labelReserve} aria-hidden="true">{failedLabel}</span>
            <span className={styles.labelVisible}>{currentText}</span>
          </span>
        )}
      </button>
      {state !== "idle" && (
        <span className={styles.srOnly} role="status" aria-live="polite">
          {state === "copied" ? `${label}: ${copiedLabel}` : `${label}: ${failedLabel}`}
        </span>
      )}
    </>
  );
}
