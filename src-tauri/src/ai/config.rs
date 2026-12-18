//! User-editable runtime configuration stored at `~/.goal/config.json`.
//!
//! Exposes advanced Solaris Agent runtime limits, retry policies, watch stream
//! backpressure, context/compaction tuning, direct sampling timeouts, planning
//! issue rule thresholds, and log rotation bounds without duplicating settings
//! already managed by the UI (`app_settings`, `providers.json`, `persona.md`,
//! and `skills/`).

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use solaris_agent::{
    DEFAULT_ASK_TIMEOUT_MS, DEFAULT_BACKGROUND_TRIGGER_RATIO, DEFAULT_BLOCKING_LIMIT_RATIO,
    DEFAULT_CATALOG_BUDGET_TOKENS, DEFAULT_MODEL_RETRY_INITIAL_DELAY_MS,
    DEFAULT_MODEL_RETRY_MAX_ATTEMPTS, DEFAULT_MODEL_RETRY_ON_MID_STREAM,
    DEFAULT_RECALL_MAX_PAGE_BYTES, DEFAULT_RECALL_SPINE_MAX_BYTES,
    DEFAULT_TOOL_OUTPUT_CONTEXT_RATIO, MAX_CONFIGURED_WATCH_QUEUE_BYTES,
    MAX_CONFIGURED_WATCH_QUEUE_ITEMS, MAX_MODEL_RETRY_INITIAL_DELAY_MS,
    MAX_MODEL_RETRY_MAX_ATTEMPTS, MAX_MODEL_RETRY_MAX_DELAY_MS, MAX_RECALL_MAX_PAGE_BYTES,
    MAX_RECALL_SPINE_MAX_BYTES, MAX_TOOL_OUTPUT_BYTES, MAX_TOOL_OUTPUT_CONTEXT_RATIO,
    MIN_CONFIGURED_MAX_TOOL_OUTPUT_BYTES, MIN_RECALL_MAX_PAGE_BYTES, MIN_WATCH_QUEUE_BYTES,
    MIN_WATCH_QUEUE_ITEMS, REASONING_EFFORTS,
};

use crate::error::{AppError, AppResult};
use crate::sampling::Timeouts;

pub const CONFIG_FILE_NAME: &str = "config.json";
const MAX_CONFIG_BYTES: u64 = 65_536;

