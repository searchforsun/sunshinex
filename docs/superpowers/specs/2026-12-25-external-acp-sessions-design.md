# 外置智能体 ACP 会话化设计（external agents · ACP sessions）

- 日期：2026-12-25
- 状态：设计定稿（用户 2026-12-25 逐项裁定：① 普通 spawn 即可对同一子智能体发多轮 ② 引入官方 `@agentclientprotocol/sdk` ③ 模型侧工具与 GUI 控制面都做 ④ 增 `claude-acp` / `codex-acp` 预置，并扩充 ACP 预置 + P5 ACP Registry 安装器 ⑤ 静态多实例收口为「档案 → 会话」 ⑥ 以 Orca 的 ACP 能力为参照、用不上的预留口子 ⑦ ask 双向接通：权限确认 + `elicitation/create` 都经 `AskUserSeam` 弹 sunshinex 问询卡）；P0–P2 计划已产出并实现：`docs/superpowers/plans/2026-12-26-external-acp-sessions-core.md`；P3–P5 计划已产出并实现：`docs/superpowers/plans/2026-12-26-external-acp-p3-p5.md`（2026-12-26 实施，分支 feat/external-acp-p3-p5）；主动初始化已实现（binary 解压安装+Registry 弹窗「初始化」钮+creator skill 初始化步骤）
- 校订：2026-12-26 对照 dev1 最新代码逐条复核——修正行号/规模/写面口径偏差，补齐跨层接线（runner 持有与 dispose、会话事件 sink、probe env、TUI notice、worktree/taskId 归属、abort 语义与既有测试翻转）见 §1.2/§6.7/§7.4
- 校订：2026-12-30 设置页预置卡片化（用户裁定去掉实例概念）：20 家预置一预置一卡常驻（图标/名称/描述/初始化/测试连接/编辑/开关，无删除钮），快速添加行/Custom/「从 ACP Registry 添加」弹窗退役——初始化钮落各预置卡片（`initialize` op 按 preset.registryId 取 Registry 安装决议回写+本地预置补建），测试连接支持 `{preset}` 预置缺省探测；`GET /settings/external-agents/registry` 与 `install-registry` op 撤离，`externalAgents.presets` 行带 `id` 预置键、条目带 `preset` 来源键
- 关联：`docs/superpowers/specs/2026-12-18-external-agents-design.md`（v1 设计：本 doc 改写其 §3.3 多实例、§4.5 teammate 形态、§5.4 ACP 传输、§5.7 续跑、§5.8 steer 登记）；`src/harness/external-agents/`（runner / transports / dialects / semaphore）、`src/harness/subagent.ts`、`src/taskboard/teammate.ts`、`src/serve/config-handlers.external-agents.ts`、`gui/src/settings/ExternalAgentsPane.tsx`

## 1. 背景与目标

### 1.1 现状（dev1）

external-agents v1 已实现（`src/harness/external-agents/` 核心源约 920 行：runner 399 / acp 310 / dialects 152 / cli 30 / semaphore 27；连同 config/catalog/serve/probe 约 1690 行；设计见 `docs/superpowers/specs/2026-12-18-external-agents-design.md`）：

- settings.json 结构化键 `externalAgents`，只读全局档（防项目档注入本机命令）；7 家预置：`codex` / `claude-code` / `opencode`（cli 传输），`dsh` / `antigravity` / `grok` / `glm`（acp 传输）；同 preset 可配多条（id 自由命名）。
- `ExternalAgentRunner` 单实例跨五面：spawn（`external` 参数）、`dispatch_task`、`schedule_task` 到点派发、graph 工厂 `makeExternalAgent`（`src/graph/agents.ts:69-91`；当前仅测试调用、无生产节点配置解析入口）、`create_agent_teammate`（外部成员）。并发信号量 `SUNSHINEX_EXTERNAL_CONCURRENT`（缺省 10）；唯一硬闸 `deadlineAt`（缺省 30 分钟，`EXTERNAL_AGENT_DEFAULT_DEADLINE_MS`）。
- `transports/acp.ts`：手写最小 ACP 客户端（JSON-RPC 2.0 over stdio，换行分帧）：`initialize({protocolVersion:1})` → `session/new {cwd}` → `session/prompt`；消费 `session/update`；`session/request_permission` 经 `deps.ask` 弹审批卡；`session/prompt` 响应即终态；终态一律 `stdin.end()`。
- `transports/cli.ts` + `dialects.ts`：无头 CLI（`claude -p --output-format stream-json`、`codex exec --json -`、text 兜底）；claude/codex 方言捕获 session id 支撑 `resume`（`resumeArgs` 模板 `{session}`）。
- `resumeSessions`：label / 后台任务 id 双键同映 `{specId, sessionId}`（帽 32 FIFO）；`validateResume` 三态（在飞 `INVALID_STATE` / 未知名 `INVALID_ARG` 带键清单 / 无 `resumeArgs` 明示）。
- 事件全部打 `payload.subagent = label`（runner 另盖 `externalAgent = 条目 id`）→ 既有子智能体卡片 / TUI ChildPanel 通道，零写链。
- GUI：设置页 `gui/src/settings/ExternalAgentsPane.tsx`；serve 面 `src/serve/config-handlers.external-agents.ts`（`PUT /settings/external-agents/op` 五值 + `POST /settings/external-agents/probe`）；`GET /settings` 回执带 `externalAgents` 视图。
- 装配与收口现状（校订）：`ExternalAgentRunner` 是 `Harness` 构造期局部实例（`src/harness/index.ts:633`，未提升为字段、无 `dispose`）；`Harness.dispose()` 现只关 netProxy（`:1114-1120`）。serve 侧 `SessionRuntime.disposeRuntime` 调 `rt.harness.dispose()`（`src/serve/session.ts:1904`）、daemon 退出走 sessions dispose（`daemon.ts:1210`）；TUI 会话 `dispose()` 只调 `mcpClose()`（`src/tui/session.ts:687-692`），TUI 退出/`/new` 换运行时尚无 harness 收口。

### 1.2 缺口（2026-12-25 初核 · 2026-12-26 校级）

1. **ACP 传输是「一次进程、一轮 prompt」**：`runAcpSession` 每次 `initialize → session/new → session/prompt`，`sessionId` 用完即弃，turn 结束 `stdin.end()` 收进程。没有会话对象；没有 `session/cancel`、`session/load`、`session/set_mode`、`session/set_config_option`。
2. **`stopReason` 未读**：`session/prompt` 响应只用来判 error 与取 `reply`（`reply === ''` 即 fail）；`stopReason=cancelled` 时的半截回复会被当成功返回。
3. **只映射 3 种 `SessionUpdate`**：`agent_message_chunk`→token、`tool_call`→tool-call、`tool_call_update`→tool-result 且用 FIFO 数组配对（不用自带的 `toolCallId`）。ACP v1 的 `SessionUpdate` 共 19 种（`schema/v1/schema.json`）：`agent_thought_chunk`、`plan`、`usage_update`、`current_mode_update`、`config_option_update`、`available_commands_update` 等全丢。
4. **入向 server→client 请求只应答 `session/request_permission`**：其他 method 帧直接 return，agent 发 `fs/read_text_file` / `terminal/create` 会挂到 deadline 才 timed out（协议应回 `-32601`）。
5. **没有动态参数**：`ExternalAgentSpec` 除身份字段（`id/name/description/transport`）外只有 `command/args/dialect/approval/resumeArgs/env/enabled/loginHint/probeArgs`；会话的 `modes` / `configOptions` 无人读、无人写。
6. **ACP 条目不能续跑**：`resumeSessions` 只登记 cli 方言捕获的 session id（spec §5.7 明文「text/acp 不产出」）；`teammate` 外部成员每任务起一个新进程（spec §4.5「收窄形态」）。
7. **ask 审批只有二选一**：`approval:'ask'` 弹 `Approve`/`Deny` 卡；`allow` 选「首个非 reject 选项」、`deny` 选 `reject_once`——未使用 agent 给出的 `options` 名称与 `allow_once` / `allow_always` 语义。
8. **`claude-code` / `codex` 两个最常用的预置只有 cli 传输**：拿不到会话、动态参数、取消等 ACP 能力。
9. **probe 不注入 env**：`probeExternalAgent` 只取 `transport/command/args/probeArgs`，`probeAcpHandshake` 的 `execInteractive` 未传 env（`src/config/external-agent-probe.ts:57-147`）；`ExternalAgentPreset` 无 `env` 字段、解析只读 entry env（`src/config/external-agents.ts:35-43, 198-219`）。新增预置的 env（claude-acp/auggie/droid）探不到真实启动环境。
10. **会话化接线缺口**（校订新增）：runner 无常驻事件出口（业务事件仅在单次 `run(req).onEvent` 上）；TUI ChildPanel 不处理 `notice`（`src/tui/child-panel.ts` switch 无此分支），而设计要让 `plan`/脏树提示走 `notice`；外部 worktree 逐轮在 subagent 侧创建/结算（`src/harness/subagent.ts:753-800`、`settleSubagentTree` :484-489）；前台转后台 adopt 路径的 run 不带 `taskId`（`subagent.ts` makeSpawnTool promote 分支 + `adoptForegroundRun`），`taskId` 双键别名接不上。

### 1.3 目标

