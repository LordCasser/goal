/**
 * Settings → AI: layered full-width provider & model configuration.
 *
 * Hierarchy tailored for the common single-provider workflow while scaling
 * cleanly to multiple providers:
 * 1. Compact active-model selector strip at the top.
 * 2. Full-width collapsible provider cards (single provider expanded by
 *    default; additional providers collapse cleanly without a cramped sidebar).
 * 3. Compact Coach preferences block at the bottom.
 */
import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  Button,
  Checkbox,
  EmptyState,
  Input,
  ProgressDot,
  Select,
  SelectGroup,
  SelectItem,
  SelectLabel,
} from "../../ui";
import { qk } from "../../lib/events";
import { getAiSettings, getAppFlag, setActiveProvider, setAppFlag } from "../../lib/ipc";
import { errorMessage, useTranslation } from "../../lib/i18n";
import type { AiSettingsSummary } from "../../lib/ipc";
import { ProviderForm } from "./ProviderForm";
import {
  AI_AVAILABILITY_KEY,
  AI_SETTINGS_KEY,
  PLAN_WITH_AI_FLAG,
  PLAN_WITH_AI_KEY,
  usePlanWithAIPreference,
} from "../agent/PlanWithAI";

export function AiSettingsPage(): JSX.Element {
  const { t } = useTranslation("ai");
  const queryClient = useQueryClient();
  const contextSetting = useQuery({
    queryKey: ["app-flag", "ai.context-idle-minutes"],
    queryFn: () => getAppFlag("ai.context-idle-minutes"),
  });
  const [contextMinutes, setContextMinutes] = useState("15");
  useEffect(() => {
    if (contextSetting.isSuccess) setContextMinutes(contextSetting.data ?? "15");
  }, [contextSetting.data, contextSetting.isSuccess]);
  const saveTimeout = useMutation({
    mutationFn: () => setAppFlag("ai.context-idle-minutes", contextMinutes),
    onSuccess: async () => {
      queryClient.setQueryData(["app-flag", "ai.context-idle-minutes"], contextMinutes);
      await queryClient.invalidateQueries({ queryKey: ["agent-conversation"] });
    },
  });
  const validTimeout =
    /^\d+$/.test(contextMinutes) && Number(contextMinutes) >= 1 && Number(contextMinutes) <= 1440;
  const preference = usePlanWithAIPreference();
  const planEntry = useMutation({
    mutationFn: (enabled: boolean) => setAppFlag(PLAN_WITH_AI_FLAG, String(enabled)),
    onSuccess: (_result, enabled) => queryClient.setQueryData(PLAN_WITH_AI_KEY, String(enabled)),
  });
  const settingsQuery = useQuery({
    queryKey: AI_SETTINGS_KEY,
    queryFn: getAiSettings,
  });

  // 写操作成功后的失效通知；同时刷新助理会话状态与上下文预算。
  const invalidate = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: AI_SETTINGS_KEY }),
      queryClient.invalidateQueries({ queryKey: AI_AVAILABILITY_KEY }),
      queryClient.invalidateQueries({ queryKey: ["issue-report"] }),
      queryClient.invalidateQueries({ queryKey: qk.agentConversation() }),
    ]);
  }, [queryClient]);

  const activate = useMutation({
    mutationFn: ({ providerId, modelId }: { providerId: string; modelId: string }) =>
      setActiveProvider(providerId, modelId),
    onSuccess: invalidate,
  });

  const initializedRef = useRef(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [addingNew, setAddingNew] = useState(false);

  const summary: AiSettingsSummary = settingsQuery.data ?? {
    active_provider: null,
    active_model_id: null,
    providers: [],
    ai_available: false,
  };

  // Initial expansion: expand active (or first) provider so single-provider
  // users land straight on their editable card; prune removed provider IDs.
  useEffect(() => {
    const data = settingsQuery.data;
    if (data === undefined) return;

    if (!initializedRef.current) {
      initializedRef.current = true;
      const preferred = data.providers.find((p) => p.is_active) ?? data.providers[0];
      if (preferred) {
        setExpandedIds(new Set([preferred.id]));
      }
      return;
    }

    setExpandedIds((current) => {
      const validIds = new Set(data.providers.map((p) => p.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of current) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : current;
    });
  }, [settingsQuery.data]);

  const toggleExpanded = (id: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSavedProvider = (providerId: string) => {
    setAddingNew(false);
    setExpandedIds((current) => {
      const next = new Set(current);
      next.add(providerId);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Page header */}
      <header className="flex flex-col gap-1">
        <h3 className="text-section-title font-semibold text-primary">{t("settings.title")}</h3>
        <p className="text-caption text-secondary">{t("settings.description")}</p>
        {settingsQuery.isError && (
          <p role="alert" className="text-caption text-danger">
            {errorMessage(settingsQuery.error)}
          </p>
        )}
      </header>

      {/* Layer 0: Compact active-model selector strip */}
      <section className="rounded-xl border border-light bg-subtle/50 px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <label htmlFor="active-ai-model" className="text-body font-medium text-primary">
              {t("settings.current")}
            </label>
            <span className="inline-flex items-center gap-1.5 text-caption text-secondary">
              <ProgressDot tone={summary.ai_available ? "active" : "idle"} />
              {summary.ai_available ? t("settings.connected") : t("settings.selectVerified")}
            </span>
          </div>
          <Select
            id="active-ai-model"
            aria-label={t("settings.selectProviderModel")}
            placeholder={t("settings.selectPlaceholder")}
            triggerClassName="h-9 w-full sm:w-[320px] md:w-[360px] text-body"
            value={
              summary.active_provider && summary.active_model_id
                ? JSON.stringify([summary.active_provider.id, summary.active_model_id])
                : ""
            }
            disabled={settingsQuery.isPending || activate.isPending}
            onValueChange={(value) => {
              const [providerId, modelId] = JSON.parse(value) as [string, string];
              activate.mutate({ providerId, modelId });
            }}
          >
            {summary.providers.map((p) => (
              <SelectGroup key={p.id}>
                <SelectLabel>
                  {`${p.name}${p.connection_verified_at ? "" : ` · ${t("settings.unverified")}`}`}
                </SelectLabel>
                {p.models.map((m) => (
                  <SelectItem
                    key={m.model_id}
                    value={JSON.stringify([p.id, m.model_id])}
                    disabled={!p.connection_verified_at}
                  >
                    {p.name} / {m.model_id}
                    {m.supports_tools ? "" : ` · ${t("settings.chatOnly")}`}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </Select>
        </div>
        <p className="mt-2 text-caption text-hint">{t("settings.activeHelp")}</p>
        {activate.isError && (
          <p role="alert" className="mt-2 text-caption text-danger">
            {errorMessage(activate.error)}
          </p>
        )}
      </section>

      {/* Layer 1: Full-width collapsible Provider & Model cards */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-1.5">
            <h4 className="text-block-title font-semibold text-primary">{t("settings.manage")}</h4>
            <span className="text-caption tabular-nums text-hint">({summary.providers.length})</span>
          </div>
          <Button
            variant="secondary"
            size="compact"
            className="cursor-pointer duration-150"
            disabled={addingNew}
            onClick={() => {
              setAddingNew(true);
              setExpandedIds(new Set());
            }}
          >
            <svg
              viewBox="0 0 16 16"
              className="h-3.5 w-3.5 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M8 3.25v9.5M3.25 8h9.5" />
            </svg>
            {t("settings.addProvider")}
          </Button>
        </div>

        {settingsQuery.isPending ? (
          <div className="rounded-xl border border-light bg-content px-4 py-6">
            <p className="text-caption text-hint">{t("common.loading")}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {addingNew && (
              <ProviderForm
                key="new"
                provider={null}
                expanded={true}
                onToggleExpand={() => {}}
                onCancelNew={() => {
                  setAddingNew(false);
                  const preferred =
                    summary.providers.find((p) => p.is_active) ?? summary.providers[0];
                  if (preferred) setExpandedIds(new Set([preferred.id]));
                }}
                onSaved={handleSavedProvider}
                onChanged={invalidate}
              />
            )}

            {summary.providers.map((item) => (
              <ProviderForm
                key={item.id}
                provider={item}
                activeModelId={item.is_active ? summary.active_model_id : null}
                expanded={expandedIds.has(item.id)}
                onToggleExpand={() => toggleExpanded(item.id)}
                onSaved={handleSavedProvider}
                onChanged={invalidate}
              />
            ))}

            {summary.providers.length === 0 && !addingNew && (
              <div className="rounded-xl border border-light bg-content">
                <EmptyState
                  title={t("settings.noProviders")}
                  description={t("settings.emptyDescription")}
                  className="border-0! px-5! py-8!"
                />
              </div>
            )}
          </div>
        )}
      </section>

      {/* Layer 2: Compact Coach preferences */}
      <section className="flex flex-col gap-2.5 pt-1">
        <h4 className="text-block-title font-semibold text-primary">
          {t("settings.preferencesTitle")}
        </h4>
        <div className="divide-y divide-light rounded-xl border border-light bg-content">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="min-w-0">
              <h5 className="text-body font-medium text-primary">{t("settings.planEntryTitle")}</h5>
              <p className="mt-0.5 text-caption text-secondary">{t("settings.planEntryHelp")}</p>
              {planEntry.isError && (
                <p role="alert" className="mt-1 text-caption text-danger">
                  {errorMessage(planEntry.error)}
                </p>
              )}
            </div>
            <Checkbox
              aria-label={t("settings.planEntryAria")}
              checked={preference.data !== "false"}
              disabled={preference.isPending || preference.isError || planEntry.isPending}
              onChange={(enabled) => planEntry.mutate(enabled)}
            />
          </div>

          <div className="px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <label htmlFor="coach-context-timeout" className="text-body font-medium text-primary">
                  {t("settings.contextTitle")}
                </label>
                <p className="mt-0.5 text-caption text-secondary">{t("settings.contextHelp")}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Input
                  id="coach-context-timeout"
                  aria-label={t("settings.contextAria")}
                  className="w-20! text-right tabular-nums"
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  value={contextMinutes}
                  disabled={
                    contextSetting.isPending || contextSetting.isError || saveTimeout.isPending
                  }
                  onChange={(e) => setContextMinutes(e.target.value)}
                />
                <span className="text-caption text-secondary">{t("settings.minutes")}</span>
                <Button
                  variant="secondary"
                  size="compact"
                  loading={saveTimeout.isPending}
                  disabled={!validTimeout || contextMinutes === (contextSetting.data ?? "15")}
                  onClick={() => saveTimeout.mutate()}
                >
                  {t("settings.saveDuration")}
                </Button>
              </div>
            </div>
            {!validTimeout && (
              <p role="alert" className="mt-2 text-caption text-danger">
                {t("settings.invalidMinutes")}
              </p>
            )}
            {saveTimeout.isError && (
              <p role="alert" className="mt-2 text-caption text-danger">
                {errorMessage(saveTimeout.error)}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
