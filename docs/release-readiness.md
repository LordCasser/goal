# v0.1.1 发布就绪说明

## v0.2.6 发布范围与已知验收缺口

v0.2.6 将 Coach 绑定的 Solaris Agent 运行时从 `v1.1.0` 升级至 crates.io 公开 Apache-2.0 正式版 **`v2.0.1`**（移除 release CI 中的私有 SDK 检出并同步刷新 `public/licenses/dependencies.txt` 第三方开源许可清单），同时取消单轮工具调用与步数硬性上限，并将内置隐藏运行时与规划参数统一暴露至 `~/.goal/config.json`（支持 JSON/JSONC 注释与尾逗号、范围校验与异常安全回退，大部分参数热生效）。Solaris `v2.0.1` 适配涵盖：Schema v8 下的旧版 v7 本地会话非破坏式平滑轮转、纯本地零模型三模式确定性 `recall_context` 与 `<unit_spine>` 压缩锚点索引（新增 `agent.context.recall.{max_page_bytes,spine_max_bytes}` 配置与防摘要复制提示词）、`v2.0.1` POSIX `VolumeLock` 显式解锁修复、`v1.5.0` 取消轮次受限草稿（`TurnPartialOutput`）回放与重新生成（隔离后续模型上下文）、`v1.4.0` `ModelErrorPolicy` 非标准网关超窗自动阻塞压缩恢复与脱敏 `request_id` 诊断及结构化工具错误解包、`v1.3.0` 延迟工具 `search_tools({ names })` 精确加载，以及 `v1.2.0` `WatchServerOptions` 因果合并与过滤订阅。发布流水线负责前端测试、版本合同校验、Rust `--locked` 测试、六目标构建和产物校验；自动化及集成覆盖不替代人工桌面验收。

本机已完成 `node scripts/release-artifacts.mjs verify-version --tag v0.2.6`、三平台桌面配置校验、`cargo clippy --locked --all-targets -- -D warnings`（0 警告）、全量 Rust `--locked` 单元与集成测试（649 项通过）以及前端构建与 70 个测试文件（620 项通过）；Windows 与 Linux 原生 GUI 及真实远端第三方网关人工回归仍受对应环境限制，不在发布说明中描述为已全部人工验收。macOS 包继续使用固定自签名身份且未公证，Windows 安装包未签名。

## v0.2.5 发布范围与已知验收缺口

v0.2.5 将 Coach 绑定的 Solaris Agent 运行时升级至 **`v1.1.0`**（`session-service@1.1.0`、`model-catalog@1.1.0`，沿用 Schema v7 与 `implementationHash` v7 零迁移），在前后端统一透传有界上游错误诊断（`upstream.code` 与截断至 320 字符的 `upstream.message`，兼容 FastAPI `detail` 与 HTML 错误页跳过），并在宿主侧引入内存级密钥与自定义请求头脱敏注册表（在 `attempt_retry` / `turn_failed` 推送前端与 `last_error` 投影前强制替换为 `[REDACTED]`）；同时承继 `v1.1.0` 的 `"invalid_request"` 上下文超窗识别齐平、64 KiB 非 2xx 错误体上限与截断 JSON 守卫、持久化工具 `replay` 属性及已确认 `ask_user` 崩溃恢复保留，并补齐 `storage_failed` 多语言错误映射。发布流水线负责前端测试、版本合同校验、Rust `--locked` 测试、六目标构建和产物校验；自动化及集成覆盖不替代人工桌面验收。

本机已完成 `node scripts/release-artifacts.mjs verify-version --tag v0.2.5`、三平台桌面配置校验、`cargo clippy --locked --all-targets -- -D warnings`（0 警告）、全量 Rust `--locked` 单元与集成测试（640 项通过）以及前端构建与 70 个测试文件（619 项通过）；Windows 与 Linux 原生 GUI 及真实远端第三方网关人工回归仍受对应环境限制，不在发布说明中描述为已全部人工验收。macOS 包继续使用固定自签名身份且未公证，Windows 安装包未签名。

## v0.2.4 发布范围与已知验收缺口

v0.2.4 将 Coach 绑定的 Solaris Agent 运行时依赖从 `v0.20.0` 正式晋升至稳定主版本 **Solaris Agent `v1.0.0` GA**（同步更新 `src-tauri/Cargo.lock` 与 CI 检出标签，零破坏性变更、零新增依赖，与 `v0.2.3` Schema v7 会话卷 100% 平滑兼容）。发布流水线负责前端测试、版本合同校验、Rust `--locked` 测试、六目标构建和产物校验；自动化及集成覆盖不替代人工桌面验收。

本机已完成 `node scripts/release-artifacts.mjs verify-version --tag v0.2.4`、三平台桌面配置校验、`cargo clippy --locked --all-targets -- -D warnings`（0 警告）、全量 Rust `--locked` 单元与集成测试（639 项通过）以及前端构建与 70 个测试文件（618 项通过）；Windows 与 Linux 原生 GUI 人工回归仍受对应环境限制，不在发布说明中描述为已全部人工验收。macOS 包继续使用固定自签名身份且未公证，Windows 安装包未签名。