1. ACP 外置 agent 会话化：一个外部进程 + 一个 ACP `sessionId` + 一份 modes/configOptions 目录 + 一份能力快照，跨多轮存活，成为「外部子智能体」的一等形态。
2. 普通 `spawn` 即可对同一子智能体发多轮（label 即子智能体身份键）；`teammate` 持有一个长驻会话；`resume` 对 ACP 同样生效（活会话续轮 / 死会话 `session/load`）。
3. 动态控制：模型侧工具 `external_control` + GUI 子智能体卡片双面；支持 **开始（新建/续轮）、停止、改 model / mode / config / approval、状态查询**。
4. 流式展示补齐：`reasoning`、`plan`、`usage_update`；`toolCallId` 配对；`stopReason` 终态判定。
5. ask 双向接通：① 权限确认（`session/request_permission`）对齐 ACP 四类 option（`allow_once/allow_always/reject_once/reject_always`），`askedBy` 归因；② agent 主动向用户提问（`elicitation/create`，form / url 两模式）经同一 `AskUserSeam` 弹 sunshinex 问询卡，回 `accept/decline/cancel`。
6. 扩充 ACP 预置：`claude-acp` / `codex-acp` + 一批 ACP Registry 的 npx 分发 agent（§4.2）；ACP Registry 安装器提前到 P5（一键添加 registry 里其余 agent）。方言层、steering、图像、fs/terminal、历史导入仍留接口。
7. 静态「多实例」收口为「档案 → 会话 → 轮」：实例由主 agent / 用户运行时动态产生。

### 1.4 非目标 / 反目标

- 不改 cli 传输的行为（`claude-code` / `codex` / `opencode` 无头模式仍是一次一进程、无动态参数）。
- 不做共享服务器 / warm sidecar 一类多路复用（Orca 的 `shared-server/`、`text-task/` 路径）。
- 本期不实现 fs/terminal 客户端能力：`initialize` 的 `clientCapabilities` 只声明 `elicitation: { form: {}, url: {} }`（§5.3），不声明 `fs` / `terminal`——外置 agent 用自身工具与自身权限，沿用 v1 边界。
- 不给外部会话建第二套对话/持久化系统：事件仍走 `SessionEvent` + `payload.subagent`，结论仍走各面既有回写通道；零写链（不进提示词、不进 session 链）。
- **反目标**：假设「实现同一份 ACP 规范就行为一致」——厂商差异必须由方言层吸收（Orca 的 `acp-dialects/` 即证据）；把「动态参数」做成假想能力而不是「读目录 → 校验 → 写」。

### 1.5 成功的样子

- 预录帧夹具（假 ACP agent）能跑通：多轮共用同一 `sessionId`、`stopReason` 判定、乱序 `tool_call_update`、`session/cancel` 宽限后 kill、`session/set_mode` / `session/set_config_option` 线上帧出现、未处理入向请求收 `-32601` 不挂。
- 真机 smoke：本机 `npx` 装 `claude-acp` 或 `codex-acp` 之一，`probe` 返回 `ok`；spawn 两轮同一会话；GUI 卡片改 model 后下一轮生效；Stop 先发 `session/cancel`；假 agent 的 `elicitation/create` 弹出问询卡并回包正确；`probe` 对 13 家预置逐一验证。
- `pnpm build` + 全量测试 + selfcheck 全绿；arch-check R1–R5 通过；`docs/` 与 `REPO-MAP` 同步。

## 2. 术语与三层模型

```text
Profile（档案）= settings.json externalAgents 条目：怎么起 + 启动环境差异 + 默认档位
   │ 1 : N（运行时动态产生，数量不预声明）
   ▼
Session（会话）= 一个外部进程 + 一个 ACP sessionId + catalog（modes/configOptions）+ 能力快照
   │ 1 : N
   ▼
Turn（轮） = session/prompt 一次 → session/update* 流 → PromptResponse{stopReason}
```

- **Profile 只描述「启动」**：command / args / env（多账号、多 config dir、绝对路径）、默认 `model`/`mode`/`config`、`approval` 策略。
- **Session 是实例**：主 agent 经 `spawn` / `dispatch_task` / `teammate` 动态创建；用户经 GUI「新建外部会话」或卡片操作创建；同一档案可并发出多个会话。
- **Turn 是一轮对话**：`spawn(..., label=X, prompt=…)` 一次一轮；同 label 再次 spawn 即对同一子智能体续轮。

### 2.1 「多实例」配置收口（改写 v1 spec §3.3）

| 被叫「多实例」的东西 | v1 做法 | 本设计 |
|---|---|---|
| 同时跑许多个 | settings 里同 preset 配多条、GUI 快速添加自动 `-2` 后缀复制 | **取消预声明**：会话按需产生（spawn / teammate / GUI），受 `SUNSHINEX_EXTERNAL_SESSION_CAP` 约束 |
| 不同启动环境（账号 / config dir / 端点 / 绝对路径） | 同 preset 多条目 + `env` | **保留并正名为「启动档案」**：仍是条目（id 是主键），但语义是 profile 不是 instance |
| 不同档位（model / mode / effort） | 一条目一档 | **取消**：档位在会话目录（catalog）里选，`external_control` / GUI 卡片切换 |

- 数据模型不变（同 preset 可多条目、id 自由命名、写面同 id 重复 `INVALID`）；文档与 GUI 措辞改为「档案 / 账号或配置变体」。
- GUI 快速添加：点已存在 preset 的 logo 不再自动建 `-2` 副本，改为进入已有条目的编辑/提示；「添加变体」是显式入口（编辑弹窗）。
- 「添加更多 ACP」的入口不变：`{ id, transport:'acp', command, args, dialect:'acp' }` 自定义条目（今天就能接任意 ACP 兼容命令）。

## 3. 方案取舍（Approaches）

### 3.1 连接层

- **A. 续写手写 JSON-RPC 泵**：在 `transports/acp.ts` 上补 `set_mode`、`set_config_option`、`cancel`、`load`。改动可控、无新依赖；但协议校验（schema 反序列化、未知请求回包、超限帧）、版本迁移都要自己维护。
- **B. 官方 `@agentclientprotocol/sdk` 作连接层 + 自研 `ExternalSession` 状态机**（**选定**）。SDK 提供 schema 校验、`ndJsonStream`、`client().connect(stream)` 长连接、`methods` 常量、未注册入向请求自动 `-32601`（`dist/core/jsonrpc.js:779`）；会话状态机与 sunshinex 的接线仍是自己的（SDK 的 `ActiveSession` 是单一消费者队列，不适合多路事件）。
- **C. 搬 Orca 的 `src/main/acp` 代码**：不选。Orca 是 Electron 应用（`package.json` name `orca`，npm 无发布包）；它的 `src/main/acp/**` 到处 import `src/shared/agent-session/...` 内部类型，剪不干净；且其方言体系 60+ 文件远超本期需要。

### 3.2 会话归属

- **A. 每轮新进程**（现状）：无状态，最省内存；做不到多轮、做不了会话级动态参数。
- **B. 会话由 `ExternalAgentRunner` 持有**（`Map<key, ExternalSession>`，key = label / taskId / teammate 名）（**选定**）。复用现有 resume 键空间与「五面共用 runner」的结构；不需要新进程模型。
- **C. 独立 daemon 进程按档案多路复用**（Orca 的 `shared-server/` + `warm sidecar`）：多会话共享一个 agent 进程，省内存；但把生命周期/协议会话 ID/崩溃恢复都变复杂。**预留**（`ExternalSession` 与传输解耦，将来可换连接实现）。

### 3.3 动态控制面

- **A. 只做模型侧工具**：主 agent 能调，用户不能直接改。
- **B. 只做 GUI**：用户能调，主 agent 不能。
- **C. 都做**（**选定**）：`external_control` 工具与 GUI 卡片共用 `ExternalAgentRunner.control()` 单点实现，serve 端点薄封装。

### 3.4 静态多实例

- **A. 保留现状**（条目 = 实例）：简单但「实例」要预先声明，且档位被固化进配置。
- **B. 收口为档案 → 会话 → 轮，实例运行时动态分派**（**选定**，见 §2.1）。

## 4. 配置模型（settings `externalAgents`）

### 4.1 新增可选字段

`ExternalAgentSpec`（`src/config/external-agents.ts`）加三个可选键，`KNOWN_ENTRY_KEYS` 同步扩：

```ts
model?: string;                              // 会话默认模型 id（建会话后 apply）
mode?: string;                               // 会话默认 modeId
config?: Record<string, string | boolean>;   // 其它 configOptions 默认值（configId → value）
```

- 解析：沿用现有宽容口径（非法值告警丢弃）。`model`/`mode` 非空字符串；`config` 值只接受 string 或 boolean。`KNOWN_ENTRY_KEYS`（`src/config/external-agents.ts:49-52`）同步扩三键。
- 写面：`ExternalAgentPatch` / `normalizePatchFields` / `applyPatchFields`（`src/catalog/external-agents.ts:28-39, 93-138`）加三键校验与落盘（`config-handlers.external-agents.ts` 的 op 是透传，无需改白名单）；CLI 面 `src/cli/commands/external-agents.ts` 的 `SPEC_KEYS`、旗标表与帮助文案（`:29-34, 47-51, 64-88`）同步扩三键（`--model=` / `--mode=` / 规格文件 `config` 对象）。
- 消费：仅 acp 传输读这三键作为会话默认值（`session/new` 后立即 `configure`）；cli 条目无效果。
- 生效时机：会话**新建**时读实时档案（`resolve` 实时读盘不变）；已存活会话的默认值不随 settings 变（改当前会话用 `external_control`）。

### 4.2 预置表

原 7 家不变；新增 13 家 ACP 预置（版本与参数按 2026-12-25 ACP Registry 快照钉死；全是 `npx` 分发、`transport: 'acp'`、`dialect: 'acp'`）：

