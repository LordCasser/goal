import type { CSSProperties } from "react";
import { useReducedMotion } from "motion/react";
import styles from "./TextShimmer.module.css";

export interface TextShimmerProps {
  children: string;
  active?: boolean;
  duration?: number;
  as?: "span" | "p" | "div";
  className?: string;
  id?: string;
}

/**
 * Calm light sweep across a short status label while work is ongoing.
 * Settles smoothly back to plain ink when `active` turns false.
 */
export function TextShimmer({
  children,
  active = true,
  duration = 1.8,
  as: Tag = "span",
  className,
  id,
}: TextShimmerProps) {
  const reduced = useReducedMotion() ?? false;
  const live = active && !reduced;
  return (
    <Tag
      id={id}
      aria-busy={active || undefined}
      data-active={live ? "true" : undefined}
      className={[styles.shimmer, className].filter(Boolean).join(" ")}
      style={{ "--shimmer-duration": `${duration}s` } as CSSProperties}
    >
      {children}
    </Tag>
  );
}
