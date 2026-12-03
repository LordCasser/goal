//! Agent proposal commands: preview summary and Keep/Revert (single & batch).

use tauri::State;

use crate::db::Db;
use crate::domain::task::Task;
use crate::error::AppResult;
use crate::service::proposals::{self, PreviewSummary};

use super::emit_mutation;

#[tauri::command]
pub fn get_pending_task_cycles(db: State<'_, Db>) -> AppResult<Vec<String>> {
    proposals::pending_cycle_ids(&db)
}

#[tauri::command]
pub async fn resolve_coach_task_preview(
    app: tauri::AppHandle<tauri::Wry>,
    db: State<'_, Db>,
    runtime: State<'_, crate::ai::runtime::GoalAgentRuntime>,
    task_id: String,
    approve: bool,
) -> AppResult<()> {
    runtime.ensure_no_active_turn().await?;
    let (mutation, receipt_text, receipt_payload) =
        crate::ai::actions::resolve_task_preview_with_receipt(&db, &task_id, approve)?;
    emit_mutation(&app, &mutation);
    runtime
        .record_approval_receipt(&receipt_text, receipt_payload)
        .await;
    use tauri::Emitter;
    let _ = app.emit("agent:actions_changed", ());
    Ok(())
}

#[tauri::command]
pub fn get_preview_summary(db: State<'_, Db>, cycle_id: String) -> AppResult<PreviewSummary> {
    proposals::get_preview_summary(&db, &cycle_id)
}

#[tauri::command]
pub fn keep_task_preview(
    app: tauri::AppHandle<tauri::Wry>,
    db: State<'_, Db>,
    task_id: String,
) -> AppResult<Task> {
    let mutation = proposals::keep_task_preview(&db, &task_id)?;
    emit_mutation(&app, &mutation);
    Ok(mutation.value)
}

#[tauri::command]
pub fn undo_task_preview(
    app: tauri::AppHandle<tauri::Wry>,
    db: State<'_, Db>,
    task_id: String,
) -> AppResult<()> {
    let mutation = proposals::undo_task_preview(&db, &task_id)?;
    emit_mutation(&app, &mutation);
    Ok(())
}

#[tauri::command]
pub fn keep_all_previews(
    app: tauri::AppHandle<tauri::Wry>,
    db: State<'_, Db>,
    cycle_id: String,
) -> AppResult<usize> {
    let mutation = proposals::keep_all_previews(&db, &cycle_id)?;
    emit_mutation(&app, &mutation);
    Ok(mutation.value)
}

#[tauri::command]
pub fn undo_all_previews(
    app: tauri::AppHandle<tauri::Wry>,
    db: State<'_, Db>,
    cycle_id: String,
) -> AppResult<usize> {
    let mutation = proposals::undo_all_previews(&db, &cycle_id)?;
    emit_mutation(&app, &mutation);
    Ok(mutation.value)
}
