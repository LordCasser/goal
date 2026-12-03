/**
 * 「添加模型」对话框（tasks §5.2、design D6，约 420px）。
 *
 * 输入/输出类型锁定为文本——ModelConfig 校验要求 input_types 必含 text、
 * output_types 只能为 ["text"]——因此展示为禁用勾选 + 锁定图标，不发可选
 * 交互；工具调用为唯一可改的能力开关，默认开启（design D1：用户声明而非
 * 运行时探测）。草稿在每次打开时重置，未保存的内容不残留。
 */
import { useEffect, useId, useState, type JSX } from "react";

import { Button, Checkbox, Dialog, Input, Select, SelectItem } from "../../ui";
import type { ApiFormat, ModelConfig } from "../../lib/ipc";
import { useTranslation } from "../../lib/i18n";

const MODEL_API_FORMATS: ReadonlyArray<{ value: ApiFormat; label: string }> = [
  { value: "anthropic_messages", label: "Anthropic Messages" },
  { value: "openai_chat_completions", label: "OpenAI Chat Completions" },
  { value: "openai_responses", label: "OpenAI Responses" },
];

const MODEL_BASE_URL_RE = /^https?:\/\/[^\s?#\\]+$/i;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export type AddModelDialogProps = {
  open: boolean;
  /** Non-null when editing an existing model in place. */
  initialModel?: ModelConfig | null;
  /** Other model IDs already saved on this provider (excluding the edited row). */
  existingModelIds?: string[];
  onClose: () => void;
  /** 传入已通过本对话框校验的完整 ModelConfig；关闭对话框由调用方负责。 */
  onSave: (model: ModelConfig) => void;
};

/** 12px 细线锁形图标：字段被锁定、不可修改的视觉线索（不只靠禁用态灰度）。 */
function LockIcon(): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-3 w-3 text-hint"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

