/**
 * Wire types for the IPC boundary, derived 1:1 from the Rust definitions
 * (src-tauri/src/domain/* and src-tauri/src/service/*).
 *
 * serde on the Rust side does NOT rename to camelCase: every field keeps its
 * snake_case name (`cycle_type`, `parent_id`, …) and enums carrying
 * `#[serde(rename_all = "lowercase")]` travel as lowercase string literals.
 * `Option<T>` arrives as `T | null`. The one explicit rename is
 * `Cycle.cycle_type`, serialized as `type` via `#[serde(rename = "type")]`.
 *
 * Input types mark `Option` fields optional (`?: T | null`): serde accepts a
 * missing key for `Option` fields (deserializing `None`), so callers may omit
 * them. Output fields are always present unless the Rust side skips them
 * (the only skip is `Subtask.children` while empty).
 */

/** `domain::cycle::CycleType`. `month` is the product's "Long-term cycle". */
export type CycleType = "session" | "day" | "week" | "month";

/** `domain::cycle::LATER_CYCLE_ID` — id of the permanent Do Later container. */
export const LATER_CYCLE_ID = "later";

export type ProgressCheck = { kind: "once"; date: string } | { kind: "repeat"; every_days: number };

/** One row of `cycles`, as it travels across IPC (`domain::cycle::Cycle`). */
export interface Cycle {
  id: string;
  title: string;
  /** Serialized as `type` (`#[serde(rename = "type")]`). */
  type: CycleType;
  parent_id: string | null;
  /** Linked daily task for a focus block; null when the block is unassociated. */
  task_id: string | null;
  position: number;
  archived: boolean;
  started: boolean;
  finished: boolean;
  /** Wall-clock milliseconds since the Unix epoch. */
  started_at: number | null;
  finished_at: number | null;
  /** Milliseconds; null = duration not set yet (commitment not made). */
  duration: number | null;
  /** Accumulated focus time in milliseconds. */
  focused_time: number;
  /** Local dates `YYYY-MM-DD`; never UTC-derived, so "which day" cannot drift. */
  starts_on: string | null;
  ends_on: string | null;
  /**
   * Composite calendar identity (`day:…` / `week:…` / `long-term:…:…`);
   * null for sessions and the Later container.
   */
  calendar_key: string | null;
  /** Template this session was generated from; cleared, never cascaded. */
  repeat_id: string | null;
  /** Long-term checkpoint policy; absent old cycles use their midpoint. */
  progress_check?: ProgressCheck | null;
  /** Milliseconds since the Unix epoch. */
  created_at: number;
}

/**
 * `domain::cycle::LifecycleState`. Not serialized over IPC — the Rust side
 * derives it from the `started` / `finished` flags, so the frontend derives it
 * the same way. `null` mirrors the flag combination the DB CHECK
 * (`NOT (started = 0 AND finished = 1)`) makes unrepresentable.
 */
export type LifecycleState = "not_started" | "started" | "finished";

export function lifecycleOf(cycle: Cycle): LifecycleState | null {
  if (cycle.finished) return cycle.started ? "finished" : null;
  return cycle.started ? "started" : "not_started";
}

/** `domain::task::Subtask`. `children` is skipped while empty, hence optional. */
export interface Subtask {
  title: string;
  completed: boolean;
  children?: Subtask[];
}

/** Arbitrary JSON, matching `serde_json::Value`. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** `domain::proposal::ProposalKind`. */
export type ProposalKind = "upsert" | "delete";

/** The planning intent retained while a task lives in the Later container. */
export type LaterPlanType = "month" | "week" | "day";

