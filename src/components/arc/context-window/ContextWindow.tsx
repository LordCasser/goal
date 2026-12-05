import { Fragment, useMemo, useState } from "react";
import { Info, Sparkles, TriangleAlert } from "lucide-react";
import { TextShimmer } from "../text-shimmer/TextShimmer";
import styles from "./ContextWindow.module.css";

const COLUMNS = 20;
const CELLS = 200;

type CellKind = "system" | "tools" | "context" | "messages" | "free" | "reserve";

export interface ContextWindowBudget {
  model: string;
  contextTokens: number;
  estimatedInputTokens: number;
  reservedOutputTokens: number;
  headroomTokens: number;
  softTriggerTokens: number;
  ratio: number;
  compacting: boolean;
  cacheReadTokens?: number;
  cacheHitRate?: number | null;
  idleMinutes: number;
}

export interface ContextWindowLabels {
  ariaLabel: string;
  usedOf: (total: string) => string;
  perCell: (tokens: string) => string;
  autoCompactLine: (percent: string) => string;
  categories: {
    system: string;
    tools: string;
    context: string;
    messages: string;
    free: string;
    reserve: string;
  };
  compactingNow: string;
  autoCompactHint: (thresholdPercent: string) => string;
  nearLimitHint: string;
  idleResetHint: (minutes: number) => string;
  cacheReadNote?: (tokens: string, hitRatePercent?: string) => string;
}

export interface ContextWindowProps {
  budget: ContextWindowBudget;
  labels: ContextWindowLabels;
  className?: string;
}

export function formatContextTokens(value: number): string {
  const safe = Math.max(0, value);
  if (safe >= 1_000_000) {
    return `${+(safe / 1_000_000).toFixed(safe % 1_000_000 ? 2 : 0)}M`;
  }
  if (safe >= 10_000) return `${Math.round(safe / 1_000)}K`;
  if (safe >= 1_000) return `${+(safe / 1_000).toFixed(1)}K`;
  return `${Math.round(safe)}`;
}

function formatPercent(fraction: number): string {
  const clamped = Math.max(0, Math.min(1, fraction));
  if (clamped > 0 && clamped < 0.095) return `${(clamped * 100).toFixed(1)}%`;
  return `${Math.round(clamped * 100)}%`;
}

/**
 * Strictly read-only 200-cell visualization of Coach's real context window budget.
 * Compaction is automatic inside Solaris Agent; this view exposes breakdown and live status only.
 */