export function AddModelDialog({
  open,
  initialModel = null,
  existingModelIds = [],
  onClose,
  onSave,
}: AddModelDialogProps): JSX.Element {
  const { t } = useTranslation("ai");
  const modelIdInputId = useId();
  const contextInputId = useId();
  const outputInputId = useId();
  const formatInputId = useId();
  const baseUrlInputId = useId();

  const [modelId, setModelId] = useState("");
  const [contextWindow, setContextWindow] = useState("");
  const [maxOutput, setMaxOutput] = useState("");
  const [supportsTools, setSupportsTools] = useState(true);
  const [apiFormatOverride, setApiFormatOverride] = useState<"" | ApiFormat>("");
  const [baseUrlOverride, setBaseUrlOverride] = useState("");

  // 打开即初始化：编辑态回填原模型配置，新增态重置为空。
  useEffect(() => {
    if (!open) return;
    if (initialModel) {
      setModelId(initialModel.model_id);
      setContextWindow(String(initialModel.context_window));
      setMaxOutput(String(initialModel.max_output_tokens));
      setSupportsTools(initialModel.supports_tools);
      setApiFormatOverride(initialModel.api_format ?? "");
      setBaseUrlOverride(initialModel.base_url ?? "");
    } else {
      setModelId("");
      setContextWindow("");
      setMaxOutput("");
      setSupportsTools(true);
      setApiFormatOverride("");
      setBaseUrlOverride("");
    }
  }, [open, initialModel]);

  // 镜像 config 层校验：model_id 非空且唯一、窗口/输出为正整数、可选 base_url 合法（task 1.3）。
  const trimmedModelId = modelId.trim();
  const duplicateModelId = trimmedModelId !== "" && existingModelIds.includes(trimmedModelId);
  const contextValue = Number(contextWindow);
  const outputValue = Number(maxOutput);
  const contextInvalid = !Number.isInteger(contextValue) || contextValue <= 0;
  const outputInvalid = !Number.isInteger(outputValue) || outputValue <= 0;
  const trimmedBaseUrl = baseUrlOverride.trim();
  const baseUrlInvalid =
    trimmedBaseUrl !== "" &&
    (!MODEL_BASE_URL_RE.test(trimmedBaseUrl) || CONTROL_CHAR_RE.test(trimmedBaseUrl));
  const missing: string[] = [];
  if (trimmedModelId === "") missing.push(t("settings.modelId"));
  if (contextInvalid) missing.push(t("settings.contextWindow"));
  if (outputInvalid) missing.push(t("settings.maxOutput"));
  if (baseUrlInvalid) missing.push(t("settings.modelBaseUrl"));
  const canSave = missing.length === 0 && !duplicateModelId;

  const save = () => {
    if (!canSave) return;
    const next: ModelConfig = {
      model_id: trimmedModelId,
      context_window: contextValue,
      max_output_tokens: outputValue,
      input_types: initialModel?.input_types?.length ? initialModel.input_types : ["text"],
      output_types: initialModel?.output_types?.length ? initialModel.output_types : ["text"],
      supports_tools: supportsTools,
    };
    if (apiFormatOverride !== "") {
      next.api_format = apiFormatOverride;
    }
    if (trimmedBaseUrl !== "") {
      next.base_url = trimmedBaseUrl;
    }
    onSave(next);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={initialModel ? t("settings.editModel") : t("settings.addModel")}
      footer={
        <>
          <Button variant="secondary" size="compact" onClick={onClose}>
            {t("settings.cancel")}
          </Button>
          <Button variant="primary" size="compact" disabled={!canSave} onClick={save}>
            {t("settings.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={modelIdInputId} className="text-caption text-secondary">
            {t("settings.modelId")}
          </label>
          <Input
            id={modelIdInputId}
            value={modelId}
            onChange={(e) => setModelId(e.currentTarget.value)}
            placeholder={t("settings.modelIdPlaceholder")}
            aria-invalid={duplicateModelId || undefined}
          />
          {duplicateModelId && (
            <p role="alert" className="text-caption text-danger">{t("settings.duplicateModelId")}</p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={contextInputId} className="text-caption text-secondary">
            {t("settings.contextWindow")}
          </label>
          <Input
            id={contextInputId}
            type="number"
            min={1}
            value={contextWindow}
            onChange={(e) => setContextWindow(e.currentTarget.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={outputInputId} className="text-caption text-secondary">
            {t("settings.maxOutput")}
          </label>
          <Input
            id={outputInputId}
            type="number"
            min={1}
            value={maxOutput}
            onChange={(e) => setMaxOutput(e.currentTarget.value)}
          />
        </div>
        {/* 文本为协议必需能力，锁定展示（禁用勾选 + 锁形图标）。 */}
        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-secondary">{t("settings.inputType")}</span>
          <span className="flex items-center gap-1">
            <Checkbox checked onChange={() => {}} disabled>
              <span className="text-body text-primary">{t("settings.text")}</span>
            </Checkbox>
            <LockIcon />
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-secondary">{t("settings.outputType")}</span>
          <span className="flex items-center gap-1">
            <Checkbox checked onChange={() => {}} disabled>
              <span className="text-body text-primary">{t("settings.text")}</span>
            </Checkbox>
            <LockIcon />
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-secondary">{t("settings.toolCalling")}</span>
          <Checkbox checked={supportsTools} onChange={setSupportsTools}>
            <span className="text-body text-primary">{t("settings.completeModel")}</span>
          </Checkbox>
        </div>
        <div className="flex flex-col gap-1 border-t border-light pt-3">
          <label htmlFor={formatInputId} className="text-caption text-secondary">
            {t("settings.modelApiFormat")}
          </label>
          <Select
            id={formatInputId}
            aria-label={t("settings.modelApiFormat")}
            value={apiFormatOverride === "" ? "__inherit__" : apiFormatOverride}
            onValueChange={(value) =>
              setApiFormatOverride(value === "__inherit__" ? "" : (value as ApiFormat))
            }
            triggerClassName="w-full"
          >
            <SelectItem value="__inherit__">{t("settings.inheritProvider")}</SelectItem>
            {MODEL_API_FORMATS.map((format) => (
              <SelectItem key={format.value} value={format.value}>
                {format.label}
              </SelectItem>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={baseUrlInputId} className="text-caption text-secondary">
            {t("settings.modelBaseUrl")}
          </label>
          <Input
            id={baseUrlInputId}
            value={baseUrlOverride}
            onChange={(e) => setBaseUrlOverride(e.currentTarget.value)}
            placeholder={t("settings.modelBaseUrlPlaceholder")}
            aria-invalid={baseUrlInvalid || undefined}
          />
        </div>
        {missing.length > 0 && (
          <p className="text-caption text-hint">{t("settings.modelIncomplete", { items: missing.join(t("common.listSeparator")) })}</p>
        )}
      </div>
    </Dialog>
  );
}
