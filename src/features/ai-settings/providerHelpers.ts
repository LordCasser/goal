/**
 * Shared validation, formatting, and wire-preview helpers for AI provider &
 * model configuration (mirrors `src-tauri/src/providers/config.rs` and
 * `src-tauri/src/sampling/*`).
 */
import type { ApiFormat, ModelConfig, ProviderConnection } from "../../lib/ipc";

export type ApiFormatMeta = {
  value: ApiFormat;
  label: string;
  wireTag: string;
  endpointPath: string;
  authHeader: string;
  protocolNote?: string;
};

export const API_FORMATS: ReadonlyArray<ApiFormatMeta> = [
  {
    value: "openai_chat_completions",
    label: "OpenAI Chat Completions",
    wireTag: "openai-chat-completions",
    endpointPath: "/chat/completions",
    authHeader: "Authorization: Bearer",
  },
  {
    value: "openai_responses",
    label: "OpenAI Responses",
    wireTag: "openai-responses",
    endpointPath: "/responses",
    authHeader: "Authorization: Bearer",
  },
  {
    value: "anthropic_messages",
    label: "Anthropic Messages",
    wireTag: "anthropic-messages",
    endpointPath: "/messages",
    authHeader: "x-api-key",
    protocolNote: "anthropic-version: 2023-06-01",
  },
];

export const DEFAULT_CONTEXT_WINDOW = 128000;
export const DEFAULT_MAX_OUTPUT_TOKENS = 8192;

export function getApiFormatMeta(format: ApiFormat): ApiFormatMeta {
  return API_FORMATS.find((item) => item.value === format) ?? API_FORMATS[0]!;
}

/** 镜像 providers::config::is_http_base_url：http(s) scheme + 非空主机，拒绝查询串/锚点/反斜杠/控制字符。 */
export function isHttpBaseUrl(url: string): boolean {
  if (/[\s?#\\\u0000-\u001f\u007f]/.test(url)) return false;
  const separator = url.indexOf("://");
  if (separator < 0) return false;
  const scheme = url.slice(0, separator).toLowerCase();
  const rest = url.slice(separator + 3);
  return (scheme === "http" || scheme === "https") && rest !== "";
}

const PROXY_SCHEMES = new Set(["http", "https", "socks5", "socks5h"]);
const PROXY_CONTROL_OR_SPACE_RE = /[\s\\\u0000-\u001f\u007f]/;

/**
 * Mirrors the backend proxy URL boundary. In particular, the authority is
 * inspected directly so URL.port does not hide an explicitly written 80/443.
 */
export function isProxyUrl(value: string): boolean {
  if (value === "" || PROXY_CONTROL_OR_SPACE_RE.test(value)) return false;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  const scheme = parsed.protocol.slice(0, -1).toLowerCase();
  if (!PROXY_SCHEMES.has(scheme) || !parsed.hostname) return false;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
  if (parsed.pathname !== "" && parsed.pathname !== "/") return false;

  const schemeSeparator = value.indexOf("://");
  if (schemeSeparator < 0) return false;
  const authorityAndPath = value.slice(schemeSeparator + 3);
  if (authorityAndPath.includes("?") || authorityAndPath.includes("#")) return false;
  const authority = authorityAndPath.split("/", 1)[0] ?? "";
  if (authority.includes("@")) return false;
  const explicitPort = authority.match(/^(?:\[[^\]]+\]|[^:]+):(\d+)$/)?.[1];
  if (!explicitPort) return false;
  const port = Number(explicitPort);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function normalizeConnection(connection: ProviderConnection | undefined): ProviderConnection {
  if (!connection || connection.mode === "auto") return { mode: "auto" };
  if (connection.mode === "direct") return { mode: "direct" };
  return connection;
}

/** Compact human token format for summaries (e.g. 1000000 → 1M, 128000 → 128K, 8192 → 8,192). */
export function formatCompactTokens(tokens: number, formatNumber: (n: number) => string): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000 && tokens % 100_000 === 0) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (tokens >= 10_000 && tokens % 1_000 === 0) {
    return `${tokens / 1_000}K`;
  }
  return formatNumber(tokens);
}