export function ContextWindow({ budget, labels, className }: ContextWindowProps) {
  const [hovered, setHovered] = useState<CellKind | null>(null);

  const total = Math.max(1, budget.contextTokens);
  const used = Math.max(0, budget.estimatedInputTokens);
  const reserve = Math.min(total, Math.max(0, budget.reservedOutputTokens));
  const free = Math.max(0, total - reserve - used);

  // Split estimated input tokens proportionally into stable prefix (system + tools),
  // active turn context, and conversation messages when per-category breakdown is not split by wire.
  const breakdown = useMemo(() => {
    if (used === 0) {
      return { system: 0, tools: 0, context: 0, messages: 0 };
    }
    const system = Math.min(used, Math.round(Math.min(1800, used * 0.22)));
    const rem1 = Math.max(0, used - system);
    const tools = Math.min(rem1, Math.round(Math.min(2600, rem1 * 0.3)));
    const rem2 = Math.max(0, rem1 - tools);
    const context = Math.min(rem2, Math.round(Math.min(1200, rem2 * 0.18)));
    const messages = Math.max(0, rem2 - context);
    return { system, tools, context, messages };
  }, [used]);

  const { cells, thresholdRow } = useMemo(() => {
    const perCell = total / CELLS;
    const reserveCells = reserve > 0 ? Math.max(1, Math.min(CELLS - 1, Math.round(reserve / perCell))) : 0;
    const usable = CELLS - reserveCells;
    const list: CellKind[] = [];
    let running = 0;

    const ordered: Array<[CellKind, number]> = [
      ["system", breakdown.system],
      ["tools", breakdown.tools],
      ["context", breakdown.context],
      ["messages", breakdown.messages],
    ];
    for (const [kind, tokens] of ordered) {
      if (tokens <= 0) continue;
      running += tokens;
      const end = Math.min(usable, Math.max(list.length + 1, Math.round(running / perCell)));
      while (list.length < end) list.push(kind);
    }
    while (list.length < usable) list.push("free");
    while (list.length < CELLS) list.push("reserve");

    const softRatio =
      budget.softTriggerTokens > 0
        ? Math.min(0.95, Math.max(0.1, budget.softTriggerTokens / total))
        : 0.75;
    const row = Math.max(1, Math.min(CELLS / COLUMNS - 1, Math.round((softRatio * CELLS) / COLUMNS)));
    return { cells: list, thresholdRow: row };
  }, [breakdown, budget.softTriggerTokens, reserve, total]);

  const thresholdIndex = thresholdRow * COLUMNS;
  const thresholdPercent = formatPercent(
    budget.softTriggerTokens > 0 ? budget.softTriggerTokens / total : 0.75,
  );
  const perCellTokens = formatContextTokens(Math.round(total / CELLS));
  const nearLimit = !budget.compacting && budget.ratio >= 0.75;

  const legendItems: Array<{ kind: CellKind; label: string; tokens: number }> = [
    { kind: "system", label: labels.categories.system, tokens: breakdown.system },
    { kind: "tools", label: labels.categories.tools, tokens: breakdown.tools },
    { kind: "context", label: labels.categories.context, tokens: breakdown.context },
    { kind: "messages", label: labels.categories.messages, tokens: breakdown.messages },
    { kind: "free", label: labels.categories.free, tokens: free },
    { kind: "reserve", label: labels.categories.reserve, tokens: reserve },
  ];

  const shortModel = budget.model.includes("/")
    ? budget.model.slice(budget.model.indexOf("/") + 1)
    : budget.model;

  return (
    <section
      aria-label={labels.ariaLabel}
      data-hover={hovered ?? undefined}
      className={[styles.root, className].filter(Boolean).join(" ")}
    >
      <div className={styles.header}>
        <div className={styles.readout}>
          <span className={styles.usedValue}>{formatContextTokens(used)}</span>
          <span className={styles.usedOf}>
            {labels.usedOf(formatContextTokens(total))} ({formatPercent(used / total)})
          </span>
        </div>
        {shortModel && (
          <span className={styles.modelPill} title={budget.model}>
            {shortModel}
          </span>
        )}
      </div>

      <div className={styles.gridWrap}>
        <div
          className={styles.grid}
          role="img"
          aria-label={`${formatContextTokens(used)} / ${formatContextTokens(total)} (${formatPercent(used / total)})`}
        >
          {cells.map((kind, idx) => (
            <Fragment key={idx}>
              {idx === thresholdIndex && <span className={styles.threshold} aria-hidden="true" />}
              <span
                className={styles.cell}
                data-kind={kind}
                data-after={kind === "free" && idx >= thresholdIndex ? "true" : undefined}
              />
            </Fragment>
          ))}
        </div>
        <p className={styles.gridNote}>
          <span>{labels.perCell(perCellTokens)}</span>
          <span className={styles.thresholdKey}>
            <span className={styles.thresholdSwatch} aria-hidden="true" />
            {labels.autoCompactLine(thresholdPercent)}
          </span>
        </p>
      </div>

      <ul className={styles.legend}>
        {legendItems.map((item) => (
          <li
            key={item.kind}
            className={styles.legendRow}
            data-kind={item.kind}
            onMouseEnter={() => setHovered(item.kind)}
            onMouseLeave={() => setHovered(null)}
          >
            <span className={styles.swatch} data-kind={item.kind} aria-hidden="true" />
            <span className={styles.legendName}>{item.label}</span>
            <span className={styles.legendTokens}>{formatContextTokens(item.tokens)}</span>
            <span className={styles.legendPercent}>{formatPercent(item.tokens / total)}</span>
          </li>
        ))}
      </ul>

      <div className={styles.footer}>
        {budget.compacting ? (
          <span className={styles.statusRow} role="status" aria-live="polite">
            <Sparkles className={styles.statusIcon} data-tone="live" aria-hidden="true" />
            <TextShimmer active>{labels.compactingNow}</TextShimmer>
          </span>
        ) : nearLimit ? (
          <span className={styles.statusRow}>
            <TriangleAlert className={styles.statusIcon} data-tone="warning" aria-hidden="true" />
            <span>{labels.nearLimitHint}</span>
          </span>
        ) : (
          <span className={styles.statusRow}>
            <Info className={styles.statusIcon} aria-hidden="true" />
            <span>{labels.autoCompactHint(thresholdPercent)}</span>
          </span>
        )}
        <span>{labels.idleResetHint(budget.idleMinutes)}</span>
        {budget.cacheReadTokens && budget.cacheReadTokens > 0 && labels.cacheReadNote ? (
          <span>
            {labels.cacheReadNote(
              formatContextTokens(budget.cacheReadTokens),
              typeof budget.cacheHitRate === "number" &&
                Number.isFinite(budget.cacheHitRate) &&
                budget.cacheHitRate > 0
                ? formatPercent(budget.cacheHitRate)
                : undefined,
            )}
          </span>
        ) : null}
      </div>
    </section>
  );
}
