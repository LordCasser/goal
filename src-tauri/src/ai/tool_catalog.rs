//! Domain-sized tools, rather than an IPC mirror or an unrestricted dispatcher.
use crate::{
    ai::{
        actions::{self, Action, CycleAction},
        llm::types::{AgentSkill, ToolCallRecord, ToolDef},
    },
    db::Db,
    domain::cycle::ProgressCheck,
    error::{AppError, AppResult},
    repository as repo, service,
};
use serde::Deserialize;
use serde_json::{json, Value};

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type":"object","properties":properties,"required":required,"additionalProperties":false})
}
fn text() -> Value {
    json!({"type":"string","minLength":1,"maxLength":2000})
}
fn optional_text() -> Value {
    json!({"type":["string","null"],"minLength":1})
}
fn optional_date() -> Value {
    json!({"oneOf":[{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},{"type":"null"}]})
}
fn progress_check() -> Value {
    json!({"oneOf":[
        {"type":"null"},
        {"type":"object","properties":{"kind":{"const":"once"},"date":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"}},"required":["kind","date"],"additionalProperties":false},
        {"type":"object","properties":{"kind":{"const":"repeat"},"every_days":{"type":"integer","minimum":1}},"required":["kind","every_days"],"additionalProperties":false}
    ]})
}
fn choice(options: &[&str]) -> Value {
    json!({"type":"string","enum":options})
}
fn ids() -> Value {
    json!({"type":"array","minItems":1,"maxItems":200,"uniqueItems":true,"items":{"type":"string","minLength":1}})
}
fn duration() -> Value {
    json!({"type":"integer","minimum":1,"maximum":1440,"description":"Whole minutes, not milliseconds"})
}
fn variant(tag: &str, value: &str, mut properties: Value, required: &[&str]) -> Value {
    properties[tag] = json!({"type":"string","enum":[value]});
    let mut fields = vec![tag];
    fields.extend(required);
    object(properties, &fields)
}
fn operation(value: &str, properties: Value, required: &[&str]) -> Value {
    variant("operation", value, properties, required)
}
fn proposal(name: &str, description: &str, variants: Vec<Value>) -> ToolDef {
    ToolDef::new(name,format!("{description} Routine non-destructive actions apply immediately (status: \"applied\"); sensitive, destructive, or settings actions stage an inline confirmation (status: \"proposed\"). Always report the returned status honestly. Read IDs first; do not repeat pending actions."),object(json!({"change":{"oneOf":variants},"rationale":text()}),&["change","rationale"]))
}

pub fn def_list_cycles() -> ToolDef {
    ToolDef::new("list_cycles","Find existing cycle IDs before reading or writing. No side effects. Without dates returns active cycles; a date range includes finished overlapping cycles. At most 100 results; narrow a truncated range.",object(json!({"start_date":optional_text(),"end_date":optional_text(),"cycle_type":json!({"enum":["month","week","day",null]})}),&[]))
}

pub fn def_get_pending_changes() -> ToolDef {
    ToolDef::new("get_pending_changes","Read pending task previews and app actions for this conversation. Omit cycle_id to inspect all pending items globally, or pass a specific cycle_id. No approval/accept tool is available to the model.",object(json!({"cycle_id":optional_text()}),&[]))
}

pub fn def_get_settings() -> ToolDef {
    ToolDef::new("get_settings","Read user preferences and saved, verified provider/model choices. Credentials, endpoints and headers are excluded. To change a setting, propose_settings then wait for GUI approval.",object(json!({}),&[]))
}

pub fn def_propose_settings() -> ToolDef {
    proposal("propose_settings","Change one preference or activate one previously verified provider/model pair. Null explicitly disables the nullable setting; never enter API keys here.",vec![
        variant("setting","locale",json!({"value":choice(&["en","zh-CN"])}),&["value"]),
        variant("setting","theme",json!({"value":choice(&["white","gray"])}),&["value"]),
        variant("setting","week_start_day",json!({"value":{"type":"integer","minimum":1,"maximum":7,"description":"1=Monday … 7=Sunday"}}),&["value"]),
        variant("setting","coach_idle_minutes",json!({"value":duration()}),&["value"]),
        variant("setting","plan_with_ai",json!({"value":{"type":"boolean"}}),&["value"]),
        variant("setting","daily_capacity_minutes",json!({"value":{"type":["integer","null"],"minimum":1,"maximum":1440}}),&["value"]),
        variant("setting","daily_reminder",json!({"value":{"type":["string","null"],"description":"Local HH:MM or null to disable"}}),&["value"]),
        variant("setting","quiet_hours",json!({"start":optional_text(),"end":optional_text()}),&["start","end"]),
        variant("setting","show_relation_lines",json!({"value":{"type":"boolean"}}),&["value"]),
        variant("setting","auto_carry_unfinished",json!({"value":{"type":"boolean"}}),&["value"]),
        variant("setting","show_later_count",json!({"value":{"type":"boolean"}}),&["value"]),
        variant("setting","log_level",json!({"value":choice(&["error","warn","info","debug"])}),&["value"]),
        variant("setting","active_model",json!({"provider_id":text(),"model_id":text()}),&["provider_id","model_id"]),
    ])
}

pub fn def_get_calendar() -> ToolDef {
    ToolDef::new("get_calendar","Read saved day plans, task content, focus schedules, schedule overlaps and capacity in an exact local date range (maximum 62 days). End date is inclusive; calendar may include padding days. For pure date/calendar math or W-week lookup (e.g. '3rd week of last month'), use get_month_calendar or get_week_calendar instead.",object(json!({"start_date":text(),"end_date":text()}),&["start_date","end_date"]))
}

pub fn def_get_month_calendar() -> ToolDef {
    ToolDef::new(
        "get_month_calendar",
        "Compute the full calendar for any month (past, current, or future), split into weeks with 1-based week_of_month, ISO 8601 W-week labels (e.g. 2026-W48), user week_start_day boundaries, in-month day counts, and every day's weekday and relative status. Pass month_offset (-1=last month, 0=this month, +1=next month) OR explicit year and month. Pure read-only calendar lookup; never do mental calendar math for other months.",
        object(
            json!({
                "year": {"type": ["integer", "null"], "minimum": 1900, "maximum": 2200, "description": "Calendar year (e.g. 2026); omit to use current year or month_offset"},
                "month": {"type": ["integer", "null"], "minimum": 1, "maximum": 12, "description": "Calendar month 1..=12; omit when using month_offset"},
                "month_offset": {"type": ["integer", "null"], "minimum": -1200, "maximum": 1200, "description": "Relative month offset from today (-1=last month, 0=this month, +1=next month); mutually exclusive with year/month"},
            }),
            &[],
        ),
    )
}

pub fn def_get_week_calendar() -> ToolDef {
    ToolDef::new(
        "get_week_calendar",
        "Compute the exact 7-day calendar for any week. Specify at most one selector: iso_week (1..=53, with optional iso_year) for ISO W-week lookup (e.g. W48), week_offset (-1=last week, 0=this week, +1=next week), or any YYYY-MM-DD date inside the target week. Returns ISO W-week, week_starts_on..week_ends_on, week_of_month, and all 7 days with weekdays and days_from_today.",
        object(
            json!({
                "iso_year": {"type": ["integer", "null"], "minimum": 1900, "maximum": 2200, "description": "ISO week-numbering year (only with iso_week; defaults to current ISO year)"},
                "iso_week": {"type": ["integer", "null"], "minimum": 1, "maximum": 53, "description": "ISO 8601 week number 1..=53 (e.g. 48 for W48)"},
                "week_offset": {"type": ["integer", "null"], "minimum": -5200, "maximum": 5200, "description": "Relative week offset from today's week (-1=last week, 0=this week, +1=next week)"},
                "date": {"oneOf": [{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"}, {"type":"null"}], "description": "Any YYYY-MM-DD date inside the target week"},
            }),
            &[],
        ),
    )
}

pub fn def_calculate_date_offset() -> ToolDef {
    ToolDef::new(
        "calculate_date_offset",
        "Calculate an exact target date by adding or subtracting days, weeks, and/or calendar months from base_date (defaults to today). Clamps month-end dates accurately (including leap years) and returns the target date, weekday, ISO W-week, week_of_month, Goal week_starts_on..week_ends_on, and days_from_today.",
        object(
            json!({
                "base_date": {"oneOf": [{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"}, {"type":"null"}], "description": "Starting YYYY-MM-DD date (defaults to today when omitted)"},
                "add_days": {"type": ["integer", "null"], "minimum": -36500, "maximum": 36500, "description": "Signed days to add (negative goes backward)"},
                "add_weeks": {"type": ["integer", "null"], "minimum": -5200, "maximum": 5200, "description": "Signed weeks to add (negative goes backward)"},
                "add_months": {"type": ["integer", "null"], "minimum": -1200, "maximum": 1200, "description": "Signed calendar months to add (negative goes backward)"},
            }),
            &[],
        ),
    )
}

pub fn def_calculate_date_diff() -> ToolDef {
    ToolDef::new(
        "calculate_date_diff",
        "Calculate the exact calendar span between start_date and end_date (YYYY-MM-DD): signed days, inclusive days, full weeks + remainder days, Mon-Fri workdays, and weekend days.",
        object(
            json!({
                "start_date": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$", "description": "Start date YYYY-MM-DD"},
                "end_date": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$", "description": "End date YYYY-MM-DD"},
            }),
            &["start_date", "end_date"],
        ),
    )
}

pub fn def_list_reminders() -> ToolDef {
    ToolDef::new("list_reminders","List reminders, optionally scoped to a cycle subtree. Returns at most 100; narrow the cycle if truncated.",object(json!({"cycle_id":optional_text(),"status":choice(&["pending","fired","all"])}),&["status"]))
}

pub fn def_list_repeats() -> ToolDef {
    ToolDef::new("list_repeats","List active daily focus-block templates and IDs. Templates affect future instances.",object(json!({}),&[]))
}

pub fn def_list_trash() -> ToolDef {
    ToolDef::new("list_trash","List restorable entries currently in the Recycle Bin. Read-only; never permanently deletes.",object(json!({}),&[]))
}

pub fn def_propose_restore_trash() -> ToolDef {
    proposal("propose_restore_trash","Restore a deleted task or cycle entry from the Recycle Bin immediately (status: \"applied\"). Permanent deletion is never available to AI.",vec![
        operation("restore",json!({"entry_id":text()}),&["entry_id"]),
    ])
}

pub fn def_get_review_history() -> ToolDef {
    ToolDef::new("get_review_history","Read saved cycle review snapshots and cross-cycle review trend summary. Pass cycle_id for a specific cycle's snapshot, or omit to read the focused cycle plus trend points.",object(json!({"cycle_id":optional_text()}),&[]))
}

pub fn def_propose_cycle_review() -> ToolDef {
    let answer = object(json!({
        "id": choice(&["what_went_well","what_held_you_back","where_plan_diverged","one_change_next"]),
        "status": choice(&["answered","skipped"]),
        "text": {"type":"string","maxLength":4000}
    }), &["id","status"]);
    let disposition = object(json!({
        "task_id": text(),
        "disposition": choice(&["carry","later","drop"])
    }), &["task_id","disposition"]);
    proposal("propose_cycle_review","Save a cycle review's structured answers and/or unfinished-item dispositions (carry/later/drop). Applies immediately unless any disposition is \"drop\", which requires inline confirmation.",vec![
        operation("save",json!({
            "cycle_id": text(),
            "answers": {"type":"array","maxItems":4,"items":answer},
            "dispositions": {"type":"array","maxItems":200,"items":disposition}
        }),&["cycle_id"]),
    ])
}

pub fn def_create_long_term_plan() -> ToolDef {
    ToolDef::new(
        "create_long_term_plan",
        "Create a long-term (month-level) planning container immediately (status: \"applied\"). Provide either duration_months (1, 3, or 6 product months starting today) OR custom starts_on with optional ends_on (null means open-ended; starts_on may be a past, today, or future date). Bounds are fixed after creation. Use create_long_term_goal to add goals inside it.",
        object(
            json!({
                "duration_months": {"enum": [1, 3, 6, null], "description": "Preset duration in 28-day product months starting today (mutually exclusive with starts_on/ends_on)"},
                "starts_on": {"oneOf": [{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},{"type":"null"}], "description": "Custom local start date YYYY-MM-DD (past, today, or future)"},
                "ends_on": {"oneOf": [{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},{"type":"null"}], "description": "Optional custom exclusive end date YYYY-MM-DD; null means no fixed end"},
                "progress_check": progress_check(),
                "title": optional_text(),
                "rationale": text(),
            }),
            &["rationale"],
        ),
    )
}

pub fn def_create_weekly_plan() -> ToolDef {
    ToolDef::new(
        "create_weekly_plan",
        "Create (or reuse if already present) a natural calendar week planning container immediately (status: \"applied\"). Accepts any local YYYY-MM-DD date inside the target week (past for backfilling, current, or future) and snaps automatically to the user's week_start_day. Omit date for the current week. Use create_weekly_task to add tasks directly (which also auto-creates the week container).",
        object(
            json!({
                "date": {"oneOf": [{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},{"type":"null"}], "description": "Any local date YYYY-MM-DD inside the target week (past, current, or future); snaps to week_start_day. Omit for this week."},
                "parent_id": {"type": ["string","null"], "minLength": 1, "description": "Optional parent long-term cycle ID"},
                "title": optional_text(),
                "rationale": text(),
            }),
            &["rationale"],
        ),
    )
}

pub fn def_create_daily_plan() -> ToolDef {
    ToolDef::new(
        "create_daily_plan",
        "Create (or reuse if already present) a single-day planning container immediately (status: \"applied\"). Supports past dates (for backfilling unlogged days), today (default when date is omitted), or future dates. Auto-attaches to an existing covering week when parent_id is omitted. Use create_daily_task to add tasks directly (which also auto-creates the day container).",
        object(
            json!({
                "date": {"oneOf": [{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},{"type":"null"}], "description": "Local calendar date YYYY-MM-DD (past for backfilling, today by default, or future)"},
                "parent_id": {"type": ["string","null"], "minLength": 1, "description": "Optional parent weekly cycle ID"},
                "title": optional_text(),
                "rationale": text(),
            }),
            &["rationale"],
        ),
    )
}

pub fn def_start_cycle() -> ToolDef {
    ToolDef::new(
        "start_cycle",
        "Start a planning cycle or focus block immediately (status: \"applied\").",
        object(
            json!({
                "cycle_id": text(),
                "rationale": text(),
            }),
            &["cycle_id", "rationale"],
        ),
    )
}

pub fn def_finish_cycle() -> ToolDef {
    ToolDef::new(
        "finish_cycle",
        "Finish (end) a planning cycle or focus block. Sensitive action: stages an inline user confirmation (status: \"proposed\"). Report it as awaiting confirmation.",
        object(
            json!({
                "cycle_id": text(),
                "rationale": text(),
            }),
            &["cycle_id", "rationale"],
        ),
    )
}

pub fn def_delete_cycle() -> ToolDef {
    ToolDef::new(
        "delete_cycle",
        "Delete a planning cycle or focus block (moves planning containers and descendants to Recycle Bin). Sensitive action: stages an inline user confirmation (status: \"proposed\"). Report it as awaiting confirmation.",
        object(
            json!({
                "cycle_id": text(),
                "rationale": text(),
            }),
            &["cycle_id", "rationale"],
        ),
    )
}

pub fn def_copy_uncompleted_tasks() -> ToolDef {
    ToolDef::new(
        "copy_uncompleted_tasks",
        "Carry unfinished tasks from the immediately preceding week or day into this target cycle immediately (status: \"applied\").",
        object(
            json!({
                "cycle_id": text(),
                "rationale": text(),
            }),
            &["cycle_id", "rationale"],
        ),
    )
}

pub fn def_propose_cycle() -> ToolDef {
    proposal("propose_cycle","Legacy combined cycle operation tool. Prefer dedicated create_long_term_plan, create_weekly_plan, create_daily_plan, start_cycle, finish_cycle, delete_cycle, or copy_uncompleted_tasks.",vec![
        operation("create",json!({"cycle_type":choice(&["month","week","day"]),"date":optional_text(),"title":optional_text(),"duration_months":{"enum":[1,3,6,null]},"parent_id":optional_text(),"starts_on":optional_date(),"ends_on":optional_date(),"progress_check":progress_check()}),&["cycle_type"]),
        operation("start",json!({"cycle_id":text()}),&["cycle_id"]),
        operation("finish",json!({"cycle_id":text()}),&["cycle_id"]),
        operation("delete",json!({"cycle_id":text()}),&["cycle_id"]),
        operation("copy_uncompleted",json!({"cycle_id":text()}),&["cycle_id"]),
    ])
}

pub fn def_propose_focus_block() -> ToolDef {
    proposal("propose_focus_block","Create, edit, schedule or reorder focus blocks inside a day. Use get_calendar for day/session IDs. Optional task_id links the block to a committed task in that same day (pass null on update to unlink, omit to keep). starts_at requires RFC3339 with timezone; null removes the time slot and keeps the block and its duration. Lifecycle/deletion use propose_cycle.",vec![
        operation("create",json!({"day_cycle_id":text(),"title":text(),"duration_minutes":duration(),"task_id":optional_text()}),&["day_cycle_id","title","duration_minutes"]),
        operation("update",json!({"session_id":text(),"title":text(),"duration_minutes":duration(),"task_id":optional_text()}),&["session_id","title","duration_minutes"]),
        operation("schedule",json!({"session_id":text(),"starts_at":optional_text()}),&["session_id","starts_at"]),
        operation("reorder",json!({"day_cycle_id":text(),"session_ids":ids()}),&["day_cycle_id","session_ids"]),
    ])
}

pub fn def_propose_task_organization() -> ToolDef {
    proposal("propose_task_organization","Move a task including its children, promote a Later item back to its planning level (promote_later), set/clear its parent, assign a long-term or independent weekly root color, or reorder siblings. Later is a normal target from list_cycles. Parent links can be same-cycle nesting or weekly→long-term / daily→weekly or long-term. For link, null parent means independent. For reorder, null parent selects visible roots including tasks linked to goals in other cycles; a non-null parent must be in the same cycle. Reordering preserves links. Null color clears. Resolve existing task previews first.",vec![
        operation("move",json!({"task_id":text(),"target_cycle_id":text()}),&["task_id","target_cycle_id"]),
        operation("promote_later",json!({"task_id":text(),"target_cycle_id":optional_text()}),&["task_id"]),
        operation("link",json!({"task_id":text(),"parent_id":optional_text()}),&["task_id","parent_id"]),
        operation("color",json!({"task_id":text(),"color":{"enum":["red","amber","gold","green","teal","blue","indigo","plum",null]}}),&["task_id","color"]),
        operation("reorder",json!({"cycle_id":text(),"parent_id":optional_text(),"task_ids":ids()}),&["cycle_id","parent_id","task_ids"]),
    ])
}

pub fn def_propose_day_move() -> ToolDef {
    ToolDef::new("propose_day_move","Move a day plan, its tasks and focus blocks to YYYY-MM-DD. strategy null refuses an occupied date and applies immediately on an empty date (status: \"applied\"); merge or swap require explicit user intent and inline confirmation (status: \"proposed\"). Always report the returned status honestly.",object(json!({"change":object(json!({"cycle_id":text(),"target_date":text(),"strategy":{"enum":["merge","swap",null]}}),&["cycle_id","target_date","strategy"]),"rationale":text()}),&["change","rationale"]))
}

pub fn def_propose_reminder() -> ToolDef {
    proposal("propose_reminder","Create, edit or delete a reminder. Use RFC3339 with timezone for fire_at. respect_quiet_hours=true allows muting during quiet hours. OS notification permission is managed in GUI.",vec![
        operation("create",json!({"target_kind":choice(&["task","session","day","cycle"]),"target_id":text(),"fire_at":text(),"respect_quiet_hours":{"type":"boolean"}}),&["target_kind","target_id","fire_at","respect_quiet_hours"]),
        operation("update",json!({"reminder_id":text(),"fire_at":text(),"respect_quiet_hours":{"type":"boolean"}}),&["reminder_id","fire_at","respect_quiet_hours"]),
        operation("delete",json!({"reminder_id":text()}),&["reminder_id"]),
    ])
}

pub fn def_propose_repeat() -> ToolDef {
    proposal("propose_repeat","Save a focus block as a daily repeat, edit a future-instance template, or stop repeating while keeping existing sessions.",vec![
        operation("create",json!({"session_id":text()}),&["session_id"]),
        operation("update",json!({"repeat_id":text(),"title":text(),"duration_minutes":duration()}),&["repeat_id","title","duration_minutes"]),
        operation("stop",json!({"repeat_id":text()}),&["repeat_id"]),
    ])
}

pub fn definitions(skill: AgentSkill) -> Vec<ToolDef> {
    let mut defs = vec![def_list_cycles(), def_get_pending_changes()];
    if skill == AgentSkill::None {
        defs.push(def_get_settings());
        defs.push(def_propose_settings());
        defs.push(def_list_trash());
        defs.push(def_propose_restore_trash());
        return defs;
    }
    if skill == AgentSkill::PlanningIssues {
        return defs;
    }
    defs.push(def_get_calendar());
    if skill == AgentSkill::PeriodAnalysis {
        defs.push(def_get_review_history());
        return defs;
    }
    defs.extend([
        def_list_reminders(),
        def_list_repeats(),
        def_list_trash(),
        def_propose_restore_trash(),
        def_propose_cycle(),
        def_propose_focus_block(),
        def_propose_task_organization(),
        def_propose_day_move(),
        def_propose_reminder(),
        def_propose_repeat(),
    ]);
    if skill == AgentSkill::Review {
        defs.push(def_get_review_history());
        defs.push(def_propose_cycle_review());
    }
    defs
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProposalArgs<T> {
    change: T,
    rationale: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateLongTermPlanArgs {
    #[serde(default)]
    duration_months: Option<i64>,
    #[serde(default)]
    starts_on: Option<String>,
    #[serde(default)]
    ends_on: Option<String>,
    #[serde(default)]
    progress_check: Option<ProgressCheck>,
    #[serde(default)]
    title: Option<String>,
    rationale: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateDatedPlanArgs {
    #[serde(default)]
    date: Option<String>,
    #[serde(default)]
    parent_id: Option<String>,
    #[serde(default)]
    title: Option<String>,
    rationale: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CycleIdRationaleArgs {
    cycle_id: String,
    rationale: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CycleQuery {
    start_date: Option<String>,
    end_date: Option<String>,
    cycle_type: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CalendarQuery {
    start_date: String,
    end_date: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MonthCalendarQuery {
    #[serde(default)]
    year: Option<i32>,
    #[serde(default)]
    month: Option<u32>,
    #[serde(default)]
    month_offset: Option<i32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WeekCalendarQuery {
    #[serde(default)]
    iso_year: Option<i32>,
    #[serde(default)]
    iso_week: Option<u32>,
    #[serde(default)]
    week_offset: Option<i64>,
    #[serde(default)]
    date: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DateOffsetQuery {
    #[serde(default)]
    base_date: Option<String>,
    #[serde(default)]
    add_days: Option<i64>,
    #[serde(default)]
    add_weeks: Option<i64>,
    #[serde(default)]
    add_months: Option<i32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DateDiffQuery {
    start_date: String,
    end_date: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OptionalCycleQuery {
    #[serde(default)]
    cycle_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReminderQuery {
    cycle_id: Option<String>,
    status: String,
}
fn parse<T: serde::de::DeserializeOwned>(call: &ToolCallRecord) -> AppResult<T> {
    serde_json::from_value(call.arguments.clone())
        .map_err(|e| AppError::validation("invalid_arguments", e.to_string()))
}
fn encode(value: impl serde::Serialize) -> AppResult<Value> {
    serde_json::to_value(value).map_err(|e| AppError::Internal(e.to_string()))
}

pub fn execute(db: &Db, cycle_id: &str, call: &ToolCallRecord) -> AppResult<Value> {
    macro_rules! stage {
        ($kind:ident) => {{
            let args: ProposalArgs<_> = parse(call)?;
            actions::stage(db, cycle_id, Action::$kind(args.change), &args.rationale)
        }};
    }
    match call.name.as_str() {
        "create_long_term_plan" => {
            let args: CreateLongTermPlanArgs = parse(call)?;
            actions::stage(
                db,
                cycle_id,
                Action::Cycle(CycleAction::Create {
                    cycle_type: "month".into(),
                    date: None,
                    title: args.title,
                    duration_months: args.duration_months,
                    parent_id: None,
                    starts_on: args.starts_on,
                    ends_on: args.ends_on,
                    progress_check: args.progress_check,
                }),
                &args.rationale,
            )
        }
        "create_weekly_plan" => {
            let args: CreateDatedPlanArgs = parse(call)?;
            actions::stage(
                db,
                cycle_id,
                Action::Cycle(CycleAction::Create {
                    cycle_type: "week".into(),
                    date: args.date,
                    title: args.title,
                    duration_months: None,
                    parent_id: args.parent_id,
                    starts_on: None,
                    ends_on: None,
                    progress_check: None,
                }),
                &args.rationale,
            )
        }
        "create_daily_plan" => {
            let args: CreateDatedPlanArgs = parse(call)?;
            actions::stage(
                db,
                cycle_id,
                Action::Cycle(CycleAction::Create {
                    cycle_type: "day".into(),
                    date: args.date,
                    title: args.title,
                    duration_months: None,
                    parent_id: args.parent_id,
                    starts_on: None,
                    ends_on: None,
                    progress_check: None,
                }),
                &args.rationale,
            )
        }
        "start_cycle" => {
            let args: CycleIdRationaleArgs = parse(call)?;
            actions::stage(
                db,
                cycle_id,
                Action::Cycle(CycleAction::Start {
                    cycle_id: args.cycle_id,
                }),
                &args.rationale,
            )
        }
        "finish_cycle" => {
            let args: CycleIdRationaleArgs = parse(call)?;
            actions::stage(
                db,
                cycle_id,
                Action::Cycle(CycleAction::Finish {
                    cycle_id: args.cycle_id,
                }),
                &args.rationale,
            )
        }
        "delete_cycle" => {
            let args: CycleIdRationaleArgs = parse(call)?;
            actions::stage(
                db,
                cycle_id,
                Action::Cycle(CycleAction::Delete {
                    cycle_id: args.cycle_id,
                }),
                &args.rationale,
            )
        }
        "copy_uncompleted_tasks" => {
            let args: CycleIdRationaleArgs = parse(call)?;
            actions::stage(
                db,
                cycle_id,
                Action::Cycle(CycleAction::CopyUncompleted {
                    cycle_id: args.cycle_id,
                }),
                &args.rationale,
            )
        }
        "propose_cycle" => stage!(Cycle),
        "propose_focus_block" => stage!(Focus),
        "propose_task_organization" => stage!(Task),
        "propose_day_move" => stage!(DayMove),
        "propose_reminder" => stage!(Reminder),
        "propose_repeat" => stage!(Repeat),
        "propose_settings" => stage!(Settings),
        "propose_cycle_review" => stage!(CycleReview),
        "propose_restore_trash" => stage!(Trash),
        "get_settings" => {
            let _: Empty = parse(call)?;
            actions::read_settings(db)
        }
        "get_pending_changes" => {
            let args: OptionalCycleQuery = parse(call)?;
            if let Some(target_cycle) = args.cycle_id.as_deref().filter(|id| !id.trim().is_empty())
            {
                Ok(json!({
                    "actions": actions::list(db, target_cycle)?,
                    "tasks": service::proposals::get_preview_summary(db, target_cycle)?,
                }))
            } else {
                let pending_ids = service::proposals::pending_cycle_ids(db)?;
                let mut all_previews = Vec::with_capacity(pending_ids.len());
                for id in pending_ids {
                    all_previews.push(service::proposals::get_preview_summary(db, &id)?);
                }
                let focused_tasks = if !cycle_id.trim().is_empty() {
                    Some(service::proposals::get_preview_summary(db, cycle_id)?)
                } else {
                    None
                };
                Ok(json!({
                    "actions": actions::list_all(db)?,
                    "tasks": focused_tasks,
                    "all_task_previews": all_previews,
                }))
            }
        }
        "list_trash" => {
            let _: Empty = parse(call)?;
            let rows = service::trash::list(db)?;
            Ok(json!({
                "total": rows.len(),
                "truncated": rows.len() > 100,
                "entries": rows.into_iter().take(100).collect::<Vec<_>>(),
            }))
        }
        "get_review_history" => {
            let args: OptionalCycleQuery = parse(call)?;
            let target = args
                .cycle_id
                .as_deref()
                .filter(|id| !id.trim().is_empty())
                .or_else(|| (!cycle_id.trim().is_empty()).then_some(cycle_id));
            let review = match target {
                Some(id) => service::reviews::get_cycle_review(db, id)?,
                None => None,
            };
            let summary = service::reviews::review_summary(db)?;
            Ok(json!({
                "review": review,
                "summary": summary,
            }))
        }
        "list_cycles" => {
            let args: CycleQuery = parse(call)?;
            let conn = db.pool().get()?;
            let cycles = match (&args.start_date, &args.end_date) {
                (Some(a), Some(b)) => {
                    validate_range(a, b, 3660)?;
                    repo::cycles::list_planning_cycles_overlapping(&conn, a, b)?
                }
                (None, None) => repo::cycles::list_planner_cycles(&conn)?
                    .into_iter()
                    .filter(|c| !c.finished)
                    .collect(),
                _ => {
                    return Err(AppError::validation(
                        "invalid_arguments",
                        "Provide both date boundaries or neither",
                    ))
                }
            };
            if args
                .cycle_type
                .as_deref()
                .is_some_and(|t| !["month", "week", "day"].contains(&t))
            {
                return Err(AppError::validation(
                    "invalid_arguments",
                    "Unknown cycle type",
                ));
            }
            let cycles: Vec<_> = cycles
                .into_iter()
                .filter(|c| {
                    args.cycle_type
                        .as_deref()
                        .is_none_or(|t| c.cycle_type.as_str() == t)
                })
                .collect();
            Ok(
                json!({"total":cycles.len(),"truncated":cycles.len()>100,"cycles":cycles.into_iter().take(100).collect::<Vec<_>>()}),
            )
        }
        "get_month_calendar" => {
            let args: MonthCalendarQuery = parse(call)?;
            let week_start_day = {
                let conn = db.pool().get()?;
                service::settings::week_start_day_or_default(&conn)? as u32
            };
            crate::ai::calendar_calc::month_calendar(
                crate::domain::calendar::today_local(),
                week_start_day,
                args.year,
                args.month,
                args.month_offset,
            )
        }
        "get_week_calendar" => {
            let args: WeekCalendarQuery = parse(call)?;
            let week_start_day = {
                let conn = db.pool().get()?;
                service::settings::week_start_day_or_default(&conn)? as u32
            };
            crate::ai::calendar_calc::week_calendar(
                crate::domain::calendar::today_local(),
                week_start_day,
                args.iso_year,
                args.iso_week,
                args.week_offset,
                args.date.as_deref(),
            )
        }
        "calculate_date_offset" => {
            let args: DateOffsetQuery = parse(call)?;
            let week_start_day = {
                let conn = db.pool().get()?;
                service::settings::week_start_day_or_default(&conn)? as u32
            };
            crate::ai::calendar_calc::date_offset(
                crate::domain::calendar::today_local(),
                week_start_day,
                args.base_date.as_deref(),
                args.add_days,
                args.add_weeks,
                args.add_months,
            )
        }
        "calculate_date_diff" => {
            let args: DateDiffQuery = parse(call)?;
            crate::ai::calendar_calc::date_diff(
                crate::domain::calendar::today_local(),
                &args.start_date,
                &args.end_date,
            )
        }
        "get_calendar" => {
            let args: CalendarQuery = parse(call)?;
            validate_range(&args.start_date, &args.end_date, 62)?;
            let range =
                service::calendar::get_calendar_range(db, &args.start_date, &args.end_date)?;
            let mut result = encode(&range)?;
            let conn = db.pool().get()?;
            for (i, day) in range.days.iter().enumerate() {
                if let Some(cycle) = &day.day_cycle {
                    let tasks = repo::tasks::list_with_proposals_by_cycle(&conn, &cycle.id)?;
                    result["days"][i]["tasks"] = json!({"total":tasks.len(),"truncated":tasks.len()>100,"items":tasks.into_iter().take(100).collect::<Vec<_>>()});
                    result["days"][i]["overlaps"] =
                        encode(service::calendar::get_schedule_overlaps(db, &cycle.id)?)?;
                }
                result["days"][i]["budget"] =
                    encode(service::calendar::get_time_budget(db, &day.date)?)?;
            }
            Ok(result)
        }
        "list_reminders" => {
            let args: ReminderQuery = parse(call)?;
            let status = match args.status.as_str() {
                "pending" => repo::reminders::StatusFilter::Pending,
                "fired" => repo::reminders::StatusFilter::Fired,
                "all" => repo::reminders::StatusFilter::All,
                _ => {
                    return Err(AppError::validation(
                        "invalid_arguments",
                        "Unknown reminder status",
                    ))
                }
            };
            let rows = service::reminders::list_reminders(db, args.cycle_id.as_deref(), status)?;
            Ok(
                json!({"total":rows.len(),"truncated":rows.len()>100,"reminders":rows.into_iter().take(100).collect::<Vec<_>>()}),
            )
        }
        "list_repeats" => {
            let _: Empty = parse(call)?;
            let rows = repo::repeats::list_active(&*db.pool().get()?)?;
            Ok(
                json!({"total":rows.len(),"truncated":rows.len()>100,"repeats":rows.into_iter().take(100).collect::<Vec<_>>()}),
            )
        }
        _ => Err(AppError::validation(
            "unknown_tool",
            format!("Unknown tool {}", call.name),
        )),
    }
}
fn validate_range(a: &str, b: &str, max_days: i64) -> AppResult<()> {
    let parse = |v: &str| {
        chrono::NaiveDate::parse_from_str(v, "%Y-%m-%d")
            .map_err(|_| AppError::validation("invalid_arguments", "Date must be YYYY-MM-DD"))
    };
    let days = (parse(b)? - parse(a)?).num_days();
    if days < 0 || days >= max_days {
        return Err(AppError::validation(
            "invalid_arguments",
            format!("Range must contain 1–{max_days} days"),
        ));
    }
    Ok(())
}
