import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getPlannerState, getPreviewSummary, type Json, type Subtask, type Task, type TaskSnapshot } from "../../lib/ipc";
import { errorMessage, formatDate, t, useTranslation } from "../../lib/i18n";
import { invalidateAgentEffects, qk } from "../../lib/events";
import { ApprovalCard } from "../../ui/ai";
import { Button } from "../../ui";
import { invalidateTasks } from "../planner/actions";

// Approval Card layout adapted from UI by Halaska (MIT; public/licenses/halaska-ui.txt).
// Decisions resolve actual task previews; there are no demo timers or optimistic receipts.
export function PlanApprovalCard({
  disabled = false,
  excludeTaskIds,
}: {
  disabled?: boolean;
  excludeTaskIds?: ReadonlySet<string>;
}) {
  const { t: translate } = useTranslation("ai");
  const cycles = useQuery({ queryKey: qk.pendingTaskCycles(), queryFn: () => invoke<string[]>("get_pending_task_cycles") });
  if (cycles.isError) return <p role="alert" className="mb-2 text-caption text-danger">{translate("proposals.planLoadFailed", { message: errorMessage(cycles.error) })}</p>;
  const pendingIds = [...new Set(cycles.data ?? [])];
  return <>{pendingIds.map((id) => <CycleApprovalCard key={id} cycleId={id} disabled={disabled} excludeTaskIds={excludeTaskIds} />)}</>;
}

function CycleApprovalCard({
  cycleId,
  disabled = false,
  excludeTaskIds,
}: {
  cycleId: string;
  disabled?: boolean;
  excludeTaskIds?: ReadonlySet<string>;
}) {
  const { t: translate } = useTranslation("ai");
  const [showAll, setShowAll] = useState(false);
  const client = useQueryClient();
  const preview = useQuery({ queryKey: qk.previewSummary(cycleId), queryFn: () => getPreviewSummary(cycleId), enabled: Boolean(cycleId) });
  const planner = useQuery({ queryKey: qk.plannerState(), queryFn: getPlannerState });
  const cycle = planner.data?.cycles?.find((item) => item.id === cycleId);
  const agentDecisionBusy = useIsMutating({ mutationKey: qk.agentDecision() }) > 0;
  const decision = useMutation({
    mutationKey: qk.agentDecision(),
    mutationFn: async ({ task, keep }: { task: Task; keep: boolean }) => {
      await invoke("resolve_coach_task_preview", { taskId: task.id, approve: keep });
      return { task, keep };
    },
    onSettled: async () => {
      invalidateTasks(client, cycleId);
      invalidateAgentEffects(client);
      await client.invalidateQueries({ queryKey: qk.previewSummary(cycleId) });
    },
  });
  const batchDecision = useMutation({
    mutationKey: qk.agentDecision(),
    mutationFn: async ({ list, keep }: { list: Task[]; keep: boolean }) => {
      for (const task of list) {
        await invoke("resolve_coach_task_preview", { taskId: task.id, approve: keep });
      }
      return { keep };
    },
    onSettled: async () => {
      invalidateTasks(client, cycleId);
      invalidateAgentEffects(client);
      await client.invalidateQueries({ queryKey: qk.previewSummary(cycleId) });
    },
  });
  const rawTasks = preview.data?.tasks ?? [];
  const tasks = excludeTaskIds?.size
    ? rawTasks.filter((item) => !excludeTaskIds.has(item.id))
    : rawTasks;
  if (preview.isError) return <p role="alert" className="mb-2 text-caption text-danger">{translate("proposals.planLoadFailed", { message: errorMessage(preview.error) })}</p>;
  if (!tasks.length) return null;
  const busy = disabled || agentDecisionBusy || decision.isPending || batchDecision.isPending;
  const foldLimit = 2;
  const hasOverflow = tasks.length > foldLimit;
  const visibleTasks = hasOverflow && !showAll ? tasks.slice(0, foldLimit) : tasks;
  const resolvableTasks = tasks.filter((item) => Boolean(preview.data?.originals?.[item.id]));
  const errorObj = decision.isError ? decision.error : batchDecision.isError ? batchDecision.error : undefined;

  return (
      <ApprovalCard
        label={translate("proposals.planLabel")}
        title={translate("proposals.planWaiting")}
        subtitle={`${cycle?.title ?? translate("issue.currentPlan")}${cycle?.starts_on && cycle.title !== cycle.starts_on ? ` · ${formatDate(cycle.starts_on)}` : ""}`}
        count={translate("proposals.count", { count: tasks.length })}
        footer={disabled ? (
          <p className="mr-auto text-caption text-hint">{translate("proposals.waitForTurn")}</p>
        ) : tasks.length >= 2 && resolvableTasks.length === tasks.length ? (
          <>
            {hasOverflow && (
              <Button size="compact" variant="ghost" className="mr-auto" onClick={() => setShowAll((v) => !v)}>
                {showAll ? translate("proposals.showLess") : translate("proposals.showMore", { count: tasks.length - foldLimit })}
              </Button>
            )}
            <Button size="compact" variant="ghost" disabled={busy} onClick={() => batchDecision.mutate({ list: resolvableTasks, keep: false })}>
              {translate("proposals.discardAll")}
            </Button>
            <Button size="compact" variant="primary" disabled={busy} loading={batchDecision.isPending && batchDecision.variables?.keep === true}
              onClick={() => batchDecision.mutate({ list: resolvableTasks, keep: true })}>
              {translate("proposals.applyAll")}
            </Button>
          </>
        ) : undefined}
        error={errorObj !== undefined ? errorMessage(errorObj) : undefined}
      >
        {visibleTasks.map((task) => {
          const original = preview.data?.originals?.[task.id];
          const kind = task.proposal === "delete" ? "delete" : original && (!original.original_exists || !original.title?.trim()) ? "add" : "update";
          const kindLabel = translate(`proposals.${kind}`);
          const changes = original ? detailChanges(original, task) : [];
          return <article key={task.id} aria-label={translate("proposals.taskAria", { kind: kindLabel, title: task.title })} className="px-2.5 py-2">
            <div className="flex items-baseline justify-between gap-2">
              <div className="min-w-0">
                <span className="mr-1.5 text-[11px] font-medium text-secondary">{kindLabel}</span>
                {kind === "update" && original?.title !== task.title && <del className="mr-1.5 break-words text-caption text-hint">{original?.title}</del>}
                <span className="break-words text-menu font-medium text-primary">{task.title}</span>
              </div>
            </div>
            {(preview.data?.deletion_impacts?.[task.id]?.length ?? 0) > 0 && <p className="mt-1 break-words text-caption text-secondary">{translate("proposals.deleteRelated", { items: preview.data!.deletion_impacts[task.id]!.join(translate("common.listSeparator")) })}</p>}
            {changes.length > 0 && <dl className="mt-1.5 space-y-1 text-caption">
              {changes.map(([label, before, after]) => <div key={label} className="flex flex-wrap items-baseline gap-x-1.5">
                <dt className="text-secondary">{label}</dt>
                {before && <dd className="whitespace-pre-wrap break-words text-hint"><del>{before}</del></dd>}
                <dd className="whitespace-pre-wrap break-words text-primary">{after || translate("proposals.clear")}</dd>
              </div>)}
            </dl>}
            {!original && <p className="mt-1 text-caption text-danger">{translate("proposals.missingSnapshot")}</p>}
            <div className="mt-2 flex justify-end gap-1.5">
              <Button size="compact" variant="ghost" disabled={busy || !original} aria-label={translate("proposals.rejectTask", { title: task.title })}
                onClick={() => decision.mutate({ task, keep: false })}>{translate("proposals.rejectChange")}</Button>
              <Button size="compact" variant="primary" disabled={busy || !original} aria-label={translate("proposals.applyTask", { title: task.title })}
                loading={decision.isPending && decision.variables?.task.id === task.id && decision.variables.keep}
                onClick={() => decision.mutate({ task, keep: true })}>{kind === "delete" ? translate("proposals.confirmDelete") : kind === "add" ? translate("proposals.confirmAdd") : translate("proposals.confirmChange")}</Button>
            </div>
          </article>;
        })}
      </ApprovalCard>
  );
}

