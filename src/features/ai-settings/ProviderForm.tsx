/**
 * Full-width collapsible, layered Provider & Model configuration card.
 *
 * Layering inside each card (separated by 1px horizontal dividers, no nested
 * cards or nested model modals):
 * - Header: provider name, protocol pill, key/verification status, direct
 *   "Test connection" & "Expand/Collapse" actions, plus a concise summary row.
 * - Layer 1 (Provider defaults): 2-column grid for Name, API Format, Base URL,
 *   and write-only API Key (never echoed; existing key shown as a status badge
 *   with inline remove).
 * - Layer 2 (Models — inline): embedded `ModelEditorList` with inline core
 *   metrics (`tok` suffix) and collapsible per-model inheritance overrides.
 * - Layer 3 (Advanced): unified collapsible section for connection/proxy mode
 *   and custom request headers (auto-expanded when custom settings exist).
 * - Layer 4 (Preview & actions): live resolved `POST <endpoint> · <auth>`
 *   preview (no secrets) + validation hint, Delete/Cancel, and Test & Save.
 */
import { useId, useRef, useState, type JSX } from "react";
import { useMutation } from "@tanstack/react-query";

import { Button, Dialog, Input, ProgressDot, Select, SelectItem, cn } from "../../ui";
import { errorMessage, formatNumber, t, useTranslation } from "../../lib/i18n";
import {
  deleteProvider,
  removeProviderApiKey,
  saveProvider,
  testProviderConnection,
} from "../../lib/ipc";
import type {
  ApiFormat,
  ConnectionTestResult,
  ProviderConfig,
  ProviderConnection,
  ProviderSummary,
} from "../../lib/ipc";
import { ModelEditorList } from "./ModelEditorList";
import {
  API_FORMATS,
  createDefaultModelDraft,
  draftToModelConfig,
  formatCompactTokens,
  getApiFormatMeta,
  isHttpBaseUrl,
  isProxyUrl,
  modelConfigToDraft,
  normalizeConnection,
  resolveEndpointUrl,
  validateModelDrafts,
  type ModelDraft,
} from "./providerHelpers";

export type ProviderFormProps = {
  /** null = adding a new unsaved provider; otherwise editing an existing one. */
  provider: ProviderSummary | null;
  /** Currently active model ID when this provider is the active provider. */
  activeModelId?: string | null;
  /** Whether the card body is expanded. */
  expanded: boolean;
  /** Toggle card collapse/expand. */
  onToggleExpand: () => void;
  /** Called when cancelling a brand-new unsaved provider card. */
  onCancelNew?: () => void;
  /** Called after saving succeeds (for new providers, expands the created card). */
  onSaved: (providerId: string) => void;
  /** Invalidate AI settings queries after any backend mutation succeeds. */
  onChanged: () => Promise<void> | void;
};

type HeaderDraft = {
  id: string;
  name: string;
  value: string;
  /** Name returned by the backend when this row was loaded. */
  savedName: string | null;
};

type HeaderIssue =
  | "invalid_header_name"
  | "duplicate_header_name"
  | "reserved_header_name"
  | "invalid_header_value"
  | "missing_header_value"
  | "unknown_header_value";

const RESERVED_HEADER_NAMES = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "upgrade",
  "proxy-authorization",
  "proxy-authenticate",
  "content-type",
  "accept",
]);

// RFC 9110 §5.6.2 token. Header values may contain horizontal tabs and
// printable ASCII only; this also rejects newlines before they reach IPC.
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HEADER_VALUE_RE = /^[\x09\x20-\x7e]*$/;

function headerName(name: string): string {
  return name.trim().toLowerCase();
}

function initialHeaders(provider: ProviderSummary | null): HeaderDraft[] {
  return (provider?.extra_headers ?? []).map((name, index) => ({
    id: `saved-header-${index}`,
    name,
    value: "",
    savedName: headerName(name),
  }));
}

function initialModelDrafts(provider: ProviderSummary | null): ModelDraft[] {
  if (!provider) {
    return [createDefaultModelDraft("new-model-0")];
  }
  return provider.models.map((model, index) => modelConfigToDraft(model, `saved-model-${index}`));
}

function areModelsDirty(drafts: ModelDraft[], provider: ProviderSummary | null): boolean {
  const saved = provider?.models ?? [];
  if (drafts.length !== saved.length) return true;
  return drafts.some((draft, index) => {
    const orig = saved[index]!;
    return (
      draft.modelId.trim() !== orig.model_id ||
      draft.contextWindow.trim() !== String(orig.context_window) ||
      draft.maxOutput.trim() !== String(orig.max_output_tokens) ||
      draft.supportsTools !== orig.supports_tools ||
      (draft.apiFormatOverride || null) !== (orig.api_format ?? null) ||
      (draft.baseUrlOverride.trim() || null) !== (orig.base_url ?? null)
    );
  });
}

