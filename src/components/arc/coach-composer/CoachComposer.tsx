import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowUp,
  AtSign,
  CalendarRange,
  Check,
  ChevronDown,
  CornerDownRight,
  Slash,
  Square,
  Target,
  X,
} from "lucide-react";
import type { CoachReference } from "../../../lib/types";
import styles from "./CoachComposer.module.css";

export type ReasoningEffort = "default" | "low" | "medium" | "high";

export interface ComposerModelOption {
  providerId: string;
  providerName: string;
  modelId: string;
  supportsTools: boolean;
}

export interface ComposerSkillOption {
  id: string;
  label: string;
  hint: string;
}

export interface ComposerMentionOption {
  id: string;
  label: string;
  meta: string;
  kind: "cycle" | "task";
  cycleId?: string | null;
  taskId?: string | null;
}

export interface CoachComposerLabels {
  inputLabel: string;
  placeholder: string;
  placeholderBusy?: string;
  placeholderWithRef?: string;
  sendLabel: string;
  interruptSendLabel?: string;
  stopLabel: string;
  hint: string;
  busyHint?: string;
  interruptHint?: string;
  skillsMenuTitle: string;
  mentionsMenuTitle: string;
  modelMenuLabel: string;
  noVerifiedModel: string;
  effortHeading: string;
  effortOptions: Record<ReasoningEffort, string>;
  insertSkillTitle: string;
  insertMentionTitle: string;
  removeSkillAria: (label: string) => string;
  referencesAria?: string;
  removeReferenceAria?: (title: string) => string;
}

export interface CoachComposerProps {
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: (args: { text: string; skillId: string | null; interrupt: boolean }) => void;
  onStop?: () => void;
  busy: boolean;
  disabled: boolean;
  models: ComposerModelOption[];
  activeProviderId: string | null;
  activeModelId: string | null;
  onSelectModel?: (providerId: string, modelId: string) => void;
  effort: ReasoningEffort;
  onEffortChange: (effort: ReasoningEffort) => void;
  skills: ComposerSkillOption[];
  mentions: ComposerMentionOption[];
  selectedSkillId: string | null;
  onSelectSkill: (skillId: string | null) => void;
  references?: CoachReference[];
  onAddReference?: (reference: CoachReference) => void;
  onRemoveReference?: (id: string) => void;
  labels: CoachComposerLabels;
}

type TriggerMatch = {
  kind: "slash" | "mention";
  start: number;
  end: number;
  query: string;
};

function detectTrigger(text: string, caret: number): TriggerMatch | null {
  const before = text.slice(0, caret);
  const match = /(?:^|\s)([/@])([^\s/@]*)$/.exec(before);
  if (!match) return null;
  const sigil = match[1];
  const query = match[2] ?? "";
  const start = caret - query.length - 1;
  return {
    kind: sigil === "/" ? "slash" : "mention",
    start,
    end: caret,
    query: query.toLowerCase(),
  };
}

/**
 * Goal's adapted Arc AI Composer: autosizing input, `/` skill launcher, `@` cycle/task mentions,
 * inline verified model & effort switcher, and Send-to-Stop progress ring.
 */
