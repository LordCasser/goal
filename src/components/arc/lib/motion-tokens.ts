/**
 * Shared Arc motion tokens for Goal's AI surfaces.
 * Critically damped springs for state indicators; reduced-motion callers substitute { duration: 0 }.
 */
export const motionTokens = {
  spring: {
    smooth: { type: "spring" as const, duration: 0.36, bounce: 0 },
    snappy: { type: "spring" as const, duration: 0.24, bounce: 0.1 },
    morph: { type: "spring" as const, duration: 0.38, bounce: 0.14 },
  },
  duration: {
    instant: 0.12,
    fast: 0.16,
    exit: 0.18,
    standard: 0.24,
    considered: 0.42,
  },
  ease: {
    enter: [0.16, 1, 0.3, 1] as const,
    exit: [0.4, 0, 1, 1] as const,
    standard: [0.2, 0, 0, 1] as const,
    inOut: [0.4, 0, 0.2, 1] as const,
  },
  stagger: {
    item: 0.025,
    line: 0.06,
  },
} as const;
