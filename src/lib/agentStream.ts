/**
 * Live streaming state store for Solaris Agent `"agent:stream"` Tauri events.
 * Keeps incremental reasoning deltas, answer text, active tool calls, automatic
 * compaction indicator, and pending `ask_user` interactions reactive across both
 * Coach (AgentPanel) and the WindowBar live status pill.
 */
import { useSyncExternalStore } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { PendingInteractionView } from "./types";

export interface LiveToolCall {
  id: string;
  callRef: string;
  name: string;
  status: "running" | "success" | "error";
  arguments?: Record<string, unknown>;
  output?: unknown;
  progress?: string;
  error?: string;
  startedAt: number;
  durationMs?: number;
}

export interface LiveRetryState {
  nextAttempt: number;
  maxAttempts: number;
  delayMs: number;
  code: string;
}

export interface AgentStreamState {
  sessionId: string | null;
  turnId: string | null;
  isStreaming: boolean;
  awaitingHydration: boolean;
  settledAt: number | null;
  startedAt: number | null;
  reasoningText: string;
  reasoningDone: boolean;
  answerText: string;
  needsTextSeparator: boolean;
  toolCalls: LiveToolCall[];
  pendingInteraction: PendingInteractionView | null;
  compacting: boolean;
  retrying: LiveRetryState | null;
  lastError: string | null;
}

const INITIAL_STATE: AgentStreamState = {
  sessionId: null,
  turnId: null,
  isStreaming: false,
  awaitingHydration: false,
  settledAt: null,
  startedAt: null,
  reasoningText: "",
  reasoningDone: false,
  answerText: "",
  needsTextSeparator: false,
  toolCalls: [],
  pendingInteraction: null,
  compacting: false,
  retrying: null,
  lastError: null,
};

let state: AgentStreamState = INITIAL_STATE;
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) listener();
}

export function getAgentStreamSnapshot(): AgentStreamState {
  return state;
}

