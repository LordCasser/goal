//! Agent conversation and planning-issue commands (add-ai-planning-core §9).
//!
//! Provider resolution happens per command from [`AiSettingsState`] — no
//! active provider answers with the stable `no_active_provider` code the UI
//! maps to the settings entry (spec: AI 不可用引导). Every turn completion
//! emits `agent:conversation_updated`; payloads never carry business data.

use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::ai::agent::context::{PageContext, TurnContext};
use crate::ai::agent::turn;
use crate::ai::llm::resolve;
use crate::ai::llm::RealProvider;
use crate::ai::review::IssueCache;
use crate::ai::runtime::{
    GoalAgentRuntime, ReferencedContextInput, RuntimeConversationView, RuntimeTurnResult,
};
use crate::db::Db;
use crate::error::AppResult;
use crate::providers::service::AiSettingsState;

#[tauri::command]
pub fn get_agent_actions(db: State<'_, Db>) -> AppResult<Vec<crate::ai::actions::PendingAction>> {
    crate::ai::actions::list_all(&db)
}

/// Deliberately not a model tool. Only the user's approval card calls this.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn resolve_agent_action(
    app: AppHandle<tauri::Wry>,
    db: State<'_, Db>,
    ai: State<'_, AiSettingsState>,
    runtime: State<'_, GoalAgentRuntime>,
    scheduler: State<'_, crate::service::reminders::Scheduler>,
    cycle_id: String,
    action_id: String,
    approve: bool,
) -> AppResult<()> {
    runtime.ensure_no_active_turn().await?;
    let item = crate::ai::actions::claim(&db, &cycle_id, &action_id, approve)?;
    if approve {
        let result = crate::ai::actions::apply(&db, &ai, &item.action).await;
        crate::ai::actions::finish(&db, &action_id, result.is_ok())?;
        result?;
        scheduler.wake();
        if matches!(
            item.action,
            crate::ai::actions::Action::Settings(
                crate::ai::actions::SettingAction::ActiveModel { .. }
                    | crate::ai::actions::SettingAction::Locale { .. }
            )
        ) {
            let _ = runtime.sync_surface().await;
        }
    }
    let locale = crate::i18n::for_db(&db)?;
    let summary = if item.summary_key.is_empty() {
        item.summary.clone()
    } else {
        crate::i18n::render_message(
            locale,
            &crate::i18n::LocalizedMessage::new(item.summary_key.clone(), serde_json::json!({})),
        )
    };
    let details = item
        .details
        .iter()
        .map(|detail| crate::i18n::render_message(locale, detail))
        .collect::<Vec<_>>();
    let operation = serde_json::to_value(&item.action)
        .ok()
        .and_then(|value| value.get("change").cloned())
        .and_then(|value| {
            value
                .get("operation")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        })
        .or_else(|| {
            serde_json::to_value(&item.action).ok().and_then(|value| {
                value
                    .get("change")
                    .and_then(|change| change.get("setting"))
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_owned)
            })
        })
        .unwrap_or_else(|| "day_move".into());
    let decision = if approve {
        "applied"
    } else if item.state == "applying" {
        "closed"
    } else {
        "rejected"
    };
    let status_key = format!("backend-actions:receipt.{decision}");
    let status = crate::i18n::render_message(
        locale,
        &crate::i18n::LocalizedMessage::new(status_key, serde_json::json!({})),
    );
    let receipt = crate::i18n::render_message(
        locale,
        &crate::i18n::LocalizedMessage::new(
            "backend-actions:receipt.action",
            serde_json::json!({"status": status, "summary": summary, "details": details.join(if locale == crate::i18n::Locale::ZhCn { "，" } else { ", " })}),
        ),
    );
    let result = serde_json::json!({"summary_key":item.summary_key,"details":item.details,"decision":decision,"operation":operation});
    let receipt_payload = serde_json::json!({"text":receipt,"result":result,"target_kind":"action","target_id":action_id,"decision":decision});
    runtime
        .record_approval_receipt(&receipt, receipt_payload)
        .await;
    // Invalidation only; all data is reread from the authoritative stores.
    use tauri::Emitter;
    let _ = app.emit("agent:actions_changed", ());
    Ok(())
}

/// Resolves the active provider or fails with the settings-entry error code
/// (`no_active_provider` and friends; spec: AI 不可用引导).
fn build_provider(
    ai: &AiSettingsState,
) -> AppResult<(
    Arc<dyn crate::ai::llm::LlmProvider>,
    crate::ai::llm::ResolvedProvider,
)> {
    let resolved = resolve(ai).map_err(turn::app_error)?;
    if resolved.config.connection_verified_at.is_none() {
        return Err(crate::error::AppError::validation(
            "provider_not_verified",
            "Test and select a model before using AI.",
        ));
    }
    Ok((Arc::new(RealProvider::new(resolved.clone())), resolved))
}

