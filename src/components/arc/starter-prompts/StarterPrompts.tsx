import type { ReactNode } from "react";
import { Calendar, ClipboardCheck, ListChecks, Sparkles, Target } from "lucide-react";
import styles from "./StarterPrompts.module.css";

export type StarterIconKind = "plan" | "goals" | "prioritize" | "calendar" | "review";

export interface StarterPromptItem {
  id: string;
  title: string;
  hint: string;
  prompt: string;
  icon: StarterIconKind;
  skillId?: string;
}

export interface StarterPromptsProps {
  intro: string;
  primaryAction?: ReactNode;
  items: StarterPromptItem[];
  disabled?: boolean;
  onSelect: (item: StarterPromptItem) => void;
  className?: string;
}

function StarterIcon({ kind }: { kind: StarterIconKind }) {
  const props = { size: 15, strokeWidth: 1.75, "aria-hidden": true as const };
  switch (kind) {
    case "goals":
      return <Target {...props} />;
    case "prioritize":
      return <ListChecks {...props} />;
    case "calendar":
      return <Calendar {...props} />;
    case "review":
      return <ClipboardCheck {...props} />;
    default:
      return <Sparkles {...props} />;
  }
}

/**
 * Compact contextual starter cards for Coach's empty state, grounded in the active planning surface.
 */
export function StarterPrompts({
  intro,
  primaryAction,
  items,
  disabled = false,
  onSelect,
  className,
}: StarterPromptsProps) {
  return (
    <div className={[styles.root, className].filter(Boolean).join(" ")}>
      <p className={styles.intro}>{intro}</p>
      {primaryAction && <div className={styles.primaryRow}>{primaryAction}</div>}
      {items.length > 0 && (
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={styles.card}
                disabled={disabled}
                onClick={() => onSelect(item)}
              >
                <span className={styles.cardIcon}>
                  <StarterIcon kind={item.icon} />
                </span>
                <span className={styles.cardBody}>
                  <span className={styles.cardTitle}>{item.title}</span>
                  <span className={styles.cardHint}>{item.hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