/** `domain::task::Task` — goals, week items, daily tasks and subtasks alike. */
export interface Task {
  id: string;
  cycle_id: string;
  /** Later intent; null means a direct/legacy Later item (treated as month), and is always null outside Later. */
  later_plan_type: LaterPlanType | null;
  parent_id: string | null;
  title: string;
  note: string;
  subtasks: Subtask[];
  position: number;
  completed: boolean;
  goal_breakdown: Json | null;
  /**
   * Clarity flags are tri-state: null = "never evaluated", false = "evaluated
   * and fine" — the two mean different things and must not collapse
   * (spec: 清晰度标记三态语义).
   */
  needs_refinement: boolean | null;
  needs_breakdown: boolean | null;
  root_color_key: string | null;
  copied_from_task_id: string | null;
  /** Non-null marks a pending agent proposal; committed data is always null. */
  proposal: ProposalKind | null;
  created_at: number;
}

/** `domain::task::TaskNode` — `Task` is `#[serde(flatten)]`ed into it. */
export interface TaskNode extends Task {
  children: TaskNode[];
  /** Subtasks rendered as Markdown for AI context and sessions. */
  subtasks_markdown: string;
  /** Accumulated focus time from linked focus blocks, in milliseconds. */
  focused_time: number;
}

/** Read-only episodes derived from current daily task titles and direct goal links. */
export interface TaskContinuity {
  title: string;
  parent_goal_id: string | null;
  selected_episode_index: number;
  episodes: Array<{
    started_on: string;
    last_recorded_on: string;
    completed: boolean;
    elapsed_days: number;
    recorded_days: number;
    records: Array<{ task_id: string; date: string; note: string; completed: boolean }>;
  }>;
}

/** First-level cross-plan item linked by its direct parent task. */
export interface DirectLinkedChild {
  id: string;
  title: string;
  cycle_type: "week" | "day";
  starts_on: string | null;
  completed: boolean;
}

/** `domain::repeat::Repeat`. */
export interface Repeat {
  id: string;
  title: string;
  /** Milliseconds; copied into newly generated sessions. */
  duration: number;
  position: number;
  /** Archived templates ("Stop repeating") stop generating instances. */
  archived: boolean;
}

/** `service::cycles::PlannerState` — the full planner working set. */
export interface PlannerState {
  /** All visible month/week/day cycles; the frontend groups them by parent. */
  cycles: Cycle[];
  /** The permanent Do Later container. */
  later: Cycle;
}

/** `service::cycles::CreateCycleArgs`. */
export interface CreateCycleArgs {
  /** `month` | `week` | `day`; sessions go through `addSession` instead. */
  cycle_type: "month" | "week" | "day";
  parent_id?: string | null;
  /** Long-term only: 1, 3 or 6 product months (28 days each). */
  duration_months?: number | null;
  /** Explicit long-term start and optional end, mutually exclusive with duration_months. */
  starts_on?: string | null;
  ends_on?: string | null;
  progress_check?: ProgressCheck | null;
  /** Optional; dated cycles derive a title from their bounds when absent. */
  title?: string | null;
  /** Day cycles: `YYYY-MM-DD`. Defaults to today (local). */
  date?: string | null;
}

/** `service::cycles::AddSessionArgs`. */
export interface AddSessionArgs {
  day_cycle_id: string;
  title: string;
  /** Milliseconds; null leaves the focus block without a set duration. */
  duration_ms?: number | null;
  /** Optional committed task from the same day. */
  task_id?: string | null;
  position?: number | null;
}

/** `service::cycles::CycleDeletionPreview`. */
export interface CycleDeletionPreview {
  cycle_id: string;
  /** null = deletable; otherwise the stable guard code to map copy from. */
  guard_code: string | null;
  guard_message: string | null;
  descendant_cycles: number;
  tasks: number;
  started_sessions: number;
  total_focus_blocks: number;
  confirmation_token: string;
}

export interface TaskDeletionPreview {
  task_id: string;
  descendant_tasks: number;
  /** Focus blocks linked to this task and all descendants. */
  total_focus_blocks: number;
  /** Linked focus blocks currently running. */
  started_focus_count: number;
  confirmation_token: string;
}

/** `service::tasks::AddTaskArgs`. */
export interface AddTaskArgs {
  cycle_id: string;
  title: string;
  /** Subtask row this new row hangs under; must live in the same cycle. */
  parent_id?: string | null;
  position?: number | null;
  subtasks?: Subtask[] | null;
  /** Manual long-term goals default to "needs refinement" when omitted. */
  needs_refinement?: boolean | null;
  needs_breakdown?: boolean | null;
}

