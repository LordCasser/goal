/**
 * Coach side panel powered by Solaris Agent runtime + adapted Arc UI components.
 *
 * - Single global session surviving cycle/view changes (`startAgentConversation`)
 * - Live streaming deltas (`agent:stream`): ReasoningBlock, ToolCallGroup, ChatMarkdown
 * - Interactive `ask_user` cards (`AskUserCard`) with primary shortcut selection
 * - Read-only 200-cell ContextWindow popover (automatic compaction only; no manual compact trigger)
 * - CoachComposer with verified model & reasoning effort picker, `/` skills, `@` mentions, and Stop control
 * - Per-turn Copy + Regenerate (`rewindAgentTurn`) and New Conversation (`newAgentSession`)
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type * as React from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { invoke } from "@tauri-apps/api/core";
import { useIsMutating, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarRange,
  CornerDownRight,
  MessageCircleQuestion,
  RotateCcw,
  SquarePen,
  Target,
} from "lucide-react";

import { completeAgentTurn, invalidateAgentEffects, qk } from "../../lib/events";
import {
  cancelAgentTurn,
  getAiSettings,
  getEditorWorkspace,
  getPlannerState,
  getPreviewSummary,
  isAppError,
  newAgentSession,
  resolveAgentInteraction,
  rewindAgentTurn,
  sendAgentMessage,
  setActiveProvider,
  startAgentConversation,
  startPlanning,
  type AgentPageContext,
  type CoachReference,
  type MessageView,
  type PendingInteractionView,
  type Task,
  type TaskNode,
  type TaskSnapshot,
} from "../../lib/ipc";
import {
  resetAgentStream,
  syncAgentStreamWithConversation,
  syncStartedAgentTurn,
  useAgentStream,
  type LiveToolCall,
} from "../../lib/agentStream";
import { errorMessage, formatMessage, t, useTranslation } from "../../lib/i18n";
import { matchesPrimaryShortcut, primaryShortcut } from "../../lib/platform";
import { Button, ProgressDot, cn } from "../../ui";
import { ChatMessage, ChatScrollArea } from "../../ui/ai";
import {
  AskUserCard,
  CoachComposer,
  ContextWindow,
  CopyButton,
  ReasoningBlock,
  StarterPrompts,
  TextShimmer,
  ToolCallGroup,
  type ComposerMentionOption,
  type ComposerModelOption,
  type ComposerSkillOption,
  type ContextWindowBudget,
  type ReasoningBlockLabels,
  type ReasoningEffort,
  type StarterPromptItem,
  type ToolCallItem,
  type ToolCallLabels,
  type ToolCallStatus,
} from "../../components/arc";
import { PanelShell } from "./PanelShell";
import { parseNextSteps } from "./nextSteps";
import { AI_TURN_MUTATION_KEY } from "./PlanWithAI";
import { ChatMarkdown } from "./ChatMarkdown";
import { ThinkingIndicator } from "./ThinkingIndicator";
import { PlanApprovalCard } from "../proposals/PlanApprovalCard";
import { ActionApprovalCard, type PendingAction } from "../proposals/ActionApprovalCard";
import { invalidateTasks } from "../planner/actions";

export type AgentPanelProps = {
  open?: boolean;
  cycleId: string | null;
  pageContext?: AgentPageContext | null;
  onClose: () => void;
  externalPlanning?: boolean;
  planningError?: unknown;
  onClearPlanningError?: () => void;
  initialDraft?: string;
  initialReference?: { reference: CoachReference; requestId: number } | null;
  focusedTaskId?: string | null;
};

/** Tool name -> localized action phrase; unknown tools fall back to their identifier. */
const TOOL_LABEL_KEYS: Record<string, string> = {
  list_cycles: "ai:agent.tool.list_cycles",
  get_calendar: "ai:agent.tool.get_calendar",
  get_month_calendar: "ai:agent.tool.get_month_calendar",
  get_week_calendar: "ai:agent.tool.get_week_calendar",
  calculate_date_offset: "ai:agent.tool.calculate_date_offset",
  calculate_date_diff: "ai:agent.tool.calculate_date_diff",
  get_settings: "ai:agent.tool.get_settings",
  list_reminders: "ai:agent.tool.list_reminders",
  list_repeats: "ai:agent.tool.list_repeats",
  get_pending_changes: "ai:agent.tool.get_pending_changes",
  propose_cycle: "ai:agent.tool.propose_cycle",
  propose_focus_block: "ai:agent.tool.propose_focus_block",
  propose_task_organization: "ai:agent.tool.propose_task_organization",
  propose_day_move: "ai:agent.tool.propose_day_move",
  propose_reminder: "ai:agent.tool.propose_reminder",
  propose_repeat: "ai:agent.tool.propose_repeat",
  propose_settings: "ai:agent.tool.propose_settings",
  load_skill: "ai:agent.tool.load_skill",
  get_period_context: "ai:agent.tool.get_period_context",
  get_planning_issues: "ai:agent.tool.get_planning_issues",
  get_cycle_context: "ai:agent.tool.get_cycle_context",
  get_task_details: "ai:agent.tool.get_task_details",
  start_planning: "ai:agent.tool.start_planning",
  start_goal_setting: "ai:agent.tool.start_goal_setting",
  start_prioritization: "ai:agent.tool.start_prioritization",
  create_long_term_plan: "ai:agent.tool.create_long_term_plan",
  create_weekly_plan: "ai:agent.tool.create_weekly_plan",
  create_daily_plan: "ai:agent.tool.create_daily_plan",
  create_long_term_goal: "ai:agent.tool.create_long_term_goal",
  create_weekly_task: "ai:agent.tool.create_weekly_task",
  create_daily_task: "ai:agent.tool.create_daily_task",
  create_later_task: "ai:agent.tool.create_later_task",
  start_cycle: "ai:agent.tool.start_cycle",
  finish_cycle: "ai:agent.tool.finish_cycle",
  delete_cycle: "ai:agent.tool.delete_cycle",
  copy_uncompleted_tasks: "ai:agent.tool.copy_uncompleted_tasks",
  create_goal: "ai:agent.tool.create_goal",
  update_goal: "ai:agent.tool.update_goal",
  delete_goal: "ai:agent.tool.delete_goal",
  move_goal: "ai:agent.tool.move_goal",
  update_goal_breakdown: "ai:agent.tool.update_goal_breakdown",
  update_prioritization_breakdown: "ai:agent.tool.update_prioritization_breakdown",
  get_review_history: "ai:agent.tool.get_review_history",
  propose_cycle_review: "ai:agent.tool.propose_cycle_review",
  list_trash: "ai:agent.tool.list_trash",
  propose_restore_trash: "ai:agent.tool.propose_restore_trash",
  search_tools: "ai:agent.tool.search_tools",
  recall_context: "ai:agent.tool.recall_context",
  ask_user: "ai:agent.tool.ask_user",
  read_artifact: "ai:agent.tool.read_artifact",
};

const APP_TOOL_TEXT_KEYS: Record<string, string> = {
  start_planning: "ai:agent.app.start_planning",
  start_goal_setting: "ai:agent.app.start_goal_setting",
  start_prioritization: "ai:agent.app.start_prioritization",
};

const SKILL_LABEL_KEYS: Record<string, string> = {
  goal_setting: "ai:agent.skill.goal_setting",
  "goal-clarification": "ai:agent.skill.goal-clarification",
  long_term_planning: "ai:agent.skill.long_term_planning",
  "long-term-planning": "ai:agent.skill.long-term-planning",
  short_term_planning: "ai:agent.skill.short_term_planning",
  weekly_planning: "ai:agent.skill.weekly_planning",
  "weekly-planning": "ai:agent.skill.weekly-planning",
  daily_planning: "ai:agent.skill.daily_planning",
  "daily-planning": "ai:agent.skill.daily-planning",
  period_analysis: "ai:agent.skill.period_analysis",
  "period-analysis": "ai:agent.skill.period-analysis",
  planning_issues: "ai:agent.skill.planning_issues",
  "planning-issues": "ai:agent.skill.planning-issues",
  review: "ai:agent.skill.review",
  "cycle-review": "ai:agent.skill.cycle-review",
  prioritization: "ai:agent.skill.prioritization",
  coach: "ai:agent.skill.coach",
};

const SLASH_SKILL_IDS = [
  "goal-clarification",
  "long-term-planning",
  "weekly-planning",
  "daily-planning",
  "prioritization",
  "cycle-review",
  "period-analysis",
  "planning-issues",
  "coach",
] as const;

const PROVIDER_SETUP_CODES = new Set([
  "no_active_provider",
  "credentials_missing",
  "provider_not_verified",
]);

const MAX_QUICK_REPLIES = 9;

