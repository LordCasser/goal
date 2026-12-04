/**
 * Inline layered model editor embedded directly inside a Provider card.
 *
 * Replaces the nested modal dialog (`AddModelDialog`):
 * - Single-model providers render core model fields directly inline (Model ID,
 *   Context window, Max output with `tok` suffix, Tool calling).
 * - Multi-model providers render compact collapsible rows so each model stays
 *   scannable and expandable in place.
 * - Per-model protocol & base URL overrides live in a collapsed sub-layer that
 *   displays the actual inherited provider values and auto-expands whenever an
 *   override is configured.
 */
import { useId, useState, type JSX } from "react";

import { Button, Checkbox, Input, Select, SelectItem, cn } from "../../ui";
import { formatNumber, useTranslation } from "../../lib/i18n";
import type { ApiFormat } from "../../lib/ipc";
import {
  API_FORMATS,
  formatCompactTokens,
  getApiFormatMeta,
  resolveEndpointUrl,
  type ModelDraft,
  type ModelDraftValidation,
} from "./providerHelpers";

export type ModelEditorListProps = {
  drafts: ModelDraft[];
  validations: Map<string, ModelDraftValidation>;
  providerApiFormat: ApiFormat;
  providerBaseUrl: string;
  activeModelId: string | null;
  hasAuth: boolean;
  onAddModel: () => string;
  onUpdateModel: (key: string, patch: Partial<ModelDraft>) => void;
  onRemoveModel: (key: string) => void;
};