| preset | args（`npx -y` 之后） | 备注（Registry id / 环境变量 / 登录） |
|---|---|---|
| `claude-acp` | `@agentclientprotocol/claude-agent-acp@0.119.2` | 官方包装（Registry `claude-acp@0.119.2`；依赖 `@anthropic-ai/claude-agent-sdk`）；预置 env 带 `CLAUDE_AGENT_ACP_EXPERIMENTAL_V2=0`（T3 Code 文档口径：强制 ACP v1；首跑实测若不需要可删）；登录沿用 Claude Code（`claude auth login`） |
| `codex-acp` | `@agentclientprotocol/codex-acp@2.18.0` | 官方包装（Registry `codex-acp@2.18.0`；依赖 `@openai/codex`）；登录沿用 Codex（`codex login`） |
| `gemini` | `@google/gemini-cli@0.74.1 --acp` | Registry `gemini@0.74.1`（Google 官方 CLI） |
| `copilot` | `@github/copilot@1.0.129 --acp` | Registry `github-copilot-cli@1.0.129` |
| `qwen-code` | `@qwen-code/qwen-code@0.31.1 --acp` | Registry `qwen-code@0.31.1` |
| `kimi-code` | `@moonshot-ai/kimi-code@2.11.0 acp` | Registry `kimi-code@2.11.0` |
| `cline` | `cline@3.0.77 --acp` | Registry `cline@3.0.77` |
| `auggie` | `@augmentcode/auggie@1.3.1 --acp` | Registry `auggie@1.3.1`；预置 env `AUGMENT_DISABLE_AUTO_UPDATE=1` |
| `droid` | `droid@1.42.0 exec --output-format acp-daemon` | Registry `factory-droid@1.42.0`；预置 env `DROID_DISABLE_AUTO_UPDATE=true`、`FACTORY_DROID_AUTO_UPDATE_ENABLED=false` |
| `kilo` | `@kilocode/cli@7.8.32 acp` | Registry `kilo@7.8.32` |
| `qoder` | `@qoder-ai/qodercli@1.2.5 --acp` | Registry `qoder@1.2.5` |
| `pi-acp` | `pi-acp@0.0.36` | Registry `pi-acp@0.0.36`（pi coding agent 的 ACP adapter） |
| `minimax-code` | `@minimax-ai/code-acp@0.9.2 acp` | Registry `minimax-code@0.9.2` |

- 其余 Registry 条目（`cursor`、`goose`、`kiro`、`devin`、`junie`、`gitlab-duo`、`amp-acp`、`mistral-vibe`、`muse-code`、`opencode`、`antigravity-acp`、`grok-build` 等 binary 分发或已有既有预设）不逐个写进预置表，留给 P5 的 ACP Registry 安装器（§12）从 GUI 一键添加。
- `ExternalAgentPreset` 加可选 `env?: Record<string, string>`（`claude-acp` / `auggie` / `droid` 需要）；合并语义与条目 `env` 同口径（preset 缺省 + 用户逐键覆盖，解析面合并进条目解析产物；`~`/`$ENV:` 展开仍延迟到 spawn 消费面 `expandExternalAgentEnv`）。`GET /settings` 的 `presets` 由 `Object.values(EXTERNAL_AGENT_PRESETS)` 带出（`config-handlers.ts:163`）；GUI 回写时不得把 preset 缺省 env 沉淀为 entry 覆盖键（设置面需区分 preset 缺省与用户键）。
- 探测（P3 必改）：`probeExternalAgent` 入参扩为含合并后的 `env`，`probeAcpHandshake` 的 `execInteractive` 传 `expandExternalAgentEnv(env)`——现状无 env 注入（`src/config/external-agent-probe.ts:57-147`），带 env 预置的握手验不到真实启动环境。
- 版本钉死（Registry 要求确切版本）；升级由用户改 `args` 或 P5 Registry 安装器接管。
- Windows：`npx` 经 Git Bash shell 解析，需一次真机 smoke；`claude-acp` 的 Registry 二进制仅 darwin/linux，Windows 走 npx。
- 预置的 `loginHint`：除 `claude-acp` / `codex-acp` 已知外，其余写「首次运行按该 CLI 提示登录」，不臆造命令。
- 预置的 `probeArgs` 不需要：acp 探测走 `initialize` 握手（既有 `POST /settings/external-agents/probe`）；probe 逐个验证这 13 家，失败的条目在设置页显示 loginHint。

## 5. ACP 连接层（官方 SDK）

### 5.1 依赖与加载

- 新增依赖 `@agentclientprotocol/sdk@2.16.1`（ESM-only；peer `zod` `^3.25.76 || ^4.0.0` → 新增 `zod@^4`，实测 4.6.7；peer `@modelcontextprotocol/server` 是 optional，不用装）。校订：当前 `pnpm-lock.yaml` 只有 `@modelcontextprotocol/sdk@1.30.0` 传递带来的 `zod@4.5.4`，无 direct zod / ACP SDK；新增 `zod@^4` 可能解析到 4.5.4（无碍）。依赖登记 `docs/DEPS-LEDGER.md`（AGENTS §4）。
- 加载：新增 `src/harness/external-agents/acp/connection.ts` 里 `await import('@agentclientprotocol/sdk')`（`tsconfig module: CommonJS` 下编译为 `require()`；SDK dist 没有 top-level await，Node 24.11 实测 `require` 成功）。
- `package.json engines.node` 从 `>=22.9.0` 抬到 `>=22.12.0`（`require(esm)` 免 flag 基线）。同步文档：`AGENTS.md` §1/§13、`MANUAL.md:7`、`README.md:13`、`README.en.md:13`、`docs/PLATFORM.md:20`、`docs/Arch-Plan.md:82`、`docs/VERIFY-GUI.md:24`。

### 5.2 管道

```text
sandbox.execInteractive(cmd, { cwd, env, onData, onExit })  → { pid, stdin }
  stdin  ── WritableStream<Uint8Array> ─┐
  onData ── ReadableStream<Uint8Array> ─┴→ sdk.ndJsonStream(out, in) → Stream
       → sdk.client({ name: 'sunshinex' }).connect(stream) → ClientConnection
       → conn.agent: ClientContext（request / notify / buildSession）
```

- 用 `connect(stream)` 常驻，不用 `connectWith`（回调 resolve 即关连接）。
- `conn.closed` / `conn.signal` 反映连接关闭 → 会话标 `dead`、推 `notice` 事件。
- 写入关闸沿用 v1 的 `ended` 语义（关闭后 write no-op；避免 write-after-end 宿主崩）。
- `onData` 来自 `sandbox.execInteractive` 的 stdout+stderr 混流（`sandbox.ts:231-236`）；SDK 的 `ndJsonStream` 对 `JSON.parse` 失败的行会**回写一条 `-32700` parse error**（`dist/core/stream.js:79-85`）而非丢弃。所以连接层在喂给 SDK 之前做**行过滤**：按 `\n` 缓冲切行，`trim` 后以 `{` 开头的行进 SDK 流，其余进 diag 缓冲（capped，供错误诊断）——不改 `ToolBackend.execInteractive` 签名，也不依赖 agent 忽略 parse error。

### 5.3 能力声明与未处理请求

- `conn.agent.request(methods.agent.initialize, { protocolVersion: 1, clientCapabilities: { elicitation: { form: {}, url: {} } } })` → 存原始响应到 `session.capabilities`：`agentCapabilities`（`loadSession`、`promptCapabilities`、`mcpCapabilities`、`sessionCapabilities`（`list/delete/additionalDirectories/systemPrompt/options/title/resume/close/fork`））、`authMethods`、`agentInfo`。
- **已注册**的入向 handler：`session/request_permission`、`elicitation/create`（§8.2 / §8.3）、`session/update` 通知（§8.1）。
- **不注册** `fs/*`、`terminal/*` handler → SDK 自动回 `-32601 Method not found` → 修复 §1.2-4 挂死点。以后要用时在 `client()` 上 `onRequest(...)` 注册、`clientCapabilities` 同步声明（同一 builder 点，见 §11.2）。

### 5.4 方法使用表（ACP v1 稳定 schema）

| 场景 | 方法 | 参数 | 备注 |
|---|---|---|---|
| 建会话 | `session/new` | `{ cwd, mcpServers: [], additionalDirectories? }` | 响应 `{ sessionId, modes?, configOptions? }` |
| 一轮 | `session/prompt` | `{ sessionId, prompt: [{ type: 'text', text }] }` | 字段名是 `prompt`（`PromptRequest.required: ['sessionId','prompt']`）；响应 `{ stopReason }`。dev1 `acp.ts:294` 发的是 `content`，P0 一并改正（现有 `acp.test.ts` 用按请求序固定 id 1/2/3 的剧本帧，不校验请求参数；P0 改夹具为按 method 应答/加参数断言，否则无回归锚） |
| 取消 | `session/cancel` | notify `{ sessionId }` | 协作取消（非强杀） |
| 切 mode | `session/set_mode` | `{ sessionId, modeId }` | 值来自 `modes.availableModes[].id` |
| 切配置 | `session/set_config_option` | `{ sessionId, configId, value }`（boolean 加 `type: 'boolean'`） | model / thought_level / speed 全走它（`category`） |
| 重开 | `session/load` / `session/resume` | `{ sessionId, cwd, ... }` | 看 `agentCapabilities.loadSession` / `sessionCapabilities.resume` |
| 关 | `session/close` | `{ sessionId }` | 看 `sessionCapabilities.close`（`-32002` 由 SDK 视为成功） |
| 扩展 | `session/set_model` | `{ sessionId, modelId }` | **不在 v1 稳定 schema**；无 `model` 类 config option 时按字符串方法尝试，失败归 `INVALID_ARG` |

- 用 `conn.agent.request(methods.agent.session.new, …)` 直连，不用 `ClientContext.buildSession()` 返回的 `ActiveSession`（其 `nextUpdate()` 是单一消费者队列，且 `prompt()` 包装会吞掉多路事件）。`buildSession` 的 `withMcpServer` / `withAdditionalDirectories` 留作未来 MCP 桥接的参考形（§11.2）。
- v1 稳定 schema 无 `session/set_model`（Orca 生成的协议里有）；`session/options`（预览）与 `session/list` 不在本期使用，`sessionCapabilities` 有就存着。

## 6. ExternalSession 契约与状态机

### 6.1 状态机

```text
start() ──▶ starting ── ok ──▶ ready ── prompt() ──▶ turn ── PromptResponse ──▶ ready
                               ▲                                    │
                               └──── cancel() → cancelling ────────┘ (stopReason=cancelled)
ready | turn | dead ── close() / 进程退出 ──▶ dead
dead ── reopen()（loadSession | sessionCapabilities.resume）──▶ ready
```