/**
 * `service::tasks::TaskPatch`. Omitted (or null) fields stay unchanged.
 * Note: resetting a clarity flag to "unevaluated" is not expressible here —
 * JSON null deserializes to the outer `None` ("leave unchanged") of serde's
 * `Option<Option<bool>>`, never to "set to NULL".
 */
export interface TaskPatch {
  title?: string | null;
  note?: string | null;
  subtasks?: Subtask[] | null;
  completed?: boolean | null;
  goal_breakdown?: Json | null;
  needs_refinement?: boolean | null;
  needs_breakdown?: boolean | null;
}

/**
 * `service::editor::EditorWorkspace`. `cycle` is null when the cycle does not
 * exist or is archived — callers render an empty state, not an error.
 */
export interface EditorWorkspace {
  cycle: Cycle | null;
  tasks: TaskNode[];
  work_mix: { total: number; long_term: number; weekly_standalone: number; daily_standalone: number; unresolved: number } | null;
}

/** `service::proposals::PreviewSummary`. */
export interface PreviewSummary {
  cycle_id: string;
  count: number;
  /** Pending rows with their proposed content, for the highlight pass. */
  tasks: Task[];
  originals: Record<string, TaskSnapshot>;
  deletion_impacts: Record<string, string[]>;
}

/** Existing proposal snapshot; returned only for review, never edited by UI. */
export type TaskSnapshot = Omit<Task, "id" | "cycle_id" | "proposal" | "copied_from_task_id" | "title" | "note" | "completed" | "subtasks" | "position" | "created_at"> & {
  original_exists: boolean;
  title: string | null;
  note?: string | null;
  completed: boolean | null;
  subtasks: Subtask[] | null;
  position: number | null;
  created_at: number | null;
};

/** `service::repeats::RepeatPatch` — edits future instances only. */
export interface RepeatPatch {
  title?: string | null;
  duration?: number | null;
  position?: number | null;
}

/** `service::settings::Settings`. */
export interface Settings {
  locale: import("./i18n").Locale;
  /** null until the user's week start day has been determined (1=Mon…7=Sun). */
  week_start_day: number | null;
  /** Preferred surface theme; null until first chosen (client defaults to white). */
  theme: Theme | null;
  /** Whether relationship lines are shown in the planner; disabled by default. */
  show_relation_lines: boolean;
  /** Whether new planning cycles import unfinished items from the adjacent cycle. */
  auto_carry_unfinished: boolean;
  /** Whether the Later entry shows its item count; enabled by default. */
  show_later_count: boolean;
}

/** The two user-confirmed light themes (design.md §4.4). */
export type Theme = "white" | "gray";

/** Debug log verbosity, adjustable at runtime (spec: local-logging). */
export type LogLevel = "error" | "warn" | "info" | "debug";

/** `domain::task::ROOT_COLOR_KEYS` — the long-term goal palette. */
export const ROOT_COLOR_KEYS = [
  "red",
  "amber",
  "gold",
  "green",
  "teal",
  "blue",
  "indigo",
  "plum",
] as const;

export type RootColorKey = (typeof ROOT_COLOR_KEYS)[number];

// ---------------------------------------------------------------------------
// AI provider settings (change: add-ai-access-and-voice). Derived 1:1 from
// src-tauri/src/providers/config.rs and src-tauri/src/commands/ai_settings.rs:
// serde keeps snake_case field names and snake_case enum wire values, and
// `ProviderSummary` flattens `ProviderConfig` to one level.
// ---------------------------------------------------------------------------

/** `providers::config::ApiFormat` — decides endpoint path, auth header and SSE decoding. */
export type ApiFormat =
  | "anthropic_messages"
  | "openai_chat_completions"
  | "openai_responses";

/** `providers::config::ProviderConnection` — routing for provider requests. */
export type ProviderConnection =
  | { mode: "auto" }
  | { mode: "direct" }
  | { mode: "proxy"; url: string };

