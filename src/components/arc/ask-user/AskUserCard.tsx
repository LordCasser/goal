import { useState } from "react";
import { Check, MessageCircleQuestion } from "lucide-react";
import { primaryShortcut } from "../../../lib/platform";
import styles from "./AskUserCard.module.css";

export interface AskUserCardProps {
  interactionId: string;
  question: string;
  options: string[];
  multiSelect: boolean;
  disabled?: boolean;
  customPlaceholder: string;
  submitLabel: string;
  ariaLabel: string;
  onRespond: (
    interactionId: string,
    response: { selected?: string[]; text?: string },
  ) => void;
}

/**
 * Interactive card for Solaris Agent `ask_user` prompts.
 * Supports single-select, multi-select, keyboard shortcuts, and custom free-text replies.
 */
export function AskUserCard({
  interactionId,
  question,
  options,
  multiSelect,
  disabled = false,
  customPlaceholder,
  submitLabel,
  ariaLabel,
  onRespond,
}: AskUserCardProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [customText, setCustomText] = useState("");

  const toggleOption = (option: string) => {
    if (disabled) return;
    if (!multiSelect) {
      onRespond(interactionId, { selected: [option] });
      return;
    }
    setSelected((prev) =>
      prev.includes(option) ? prev.filter((item) => item !== option) : [...prev, option],
    );
  };

  const canSubmit = !disabled && (selected.length > 0 || customText.trim().length > 0);

  const handleSubmit = () => {
    if (!canSubmit) return;
    const trimmed = customText.trim();
    const payload: { selected?: string[]; text?: string } = {};
    if (selected.length > 0) payload.selected = selected;
    if (trimmed.length > 0) payload.text = trimmed;
    onRespond(interactionId, payload);
  };

  return (
    <section className={styles.card} aria-label={ariaLabel} data-testid="ask-user-card">
      <div className={styles.header}>
        <span className={styles.icon} aria-hidden="true">
          <MessageCircleQuestion size={16} strokeWidth={1.75} />
        </span>
        <p className={styles.question}>{question}</p>
      </div>

      {options.length > 0 && (
        <div className={styles.options}>
          {options.map((option, index) => {
            const isSelected = selected.includes(option);
            return (
              <button
                key={option}
                type="button"
                className={styles.option}
                data-selected={isSelected ? "true" : undefined}
                disabled={disabled}
                aria-pressed={multiSelect ? isSelected : undefined}
                onClick={() => toggleOption(option)}
              >
                <span className={styles.optionLead}>
                  {multiSelect && (
                    <span className={styles.checkBox} aria-hidden="true">
                      {isSelected && <Check size={11} strokeWidth={2.2} />}
                    </span>
                  )}
                  <span>{option}</span>
                </span>
                {!multiSelect && index < 9 && (
                  <span className={styles.shortcut}>{primaryShortcut(String(index + 1))}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <form
        className={styles.customRow}
        onSubmit={(event) => {
          event.preventDefault();
          handleSubmit();
        }}
      >
        <input
          type="text"
          className={styles.customInput}
          value={customText}
          disabled={disabled}
          placeholder={customPlaceholder}
          aria-label={customPlaceholder}
          onChange={(event) => setCustomText(event.target.value)}
        />
        <button type="submit" className={styles.submitBtn} disabled={!canSubmit}>
          {submitLabel}
        </button>
      </form>
    </section>
  );
}