/** Joins base URL and endpoint path identically to `sampling::client::endpoint`. */
export function resolveEndpointUrl(baseUrl: string, apiFormat: ApiFormat, placeholder: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  const meta = getApiFormatMeta(apiFormat);
  const root = trimmed === "" ? placeholder : trimmed;
  return `${root}${meta.endpointPath}`;
}

/** Editable inline draft for a single model row; preserves raw numeric strings while typing. */
export type ModelDraft = {
  key: string;
  modelId: string;
  contextWindow: string;
  maxOutput: string;
  supportsTools: boolean;
  apiFormatOverride: "" | ApiFormat;
  baseUrlOverride: string;
  inputTypes: ModelConfig["input_types"];
  outputTypes: ModelConfig["output_types"];
};

export type ModelDraftValidation = {
  emptyModelId: boolean;
  duplicateModelId: boolean;
  contextInvalid: boolean;
  outputInvalid: boolean;
  baseUrlInvalid: boolean;
  hasIssue: boolean;
};

export function createDefaultModelDraft(key: string): ModelDraft {
  return {
    key,
    modelId: "",
    contextWindow: String(DEFAULT_CONTEXT_WINDOW),
    maxOutput: String(DEFAULT_MAX_OUTPUT_TOKENS),
    supportsTools: true,
    apiFormatOverride: "",
    baseUrlOverride: "",
    inputTypes: ["text"],
    outputTypes: ["text"],
  };
}

export function modelConfigToDraft(model: ModelConfig, key: string): ModelDraft {
  return {
    key,
    modelId: model.model_id,
    contextWindow: String(model.context_window),
    maxOutput: String(model.max_output_tokens),
    supportsTools: model.supports_tools,
    apiFormatOverride: model.api_format ?? "",
    baseUrlOverride: model.base_url ?? "",
    inputTypes: model.input_types.length ? model.input_types : ["text"],
    outputTypes: model.output_types.length ? model.output_types : ["text"],
  };
}

export function draftToModelConfig(draft: ModelDraft): ModelConfig {
  const next: ModelConfig = {
    model_id: draft.modelId.trim(),
    context_window: Number(draft.contextWindow),
    max_output_tokens: Number(draft.maxOutput),
    input_types: draft.inputTypes.length ? draft.inputTypes : ["text"],
    output_types: draft.outputTypes.length ? draft.outputTypes : ["text"],
    supports_tools: draft.supportsTools,
  };
  if (draft.apiFormatOverride !== "") {
    next.api_format = draft.apiFormatOverride;
  }
  const trimmedUrl = draft.baseUrlOverride.trim();
  if (trimmedUrl !== "") {
    next.base_url = trimmedUrl;
  }
  return next;
}

export function hasModelOverride(draft: ModelDraft, providerFormat: ApiFormat): boolean {
  const hasFormatOverride = draft.apiFormatOverride !== "" && draft.apiFormatOverride !== providerFormat;
  const hasUrlOverride = draft.baseUrlOverride.trim() !== "";
  return hasFormatOverride || hasUrlOverride;
}

export function validateModelDrafts(drafts: ModelDraft[]): Map<string, ModelDraftValidation> {
  const idCounts = new Map<string, number>();
  for (const draft of drafts) {
    const id = draft.modelId.trim();
    if (id !== "") {
      idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }
  }

  const results = new Map<string, ModelDraftValidation>();
  for (const draft of drafts) {
    const trimmedId = draft.modelId.trim();
    const emptyModelId = trimmedId === "";
    const duplicateModelId = !emptyModelId && (idCounts.get(trimmedId) ?? 0) > 1;
    const contextNum = Number(draft.contextWindow);
    const outputNum = Number(draft.maxOutput);
    const contextInvalid = draft.contextWindow.trim() === "" || !Number.isInteger(contextNum) || contextNum <= 0;
    const outputInvalid = draft.maxOutput.trim() === "" || !Number.isInteger(outputNum) || outputNum <= 0;
    const trimmedUrl = draft.baseUrlOverride.trim();
    const baseUrlInvalid = trimmedUrl !== "" && !isHttpBaseUrl(trimmedUrl);
    results.set(draft.key, {
      emptyModelId,
      duplicateModelId,
      contextInvalid,
      outputInvalid,
      baseUrlInvalid,
      hasIssue: emptyModelId || duplicateModelId || contextInvalid || outputInvalid || baseUrlInvalid,
    });
  }
  return results;
}