/** `providers::config::InputType`. `text` is mandatory for every model. */
export type InputType = "text" | "image" | "video" | "pdf";

/** `providers::config::OutputType` — text is the only variant today. */
export type OutputType = "text";

/** `providers::config::ModelConfig` — user-declared capability metadata. */
export interface ModelConfig {
  /** Identifier sent to the API (e.g. `llama3`, `claude-sonnet-4`). */
  model_id: string;
  /** Informational (compaction decisions); not enforced by the sampler. */
  context_window: number;
  max_output_tokens: number;
  /** Must include "text". */
  input_types: InputType[];
  /** Can only be ["text"]. */
  output_types: OutputType[];
  /** User-declared (design D1); defaults to true when omitted on the wire. */
  supports_tools: boolean;
  /** Optional per-model protocol override (Solaris Agent v0.14.0). Inherits provider `api_format` when omitted. */
  api_format?: ApiFormat | null;
  /** Optional per-model endpoint URL override (Solaris Agent v0.14.0). Inherits provider `base_url` when omitted. */
  base_url?: string | null;
}

/** `providers::config::ProviderConfig`. Empty `id` means "add" (store assigns id). */
export interface ProviderConfig {
  id: string;
  name: string;
  /** Scheme included; may carry a path prefix (e.g. `https://host/v1`). */
  base_url: string;
  api_format: ApiFormat;
  /** Defaults to `{ mode: "auto" }` when omitted by an older configuration. */
  connection: ProviderConnection;
  /** Lowercase custom header names; values stay in the system credential store. */
  extra_headers: string[];
  models: ModelConfig[];
  /** Unix epoch milliseconds. */
  created_at: number;
  /** Forward-compat only; deletion removes entries outright. */
  archived: boolean;
  /** Established by the backend only after probing this configuration and key. */
  connection_verified_at: number | null;
}

/**
 * `commands::ai_settings::ProviderSummary` — `ProviderConfig` is
 * `#[serde(flatten)]`ed, so its fields sit at the same level as the two
 * derived booleans. `has_api_key` is the keychain entry's existence only;
 * key material never crosses IPC in this direction.
 */
export interface ProviderSummary extends ProviderConfig {
  /** False for local endpoints without credentials — a normal state (design D4). */
  has_api_key: boolean;
  is_active: boolean;
}

/** `commands::ai_settings::AiSettingsSummary` — the `get_ai_settings` snapshot. */
export interface AiSettingsSummary {
  /** Resolved active provider; null when nothing is active or the id dangles. */
  active_provider: ProviderSummary | null;
  active_model_id: string | null;
  providers: ProviderSummary[];
  /** Active provider has a persisted successful connection test. */
  ai_available: boolean;
}

/** `commands::ai_settings::ConnectionTestResult` — the design-D7 probe outcome. */
export interface ConnectionTestResult {
  ok: boolean;
  latency_ms: number | null;
  /** Stable design-D3 classification (`auth_failed`, `provider_unreachable`, …). */
  error_code: string | null;
  error_message: string | null;
}

/** One stored conversation message, payload parsed for rendering. */
export interface MessageView {
  id: string;
  sequence_number: number;
  message_type:
    | "user"
    | "model_text"
    | "model_function_call"
    | "function_result"
    | "app_tool_result";
  turn_id: string;
  payload: MessagePayload;
}

/** Context of the visible planning surface sent with each Coach turn. */
export interface AgentPageContext {
  view: "workspace" | "calendar";
  long_term_cycle_id: string | null;
  week_cycle_id: string | null;
  day_cycle_id: string | null;
  week_starts_on: string | null;
  selected_date: string | null;
}

/** Structured item attached above the Coach composer (planning issue, task, or cycle). */
export interface CoachReference {
  id: string;
  kind: "issue" | "task" | "cycle";
  title: string;
  badge?: string | null;
  detail?: string | null;
  cycle_id?: string | null;
  task_id?: string | null;
  issue_type?: string | null;
}