/** 连接测试失败文案：按 design D3 的 error_code 映射（task 5.4）。 */
function connectionFailureText(result: ConnectionTestResult): string {
  switch (result.error_code) {
    case "auth_failed":
      return t("ai:settings.authFailed");
    case "provider_unreachable":
    case "timeout":
      return t("ai:settings.unreachable");
    case "invalid_request":
      return t("ai:settings.invalidRequest", { message: result.error_message ?? "" });
    case "rate_limited":
      return t("ai:settings.rateLimited");
    default:
      return result.error_message ?? result.error_code ?? t("ai:settings.connectionFailed");
  }
}

function errorText(error: unknown): string {
  return errorMessage(error);
}

export function ProviderForm({
  provider,
  activeModelId = null,
  expanded,
  onToggleExpand,
  onCancelNew,
  onSaved,
  onChanged,
}: ProviderFormProps): JSX.Element {
  const { t: translate } = useTranslation("ai");
  const nameInputId = useId();
  const urlInputId = useId();
  const keyInputId = useId();
  const formatInputId = useId();
  const advancedSectionId = useId();
  const connectionInputId = useId();
  const proxyUrlInputId = useId();
  const headerSectionId = useId();
  const headerIdRef = useRef(0);
  const modelIdRef = useRef(1);

  const providerId = provider?.id ?? null;
  const initialConnection = normalizeConnection(provider?.connection);
  const hasSavedCustomAdvanced =
    provider !== null && (initialConnection.mode !== "auto" || provider.extra_headers.length > 0);

  const [name, setName] = useState(provider?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(provider?.base_url ?? "");
  const [apiFormat, setApiFormat] = useState<ApiFormat>(
    provider?.api_format ?? "openai_chat_completions",
  );
  const [apiKey, setApiKey] = useState("");
  const [apiKeyVisible, setApiKeyVisible] = useState(false);
  const [modelDrafts, setModelDrafts] = useState<ModelDraft[]>(() => initialModelDrafts(provider));
  const [connectionMode, setConnectionMode] = useState<ProviderConnection["mode"]>(initialConnection.mode);
  const [proxyUrl, setProxyUrl] = useState(initialConnection.mode === "proxy" ? initialConnection.url : "");
  const [proxyTouched, setProxyTouched] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(hasSavedCustomAdvanced);
  const [headers, setHeaders] = useState<HeaderDraft[]>(() => initialHeaders(provider));
  const [visibleHeaders, setVisibleHeaders] = useState<Set<string>>(() => new Set());
  const [touchedHeaders, setTouchedHeaders] = useState<Set<string>>(() => new Set());
  const [headerSubmitError, setHeaderSubmitError] = useState<HeaderIssue | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const proxyUrlValid = connectionMode !== "proxy" || isProxyUrl(proxyUrl);
  const modelValidations = validateModelDrafts(modelDrafts);
  const hasModelIssues = Array.from(modelValidations.values()).some((entry) => entry.hasIssue);

  const missing: string[] = [];
  if (name.trim() === "") missing.push(translate("settings.name"));
  if (!isHttpBaseUrl(baseUrl.trim())) missing.push(translate("settings.baseUrl"));
  if (!proxyUrlValid) missing.push(translate("settings.proxyUrl"));
  if (modelDrafts.length === 0 || hasModelIssues) missing.push(translate("settings.models"));
  const canSave = missing.length === 0;

  const connection: ProviderConnection =
    connectionMode === "proxy" ? { mode: "proxy", url: proxyUrl } : { mode: connectionMode };

  const requireProviderId = (): string => {
    if (!providerId) throw new Error("provider is not saved yet");
    return providerId;
  };

  const headerIssues = new Map<string, HeaderIssue>();
  const normalizedHeaderNames = headers.map((header) => headerName(header.name));
  normalizedHeaderNames.forEach((hName, index) => {
    const header = headers[index]!;
    if (!hName || !HEADER_NAME_RE.test(hName)) {
      headerIssues.set(header.id, "invalid_header_name");
      return;
    }
    if (RESERVED_HEADER_NAMES.has(hName)) {
      headerIssues.set(header.id, "reserved_header_name");
      return;
    }
    if (normalizedHeaderNames.indexOf(hName) !== index) {
      headerIssues.set(header.id, "duplicate_header_name");
      return;
    }
    const savedName = header.savedName;
    const needsValue = savedName === null || savedName !== hName;
    if (!header.value && needsValue) {
      headerIssues.set(header.id, "missing_header_value");
      return;
    }
    if (header.value && !HEADER_VALUE_RE.test(header.value)) {
      headerIssues.set(header.id, "invalid_header_value");
    }
  });

  const headerValues = Object.fromEntries(
    headers.flatMap((header) => {
      const hName = headerName(header.name);
      return !headerIssues.has(header.id) && hName && header.value
        ? [[hName, header.value] as const]
        : [];
    }),
  );

  const headerErrorText = (issue: HeaderIssue): string => translate(`settings.${issue}`);

  const addHeader = () => {
    headerIdRef.current += 1;
    const id = `new-header-${headerIdRef.current}`;
    setHeaders((previous) => [...previous, { id, name: "", value: "", savedName: null }]);
  };

  const touchHeader = (id: string) => {
    setTouchedHeaders((previous) => {
      if (previous.has(id)) return previous;
      const next = new Set(previous);
      next.add(id);
      return next;
    });
  };

  const addModel = (): string => {
    modelIdRef.current += 1;
    const key = `new-model-${modelIdRef.current}`;
    setModelDrafts((previous) => [...previous, createDefaultModelDraft(key)]);
    return key;
  };

  const updateModel = (key: string, patch: Partial<ModelDraft>) => {
    setModelDrafts((previous) =>
      previous.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  };

  const removeModel = (key: string) => {
    setModelDrafts((previous) => previous.filter((item) => item.key !== key));
  };

  const saveMutation = useMutation({
    mutationFn: async (): Promise<ProviderConfig> => {
      const config: ProviderConfig = {
        id: provider?.id ?? "",
        name: name.trim(),
        base_url: baseUrl.trim(),
        api_format: apiFormat,
        connection,
        extra_headers: normalizedHeaderNames,
        models: modelDrafts.map(draftToModelConfig),
        created_at: provider?.created_at ?? 0,
        archived: provider?.archived ?? false,
        connection_verified_at: null,
      };
      return saveProvider(config, apiKey.trim() || null, headerValues);
    },
    onSuccess: async (saved) => {
      setName(saved.name);
      setBaseUrl(saved.base_url);
      setApiFormat(saved.api_format);
      setApiKey(""); // 保存成功即清空 Key 草稿：不回显（design §9.3）
      setApiKeyVisible(false);
      setModelDrafts(
        saved.models.map((model, index) => modelConfigToDraft(model, `saved-model-${index}`)),
      );
      setHeaders(
        initialHeaders({
          ...saved,
          has_api_key: provider?.has_api_key ?? false,
          is_active: provider?.is_active ?? false,
        }),
      );
      setVisibleHeaders(new Set());
      setTouchedHeaders(new Set());
      setHeaderSubmitError(null);
      setTestResult(null);
      await onChanged();
      onSaved(saved.id);
    },
    onError: (error) => {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? (error as { code?: unknown }).code
          : null;
      setHeaderSubmitError(
        typeof code === "string" &&
          [
            "invalid_header_name",
            "duplicate_header_name",
            "reserved_header_name",
            "invalid_header_value",
            "missing_header_value",
            "unknown_header_value",
          ].includes(code)
          ? (code as HeaderIssue)
          : null,
      );
    },
  });

  const removeKeyMutation = useMutation({
    mutationFn: () => removeProviderApiKey(requireProviderId()),
    onSuccess: () => void onChanged(),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteProvider(requireProviderId()),
    onSuccess: async () => {
      setDeleteOpen(false);
      await onChanged();
    },
  });

  const testMutation = useMutation({
    mutationFn: () => testProviderConnection(requireProviderId()),
    onMutate: () => setTestResult(null),
    onSuccess: async (result) => {
      setTestResult(result);
      await onChanged();
    },
    onError: () => void onChanged(),
  });

  const busy = saveMutation.isPending || testMutation.isPending || removeKeyMutation.isPending;
  const dirty =
    provider === null ||
    name !== provider.name ||
    baseUrl !== provider.base_url ||
    apiFormat !== provider.api_format ||
    apiKey !== "" ||
    areModelsDirty(modelDrafts, provider) ||
    JSON.stringify(normalizedHeaderNames) !==
      JSON.stringify(provider.extra_headers.map(headerName)) ||
    headers.some((header) => header.value !== "") ||
    connectionMode !== initialConnection.mode ||
    (connectionMode === "proxy" &&
      proxyUrl !== (initialConnection.mode === "proxy" ? initialConnection.url : ""));

  const hasHeaderIssues = headerIssues.size > 0;
  const canSaveWithHeaders = canSave && !hasHeaderIssues;

  const formatMeta = getApiFormatMeta(apiFormat);
  const hasAnyAuthKey = Boolean(provider?.has_api_key) || apiKey.trim() !== "";
  const resolvedEndpoint = resolveEndpointUrl(
    baseUrl,
    apiFormat,
    translate("settings.previewBaseUrlPlaceholder"),
  );
  const validHeaderCount = normalizedHeaderNames.filter((h) => h !== "").length;

  const advancedSummaryParts: string[] = [translate(`settings.connectionMode.${connectionMode}`)];
  if (headers.length > 0) {
    advancedSummaryParts.push(
      translate("settings.advancedHeadersCount", { count: headers.length }),
    );
  }

  const singleSavedModel = provider && provider.models.length === 1 ? provider.models[0]! : null;

  return (
    <article className="overflow-hidden rounded-xl border border-light bg-content">
      {/* Card Header: scannable status + direct test & collapse/expand controls */}
      <div className="px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {provider && (
              <ProgressDot tone={provider.is_active ? "active" : "idle"} className="shrink-0" />
            )}
            <h4 className="truncate text-[15px] font-semibold text-primary">
              {provider ? provider.name : name.trim() || translate("settings.addProviderTitle")}
            </h4>
            <span className="shrink-0 rounded-md border border-light bg-subtle px-2 py-0.5 font-mono text-caption text-secondary">
              {formatMeta.wireTag}
            </span>
            {provider?.has_api_key && (
              <span className="shrink-0 text-caption font-medium text-success">
                {translate("settings.keyConfigured")}
              </span>
            )}
            {provider && (
              <span className="shrink-0 text-caption text-hint">
                {provider.connection_verified_at
                  ? translate("settings.verified")
                  : translate("settings.unverified")}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {provider ? (
              <>
                <Button
                  variant="secondary"
                  size="compact"
                  onClick={() => testMutation.mutate()}
                  loading={testMutation.isPending}
                  disabled={busy || dirty}
                  title={
                    dirty
                      ? translate("settings.unsavedTitle")
                      : translate("settings.testSavedTitle")
                  }
                >
                  {!testMutation.isPending && (
                    <svg
                      viewBox="0 0 16 16"
                      className="h-3.5 w-3.5 shrink-0 text-secondary"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M2.5 6.5a8 8 0 0 1 11 0" />
                      <path d="M5 9a4.5 4.5 0 0 1 6 0" />
                      <circle cx="8" cy="11.75" r="0.85" fill="currentColor" stroke="none" />
                    </svg>
                  )}
                  {translate("settings.testConnection")}
                </Button>
                <Button
                  variant="secondary"
                  size="compact"
                  aria-expanded={expanded}
                  aria-label={translate(
                    expanded ? "settings.collapseProvider" : "settings.expandProvider",
                    { provider: provider.name },
                  )}
                  onClick={onToggleExpand}
                >
                  <span>{translate(expanded ? "settings.collapse" : "settings.expand")}</span>
                  <svg
                    viewBox="0 0 16 16"
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 text-secondary transition-transform duration-150",
                      expanded && "rotate-180",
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
                </Button>
              </>
            ) : (
              onCancelNew && (
                <Button variant="ghost" size="compact" onClick={onCancelNew} disabled={busy}>
                  {translate("settings.cancel")}
                </Button>
              )
            )}
          </div>
        </div>

        {/* Summary metadata strip for saved providers */}
        {provider && (
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-secondary">
            {provider.is_active && (
              <span className="rounded bg-focus-surface px-1.5 py-0.5 font-medium text-focus">
                {translate("settings.active")}
              </span>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              {provider.models.map((item) => {
                const isCurrent = provider.is_active && activeModelId === item.model_id;
                return (
                  <span
                    key={item.model_id}
                    className={cn(
                      "inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-caption",
                      isCurrent
                        ? "border-focus/30 bg-focus-surface text-focus"
                        : "border-light bg-subtle text-primary",
                    )}
                  >
                    {item.model_id}
                  </span>
                );
              })}
            </div>
            {singleSavedModel && (
              <span className="tabular-nums text-hint">
                ·{" "}
                {translate("settings.modelSummaryShort", {
                  context: formatCompactTokens(singleSavedModel.context_window, formatNumber),
                  output: formatCompactTokens(singleSavedModel.max_output_tokens, formatNumber),
                })}
                {singleSavedModel.supports_tools ? "" : ` · ${translate("settings.chatOnly")}`}
              </span>
            )}
            {!singleSavedModel && provider.models.length > 1 && (
              <span className="text-hint">
                · {translate("settings.providerModels", { count: provider.models.length })}
              </span>
            )}
            {provider.connection.mode !== "auto" && (
              <span className="text-hint">
                · {translate(`settings.connectionMode.${provider.connection.mode}`)}
              </span>
            )}
          </div>
        )}

        {/* Connection test outcome stays visible whether expanded or collapsed */}
        {testResult && (
          <p
            className={cn(
              "mt-2.5 flex items-center gap-1.5 text-caption tabular-nums",
              testResult.ok ? "text-success" : "text-danger",
            )}
          >
            <ProgressDot
              tone={testResult.ok ? "done" : "alert"}
              className={testResult.ok ? "bg-success!" : undefined}
            />
            {testResult.ok
              ? translate("settings.connectionSuccess", {
                  latency: formatNumber(testResult.latency_ms ?? 0),
                })
              : connectionFailureText(testResult)}
          </p>
        )}
        {testMutation.isError && (
          <p role="alert" className="mt-2.5 text-caption text-danger">
            {errorText(testMutation.error)}
          </p>
        )}
      </div>

      {expanded && (
        <>
          <fieldset
            disabled={busy}
            className="flex min-w-0 flex-col gap-4 border-t border-light px-4 py-4"
          >
            {/* Layer 1: Provider defaults — balanced 2-column grid */}
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex min-h-5 items-center">
                  <label htmlFor={nameInputId} className="text-caption text-secondary">
                    {translate("settings.name")}
                  </label>
                </div>
                <Input
                  id={nameInputId}
                  value={name}
                  onChange={(e) => setName(e.currentTarget.value)}
                  placeholder={translate("settings.namePlaceholder")}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex min-h-5 items-center">
                  <label htmlFor={formatInputId} className="text-caption text-secondary">
                    {translate("settings.apiFormat")}
                  </label>
                </div>
                <Select
                  id={formatInputId}
                  value={apiFormat}
                  onValueChange={(value) => setApiFormat(value as ApiFormat)}
                  triggerClassName="w-full"
                >
                  {API_FORMATS.map((format) => (
                    <SelectItem key={format.value} value={format.value}>
                      {format.label}
                    </SelectItem>
                  ))}
                </Select>
              </div>

              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex min-h-5 items-center">
                  <label htmlFor={urlInputId} className="text-caption text-secondary">
                    {translate("settings.baseUrl")}
                  </label>
                </div>
                <Input
                  id={urlInputId}
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.currentTarget.value)}
                  placeholder={translate("settings.baseUrlPlaceholder")}
                  className="font-mono text-[13px]!"
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex min-h-5 items-center justify-between gap-2">
                  <label htmlFor={keyInputId} className="text-caption text-secondary">
                    {translate("settings.apiKey")}
                  </label>
                  {provider?.has_api_key && (
                    <span className="flex items-center gap-1.5">
                      <span className="rounded bg-success-surface px-1.5 py-0.5 text-caption leading-none font-medium text-success">
                        {translate("settings.configured")}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeKeyMutation.mutate()}
                        disabled={busy}
                        className="cursor-pointer rounded px-1 py-0.5 text-caption leading-none text-danger transition-colors duration-100 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {translate("settings.remove")}
                      </button>
                    </span>
                  )}
                </div>
                <div className="relative flex min-w-0 items-center">
                  <Input
                    id={keyInputId}
                    type={apiKeyVisible ? "text" : "password"}
                    autoComplete="new-password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.currentTarget.value)}
                    placeholder={
                      provider?.has_api_key
                        ? translate("settings.replaceKeyPlaceholder")
                        : translate("settings.localKeyPlaceholder")
                    }
                    className="pr-9!"
                  />
                  <button
                    type="button"
                    disabled={apiKey.length === 0}
                    aria-label={translate(
                      apiKeyVisible ? "settings.hideApiKeyDraft" : "settings.showApiKeyDraft",
                    )}
                    title={translate(
                      apiKeyVisible ? "settings.hideApiKeyDraft" : "settings.showApiKeyDraft",
                    )}
                    aria-pressed={apiKeyVisible}
                    onClick={() => setApiKeyVisible((prev) => !prev)}
                    className="absolute right-1 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-secondary transition-colors duration-100 hover:bg-hover hover:text-primary disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent"
                  >
                    <svg
                      viewBox="0 0 16 16"
                      className="h-3.5 w-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M2.25 8s2.05-3.25 5.75-3.25S13.75 8 13.75 8 11.7 11.25 8 11.25 2.25 8 2.25 8Z" />
                      <circle cx="8" cy="8" r="1.5" />
                      {apiKeyVisible && <path d="m2.5 2.5 11 11" />}
                    </svg>
                  </button>
                </div>
                <p className="text-caption text-hint">{translate("settings.keychainHelp")}</p>
                {removeKeyMutation.isError && (
                  <p role="alert" className="text-caption text-danger">
                    {errorText(removeKeyMutation.error)}
                  </p>
                )}
              </div>
            </div>

            {/* Layer 2: Inline models & per-model override layer */}
            <ModelEditorList
              drafts={modelDrafts}
              validations={modelValidations}
              providerApiFormat={apiFormat}
              providerBaseUrl={baseUrl}
              activeModelId={provider?.is_active ? activeModelId : null}
              hasAuth={hasAnyAuthKey}
              onAddModel={addModel}
              onUpdateModel={updateModel}
              onRemoveModel={removeModel}
            />

            {/* Layer 3: Unified collapsible Advanced Connection & Request Headers */}
            <section className="flex min-w-0 flex-col gap-3 border-t border-light pt-3.5">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-menu font-medium text-secondary transition-colors duration-150 hover:text-primary"
                  aria-expanded={advancedOpen}
                  aria-controls={advancedSectionId}
                  onClick={() => setAdvancedOpen((open) => !open)}
                >
                  <span>{translate("settings.advancedTitle")}</span>
                  <svg
                    viewBox="0 0 16 16"
                    className={cn(
                      "h-3.5 w-3.5 transition-transform duration-150",
                      advancedOpen && "rotate-180",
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
                <span className="shrink-0 text-caption text-hint">
                  {advancedSummaryParts.join(" · ")}
                </span>
              </div>

              {advancedOpen && (
                <div id={advancedSectionId} className="flex min-w-0 flex-col gap-4">
                  {/* Connection mode & optional proxy URL */}
                  <div
                    className={cn(
                      "grid grid-cols-1 gap-x-4 gap-y-3",
                      connectionMode === "proxy" && "sm:grid-cols-2",
                    )}
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <label htmlFor={connectionInputId} className="text-caption text-secondary">
                        {translate("settings.connectionMode")}
                      </label>
                      <Select
                        id={connectionInputId}
                        aria-label={translate("settings.connectionMode")}
                        value={connectionMode}
                        onValueChange={(value) =>
                          setConnectionMode(value as ProviderConnection["mode"])
                        }
                        triggerClassName="w-full"
                      >
                        <SelectItem value="auto">
                          {translate("settings.connectionMode.auto")}
                        </SelectItem>
                        <SelectItem value="direct">
                          {translate("settings.connectionMode.direct")}
                        </SelectItem>
                        <SelectItem value="proxy">
                          {translate("settings.connectionMode.proxy")}
                        </SelectItem>
                      </Select>
                      <p className="text-caption text-hint">
                        {translate(`settings.connectionModeHelp.${connectionMode}`)}
                      </p>
                    </div>

                    {connectionMode === "proxy" && (
                      <div className="flex min-w-0 flex-col gap-1">
                        <label htmlFor={proxyUrlInputId} className="text-caption text-secondary">
                          {translate("settings.proxyUrl")}
                        </label>
                        <Input
                          id={proxyUrlInputId}
                          value={proxyUrl}
                          onChange={(event) => {
                            setProxyTouched(true);
                            setProxyUrl(event.currentTarget.value);
                          }}
                          onBlur={() => setProxyTouched(true)}
                          placeholder={translate("settings.proxyUrlPlaceholder")}
                          aria-invalid={proxyTouched && !proxyUrlValid}
                          aria-describedby={`${proxyUrlInputId}-help${proxyTouched && !proxyUrlValid ? ` ${proxyUrlInputId}-error` : ""}`}
                          className="font-mono text-[13px]!"
                        />
                        <p id={`${proxyUrlInputId}-help`} className="text-caption text-hint">
                          {translate("settings.proxyUrlHelp")}
                        </p>
                        {proxyTouched && !proxyUrlValid && (
                          <p
                            id={`${proxyUrlInputId}-error`}
                            role="alert"
                            className="text-caption text-danger"
                          >
                            {translate("settings.invalidProxyUrl")}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Request headers sub-block */}
                  <div
                    id={headerSectionId}
                    className="flex min-w-0 flex-col gap-2 border-t border-light pt-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h5 className="text-menu font-medium text-primary">
                          {translate("settings.requestHeaders")}
                        </h5>
                        <p className="text-caption text-hint">
                          {translate("settings.requestHeadersHelp")}
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        size="compact"
                        className="cursor-pointer duration-150"
                        onClick={addHeader}
                      >
                        {translate("settings.addHeader")}
                      </Button>
                    </div>

                    {headers.length > 0 && (
                      <ul
                        className="flex min-w-0 flex-col gap-2"
                        aria-label={translate("settings.requestHeaders")}
                      >
                        {headers.map((header, index) => {
                          const issue = headerIssues.get(header.id);
                          const displayedIssue = touchedHeaders.has(header.id) ? issue : undefined;
                          const nameInputIdForRow = `${header.id}-name`;
                          const valueInputIdForRow = `${header.id}-value`;
                          const errorIdForRow = `${header.id}-error`;
                          const labelSuffix = `${index + 1}`;
                          const valueVisible = visibleHeaders.has(header.id);
                          const savedNameUnchanged =
                            header.savedName !== null &&
                            header.savedName === headerName(header.name);
                          return (
                            <li
                              key={header.id}
                              className="flex min-w-0 flex-wrap items-end gap-2 rounded-lg bg-subtle p-2.5"
                            >
                              <div className="min-w-[9rem] flex-1">
                                <label
                                  htmlFor={nameInputIdForRow}
                                  className="mb-1 block text-caption text-secondary"
                                >
                                  {translate("settings.headerName")}
                                </label>
                                <Input
                                  id={nameInputIdForRow}
                                  aria-label={`${translate("settings.headerName")} ${labelSuffix}`}
                                  aria-invalid={
                                    displayedIssue === "invalid_header_name" ||
                                    displayedIssue === "duplicate_header_name" ||
                                    displayedIssue === "reserved_header_name" ||
                                    undefined
                                  }
                                  aria-describedby={
                                    displayedIssue === "invalid_header_name" ||
                                    displayedIssue === "duplicate_header_name" ||
                                    displayedIssue === "reserved_header_name"
                                      ? errorIdForRow
                                      : undefined
                                  }
                                  autoFocus={
                                    header.savedName === null && index === headers.length - 1
                                  }
                                  value={header.name}
                                  onChange={(event) => {
                                    const value = event.currentTarget.value;
                                    touchHeader(header.id);
                                    setHeaderSubmitError(null);
                                    setHeaders((previous) =>
                                      previous.map((item) =>
                                        item.id === header.id ? { ...item, name: value } : item,
                                      ),
                                    );
                                  }}
                                  onBlur={() => touchHeader(header.id)}
                                  placeholder={translate("settings.headerNamePlaceholder")}
                                  className="font-mono text-[13px]!"
                                />
                              </div>
                              <div className="min-w-[11rem] flex-[1.4]">
                                <label
                                  htmlFor={valueInputIdForRow}
                                  className="mb-1 block text-caption text-secondary"
                                >
                                  {translate("settings.headerValue")}
                                </label>
                                <div className="flex min-w-0 gap-1">
                                  <Input
                                    id={valueInputIdForRow}
                                    aria-label={`${translate("settings.headerValue")} ${labelSuffix}`}
                                    aria-invalid={
                                      displayedIssue === "invalid_header_value" ||
                                      displayedIssue === "missing_header_value" ||
                                      undefined
                                    }
                                    aria-describedby={
                                      displayedIssue === "invalid_header_value" ||
                                      displayedIssue === "missing_header_value"
                                        ? errorIdForRow
                                        : undefined
                                    }
                                    type={valueVisible ? "text" : "password"}
                                    autoComplete="off"
                                    value={header.value}
                                    onChange={(event) => {
                                      const value = event.currentTarget.value;
                                      touchHeader(header.id);
                                      setHeaderSubmitError(null);
                                      setHeaders((previous) =>
                                        previous.map((item) =>
                                          item.id === header.id ? { ...item, value } : item,
                                        ),
                                      );
                                    }}
                                    onBlur={() => touchHeader(header.id)}
                                    placeholder={translate(
                                      savedNameUnchanged
                                        ? "settings.savedHeaderValuePlaceholder"
                                        : "settings.headerValuePlaceholder",
                                    )}
                                  />
                                  <button
                                    type="button"
                                    className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-secondary transition-colors duration-150 hover:bg-hover hover:text-primary disabled:cursor-default disabled:opacity-45 disabled:hover:bg-transparent"
                                    disabled={header.value.length === 0}
                                    aria-label={translate(
                                      valueVisible
                                        ? "settings.hideHeaderValue"
                                        : "settings.showHeaderValue",
                                      { name: header.name || labelSuffix },
                                    )}
                                    title={translate(
                                      valueVisible
                                        ? "settings.hideHeaderValue"
                                        : "settings.showHeaderValue",
                                      { name: header.name || labelSuffix },
                                    )}
                                    aria-pressed={valueVisible}
                                    onClick={() =>
                                      setVisibleHeaders((previous) => {
                                        const next = new Set(previous);
                                        if (next.has(header.id)) next.delete(header.id);
                                        else next.add(header.id);
                                        return next;
                                      })
                                    }
                                  >
                                    <svg
                                      viewBox="0 0 16 16"
                                      className="h-4 w-4"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="1.35"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      aria-hidden="true"
                                    >
                                      <path d="M2.25 8s2.05-3.25 5.75-3.25S13.75 8 13.75 8 11.7 11.25 8 11.25 2.25 8 2.25 8Z" />
                                      <circle cx="8" cy="8" r="1.5" />
                                      {valueVisible && <path d="m2.5 2.5 11 11" />}
                                    </svg>
                                  </button>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-md px-2 text-caption text-danger transition-colors duration-150 hover:bg-hover"
                                aria-label={translate("settings.removeHeader", {
                                  name: header.name || labelSuffix,
                                })}
                                onClick={(event) => {
                                  const row = event.currentTarget.closest("li");
                                  const nextInput =
                                    row?.nextElementSibling?.querySelector("input") ??
                                    row?.previousElementSibling?.querySelector("input");
                                  const focusTarget =
                                    nextInput ??
                                    document.getElementById(headerSectionId)?.querySelector("button");
                                  focusTarget?.focus({ preventScroll: true });
                                  setHeaders((previous) =>
                                    previous.filter((item) => item.id !== header.id),
                                  );
                                  setTouchedHeaders((previous) => {
                                    const next = new Set(previous);
                                    next.delete(header.id);
                                    return next;
                                  });
                                  setVisibleHeaders((previous) => {
                                    const next = new Set(previous);
                                    next.delete(header.id);
                                    return next;
                                  });
                                  setHeaderSubmitError(null);
                                }}
                              >
                                {translate("settings.remove")}
                              </button>
                              {displayedIssue && (
                                <p
                                  id={errorIdForRow}
                                  role="alert"
                                  className="basis-full text-caption text-danger"
                                >
                                  {headerErrorText(displayedIssue)}
                                </p>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {headerSubmitError && (
                      <p role="alert" className="text-caption text-danger">
                        {headerErrorText(headerSubmitError)}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Layer 4: Live resolved wire-request preview (no secrets) */}
            <div className="border-t border-light pt-3">
              <p
                aria-label={translate("settings.requestPreviewAria")}
                className="break-all font-mono text-caption leading-relaxed text-hint"
              >
                {[
                  `POST ${resolvedEndpoint}`,
                  hasAnyAuthKey ? formatMeta.authHeader : translate("settings.previewNoKey"),
                  formatMeta.protocolNote ?? null,
                  connectionMode === "direct" ? translate("settings.previewDirect") : null,
                  connectionMode === "proxy" && proxyUrl.trim()
                    ? translate("settings.previewProxy", { url: proxyUrl.trim() })
                    : null,
                  validHeaderCount > 0
                    ? translate("settings.previewCustomHeaders", { count: validHeaderCount })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          </fieldset>

          {/* Footer: validation/save guidance + destructive delete & primary save */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-light bg-subtle/50 px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              {provider && (
                <Button
                  variant="ghost"
                  size="compact"
                  className="px-2! text-danger"
                  onClick={() => setDeleteOpen(true)}
                  disabled={busy}
                >
                  {translate("settings.deleteProvider")}
                </Button>
              )}
              <div className="flex min-w-0 flex-col">
                {!canSaveWithHeaders && (
                  <p className="text-caption text-hint">
                    {translate("settings.needComplete", {
                      items: missing
                        .concat(hasHeaderIssues ? [translate("settings.requestHeaders")] : [])
                        .join(translate("common.listSeparator")),
                    })}
                  </p>
                )}
                {canSaveWithHeaders && (
                  <p className="text-caption text-hint">
                    {saveMutation.isPending
                      ? translate("settings.testingSave")
                      : translate("settings.saveHelp")}
                  </p>
                )}
                {saveMutation.isError && (
                  <p role="alert" className="text-caption text-danger">
                    {errorText(saveMutation.error)}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="primary"
                size="compact"
                disabled={!canSaveWithHeaders || busy}
                loading={saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                {translate("settings.testSave")}
              </Button>
            </div>
          </div>
        </>
      )}

      {provider && (
        <Dialog
          open={deleteOpen}
          onClose={() => setDeleteOpen(false)}
          title={translate("settings.deleteProvider")}
          footer={
            <>
              <Button variant="secondary" size="compact" onClick={() => setDeleteOpen(false)}>
                {translate("settings.cancel")}
              </Button>
              <Button
                variant="primary"
                size="compact"
                className="bg-danger!"
                loading={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate()}
              >
                {translate("settings.deleteProvider")}
              </Button>
            </>
          }
        >
          <p className="text-body text-primary">
            {translate("settings.deleteConfirm", { provider: provider.name })}
          </p>
          <p className="mt-1 text-caption text-secondary">{translate("settings.deleteHelp")}</p>
        </Dialog>
      )}
    </article>
  );
}