/// Resolves Goal's user configuration directory (`~/.goal`).
pub fn goal_dir() -> AppResult<PathBuf> {
    #[allow(deprecated)]
    std::env::home_dir()
        .map(|p| p.join(".goal"))
        .ok_or_else(|| AppError::Internal("cannot resolve the user home directory".into()))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct GoalConfig {
    pub agent: AgentRuntimeConfig,
    pub sampling: SamplingConfig,
    pub planning_issues: PlanningIssuesConfig,
    pub logging: LoggingConfig,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AgentRuntimeConfig {
    pub limits: AgentLimitsConfig,
    pub model_retry: AgentModelRetryConfig,
    pub tool_scheduling: AgentToolSchedulingConfig,
    pub human_interaction: AgentHumanInteractionConfig,
    pub context: AgentContextConfig,
    pub watch: AgentWatchConfig,
    pub horizon_snapshot: HorizonSnapshotConfig,
}

/// Per-turn and per-session runtime quotas. `None` (`null` in JSON) means unlimited / SDK default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AgentLimitsConfig {
    pub max_turn_steps: Option<u64>,
    pub max_turn_tool_calls: Option<u64>,
    pub max_turn_model_calls: Option<u64>,
    pub turn_duration_ms: Option<u64>,
    pub stream_idle_timeout_ms: Option<u64>,
    pub tool_execution_timeout_ms: Option<u64>,
    pub max_session_tokens: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentModelRetryConfig {
    pub max_attempts: u32,
    pub initial_delay_ms: u64,
    pub max_delay_ms: u64,
    pub retry_on_mid_stream: bool,
}

impl Default for AgentModelRetryConfig {
    fn default() -> Self {
        Self {
            max_attempts: DEFAULT_MODEL_RETRY_MAX_ATTEMPTS,
            initial_delay_ms: DEFAULT_MODEL_RETRY_INITIAL_DELAY_MS,
            max_delay_ms: 15_000,
            retry_on_mid_stream: DEFAULT_MODEL_RETRY_ON_MID_STREAM,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentToolSchedulingConfig {
    pub max_concurrent_tools: u64,
}

impl Default for AgentToolSchedulingConfig {
    fn default() -> Self {
        Self {
            max_concurrent_tools: 4,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentHumanInteractionConfig {
    pub ask_timeout_ms: u64,
    pub on_ask_timeout: String,
}

impl Default for AgentHumanInteractionConfig {
    fn default() -> Self {
        Self {
            ask_timeout_ms: DEFAULT_ASK_TIMEOUT_MS,
            on_ask_timeout: "return_timeout_notice".to_owned(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentContextConfig {
    pub headroom_tokens: Option<u64>,
    pub tool_output_context_ratio: f64,
    pub max_tool_output_bytes: usize,
    pub recall: AgentRecallConfig,
    pub skill_catalog_budget_tokens: Option<usize>,
    pub compaction: AgentCompactionConfig,
}

impl Default for AgentContextConfig {
    fn default() -> Self {
        Self {
            headroom_tokens: None,
            tool_output_context_ratio: DEFAULT_TOOL_OUTPUT_CONTEXT_RATIO,
            max_tool_output_bytes: MAX_TOOL_OUTPUT_BYTES,
            recall: AgentRecallConfig::default(),
            skill_catalog_budget_tokens: Some(DEFAULT_CATALOG_BUDGET_TOKENS),
            compaction: AgentCompactionConfig::default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentRecallConfig {
    pub max_page_bytes: usize,
    pub spine_max_bytes: usize,
}

impl Default for AgentRecallConfig {
    fn default() -> Self {
        Self {
            max_page_bytes: DEFAULT_RECALL_MAX_PAGE_BYTES,
            spine_max_bytes: DEFAULT_RECALL_SPINE_MAX_BYTES,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentCompactionConfig {
    pub background_trigger_ratio: f64,
    pub blocking_limit_ratio: f64,
    pub max_output_tokens: Option<u64>,
    pub effort: Option<String>,
}

impl Default for AgentCompactionConfig {
    fn default() -> Self {
        Self {
            background_trigger_ratio: DEFAULT_BACKGROUND_TRIGGER_RATIO,
            blocking_limit_ratio: DEFAULT_BLOCKING_LIMIT_RATIO,
            max_output_tokens: None,
            effort: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentWatchConfig {
    pub coalesce_deltas: bool,
    pub max_queue_items: usize,
    pub max_queue_bytes: usize,
}

impl Default for AgentWatchConfig {
    fn default() -> Self {
        Self {
            coalesce_deltas: true,
            max_queue_items: 512,
            max_queue_bytes: 2 * 1024 * 1024,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct HorizonSnapshotConfig {
    pub max_long_term_cycles: usize,
    pub max_long_term_tasks: usize,
    pub max_week_tasks: usize,
    pub max_day_tasks: usize,
}

impl Default for HorizonSnapshotConfig {
    fn default() -> Self {
        Self {
            max_long_term_cycles: 3,
            max_long_term_tasks: 15,
            max_week_tasks: 20,
            max_day_tasks: 20,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SamplingConfig {
    pub connect_idle_timeout_secs: u64,
    pub total_generate_timeout_secs: u64,
    pub connection_test_max_tokens: u64,
}

impl Default for SamplingConfig {
    fn default() -> Self {
        Self {
            connect_idle_timeout_secs: 30,
            total_generate_timeout_secs: 300,
            connection_test_max_tokens: 16,
        }
    }
}

impl SamplingConfig {
    pub fn timeouts(&self) -> Timeouts {
        Timeouts {
            connect_idle: Duration::from_secs(self.connect_idle_timeout_secs),
            total_generate: Duration::from_secs(self.total_generate_timeout_secs),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlanningIssuesConfig {
    pub max_goals_per_long_term_cycle: usize,
    pub max_tasks_per_cycle: usize,
    pub max_uncompleted_day_tasks: usize,
}

impl Default for PlanningIssuesConfig {
    fn default() -> Self {
        Self {
            max_goals_per_long_term_cycle: crate::ai::review::MAX_GOALS_PER_LONG_TERM_CYCLE,
            max_tasks_per_cycle: crate::ai::review::MAX_TASKS_PER_CYCLE,
            max_uncompleted_day_tasks: crate::ai::review::MAX_UNCOMPLETED_DAY_TASKS,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LoggingConfig {
    pub max_file_bytes: u64,
    pub max_archive_files: usize,
}

impl Default for LoggingConfig {
    fn default() -> Self {
        Self {
            max_file_bytes: 1_048_576,
            max_archive_files: 5,
        }
    }
}

impl GoalConfig {
    pub fn validate(&self, source: &Path) -> AppResult<()> {
        let invalid = |field: &str, reason: &str| {
            AppError::validation(
                "invalid_user_config",
                format!("{}: invalid `{field}` ({reason})", source.display()),
            )
        };

        let l = &self.agent.limits;
        for (field, val) in [
            ("agent.limits.max_turn_steps", l.max_turn_steps),
            ("agent.limits.max_turn_tool_calls", l.max_turn_tool_calls),
            ("agent.limits.max_turn_model_calls", l.max_turn_model_calls),
            ("agent.limits.max_session_tokens", l.max_session_tokens),
        ] {
            if val == Some(0) {
                return Err(invalid(field, "use null for unlimited, or an integer >= 1"));
            }
        }
        if let Some(ms) = l.turn_duration_ms {
            if ms < 1_000 {
                return Err(invalid(
                    "agent.limits.turn_duration_ms",
                    "use null for unlimited, or >= 1000 ms",
                ));
            }
        }
        if let Some(ms) = l.stream_idle_timeout_ms {
            if ms < 1_000 {
                return Err(invalid(
                    "agent.limits.stream_idle_timeout_ms",
                    "use null for SDK default, or >= 1000 ms",
                ));
            }
        }
        if let Some(ms) = l.tool_execution_timeout_ms {
            if ms < 100 {
                return Err(invalid(
                    "agent.limits.tool_execution_timeout_ms",
                    "use null for unlimited, or >= 100 ms",
                ));
            }
        }

        let mr = &self.agent.model_retry;
        if !(1..=MAX_MODEL_RETRY_MAX_ATTEMPTS).contains(&mr.max_attempts) {
            return Err(invalid(
                "agent.model_retry.max_attempts",
                &format!("must be in 1..={MAX_MODEL_RETRY_MAX_ATTEMPTS}"),
            ));
        }
        if mr.initial_delay_ms > MAX_MODEL_RETRY_INITIAL_DELAY_MS {
            return Err(invalid(
                "agent.model_retry.initial_delay_ms",
                &format!("must be in 0..={MAX_MODEL_RETRY_INITIAL_DELAY_MS}"),
            ));
        }
        if mr.max_delay_ms > MAX_MODEL_RETRY_MAX_DELAY_MS || mr.max_delay_ms < mr.initial_delay_ms {
            return Err(invalid(
                "agent.model_retry.max_delay_ms",
                &format!(
                    "must be in {}..={MAX_MODEL_RETRY_MAX_DELAY_MS}",
                    mr.initial_delay_ms
                ),
            ));
        }

        if !(1..=64).contains(&self.agent.tool_scheduling.max_concurrent_tools) {
            return Err(invalid(
                "agent.tool_scheduling.max_concurrent_tools",
                "must be in 1..=64",
            ));
        }

        let hitl = &self.agent.human_interaction;
        if hitl.ask_timeout_ms < 1_000 {
            return Err(invalid(
                "agent.human_interaction.ask_timeout_ms",
                "must be >= 1000 ms",
            ));
        }
        if hitl.on_ask_timeout != "return_timeout_notice" && hitl.on_ask_timeout != "fail_tool" {
            return Err(invalid(
                "agent.human_interaction.on_ask_timeout",
                "must be \"return_timeout_notice\" or \"fail_tool\"",
            ));
        }

        let ctx = &self.agent.context;
        if ctx.headroom_tokens == Some(0) {
            return Err(invalid(
                "agent.context.headroom_tokens",
                "use null for adaptive default, or >= 1",
            ));
        }
        if !ctx.tool_output_context_ratio.is_finite()
            || ctx.tool_output_context_ratio <= 0.0
            || ctx.tool_output_context_ratio > MAX_TOOL_OUTPUT_CONTEXT_RATIO
        {
            return Err(invalid(
                "agent.context.tool_output_context_ratio",
                &format!("must be in (0.0, {MAX_TOOL_OUTPUT_CONTEXT_RATIO}]"),
            ));
        }
        if !(MIN_CONFIGURED_MAX_TOOL_OUTPUT_BYTES..=MAX_TOOL_OUTPUT_BYTES)
            .contains(&ctx.max_tool_output_bytes)
        {
            return Err(invalid(
                "agent.context.max_tool_output_bytes",
                &format!(
                    "must be in {MIN_CONFIGURED_MAX_TOOL_OUTPUT_BYTES}..={MAX_TOOL_OUTPUT_BYTES}"
                ),
            ));
        }
        if !(MIN_RECALL_MAX_PAGE_BYTES..=MAX_RECALL_MAX_PAGE_BYTES)
            .contains(&ctx.recall.max_page_bytes)
        {
            return Err(invalid(
                "agent.context.recall.max_page_bytes",
                &format!("must be in {MIN_RECALL_MAX_PAGE_BYTES}..={MAX_RECALL_MAX_PAGE_BYTES}"),
            ));
        }
        if ctx.recall.spine_max_bytes > MAX_RECALL_SPINE_MAX_BYTES {
            return Err(invalid(
                "agent.context.recall.spine_max_bytes",
                &format!("must be in 0..={MAX_RECALL_SPINE_MAX_BYTES}"),
            ));
        }
        if let Some(budget) = ctx.skill_catalog_budget_tokens {
            if budget < 64 {
                return Err(invalid(
                    "agent.context.skill_catalog_budget_tokens",
                    "use null for unlimited, or >= 64",
                ));
            }
        }

        let comp = &ctx.compaction;
        if !comp.background_trigger_ratio.is_finite()
            || !comp.blocking_limit_ratio.is_finite()
            || !(0.0 < comp.background_trigger_ratio
                && comp.background_trigger_ratio < comp.blocking_limit_ratio
                && comp.blocking_limit_ratio < 1.0)
        {
            return Err(invalid(
                "agent.context.compaction",
                "must satisfy 0.0 < background_trigger_ratio < blocking_limit_ratio < 1.0",
            ));
        }
        if comp.max_output_tokens == Some(0) {
            return Err(invalid(
                "agent.context.compaction.max_output_tokens",
                "use null for adaptive default, or >= 1",
            ));
        }
        if let Some(ref eff) = comp.effort {
            if !REASONING_EFFORTS.contains(&eff.as_str()) {
                return Err(invalid(
                    "agent.context.compaction.effort",
                    "must be null, \"low\", \"medium\", or \"high\"",
                ));
            }
        }

        let w = &self.agent.watch;
        if !(MIN_WATCH_QUEUE_ITEMS..=MAX_CONFIGURED_WATCH_QUEUE_ITEMS).contains(&w.max_queue_items)
        {
            return Err(invalid(
                "agent.watch.max_queue_items",
                &format!("must be in {MIN_WATCH_QUEUE_ITEMS}..={MAX_CONFIGURED_WATCH_QUEUE_ITEMS}"),
            ));
        }
        if !(MIN_WATCH_QUEUE_BYTES..=MAX_CONFIGURED_WATCH_QUEUE_BYTES).contains(&w.max_queue_bytes)
        {
            return Err(invalid(
                "agent.watch.max_queue_bytes",
                &format!("must be in {MIN_WATCH_QUEUE_BYTES}..={MAX_CONFIGURED_WATCH_QUEUE_BYTES}"),
            ));
        }

        let h = &self.agent.horizon_snapshot;
        if !(1..=50).contains(&h.max_long_term_cycles) {
            return Err(invalid(
                "agent.horizon_snapshot.max_long_term_cycles",
                "must be in 1..=50",
            ));
        }
        for (field, val) in [
            ("agent.horizon_snapshot.max_long_term_tasks", h.max_long_term_tasks),
            ("agent.horizon_snapshot.max_week_tasks", h.max_week_tasks),
            ("agent.horizon_snapshot.max_day_tasks", h.max_day_tasks),
        ] {
            if !(1..=200).contains(&val) {
                return Err(invalid(field, "must be in 1..=200"));
            }
        }

        let s = &self.sampling;
        if !(1..=3_600).contains(&s.connect_idle_timeout_secs) {
            return Err(invalid(
                "sampling.connect_idle_timeout_secs",
                "must be in 1..=3600",
            ));
        }
        if s.total_generate_timeout_secs < s.connect_idle_timeout_secs
            || s.total_generate_timeout_secs > 7_200
        {
            return Err(invalid(
                "sampling.total_generate_timeout_secs",
                &format!("must be in {}..=7200", s.connect_idle_timeout_secs),
            ));
        }
        if !(1..=4_096).contains(&s.connection_test_max_tokens) {
            return Err(invalid(
                "sampling.connection_test_max_tokens",
                "must be in 1..=4096",
            ));
        }

        let p = &self.planning_issues;
        if !(1..=200).contains(&p.max_goals_per_long_term_cycle) {
            return Err(invalid(
                "planning_issues.max_goals_per_long_term_cycle",
                "must be in 1..=200",
            ));
        }
        if !(1..=500).contains(&p.max_tasks_per_cycle) {
            return Err(invalid(
                "planning_issues.max_tasks_per_cycle",
                "must be in 1..=500",
            ));
        }
        if !(1..=500).contains(&p.max_uncompleted_day_tasks) {
            return Err(invalid(
                "planning_issues.max_uncompleted_day_tasks",
                "must be in 1..=500",
            ));
        }

        let lg = &self.logging;
        if !(16_384..=268_435_456).contains(&lg.max_file_bytes) {
            return Err(invalid(
                "logging.max_file_bytes",
                "must be in 16384..=268435456",
            ));
        }
        if !(1..=50).contains(&lg.max_archive_files) {
            return Err(invalid("logging.max_archive_files", "must be in 1..=50"));
        }

        Ok(())
    }
}

/// Writes default `config.json` to `goal_dir` if absent; never overwrites user edits.
pub fn install_missing(goal_dir: &Path) -> AppResult<()> {
    fs::create_dir_all(goal_dir).map_err(|e| io_error(goal_dir, "create", e))?;
    let path = goal_dir.join(CONFIG_FILE_NAME);
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
    {
        Ok(mut file) => {
            let mut body = serde_json::to_string_pretty(&GoalConfig::default())
                .map_err(|e| io_error(&path, "serialize", e))?;
            body.push('\n');
            file.write_all(body.as_bytes())
                .map_err(|e| io_error(&path, "write", e))
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(io_error(&path, "write", e)),
    }
}

/// Parses and validates raw JSON or JSONC (`//`, `/* */`, trailing commas) config text.
pub fn parse_and_validate(raw: &str, source: &Path) -> AppResult<GoalConfig> {
    let cleaned = strip_jsonc(raw);
    let cfg: GoalConfig = serde_json::from_str(&cleaned).map_err(|e| {
        AppError::validation(
            "invalid_user_config",
            format!("{}: JSON parse error: {e}", source.display()),
        )
    })?;
    cfg.validate(source)?;
    Ok(cfg)
}

/// Loads and validates `<goal_dir>/config.json`. Missing file yields `GoalConfig::default()`.
pub fn load_from(goal_dir: &Path) -> AppResult<GoalConfig> {
    let path = goal_dir.join(CONFIG_FILE_NAME);
    let file = match fs::File::open(&path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(GoalConfig::default()),
        Err(e) => return Err(io_error(&path, "read", e)),
    };
    let mut text = String::new();
    file.take(MAX_CONFIG_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|e| io_error(&path, "read", e))?;
    if text.len() as u64 > MAX_CONFIG_BYTES {
        return Err(AppError::validation(
            "invalid_user_config",
            format!(
                "{}: config file must be at most {MAX_CONFIG_BYTES} bytes",
                path.display()
            ),
        ));
    }
    if text.trim().is_empty() {
        return Ok(GoalConfig::default());
    }
    parse_and_validate(&text, &path)
}

/// Loads `~/.goal/config.json` in production. Under `#[cfg(test)]`, always returns defaults
/// so developer home configuration never leaks into unit tests.
pub fn load() -> AppResult<GoalConfig> {
    #[cfg(test)]
    {
        Ok(GoalConfig::default())
    }
    #[cfg(not(test))]
    {
        load_from(&goal_dir()?)
    }
}

/// Best-effort loader: logs a warning and falls back to defaults on syntax or range errors.
pub fn load_effective() -> GoalConfig {
    match load() {
        Ok(cfg) => cfg,
        Err(err) => {
            crate::logging::warn("ai::config", &format!("using default config: {err}"));
            GoalConfig::default()
        }
    }
}

/// Best-effort loader targeting an explicit `goal_dir` when supplied, otherwise [`load_effective`].
pub fn load_effective_from(goal_dir: Option<&Path>) -> GoalConfig {
    match goal_dir {
        Some(dir) => match load_from(dir) {
            Ok(cfg) => cfg,
            Err(err) => {
                crate::logging::warn("ai::config", &format!("using default config: {err}"));
                GoalConfig::default()
            }
        },
        None => load_effective(),
    }
}

fn io_error(path: &Path, operation: &str, e: impl std::fmt::Display) -> AppError {
    AppError::validation(
        "invalid_user_config",
        format!("Cannot {operation} {}: {e}", path.display()),
    )
}

/// Strips `//` line comments, `/* ... */` block comments, and trailing commas before `}` or `]`
/// outside JSON string literals, preserving newlines and all UTF-8 characters.
fn strip_jsonc(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut no_comments = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    let mut in_string = false;
    let mut escaped = false;

    while i < bytes.len() {
        let b = bytes[i];
        if in_string {
            no_comments.push(b);
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if b == b'"' {
            in_string = true;
            no_comments.push(b);
            i += 1;
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            while i < bytes.len() {
                if bytes[i] == b'\n' {
                    no_comments.push(b'\n');
                }
                if bytes[i] == b'*' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
                    i += 2;
                    break;
                }
                i += 1;
            }
            continue;
        }
        no_comments.push(b);
        i += 1;
    }

    let mut out = Vec::with_capacity(no_comments.len());
    let mut j = 0usize;
    in_string = false;
    escaped = false;
    while j < no_comments.len() {
        let b = no_comments[j];
        if in_string {
            out.push(b);
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            j += 1;
            continue;
        }
        if b == b'"' {
            in_string = true;
            out.push(b);
            j += 1;
            continue;
        }
        if b == b',' {
            let mut k = j + 1;
            while k < no_comments.len() && matches!(no_comments[k], b' ' | b'\t' | b'\r' | b'\n') {
                k += 1;
            }
            if k < no_comments.len() && matches!(no_comments[k], b'}' | b']') {
                j += 1;
                continue;
            }
        }
        out.push(b);
        j += 1;
    }

    String::from_utf8(out).unwrap_or_else(|_| input.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn install_missing_writes_defaults_with_unlimited_turn_limits_and_preserves_edits() {
        let dir = tempfile::tempdir().unwrap();
        let goal_dir = dir.path().join("goal-config");
        install_missing(&goal_dir).unwrap();

        let path = goal_dir.join(CONFIG_FILE_NAME);
        let raw = fs::read_to_string(&path).unwrap();
        let loaded = load_from(&goal_dir).unwrap();
        assert_eq!(loaded, GoalConfig::default());
        assert_eq!(loaded.agent.limits.max_turn_steps, None);
        assert_eq!(loaded.agent.limits.max_turn_tool_calls, None);
        assert_eq!(loaded.agent.limits.max_turn_model_calls, None);
        assert_eq!(loaded.agent.context.max_tool_output_bytes, 262_144);
        assert_eq!(loaded.agent.context.recall.max_page_bytes, 16_384);
        assert_eq!(loaded.agent.context.recall.spine_max_bytes, 2_048);
        assert!(loaded.agent.watch.coalesce_deltas);
        assert!(raw.contains("\"max_turn_tool_calls\": null"));
        assert!(raw.contains("\"max_turn_steps\": null"));

        fs::write(
            &path,
            r#"{ "agent": { "limits": { "max_turn_tool_calls": 42 } } }"#,
        )
        .unwrap();
        install_missing(&goal_dir).unwrap();
        let reread = load_from(&goal_dir).unwrap();
        assert_eq!(reread.agent.limits.max_turn_tool_calls, Some(42));
        // Unspecified fields retain defaults.
        assert_eq!(reread.agent.limits.max_turn_steps, None);
        assert_eq!(reread.agent.model_retry.max_attempts, 4);
    }

    #[test]
    fn supports_jsonc_comments_trailing_commas_and_partial_overrides() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CONFIG_FILE_NAME);
        fs::write(
            &path,
            r#"{
              // 中文注释与 URL 字符串 http://127.0.0.1:8080/v1 不应破坏解析
              "agent": {
                /* 块注释 */
                "limits": {
                  "max_turn_steps": 30,
                  "stream_idle_timeout_ms": 120000,
                },
                "context": {
                  "recall_synthesis": true,
                  "recall": {
                    "max_page_bytes": 32768,
                    "spine_max_bytes": 0,
                  },
                  "skill_catalog_budget_tokens": null,
                },
              },
              "planning_issues": {
                "max_uncompleted_day_tasks": 15,
              },
            }"#,
        )
        .unwrap();

        let cfg = load_from(dir.path()).unwrap();
        assert_eq!(cfg.agent.limits.max_turn_steps, Some(30));
        assert_eq!(cfg.agent.limits.max_turn_tool_calls, None);
        assert_eq!(cfg.agent.limits.stream_idle_timeout_ms, Some(120_000));
        assert_eq!(cfg.agent.context.recall.max_page_bytes, 32_768);
        assert_eq!(cfg.agent.context.recall.spine_max_bytes, 0);
        assert_eq!(cfg.agent.context.skill_catalog_budget_tokens, None);
        assert_eq!(cfg.planning_issues.max_uncompleted_day_tasks, 15);
        assert_eq!(cfg.planning_issues.max_goals_per_long_term_cycle, 5);
        assert_eq!(cfg.sampling.connect_idle_timeout_secs, 30);
    }

    #[test]
    fn rejects_out_of_range_values_with_path_and_field_name() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CONFIG_FILE_NAME);

        let cases = [
            (
                r#"{"agent":{"limits":{"max_turn_tool_calls":0}}}"#,
                "agent.limits.max_turn_tool_calls",
            ),
            (
                r#"{"agent":{"model_retry":{"max_attempts":11}}}"#,
                "agent.model_retry.max_attempts",
            ),
            (
                r#"{"agent":{"model_retry":{"initial_delay_ms":5000,"max_delay_ms":1000}}}"#,
                "agent.model_retry.max_delay_ms",
            ),
            (
                r#"{"agent":{"context":{"compaction":{"background_trigger_ratio":0.9,"blocking_limit_ratio":0.8}}}}"#,
                "agent.context.compaction",
            ),
            (
                r#"{"agent":{"context":{"recall":{"max_page_bytes":1024}}}}"#,
                "agent.context.recall.max_page_bytes",
            ),
            (
                r#"{"agent":{"context":{"recall":{"spine_max_bytes":9000}}}}"#,
                "agent.context.recall.spine_max_bytes",
            ),
            (
                r#"{"agent":{"watch":{"max_queue_items":0}}}"#,
                "agent.watch.max_queue_items",
            ),
            (
                r#"{"sampling":{"connect_idle_timeout_secs":120,"total_generate_timeout_secs":60}}"#,
                "sampling.total_generate_timeout_secs",
            ),
            (
                r#"{"logging":{"max_file_bytes":100}}"#,
                "logging.max_file_bytes",
            ),
        ];

        for (raw, expected_field) in cases {
            let err = parse_and_validate(raw, &path).unwrap_err();
            match err {
                AppError::Validation { code, message } => {
                    assert_eq!(code, "invalid_user_config");
                    assert!(
                        message.contains(expected_field),
                        "expected {expected_field} in {message}"
                    );
                    assert!(
                        message.contains(&path.display().to_string()),
                        "expected path in {message}"
                    );
                }
                other => panic!("expected validation error, got {other:?}"),
            }
        }
    }

    #[test]
    fn load_effective_from_falls_back_to_defaults_on_broken_file() {
        let _logging = crate::logging::TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(CONFIG_FILE_NAME), "{ not valid json").unwrap();
        let cfg = load_effective_from(Some(dir.path()));
        assert_eq!(cfg, GoalConfig::default());
    }
}