export function CoachComposer({
  value,
  onValueChange,
  onSubmit,
  onStop,
  busy,
  disabled,
  models,
  activeProviderId,
  activeModelId,
  onSelectModel,
  effort,
  onEffortChange,
  skills,
  mentions,
  selectedSkillId,
  onSelectSkill,
  references = [],
  onAddReference,
  onRemoveReference,
  labels,
}: CoachComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [popupDismissed, setPopupDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(144, Math.max(36, el.scrollHeight))}px`;
  }, [value]);

  const trigger = useMemo(() => {
    if (popupDismissed || disabled) return null;
    return detectTrigger(value, caret);
  }, [value, caret, popupDismissed, disabled]);

  const filteredSkills = useMemo(() => {
    if (trigger?.kind !== "slash") return [];
    const q = trigger.query;
    return skills.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q),
    );
  }, [skills, trigger]);

  const filteredMentions = useMemo(() => {
    if (trigger?.kind !== "mention") return [];
    const q = trigger.query;
    return mentions
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) || item.meta.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [mentions, trigger]);

  const popupItems = trigger?.kind === "slash" ? filteredSkills : filteredMentions;
  const popupOpen = Boolean(trigger && popupItems.length > 0);
  const clampedIndex = popupOpen ? Math.min(activeIndex, popupItems.length - 1) : 0;

  const selectedSkill = skills.find((s) => s.id === selectedSkillId) ?? null;
  const activeModel =
    models.find((m) => m.providerId === activeProviderId && m.modelId === activeModelId) ??
    null;

  const applySkill = (skill: ComposerSkillOption) => {
    onSelectSkill(skill.id);
    if (trigger) {
      const next = `${value.slice(0, trigger.start)}${value.slice(trigger.end)}`.replace(
        /^\s+/,
        "",
      );
      onValueChange(next);
      setCaret(trigger.start);
    }
    setPopupDismissed(true);
    textareaRef.current?.focus();
  };

  const applyMention = (mention: ComposerMentionOption) => {
    if (!trigger) return;
    if (onAddReference) {
      onAddReference({
        id: mention.id,
        kind: mention.kind,
        title: mention.label,
        badge: mention.meta,
        cycle_id: mention.cycleId ?? null,
        task_id: mention.taskId ?? null,
      });
      const next = `${value.slice(0, trigger.start)}${value.slice(trigger.end)}`.replace(
        /^\s+/,
        "",
      );
      onValueChange(next);
      const nextCaret = Math.min(trigger.start, next.length);
      setCaret(nextCaret);
      setPopupDismissed(true);
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
      });
      return;
    }
    const inserted = `@${mention.label} `;
    const next = `${value.slice(0, trigger.start)}${inserted}${value.slice(trigger.end)}`;
    onValueChange(next);
    const nextCaret = trigger.start + inserted.length;
    setCaret(nextCaret);
    setPopupDismissed(true);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const insertSigil = (sigil: "/" | "@") => {
    if (disabled) return;
    const needsSpace = value.length > 0 && !/\s$/.test(value);
    const next = `${value}${needsSpace ? " " : ""}${sigil}`;
    onValueChange(next);
    setCaret(next.length);
    setPopupDismissed(false);
    setActiveIndex(0);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.length, next.length);
    });
  };

  const hasReferences = references.length > 0;
  const hasDraftContent = value.trim().length > 0 || hasReferences;
  const isInterruptSend = busy && hasDraftContent;
  const showStop = busy && Boolean(onStop) && !hasDraftContent;
  const canSend = !disabled && hasDraftContent;

  const submitForm = () => {
    if (!canSend) return;
    onSubmit({ text: value.trim(), skillId: selectedSkillId, interrupt: busy });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;

    if (popupOpen && trigger) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((idx) => (idx + 1) % popupItems.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((idx) => (idx - 1 + popupItems.length) % popupItems.length);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setPopupDismissed(true);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        if (trigger.kind === "slash") {
          const item = filteredSkills[clampedIndex];
          if (item) applySkill(item);
        } else {
          const item = filteredMentions[clampedIndex];
          if (item) applyMention(item);
        }
        return;
      }
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitForm();
    }
  };

  return (
    <div className={styles.wrap}>
      {popupOpen && trigger && (
        <div
          className={styles.popup}
          role="listbox"
          aria-label={
            trigger.kind === "slash" ? labels.skillsMenuTitle : labels.mentionsMenuTitle
          }
        >
          <div className={styles.popupTitle}>
            {trigger.kind === "slash" ? labels.skillsMenuTitle : labels.mentionsMenuTitle}
          </div>
          {trigger.kind === "slash"
            ? filteredSkills.map((skill, idx) => (
                <button
                  key={skill.id}
                  type="button"
                  role="option"
                  aria-selected={idx === clampedIndex}
                  data-active={idx === clampedIndex ? "true" : undefined}
                  className={styles.popupItem}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    applySkill(skill);
                  }}
                >
                  <span className={styles.popupItemName}>/{skill.id}</span>
                  <span className={styles.popupItemHint}>{skill.label}</span>
                </button>
              ))
            : filteredMentions.map((mention, idx) => (
                <button
                  key={mention.id}
                  type="button"
                  role="option"
                  aria-selected={idx === clampedIndex}
                  data-active={idx === clampedIndex ? "true" : undefined}
                  className={styles.popupItem}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    applyMention(mention);
                  }}
                >
                  <span className={styles.popupItemName}>{mention.label}</span>
                  <span className={styles.popupItemHint}>{mention.meta}</span>
                </button>
              ))}
        </div>
      )}

      {hasReferences && (
        <div
          className={styles.refBar}
          role="list"
          aria-label={labels.referencesAria ?? labels.mentionsMenuTitle}
        >
          {references.map((ref) => {
            const tooltip = ref.detail
              ? `${ref.title}${ref.badge ? ` · ${ref.badge}` : ""}\n${ref.detail}`
              : ref.badge
                ? `${ref.title} · ${ref.badge}`
                : ref.title;
            return (
              <span
                key={ref.id}
                role="listitem"
                className={styles.refChip}
                data-kind={ref.kind}
                title={tooltip}
              >
                <span className={styles.refIcon} aria-hidden="true">
                  {ref.kind === "issue" ? (
                    <Target size={12} strokeWidth={1.75} />
                  ) : ref.kind === "cycle" ? (
                    <CalendarRange size={12} strokeWidth={1.75} />
                  ) : (
                    <CornerDownRight size={12} strokeWidth={1.75} />
                  )}
                </span>
                <span className={styles.refTitle}>{ref.title}</span>
                {ref.badge && (
                  <>
                    <span className={styles.refDot} aria-hidden="true">
                      ·
                    </span>
                    <span className={styles.refBadge}>{ref.badge}</span>
                  </>
                )}
                {onRemoveReference && (
                  <button
                    type="button"
                    className={styles.refRemove}
                    aria-label={
                      labels.removeReferenceAria?.(ref.title) ?? `Remove ${ref.title}`
                    }
                    onClick={() => onRemoveReference(ref.id)}
                  >
                    <X size={11} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      <form
        className={styles.composer}
        onSubmit={(event) => {
          event.preventDefault();
          if (showStop && onStop) {
            onStop();
          } else {
            submitForm();
          }
        }}
      >
        {selectedSkill && (
          <div className={styles.chips}>
            <span className={styles.chip}>
              <span className={styles.chipLabel}>/{selectedSkill.label}</span>
              <button
                type="button"
                className={styles.chipRemove}
                aria-label={labels.removeSkillAria(selectedSkill.label)}
                onClick={() => onSelectSkill(null)}
              >
                <X size={11} strokeWidth={2} aria-hidden="true" />
              </button>
            </span>
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          className={styles.textarea}
          aria-label={labels.inputLabel}
          placeholder={
            hasReferences && labels.placeholderWithRef
              ? labels.placeholderWithRef
              : busy && labels.placeholderBusy
                ? labels.placeholderBusy
                : labels.placeholder
          }
          value={value}
          onChange={(event) => {
            onValueChange(event.target.value);
            setCaret(event.target.selectionStart ?? event.target.value.length);
            setPopupDismissed(false);
            setActiveIndex(0);
          }}
          onClick={(event) => {
            setCaret(event.currentTarget.selectionStart ?? value.length);
          }}
          onKeyUp={(event) => {
            setCaret(event.currentTarget.selectionStart ?? value.length);
          }}
          onKeyDown={handleKeyDown}
        />

        <div className={styles.toolbar}>
          <div className={styles.toolbarLeft}>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className={styles.modelTrigger}
                  disabled={models.length === 0 || busy}
                  aria-label={labels.modelMenuLabel}
                >
                  <span className={styles.modelTriggerName}>
                    {activeModel ? activeModel.modelId : labels.noVerifiedModel}
                  </span>
                  {effort !== "default" && (
                    <span className={styles.effortTag}>{labels.effortOptions[effort]}</span>
                  )}
                  <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  side="top"
                  align="start"
                  sideOffset={6}
                  className={styles.menuContent}
                >
                  <DropdownMenu.Label className={styles.menuLabel}>
                    {labels.modelMenuLabel}
                  </DropdownMenu.Label>
                  {models.map((item) => {
                    const selected =
                      item.providerId === activeProviderId && item.modelId === activeModelId;
                    return (
                      <DropdownMenu.Item
                        key={`${item.providerId}:${item.modelId}`}
                        className={styles.menuItem}
                        onSelect={() => onSelectModel?.(item.providerId, item.modelId)}
                      >
                        <span className={styles.menuItemText}>
                          <span className={styles.menuItemPrimary}>{item.modelId}</span>
                          <span className={styles.menuItemSub}>{item.providerName}</span>
                        </span>
                        {selected && (
                          <Check size={14} strokeWidth={2} className={styles.menuCheck} />
                        )}
                      </DropdownMenu.Item>
                    );
                  })}
                  <DropdownMenu.Separator className={styles.menuSeparator} />
                  <div className={styles.menuLabel}>{labels.effortHeading}</div>
                  <div className={styles.effortRow} role="group" aria-label={labels.effortHeading}>
                    {(["default", "low", "medium", "high"] as const).map((level) => (
                      <button
                        key={level}
                        type="button"
                        className={styles.effortBtn}
                        data-selected={effort === level ? "true" : undefined}
                        aria-pressed={effort === level}
                        onClick={() => onEffortChange(level)}
                      >
                        {labels.effortOptions[level]}
                      </button>
                    ))}
                  </div>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>

            {skills.length > 0 && (
              <button
                type="button"
                className={styles.quickTrigger}
                disabled={disabled}
                title={labels.insertSkillTitle}
                aria-label={labels.insertSkillTitle}
                onClick={() => insertSigil("/")}
              >
                <Slash size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}

            {mentions.length > 0 && (
              <button
                type="button"
                className={styles.quickTrigger}
                disabled={disabled}
                title={labels.insertMentionTitle}
                aria-label={labels.insertMentionTitle}
                onClick={() => insertSigil("@")}
              >
                <AtSign size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>

          {showStop && onStop ? (
            <button
              type="button"
              className={styles.actionBtn}
              data-mode="stop"
              aria-label={labels.stopLabel}
              title={labels.stopLabel}
              disabled={disabled}
              onClick={onStop}
            >
              <svg className={styles.stopRing} viewBox="0 0 36 36" aria-hidden="true">
                <circle
                  cx="18"
                  cy="18"
                  r="16.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeDasharray="28 76"
                  strokeLinecap="round"
                />
              </svg>
              <Square size={10} strokeWidth={0} fill="currentColor" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              className={styles.actionBtn}
              data-mode="send"
              data-interrupt={isInterruptSend ? "true" : undefined}
              aria-label={
                isInterruptSend
                  ? (labels.interruptSendLabel ?? labels.sendLabel)
                  : labels.sendLabel
              }
              title={
                isInterruptSend
                  ? (labels.interruptSendLabel ?? labels.sendLabel)
                  : labels.sendLabel
              }
              disabled={!canSend}
            >
              <ArrowUp size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        </div>
      </form>

      <div className={styles.hintRow}>
        <span>
          {isInterruptSend && labels.interruptHint
            ? labels.interruptHint
            : busy && labels.busyHint
              ? labels.busyHint
              : labels.hint}
        </span>
      </div>
    </div>
  );
}