## v0.2.3 发布范围与已知验收缺口

v0.2.3 将 Coach 运行时从 Solaris Agent `v0.16.0` 协同升级至 `v0.20.0`，落地 Pre-1.0 冻结 API（`PostToInboxOptions`/`post_to_inbox`、`ConversationHandle::cancel`）、Schema v7 原生 `role: "event"` 及旧版 v6 会话卷平滑轮转、`BindingFallbackPolicy::Fallback` 原位保留会话与 `conversations().configure()` 非中断热切、`server.model_defaults()` 与权威 `activeBinding` 单一真相源、`usage-statistics@0.4.0` 确认指标与 ContextWindow 提示词缓存命中率展示、1M 上下文自适应压缩与 `conversation_binding`/`compaction_settled` 实时刷新，以及新版运行时错误码中英文映射。发布流水线负责前端测试、版本合同校验、Rust `--locked` 测试、六目标构建和产物校验；自动化及集成覆盖不替代人工桌面验收。

本机已完成 `node scripts/release-artifacts.mjs verify-version --tag v0.2.3`、三平台桌面配置校验、`cargo clippy --locked --all-targets -- -D warnings`（0 警告）、全量 Rust `--locked` 单元与集成测试（639 项通过）以及前端构建与 70 个测试文件（618 项通过）；Windows 与 Linux 原生 GUI 及真实远端多供应商人工回归仍受对应环境限制，不在发布说明中描述为已全部人工验收。macOS 包继续使用固定自签名身份且未公证，Windows 安装包未签名。

## v0.2.2 发布范围与已知验收缺口

v0.2.2 优化了 AI 供应商与模型的分层配置 UX（全宽折叠卡片、内联模型编辑、按模型折叠覆写与一键恢复继承、统一高级连接与请求头折叠层、实时解析端点预览），为 Coach 自动注入当前日期/周边界与本周每日状态以支持回溯补录，将原有重载工具拆分为单一动作扁平参数工具（`create_long_term_plan` / `create_weekly_plan` / `create_daily_plan`、`create_long_term_goal` / `create_weekly_task` / `create_daily_task` / `create_later_task` 等），并新增基于 `chrono` 的确定性日历查询与日期计算工具（`get_month_calendar`、`get_week_calendar`、`calculate_date_offset`、`calculate_date_diff`）。发布流水线负责前端测试、版本合同校验、Rust `--locked` 测试、六目标构建和产物校验；自动化及集成覆盖不替代人工桌面验收。

本机已完成 `node scripts/release-artifacts.mjs verify-version --tag v0.2.2`、三平台桌面配置校验、`cargo clippy --locked --all-targets -- -D warnings`（0 警告）、全量 Rust `--locked` 单元与集成测试（637 项通过）以及前端构建与 70 个测试文件（617 项通过）；Windows 与 Linux 原生 GUI 及真实远端多供应商人工回归仍受对应环境限制，不在发布说明中描述为已全部人工验收。macOS 包继续使用固定自签名身份且未公证，Windows 安装包未签名。

## v0.2.1 发布范围与已知验收缺口

v0.2.1 将 Coach 运行时从 Solaris Agent v0.15.0 升级至 v0.16.0，修复第三方 OpenAI 兼容网关在流式对话时出现的 `invalid-stream` 问题（覆盖空/可空 `delta.tool_calls` 与 `function_call`、可空工具续传字段、缺失或 `null` 的 `choices` usage 帧、`finish_reason` 后置帧及省略 `[DONE]` 的正常 EOF），并修复前后端错误格式化在 `error.message == error.code` 时吞掉 `details`（如 `reason`、`code`、`HTTP status`、`transport.source`、`upstream.type`）的问题。发布流水线负责前端测试、版本合同校验、Rust `--locked` 测试、六目标构建和产物校验；自动化及集成覆盖不替代人工桌面验收。

本机已完成 `node scripts/release-artifacts.mjs verify-version --tag v0.2.1`、三平台桌面配置校验、`cargo clippy --locked --all-targets -- -D warnings`（0 警告）、全量 Rust `--locked` 单元与集成测试（632 项通过）以及前端构建与 70 个测试文件（615 项通过）；Windows 与 Linux 原生 GUI 及真实远端第三方网关人工回归仍受对应环境限制，不在发布说明中描述为已全部人工验收。macOS 包继续使用固定自签名身份且未公证，Windows 安装包未签名。

## v0.2.0 发布范围与已知验收缺口

v0.2.0 将 Coach 运行时全面升级至 Solaris Agent v0.15.0，重构 Arc UI 对话、工具流、思考过程、只读上下文占用指示器、引用芯片与行内敏感确认，并支持进行中直接输入切换为「打断并发送」、单供应商多协议模型覆写及 26 项前后端体验修复。发布流水线负责前端测试、版本合同校验、Rust `--locked` 测试、六目标构建和产物校验；自动化及集成覆盖不替代人工桌面验收。