- `turn` 中再次 `prompt` → `INVALID_STATE`（不排队、不 steer；steer 留作方言钩子）。
- `configure()`：`ready` 任意时刻；`turn` 中也发（协议不禁止，Orca 的 live options 同此）；agent 拒绝则 `EXTERNAL` 透传原 message。
- `cancel()`：`notify session/cancel` → 等当前 prompt 响应（宽限 `SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS`，缺省 5000）→ 超时升级为 `close`（§6.5）。

### 6.2 接口

```ts
type SessionState = 'starting' | 'ready' | 'turn' | 'cancelling' | 'closing' | 'dead';

interface ExternalSessionCatalog {
  modes?: { currentModeId: string; availableModes: Array<{ id: string; name: string }> };
  configOptions?: Array<{
    id: string; name: string; type: 'select' | 'boolean';
    category?: 'mode' | 'model' | 'model_config' | 'speed' | 'thought_level';
    currentValue: string | boolean;
    options?: Array<{ value: string; name: string }>;
  }>;
  commands?: string[];              // available_commands_update 快照
}

class ExternalSession {
  readonly key: string;             // label / taskId / teammate 名
  readonly specId: string;
  state: SessionState;
  capabilities: AgentCapabilities;  // initialize 响应原样存
  catalog: ExternalSessionCatalog;  // 随 update 实时刷新

  start(): Promise<Result<void>>;                    // initialize → session/new → 应用默认值
  prompt(text: string, o: { deadlineAt: number; signal?: AbortSignal }):
    Promise<Result<{ reply: string; tokens: number; stopReason: StopReason }>>;
  configure(patch: { model?: string; mode?: string; config?: Record<string, string | boolean> }):
    Promise<Result<ExternalSessionCatalog>>;
  cancel(): Promise<void>;                           // session/cancel + 宽限
  close(): Promise<void>;                            // session/close（若声明）→ stdin.end() → killBackground(pid)
}
```

### 6.3 终态判定（`stopReason`）

| `stopReason` | 结果 |
|---|---|
| `end_turn` / `max_tokens` / `max_turn_requests` / `refusal` | `ok({ reply, tokens, stopReason })`；`max_*` 也可能带正文 |
| `cancelled` | `fail('ABORTED', …)`——即使已有半截 `reply` 也不算成功 |

`reply === ''` 且正常结束 → `fail('EXTERNAL', '… finished without a reply')`（沿用 v1）。tokens：ACP 不保证 → 0（`usage_update` 到达时可用于 UI，不进 tokens）。

### 6.4 会话登记与 key 空间

- `ExternalAgentRunner.sessions: Map<string, ExternalSession>`；key 与现有 resume 键空间同源：
  - spawn：`finalLabel`（同 label 并发消歧后的 `label` 或 `label#N`）
  - 后台任务：`taskId` 也映射到同一会话（双键别名，同 `resumeSessions`）；**adopt 后置绑定（校订）**：前台 spawn 经 `adoptForegroundRun` 转后台时 `runSubagent` 已起跑且未带 taskId（`subagent.ts` makeSpawnTool promote 分支），别名表须支持 `bindTaskAlias(taskId, sessionKey)` 后置绑定（`adoptForegroundRun` 提交任务后回填）；v1 `resumeSessions` 对 adopt 路径同样缺登记，一并补
  - teammate：成员名
- **在飞与存活分账（校订）**：`activeKeys` 只标在飞 turn（`validateResume` 在飞 `INVALID_STATE`；`ready` 会话可续/可开新轮）；会话帽按 `sessions` 存活条数计（`ready` + `turn`），首轮 `start()` 建会话即占位；TTL/LRU 只淘汰 `ready`。
- `resumeSessions`（`{specId, sessionId}`，帽 32 FIFO）对 ACP 也登记：`start()` 成功即登记（sessionId 已在手）；`resume` 时 ACP 会话按 §7.1 的三态处理。
- **跨档案冲突规则（收严 v1「跨条目 resume 不拦」）**：
  - label 已绑定**另一档案（specId 不同）**的存活会话 → `INVALID_ARG`（提示换 label 或先 `close`）——不把别家产品的上下文混进同一子智能体身份；
  - `resume` 指向的登记会话 `specId` 与本次 `external` 不同 → `INVALID_ARG` 带归属（`session "X" belongs to claude-acp, not codex-acp`）；
  - teammate 名与 label 共用同一键空间，冲突同上。

### 6.5 保留（kept）与回收

- 一轮结束后会话 `ready` **保留**，直到任一：
  - 空闲超过 `SUNSHINEX_EXTERNAL_SESSION_TTL_MS`（缺省 30 分钟）→ `close`；
  - 存活会话总数超 `SUNSHINEX_EXTERNAL_SESSION_CAP`（缺省 **12**，≥ 并发帽 10）→ 淘汰最久未用的 **`ready`** 会话（LRU）；无空闲可淘汰时不驱逐在飞会话，新会话创建归 `EXTERNAL`（带当前会话数）；
  - 显式 `external_control close` → `close`；
  - **`cancel` 语义（停当前轮，不是拆会话）**：`external_control cancel`、GUI Stop、`task_stop`（正在跑的 turn）、`agent_team_task_stop`（teammate 当前任务）、父 abort 级联 → `session/cancel` → 等 `stopReason=cancelled` → 会话回 `ready` 保留（teammate 继续领下一任务）；
  - `session/cancel` 宽限 （`SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS`，缺省 5000）内等不到 prompt 响应 → 升级为 `close`（`session/close` → `stdin.end()` → `killBackground(pid)`）；
  - 进程退出 → `dead`（记录保留 `sessionId` 与能力，供 `resume` 走 `session/load`；受 TTL 清理）。
- teammate 持有的会话**不参与 TTL 与 CAP 淘汰**，随 teammate 生命周期（成员移除 / 团队关闭 → `close`）。
- 并发帽 `SUNSHINEX_EXTERNAL_CONCURRENT`（缺省 10）语义 = **在飞 turn** 数（信号量护住一次 `prompt` 的全程）；空闲会话不占并发帽。会话帽计**全部存活会话（`ready` + `turn`）**，缺省 12 保证不会把并发上限压到 10 以下。
- 三个新 env 槽加进 `src/config/termination-config.ts`（同 `externalConcurrentEnv` 的「正整数生效，非法归缺省」口径）。

### 6.6 错误口径（延续 v1 `EXTERNAL` / `INVALID_*` 域）

- 命令不在 / 拉起失败 → `EXTERNAL` `external agent "<id>" unavailable: <cause>; <loginHint>`（照旧）。
- `session/new` 无 `sessionId` → `EXTERNAL`；`initialize` 报错 → `EXTERNAL` 带 message。
- prompt 返回 error → `EXTERNAL` 透传 message；进程提前退出 → `exited before completion`（照旧）。
- deadline → `killBackground` 进程树 + failed（照旧）。
- `stopReason=cancelled` → `fail('ABORTED')`；`resume` 三态错误保持 `INVALID_STATE` / `INVALID_ARG`。

### 6.7 拆除、收尾与接线归属（2026-12-26 校订）

- `ExternalAgentRunner.dispose()`：对全部存活会话 `close()`（`session/close`（若声明）→ `stdin.end()` → `killBackground(pid)`）并清空 `sessions`；在飞 turn 的挂起 `prompt` 以 `ABORTED` 收口、dispose 不得悬挂（先置 closing 闸再收口，迟到 event/ask 决议 no-op）。
- **持有与调用点**：`externalRunner` 目前是 `Harness` 构造期局部实例（`src/harness/index.ts:633`），须提升为 Harness 实例字段（与 `this.runner` 同形，供 `Harness.dispose()`、`external_control` 与 serve 端点共用）。`Harness.dispose()`（`:1114-1120`）追加 `await this.externalRunner.dispose()`；serve 覆盖路径已通（`SessionRuntime.disposeRuntime` → `rt.harness.dispose()`，`src/serve/session.ts:1904`；daemon 退出 `daemon.ts:1210`）；**TUI 会话 `dispose()` 现只调 `mcpClose()`（`src/tui/session.ts:687-692`），须补 `harness.dispose()`（或显式 externalRunner.dispose）**，TUI `/new` 换运行时同口径。
- 单轮 abort（`task_stop`、teammate 任务 stop、父 abort 级联、GUI Stop、`external_control cancel`）只 `cancel()` 当前轮（§6.5），不拆会话；只有显式 `close`、TTL/CAP 淘汰、teardown 才 `close`。
- **worktree 随会话**：会话新建时若 `wantsIsolation` 成立（同现有谓词）→ `createWorktree(subagentTreeName(finalLabel))` 一次，树路径固定为会话 `cwd` 并跨轮复用（续轮不再新建树）；会话 `close`/淘汰/dispose 时走 `settleSubagentTree` 既有单点语义（干净树删、脏树保留）——脏树保留提示经该 label 的 `notice` 事件带出，并在 `external_control status` 的 `worktreeKept` 字段可见。非隔离会话 `cwd` 仍为主活动根。**归属（校订）**：runner 不 import worktree 模块；会话对象携 `cwd` 与可选 `onClosed` 钩子（subagent 装配面在新建会话时提供建树/结算/保留说明回传），或新建前先探活（`runner.hasSession(finalLabel, specId)` 命中则跳过建树直接续轮）；二选一由计划定，但同一会话只建一次树、只结算一次。
- **事件出口（校订）**：长驻会话需要不依赖单次 `run` 的常驻 sink（session 持 `emit(e)` 或 runner 构造注入会话级 `onEvent`）：`external_control`、GUI `open/prompt/cancel`、elicitation 迟到决议、`elicitation/complete`、脏树保留 notice 均经该 sink；`run(req)` 的 `onEvent` 与 sink 合流并保留 `externalAgent` 盖戳单点。无 sink 的装配（headless/图/测试）降级为仅 `run` 期事件。

## 7. 接入 sunshinex 的既有面

### 7.1 spawn（主链）与多轮