export function ModelEditorList({
  drafts,
  validations,
  providerApiFormat,
  providerBaseUrl,
  activeModelId,
  hasAuth,
  onAddModel,
  onUpdateModel,
  onRemoveModel,
}: ModelEditorListProps): JSX.Element {
  const { t } = useTranslation("ai");
  const baseId = useId();
  const [expandedModels, setExpandedModels] = useState<Set<string>>(() => new Set());
  const [expandedOverrides, setExpandedOverrides] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    for (const draft of drafts) {
      if (draft.apiFormatOverride !== "" || draft.baseUrlOverride.trim() !== "") {
        initial.add(draft.key);
      }
    }
    return initial;
  });
  const [touchedModels, setTouchedModels] = useState<Set<string>>(() => new Set());
  const [autoFocusKey, setAutoFocusKey] = useState<string | null>(null);

  const providerFormatMeta = getApiFormatMeta(providerApiFormat);
  const singleModel = drafts.length === 1;

  const touchModel = (key: string) => {
    setTouchedModels((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const toggleModelExpanded = (key: string) => {
    setExpandedModels((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleOverrides = (key: string) => {
    setExpandedOverrides((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleAdd = () => {
    const newKey = onAddModel();
    setExpandedModels((prev) => {
      const next = new Set(prev);
      next.add(newKey);
      return next;
    });
    setAutoFocusKey(newKey);
  };

  return (
    <section className="flex min-w-0 flex-col gap-3 border-t border-light pt-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-1.5">
          <h5 className="text-block-title font-semibold text-primary">
            {t("settings.models")}
          </h5>
          <span className="text-caption tabular-nums text-hint">({drafts.length})</span>
        </div>
        <Button variant="secondary" size="compact" onClick={handleAdd}>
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
          {t("settings.addModel")}
        </Button>
      </div>

      {drafts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-light px-3.5 py-3 text-caption text-hint">
          {t("settings.noModels")}
        </p>
      ) : (
        <div className="flex min-w-0 flex-col divide-y divide-light">
          {drafts.map((draft, index) => {
            const validation = validations.get(draft.key);
            const isTouched = touchedModels.has(draft.key);
            const hasFormatOverride = draft.apiFormatOverride !== "" && draft.apiFormatOverride !== providerApiFormat;
            const hasUrlOverride = draft.baseUrlOverride.trim() !== "";
            const hasAnyOverride = hasFormatOverride || hasUrlOverride;
            const isExpanded = singleModel || expandedModels.has(draft.key) || (isTouched && Boolean(validation?.hasIssue));
            const overridesOpen = expandedOverrides.has(draft.key) || (isTouched && Boolean(validation?.baseUrlInvalid));
            const isActiveModel = activeModelId !== null && draft.modelId.trim() === activeModelId;

            const modelIdInputId = `${baseId}-${draft.key}-id`;
            const contextInputId = `${baseId}-${draft.key}-ctx`;
            const outputInputId = `${baseId}-${draft.key}-out`;
            const formatInputId = `${baseId}-${draft.key}-fmt`;
            const baseUrlInputId = `${baseId}-${draft.key}-url`;
            const overridePanelId = `${baseId}-${draft.key}-overrides`;

            const displayName = draft.modelId.trim() || t("settings.unnamedModel");
            const contextNum = Number(draft.contextWindow);
            const outputNum = Number(draft.maxOutput);
            const effectiveFormat: ApiFormat =
              draft.apiFormatOverride !== "" ? draft.apiFormatOverride : providerApiFormat;
            const effectiveFormatMeta = getApiFormatMeta(effectiveFormat);
            const effectiveBaseUrl = hasUrlOverride ? draft.baseUrlOverride.trim() : providerBaseUrl;
            const modelEndpointPreview = resolveEndpointUrl(
              effectiveBaseUrl,
              effectiveFormat,
              t("settings.previewBaseUrlPlaceholder"),
            );

            return (
              <div
                key={draft.key}
                className={cn("flex min-w-0 flex-col gap-3", index > 0 && "pt-3", index < drafts.length - 1 && "pb-3")}
              >
                {/* Compact summary bar shown when managing multiple models */}
                {!singleModel && (
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleModelExpanded(draft.key)}
                      aria-expanded={isExpanded}
                      aria-label={t(isExpanded ? "settings.collapseModel" : "settings.expandModel", { model: displayName })}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left transition-colors duration-100 hover:text-primary"
                    >
                      <svg
                        viewBox="0 0 16 16"
                        className={cn(
                          "h-3.5 w-3.5 shrink-0 text-secondary transition-transform duration-150",
                          isExpanded && "rotate-90",
                        )}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="m6 4 4 4-4 4" />
                      </svg>
                      <span className="truncate font-mono text-[13px] font-medium text-primary">
                        {displayName}
                      </span>
                      {isActiveModel && (
                        <span className="shrink-0 rounded bg-focus-surface px-1.5 py-0.5 text-caption font-medium text-focus">
                          {t("settings.activeModelBadge")}
                        </span>
                      )}
                      {hasFormatOverride && (
                        <span className="shrink-0 rounded border border-light bg-subtle px-1.5 py-0.5 text-caption text-secondary">
                          {effectiveFormatMeta.label}
                        </span>
                      )}
                      {hasUrlOverride && (
                        <span className="shrink-0 rounded border border-light bg-subtle px-1.5 py-0.5 text-caption text-secondary">
                          {t("settings.modelOverrideUrlTag")}
                        </span>
                      )}
                      {!isExpanded && (
                        <span className="hidden truncate text-caption tabular-nums text-hint sm:inline">
                          {t("settings.modelSummaryShort", {
                            context: formatCompactTokens(contextNum, formatNumber),
                            output: formatCompactTokens(outputNum, formatNumber),
                          })}
                          {draft.supportsTools ? "" : ` · ${t("settings.chatOnly")}`}
                        </span>
                      )}
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => toggleModelExpanded(draft.key)}
                        className="rounded-md px-2 py-1 text-caption text-secondary transition-colors duration-100 hover:bg-hover hover:text-primary"
                      >
                        {t(isExpanded ? "settings.collapse" : "settings.expand")}
                      </button>
                      <button
                        type="button"
                        aria-label={t("settings.removeModel", { model: displayName })}
                        title={t("settings.removeModel", { model: displayName })}
                        onClick={() => onRemoveModel(draft.key)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-secondary transition-colors duration-100 hover:bg-hover hover:text-danger"
                      >
                        <svg
                          viewBox="0 0 16 16"
                          className="h-3.5 w-3.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <path d="M4 4l8 8M12 4l-8 8" />
                        </svg>
                      </button>
                    </div>
                  </div>
                )}

                {isExpanded && (
                  <div className={cn("flex min-w-0 flex-col gap-3", !singleModel && "pl-5")}>
                    {/* Layer 2A: Core model fields on one balanced horizontal row */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                      <div className="flex min-w-0 flex-col gap-1 sm:col-span-6">
                        <div className="flex min-h-5 items-center justify-between gap-2">
                          <label htmlFor={modelIdInputId} className="text-caption text-secondary">
                            {t("settings.modelId")}
                          </label>
                          {singleModel && isActiveModel && (
                            <span className="rounded bg-focus-surface px-1.5 py-0.5 text-caption leading-none font-medium text-focus">
                              {t("settings.activeModelBadge")}
                            </span>
                          )}
                        </div>
                        <Input
                          id={modelIdInputId}
                          autoFocus={autoFocusKey === draft.key}
                          value={draft.modelId}
                          onChange={(e) => {
                            touchModel(draft.key);
                            onUpdateModel(draft.key, { modelId: e.currentTarget.value });
                          }}
                          onBlur={() => touchModel(draft.key)}
                          placeholder={t("settings.modelIdPlaceholder")}
                          aria-invalid={
                            (validation?.duplicateModelId || (isTouched && validation?.emptyModelId)) || undefined
                          }
                          className="font-mono text-[13px]!"
                        />
                        {validation?.duplicateModelId && (
                          <p role="alert" className="text-caption text-danger">
                            {t("settings.duplicateModelId")}
                          </p>
                        )}
                        {isTouched && validation?.emptyModelId && (
                          <p role="alert" className="text-caption text-danger">
                            {t("settings.modelIdRequired")}
                          </p>
                        )}
                      </div>

                      <div className="flex min-w-0 flex-col gap-1 sm:col-span-3">
                        <div className="flex min-h-5 items-center">
                          <label htmlFor={contextInputId} className="text-caption text-secondary">
                            {t("settings.contextWindow")}
                          </label>
                        </div>
                        <div className="relative flex items-center">
                          <Input
                            id={contextInputId}
                            type="number"
                            min={1}
                            step={1}
                            value={draft.contextWindow}
                            onChange={(e) => {
                              touchModel(draft.key);
                              onUpdateModel(draft.key, { contextWindow: e.currentTarget.value });
                            }}
                            onBlur={() => touchModel(draft.key)}
                            aria-invalid={(isTouched && validation?.contextInvalid) || undefined}
                            className="pr-10! text-right font-mono text-[13px]! tabular-nums"
                          />
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute right-2.5 text-caption text-hint"
                          >
                            {t("settings.tokenUnit")}
                          </span>
                        </div>
                        {isTouched && validation?.contextInvalid && (
                          <p role="alert" className="text-caption text-danger">
                            {t("settings.invalidPositiveInteger")}
                          </p>
                        )}
                      </div>

                      <div className="flex min-w-0 flex-col gap-1 sm:col-span-3">
                        <div className="flex min-h-5 items-center">
                          <label htmlFor={outputInputId} className="text-caption text-secondary">
                            {t("settings.maxOutput")}
                          </label>
                        </div>
                        <div className="relative flex items-center">
                          <Input
                            id={outputInputId}
                            type="number"
                            min={1}
                            step={1}
                            value={draft.maxOutput}
                            onChange={(e) => {
                              touchModel(draft.key);
                              onUpdateModel(draft.key, { maxOutput: e.currentTarget.value });
                            }}
                            onBlur={() => touchModel(draft.key)}
                            aria-invalid={(isTouched && validation?.outputInvalid) || undefined}
                            className="pr-10! text-right font-mono text-[13px]! tabular-nums"
                          />
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute right-2.5 text-caption text-hint"
                          >
                            {t("settings.tokenUnit")}
                          </span>
                        </div>
                        {isTouched && validation?.outputInvalid && (
                          <p role="alert" className="text-caption text-danger">
                            {t("settings.invalidPositiveInteger")}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Layer 2B: Capabilities & Per-model override toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Checkbox
                        checked={draft.supportsTools}
                        onChange={(checked) => onUpdateModel(draft.key, { supportsTools: checked })}
                      >
                        <span className="text-menu text-primary">{t("settings.completeModel")}</span>
                      </Checkbox>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-expanded={overridesOpen}
                          aria-controls={overridePanelId}
                          onClick={() => toggleOverrides(draft.key)}
                          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-caption text-secondary transition-colors duration-100 hover:bg-hover hover:text-primary"
                        >
                          <span>{t("settings.modelOverridesTitle")}</span>
                          {hasAnyOverride && (
                            <span className="rounded bg-focus-surface px-1.5 py-0.5 font-medium text-focus">
                              {[
                                hasFormatOverride ? t("settings.modelOverrideFormatTag") : null,
                                hasUrlOverride ? t("settings.modelOverrideUrlTag") : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          )}
                          <svg
                            viewBox="0 0 16 16"
                            className={cn(
                              "h-3.5 w-3.5 transition-transform duration-150",
                              overridesOpen && "rotate-180",
                            )}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="m4 6 4 4 4-4" />
                          </svg>
                        </button>

                        {singleModel && (
                          <button
                            type="button"
                            aria-label={t("settings.removeModel", { model: displayName })}
                            title={t("settings.removeModel", { model: displayName })}
                            onClick={() => onRemoveModel(draft.key)}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-hint transition-colors duration-100 hover:bg-hover hover:text-danger"
                          >
                            <svg
                              viewBox="0 0 16 16"
                              className="h-3.5 w-3.5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                              aria-hidden="true"
                            >
                              <path d="M4 4l8 8M12 4l-8 8" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Layer 2C: Per-model inheritance & override sub-layer */}
                    {overridesOpen && (
                      <div
                        id={overridePanelId}
                        className="flex min-w-0 flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3"
                      >
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="flex min-w-0 flex-col gap-1">
                            <label htmlFor={formatInputId} className="text-caption text-secondary">
                              {t("settings.modelApiFormat")}
                            </label>
                            <Select
                              id={formatInputId}
                              aria-label={t("settings.modelApiFormat")}
                              value={draft.apiFormatOverride === "" ? "__inherit__" : draft.apiFormatOverride}
                              onValueChange={(value) =>
                                onUpdateModel(draft.key, {
                                  apiFormatOverride: value === "__inherit__" ? "" : (value as ApiFormat),
                                })
                              }
                              triggerClassName="w-full"
                            >
                              <SelectItem value="__inherit__">
                                {t("settings.inheritProviderWithValue", { value: providerFormatMeta.label })}
                              </SelectItem>
                              {API_FORMATS.map((format) => (
                                <SelectItem key={format.value} value={format.value}>
                                  {format.label}
                                </SelectItem>
                              ))}
                            </Select>
                          </div>

                          <div className="flex min-w-0 flex-col gap-1">
                            <label htmlFor={baseUrlInputId} className="text-caption text-secondary">
                              {t("settings.modelBaseUrl")}
                            </label>
                            <Input
                              id={baseUrlInputId}
                              value={draft.baseUrlOverride}
                              onChange={(e) => {
                                touchModel(draft.key);
                                onUpdateModel(draft.key, { baseUrlOverride: e.currentTarget.value });
                              }}
                              onBlur={() => touchModel(draft.key)}
                              placeholder={
                                providerBaseUrl.trim()
                                  ? t("settings.modelBaseUrlInheritPlaceholder", { url: providerBaseUrl.trim() })
                                  : t("settings.modelBaseUrlPlaceholder")
                              }
                              aria-invalid={validation?.baseUrlInvalid || undefined}
                              className="font-mono text-[13px]!"
                            />
                            {validation?.baseUrlInvalid && (
                              <p role="alert" className="text-caption text-danger">
                                {t("settings.invalidModelBaseUrl")}
                              </p>
                            )}
                          </div>
                        </div>

                        {hasAnyOverride && (
                          <div className="flex items-center justify-between gap-3 pt-0.5">
                            <p
                              title={`POST ${modelEndpointPreview} · ${hasAuth ? effectiveFormatMeta.authHeader : t("settings.previewNoKey")}${effectiveFormatMeta.protocolNote ? ` · ${effectiveFormatMeta.protocolNote}` : ""}`}
                              className="min-w-0 flex-1 truncate font-mono text-caption text-hint"
                            >
                              {`POST ${modelEndpointPreview} · ${hasAuth ? effectiveFormatMeta.authHeader : t("settings.previewNoKey")}${effectiveFormatMeta.protocolNote ? ` · ${effectiveFormatMeta.protocolNote}` : ""}`}
                            </p>
                            <Button
                              variant="ghost"
                              size="compact"
                              className="shrink-0 px-2!"
                              onClick={() =>
                                onUpdateModel(draft.key, {
                                  apiFormatOverride: "",
                                  baseUrlOverride: "",
                                })
                              }
                            >
                              {t("settings.resetModelOverrides")}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