本机已完成 `cargo clippy --all-targets -- -D warnings`（0 警告）、全量 Rust 单元与集成测试（470+ 项）、TypeScript 类型检查与 70 个前端测试文件（614 项），以及 macOS ARM64 `Goal.app` 本地打包；Windows 与 Linux 原生 GUI 及真实远端多供应商回归仍受对应环境限制，不在发布说明中描述为已全部人工验收。macOS 包继续使用固定自签名身份且未公证，Windows 安装包未签名。

## v0.1.8 发布范围与已知验收缺口

v0.1.8 包含回收站、开放式长期周期、事项详情中的直接关联子项，以及统一的日期/时间选择器。发布流水线负责前端测试、版本合同校验、六目标构建和产物校验；自动化及集成覆盖不替代人工桌面验收。

回收站变更的手工验收仍有两项未完成：确认永久删除的完整界面路径，以及大计划快照的数据库大小和删除/恢复耗时检查。发布说明保留这一限制，不将其描述为已验收。macOS 包继续使用固定自签名身份且未公证，Windows 安装包未签名；六目标构建也不代表每个平台都完成原生 GUI 验收。

自动化测试、构建矩阵和 OpenSpec 格式校验不能替代真实平台和用户流程验收。

v0.1.1 本机已通过 54 个前端测试文件（365 项）、496 项 Rust 测试，以及 17 份主规范和 9 份变更的 strict 校验。覆盖语言保存失败、语言切换、请求级 AI 输出语言、审批 freshness/拒绝、重复模板随日历移动不重复生成；两种语言的资源键和插值参数完整。macOS ARM64 原生 Goal 窗口已验证中英工作台、日历、Coach 和设置布局，任务正文保持原样；本次 GUI 环境没有已激活的 BYOK provider，AI 输出语言由请求捕获测试验证，未声称完成真实供应商回归。

v0.1.1 的以下验收项尚未全部完成，发布时保留这些限制，后续在相应环境逐项验证：

- macOS、Windows、Linux 安装启动，以及窗口控件、全屏、DPI、主题和跨平台数据链路；Windows 还要覆盖 Snap、缩放和辅助功能，Linux 要覆盖实际桌面会话。
- Linux 凭据验收需要运行中的 Secret Service（例如 `gnome-keyring`）；服务不可用时应明确报错，不能出现明文回退。
- 真实供应商连接、本地模型端点断网运行、供应商删除后的凭据清理，以及 AI 澄清和计划审查的完整用户路径。
- 日历拖动与合并、提醒和错过摘要、免打扰与通知权限、全新目录引导、退出调查、反馈重试和长周期复盘。

发布工作流覆盖 macOS、Windows、Linux 的 amd64 与 arm64 目标。版本 tag 会在全部目标构建与产物校验通过后创建 GitHub Release；手动运行只提供 Actions artifacts。这代表构建合同，不代表每个目标已经完成原生 GUI 验收。

当前 macOS 产物使用固定证书和 designated requirement 的自签名身份，未使用 Apple Developer ID，也未公证；Windows 产物未签名。发布准备只使用临时钥匙串，恢复原 search list 后删除，不安装系统 trust anchor，也不改变用户的 trust 设置。旧 ad hoc 包迁移时已有钥匙串项目可能需要一次授权；连续性检查已验证后续同签名更新无需系统弹窗。发布说明必须保留这些限制，不能把构建成功描述为平台信任已经建立。

语音输入不属于 v0.1.1 交付范围。它的规范保留为后续能力，是否实现及其实现载体另行决定。

最终 macOS ARM64 自签名 Goal.app（0.1.1）在约 1000×625 原生窗口完成中英切换、选择器定位、底部周起始日菜单向上翻转、两级 Escape、API 格式选择与通知系统管理状态检查。当前没有已保存的 provider/model，激活选择器保持空态；没有发送 LLM 请求。语言最终恢复简体中文。

## 已发布产物验收

[v0.1.1 Release](https://github.com/LordCasser/goal/releases/tag/v0.1.1) 已发布。[六目标流水线](https://github.com/LordCasser/goal/actions/runs/35001301041) 的原生测试、构建、架构检查与上传全部成功。发布代码为 `5cf5988`，正式 tag 保持不变。

从公开下载地址获取的八个安装包全部匹配 `SHA256SUMS`。两份 macOS DMG 额外通过固定签名身份、Goal 产品名、0.1.1 版本、13.3 最低系统版本和各自架构检查；Linux AppImage 的 ELF 架构以及 Debian 包架构/版本元数据一致。Windows 安装包完成下载校验，其应用二进制架构已由对应 CI runner 验证；此记录不代表 Windows/Linux 的人工桌面验收。

公开下载的 macOS ARM64 发布包已实际启动，简体中文偏好保留，工作台、设置及语言菜单正常，没有意外系统弹窗。此 smoke 未配置模型或调用 LLM，不将启动结果表述为真实供应商或钥匙串读取回归。