#[tauri::command]
pub async fn start_agent_conversation(
    runtime: State<'_, GoalAgentRuntime>,
) -> AppResult<RuntimeConversationView> {
    runtime.start_conversation().await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn send_agent_message(
    runtime: State<'_, GoalAgentRuntime>,
    cycle_id: Option<String>,
    text: String,
    focused_task_id: Option<String>,
    page_context: Option<PageContext>,
    effort: Option<String>,
    provider_id: Option<String>,
    model_id: Option<String>,
    skill_id: Option<String>,
    references: Option<Vec<ReferencedContextInput>>,
    interrupt: Option<bool>,
) -> AppResult<RuntimeTurnResult> {
    let model_override = provider_id.zip(model_id);
    runtime
        .send_message_with_interrupt(
            TurnContext {
                cycle_id,
                focused_task_id,
                page: page_context,
            },
            &text,
            effort,
            model_override,
            skill_id,
            references.unwrap_or_default(),
            interrupt.unwrap_or(false),
        )
        .await
}

#[tauri::command]
pub async fn get_agent_conversation(
    runtime: State<'_, GoalAgentRuntime>,
) -> AppResult<Option<RuntimeConversationView>> {
    runtime.get_conversation().await
}

#[tauri::command]
pub async fn cancel_agent_turn(runtime: State<'_, GoalAgentRuntime>) -> AppResult<()> {
    runtime.cancel_turn().await
}

#[tauri::command]
pub async fn new_agent_session(
    runtime: State<'_, GoalAgentRuntime>,
) -> AppResult<RuntimeConversationView> {
    runtime.new_session().await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn rewind_agent_turn(
    runtime: State<'_, GoalAgentRuntime>,
    point_id: String,
    resend_prompt: Option<String>,
    cycle_id: Option<String>,
    focused_task_id: Option<String>,
    page_context: Option<PageContext>,
    effort: Option<String>,
    references: Option<Vec<ReferencedContextInput>>,
) -> AppResult<RuntimeTurnResult> {
    let turn_ctx = if cycle_id.is_some() || focused_task_id.is_some() || page_context.is_some() {
        Some(TurnContext {
            cycle_id,
            focused_task_id,
            page: page_context,
        })
    } else {
        None
    };
    runtime
        .rewind_turn(
            &point_id,
            resend_prompt,
            turn_ctx,
            effort,
            references.unwrap_or_default(),
        )
        .await
}

#[tauri::command]
pub async fn resolve_agent_interaction(
    runtime: State<'_, GoalAgentRuntime>,
    interaction_id: String,
    response: serde_json::Value,
) -> AppResult<()> {
    runtime.resolve_interaction(&interaction_id, response).await
}

/// Activate the cycle-specific planning skill, then ask the configured model
/// to begin the conversation. The entry is useful without a second Send.
#[tauri::command]
pub async fn start_planning(
    runtime: State<'_, GoalAgentRuntime>,
    cycle_id: String,
    page_context: Option<PageContext>,
) -> AppResult<RuntimeTurnResult> {
    runtime.start_planning(cycle_id, page_context).await
}

#[tauri::command]
pub async fn start_goal_setting(
    runtime: State<'_, GoalAgentRuntime>,
    cycle_id: String,
    task_id: String,
) -> AppResult<RuntimeTurnResult> {
    runtime.start_goal_setting(cycle_id, task_id).await
}

#[tauri::command]
pub async fn start_prioritization(
    runtime: State<'_, GoalAgentRuntime>,
    cycle_id: String,
) -> AppResult<RuntimeTurnResult> {
    runtime.start_prioritization(cycle_id).await
}

/// Read current diagnostics and freshness. An explicit AI refresh propagates
/// provider and response errors instead of claiming a successful empty report.
#[tauri::command]
pub async fn get_planning_issue_report(
    db: State<'_, Db>,
    cache: State<'_, IssueCache>,
    ai: State<'_, AiSettingsState>,
    cycle_id: String,
    refresh: bool,
) -> AppResult<crate::ai::review::IssueReport> {
    if refresh {
        let (provider, resolved) = build_provider(&ai)?;
        crate::ai::review::review_cached_with_semantic(
            &db,
            &cache,
            &resolved,
            provider.as_ref(),
            &cycle_id,
        )
        .await?;
    }
    let model_key = ai
        .store
        .resolve_active_model()
        .map(|(p, m)| format!("{}:{}", p.id, m.model_id));
    crate::ai::review::issue_report(&db, &cache, &cycle_id, model_key.as_deref())
}

#[tauri::command]
pub async fn dismiss_planning_issue(
    db: State<'_, Db>,
    cycle_id: String,
    issue_type: String,
    task_id: Option<String>,
    reason: Option<String>,
) -> AppResult<()> {
    crate::ai::review::dismiss(
        &db,
        &cycle_id,
        &issue_type,
        task_id.as_deref(),
        reason.as_deref(),
    )
}

#[tauri::command]
pub async fn get_planning_issue_dismissals(
    db: State<'_, Db>,
    cycle_id: String,
) -> AppResult<Vec<crate::ai::review::Dismissal>> {
    let conn = db.pool().get()?;
    crate::ai::review::dismissals_for_cycle(&conn, &cycle_id)
}

#[tauri::command]
pub async fn analyze_planning_period(
    db: State<'_, Db>,
    ai: State<'_, AiSettingsState>,
    request: crate::ai::period_analysis::PeriodRequest,
) -> AppResult<crate::ai::period_analysis::PeriodAnalysis> {
    let (provider, resolved) = build_provider(&ai)?;
    if resolved.config.connection_verified_at.is_none() {
        return Err(crate::error::AppError::validation(
            "provider_not_verified",
            "Test and select a model before analysis.",
        ));
    }
    crate::ai::period_analysis::analyze(&db, provider.as_ref(), &request).await
}
