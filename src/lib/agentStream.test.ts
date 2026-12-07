import { afterEach, describe, expect, it } from "vitest";
import {
  applyAgentStreamEvent,
  getAgentStreamSnapshot,
  resetAgentStream,
  syncAgentStreamWithConversation,
  syncStartedAgentTurn,
} from "./agentStream";

afterEach(() => {
  resetAgentStream();
});

describe("agentStream store", () => {
  it("accumulates reasoning deltas, answer deltas, tool calls, progress, and settles cleanly", () => {
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t1" });
    expect(getAgentStreamSnapshot().isStreaming).toBe(true);
    expect(getAgentStreamSnapshot().startedAt).not.toBeNull();

    applyAgentStreamEvent({ type: "delta", kind: "reasoning", text: "Checking " });
    applyAgentStreamEvent({ type: "delta", kind: "reasoning", text: "today's plan." });
    expect(getAgentStreamSnapshot().reasoningText).toBe("Checking today's plan.");
    expect(getAgentStreamSnapshot().reasoningDone).toBe(false);

    applyAgentStreamEvent({
      type: "tool",
      callRef: "ref-1",
      callId: "c-1",
      name: "get_cycle_context",
      status: "running",
      arguments: { cycle_id: "day-1" },
    });
    expect(getAgentStreamSnapshot().reasoningDone).toBe(true);
    expect(getAgentStreamSnapshot().toolCalls).toHaveLength(1);
    expect(getAgentStreamSnapshot().toolCalls[0]?.status).toBe("running");

    applyAgentStreamEvent({
      type: "tool_progress",
      callRef: "ref-1",
      message: "Reading tasks",
    });
    expect(getAgentStreamSnapshot().toolCalls[0]?.progress).toBe("Reading tasks");

    applyAgentStreamEvent({
      type: "tool",
      callRef: "ref-1",
      name: "get_cycle_context",
      status: "completed",
      result: { count: 3 },
      durationMs: 42,
    });
    expect(getAgentStreamSnapshot().toolCalls[0]?.status).toBe("success");
    expect(getAgentStreamSnapshot().toolCalls[0]?.durationMs).toBe(42);

    applyAgentStreamEvent({ type: "delta", kind: "text", text: "Here is your plan." });
    expect(getAgentStreamSnapshot().answerText).toBe("Here is your plan.");

    applyAgentStreamEvent({ type: "turn_completed", sessionId: "s1", turnId: "t1" });
    expect(getAgentStreamSnapshot().isStreaming).toBe(false);
    expect(getAgentStreamSnapshot().awaitingHydration).toBe(true);

    syncAgentStreamWithConversation(null, "s1");
    expect(getAgentStreamSnapshot().awaitingHydration).toBe(false);
    expect(getAgentStreamSnapshot().answerText).toBe("");
    expect(getAgentStreamSnapshot().toolCalls).toHaveLength(0);
  });

  it("inserts a paragraph separator when prose resumes after a tool call", () => {
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t3" });
    applyAgentStreamEvent({ type: "delta", kind: "text", text: "Checking today's tasks." });
    applyAgentStreamEvent({
      type: "tool",
      callRef: "ref-sep",
      name: "get_cycle_context",
      status: "completed",
    });
    applyAgentStreamEvent({ type: "delta", kind: "text", text: "All set." });
    expect(getAgentStreamSnapshot().answerText).toBe("Checking today's tasks.\n\nAll set.");
  });

  it("tracks pending ask_user interactions and automatic compaction state", () => {
    applyAgentStreamEvent({ type: "compaction_started", sessionId: "s1" });
    expect(getAgentStreamSnapshot().compacting).toBe(true);

    applyAgentStreamEvent({
      type: "interaction",
      sessionId: "s1",
      turnId: "t1",
      interactionId: "int-1",
      kind: "ask_user",
      status: "pending",
      payload: {
        question: "Focus on today or this week?",
        options: ["Today", "This week"],
        multiSelect: false,
      },
    });
    expect(getAgentStreamSnapshot().pendingInteraction?.question).toBe(
      "Focus on today or this week?",
    );
    expect(getAgentStreamSnapshot().pendingInteraction?.options).toEqual([
      "Today",
      "This week",
    ]);

    applyAgentStreamEvent({
      type: "interaction",
      interactionId: "int-1",
      kind: "ask_user",
      status: "resolved",
    });
    expect(getAgentStreamSnapshot().pendingInteraction).toBeNull();

    applyAgentStreamEvent({ type: "compaction_settled", sessionId: "s1" });
    expect(getAgentStreamSnapshot().compacting).toBe(false);
  });

  it("handles v0.13 attempt_retry draft resets, v0.12 rawArguments/summary, and structured turn_failed", () => {
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t2" });
    applyAgentStreamEvent({ type: "delta", kind: "reasoning", text: "Half reasoning" });
    applyAgentStreamEvent({ type: "delta", kind: "text", text: "Half answer" });

    // Sideband retry must not wipe main turn draft.
    applyAgentStreamEvent({
      type: "attempt_retry",
      purpose: "compaction",
      nextAttempt: 2,
      maxAttempts: 4,
      delayMs: 500,
      code: "transport",
      hadDelta: true,
    });
    expect(getAgentStreamSnapshot().answerText).toBe("Half answer");
    expect(getAgentStreamSnapshot().retrying).toBeNull();

    // Main turn mid-stream retry with hadDelta=true discards partial draft and surfaces retry status.
    applyAgentStreamEvent({
      type: "attempt_retry",
      purpose: "turn",
      nextAttempt: 2,
      maxAttempts: 4,
      delayMs: 750,
      code: "incomplete-stream",
      hadDelta: true,
    });
    expect(getAgentStreamSnapshot().reasoningText).toBe("");
    expect(getAgentStreamSnapshot().answerText).toBe("");
    expect(getAgentStreamSnapshot().retrying).toEqual({
      nextAttempt: 2,
      maxAttempts: 4,
      delayMs: 750,
      code: "incomplete-stream",
    });

    // Next delta clears retrying and streams cleanly.
    applyAgentStreamEvent({ type: "delta", kind: "text", text: "Fresh retry answer" });
    expect(getAgentStreamSnapshot().retrying).toBeNull();
    expect(getAgentStreamSnapshot().answerText).toBe("Fresh retry answer");

    // Tool event with Solaris v0.12+ rawArguments JSON string + summary progress + not-executed status.
    applyAgentStreamEvent({
      type: "tool",
      callRef: "ref-raw",
      callId: "c-raw",
      name: "create_goal",
      status: "running",
      rawArguments: JSON.stringify({ title: "Upgrade SDK" }),
    });
    expect(getAgentStreamSnapshot().toolCalls[0]?.arguments).toEqual({ title: "Upgrade SDK" });

    applyAgentStreamEvent({
      type: "tool_progress",
      callRef: "ref-raw",
      summary: "Saving goal",
    });
    expect(getAgentStreamSnapshot().toolCalls[0]?.progress).toBe("Saving goal");

    applyAgentStreamEvent({
      type: "tool",
      callRef: "ref-raw",
      name: "create_goal",
      status: "not-executed",
      errorCode: "cancelled",
    });
    expect(getAgentStreamSnapshot().toolCalls[0]?.status).toBe("error");
    expect(getAgentStreamSnapshot().toolCalls[0]?.error).toBe("cancelled");

    // Structured v0.13 turn_failed diagnostics without prose error.message.
    applyAgentStreamEvent({
      type: "turn_failed",
      sessionId: "s1",
      turnId: "t2",
      code: "rate-limit",
      details: { status: 429, retryAfterMs: 1500 },
    });
    expect(getAgentStreamSnapshot().isStreaming).toBe(false);
    expect(getAgentStreamSnapshot().retrying).toBeNull();
    expect(getAgentStreamSnapshot().lastError).toBe("rate-limit (HTTP 429)");
  });

  it("clears interrupted turn buffers via syncStartedAgentTurn and ignores stale events from the superseded turn", () => {
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t1" });
    applyAgentStreamEvent({ type: "delta", turnId: "t1", kind: "reasoning", text: "Old thought" });
    applyAgentStreamEvent({ type: "delta", turnId: "t1", kind: "text", text: "Old partial answer" });
    applyAgentStreamEvent({
      type: "interaction",
      sessionId: "s1",
      turnId: "t1",
      interactionId: "ask-old",
      kind: "ask_user",
      status: "pending",
      payload: { question: "Old question?", options: ["A"], multiSelect: false },
    });

    // Interrupt-and-send returns a fresh turnId before turn_started arrives over the event bridge.
    syncStartedAgentTurn("s1", "t2");
    expect(getAgentStreamSnapshot().turnId).toBe("t2");
    expect(getAgentStreamSnapshot().isStreaming).toBe(true);
    expect(getAgentStreamSnapshot().reasoningText).toBe("");
    expect(getAgentStreamSnapshot().answerText).toBe("");
    expect(getAgentStreamSnapshot().pendingInteraction).toBeNull();

    // Late deltas or terminal cancellation events from superseded t1 must not corrupt t2.
    applyAgentStreamEvent({ type: "delta", turnId: "t1", kind: "text", text: "Late old chunk" });
    applyAgentStreamEvent({ type: "turn_cancelled", sessionId: "s1", turnId: "t1" });
    expect(getAgentStreamSnapshot().isStreaming).toBe(true);
    expect(getAgentStreamSnapshot().answerText).toBe("");

    // New turn deltas stream normally and duplicate turn_started for t2 does not wipe them.
    applyAgentStreamEvent({ type: "delta", turnId: "t2", kind: "text", text: "Corrected reply" });
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t2" });
    expect(getAgentStreamSnapshot().answerText).toBe("Corrected reply");

    applyAgentStreamEvent({ type: "turn_completed", sessionId: "s1", turnId: "t2" });
    expect(getAgentStreamSnapshot().isStreaming).toBe(false);
    expect(getAgentStreamSnapshot().awaitingHydration).toBe(true);
  });

  it("surfaces Solaris v0.16 invalid-stream diagnostics even when error.message mirrors code", () => {
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t10" });
    applyAgentStreamEvent({
      type: "turn_failed",
      sessionId: "s1",
      turnId: "t10",
      code: "invalid-stream",
      error: {
        code: "invalid-stream",
        message: "invalid-stream",
        details: { reason: "invalid-delta" },
      },
      details: { reason: "invalid-delta" },
    });
    expect(getAgentStreamSnapshot().lastError).toBe("invalid-stream (invalid-delta)");

    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t11" });
    applyAgentStreamEvent({
      type: "turn_failed",
      sessionId: "s1",
      turnId: "t11",
      code: "invalid-stream",
      error: {
        code: "invalid-stream",
        message: "invalid-stream",
        details: { status: 200, code: "bad_json" },
      },
      details: { status: 200, code: "bad_json" },
    });
    expect(getAgentStreamSnapshot().lastError).toBe("invalid-stream (HTTP 200, bad_json)");

    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t12" });
    applyAgentStreamEvent({
      type: "turn_failed",
      sessionId: "s1",
      turnId: "t12",
      code: "transport",
      error: {
        code: "transport",
        message: "transport",
        details: { transport: { source: "http-response-5xx", status: 503 } },
      },
      details: { transport: { source: "http-response-5xx", status: 503 } },
    });
    expect(getAgentStreamSnapshot().lastError).toBe("transport (http-response-5xx, HTTP 503)");

    // Distinct prose error messages remain prioritized over code-only formatting.
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t13" });
    applyAgentStreamEvent({
      type: "turn_failed",
      sessionId: "s1",
      turnId: "t13",
      code: "custom-error",
      error: { code: "custom-error", message: "Readable failure detail" },
    });
    expect(getAgentStreamSnapshot().lastError).toBe("Readable failure detail");

    // Legacy v0.15 bare invalid-stream without details still formats cleanly.
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t14" });
    applyAgentStreamEvent({
      type: "turn_failed",
      sessionId: "s1",
      turnId: "t14",
      code: "invalid-stream",
      error: { code: "invalid-stream", message: "invalid-stream" },
    });
    expect(getAgentStreamSnapshot().lastError).toBe("invalid-stream");
  });

  it("handles v0.20 conversation_binding and structured compaction_settled without disrupting stream state", () => {
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t20" });
    applyAgentStreamEvent({ type: "compaction_started", sessionId: "s1" });
    expect(getAgentStreamSnapshot().compacting).toBe(true);

    // 18th WatchEvent: live binding fallback or configure() must not disturb active turn deltas.
    applyAgentStreamEvent({
      type: "conversation_binding",
      sessionId: "s1",
      conversationId: "main",
      model: "prov-b/claude-sonnet",
      changedFields: ["model"],
      fallbackReason: "model-unavailable",
    });
    applyAgentStreamEvent({ type: "delta", sessionId: "s1", turnId: "t20", kind: "text", text: "Synced." });
    applyAgentStreamEvent({
      type: "compaction_settled",
      sessionId: "s1",
      status: "committed",
      reason: "budget-threshold",
      stopReason: "stop",
    });

    expect(getAgentStreamSnapshot().compacting).toBe(false);
    expect(getAgentStreamSnapshot().answerText).toBe("Synced.");
    expect(getAgentStreamSnapshot().isStreaming).toBe(true);
  });

  it("surfaces Solaris v1.1.0 upstream code and bounded upstream message in turn_failed", () => {
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t21" });
    applyAgentStreamEvent({
      type: "turn_failed",
      sessionId: "s1",
      turnId: "t21",
      code: "invalid-request",
      error: {
        code: "invalid-request",
        message: "invalid-request",
        details: {
          status: 400,
          upstream: {
            type: "invalid_request_error",
            code: "invalid_schema",
            message: "  Invalid schema\nfor tool foo  ",
          },
        },
      },
      details: {
        status: 400,
        upstream: {
          type: "invalid_request_error",
          code: "invalid_schema",
          message: "  Invalid schema\nfor tool foo  ",
        },
      },
    });
    expect(getAgentStreamSnapshot().lastError).toBe(
      "invalid-request (HTTP 400, invalid_request_error, invalid_schema): Invalid schema for tool foo",
    );

    // Deduplicates upstream.code matching details.code and caps long upstream messages cleanly.
    const longMsg = "A".repeat(400);
    applyAgentStreamEvent({ type: "turn_started", sessionId: "s1", turnId: "t22" });
    applyAgentStreamEvent({
      type: "turn_failed",
      sessionId: "s1",
      turnId: "t22",
      code: "invalid-stream",
      details: {
        status: 200,
        code: "gateway_err",
        upstream: {
          code: "gateway_err",
          message: longMsg,
        },
      },
    });
    expect(getAgentStreamSnapshot().lastError).toBe(
      `invalid-stream (HTTP 200, gateway_err): ${"A".repeat(320)}…`,
    );
  });
});