export function AgentPanel({
  open = true,
  cycleId,
  pageContext = null,
  onClose,
  externalPlanning = false,
  planningError,
  onClearPlanningError,
  initialDraft = "",
  initialReference = null,
  focusedTaskId,
}: AgentPanelProps): React.JSX.Element {
  const { t: translate } = useTranslation("ai");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [attachedReferences, setAttachedReferences] = useState<CoachReference[]>([]);
  const [effort, setEffort] = useState<ReasoningEffort>("default");
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const [showLatest, setShowLatest] = useState(false);

  const stream = useAgentStream();

  useEffect(() => {
    // Legacy draft seeding for callers that still pass initialDraft directly.
    if (initialDraft.trim() !== "") {
      setDraft((current) => (current.trim() === "" ? initialDraft : current));
    }
  }, [initialDraft]);

  useEffect(() => {
    if (!initialReference) return;
    const { reference } = initialReference;
    setAttachedReferences((current) => [
      ...current.filter((item) => item.id !== reference.id),
      reference,
    ]);
  }, [initialReference]);

  const addReference = (reference: CoachReference) => {
    setAttachedReferences((current) => [
      ...current.filter((item) => item.id !== reference.id),
      reference,
    ]);
  };

  const removeReference = (id: string) => {
    setAttachedReferences((current) => current.filter((item) => item.id !== id));
  };

  const conversation = useQuery({
    queryKey: qk.agentConversation(),
    queryFn: startAgentConversation,
    refetchIntervalInBackground: true,
    refetchInterval: (query) =>
      query.state.data?.active_turn_id
        ? 1000
        : query.state.data?.expires_at
          ? Math.max(1000, query.state.data.expires_at - Date.now())
          : false,
  });

  const aiSettings = useQuery({
    queryKey: ["ai-settings"],
    queryFn: getAiSettings,
  });

  const plannerState = useQuery({
    queryKey: qk.plannerState(),
    queryFn: getPlannerState,
  });

  const activeWorkspace = useQuery({
    queryKey: qk.editorWorkspace(cycleId ?? ""),
    queryFn: () => getEditorWorkspace(cycleId!),
    enabled: Boolean(cycleId),
  });

  // Share the exact same react-query cache keys as fallback cards so sensitive
  // pending confirmations can render inline inside Arc ToolCallGroup rows.
  const pendingTaskCyclesQuery = useQuery({
    queryKey: qk.pendingTaskCycles(),
    queryFn: () => invoke<string[]>("get_pending_task_cycles"),
  });
  const uniquePendingCycleIds = useMemo(
    () => [...new Set(pendingTaskCyclesQuery.data ?? [])],
    [pendingTaskCyclesQuery.data],
  );
  const pendingPreviewQueries = useQueries({
    queries: uniquePendingCycleIds.map((id) => ({
      queryKey: qk.previewSummary(id),
      queryFn: () => getPreviewSummary(id),
      enabled: Boolean(id),
    })),
  });
  const pendingActionsQuery = useQuery({
    queryKey: qk.agentActions(),
    queryFn: () => invoke<PendingAction[]>("get_agent_actions"),
  });

  const pendingTasksById = useMemo(() => {
    const map = new Map<string, PendingTaskEntry>();
    for (const q of pendingPreviewQueries) {
      const summary = q.data;
      if (!summary) continue;
      for (const task of summary.tasks) {
        map.set(task.id, {
          cycleId: summary.cycle_id,
          task,
          original: summary.originals?.[task.id],
          deletionImpacts: summary.deletion_impacts?.[task.id] ?? [],
        });
      }
    }
    return map;
  }, [pendingPreviewQueries]);

  const pendingActionsById = useMemo(() => {
    const map = new Map<string, PendingAction>();
    for (const item of pendingActionsQuery.data ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [pendingActionsQuery.data]);

  const resolveInlineTask = useMutation({
    mutationKey: qk.agentDecision(),
    mutationFn: async ({
      taskId,
      approve,
    }: {
      cycleId: string;
      taskId: string;
      approve: boolean;
    }) => {
      await invoke("resolve_coach_task_preview", { taskId, approve });
    },
    onSettled: (_data, _err, vars) => {
      invalidateTasks(queryClient, vars.cycleId);
      invalidateAgentEffects(queryClient);
      void queryClient.invalidateQueries({ queryKey: qk.previewSummary(vars.cycleId) });
    },
  });

  const resolveInlineAction = useMutation({
    mutationKey: qk.agentDecision(),
    mutationFn: async ({
      cycleId: sourceCycleId,
      actionId,
      approve,
    }: {
      cycleId: string;
      actionId: string;
      approve: boolean;
    }) => {
      await invoke("resolve_agent_action", { cycleId: sourceCycleId, actionId, approve });
    },
    onSettled: () => invalidateAgentEffects(queryClient),
  });

  // Clear stale live stream buffer only after the persisted conversation catches up
  // so replies never vanish briefly between `turn_completed` and query refetch.
  useEffect(() => {
    if (!conversation.data) return;
    if (stream.sessionId && conversation.data.id !== stream.sessionId) {
      syncAgentStreamWithConversation(conversation.data.active_turn_id, conversation.data.id);
      return;
    }
    if (!conversation.data.active_turn_id && !stream.isStreaming) {
      const turnHydrated =
        !stream.turnId ||
        conversation.data.messages.some(
          (m) => m.turn_id === stream.turnId && m.message_type !== "user",
        );
      const fetchedAfterSettle =
        stream.settledAt === null || conversation.dataUpdatedAt >= stream.settledAt;
      if (turnHydrated || fetchedAfterSettle) {
        syncAgentStreamWithConversation(conversation.data.active_turn_id, conversation.data.id);
      }
    }
  }, [
    conversation.data,
    conversation.dataUpdatedAt,
    stream.sessionId,
    stream.isStreaming,
    stream.awaitingHydration,
    stream.turnId,
    stream.settledAt,
  ]);

  // Restore the session's persisted reasoning effort when loading or resetting a session.
  const serverEffort = conversation.data?.active_effort;
  useEffect(() => {
    if (serverEffort === "low" || serverEffort === "medium" || serverEffort === "high") {
      setEffort(serverEffort);
    } else if (serverEffort === null) {
      setEffort("default");
    }
  }, [conversation.data?.id, serverEffort]);

  const invalidateConversation = () => {
    invalidateAgentEffects(queryClient);
  };

  const send = useMutation({
    mutationKey: AI_TURN_MUTATION_KEY,
    mutationFn: (input: {
      cycleId: string | null;
      text: string;
      focusedTaskId: string | null;
      pageContext: AgentPageContext | null;
      clearDraft: boolean;
      effort: ReasoningEffort;
      skillId: string | null;
      references: CoachReference[];
      interrupt: boolean;
    }) => {
      const hasOptions =
        input.effort !== "default" ||
        input.skillId !== null ||
        input.references.length > 0 ||
        input.interrupt;
      return hasOptions
        ? sendAgentMessage(input.cycleId, input.text, input.focusedTaskId, input.pageContext, {
            effort: input.effort !== "default" ? input.effort : null,
            skill_id: input.skillId,
            references: input.references.length > 0 ? input.references : undefined,
            interrupt: input.interrupt || undefined,
          })
        : sendAgentMessage(input.cycleId, input.text, input.focusedTaskId, input.pageContext);
    },
    onSuccess: (result, input) => {
      completeAgentTurn(queryClient, result);
      if (result.status === "started") {
        syncStartedAgentTurn(result.conversation_id, result.turn_id ?? null);
      }
      if (input.clearDraft) {
        setDraft((current) => (current.trim() === input.text ? "" : current));
        setSelectedSkillId(null);
        setAttachedReferences([]);
      }
    },
    onSettled: invalidateConversation,
  });

  const startPlan = useMutation({
    mutationKey: AI_TURN_MUTATION_KEY,
    mutationFn: (input: { cycleId: string; pageContext: AgentPageContext | null }) =>
      startPlanning(input.cycleId, input.pageContext),
    onSuccess: (result) => {
      completeAgentTurn(queryClient, result);
      if (result.status === "started") {
        syncStartedAgentTurn(result.conversation_id, result.turn_id ?? null);
      }
    },
    onSettled: invalidateConversation,
  });

  const startFresh = useMutation({
    mutationFn: () => newAgentSession(),
    onSuccess: (view) => {
      resetAgentStream();
      setSelectedSkillId(null);
      setAttachedReferences([]);
      queryClient.setQueryData(qk.agentConversation(), view);
    },
    onSettled: invalidateConversation,
  });

  const stopTurn = useMutation({
    mutationFn: () => cancelAgentTurn(),
    onSettled: invalidateConversation,
  });

  const rewind = useMutation({
    mutationKey: AI_TURN_MUTATION_KEY,
    mutationFn: (args: { pointId: string; prompt?: string; references?: CoachReference[] }) =>
      rewindAgentTurn({
        pointId: args.pointId,
        resendPrompt: args.prompt ?? null,
        cycleId,
        focusedTaskId: focusedTaskId ?? null,
        pageContext,
        effort: effort !== "default" ? effort : null,
        references: args.references,
      }),
    onSuccess: (result) => {
      completeAgentTurn(queryClient, result);
      if (result.status === "started") {
        syncStartedAgentTurn(result.conversation_id, result.turn_id ?? null);
      }
    },
    onSettled: invalidateConversation,
  });

  const answerInteraction = useMutation({
    mutationFn: ({
      interactionId,
      response,
    }: {
      interactionId: string;
      response: Record<string, unknown>;
    }) => resolveAgentInteraction(interactionId, response),
    onSettled: invalidateConversation,
  });

  const switchModel = useMutation({
    mutationFn: ({ providerId, modelId }: { providerId: string; modelId: string }) =>
      setActiveProvider(providerId, modelId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["ai-settings"] });
      void queryClient.invalidateQueries({ queryKey: qk.agentConversation() });
    },
  });

  const clearTransientErrors = () => {
    send.reset();
    startPlan.reset();
    startFresh.reset();
    stopTurn.reset();
    rewind.reset();
    answerInteraction.reset();
    switchModel.reset();
    resolveInlineTask.reset();
    resolveInlineAction.reset();
    onClearPlanningError?.();
  };

  const handleClose = () => {
    clearTransientErrors();
    onClose();
  };

  const actionError =
    rewind.error ??
    answerInteraction.error ??
    switchModel.error ??
    stopTurn.error ??
    startFresh.error ??
    null;

  const deciding = useIsMutating({ mutationKey: qk.agentDecision() }) > 0;
  const globallyBusy = useIsMutating({ mutationKey: AI_TURN_MUTATION_KEY }) > 0;
  const serverTurnActive = Boolean(conversation.data?.active_turn_id) || stream.isStreaming;
  const submitLocked = globallyBusy || externalPlanning || deciding || stopTurn.isPending;
  const busy = globallyBusy || externalPlanning || serverTurnActive;

  const messages = [...(conversation.data?.messages ?? [])].sort(
    (a, b) => a.sequence_number - b.sequence_number,
  );
  const transcript = buildTranscript(messages);
  const lastMessage = messages[messages.length - 1];

  // Track which pending sensitive confirmations are already rendered inline inside
  // Arc ToolCallGroup rows so the bottom footer never duplicates them.
  const inlineClaimed = useMemo(() => {
    const taskIds = new Set<string>();
    const actionIds = new Set<string>();
    for (const message of messages) {
      const p = message.payload;
      if (p.kind !== "function_result" || p.is_error || !isRecord(p.result)) continue;
      if (p.result.status !== "proposed") continue;
      const targetKind = p.result.action_id ? "action" : "task";
      const targetId =
        typeof (p.result.action_id ?? p.result.task_id) === "string"
          ? String(p.result.action_id ?? p.result.task_id)
          : null;
      if (!targetId) continue;
      const hasReceipt = messages.some(
        (item) =>
          item.sequence_number > message.sequence_number &&
          item.payload.kind === "app_tool_result" &&
          item.payload.name === "approval_decision" &&
          isRecord(item.payload.result) &&
          item.payload.result.target_kind === targetKind &&
          item.payload.result.target_id === targetId,
      );
      if (hasReceipt) continue;
      if (targetKind === "task" && pendingTasksById.has(targetId)) {
        taskIds.add(targetId);
      } else if (targetKind === "action" && pendingActionsById.has(targetId)) {
        actionIds.add(targetId);
      }
    }
    return { taskIds, actionIds };
  }, [messages, pendingTasksById, pendingActionsById]);

  const activeInteraction: PendingInteractionView | null =
    stream.pendingInteraction ?? conversation.data?.pending_interactions?.[0] ?? null;

  const quickOptions =
    !busy &&
    !activeInteraction &&
    lastMessage?.payload.kind === "model_text" &&
    !lastMessage.payload.cancelled
      ? parseNextSteps(lastMessage.payload.text).options.slice(0, MAX_QUICK_REPLIES)
      : [];

  const submitMessage = (
    text: string,
    clearDraft: boolean,
    overrideSkillId?: string | null,
    overrideReferences?: CoachReference[],
    interrupt = false,
  ) => {
    const trimmed = text.trim();
    const refsToSend = overrideReferences ?? (clearDraft ? attachedReferences : []);
    const shouldInterrupt = Boolean(interrupt && serverTurnActive);
    const canSubmit = shouldInterrupt ? !submitLocked : !busy && !deciding;
    if ((trimmed === "" && refsToSend.length === 0) || !canSubmit) return;
    clearTransientErrors();
    followLatest.current = true;
    setShowLatest(false);
    const refCycleId = refsToSend.find((r) => r.cycle_id)?.cycle_id ?? null;
    const refTaskId = refsToSend.find((r) => r.task_id)?.task_id ?? null;
    send.mutate({
      cycleId: cycleId ?? refCycleId,
      text: trimmed,
      focusedTaskId: refTaskId ?? focusedTaskId ?? null,
      pageContext,
      clearDraft,
      effort,
      skillId: overrideSkillId !== undefined ? overrideSkillId : selectedSkillId,
      references: refsToSend,
      interrupt: shouldInterrupt,
    });
  };

  // Primary shortcuts pick either a single-select `ask_user` option or `<next_steps>` reply.
  const onPanelKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const panel = event.currentTarget;
    const hasBlockingModal = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].some(
      (dialog) =>
        !dialog.hidden &&
        dialog.getAttribute("aria-hidden") !== "true" &&
        !dialog.hasAttribute("inert"),
    );
    if (
      panel.hidden ||
      panel.getAttribute("aria-hidden") === "true" ||
      panel.hasAttribute("inert") ||
      event.defaultPrevented ||
      hasBlockingModal
    ) {
      return;
    }
    const digit = /^([1-9])$/.exec(event.key);
    if (!digit) return;
    const shortcutKey = digit[1];
    if (shortcutKey === undefined || !matchesPrimaryShortcut(event, shortcutKey)) return;
    const idx = Number(shortcutKey) - 1;

    if (activeInteraction && !activeInteraction.multi_select) {
      const choice = activeInteraction.options[idx];
      if (choice !== undefined && !answerInteraction.isPending) {
        event.preventDefault();
        answerInteraction.mutate({
          interactionId: activeInteraction.interaction_id,
          response: { selected: [choice] },
        });
      }
      return;
    }

    const option = quickOptions[idx];
    if (option === undefined) return;
    event.preventDefault();
    submitMessage(option, false);
  };

  const messageCount = messages.length;
  useEffect(() => {
    const el = scrollRef.current;
    if (el && followLatest.current) el.scrollTop = el.scrollHeight;
  }, [
    messageCount,
    conversation.data?.revision,
    send.isPending,
    stream.answerText.length,
    stream.reasoningText.length,
    stream.toolCalls.length,
    activeInteraction?.interaction_id,
  ]);

  const activeSkill = conversation.data?.active_skill ?? null;
  const skillLabel =
    activeSkill !== null && activeSkill !== "none"
      ? translate(SKILL_LABEL_KEYS[activeSkill] ?? activeSkill)
      : "";
  const skillSubtitle =
    activeSkill !== null && activeSkill !== "none"
      ? translate("agent.skillActive", { skill: skillLabel })
      : undefined;

  const reasoningLabels: ReasoningBlockLabels = useMemo(
    () => ({
      thinking: translate("agent.reasoning.thinking"),
      thoughtFor: (time) => translate("agent.reasoning.thoughtFor", { time }),
      thoughtProcess: translate("agent.reasoning.thoughtProcess"),
      stopped: translate("agent.reasoning.stopped"),
      stoppedAfter: (time) => translate("agent.reasoning.stoppedAfter", { time }),
      interrupted: translate("agent.reasoning.interrupted"),
      copyReasoning: translate("agent.reasoning.copy"),
      copied: translate("agent.copied"),
      done: translate("agent.reasoning.done"),
    }),
    [translate],
  );

  const toolLabels: ToolCallLabels = useMemo(
    () => ({
      usingCount: (count) => translate("agent.tools.using", { count }),
      usedCount: (count) => translate("agent.tools.used", { count }),
      input: translate("agent.tools.input"),
      output: translate("agent.tools.output"),
      copy: translate("agent.tools.copy"),
      copied: translate("agent.copied"),
      showMoreLines: (count) => translate("agent.tools.showMoreLines", { count }),
      showLess: translate("agent.tools.showLess"),
      statusLabels: {
        running: translate("agent.tools.status.running"),
        success: translate("agent.tools.status.success"),
        proposed: translate("agent.tools.status.proposed"),
        confirmed: translate("agent.tools.status.confirmed"),
        rejected: translate("agent.tools.status.rejected"),
        error: translate("agent.tools.status.error"),
      },
    }),
    [translate],
  );

  const verifiedModels: ComposerModelOption[] = useMemo(() => {
    const list: ComposerModelOption[] = [];
    for (const provider of aiSettings.data?.providers ?? []) {
      if (provider.archived || provider.connection_verified_at === null) continue;
      for (const model of provider.models) {
        list.push({
          providerId: provider.id,
          providerName: provider.name,
          modelId: model.model_id,
          supportsTools: model.supports_tools,
        });
      }
    }
    return list;
  }, [aiSettings.data]);

  const slashSkills: ComposerSkillOption[] = useMemo(
    () =>
      SLASH_SKILL_IDS.map((id) => ({
        id,
        label: translate(`agent.skill.${id}`),
        hint: translate(`agent.skillHint.${id}`),
      })),
    [translate],
  );

  const contextMentions: ComposerMentionOption[] = useMemo(() => {
    const list: ComposerMentionOption[] = [];
    const visibleCycles = (plannerState.data?.cycles ?? []).filter(
      (cycle) => !cycle.archived && cycle.title.trim() !== "",
    );
    for (const cycle of visibleCycles.slice(0, 8)) {
      list.push({
        id: `cycle:${cycle.id}`,
        label: cycle.title,
        meta: translate(`issue.${cycle.type}`, { defaultValue: cycle.type }),
        kind: "cycle",
        cycleId: cycle.id,
      });
    }
    const flatTasks: TaskNode[] = [];
    const visitTasks = (nodes: TaskNode[]) => {
      for (const task of nodes) {
        if (task.proposal === null && task.title.trim() !== "") {
          flatTasks.push(task);
        }
        if (task.children && task.children.length > 0) {
          visitTasks(task.children);
        }
      }
    };
    visitTasks(activeWorkspace.data?.tasks ?? []);
    for (const task of flatTasks.slice(0, 12)) {
      list.push({
        id: `task:${task.id}`,
        label: task.title,
        meta: activeWorkspace.data?.cycle?.title ?? translate("issue.currentPlan"),
        kind: "task",
        cycleId: cycleId ?? activeWorkspace.data?.cycle?.id ?? null,
        taskId: task.id,
      });
    }
    return list;
  }, [plannerState.data, activeWorkspace.data, cycleId, translate]);

  const starterItems: StarterPromptItem[] = useMemo(() => {
    if (pageContext?.view === "calendar") {
      return [
        {
          id: "calendar-balance",
          title: translate("agent.starter.calendarTitle"),
          hint: translate("agent.starter.calendarHint"),
          prompt: translate("agent.starter.calendarPrompt"),
          icon: "calendar",
          skillId: "daily-planning",
        },
        {
          id: "prioritize",
          title: translate("agent.starter.prioritizeTitle"),
          hint: translate("agent.starter.prioritizeHint"),
          prompt: translate("agent.starter.prioritizePrompt"),
          icon: "prioritize",
          skillId: "prioritization",
        },
        {
          id: "review",
          title: translate("agent.starter.reviewTitle"),
          hint: translate("agent.starter.reviewHint"),
          prompt: translate("agent.starter.reviewPrompt"),
          icon: "review",
          skillId: "cycle-review",
        },
      ];
    }
    return [
      {
        id: "clarify",
        title: translate("agent.starter.clarifyTitle"),
        hint: translate("agent.starter.clarifyHint"),
        prompt: translate("agent.starter.clarifyPrompt"),
        icon: "goals",
        skillId: "goal-clarification",
      },
      {
        id: "prioritize",
        title: translate("agent.starter.prioritizeTitle"),
        hint: translate("agent.starter.prioritizeHint"),
        prompt: translate("agent.starter.prioritizePrompt"),
        icon: "prioritize",
        skillId: "prioritization",
      },
      {
        id: "review",
        title: translate("agent.starter.reviewTitle"),
        hint: translate("agent.starter.reviewHint"),
        prompt: translate("agent.starter.reviewPrompt"),
        icon: "review",
        skillId: "cycle-review",
      },
    ];
  }, [pageContext?.view, translate]);

  const idleMinutes = conversation.data?.context_idle_minutes ?? 15;
  const rawBudget = conversation.data?.context_budget ?? null;
  const compactingNow = stream.compacting || Boolean(rawBudget?.compacting);

  const contextBudget: ContextWindowBudget | null = rawBudget
    ? {
        model: rawBudget.model,
        contextTokens: rawBudget.context_tokens,
        estimatedInputTokens: rawBudget.estimated_input_tokens,
        reservedOutputTokens: rawBudget.reserved_output_tokens,
        headroomTokens: rawBudget.headroom_tokens,
        softTriggerTokens: rawBudget.soft_trigger_tokens,
        ratio: rawBudget.ratio,
        compacting: compactingNow,
        cacheReadTokens: conversation.data?.usage?.cache_read,
        cacheHitRate: conversation.data?.usage?.cache_hit_rate,
        idleMinutes,
      }
    : null;

  const liveDedupe = useMemo(() => {
    const persistedCallIds = new Set<string>();
    const persistedProse: string[] = [];
    const persistedReasoning: string[] = [];
    if (stream.turnId) {
      for (const msg of messages) {
        if (msg.turn_id !== stream.turnId) continue;
        const p = msg.payload;
        if (p.kind === "function_call") {
          persistedCallIds.add(p.id);
        } else if (p.kind === "function_result") {
          persistedCallIds.add(p.tool_call_id);
        } else if (p.kind === "model_text") {
          if (p.text.trim()) persistedProse.push(p.text.trim());
          if (p.reasoning?.trim()) persistedReasoning.push(p.reasoning.trim());
        }
      }
    }
    return { persistedCallIds, persistedProse, persistedReasoning };
  }, [messages, stream.turnId]);

  const liveReasoningText = useMemo(
    () => stripPersistedPrefixes(stream.reasoningText, liveDedupe.persistedReasoning),
    [stream.reasoningText, liveDedupe.persistedReasoning],
  );

  const liveAnswerText = useMemo(
    () => stripPersistedPrefixes(stream.answerText, liveDedupe.persistedProse),
    [stream.answerText, liveDedupe.persistedProse],
  );

  const liveToolItems: ToolCallItem[] = useMemo(
    () =>
      stream.toolCalls
        .filter(
          (tc: LiveToolCall) =>
            tc.name !== "ask_user" &&
            !liveDedupe.persistedCallIds.has(tc.callRef) &&
            !liveDedupe.persistedCallIds.has(tc.id),
        )
        .map((tc: LiveToolCall) => {
          const label = TOOL_LABEL_KEYS[tc.name] ? translate(TOOL_LABEL_KEYS[tc.name]!) : tc.name;
          return {
            id: tc.callRef,
            name: tc.name,
            title: label,
            runningTitle: tc.progress ? `${label}: ${tc.progress}` : label,
            status: tc.status,
            input: tc.arguments,
            output: tc.output,
            error: tc.error,
            durationMs: tc.durationMs,
          };
        }),
    [stream.toolCalls, liveDedupe.persistedCallIds, translate],
  );

  const hasLiveTurnOutput =
    (stream.isStreaming || stream.awaitingHydration) &&
    (liveReasoningText.length > 0 || liveToolItems.length > 0 || liveAnswerText.length > 0);

  const activeProviderId =
    aiSettings.data?.active_provider?.id ?? conversation.data?.active_model?.provider_id ?? null;
  const activeModelId =
    aiSettings.data?.active_model_id ?? conversation.data?.active_model?.model_id ?? null;

  return (
    <PanelShell
      open={open}
      label={translate("agent.coach")}
      title={translate("agent.coach")}
      headerDetails={
        <>
          {skillSubtitle && (
            <span
              className="min-w-0 flex-1 truncate text-caption text-secondary"
              title={skillSubtitle}
            >
              {skillLabel}
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {contextBudget ? (
              <RadixPopover.Root>
                <RadixPopover.Trigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-6 items-center gap-1 rounded-full border border-light bg-subtle px-2 text-[11px] tabular-nums text-secondary transition-colors hover:bg-hover hover:text-primary"
                    title={translate("agent.context.triggerTitle")}
                    aria-label={translate("agent.context.aria")}
                  >
                    {compactingNow ? (
                      <TextShimmer active>{`${Math.round(contextBudget.ratio * 100)}%`}</TextShimmer>
                    ) : (
                      <span>{`${Math.round(contextBudget.ratio * 100)}%`}</span>
                    )}
                  </button>
                </RadixPopover.Trigger>
                <RadixPopover.Portal>
                  <RadixPopover.Content
                    side="bottom"
                    align="end"
                    sideOffset={8}
                    className="outline-none focus-visible:outline-none"
                    style={{ zIndex: 70 }}
                  >
                    <ContextWindow
                      budget={contextBudget}
                      labels={{
                        ariaLabel: translate("agent.context.aria"),
                        usedOf: (total) => translate("agent.context.usedOf", { total }),
                        perCell: (tokens) => translate("agent.context.perCell", { tokens }),
                        autoCompactLine: (percent) =>
                          translate("agent.context.autoCompactLine", { percent }),
                        categories: {
                          system: translate("agent.context.system"),
                          tools: translate("agent.context.tools"),
                          context: translate("agent.context.context"),
                          messages: translate("agent.context.messages"),
                          free: translate("agent.context.free"),
                          reserve: translate("agent.context.reserve"),
                        },
                        compactingNow: translate("agent.compacting"),
                        autoCompactHint: (thresholdPercent) =>
                          translate("agent.context.autoCompactHint", { percent: thresholdPercent }),
                        nearLimitHint: translate("agent.context.nearLimitHint"),
                        idleResetHint: (minutes) =>
                          translate("agent.context.idleResetHint", { minutes }),
                        cacheReadNote: (tokens, hitRate) =>
                          hitRate
                            ? translate("agent.context.cacheReadWithRateNote", {
                                tokens,
                                rate: hitRate,
                              })
                            : translate("agent.context.cacheReadNote", { tokens }),
                      }}
                    />
                  </RadixPopover.Content>
                </RadixPopover.Portal>
              </RadixPopover.Root>
            ) : (
              <span
                className="shrink-0 text-[11px] tabular-nums text-hint"
                title={translate("agent.contextRetentionTitle", { minutes: idleMinutes })}
                aria-label={translate("agent.contextRetentionAria", { minutes: idleMinutes })}
              >
                {translate("agent.contextRetentionValue", { minutes: idleMinutes })}
              </span>
            )}
            <button
              type="button"
              disabled={busy || deciding || startFresh.isPending || messageCount === 0}
              aria-label={translate("agent.newChat")}
              title={translate("agent.newChat")}
              onClick={() => {
                clearTransientErrors();
                startFresh.mutate();
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-secondary transition-colors hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </>
      }
      onClose={handleClose}
      onKeyDown={onPanelKeyDown}
    >
      <div className="relative min-h-0 flex-1">
        <ChatScrollArea
          ref={scrollRef}
          data-testid="coach-messages"
          className="h-full px-4 pb-6"
          onScroll={(event) => {
            const el = event.currentTarget;
            followLatest.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
            setShowLatest(!followLatest.current);
          }}
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            {conversation.isPending && (
              <p className="text-caption text-hint">{translate("agent.openingConversation")}</p>
            )}
            {conversation.isError && (
              <p className="text-caption text-danger">{errorText(conversation.error)}</p>
            )}

            {transcript.map((entry, idx) => {
              const prev = idx > 0 ? transcript[idx - 1] : null;
              const entryTurnId = entry.turnId;
              const prevTurnId = prev ? prev.turnId : null;
              const isNewTurn = prev !== null && entryTurnId !== prevTurnId;
              const isUserEntry =
                entry.kind === "message" && entry.message.payload.kind === "text";
              const spacingClass = isNewTurn || isUserEntry ? "mt-2.5" : "";
              if (entry.kind === "tools") {
                return (
                  <div key={entry.id} className={spacingClass}>
                    <ToolActivity
                      messages={entry.messages}
                      decisions={messages}
                      toolLabels={toolLabels}
                      pendingTasksById={pendingTasksById}
                      pendingActionsById={pendingActionsById}
                      decisionDisabled={busy || deciding}
                      pendingDecisionId={
                        resolveInlineTask.isPending
                          ? resolveInlineTask.variables?.taskId
                          : resolveInlineAction.isPending
                            ? resolveInlineAction.variables?.actionId
                            : undefined
                      }
                      onResolveTask={(targetCycleId, taskId, approve) =>
                        resolveInlineTask.mutate({ cycleId: targetCycleId, taskId, approve })
                      }
                      onResolveAction={(sourceCycleId, actionId, approve) =>
                        resolveInlineAction.mutate({ cycleId: sourceCycleId, actionId, approve })
                      }
                    />
                  </div>
                );
              }
              if (entry.kind === "qa") {
                return (
                  <div key={entry.id} className={spacingClass}>
                    <AskUserTranscriptRow
                      question={entry.question}
                      answer={entry.answer}
                      status={entry.status}
                    />
                  </div>
                );
              }
              return (
                <div key={entry.id} className={spacingClass}>
                  <MessageRow
                    message={entry.message}
                    isIntermediateProse={entry.isIntermediateProse}
                    quickOptions={entry.message.id === lastMessage?.id ? quickOptions : undefined}
                    onPickOption={(text) => submitMessage(text, false)}
                    reasoningLabels={reasoningLabels}
                    canRegenerate={!busy && !deciding}
                    onRegenerate={(pointId, prompt, refs) => {
                      clearTransientErrors();
                      rewind.mutate({ pointId, prompt, references: refs });
                    }}
                  />
                </div>
              );
            })}

            {hasLiveTurnOutput && (
              <ChatMessage role="assistant">
                {liveReasoningText.length > 0 && (
                  <ReasoningBlock
                    reasoning={liveReasoningText}
                    status={stream.reasoningDone ? "done" : "thinking"}
                    variant="plain"
                    labels={reasoningLabels}
                  />
                )}
                {liveToolItems.length > 0 && (
                  <ToolCallGroup
                    calls={liveToolItems}
                    active={stream.isStreaming}
                    labels={toolLabels}
                    regionAriaLabel={translate("agent.toolTrace")}
                  />
                )}
                {liveAnswerText.length > 0 && (
                  <ChatMarkdown isStreaming={stream.isStreaming}>
                    {parseNextSteps(liveAnswerText).body}
                  </ChatMarkdown>
                )}
              </ChatMessage>
            )}

            {compactingNow && (
              <p className="text-caption text-secondary">
                <TextShimmer active>{translate("agent.compacting")}</TextShimmer>
              </p>
            )}

            {stream.retrying && !compactingNow && (
              <p className="text-caption text-secondary">
                <TextShimmer active>
                  {translate("agent.retrying", {
                    attempt: stream.retrying.nextAttempt,
                    max: stream.retrying.maxAttempts,
                  })}
                </TextShimmer>
              </p>
            )}

            {activeInteraction && (
              <AskUserCard
                key={activeInteraction.interaction_id}
                interactionId={activeInteraction.interaction_id}
                question={activeInteraction.question}
                options={activeInteraction.options}
                multiSelect={activeInteraction.multi_select}
                disabled={answerInteraction.isPending}
                ariaLabel={translate("agent.askUser.aria")}
                customPlaceholder={translate("agent.askUser.customPlaceholder")}
                submitLabel={translate("agent.askUser.submit")}
                onRespond={(interactionId, response) => {
                  clearTransientErrors();
                  answerInteraction.mutate({ interactionId, response });
                }}
              />
            )}

            {busy && !hasLiveTurnOutput && !activeInteraction && !stream.retrying && <ThinkingIndicator />}

            {planningError != null && (
              <p role="alert" className="text-caption text-danger">
                {errorText(planningError)}
              </p>
            )}
            {(conversation.data?.last_error || stream.lastError) && (
              <p className="flex items-start gap-1.5 text-caption text-danger">
                <ProgressDot tone="alert" className="mt-1.5 shrink-0" />
                <span className="min-w-0 break-words">
                  {conversation.data?.last_error ?? stream.lastError}
                </span>
              </p>
            )}

            {conversation.isSuccess && messageCount === 0 && !busy && !activeInteraction && (
              <StarterPrompts
                intro={translate("agent.intro")}
                disabled={busy || deciding}
                items={starterItems}
                primaryAction={
                  <Button
                    variant="secondary"
                    size="compact"
                    loading={startPlan.isPending}
                    disabled={busy || deciding || cycleId === null}
                    onClick={() => {
                      if (cycleId !== null) {
                        clearTransientErrors();
                        startPlan.mutate({ cycleId, pageContext });
                      }
                    }}
                  >
                    {translate("agent.startPlanning")}
                  </Button>
                }
                onSelect={(item) => {
                  setDraft(item.prompt);
                  if (item.skillId) setSelectedSkillId(item.skillId);
                }}
              />
            )}
            {startPlan.isError && (
              <p className="text-caption text-danger">{errorText(startPlan.error)}</p>
            )}
          </div>
        </ChatScrollArea>

        {showLatest && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <Button
              size="icon"
              variant="secondary"
              className="pointer-events-auto h-8 w-8 rounded-full bg-content shadow-sm"
              aria-label={translate("agent.latestMessage")}
              title={translate("agent.latestMessage")}
              onClick={() => {
                const el = scrollRef.current;
                if (el) {
                  el.scrollTo({
                    top: el.scrollHeight,
                    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                      ? "instant"
                      : "smooth",
                  });
                }
                followLatest.current = true;
                setShowLatest(false);
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 5v14m-6-6 6 6 6-6" />
              </svg>
            </Button>
          </div>
        )}
      </div>

      <footer className="shrink-0 border-t border-light px-4 py-3">
        <ChatScrollArea className="max-h-[30vh] space-y-2 empty:hidden [&:not(:empty)]:mb-2.5">
          <PlanApprovalCard disabled={busy} excludeTaskIds={inlineClaimed.taskIds} />
          <ActionApprovalCard disabled={busy} excludeActionIds={inlineClaimed.actionIds} />
        </ChatScrollArea>

        {(resolveInlineTask.isError || resolveInlineAction.isError) && (
          <p role="alert" className="mb-2 text-caption text-danger">
            {errorText(resolveInlineTask.error ?? resolveInlineAction.error)}
          </p>
        )}

        {actionError != null && (
          <p role="alert" className="mb-2 text-caption text-danger">
            {errorText(actionError)}
          </p>
        )}

        {send.isError && (
          <div className="mb-2 flex flex-col gap-0.5">
            <p className="text-caption text-danger">{errorText(send.error)}</p>
            {isAppError(send.error) && PROVIDER_SETUP_CODES.has(send.error.code) && (
              <p className="text-caption text-secondary">{translate("agent.providerSetup")}</p>
            )}
          </div>
        )}

        <CoachComposer
          value={draft}
          onValueChange={setDraft}
          onSubmit={({ text, skillId, interrupt }) =>
            submitMessage(text, true, skillId, undefined, interrupt)
          }
          onStop={
            serverTurnActive
              ? () => {
                  stopTurn.reset();
                  stopTurn.mutate();
                }
              : undefined
          }
          busy={serverTurnActive}
          disabled={submitLocked}
          models={verifiedModels}
          activeProviderId={activeProviderId}
          activeModelId={activeModelId}
          onSelectModel={(providerId, modelId) => {
            clearTransientErrors();
            switchModel.mutate({ providerId, modelId });
          }}
          effort={effort}
          onEffortChange={setEffort}
          skills={slashSkills}
          mentions={contextMentions}
          selectedSkillId={selectedSkillId}
          onSelectSkill={setSelectedSkillId}
          references={attachedReferences}
          onAddReference={addReference}
          onRemoveReference={removeReference}
          labels={{
            inputLabel: translate("agent.messageLabel"),
            placeholder: translate("agent.messagePlaceholder"),
            placeholderBusy: translate("agent.messagePlaceholderBusy"),
            placeholderWithRef: translate("agent.messagePlaceholderWithRef"),
            sendLabel: translate("agent.sendMessage"),
            interruptSendLabel: translate("agent.interruptAndSend"),
            stopLabel: translate("agent.stopGenerating"),
            hint: translate("agent.enterHint"),
            busyHint: translate("agent.busyHint"),
            interruptHint: translate("agent.interruptHint"),
            skillsMenuTitle: translate("agent.composer.skillsTitle"),
            mentionsMenuTitle: translate("agent.composer.mentionsTitle"),
            modelMenuLabel: translate("agent.composer.modelMenu"),
            noVerifiedModel: translate("agent.composer.noModel"),
            effortHeading: translate("agent.composer.effortHeading"),
            effortOptions: {
              default: translate("agent.composer.effort.default"),
              low: translate("agent.composer.effort.low"),
              medium: translate("agent.composer.effort.medium"),
              high: translate("agent.composer.effort.high"),
            },
            insertSkillTitle: translate("agent.composer.insertSkill"),
            insertMentionTitle: translate("agent.composer.insertMention"),
            removeSkillAria: (skill) => translate("agent.composer.removeSkill", { skill }),
            referencesAria: translate("agent.composer.referencesAria"),
            removeReferenceAria: (title) => translate("agent.composer.removeReference", { title }),
          }}
        />
      </footer>
    </PanelShell>
  );
}

type TranscriptEntry =
  | { kind: "message"; id: string; turnId: string; message: MessageView; isIntermediateProse: boolean }
  | { kind: "tools"; id: string; turnId: string; messages: MessageView[] }
  | {
      kind: "qa";
      id: string;
      turnId: string;
      question: string;
      answer: string | null;
      status: "answered" | "timed_out" | "cancelled";
    };

function buildTranscript(messages: MessageView[]): TranscriptEntry[] {
  const askUserQuestions = new Map<string, string>();
  const lastToolSeqByTurn = new Map<string, number>();

  for (const msg of messages) {
    if (msg.payload.kind === "function_call") {
      const prevMax = lastToolSeqByTurn.get(msg.turn_id) ?? -1;
      if (msg.sequence_number > prevMax) {
        lastToolSeqByTurn.set(msg.turn_id, msg.sequence_number);
      }
      if (msg.payload.name === "ask_user" && isRecord(msg.payload.arguments)) {
        const q = msg.payload.arguments.question;
        if (typeof q === "string" && q.trim() !== "") {
          askUserQuestions.set(msg.payload.id, q.trim());
        }
      }
    }
  }

  const out: TranscriptEntry[] = [];
  for (const message of messages) {
    const p = message.payload;
    // Pending ask_user is shown via AskUserCard; completed ask_user renders cleanly as a Q&A row.
    if (p.kind === "function_call" && p.name === "ask_user") {
      continue;
    }
    if (p.kind === "function_result" && p.name === "ask_user") {
      const question = askUserQuestions.get(p.tool_call_id) ?? "";
      const parsed = parseAskUserResult(p.result, p.is_error);
      out.push({
        kind: "qa",
        id: message.id,
        turnId: message.turn_id,
        question,
        answer: parsed.answer,
        status: parsed.status,
      });
      continue;
    }

    const receipt =
      p.kind === "app_tool_result" && p.name === "approval_decision";
    const tool =
      !receipt && ["function_call", "function_result", "app_tool_result"].includes(p.kind);
    const previous = out[out.length - 1];

    if (tool) {
      if (previous?.kind === "tools" && previous.turnId === message.turn_id) {
        previous.messages.push(message);
      } else {
        out.push({
          kind: "tools",
          id: message.id,
          turnId: message.turn_id,
          messages: [message],
        });
      }
      continue;
    }

    // Merge back-to-back reasoning-only steps within the same turn to avoid visual fragmentation.
    if (
      p.kind === "model_text" &&
      !p.cancelled &&
      parseNextSteps(p.text).body.trim() === "" &&
      p.reasoning &&
      p.reasoning.trim() !== "" &&
      previous?.kind === "message" &&
      previous.turnId === message.turn_id &&
      previous.message.payload.kind === "model_text" &&
      !previous.message.payload.cancelled &&
      parseNextSteps(previous.message.payload.text).body.trim() === "" &&
      previous.message.payload.reasoning
    ) {
      previous.message = {
        ...previous.message,
        payload: {
          ...previous.message.payload,
          reasoning: `${previous.message.payload.reasoning}\n\n${p.reasoning}`,
        },
      };
      continue;
    }

    const isIntermediateProse =
      p.kind === "model_text" &&
      (lastToolSeqByTurn.get(message.turn_id) ?? -1) > message.sequence_number;

    out.push({
      kind: "message",
      id: message.id,
      turnId: message.turn_id,
      message,
      isIntermediateProse,
    });
  }
  return out;
}

function parseAskUserResult(
  result: unknown,
  isError: boolean,
): { answer: string | null; status: "answered" | "timed_out" | "cancelled" } {
  if (!isRecord(result)) {
    return { answer: null, status: isError ? "cancelled" : "answered" };
  }
  const code = typeof result.code === "string" ? result.code : undefined;
  const status = typeof result.status === "string" ? result.status : undefined;
  if (
    status === "expired" ||
    status === "timed_out" ||
    result.timedOut === true ||
    code === "ask-user-timed-out"
  ) {
    return { answer: null, status: "timed_out" };
  }
  if (status === "cancelled" || code === "cancelled" || isError) {
    return { answer: null, status: "cancelled" };
  }
  const source = isRecord(result.response) ? result.response : result;
  const parts: string[] = [];
  if (Array.isArray(source.selected)) {
    const chosen = source.selected
      .filter((item): item is string => typeof item === "string" && item.trim() !== "")
      .join(t("ai:common.listSeparator"));
    if (chosen) parts.push(chosen);
  }
  if (typeof source.text === "string" && source.text.trim() !== "") {
    parts.push(source.text.trim());
  } else if (typeof source.answer === "string" && source.answer.trim() !== "") {
    parts.push(source.answer.trim());
  }
  return {
    answer: parts.length > 0 ? parts.join(" · ") : null,
    status: "answered",
  };
}

function AskUserTranscriptRow({
  question,
  answer,
  status,
}: {
  question: string;
  answer: string | null;
  status: "answered" | "timed_out" | "cancelled";
}) {
  const { t: translate } = useTranslation("ai");
  return (
    <div
      className="flex flex-col gap-1 border-l-2 border-light py-0.5 pl-2.5"
      data-testid="ask-user-qa"
    >
      {question && (
        <div className="flex items-start gap-1.5 text-caption text-secondary">
          <MessageCircleQuestion
            size={13}
            strokeWidth={1.75}
            className="mt-0.5 shrink-0 text-hint"
            aria-hidden="true"
          />
          <span className="min-w-0 break-words">{question}</span>
        </div>
      )}
      <div className={question ? "pl-5" : ""}>
        {status === "answered" && answer ? (
          <span className="inline-flex max-w-full items-center break-words rounded-md border border-light bg-subtle px-2 py-0.5 text-caption font-medium text-primary">
            {answer}
          </span>
        ) : (
          <span className="text-caption text-hint">
            {status === "timed_out"
              ? translate("agent.askUser.timedOut")
              : translate("agent.askUser.cancelled")}
          </span>
        )}
      </div>
    </div>
  );
}

function MessageRow({
  message,
  isIntermediateProse = false,
  quickOptions,
  onPickOption,
  reasoningLabels,
  canRegenerate,
  onRegenerate,
}: {
  message: MessageView;
  isIntermediateProse?: boolean;
  quickOptions?: string[];
  onPickOption?: (text: string) => void;
  reasoningLabels: ReasoningBlockLabels;
  canRegenerate: boolean;
  onRegenerate: (pointId: string, prompt?: string, references?: CoachReference[]) => void;
}) {
  const { t: translate } = useTranslation("ai");
  const payload = message.payload;
  switch (payload.kind) {
    case "text": {
      const refs = payload.references ?? [];
      if (refs.length === 0) {
        return <ChatMessage role="user">{payload.text}</ChatMessage>;
      }
      return (
        <ChatMessage role="user">
          <div className={cn("flex flex-wrap items-center gap-1.5", payload.text ? "mb-1.5" : "")}>
            {refs.map((ref) => (
              <span
                key={ref.id}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-light bg-content px-2 py-0.5 text-[11.5px] leading-tight text-primary"
                title={ref.detail ?? ref.title}
              >
                {ref.kind === "issue" ? (
                  <Target size={11} strokeWidth={1.75} className="shrink-0 text-focus" aria-hidden="true" />
                ) : ref.kind === "cycle" ? (
                  <CalendarRange size={11} strokeWidth={1.75} className="shrink-0 text-hint" aria-hidden="true" />
                ) : (
                  <CornerDownRight size={11} strokeWidth={1.75} className="shrink-0 text-hint" aria-hidden="true" />
                )}
                <span className="max-w-[160px] truncate font-medium">{ref.title}</span>
                {ref.badge && (
                  <>
                    <span className="text-hint" aria-hidden="true">·</span>
                    <span className="max-w-[110px] truncate text-secondary">{ref.badge}</span>
                  </>
                )}
              </span>
            ))}
          </div>
          {payload.text && <span>{payload.text}</span>}
        </ChatMessage>
      );
    }
    case "model_text": {
      const parsed = parseNextSteps(payload.text);
      const isCancelled = payload.cancelled === true;
      const hasBody = parsed.body.trim().length > 0;
      const showOptions =
        !isCancelled &&
        quickOptions !== undefined &&
        quickOptions.length > 0 &&
        onPickOption !== undefined;
      const canShowRegenerate = canRegenerate && Boolean(payload.rewind_point_id);
      const showActions =
        !isIntermediateProse && (hasBody || (isCancelled && canShowRegenerate));
      return (
        <ChatMessage role="assistant">
          {payload.reasoning && payload.reasoning.trim().length > 0 && (
            <ReasoningBlock
              reasoning={payload.reasoning}
              status={isCancelled ? "stopped" : "done"}
              variant="plain"
              labels={reasoningLabels}
            />
          )}
          {parsed.body !== "" && <ChatMarkdown>{parsed.body}</ChatMarkdown>}
          {isCancelled && hasBody && (
            <p className="text-caption text-hint">
              {translate(
                payload.truncated ? "agent.stoppedReplyTruncated" : "agent.stoppedReply",
              )}
            </p>
          )}
          {showActions && (
            <div className="flex items-center gap-1 opacity-75 transition-opacity hover:opacity-100 focus-within:opacity-100">
              {hasBody && (
                <CopyButton
                  value={parsed.body}
                  label={translate("agent.copyReply")}
                  copiedLabel={translate("agent.copied")}
                  iconOnly
                  variant="plain"
                />
              )}
              {canShowRegenerate && payload.rewind_point_id && (
                <button
                  type="button"
                  aria-label={translate("agent.regenerate")}
                  title={translate("agent.regenerate")}
                  onClick={() =>
                    onRegenerate(
                      payload.rewind_point_id!,
                      payload.user_prompt_for_retry,
                      payload.user_references_for_retry,
                    )
                  }
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-secondary transition-colors hover:bg-hover hover:text-primary"
                >
                  <RotateCcw size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          {showOptions && onPickOption !== undefined && (
            <div className="flex w-full flex-col gap-1.5">
              {quickOptions.map((option, index) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => onPickOption(option)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md border border-light px-3 py-2 text-left",
                    "text-menu text-primary transition-colors duration-100 hover:bg-hover",
                  )}
                >
                  <span className="min-w-0 truncate">{option}</span>
                  <span className="shrink-0 text-caption tabular-nums text-hint">
                    {primaryShortcut(String(index + 1))}
                  </span>
                </button>
              ))}
            </div>
          )}
        </ChatMessage>
      );
    }
    case "app_tool_result": {
      const receipt =
        payload.name === "approval_decision" && isRecord(payload.result)
          ? formatApprovalReceipt(payload.result)
          : null;
      return receipt ? (
        <p role="status" className="coach-message flex items-start gap-2 text-body text-primary">
          <span aria-hidden="true" className="text-secondary">
            ✓
          </span>
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{receipt}</span>
        </p>
      ) : null;
    }
    case "function_call":
    case "function_result":
      return null;
  }
}

type PendingTaskEntry = {
  cycleId: string;
  task: Task;
  original?: TaskSnapshot;
  deletionImpacts: string[];
};

/** Collapses one turn's persisted tool trace into Arc ToolCallGroup with inline sensitive approvals. */
function ToolActivity({
  messages,
  decisions,
  toolLabels,
  pendingTasksById,
  pendingActionsById,
  decisionDisabled = false,
  pendingDecisionId,
  onResolveTask,
  onResolveAction,
}: {
  messages: MessageView[];
  decisions: MessageView[];
  toolLabels: ToolCallLabels;
  pendingTasksById: Map<string, PendingTaskEntry>;
  pendingActionsById: Map<string, PendingAction>;
  decisionDisabled?: boolean;
  pendingDecisionId?: string;
  onResolveTask: (cycleId: string, taskId: string, approve: boolean) => void;
  onResolveAction: (sourceCycleId: string, actionId: string, approve: boolean) => void;
}) {
  const { t: translate } = useTranslation("ai");

  type StepAcc = {
    id: string;
    name: string;
    text: string;
    failed: boolean;
    complete: boolean;
    proposed: boolean;
    applied: boolean;
    decision?: string;
    targetKind?: "task" | "action";
    targetId?: string;
    input?: Record<string, unknown>;
    output?: unknown;
    durationMs?: number;
  };

  const steps = new Map<string, StepAcc>();
  for (const message of messages) {
    const p = message.payload;
    if (p.kind === "function_call") {
      if (!steps.has(p.id)) {
        const label = TOOL_LABEL_KEYS[p.name] ? translate(TOOL_LABEL_KEYS[p.name]!) : p.name;
        steps.set(p.id, {
          id: p.id,
          name: p.name,
          text: translate("agent.stepIncomplete", { label }),
          failed: false,
          complete: false,
          proposed: false,
          applied: false,
          input: isRecord(p.arguments) ? p.arguments : undefined,
          durationMs: p.duration_ms ?? undefined,
        });
      }
    } else if (p.kind === "function_result") {
      const prev = steps.get(p.tool_call_id);
      const result = isRecord(p.result) ? p.result : {};
      const proposed = result.status === "proposed";
      const applied = !p.is_error && result.status === "applied";
      const targetKind: "task" | "action" = result.action_id ? "action" : "task";
      const rawTargetId = result.action_id ?? result.task_id;
      const targetId = typeof rawTargetId === "string" ? rawTargetId : undefined;
      const receipt =
        proposed && targetId
          ? decisions.find(
              (item) =>
                item.sequence_number > message.sequence_number &&
                item.payload.kind === "app_tool_result" &&
                item.payload.name === "approval_decision" &&
                isRecord(item.payload.result) &&
                item.payload.result.target_kind === targetKind &&
                item.payload.result.target_id === targetId,
            )
          : undefined;
      const receiptResult =
        receipt?.payload.kind === "app_tool_result" && isRecord(receipt.payload.result)
          ? receipt.payload.result
          : undefined;
      const decision = receiptResult ? String(receiptResult.decision) : undefined;
      const text = receiptResult
        ? formatApprovalReceipt(receiptResult)
        : functionResultText(p.name, p.result, p.is_error);
      steps.set(p.tool_call_id, {
        id: p.tool_call_id,
        name: p.name,
        text: text ?? functionResultText(p.name, p.result, p.is_error),
        failed: p.is_error,
        complete: !p.is_error,
        proposed: proposed && !decision,
        applied,
        decision,
        targetKind,
        targetId,
        input: prev?.input,
        output: p.result,
        durationMs: p.duration_ms ?? prev?.durationMs,
      });
    } else if (p.kind === "app_tool_result") {
      const text = APP_TOOL_TEXT_KEYS[p.name]
        ? translate(APP_TOOL_TEXT_KEYS[p.name]!)
        : translate("agent.updatedPlanningContext");
      steps.set(message.id, {
        id: message.id,
        name: p.name,
        text,
        failed: false,
        complete: true,
        proposed: false,
        applied: false,
        output: p.result,
      });
    }
  }

  const entries = [...steps.values()];
  const incomplete = entries.filter((step) => !step.complete).length;
  const reads = entries.filter((step) => step.complete && step.name.startsWith("get_")).length;
  const appliedCount = entries.filter((step) => step.applied).length;
  const proposed = entries.filter((step) => step.proposed).length;
  const confirmed = entries.filter((step) => step.decision === "applied").length;
  const rejected = entries.filter((step) => step.decision === "rejected").length;
  const summary = incomplete
    ? translate("agent.incompleteSteps", { count: incomplete })
    : [
        reads ? translate("agent.reads", { count: reads }) : "",
        appliedCount ? translate("agent.appliedChanges", { count: appliedCount }) : "",
        proposed ? translate("agent.pendingChanges", { count: proposed }) : "",
        confirmed ? translate("agent.confirmedChanges", { count: confirmed }) : "",
        rejected ? translate("agent.rejectedChanges", { count: rejected }) : "",
      ]
        .filter(Boolean)
        .join(" · ") ||
      (entries.every((step) => step.name === "load_skill" || step.name.startsWith("start_"))
        ? translate("agent.preparedContext")
        : translate("agent.completedSteps", { count: entries.length }));

  const items: ToolCallItem[] = entries.map((step) => {
    const status: ToolCallStatus = step.failed
      ? "error"
      : step.decision === "applied"
        ? "confirmed"
        : step.decision === "rejected"
          ? "rejected"
          : step.proposed
            ? "proposed"
            : step.complete
              ? "success"
              : "running";

    const base: ToolCallItem = {
      id: step.id,
      name: step.name,
      title: step.text,
      status,
      input: step.input,
      output: step.output,
      error: step.failed ? resultDetail(step.output) || undefined : undefined,
      durationMs: step.durationMs,
    };

    if (status === "proposed" && step.targetId) {
      if (step.targetKind === "task") {
        const entry = pendingTasksById.get(step.targetId);
        if (entry) {
          const isDelete = entry.task.proposal === "delete";
          const title = isDelete
            ? translate("agent.confirmTitle.deleteTask", { title: entry.task.title })
            : entry.task.title;
          const impact =
            entry.deletionImpacts.length > 0
              ? translate("proposals.deleteRelated", {
                  items: entry.deletionImpacts.join(translate("common.listSeparator")),
                })
              : typeof step.input?.rationale === "string"
                ? step.input.rationale
                : undefined;
          return {
            ...base,
            title,
            message: impact,
            destructive: isDelete,
            approveLabel: isDelete
              ? translate("proposals.confirmDelete")
              : translate("proposals.confirmChange"),
            denyLabel: translate("proposals.reject"),
            approveAriaLabel: translate("proposals.applyTask", { title: entry.task.title }),
            denyAriaLabel: translate("proposals.rejectTask", { title: entry.task.title }),
            decisionDisabled: decisionDisabled || !entry.original,
            decisionPending: pendingDecisionId === entry.task.id,
            onApprove: () => onResolveTask(entry.cycleId, entry.task.id, true),
            onDeny: () => onResolveTask(entry.cycleId, entry.task.id, false),
          };
        }
      } else {
        const action = pendingActionsById.get(step.targetId);
        if (action) {
          const actionSummary = action.summary_key
            ? formatMessage({ key: action.summary_key, args: {} })
            : action.summary || step.text;
          const detailsText = action.details
            .map((detail) => formatMessage(detail))
            .filter(Boolean)
            .join(" · ");
          const destructive =
            action.summary_key.includes(".delete") ||
            action.summary_key.includes(".stop") ||
            step.name === "propose_day_move";
          return {
            ...base,
            title: actionSummary,
            message: detailsText || action.rationale || undefined,
            destructive,
            approveLabel: destructive
              ? translate("proposals.confirmDelete")
              : translate("proposals.apply"),
            denyLabel: translate("proposals.reject"),
            approveAriaLabel: `${translate("proposals.apply")}: ${actionSummary}`,
            denyAriaLabel: `${translate("proposals.reject")}: ${actionSummary}`,
            decisionDisabled: decisionDisabled || action.state === "applying",
            decisionPending: pendingDecisionId === action.id,
            onApprove: () => onResolveAction(action.source_cycle_id, action.id, true),
            onDeny: () => onResolveAction(action.source_cycle_id, action.id, false),
          };
        }
      }
    }

    return base;
  });

  return (
    <ToolCallGroup
      calls={items}
      active={false}
      defaultOpen={false}
      autoCollapse={false}
      summaryOverride={summary}
      toggleAriaLabel={(open, label) =>
        `${label}，${open ? translate("agent.collapse") : translate("agent.viewProcess")}`
      }
      regionAriaLabel={translate("agent.toolTrace")}
      labels={toolLabels}
    />
  );
}

function functionResultText(name: string, result: unknown, failed: boolean): string {
  const label = TOOL_LABEL_KEYS[name] ? t(TOOL_LABEL_KEYS[name]!) : name;
  if (failed) {
    const detail = resultDetail(result);
    return detail === ""
      ? t("ai:agent.resultFailed", { label })
      : t("ai:agent.resultFailedDetail", { label, detail });
  }
  if (isRecord(result) && result["status"] === "proposed") {
    return t("ai:agent.resultProposed");
  }
  if (isRecord(result) && result["status"] === "applied") {
    const title =
      typeof result["title"] === "string" && result["title"].trim() !== ""
        ? result["title"].trim()
        : "";
    if (title) {
      return t("ai:agent.resultAppliedTitle", { label, title });
    }
    if (typeof result["summary_key"] === "string" && result["summary_key"] !== "") {
      return formatMessage({ key: result["summary_key"], args: {} });
    }
    return t("ai:agent.resultApplied", { label });
  }
  return t("ai:agent.resultCompleted", { label });
}

function resultDetail(result: unknown): string {
  if (!isRecord(result)) return "";
  if (isRecord(result.error)) {
    const errObj = result.error;
    const code = typeof errObj.code === "string" ? errObj.code.trim() : "";
    const msg = typeof errObj.message === "string" ? errObj.message.trim() : "";
    const details = isRecord(errObj.details) ? errObj.details : undefined;
    const hints: string[] = [];
    if (typeof details?.reason === "string" && details.reason.trim()) {
      hints.push(details.reason.trim());
    }
    if (typeof details?.field === "string" && details.field.trim()) {
      hints.push(details.field.trim());
    }
    const base = msg && msg !== code ? msg : code;
    if (base) {
      return hints.length > 0 && !base.includes(hints[0]!)
        ? `${base} (${hints.join(", ")})`
        : base;
    }
  }
  for (const key of ["error", "message", "detail"]) {
    const value = result[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return "";
}

function formatApprovalReceipt(result: Record<string, unknown>): string | null {
  const structured = isRecord(result.result) ? { ...result, ...result.result } : result;
  if (typeof structured.summary_key !== "string" || !structured.summary_key) {
    return typeof result.text === "string" ? result.text : null;
  }
  const summary = formatMessage({ key: structured.summary_key, args: {} });
  const rawDetails = Array.isArray(structured.details) ? structured.details : [];
  const detailMessages = rawDetails.map((detail) => {
    if (isRecord(detail) && typeof detail.key === "string" && isRecord(detail.args)) {
      return { key: detail.key, args: detail.args };
    }
    return typeof detail === "string" ? detail : "";
  });
  const status =
    typeof structured.decision === "string" &&
    ["applied", "rejected", "closed"].includes(structured.decision)
      ? formatMessage({ key: `backend-actions:receipt.${structured.decision}`, args: {} })
      : "";
  const operation =
    structured.operation === "task_preview" || structured.target_kind === "task"
      ? "task"
      : "action";
  if (operation === "task") {
    const titleDetail = rawDetails.find(
      (detail) => isRecord(detail) && isRecord(detail.args) && typeof detail.args.title === "string",
    );
    const title =
      titleDetail && isRecord(titleDetail.args) && typeof titleDetail.args.title === "string"
        ? titleDetail.args.title
        : detailMessages.map((detail) => formatMessage(detail)).join(" · ");
    const receipt = formatMessage({
      key: "backend-actions:receipt.task",
      args: { status, summary, title },
    });
    const destination = detailMessages.find(
      (detail) => typeof detail !== "string" && detail.key === "backend-actions:task.destination",
    );
    return destination ? `${receipt} ${formatMessage(destination)}` : receipt;
  }
  return formatMessage({
    key: "backend-actions:receipt.action",
    args: { status, summary, details: detailMessages },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripPersistedPrefixes(liveText: string, persistedChunks: string[]): string {
  let remaining = liveText.trimStart();
  if (!remaining || persistedChunks.length === 0) return remaining;
  for (const chunk of persistedChunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    if (remaining === trimmed) return "";
    if (remaining.startsWith(trimmed)) {
      remaining = remaining.slice(trimmed.length).trimStart();
    }
  }
  return remaining;
}

function errorText(error: unknown): string {
  return errorMessage(error);
}