/** Tagged payloads stored per message type (mirrors runtime.rs / turn.rs). */
export type MessagePayload =
  | { kind: "text"; text: string; references?: CoachReference[] }
  | {
      kind: "model_text";
      text: string;
      reasoning?: string;
      partial?: boolean;
      cancelled?: boolean;
      truncated?: boolean;
      rewind_point_id?: string;
      user_prompt_for_retry?: string;
      user_references_for_retry?: CoachReference[];
    }
  | {
      kind: "function_call";
      id: string;
      call_ref?: string;
      name: string;
      arguments: unknown;
      status?: string | null;
      duration_ms?: number | null;
    }
  | {
      kind: "function_result";
      tool_call_id: string;
      call_ref?: string;
      name: string;
      result: unknown;
      is_error: boolean;
      duration_ms?: number | null;
    }
  | { kind: "app_tool_result"; name: string; result: unknown };

export interface PendingInteractionView {
  interaction_id: string;
  turn_id: string;
  kind: string;
  question: string;
  options: string[];
  multi_select: boolean;
  expires_at: string | null;
}

export interface ContextBudgetView {
  model: string;
  context_tokens: number;
  estimated_input_tokens: number;
  reserved_output_tokens: number;
  headroom_tokens: number;
  available_input_tokens: number;
  remaining_input_tokens: number;
  ratio: number;
  soft_trigger_tokens: number;
  blocking_trigger_tokens: number;
  compacting: boolean;
}

export interface RuntimeUsageView {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  reasoning: number;
  cache_hit_rate?: number | null;
  incomplete_attempts?: number;
}

export interface ActiveModelView {
  provider_id: string;
  provider_name: string;
  model_id: string;
  model_key: string;
  supports_tools: boolean;
  available_efforts: string[];
}

export interface SafePointView {
  point_id: string;
  seq: number;
  kind: string;
}

/** `ai::runtime::RuntimeConversationView` — the global Coach conversation. */
export interface ConversationView {
  expires_at: number | null;
  context_idle_minutes: number;
  id: string;
  active_turn_id: string | null;
  revision: number;
  active_skill: string | null;
  last_error: string | null;
  messages: MessageView[];
  pending_interactions?: PendingInteractionView[];
  context_budget?: ContextBudgetView | null;
  usage?: RuntimeUsageView | null;
  active_model?: ActiveModelView | null;
  active_effort?: string | null;
  safe_points?: SafePointView[];
  loaded_skills?: string[];
}

/** `ai::runtime::RuntimeTurnResult` — outcome of starting or running one turn. */
export interface TurnResult {
  conversation_id: string;
  turn_id?: string | null;
  status?: string;
  revision: number;
  active_skill: string | null;
  reply: string;
  messages: MessageView[];
}

/** `ai::review::PlanningIssue` — one diagnosed plan problem. */
export interface PlanningIssue {
  message_key?: string | null;
  message_params?: Record<string, string | number | string[]> | null;
  issue_type:
    | "too_many_goals"
    | "too_many_tasks"
    | "too_much_work"
    | "not_sure_what_to_do_next"
    | "missing_something"
    | "not_useful_for_needs";
  cycle_id: string;
  task_id: string | null;
  title: string;
  detail: string;
}

/** Current snapshot plus the status of the explicit AI inspection. */
export interface PlanningIssueReport {
  cycle_id: string;
  cycle_title: string;
  cycle_type: CycleType;
  starts_on: string | null;
  task_count: number;
  pending_count: number;
  ignored_count: number;
  issues: Array<PlanningIssue & { source: "structure" | "ai"; task_title: string | null }>;
  ai_status: "not_checked" | "completed" | "empty" | "stale";
  checked_at: number | null;
  checked_count: number;
  model: string | null;
}

/** One persisted dismissal (cycle-level when task_id is null). */
export interface Dismissal {
  id: string;
  cycle_id: string;
  issue_type: string;
  task_id: string | null;
  reason: string | null;
  created_at: string;
}