- **label 即子智能体身份键**：`spawn(external=<id>, label=X, prompt=…)` 时，若 X 已有存活会话（`ready`/`turn`）→ **续轮**（同一会话、同一进程，不重开）；否则新建会话。
- `resume` 参数照旧：可指向 label 或后台任务 id 的任意已登记会话/任务——显式优先于隐式按 label 命中。`resume` 命中 ACP 会话时：
  - 会话 `ready` → 直接再 `prompt`；
  - 会话 `dead` 且 `loadSession` / `sessionCapabilities.resume` → `session/load`（原 `sessionId`、`cwd`）→ `prompt`；
  - 无能力 → `INVALID_ARG` `'this external agent does not support resume'`（沿用 v1 措辞）。
- **新增可选 `sessionOptions`**：`{ model?: string; mode?: string; config?: Record<string, string | boolean> } | null`。`SubagentSpawnInput`、`normalizeSpawnInput` 与 `makeSpawnTool` schema 加该键（进 `required` 列表、可空，沿用现有字段纪律）；会话已存在（续轮）时先 `configure` 再 `prompt`。取值先按会话目录校验，不在目录 `INVALID_ARG`（与 `external_control.set` 共用单点）。
- 续轮的 `spawn` 仍发 `model-start` / `done` 事件（`runner.run` 现状）；`done.payload` 增 `stopReason`。
- 同 label 并发的 `#N` 消歧不变（在飞计数）；并发新会话不与已有 kept 会话冲突（`#N` 键新会话）。
- worktree 隔离改「随会话」：隔离树在会话新建时建一次、跨轮复用、会话关闭时结算（§6.7 归属见该节）；`deadlineAt`、`onEvent` 透传、`tokens` 记账沿用现状。
- **abort 语义（校订）**：`signal`（`task_stop`、teammate 任务 stop、父 abort 级联、GUI Stop、`promote`）在 ACP 会话上映射为 `session.cancel()` → 等 `stopReason=cancelled`（宽限）→ 会话回 `ready` 保留，本轮 `fail('ABORTED')`；宽限超时升级 `close`（§6.5）。`deadlineAt` 仍是硬杀兜底（`killBackground` 进程树，会话标 `dead` 保留 `sessionId` 供 load）。下游 `isUserAbort`（`src/taskboard/board.ts:34-38`）已认 `ABORTED`/`aborted`，teammate 取消归类可沿用；既有测试预期会反转（§13）。

### 7.2 其余四面

- `dispatch_task` / `schedule_task`：`external` 透传不变；`sessionOptions` 同名可选字段随 `forkDispatch` / `taskSpec` 存档与到点派发（照 `external` 先例）；到点时若原会话已不存在 → 以档案默认新建会话。**落点清单（校订）**：
  - `dispatch_task` 工具 schema（`src/harness/subagent.ts:1115` 一带）与 `forkDispatch`（`:1080-1160`）；
  - `schedule_task` 工具 schema（`src/harness/tools/schedule-tools.ts:13, 97-123`）、会话唤醒调度存档 `WakeScheduleRecord`（`src/session/seglog.ts:349-361` 及 `reduceWakeScheduleRows` 解码，行字段严判同 `external`）、arm/落档/到点回调（`src/serve/session-wake.ts:18-80`）——`sessionOptions` 按 `external` 同路存字段并透传，旧档缺席合法。
- graph 节点：现状 `makeExternalAgent`（`src/graph/agents.ts:69-91`）只有工厂函数、无生产节点配置解析入口（仅测试调用）；`sessionOptions` 作为工厂入参补进 `makeExternalAgent(externalId, label, deps, opts)` 并透传 `runSubagent`；若未来出现节点 schema 再同步。
- `create_agent_teammate`（改写 v1 spec §4.5「每任务独立进程」）：
  - `external=<id>` 的成员**持有一个长驻会话**：首次认领任务时 `start()`，之后每个任务 = 一轮 `prompt`（简报 = `Task <id>: <title>\n<spec>`，cwd = 活动根，deadline = 任务预算，事件 tagger 不变）；
  - 会话 `dead` → 下一任务重建（有 `load` 能力则重开）；
  - `agent_team_task_stop` → `cancel` 当前轮（成员继续领下一任务，会话保留）；成员移除 / 团队关闭 → `close` 会话；
  - 不带收件箱、不参与成员互发消息（交互收窄不变）。

### 7.3 新增 `external_control` 工具（主链 only）

- 注册条件：装配期 `externalAgents` 启用条目非空（`externalEnabled.length > 0`；`spawn` 工具本体恒注册，只是外部清单描述段按同条件注入，`src/harness/index.ts:817`）；只进主链工具面。**Fork 剔除面不止一张表（校订）**：`spawn` 分别在 `SubagentRunner.deriveChildRegistry`（`src/harness/subagent.ts:522`）与 `deriveTeammateRegistry`（`src/taskboard/teammate-tools.ts:89`）显式剔除，loop/graph fork 派生点同引；`FORK_EXCLUDED_TOOLS`（`src/harness/tools/taskboard-tools.ts:15-21`）是板面族契约，不要把 `external_control` 混入改坏其注释/测试——按 fork 派生点逐点剔除并扩 `fork-face` 测试。
- schema（`required` 全键、可空）：

```ts
external_control({
  target: string,                                        // 会话键：label / 后台任务 id / teammate 名
  action: 'status' | 'set' | 'cancel' | 'close' | 'reopen',
  set: { model?: string | null; mode?: string | null;
         config?: Record<string, string | boolean> | null } | null,
  approval: 'ask' | 'deny' | 'allow' | null,              // sunshinex 侧审批策略，可动态切换
})
```

- 返回（文本 JSON）：
  - `status` → `{ key, specId, state, sessionId, approval, catalog, capabilities: { loadSession, sessionCapabilities, promptCapabilities } }`
  - `set` → 校验后逐项写入，返回刷新后的 `catalog`
  - `cancel` → 停当前轮：`session/cancel` → 宽限等 `stopReason=cancelled` → 会话回 `ready`（保留）；宽限超时升级 `close`；返回 `{ state }`
  - `close` → 关闭并解绑 key
  - `reopen` → 对 `dead` 会话 `load`/`resume`；对活会话无操作返回当前状态
- 错误：未知 target → `INVALID_ARG` 带存活键清单；值不在目录 → `INVALID_ARG` 附可选值；agent 拒绝 → `EXTERNAL` 带 agent message；无 `modes`/`configOptions` → `catalog` 空、相关 `set` 归 `INVALID_ARG`。
- 实现单点：`ExternalAgentRunner.control(...)`；工具与 serve/GUI 共用。

### 7.4 跨层接线清单（2026-12-26 校订）

- **Harness 持有**：`externalRunner` 提升为 `Harness` 实例字段（`src/harness/index.ts:633` 现状局部 const）；`Harness.dispose()`（`:1114-1120`）追加 `await this.externalRunner.dispose()`；TUI 会话 `dispose()` 补 harness 收口（`src/tui/session.ts:687-692` 现仅 `mcpClose()`），TUI `/new` 换运行时同口径（§6.7）。
- **会话事件 sink**：§6.7——长驻会话需常驻 `emit`（runner 构造注入或 session 持有）；`run` 的 `onEvent` 与其合流；`external_control` 与 serve handler 共用。
- **probe env**：§4.2——`ExternalAgentPreset.env` 解析合并 + `probeExternalAgent` 注入展开后的 env。
- **worktree 归属**：§6.7——runner 不 import worktree；会话携 `cwd`/`onClosed` 钩子，或新建前探活复用会话。
- **taskId 后置别名**：§6.4——`bindTaskAlias(taskId, sessionKey)` 供 `adoptForegroundRun` 路径回填。
- **TUI notice**：`src/tui/child-panel.ts` switch 无 `notice` 分支；§8.1 的 `plan`→notice 与 §6.7 脏树提示须补 `notice` 消费（渲染为说明行）或改走既有类型。GUI 侧 `applyAgentEvent` default 走 `withChat`→`applySubagentChatEvent`→`applyEvent`，`src/session/entry.ts:546` 已有 `case 'notice'` 可承接。
- **ask 形态对齐**：§8.3——`AskUserRequest` 合成形态与三态返回见该节校订。
- **GUI 预设静态表**：`gui/src/ext-agent-logos.ts` 的 `PRESET_LOGOS`/`PRESET_COMMANDS`（+ `assets/agents/*.svg`）为七家静态表，新增 13 家需补 logo/命令对位/显示名；`GET /settings` 的 `presets` 由 `Object.values(EXTERNAL_AGENT_PRESETS)` 自动带出（`config-handlers.ts:163`）。
- **既有测试翻转**：`runner.test.ts:429`（跨条目 resume 不拦）、`:502`（acp+resumeArgs 显式拒）、`acp.test.ts:182` / `runner.test.ts:215`（abort 即杀）在新语义下反转/改写；`ExternalAgentsPane.test.tsx` quickAdd 自动 `-2` 行为随 §2.1 改；`acp.test.ts` 剧本帧改按 method 应答/参数断言（§5.4）。

## 8. 流式事件与 ask 确认

### 8.1 `SessionUpdate` → `SessionEvent`

| ACP `session/update` | `SessionEvent.type` | `payload` |
|---|---|---|
| `agent_message_chunk`（text） | `token` | `{ subagent }`（现状） |
| `agent_thought_chunk` | `reasoning` | `{ subagent }` |
| `tool_call` | `tool-call` | `{ subagent, callId: toolCallId, input: rawInput, kind, status: 'pending' }` |
| `tool_call_update` | 终态（`completed` → ok:true；`failed` → ok:false）→ `tool-result`；中间态（`pending`/`in_progress`）不发 | `{ subagent, callId: toolCallId, ok }`——**用 `toolCallId` 配对**，不再 FIFO |
| `plan` / `plan_update` | `notice` | `{ subagent, kind: 'plan', entries }` |
| `usage_update` | `usage` | `{ subagent, turnTotal: used, contextSize: size, cost }`（child-panel 读 `turnTotal`） |
| `current_mode_update` / `config_option_update` / `available_commands_update` | 不发事件，刷新 `session.catalog` | — |
| 其余（`user_message_chunk`、`session_info_update`、`subagent_update`、`compaction_*`…） | 忽略 | — |