const BREAKDOWN_FIELDS = [
  ["context", "clarification", "proposals.field.context.clarification"], ["context", "background", "proposals.field.context.background"], ["context", "stakeholders", "proposals.field.context.stakeholders"],
  ["output", "value", "proposals.field.output.value"], ["outcome", "value", "proposals.field.outcome.value"], ["outcome", "verification_method", "proposals.field.outcome.verification_method"],
  ["outcome", "controlled_by_user", "proposals.field.outcome.controlled_by_user"], ["scope", "effort", "proposals.field.scope.effort"], ["scope", "fully_decomposed", "proposals.field.scope.fully_decomposed"],
] as const;

function breakdownValue(value: Json | null, part: string, field: string): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const group = value[part];
  if (!group || typeof group !== "object" || Array.isArray(group)) return "";
  const result = group[field];
  return typeof result === "string" ? result : typeof result === "boolean" ? result ? t("ai:proposals.yes") : t("ai:proposals.no") : "";
}

function stepsText(steps: Subtask[], depth = 0): string {
  return steps.map((step) => `${"  ".repeat(depth)}${step.completed ? "✓" : "•"} ${step.title}${step.children?.length ? `\n${stepsText(step.children, depth + 1)}` : ""}`).join("\n");
}

function detailChanges(original: TaskSnapshot, task: Task): Array<[string, string, string]> {
  if (task.proposal === "delete") return [];
  const changes: Array<[string, string, string]> = [];
  for (const [part, field, label] of BREAKDOWN_FIELDS) {
    const before = breakdownValue(original.goal_breakdown, part, field);
    const after = breakdownValue(task.goal_breakdown, part, field);
    if (before !== after) changes.push([t(`ai:${label}`), before, after]);
  }
  const before = stepsText(original.subtasks ?? []);
  const after = stepsText(task.subtasks);
  if (before !== after) changes.push([t("ai:proposals.field.steps"), before, after]);
  const noteBefore = original.note ?? "";
  const noteAfter = task.note ?? "";
  if (original.original_exists ? original.note != null && noteBefore !== noteAfter : noteAfter.trim() !== "") {
    changes.push([t("ai:proposals.field.note"), noteBefore, noteAfter]);
  }
  if (original.original_exists && original.completed !== task.completed) changes.push([t("ai:proposals.field.completion"), original.completed ? t("ai:proposals.completed") : t("ai:proposals.incomplete"), task.completed ? t("ai:proposals.completed") : t("ai:proposals.incomplete")]);
  return changes;
}