export function subscribeAgentStream(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAgentStream(): AgentStreamState {
  return useSyncExternalStore(
    subscribeAgentStream,
    getAgentStreamSnapshot,
    () => INITIAL_STATE,
  );
}

/** Clears live streaming buffers once persisted ConversationView hydrates or session resets. */
export function resetAgentStream(): void {
  if (state === INITIAL_STATE) return;
  state = INITIAL_STATE;
  emitChange();
}

/**
 * Marks a newly started turn immediately when the IPC command returns so stale
 * partial output from an interrupted turn clears without waiting for `turn_started`.
 */
export function syncStartedAgentTurn(sessionId: string, turnId: string | null): void {
  if (!turnId || state.turnId === turnId) return;
  state = {
    ...INITIAL_STATE,
    sessionId,
    turnId,
    isStreaming: true,
    startedAt: Date.now(),
    compacting: state.compacting,
  };
  emitChange();
}

/** Marks the active live stream as cleanly settled once the authoritative conversation view catches up. */
export function syncAgentStreamWithConversation(activeTurnId: string | null, sessionId?: string): void {
  if (sessionId && state.sessionId && state.sessionId !== sessionId) {
    resetAgentStream();
    return;
  }
  if (
    !activeTurnId &&
    !state.isStreaming &&
    (state.awaitingHydration || state.answerText || state.reasoningText || state.toolCalls.length > 0)
  ) {
    state = {
      ...INITIAL_STATE,
      sessionId: sessionId ?? state.sessionId,
      compacting: state.compacting,
    };
    emitChange();
  }
}

function parseLiveToolArguments(ev: Record<string, unknown>): Record<string, unknown> | undefined {
  if (ev.arguments && typeof ev.arguments === "object" && !Array.isArray(ev.arguments)) {
    return ev.arguments as Record<string, unknown>;
  }
  if (typeof ev.rawArguments === "string" && ev.rawArguments.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(ev.rawArguments);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const MAX_UPSTREAM_UI_CHARS = 320;

function formatUpstreamSnippet(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed) return null;
  const chars = Array.from(collapsed);
  if (chars.length <= MAX_UPSTREAM_UI_CHARS) return collapsed;
  return `${chars.slice(0, MAX_UPSTREAM_UI_CHARS).join("")}…`;
}

function formatTurnFailedError(ev: Record<string, unknown>): string | null {
  const errObj =
    ev.error && typeof ev.error === "object" && !Array.isArray(ev.error)
      ? (ev.error as Record<string, unknown>)
      : undefined;
  const code =
    (typeof ev.code === "string" && ev.code) ||
    (typeof errObj?.code === "string" && errObj.code) ||
    null;

  const proseMessage =
    (typeof ev.message === "string" ? ev.message.trim() : "") ||
    (typeof errObj?.message === "string" ? errObj.message.trim() : "");
  if (proseMessage && proseMessage !== code) return proseMessage;
  if (!code) return null;

  const details =
    (ev.details && typeof ev.details === "object" && !Array.isArray(ev.details)
      ? (ev.details as Record<string, unknown>)
      : undefined) ??
    (errObj?.details && typeof errObj.details === "object" && !Array.isArray(errObj.details)
      ? (errObj.details as Record<string, unknown>)
      : undefined);

  if (details) {
    const parts: string[] = [];
    const pushUnique = (value: string) => {
      if (value && !parts.includes(value)) parts.push(value);
    };
    const transport =
      details.transport && typeof details.transport === "object"
        ? (details.transport as Record<string, unknown>)
        : undefined;
    if (typeof transport?.source === "string" && transport.source) pushUnique(transport.source);
    const status =
      typeof transport?.status === "number"
        ? transport.status
        : typeof details.status === "number"
          ? details.status
          : undefined;
    if (status !== undefined) pushUnique(`HTTP ${status}`);
    if (typeof details.code === "string" && details.code) pushUnique(details.code);
    if (typeof details.reason === "string" && details.reason) pushUnique(details.reason);
    const upstream =
      details.upstream && typeof details.upstream === "object"
        ? (details.upstream as Record<string, unknown>)
        : undefined;
    if (typeof upstream?.type === "string" && upstream.type) pushUnique(upstream.type);
    if (typeof upstream?.code === "string" && upstream.code) pushUnique(upstream.code);
    const upstreamMsg = formatUpstreamSnippet(upstream?.message);
    if (parts.length > 0 && upstreamMsg) return `${code} (${parts.join(", ")}): ${upstreamMsg}`;
    if (parts.length > 0) return `${code} (${parts.join(", ")})`;
    if (upstreamMsg) return `${code}: ${upstreamMsg}`;
  }
  return code;
}

/** Applies a single raw Solaris Agent `"agent:stream"` event payload. Exported for unit tests. */
export function applyAgentStreamEvent(raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const ev = raw as Record<string, unknown>;
  const type = typeof ev.type === "string" ? ev.type : "";
  const sessionId = typeof ev.sessionId === "string" ? ev.sessionId : state.sessionId;
  const evTurnId = typeof ev.turnId === "string" && ev.turnId.length > 0 ? ev.turnId : null;
  const turnId = evTurnId ?? state.turnId;

  // Ignore late events belonging to an older turn that was already superseded by a newer turn.
  const isStaleTurnEvent = Boolean(evTurnId && state.turnId && evTurnId !== state.turnId);

  switch (type) {
    case "turn_started": {
      if (evTurnId && state.turnId === evTurnId && state.isStreaming) {
        return;
      }
      state = {
        ...INITIAL_STATE,
        sessionId,
        turnId,
        isStreaming: true,
        startedAt: Date.now(),
        compacting: state.compacting,
      };
      emitChange();
      return;
    }

    case "delta": {
      if (isStaleTurnEvent && state.isStreaming) return;
      const kind = typeof ev.kind === "string" ? ev.kind : "text";
      const text = typeof ev.text === "string" ? ev.text : "";
      if (!text) return;
      if (kind === "reasoning") {
        state = {
          ...state,
          sessionId,
          turnId,
          isStreaming: true,
          startedAt: state.startedAt ?? Date.now(),
          retrying: null,
          reasoningText: state.reasoningText + text,
          reasoningDone: false,
        };
      } else {
        const separator =
          state.needsTextSeparator &&
          state.answerText.length > 0 &&
          !state.answerText.endsWith("\n\n")
            ? "\n\n"
            : "";
        state = {
          ...state,
          sessionId,
          turnId,
          isStreaming: true,
          awaitingHydration: false,
          settledAt: null,
          startedAt: state.startedAt ?? Date.now(),
          retrying: null,
          reasoningDone: state.reasoningText.length > 0 ? true : state.reasoningDone,
          answerText: state.answerText + separator + text,
          needsTextSeparator: false,
        };
      }
      emitChange();
      return;
    }

    case "attempt_retry": {
      if (isStaleTurnEvent && state.isStreaming) return;
      // Only main turn retries affect the visible assistant draft; ignore sideband/compaction retries.
      const purpose = typeof ev.purpose === "string" ? ev.purpose : "turn";
      if (purpose !== "turn") return;
      const hadDelta = ev.hadDelta === true;
      const nextAttempt =
        typeof ev.nextAttempt === "number" && Number.isFinite(ev.nextAttempt)
          ? ev.nextAttempt
          : typeof ev.failedAttempt === "number" && Number.isFinite(ev.failedAttempt)
            ? ev.failedAttempt + 1
            : 2;
      const maxAttempts =
        typeof ev.maxAttempts === "number" && Number.isFinite(ev.maxAttempts)
          ? ev.maxAttempts
          : 4;
      const delayMs =
        typeof ev.delayMs === "number" && Number.isFinite(ev.delayMs) ? ev.delayMs : 0;
      const code = typeof ev.code === "string" ? ev.code : "transport";
      state = {
        ...state,
        sessionId,
        turnId,
        isStreaming: true,
        startedAt: state.startedAt ?? Date.now(),
        reasoningText: hadDelta ? "" : state.reasoningText,
        reasoningDone: hadDelta ? false : state.reasoningDone,
        answerText: hadDelta ? "" : state.answerText,
        needsTextSeparator: hadDelta ? false : state.needsTextSeparator,
        retrying: { nextAttempt, maxAttempts, delayMs, code },
      };
      emitChange();
      return;
    }

    case "tool": {
      if (isStaleTurnEvent && state.isStreaming) return;
      const callRef =
        (typeof ev.callRef === "string" && ev.callRef) ||
        (typeof ev.callId === "string" && ev.callId) ||
        "";
      const name = typeof ev.name === "string" ? ev.name : "";
      if (!callRef || !name) return;
      const rawStatus = typeof ev.status === "string" ? ev.status : "running";
      const status: LiveToolCall["status"] =
        rawStatus === "failed" ||
        rawStatus === "error" ||
        rawStatus === "not-executed" ||
        ev.isError === true
          ? "error"
          : rawStatus === "completed" || rawStatus === "done" || rawStatus === "succeeded"
            ? "success"
            : "running";

      const argsObj = parseLiveToolArguments(ev);
      const durationMs =
        typeof ev.durationMs === "number" && Number.isFinite(ev.durationMs)
          ? ev.durationMs
          : undefined;
      const errorText =
        typeof ev.error === "string"
          ? ev.error
          : ev.error && typeof ev.error === "object" && typeof (ev.error as Record<string, unknown>).message === "string"
            ? String((ev.error as Record<string, unknown>).message)
            : typeof ev.errorCode === "string"
              ? ev.errorCode
              : undefined;

      const existingIdx = state.toolCalls.findIndex((item) => item.callRef === callRef);
      const nextCalls = [...state.toolCalls];
      if (existingIdx >= 0) {
        const prev = nextCalls[existingIdx]!;
        nextCalls[existingIdx] = {
          ...prev,
          status,
          arguments: argsObj ?? prev.arguments,
          output: ev.result !== undefined ? ev.result : prev.output,
          error: errorText ?? prev.error,
          durationMs:
            durationMs ?? (status !== "running" ? Math.max(1, Date.now() - prev.startedAt) : prev.durationMs),
        };
      } else {
        nextCalls.push({
          id: typeof ev.callId === "string" ? ev.callId : callRef,
          callRef,
          name,
          status,
          arguments: argsObj,
          output: ev.result,
          error: errorText,
          startedAt: Date.now(),
          durationMs,
        });
      }

      state = {
        ...state,
        sessionId,
        turnId,
        isStreaming: true,
        awaitingHydration: false,
        settledAt: null,
        startedAt: state.startedAt ?? Date.now(),
        retrying: null,
        reasoningDone: state.reasoningText.length > 0 ? true : state.reasoningDone,
        needsTextSeparator: state.answerText.length > 0 ? true : state.needsTextSeparator,
        toolCalls: nextCalls,
      };
      emitChange();
      return;
    }

    case "tool_progress": {
      if (isStaleTurnEvent && state.isStreaming) return;
      const callRef =
        (typeof ev.callRef === "string" && ev.callRef) ||
        (typeof ev.callId === "string" && ev.callId) ||
        "";
      const msg =
        (typeof ev.summary === "string" && ev.summary) ||
        (typeof ev.progress === "string" && ev.progress) ||
        (typeof ev.message === "string" && ev.message) ||
        "";
      if (!callRef || !msg) return;
      const idx = state.toolCalls.findIndex((item) => item.callRef === callRef);
      if (idx < 0) return;
      const nextCalls = [...state.toolCalls];
      nextCalls[idx] = { ...nextCalls[idx]!, progress: msg };
      state = { ...state, toolCalls: nextCalls };
      emitChange();
      return;
    }

    case "interaction": {
      if (isStaleTurnEvent && state.isStreaming) return;
      const interactionId = typeof ev.interactionId === "string" ? ev.interactionId : "";
      const kind = typeof ev.kind === "string" ? ev.kind : "";
      const status = typeof ev.status === "string" ? ev.status : "";
      if (kind !== "ask_user" && status !== "pending") {
        if (state.pendingInteraction && state.pendingInteraction.interaction_id === interactionId) {
          state = { ...state, pendingInteraction: null };
          emitChange();
        }
        return;
      }
      if (status === "pending" && interactionId) {
        const payload = (ev.payload && typeof ev.payload === "object"
          ? ev.payload
          : {}) as Record<string, unknown>;
        const options = Array.isArray(payload.options)
          ? payload.options.filter((v): v is string => typeof v === "string")
          : [];
        state = {
          ...state,
          sessionId,
          turnId,
          isStreaming: true,
          startedAt: state.startedAt ?? Date.now(),
          pendingInteraction: {
            interaction_id: interactionId,
            turn_id: turnId ?? "",
            kind: "ask_user",
            question: typeof payload.question === "string" ? payload.question : "",
            options,
            multi_select: payload.multiSelect === true,
            expires_at: typeof ev.expiresAt === "string" ? ev.expiresAt : null,
          },
        };
        emitChange();
      } else if (state.pendingInteraction?.interaction_id === interactionId) {
        state = { ...state, pendingInteraction: null };
        emitChange();
      }
      return;
    }

    case "compaction_started": {
      state = { ...state, compacting: true };
      emitChange();
      return;
    }

    case "compaction_settled": {
      state = { ...state, compacting: false };
      emitChange();
      return;
    }

    case "turn_completed":
    case "turn_cancelled": {
      if (isStaleTurnEvent) return;
      const hasLiveContent =
        state.reasoningText.length > 0 ||
        state.answerText.length > 0 ||
        state.toolCalls.length > 0;
      state = {
        ...state,
        sessionId,
        isStreaming: false,
        awaitingHydration: hasLiveContent,
        settledAt: hasLiveContent ? Date.now() : null,
        reasoningDone: true,
        pendingInteraction: null,
        retrying: null,
        lastError: null,
      };
      emitChange();
      return;
    }

    case "turn_failed": {
      if (isStaleTurnEvent) return;
      const errMsg = formatTurnFailedError(ev);
      state = {
        ...state,
        sessionId,
        isStreaming: false,
        awaitingHydration: false,
        settledAt: null,
        reasoningDone: true,
        pendingInteraction: null,
        retrying: null,
        lastError: errMsg,
      };
      emitChange();
      return;
    }

    default:
      return;
  }
}

/** Subscribes the global agent stream store to Tauri `"agent:stream"` events. */
export async function initAgentStreamListener(): Promise<UnlistenFn> {
  return listen("agent:stream", (event) => {
    applyAgentStreamEvent(event.payload);
  });
}