- 校订：`tool-call` 事件 `text` 必带（取 `title`/工具名，TUI/GUI 工具行标题消费）；`payload.input` 取 `rawInput`（缺则 `undefined`）；`tool_call_update` 用 `params.toolCallId` 配对（事件 `payload.callId`），终态 `status=completed → ok:true` / `failed → ok:false`，中间态（`pending`/`in_progress`）不发。
- 校订：`plan` → `notice`（`payload: { subagent, kind: 'plan', entries }`）与 §6.7 的脏树 notice 在 TUI ChildPanel 目前无 `notice` 分支（`src/tui/child-panel.ts`）——须补分支/渲染或换事件类型；GUI 侧 notice 经 `applyEvent` 落 chat 转录（`src/session/entry.ts:546`）。
- 事件仍经 `payload.subagent = label` + runner 盖 `externalAgent = 条目 id` 注入既有子智能体卡片 / TUI ChildPanel 通道；零新增前端通道、零写链（TUI notice 属既有通道补齐，见 §7.4）。

### 8.2 权限审批（`session/request_permission`）

- 用 agent 给出的 `params.options`（`[{ optionId, name, kind }]`，kind ∈ `allow_once` / `allow_always` / `reject_once` / `reject_always`）与 `params.toolCall`（`title`/`kind`/`status`/…）构造 `AskUserRequest`：
  - `question`: `External agent "<name>" requests permission` + `toolCall.title`（有则带）；
  - `options`: 逐项 `{ label: name }`（保持 agent 顺序）；`askedBy: { label }`（`AskUserRequest` 已有字段）；选项名可能重名，回包按 `options` 下标反查 `optionId`，不按 label 查表；
  - `multiple: false`。
- 回包：
  - 用户选中 → `{ outcome: { outcome: 'selected', optionId } }`（按 label 反查 optionId）；
  - `dismissed` / seam 异常 → `{ outcome: { outcome: 'cancelled' } }`；
  - `approval: 'allow'` → 自动选：优先 `allow_once`，无则 `allow_always`，无则首个非 reject；`deny` → 优先 `reject_once`，无则 `reject_always`，无则 `cancelled`；seam 缺席（headless）→ 按 `deny`。（校订：dev1 `acp.ts:149-151` 现 `allow` 取首个非 reject、`deny` 仅找 `reject_once`，需按此改。）
- `approval` 可经 `external_control.approval` 覆盖，缺省取 `spec.approval ?? 'ask'`。
- 会话终态/关闭后的迟到决议不写回（沿用 `ended` 闸）。

### 8.3 agent 向用户提问（`elicitation/create`）

- 能力：`initialize` 声明 `clientCapabilities.elicitation = { form: {}, url: {} }`（§5.3）；注册 `onRequest('elicitation/create')` handler（`CreateElicitationRequest` → `CreateElicitationResponse`）。
- 入参形状：`message` + 二选一 mode —— `form`：`requestedSchema { properties: { <字段>: { type, title?, description?, enum?/oneOf?, items? } }, required? }`（可带 `sessionId` / `toolCallId`）；`url`：`elicitationId` + `url`。
- **form 模式 → `AskUserSeam` 卡**（按 `properties` 声明顺序逐字段弹卡；`question` = `message` + 字段 `title` / `description`；`askedBy: { label }`）：

| 字段 schema | ask 卡映射 |
|---|---|
| `type: 'string'` + `enum`（或 `oneOf`） | options = 各枚举 label；>8 项置 `filterable: true`；仅 1 项直接取值不弹卡 |
| `type: 'string'` 无枚举 | 自由文本：按 `allowCustom` 形态（`options` + `customIndex`）收集 |
| `type: 'number'` / `'integer'` | 同自由文本；解析数字，非数字重问一次，再失败 → `decline` |
| `type: 'boolean'` | options `[Yes, No]` |
| `type: 'array'`（items 枚举） | `multiple: true`，options = 枚举项 |

- 回包：任一字段被 `dismissed` → 整单 `{ action: 'cancel' }`；全部答完 → `{ action: 'accept', content: { <字段名>: 值 } }`；字段超过 8 个 / 未支持类型（object、无 items 的 array 等）→ `{ action: 'decline' }`。
- 校订（ask 形态对齐）：`AskUserRequest` 由 `makeAskQuestionTool` 合成（`src/harness/tools/builtin.ts:1174-1194`）——工具层 options 2–8 项、`allowCustom` 时末项补 `Other…` 且 `customIndex = 原 options.length`；elicitation 自由文本/number 字段直接构造 seam 请求时按同形合成（至少 1 个可见选项 + `Other…` 自定义，或核对 TUI/GUI ask 渲染对 1 项/空 options 的假设）。`AskUserAnswer` 为 `selected`（`labels: string[]`）/ `custom`（`text`）/ `dismissed` 三态。`filterable` 仅 TUI 消费（`gui/src/connection-types.ts:63-71`），GUI ask 卡对 >8 项渲染长列表不做筛选，体验差异如实登记。
- **url 模式 → 单张 ask 卡**：`question` = `message` + 换行 + `url`；options = [`已完成`, `拒绝`]；选「已完成」→ `{ action: 'accept' }`，选「拒绝」/ dismissed → `{ action: 'decline' }`。记录 `elicitationId`；agent 发 `elicitation/complete` 通知时发一条 `notice` 事件（`payload: { subagent, elicitationId }`），不回复。
- **兜底**：`ask` 接缝缺席（headless 装配）→ `{ action: 'cancel' }`；会话 `cancel` / `close` / deadline 时挂起的 elicitation 回 `{ action: 'cancel' }`（沿用 `ended` 闸，迟到决议不写回）。
- 与 `ask_question` 的关系：外置 ACP agent 在自己的进程里跑，**不能调用 sunshinex 的 `ask_question` 工具**；它的「向用户提问」原生通道就是 `elicitation/create`（权限确认是 `session/request_permission`）。两者都经同一个 `AskUserSeam` 进 sunshinex 的问询卡通道（TUI/GUI 现有挂起卡渲染，`askedBy` 归因已有）。

## 9. 动态参数控制

### 9.1 catalog 来源与刷新

- `session/new` 响应：`modes { currentModeId, availableModes[{id,name}] }`、`configOptions[]`；
- `session/update`：`current_mode_update { currentModeId }`、`config_option_update { configOptions }`、`available_commands_update { availableCommands }`；
- 每次 `set_*` 响应的新 `configOptions` 也覆盖刷新；`catalog` 归一份对象（modes / configOptions / commands）。

### 9.2 `configure()` 映射

- `mode` → `session/set_mode { sessionId, modeId }`。
- `model` → 找 `configOptions` 中 `category === 'model'` 的项 → `session/set_config_option { sessionId, configId: 该项 id, value: modelId }`；无该类目时尝试 `session/set_model`（字符串方法 escape）；再不行 → `INVALID_ARG` 列可选值。
- `config`（任意 configId → value）：找 `configOptions` 中 `id === configId` 的项 → `set_config_option`；boolean 项发 `{ type: 'boolean', value }`，字符串项发 `{ value }`；未知 id → `INVALID_ARG`。
- 所有值先做目录校验（mode 在 `availableModes`；model 在模型项 options；config 值在对应 options 或 boolean 值类型）→ 不在目录 `INVALID_ARG` 带可选值清单（截断）。

### 9.3 审批策略切换

`external_control.approval` 只改 sunshinex 侧策略（存于 session 对象，覆盖 spec 默认），发给 agent 的协议不变。

## 10. GUI / serve / TUI

