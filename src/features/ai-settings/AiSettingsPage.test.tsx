/**
 * AiSettingsPage 行为契约（tasks §5.8）：
 * - 空态：不显示空侧栏，保留添加入口；
 * - 校验禁用：必填项缺失时「测试并保存」禁用并行列出缺什么；
 * - Key 不回显：编辑已配置 Key 的供应商时密码框为空、只显示「已配置」；
 * - 删除确认：文案包含供应商名与钥匙串一并清除的说明；
 * - 连接测试：成功显示延迟，失败按 error_code（design D3）映射文案；
 * - 保存链路：saveProvider 同时接收 API Key 与 Header 值草稿，之后清空敏感草稿。
 *
 * ../../lib/ipc 全部 mock（保留 isAppError 等纯函数）；react-query 用真实
 * 实现，走真实的失效重取路径。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { applyLocale } from "../../lib/i18n";

const mocks = vi.hoisted(() => ({
  getAiSettings: vi.fn(),
  getAppFlag: vi.fn(), setAppFlag: vi.fn(),
  saveProvider: vi.fn(),
  saveProviderApiKey: vi.fn(),
  removeProviderApiKey: vi.fn(),
  deleteProvider: vi.fn(),
  setActiveProvider: vi.fn(),
  testProviderConnection: vi.fn(),
}));

// 保留真实模块以复用类型与 isAppError；只替换会触达 Tauri 的命令。
vi.mock("../../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/ipc")>()),
  getAiSettings: mocks.getAiSettings,
  getAppFlag: mocks.getAppFlag, setAppFlag: mocks.setAppFlag,
  saveProvider: mocks.saveProvider,
  saveProviderApiKey: mocks.saveProviderApiKey,
  removeProviderApiKey: mocks.removeProviderApiKey,
  deleteProvider: mocks.deleteProvider,
  setActiveProvider: mocks.setActiveProvider,
  testProviderConnection: mocks.testProviderConnection,
}));

import { AiSettingsPage } from "./AiSettingsPage";
import type {
  AiSettingsSummary,
  ConnectionTestResult,
  ModelConfig,
  ProviderConfig,
  ProviderSummary,
} from "../../lib/ipc";

const model: ModelConfig = {
  model_id: "llama3",
  context_window: 8192,
  max_output_tokens: 2048,
  input_types: ["text"],
  output_types: ["text"],
  supports_tools: true,
};

const provider: ProviderSummary = {
  id: "p1",
  name: "Local runtime",
  base_url: "http://127.0.0.1:11434/v1",
  api_format: "openai_chat_completions",
  connection: { mode: "auto" },
  extra_headers: [],
  models: [model],
  created_at: 1,
  archived: false,
  connection_verified_at: 1,
  has_api_key: true,
  is_active: true,
};

const proxyProvider: ProviderSummary = {
  ...provider,
  connection: { mode: "proxy", url: "http://proxy.example.com:8080" },
};

const emptySummary: AiSettingsSummary = {
  active_provider: null,
  active_model_id: null,
  providers: [],
  ai_available: false,
};

const oneSummary: AiSettingsSummary = {
  active_provider: provider,
  active_model_id: "llama3",
  providers: [provider],
  ai_available: true,
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AiSettingsPage />
    </QueryClientProvider>,
  );
}

const asInput = (element: HTMLElement): HTMLInputElement =>
  element as HTMLInputElement;
const asButton = (element: HTMLElement): HTMLButtonElement =>
  element as HTMLButtonElement;

beforeEach(() => {
  applyLocale("zh-CN");
  vi.clearAllMocks();
  mocks.getAiSettings.mockResolvedValue(emptySummary);
  mocks.getAppFlag.mockResolvedValue(null); mocks.setAppFlag.mockResolvedValue(undefined);
  mocks.saveProvider.mockResolvedValue(undefined);
  mocks.saveProviderApiKey.mockResolvedValue(undefined);
  mocks.removeProviderApiKey.mockResolvedValue(undefined);
  mocks.deleteProvider.mockResolvedValue(undefined);
  mocks.setActiveProvider.mockResolvedValue(undefined);
  mocks.testProviderConnection.mockResolvedValue({
    ok: true,
    latency_ms: 1,
    error_code: null,
    error_message: null,
  } satisfies ConnectionTestResult);
});

describe("AiSettingsPage", () => {
  it("defaults the contextual planning entry on and saves the off preference", async () => {
    renderPage();
    const toggle = await screen.findByRole("checkbox", { name: "显示计划区 AI 规划入口" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.setAppFlag).toHaveBeenCalledWith("ui.plan-with-ai", "false"));
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  });

  it("keeps a failed connection draft in the form and does not clear its credential", async () => {
    mocks.getAiSettings.mockResolvedValue(oneSummary);
    mocks.saveProvider.mockRejectedValue({ code: "auth_failed", message: "Authentication failed; configuration was not saved." });
    renderPage();
    fireEvent.change(await screen.findByLabelText("API 密钥"), { target: { value: "unsaved-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
    expect(await screen.findByText(/认证失败/)).toBeTruthy();
    expect(asInput(screen.getByLabelText("API 密钥")).value).toBe("unsaved-secret");
    expect(mocks.saveProviderApiKey).not.toHaveBeenCalled();
  });
  it("empty state: omits the empty navigation and keeps the add entry", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByRole("button", { name: "添加供应商" }).hasAttribute("disabled")).toBe(false));
    expect(screen.queryByRole("navigation", { name: "供应商" })).toBeNull();
    expect(screen.getByRole("button", { name: "添加供应商" })).toBeTruthy();
    // ai_available=false：说明行引导先添加并激活供应商。
    expect(screen.getByText("请选择已测通的模型")).toBeTruthy();
  });

  it("keeps the save button disabled and lists what is missing", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "添加供应商" }));
    const save = await screen.findByRole("button", { name: "测试并保存" });
    expect(asButton(save).disabled).toBe(true);
    expect(screen.getByText(/还需完善：名称/)).toBeTruthy();
    expect(mocks.saveProvider).not.toHaveBeenCalled();
  });

  it("never echoes the stored key: password field starts empty with an 已配置 badge", async () => {
    mocks.getAiSettings.mockResolvedValue(oneSummary);
    renderPage();
    const input = await screen.findByLabelText("API 密钥");
    expect(asInput(input).value).toBe("");
    expect(screen.getByText("已配置")).toBeTruthy();
    // 列表与说明行同时给出激活状态。
    expect(screen.getByRole("combobox", { name: "当前使用的供应商和模型" }).textContent).toContain("Local runtime / llama3");
  });

  it("delete confirmation names the provider and the keychain cleanup", async () => {
    mocks.getAiSettings.mockResolvedValue(oneSummary);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "删除供应商" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Local runtime");
    expect(dialog.textContent).toContain("钥匙串中的 API Key 将一并清除");
  });

  it("reports connection success with the measured latency", async () => {
    mocks.getAiSettings.mockResolvedValue(oneSummary);
    mocks.testProviderConnection.mockResolvedValue({
      ok: true,
      latency_ms: 42,
      error_code: null,
      error_message: null,
    } satisfies ConnectionTestResult);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "测试连接" }));
    expect(await screen.findByText("连接成功 · 42 ms")).toBeTruthy();
    expect(mocks.testProviderConnection).toHaveBeenCalledWith("p1");
  });

  it("maps auth_failed to a check-your-key hint", async () => {
    mocks.getAiSettings.mockResolvedValue(oneSummary);
    mocks.testProviderConnection.mockResolvedValue({
      ok: false,
      latency_ms: null,
      error_code: "auth_failed",
      error_message: "authentication failed",
    } satisfies ConnectionTestResult);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "测试连接" }));
    expect(await screen.findByText(/检查 API Key/)).toBeTruthy();
  });

  it("tests and saves configuration plus credential in one command, then clears the key draft", async () => {
    const savedConfig: ProviderConfig = {
      id: "p2",
      name: "New provider",
      base_url: "https://api.example.com/v1",
      api_format: "openai_chat_completions",
      connection: { mode: "auto" },
      extra_headers: [],
      models: [model],
      created_at: 9,
      archived: false,
  connection_verified_at: 1,
    };
    const savedSummary: AiSettingsSummary = {
      active_provider: null,
  active_model_id: null,
      providers: [
        {
          ...savedConfig,
          has_api_key: true,
          is_active: false,
        },
      ],
      ai_available: false,
    };
    mocks.getAiSettings
      .mockResolvedValueOnce(emptySummary) // 初次加载：空
      .mockResolvedValueOnce(savedSummary); // 保存后的失效重取
    mocks.saveProvider.mockResolvedValue(savedConfig);

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "添加供应商" }));
    fireEvent.change(await screen.findByLabelText("名称"), {
      target: { value: "New provider" },
    });
    fireEvent.change(screen.getByLabelText("API 基础地址"), {
      target: { value: "https://api.example.com/v1" },
    });
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: "sk-secret" },
    });

    // 新增供应商已默认内联展开第一条模型行（预填常用默认上下文/最大输出），无需弹窗。
    fireEvent.change(screen.getByLabelText("模型 ID"), {
      target: { value: "llama3" },
    });
    fireEvent.change(screen.getByLabelText("上下文窗口"), {
      target: { value: "8192" },
    });
    fireEvent.change(screen.getByLabelText("最大输出 Token"), {
      target: { value: "2048" },
    });

    // 模型填写完整后主按钮解禁。
    const save = screen.getByRole("button", { name: "测试并保存" });
    await waitFor(() => expect(asButton(save).disabled).toBe(false));
    fireEvent.click(save);

    await waitFor(() => expect(mocks.saveProvider).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(mocks.saveProvider).toHaveBeenCalledWith(expect.objectContaining({ name: "New provider", connection_verified_at: null }), "sk-secret", {}),
    );
    // 保存成功后 Key 草稿清空、徽标随失效重取出现（不回显明文）。
    await waitFor(() =>
      expect(asInput(screen.getByLabelText("API 密钥")).value).toBe(""),
    );
    expect(await screen.findByText("已配置")).toBeTruthy();
  });
});

it("switches an exact saved provider/model pair independently of editing", async () => {
  const second = { ...provider, id: "p2", name: "Second", is_active: false, models: [{ ...model, model_id: "other" }] };
  mocks.getAiSettings.mockResolvedValue({ ...oneSummary, providers: [provider, second] });
  renderPage();
  await screen.findByLabelText("API 密钥");
  fireEvent.click(screen.getByRole("button", { name: "展开供应商 Second" }));
  expect(mocks.setActiveProvider).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("combobox", { name: "当前使用的供应商和模型" }));
  fireEvent.click(await screen.findByRole("option", { name: "Second / other" }));
  await waitFor(() => expect(mocks.setActiveProvider).toHaveBeenCalledWith("p2", "other"));
  expect(mocks.saveProvider).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "设为激活" })).toBeNull();
});

it("adds, replaces, retains, and deletes request headers without exposing saved values", async () => {
  const configured = { ...provider, extra_headers: ["x-existing", "x-retain"] };
  const summary = { ...oneSummary, active_provider: configured, providers: [configured] };
  const saved = { ...configured, extra_headers: ["x-existing", "x-retain", "x-new"] };
  mocks.getAiSettings.mockResolvedValue(summary);
  mocks.saveProvider.mockResolvedValue(saved);
  renderPage();

  const values = await screen.findAllByLabelText(/Header 值/);
  expect((values[0] as HTMLInputElement).value).toBe("");
  expect((values[0] as HTMLInputElement).type).toBe("password");
  fireEvent.change(values[0]!, { target: { value: "replacement" } });
  fireEvent.click(screen.getByRole("button", { name: "添加请求 Header" }));
  const names = screen.getAllByLabelText(/Header 名称/);
  fireEvent.change(names.at(-1)!, { target: { value: " X-New " } });
  const latestValue = screen.getByLabelText("Header 值 3");
  fireEvent.change(latestValue, { target: { value: " exact value " } });

  const save = screen.getByRole("button", { name: "测试并保存" }) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  await waitFor(() => expect(mocks.saveProvider).toHaveBeenCalledTimes(1));
  expect(mocks.saveProvider).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ extra_headers: ["x-existing", "x-retain", "x-new"] }),
    null,
    { "x-existing": "replacement", "x-new": " exact value " },
  );

  fireEvent.click(screen.getByRole("button", { name: "移除 Header x-new" }));
  fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
  await waitFor(() => expect(mocks.saveProvider).toHaveBeenCalledTimes(2));
  expect(mocks.saveProvider).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ extra_headers: ["x-existing", "x-retain"] }),
    null,
    {},
  );
});

it("keeps a header draft after a failed save and blocks testing dirty saved configuration", async () => {
  const configured = { ...provider, extra_headers: ["x-existing"] };
  mocks.getAiSettings.mockResolvedValue({ ...oneSummary, active_provider: configured, providers: [configured] });
  mocks.saveProvider.mockRejectedValue({ code: "auth_failed", message: "Authentication failed" });
  renderPage();
  const value = await screen.findByLabelText("Header 值 1");
  const test = screen.getByRole("button", { name: "测试连接" }) as HTMLButtonElement;
  expect(test.disabled).toBe(false);
  fireEvent.change(value, { target: { value: "draft-secret" } });
  expect(test.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
  expect(await screen.findByText(/认证失败/)).toBeTruthy();
  expect((screen.getByLabelText("Header 值 1") as HTMLInputElement).value).toBe("draft-secret");
});

it("keeps a new blank header quiet until it is edited or blurred", async () => {
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "添加供应商" }));
  fireEvent.click(screen.getByRole("button", { name: "高级连接与请求头" }));
  fireEvent.click(screen.getByRole("button", { name: "添加请求 Header" }));
  expect(screen.queryByText("Header 名称必须符合 HTTP token 规范。")).toBeNull();
  fireEvent.blur(screen.getByLabelText("Header 名称 1"));
  expect(screen.getByText("Header 名称必须符合 HTTP token 规范。")).toBeTruthy();
});

it("keeps keyboard focus in the header editor when deleting rows", async () => {
  const configured = { ...provider, extra_headers: ["x-first", "x-middle", "x-last"] };
  mocks.getAiSettings.mockResolvedValue({ ...oneSummary, active_provider: configured, providers: [configured] });
  renderPage();

  const removeMiddle = await screen.findByRole("button", { name: "移除 Header x-middle" });
  const lastName = screen.getByDisplayValue("x-last");
  const firstName = screen.getByDisplayValue("x-first");
  act(() => removeMiddle.focus());
  fireEvent.click(removeMiddle);
  expect(document.activeElement).toBe(lastName);

  const removeLast = screen.getByRole("button", { name: "移除 Header x-last" });
  act(() => removeLast.focus());
  fireEvent.click(removeLast);
  expect(document.activeElement).toBe(firstName);

  const removeFirst = screen.getByRole("button", { name: "移除 Header x-first" });
  act(() => removeFirst.focus());
  fireEvent.click(removeFirst);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "添加请求 Header" }));
  expect(mocks.saveProvider).not.toHaveBeenCalled();
});

it("exposes saved-value placeholder and visibility controls", async () => {
  const configured = { ...provider, extra_headers: ["x-existing"] };
  mocks.getAiSettings.mockResolvedValue({ ...oneSummary, active_provider: configured, providers: [configured] });
  renderPage();
  const value = await screen.findByLabelText("Header 值 1");
  expect(value.getAttribute("placeholder")).toBe("已保存，留空保留");
  const toggle = screen.getByRole("button", { name: "显示 Header x-existing 的当前值" });
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect((toggle as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(value, { target: { value: "new-draft-value" } });
  expect((toggle as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(toggle);
  expect((screen.getByLabelText("Header 值 1") as HTMLInputElement).type).toBe("text");
  expect(screen.getByRole("button", { name: "隐藏 Header x-existing 的当前值" }).getAttribute("aria-pressed")).toBe("true");
});

it("collapses automatic connection settings and expands saved custom settings", async () => {
  const firstView = renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "添加供应商" }));
  const advanced = screen.getByRole("button", { name: "高级连接与请求头" });
  expect(advanced.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByLabelText("连接方式")).toBeNull();
  firstView.unmount();

  mocks.getAiSettings.mockResolvedValue({ ...oneSummary, active_provider: proxyProvider, providers: [proxyProvider] });
  renderPage();
  const expanded = await screen.findByRole("button", { name: "高级连接与请求头" });
  expect(expanded.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByLabelText("连接方式")).toBeTruthy();
  expect((screen.getByLabelText("代理地址") as HTMLInputElement).value).toBe("http://proxy.example.com:8080");
});

it("shows proxy input only for proxy mode and validates explicit ports and credentials", async () => {
  mocks.getAiSettings.mockResolvedValue(oneSummary);
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "高级连接与请求头" }));
  const mode = screen.getByRole("combobox", { name: "连接方式" });
  fireEvent.click(mode);
  fireEvent.click(await screen.findByRole("option", { name: "指定代理" }));

  const proxy = screen.getByLabelText("代理地址") as HTMLInputElement;
  const save = screen.getByRole("button", { name: "测试并保存" }) as HTMLButtonElement;
  expect(proxy).toBeTruthy();
  expect(save.disabled).toBe(true);
  expect(screen.queryByText(/请输入有效代理地址/)).toBeNull();

  for (const value of [
    "http://proxy.example.com",
    "http://proxy.example.com:0",
    "http://proxy.example.com:65536",
    "http://user:pass@proxy.example.com:8080",
    "http://proxy.example.com:8080/path",
    "http://proxy.example.com:8080?x=1",
    "http://proxy.example.com\\\\:8080",
  ]) {
    fireEvent.change(proxy, { target: { value } });
    expect(save.disabled, value).toBe(true);
  }

  fireEvent.change(proxy, { target: { value: "http://proxy.example.com:80" } });
  expect(save.disabled).toBe(false);
  fireEvent.click(mode);
  fireEvent.click(await screen.findByRole("option", { name: "直接连接" }));
  expect(screen.queryByLabelText("代理地址")).toBeNull();
  expect(save.disabled).toBe(false);
  expect((screen.getByRole("button", { name: "测试连接" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(mode);
  fireEvent.click(await screen.findByRole("option", { name: "指定代理" }));
  expect((screen.getByLabelText("代理地址") as HTMLInputElement).value).toBe("http://proxy.example.com:80");
});

it("saves the selected connection mode and drops an old proxy URL for direct mode", async () => {
  mocks.getAiSettings.mockResolvedValue({ ...oneSummary, active_provider: provider, providers: [provider] });
  const firstSaved = { ...provider, connection: { mode: "proxy", url: "https://proxy.example.com:443" } };
  const secondSaved = { ...provider, connection: { mode: "direct" } };
  mocks.saveProvider.mockResolvedValueOnce(firstSaved).mockResolvedValueOnce(secondSaved);
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "高级连接与请求头" }));
  const mode = screen.getByRole("combobox", { name: "连接方式" });
  fireEvent.click(mode);
  fireEvent.click(await screen.findByRole("option", { name: "指定代理" }));
  fireEvent.change(screen.getByLabelText("代理地址"), { target: { value: "https://proxy.example.com:443" } });
  fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
  await waitFor(() => expect(mocks.saveProvider).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ connection: { mode: "proxy", url: "https://proxy.example.com:443" } }),
    null,
    {},
  ));

  fireEvent.click(mode);
  fireEvent.click(await screen.findByRole("option", { name: "直接连接" }));
  fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
  await waitFor(() => expect(mocks.saveProvider).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ connection: { mode: "direct" } }),
    null,
    {},
  ));
});

it("translates connection settings when the application language changes", async () => {
  await act(async () => {
    applyLocale("en");
    await Promise.resolve();
  });
  mocks.getAiSettings.mockResolvedValue({ ...oneSummary, active_provider: proxyProvider, providers: [proxyProvider] });
  renderPage();
  expect(await screen.findByRole("button", { name: "Advanced connection & headers" })).toBeTruthy();
  expect(screen.getByLabelText("Proxy URL")).toBeTruthy();

  await act(async () => {
    applyLocale("zh-CN");
    await Promise.resolve();
  });
  expect(await screen.findByRole("button", { name: "高级连接与请求头" })).toBeTruthy();
  expect(screen.getByLabelText("代理地址")).toBeTruthy();
});

it("saves a configurable Coach expiry and rejects invalid minutes", async () => {
  renderPage();
  const input = await screen.findByLabelText("上下文保留分钟数");
  await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
  expect((input as HTMLInputElement).value).toBe("15");
  fireEvent.change(input, { target: { value: "0" } });
  expect((screen.getByRole("button", { name: "保存时长" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input, { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "保存时长" }));
  await waitFor(() => expect(mocks.setAppFlag).toHaveBeenCalledWith("ai.context-idle-minutes", "30"));
});

it("adds a model inline with optional per-model API format and base URL overrides", async () => {
  mocks.getAiSettings.mockResolvedValue(oneSummary);
  mocks.saveProvider.mockImplementation(async (cfg) => cfg);
  renderPage();

  // Adding a second model collapses the first model row and opens the new model inline.
  fireEvent.click(await screen.findByRole("button", { name: "添加模型" }));
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "claude-sonnet-4" } });
  fireEvent.change(screen.getByLabelText("上下文窗口"), { target: { value: "200000" } });
  fireEvent.change(screen.getByLabelText("最大输出 Token"), { target: { value: "8192" } });
  fireEvent.click(screen.getByRole("button", { name: /单模型协议与地址覆写/ }));
  fireEvent.click(screen.getByLabelText("API 格式覆写（可选）"));
  fireEvent.click(await screen.findByRole("option", { name: "Anthropic Messages" }));
  fireEvent.change(screen.getByLabelText("API 地址覆写（可选）"), {
    target: { value: "https://router.example/anthropic" },
  });

  // Model-level effective endpoint preview reflects the override immediately.
  expect(screen.getByText(/POST https:\/\/router\.example\/anthropic\/messages/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
  await waitFor(() =>
    expect(mocks.saveProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        models: expect.arrayContaining([
          expect.objectContaining({
            model_id: "claude-sonnet-4",
            api_format: "anthropic_messages",
            base_url: "https://router.example/anthropic",
          }),
        ]),
      }),
      null,
      {},
    ),
  );
});

it("edits an existing model in place and prevents duplicate model IDs or query-string URLs", async () => {
  mocks.getAiSettings.mockResolvedValue(oneSummary);
  mocks.saveProvider.mockImplementation(async (cfg) => cfg);
  renderPage();

  // Adding a duplicate model ID is rejected inline and disables save.
  fireEvent.click(await screen.findByRole("button", { name: "添加模型" }));
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "llama3" } });
  expect(screen.getByText("该供应商中已存在相同模型 ID。")).toBeTruthy();
  expect(asButton(screen.getByRole("button", { name: "测试并保存" })).disabled).toBe(true);
  // Remove the duplicate row; remaining single model stays expanded inline.
  const removeButtons = screen.getAllByRole("button", { name: "移除模型 llama3" });
  fireEvent.click(removeButtons[1]!);

  expect(asInput(screen.getByLabelText("模型 ID")).value).toBe("llama3");
  expect(asInput(screen.getByLabelText("上下文窗口")).value).toBe("8192");

  // Expand per-model overrides: query-string base URL override is rejected before saving.
  fireEvent.click(screen.getByRole("button", { name: /单模型协议与地址覆写/ }));
  fireEvent.change(screen.getByLabelText("API 地址覆写（可选）"), {
    target: { value: "https://router.example/v1?api-version=2025" },
  });
  expect(screen.getByText(/请输入有效的 http\(s\) 地址/)).toBeTruthy();
  expect(asButton(screen.getByRole("button", { name: "测试并保存" })).disabled).toBe(true);

  fireEvent.change(screen.getByLabelText("API 地址覆写（可选）"), {
    target: { value: "https://router.example/v2" },
  });
  fireEvent.change(screen.getByLabelText("上下文窗口"), { target: { value: "32768" } });

  fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
  await waitFor(() =>
    expect(mocks.saveProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        models: [
          expect.objectContaining({
            model_id: "llama3",
            context_window: 32768,
            base_url: "https://router.example/v2",
          }),
        ],
      }),
      null,
      {},
    ),
  );
});

it("collapses and re-expands provider cards without discarding unsaved drafts and shows live wire preview", async () => {
  mocks.getAiSettings.mockResolvedValue(oneSummary);
  renderPage();

  // Live request preview reflects provider endpoint and auth scheme without exposing secrets.
  const preview = await screen.findByLabelText("实际请求预览");
  expect(preview.textContent).toContain("POST http://127.0.0.1:11434/v1/chat/completions");
  expect(preview.textContent).toContain("Authorization: Bearer");

  // Switching protocol updates the preview to Anthropic Messages format live.
  fireEvent.click(screen.getByLabelText("API 格式"));
  fireEvent.click(await screen.findByRole("option", { name: "Anthropic Messages" }));
  expect(screen.getByLabelText("实际请求预览").textContent).toContain("POST http://127.0.0.1:11434/v1/messages");
  expect(screen.getByLabelText("实际请求预览").textContent).toContain("anthropic-version: 2023-06-01");

  // Type a draft name, collapse the card, then re-expand — unsaved draft stays intact.
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "Edited draft" } });
  fireEvent.click(screen.getByRole("button", { name: "收起供应商 Local runtime" }));
  expect(screen.queryByLabelText("名称")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "展开供应商 Local runtime" }));
  expect(asInput(screen.getByLabelText("名称")).value).toBe("Edited draft");
});

it("displays inherited provider defaults inside per-model overrides and resets cleanly", async () => {
  mocks.getAiSettings.mockResolvedValue(oneSummary);
  renderPage();

  fireEvent.click(await screen.findByRole("button", { name: /单模型协议与地址覆写/ }));
  expect(screen.getByLabelText("API 格式覆写（可选）").textContent).toContain(
    "继承供应商（OpenAI Chat Completions）",
  );
  expect(
    screen.getByLabelText("API 地址覆写（可选）").getAttribute("placeholder"),
  ).toContain("http://127.0.0.1:11434/v1");

  fireEvent.change(screen.getByLabelText("API 地址覆写（可选）"), {
    target: { value: "https://custom.example/v1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "恢复继承" }));
  expect(asInput(screen.getByLabelText("API 地址覆写（可选）")).value).toBe("");
});