### 10.1 serve 端点（`src/serve/daemon.ts` 路由表，`{ method, path, auth, run }`）

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/session/:id/external-sessions` | 列表：`{ sessions: [{ key, specId, state, sessionId?, approval, catalog, capabilities, startedAt, lastActivityAt }] }` |
| `POST` | `/session/:id/external-sessions/op` | body `{ key, action: 'set' \| 'cancel' \| 'close' \| 'reopen', set?, approval? }`；`action: 'open'` 用户新建：`{ specId, prompt?, sessionOptions? }` → 返回 view；`action: 'prompt'`：`{ key, prompt }` 续轮 |

- 实现薄封装：调 `ExternalAgentRunner.control(...)`；事件经 §6.7 的会话事件 sink 注入该会话 onEvent 泵（`src/serve/session.ts:719` 装配的 `pump`，`payload.subagent = label`）。
- 接线前置（校订）：`externalRunner` 须为 Harness 字段（§6.7）且在 `SessionRuntime` 侧可寻址（现有 handler 薄层经 `sessionIo`，新 handler 沿同模式取会话运行时）；handler 不直接访问私有成员。
- `open` 自动生成 label（`ext-<specId>-<n>`）；同 label 已绑定另一档案的存活会话按 §6.4 冲突规则 `INVALID_ARG`。
- 与现有 `/session/:id/model`、`/session/:id/interrupt` 等同风格（`daemon.ts` L1236–1322 一带）。

### 10.2 GUI

- 子智能体行（`gui/src/tabs/InsightTabs.tsx`，`r.kind === 'subagent'`）对 external 行加控制条：状态点、mode 下拉（catalog.modes）、model 下拉（catalog 的 model 类 configOption）、Stop（`cancel`）。
- 子智能体页「新建外部会话」入口：选档案（`externalAgentsList()` 已有）→ 输入首条消息 → `open`。
- 类型镜像 `gui/src/connection-types.ts` + `gui/src/connection-api.ts`（`externalSessionsList` / `externalSessionOp` 两方法）。
- 设置页 `gui/src/settings/ExternalAgentsPane.tsx`：编辑弹窗加 `model` / `mode` / `config` 默认值字段（可选）；快速添加不再自动 `-2`（现 `quickAdd` 用 `nextId(presetId, entries)` 自动后缀，`ExternalAgentsPane.tsx:156-160`）；改措辞「档案 / 变体」。
- 图标：沿用 `presetIdOfCommand` 的 preset→logo 映射；`claude-acp` / `codex-acp` 复用 claude / codex 图标（或 simple-icons 的对应标）。校订：GUI 预设静态表 `gui/src/ext-agent-logos.ts`（`PRESET_LOGOS` / `PRESET_COMMANDS` + `assets/agents/*.svg`）目前只含七家，新增 13 家须逐项补 logo/命令对位/显示名；`gui/src/connection-types.ts:661` 的 entry/preset 类型镜像同步三键。

### 10.3 TUI

- 沿用 `src/tui/child-panel.ts` 对 `token` / `reasoning` / `tool-call` / `tool-result` / `usage` 的既有消费；本期不加 TUI 控制条。校订：child-panel 现无 `notice` 分支，`plan`→notice 与脏树保留提示须补分支或换事件映射（§7.4/§8.1）。

## 11. Orca 能力对照与预留口子

### 11.1 模块映射（`stablyai/orca` `src/main/acp/`）

| Orca 能力 | 本期 | 预留 / 以后 |
|---|---|---|
| `protocol/acp-session-runtime.ts`：`cancel` / `setMode` / `setModel` / `setConfigOption` / `steerSession` | ✅ `ExternalSession` 方法（`setModel` 经扩展探测） | `steerSession`（`session/steer`） |
| `options/*`（模型菜单、权限模式、option 写入） | ✅ catalog + `external_control.set` + GUI 卡片 | 复合 model/effort 变体族（`cursor-model-catalog` 类） |
| `requests/acp-structured-permission-handler.ts` + `acp-form-elicitation.ts` / `acp-url-elicitation.ts` | ✅ §8.2 权限映射 + §8.3 `elicitation/create`（form / url）→ ask 卡 | 复杂表单字段（object、嵌套）；`elicitation/complete` 的完整状态机 |
| `launch/acp-launch-registry.ts`（24 个 `*_LAUNCH_SPEC`） | 新增 13 家 ACP 预置（§4.2）+ `ExternalAgentPreset.env`（原 7 家不动） | 档案字段：`mcpServers`、`additionalDirectories`、`acpDialect` |
| `acp-dialects/*`（63 文件：update 归一、模型目录、子代理/后台任务、配额等） | `AcpDialect` 接口 + `generic` 实现 | 逐家方言注册（按档案指定 dialect 名） |
| `registry/acp-registry-catalog.ts`（`cdn.agentclientprotocol.com/…/registry.json`，2026-12-25 快照 46 个 agent） | **P5**：ACP Registry 安装器（读 registry.json → 本机 target → binary/npx/uvx + sha256 校验 → 装 `<dataDir>/external-agents/<id>/<version>/`）；`externalAgents[].registry = { id, version }` 新字段 | 自动更新检查；GPG/签名等更强校验 |
| `capabilities/acp-fork-support.ts` | ✅ 存 `capabilities`，`status` 暴露 | `session/fork`、`session/list`、历史回放（`history/*`） |
| `timeline/*`（35 文件：update 归一、子代理、后台任务） | §8.1 映射 + `toolCallId` 配对 | `subagent_update`、后台任务、上下文用量、标题（`session/set_title`） |
| `turns/*`（39 文件：steering、排队、settle） | 同会话运行中再 prompt → `INVALID_STATE` | 方言钩子 `promptSteers` / `steerCommand`（`session/steer`） |
| `protocol/acp-image-capability.ts` | 只发文本 content block | `promptCapabilities.image` 命中时把图片附件作为 content block |
| `session/new` 的 `mcpServers` | 传 `[]` | 把 sunshinex 的 MCP server 桥给外部 agent |
| `clientCapabilities.fs` / `terminal` | 不声明（§5.3） | `connection.ts` 的 capabilities builder 留位 |
| `text-task/*`、`shared-server/*`、warm sidecar | 不做 | — |

### 11.2 预留接口（只定形状，不给 settings 新键）

1. **`AcpDialect`**（`src/harness/external-agents/acp/dialect.ts`）：`{ id: 'generic', normalizeUpdate?(u), modelFamilies?, promptSteers?, ... }`；`dialects: Record<string, AcpDialect>` 只注册 `generic`。会话创建时取 `dialects[id] ?? generic`。配置键 `acpDialect` 等到有非 generic 方言再加。
2. **能力 builder**：`initialize` 的 `clientCapabilities` 由一处 `buildClientCapabilities()` 产出——本期产出 `{ elicitation: { form: {}, url: {} } }`，对应 `elicitation/create` handler（§8.3）；将来加 `fs` / `terminal` 时在此加声明并在 `client()` 上 `onRequest(...)` 注册 handler（SDK 的 `onRequest(method: '*', ...)` 也可作兜底）。
3. **`session/new` 请求对象**：`{ cwd, mcpServers: [], additionalDirectories?: [] }` —— 空字段先占位；MCP 桥接、附加目录直接填。
4. **能力快照**：`session.capabilities` 存 `initialize` 原样响应；本期只消费 `loadSession` / `sessionCapabilities.resume` / `sessionCapabilities.close`，其余字段原样保留给以后用。
5. **Registry 安装器（P5 做，非预留）**：`AcpRegistrySource`（读 `cdn.agentclientprotocol.com/registry/v1/latest/registry.json` → 按本机 target 选 `binary` / `npx` / `uvx` → sha256 校验 → 装 `<dataDir>/external-agents/<id>/<version>/`）；新 settings 字段 `externalAgents[].registry = { id, version }`（写面 / 解析 / GUI 同步加键）；GUI 设置页「从 ACP Registry 添加」入口列出 registry 里本机可用的 agent。安装器落地后，Registry 里 46 个 agent（2026-12-25 快照）中未做成预置的都可一键添加。
6. **steer**：`prompt` 在 `turn` 中 → `INVALID_STATE`；将来方言钩子（`promptSteers`）命中时改为同会话再发 `session/prompt`（不 cancel）。
7. **`session/options`（无会话预览）与 `session/list`**：`capabilities.sessionCapabilities` 有就存；本期不调用。

### 11.3 后续接更多 ACP 的三条路径

- 今天可用：自定义条目 `{ id, transport:'acp', command, args, dialect:'acp' }`，任意 ACP 兼容可执行文件。
- P5：ACP Registry 安装器（读 `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`，2026-12-25 快照 46 个 agent；未做成预置的走这里）。
- 方言：遇到某家 quirk 再加 `AcpDialect` 实现（Orca 的 `acp-dialects/` 为参照）。

## 12. 分期与验收

| 期 | 内容 | 验收 |
|---|---|---|
| **P0** 连接层替换 | `acp/connection.ts`（SDK 接入、`ndJsonStream`、能力声明、行过滤）、`acp/session.ts`（start/prompt）；修 `stopReason`、`toolCallId` 配对、`reasoning`、`session/prompt` 的 `prompt` 字段名；`zod@^4` 依赖 + `engines >=22.12`；`acp.test.ts` 夹具改按 method 应答/断言请求参数 | 预录帧 fixture：请求体断言 `prompt` 字段；乱序 `tool_call_update`（`toolCallId` 配对，非 FIFO）；`stopReason=cancelled`（带半截 reply）→ ABORTED；假 agent 发 `fs/read_text_file` 收 `-32601` 不挂；stderr 噪声行不进 SDK 流 |
| **P1** catalog + 动态参数 + ask | `session.catalog`；`configure()`（set_mode / set_config_option / 探测 set_model）；`sessionOptions`（五面，含 schedule 存档/seglog 与 graph 工厂 §7.2 落点）；`external_control` 工具（含 fork 派生点剔除 §7.3）；`elicitation/create` handler（§8.3）+ `clientCapabilities.elicitation`；`plan`→notice 与 TUI ChildPanel `notice` 分支（§7.4） | 假 agent 返回 modes/configOptions → `set` 后线上出现 `session/set_mode` / `session/set_config_option`；非法值 `INVALID_ARG`；无目录 `catalog:{}`；elicitation form 逐字段卡 / url 卡回包 `accept` / `decline` / `cancel` 正确（按 §8.3 合成形态）；TUI/GUI 均可见 plan/notice |
| **P2** 多轮 / 长驻 / 停止 | label 隐式续轮、`resume`（load/resume）、teammate 持会话、`cancel` → 宽限 → `close` 三级、`dispose()` 收尾（Harness 字段化 + TUI dispose 补口 + 在飞收口）、worktree 随会话（归属钩子 §6.7）、kept TTL/CAP、LRU、adopt `taskId` 后置别名、abort→cancel 语义 | 假 agent：两轮共用 sessionId；`task_stop` 先发 `session/cancel` 返回 `ABORTED`；宽限后 kill；`resume` 走 `session/load`；teammate 两任务同一会话；被 promote 的前台外部任务可按 taskId 控制；会话 teardown / TUI 退出后无孤儿进程 |
| **P3** 预置 | 13 家 ACP 预置（§4.2，含 `claude-acp` / `codex-acp`）+ `ExternalAgentPreset.env` 合并 + `probe` 注入展开后的 env 并走 `initialize`；CLI `external-agents` 三键/旗标与文档同步（§4.1、§5.1） | `POST /settings/external-agents/probe` 对已安装的预置（含带 env 的三家）返回 `ok`；`claude-acp` 或 `codex-acp` 真机 smoke 一轮 |
| **P4** GUI / serve | 子智能体卡片控制条、新建外部会话、设置页默认值字段、快速添加去自动 `-2`、`GET/POST /session/:id/external-sessions*`（handler 接会话运行时与事件 sink §10.1）、GUI 预设静态表补 13 家 | GUI 改 model 后下一轮生效；新建外部会话可用；卡片 Stop 触发 cancel；GUI 预设行显示正确 logos |
| **P5** ACP Registry 安装器 | `AcpRegistrySource`（registry.json → target → binary/npx/uvx → sha256 → 安装目录）、`externalAgents[].registry = { id, version }` 字段（`KNOWN_ENTRY_KEYS` / catalog patch / CLI 规格文件 / GUI 类型同步 §7.4）、GUI「从 ACP Registry 添加」 | 安装器能列出并安装 registry 中本机目标的 agent（如 `goose`、`kiro`、`cursor`）；装的条目能 probe → `ok` 并 spawn 一轮 |
| **P6+** 预留项 | 方言、steering、图像、fs/terminal、历史导入、`mcpServers` 桥接 | 接口已定，按需接 |

## 13. 测试与验收

| 域 | 文件 | 要点 |
|---|---|---|
| ACP 连接/会话 | `src/harness/external-agents/acp.test.ts`（扩，夹具改按 method 应答/断言请求体）/ 新 `acp-session.test.ts` | 预录帧：initialize→session/new（modes/configOptions）→prompt（`prompt` 字段断言，非 `content`）→update；`toolCallId` 乱序（非 FIFO）；`stopReason` 全值（`cancelled` 带半截 reply → ABORTED）；`session/cancel` 回包/宽限；-32601 兜底；stderr 行不进 SDK 流（不触发 -32700）；多轮复用 sessionId |
| 动态参数 | 新 `acp-configure.test.ts` | 目录校验；set_mode / set_config_option 帧；set_model 探测；bool option 的 `type`；非法值报错 |
| ask / elicitation | 新 `acp-elicitation.test.ts` | `initialize` 的 `clientCapabilities.elicitation`；form：枚举→options、string→自定义（按 ask 合成形态）、boolean→Yes/No、array→multiple、多字段逐卡；dismissed→cancel；url 卡 accept/decline；`elicitation/complete`→notice；headless→cancel；迟到决议不写回；重名选项按下标回包 |
| 预置 | `src/config/external-agents.test.ts` 扩 + probe 测试 | 13 家预置的合并/覆盖/`env` 预置字段与 entry 覆盖；probe 注入展开后的 env 命中 |
| runner | `src/harness/external-agents/runner.test.ts`（扩） | label 续轮；kept TTL/CAP/LRU（CAP 计全部存活、只淘汰 `ready`）；`validateResume` 三态对 ACP；跨档案冲突 `INVALID_ARG`；在飞 `activeKeys` 与存活 `sessions` 分账（并发帽只护在飞 turn）；`dispose()` 收尾（含在飞 turn 不悬挂）；adopt `taskId` 后置别名；既有断言翻转：`:429`（跨条目不拦→拦）、`:502`（acp+resumeArgs 拒）、`:215`（abort 即杀→cancel 宽限） |
| spawn / teammate 契约 | `subagent.spawn.test.ts` 扩、`teammate-spawn.test.ts` 扩 | `sessionOptions` 校验与透传；teammate 跨任务同一会话；停止级联（cancel 不拆会话）；worktree 会话级建/结算一次 |
| schedule 存档 | `schedule-tools` / `seglog` 相关测试扩 | `sessionOptions` 随 arm 落档、`reduceWakeScheduleRows` 解码、到点 `forkDispatch` 透传；旧档缺席合法 |
| `external_control` | 新工具测试 | 五 action 返回；INVALID_ARG/EXTERNAL 分支；未配置 externalAgents 时不注册；fork 派生面剔除 |
| serve / probe | `daemon.external-agents.test.ts` 扩 | 两端点、`open`/`prompt`/`set`/`cancel`；事件经会话 sink 注入；probe 命中预设（含 env） |
| GUI | `ExternalAgentsPane.test.tsx` 扩 + 子智能体卡片测试 + 预设静态表测试 | 默认值字段；快速添加不变 `-2`（行为改写同步旧断言）；控制条渲染与动作；13 家预设 logos/名称对位 |
| TUI / 事件面 | `child-panel` 相关测试扩 | `notice`（plan/脏树提示）在 ChildPanel 落说明行；`usage`/`reasoning` 延续既有消费 |

**既有测试翻转清单（校订）**：`src/harness/external-agents/runner.test.ts:429`（跨条目 resume 不拦）、`:502`（acp+resumeArgs 显式拒）、`:215`（abort 即杀）、`src/harness/external-agents/acp.test.ts:182`（abort 即杀）、`acp.test.ts` 全量按序固定 id 剧本（改按 method 应答/断言参数）与 `gui/src/settings/__tests__/ExternalAgentsPane.test.tsx` quickAdd `-2` 用例。这些是语义升级后的预期改写，不是回归。

**验收 = 真产物证据**：`pnpm build` + 全量测试 + selfcheck 全绿；arch-check R1–R5；一次真机 smoke（本机 `npx -y @agentclientprotocol/claude-agent-acp@0.119.2` 或 `codex-acp`），spawn 两轮同一会话、GUI 卡片改 model、Stop 三连截图/日志为证。

## 14. 风险与反例

1. **`modes` / `configOptions` 是 agent 可选声明**，`session/set_model` 不在 v1 稳定 schema——所有控制必须「先读目录 → 校验 → 写 → 不支持明说」；绝不能假设每家都有。
2. **`session/cancel` 是协作通知**，不是强杀：必须有宽限后 `killBackground` 的兜底。
3. **长驻会话 = 长驻进程**（Orca 文档经验值：每个并发 agent ≈ 300 MB）：`SESSION_CAP` / `TTL` 是硬需求；会话帽与并发帽分开计。
4. **`claude-acp` / `codex-acp` 是官方包装包**（分别依赖 `@anthropic-ai/claude-agent-sdk`、`@openai/codex`），非厂商原生；ACP v2 preview / v1 的协商与 `CLAUDE_AGENT_ACP_EXPERIMENTAL_V2=0` 需首跑实测；Windows 下 `npx` 走 Git Bash 需 smoke。
5. **SDK 引入带来 `zod@4` 运行时依赖**，`engines` 抬到 `>=22.12.0`；`require(esm)` 在 Node 22.12+ 才免 flag（实测 Node 24.11 可 require）。
6. **不再每任务新进程的 teammate**：上下文跨任务累积，但一个会话崩溃会同时影响多任务；靠 `dead → 重建` 与 `load` 能力兜底。
7. **`resume` 语义变多**：label 隐式续轮 + 显式 `resume` + `session/load` 三条路径并存；需在 `validateResume` 与工具描述里说清，避免模型误续。
8. **elicitation 表单与 ask 卡不一一对应**：sunshinex 问询卡是「一题 + 选项 + 可选自定义输入」的形态，不是任意 JSON Schema 表单。多字段/复杂类型只能逐字段弹卡或 `decline`（§8.3）；`ask_question` 工具本身还有 options 2–8 的约束（`src/harness/tools/builtin.ts:1174`），`AskUserRequest` 侧用 `filterable` 兜底（但 `filterable` 仅 TUI 消费，GUI 侧 >8 项为长列表——§8.3 校订）。
9. **13 家 npx 预置的 args 来自 Registry 快照**（如 `--acp` / `acp` / `exec --output-format acp-daemon`），参数随各家版本会变；P3 的 probe 逐一验证，失败的要在设置页可见（不让用户误以为预置可用）。
10. **probe 与真实启动环境不一致**（校订）：现状 probe 不注入 env（§1.2-9）；`claude-acp` / `auggie` / `droid` 的预置 env 若在 probe 不生效，会让「probe 通过但首跑行为不同」或「probe 失败但实际可用」；P3 必须同步做 preset env 合并 + probe env 注入。
11. **TUI notice 与事件 sink 是会话化返工高发点**（校订）：TUI ChildPanel 不处理 `notice`，而 plan/脏树提示按设计走 `notice`；`run` 之外的会话事件（`external_control`/GUI/elicitation）没有 sink 就无处可发——建议作为 P1/P2 的前置接线（§6.7/§7.4），不要留到 P4。
12. **abort/cancel 语义迁移有既有测试翻转**（校订）：`acp.test.ts:182`、`runner.test.ts:215` 现断言「abort 即 kill」，`runner.test.ts:429` / `:502` 断言 v1 的 resume 宽松口径；升级后全部按新语义改，计划里列清单避免误判为回归（§13）。
13. **前台转后台 adopt 路径缺 taskId**（校订）：`adoptForegroundRun` 的 run 在提交台账前已启动（未带 taskId），`taskId` 双键别名须后置绑定（§6.4），否则 promoted 任务按 taskId 控制/续轮落空。

## 15. 留给 builder 的决定

- `external_control` 的返回文本格式（JSON 字段顺序、截断长度 cap，照现有工具结果截断口径）。
- kept 会话 TTL 的检查实现（惰性清扫 vs 定时器；参照 `termination-config` 与 `tasks.reap` 先例）。
- `sessionOptions` 的 JSON schema 细节（是否 `additionalProperties:false`、各字段 enum 无从得知——值域来自会话目录，schema 只能查类型）。
- `external-sessions` 端点返回的字段裁剪与 GUI 轮询/推送方式（照现有 `config-changed` / `subagentRows` 先例选一）。
- 新测试夹具的 fake ACP agent 形态（扩展现有 `FakeAcpSandbox` 剧本式，还是独立录帧；校订：必须按 method 应答/记录请求体以校验 `prompt` 等参数）。
- README / MANUAL.md / REPO-MAP 的措辞与条目。
- worktree 归属二选一（§6.7：会话 `cwd`/`onClosed` 钩子 vs 新建前 `hasSession` 探活复用）——选定后写进实现注记。
- 会话事件 sink 的注入形态（runner 构造期 `onEvent` vs session 持有 `emit`）与 `external_control`/serve 两路共用口径（§6.7/§7.4）。
- TUI ChildPanel 对 `notice` 的呈现形态（补 `notice` 分支映射说明行，或为 plan/脏树提示定专门事件映射）。
- GUI ask 卡对 elicitation >8 项是否补筛选（现状 `filterable` 仅 TUI 消费，§8.3）。
