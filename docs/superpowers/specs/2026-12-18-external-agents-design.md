# 外置智能体（external agents）设计

- 日期：2026-12-18
- 状态：设计定稿（用户逐节确认，含 GUI 布局两轮修订）；实施计划待 writing-plans 产出
- 关联：AGENTS.md §4（spawn 只在主链工具面）/ §5（工具参数声明化）/ §10（前缀缓存第一要义）/ §7（settings 结构化键族）；`src/harness/subagent.ts`（SubagentRunner 单点）；`src/taskboard/executors/external-cli.ts`（既有雏形）；`docs/superpowers/specs/2026-10-04-multi-agent-orchestration-design.md`（external-cli 执行体先例）

## 1. 背景与目标

Sunshinex 的 spawn 子智能体目前只能 fork 自身模型通道。业界（T3 Code / omegacode / ACP 生态）的主流做法是
「provider-neutral 控制面」：复用用户本机已安装、已登录的各编码智能体 CLI/协议端点，适配层归一事件与结果。
用户裁定（2026-12-18）：spawn 新增外置 agent 类型——设置页预置各家产品、简单配置后即可作为 spawn 参数触发
本机外部智能体，把外部 agent 当子智能体用。

**v1 必须覆盖七家**（用户点名）：codex、claude code、DeepSeek Harness（dsh）、Antigravity、Grok Build、
OpenCode、GLM Agent。

关键前提（三轮调研收敛建立）：

- 主链真正需要的只是最终结论（`Result<{ reply, tokens }>`），流式内容只服务 UI/可观测性，不进提示词链；
- CLI 不是唯一接入形态：Antigravity / Grok / GLM / dsh 只有 ACP（或以 ACP 为主），没有可靠 headless 打印模式；
- 登录态归外部 CLI 自管（T3 同律）：Sunshinex 不存凭据，只存命令路径/环境变量引用，配置继承本机 CLI 登录。

## 2. 方案裁定

**选定：方案 A——harness 内统一 `ExternalAgentRunner` + cli/acp 双传输适配器，spawn 契约加 `external` 参数；
全部子智能体面 v1 一并支持 external——spawn / dispatch_task / schedule_task 到点派发 / graph 节点 /
create_agent_teammate 长驻成员五面（用户 2026-12-18 两次扩面裁定，teammate 收窄形态见 §4.5）。**

- 配置：全局 `settings.json` 结构化键 `externalAgents`（`voiceModels` 同款：宽容解析+告警+preset 合并）；
- 生命周期全复用 spawn 既有面（后台两段式/插入让路/task_wait/task_stop/父中断级联/worktree）；
- **外置 agent 在一切子智能体面恒零主链 fork**：只收自包含简报，不注入会话快照/角色历史（用户裁定
  「不 fork 主 agent 上下文」）——分流发生在 fork 组装之前，结论按各面既有通道回写（spawn 工具观察 /
  任务日志 / graph 节点 reply / 板任务终态回写）；
- 主模型上下文恒收最终结论；翻译事件打 `payload.subagent` 进既有子智能体卡片通道（用户裁定「流式进 UI，
  结论进上下文」）；黑盒降级只有起止+结论。

否决备选（登记防重提）：

- **方案 B（泛化 taskboard `ExternalCliExecutor` 复用）**：板执行体按板任务语义建模——无前台阻塞形态、
  无主链事件流转发链路、abort 与 spawn 插入让路/父中断级联不匹配；spawn 是主链关注点不该耦合板域模型。
- **方案 C（每家包一层 MCP server，只加 mcp.json）**：包装层进程拉起/输出解析/登录态/超时中断一样要写
  （挪进 7 个包各自维护），且丢子智能体卡片语义、tokens 记账、deadline/abort 契约变弱。MCP 保留为
  「任意其他 agent」的兜底通道（PLUGIN-DEV 既有面），不作本特性主路径。
- **ACP 统一传输（全走 ACP）**：一套客户端覆盖全部，但 cc/codex 原生 headless CLI 更稳（usage/session
  形态完整），且每个都要多装一层 ACP 包装包。双传输才是 v1 最优。

## 3. 配置模型

### 3.1 落点与装载

新增结构化 settings 键 `externalAgents`，**只读全局档**（`~/.sunshinex/settings.json`），不读项目档
（防克隆仓库经项目 settings 注入任意本机命令，与 channels 全局豁免同裁定）。不进 `SEMANTIC_KEYS`
（结构化键族，与 voiceModels/providers/channels 同类）。

- `src/config/settings.ts`：`SettingsDoc` 加 `externalAgents?: unknown`，`parseSettingsFile` 识别该键；
- 新建 `src/config/external-agents.ts`：`parseExternalAgentsAll(raw, origin)` 宽容解析（形状坏跳条目不炸
  装载、逐条告警）+ `loadExternalAgents()` 读全局档返回 `{ entries, warnings }`。

### 3.2 条目形态与解析产物

```jsonc
{
  "externalAgents": [
    { "id": "codex", "preset": "codex" },
    { "id": "claude-code", "preset": "claude-code" },
    { "id": "dsh", "preset": "dsh" },
    // 多实例 = 同 preset 多条目（多账号/多端点/多档位），id 自由命名（2026-12-18 用户裁定改回多实例）
    { "id": "claude-work", "preset": "claude-code",
      "env": { "CLAUDE_CONFIG_DIR": "~/.claude-work" }, "description": "work account, separate config dir" },
    // 全自填兜底（任意其他 agent）
    { "id": "mycli", "transport": "cli", "command": "mycli", "args": ["--task", "{prompt}"], "dialect": "text" }
  ]
}
```

解析产物（runner 唯一消费形态，装配期冻结）：

```ts
interface ExternalAgentSpec {
  id: string;                 // spawn external 参数引用名；^[A-Za-z0-9][A-Za-z0-9_-]*$
  name: string;               // 卡片显示名（preset 缺省名 / 显式覆盖）
  description?: string;       // 一句话用途说明（模型侧实例选择依据，缺省注入仅 id+名，见 §8）
  transport: 'cli' | 'acp';
  command: string;            // 可执行文件，支持绝对路径（daemon PATH 与终端常不一致）
  args: string[];             // 模板，占位符 {prompt} {promptFile}；cwd 由 runner 传不进模板
  dialect: 'text' | 'claude-stream-json' | 'codex-jsonl' | 'acp';
  approval?: 'ask' | 'deny' | 'allow';  // ACP 审批策略，缺省 'ask'（仅 acp 传输消费，见 §5.4）
  resumeArgs?: string[];    // 续跑参数模板（§5.7）：{session} 占位替换为已登记 session id；缺席=该条目不可续跑
  env?: Record<string, string>;   // 值支持 "~" 展开 与 "$ENV:VAR" 引用（敏感值不落盘）
  loginHint?: string;         // 设置页登录提示（如 "claude auth login"）
  probeArgs?: string[];       // 探测参数（cli 缺省 ["--version"]；acp 用 initialize 握手）
  enabled: boolean;           // 缺省 true
}
```

### 3.3 preset 合并语义

七家预置 preset 为常量单点（`src/config/external-agents.ts` 内 `EXTERNAL_AGENT_PRESETS`——config 叶被
harness 消费，避免 config→harness 反向边；同 `ROLE_PRESETS` 形态装配期冻结）。
条目 = preset 缺省 + 用户逐键覆盖（command/args/env/dialect/name/loginHint/probeArgs）；`preset` 名不在
预置表 → 告警跳条目；`preset` 与全自填二选一（preset 在场时 transport/command 取 preset，显式覆盖仍可逐键改）。

**多实例规则（2026-12-18 用户裁定改回）**：同 `preset` 可配置多条目（多账号/多端点/多档位场景），`id` 自由
命名（词法同前）；写面同 id 重复 INVALID、解析面同名告警保首条。`description?: string` 一句话用途说明供
模型侧实例选择（§8）。`approval` 非法值告警归缺省 `'ask'`。

**prompt 投递约定（args 模板占位符语义）**：`{prompt}` = argv 投递（占位处替换并整体单引号转义）；
`{promptFile}` = 临时简报文件路径替换（`<dataDir>/tmp/external-<taskId>.md`，run 收束删除）；两者皆无
（cli 传输）= stdin 投递。acp 传输无占位符概念（简报走 session/prompt 原生）。

### 3.4 七家预设表（v1 冻结版）

| preset | transport | command | args 模板 | dialect | loginHint | prompt 投递 |
|---|---|---|---|---|---|---|
| `codex` | cli | `codex` | `exec --json -` | codex-jsonl | `codex login` | stdin（`-`） |
| `claude-code` | cli | `claude` | `-p --output-format stream-json --verbose` | claude-stream-json | `claude auth login` | stdin（`-p` 省略 prompt 参数） |
| `opencode` | cli | `opencode` | `run` | text（v1 兜底） | `opencode auth login` | argv `{prompt}`（Windows 32k 命令行限；真超限该条目切 ACP） |
| `dsh` | acp | `dsh` | `--profile acp` | acp | `dsh-acp login` 或 `DEEPSEEK_API_KEY` | session/prompt 原生 |
| `antigravity` | acp | `antigravity` | `acp --process-per-session` | acp | Google 登录（首次会话引导） | 原生 |
| `grok` | acp | `grok` | `acp` | acp | Grok 设置页登录 / env | 原生 |
| `glm` | acp | `glm-acp-agent` | （无参） | acp | GLM key | 原生 |

stdin 优先：Windows 单条命令行上限 32k 字符，spawn 简报要求自包含可能很长，argv 拼长简报会碎。

**续跑能力（2026-12-19 用户裁定 steer+续跑进 v1；旗标 2026-12-19 核实）**：`resumeArgs` 为续跑时的
**完整 args 模板**（与 args 同约定：`{session}` 占位替换为已登记 session id，无占位符则 stdin 投递）。
预置缺省——claude-code: `['-p', '--resume', '{session}', '--output-format', 'stream-json', '--verbose']`
（session id 自 stream-json result 行 `session_id`）；codex: `['exec', 'resume', '{session}', '--json', '-']`
（thread id 自 `thread.started` 的 `thread_id`；已知坑登记：codex resume 对不存在 id 静默新开线程
（openai/codex#17302）、恒需 prompt/stdin（#24016）——后者我们恒满足，前者属端点侧行为透传）；
opencode（text 方言）与 acp 条目缺省不给 resumeArgs=不可续跑；Custom 条目按需自填。

### 3.5 校验/告警口径（voiceModels 同律）

`id` 缺失跳条目；`id` 坏词法告警跳过；同名重复保首条；`transport`/`dialect` 非法值告警归缺省；无 preset 且
无 command 跳条目；`enabled` 非布尔告警归 true；`approval` 非法值告警归 `'ask'`。

**生效时机（2026-12-18 用户裁定「下个轮次生效」）**：装配期快照只承担工具 description 注入（tools 数组
整场冻结不可破）；**条目决议（validate/resolve）实时读盘**（spawn 非热路径，配置文件小，IO 可忽略）——
配置变更后下一个 spawn 调用即按新清单决议；**漂移经 DriftDetector 第八基线**轮次边界尾追告知（模型知道
清单变了）。与技能同构：清单快照冻结 + 差异尾追 + 执行面现读。

### 3.6 安全姿态（用户确认）

预置 args 保持各家自身缺省安全档（codex exec 沙箱档、claude -p 权限默认、ACP 会话默认 mode）；**放权 flag
（`--full-auto` / `--dangerously-skip-permissions` 类）不进预置**，由用户在自己条目 args 里显式追加。

## 4. 全子智能体面契约扩展

统一校验归一单点在 `SubagentSpawnInput`（normalize/validate），四个面共用同一校验、同一 Runner 分流：

### 4.1 spawn 工具（主链）

- `src/types.ts` `SubagentSpawnInput` 加 `external?: string`（配置条目 id 引用）；
- `makeSpawnTool` schema 加 `external: { type: ['string','null'] }` 进 `required`；描述明确「external 运行
  本机已配置的外部 CLI agent，只收 prompt 简报，无会话快照」；
- `normalizeSpawnInput` 归一 `external` 的 null/"null" 字面量（三道幂等防御既有模式随行）。

### 4.2 dispatch_task / schedule_task 到点派发（sunx）

- `forkDispatch`（dispatch 与 schedule 到点派发的共用执行单点）输入加 `external?: string`，穿参至
  `spawnBackground`（clean 通道语义不变）；工具回执与唤醒回流路径零变化；
- `makeDispatchTool` schema 加 `external` 进 `required`（null=内置 fork 派发）；`schedule-tools` 的
  taskSpec 存储面加同名字段，到点 fire 原样穿参；
- external 在场时 `spec`/`prompt` 即外部简报（clean 恒成立，与外部零快照天然同构）。

### 4.3 graph 节点

- 图模板节点定义加可选 `external` 字段（节点级声明执行体）：该节点运行时走
  `runner.runSubagent({ external, prompt: 任务行, label })` 分流，**零 fork 组装**（不建种子历史，
  只注入节点任务行简报），结论回 `GraphNodeOutput.reply`，节点状态机（pass/failed/错误局部化）零变化；
- 内置 `makeRoleAgent` 四预设保持 agent_id 形态不变；external 节点经模板 DSL 显式声明（不加全局开关）。

### 4.5 create_agent_teammate（长驻成员，收窄形态）

- `create_agent_teammate` schema 加可选 `external` 参数（外部 agent id）：在场时挂**外部成员**——
  claim 循环/单飞 worker/指派队列/`runTask`/markClaimed/台账登记/delegation 事件/`task_wait` 可等/
  `agent_team_task_stop`（abort → runner 杀进程树）/restore（claim 循环重挂，无上下文需恢复）全套照旧，
  仅 `Teammate.execute` 单点分支：逐任务 Reactor fork 换成 `ExternalAgentRunner.run`（task title+spec
  即简报，cwd=活动根，deadline=板任务预算，事件打 `payload.subagent=成员名` 走既有 ChildPanel 通道），
  终态强制回写板与 Reactor 路径同收口；
- **上下文形态（v1）**：每任务一个独立外部进程、spec 自包含——同进程多轮会话不是 v1 语义；成员跨任务
  连续性靠工作区文件产出与任务简报承载（板语义天然如此）；真正的外部会话续跑（cc `--resume` / ACP
  session 复用）与 `external+resume` 同批留 v2；
- **交互收窄（用户裁定「去掉相互交流」）**：外部成员不挂收件箱（零 drainInbox）、不参与
  `send_agent_team_message`——对它定向发消息 → `INVALID_ARG`（文案引导走板任务/规格）；leader↔成员
  沟通 = 板任务 spec 与结论回写；
- `prompt`/`agent_id` 框定在外部成员可省（外部进程无角色框定消费面，简报即上下文）；`name`/`teamId`
  必传不变；
- agent.md frontmatter 的 `executor: external-cli` 字段现状运行时未消费，v1 声明走工具参数单点，
  frontmatter 面本轮不动。

### 4.6 校验新规（五面同律，`validateSpawnInput` 单点）

- `external` + `agent_id` 同传**合法**（2026-12-18 放宽裁定）：agent_id 的角色框定拼接为简报首行
  （`resolveSpawnSpec` 既有 roleLine，external 分流 prompt = `roleLine + '\n\n' + taskLine`）——
  「让 codex 以 reviewer 框定跑」零成本可用；
- `external` + `resume` **合法**（2026-12-19 用户裁定续跑进 v1，机制 §5.7）：resume 键=同会话内已终态
  外部运行的 label 或后台任务 id；目标在飞 → `INVALID_STATE`；未知名或该实例无 resumeArgs →
  `INVALID_ARG`（未知名列可续跑键清单，无 resumeArgs 明示 'this external agent does not support
  resume'）；
- `external` 不在已启用配置 → `INVALID_ARG` 并列可用 id 清单；
- `prompt`（或 spec/taskLine）必传（外部进程拿不到快照，简报即全部上下文）；
- fork 子面派生零变化（spawn 本就被剔除）。

## 5. 运行时：ExternalAgentRunner

### 5.1 分流点与生命周期复用

Runner 每 harness 一实例（**恒构造**——条目决议实时读盘，装配期零条目也照常工作）、五面共用（并发帽全局
生效）。分流在 `SubagentRunner.runSubagent` 内、
**fork 组装之前**（`resolveSpawnSpec` 之后）：`input.external` 在场 → `ExternalAgentRunner.run(...)`，
返回 `Result<{ reply, tokens }>` 原路返回——种子历史/会话快照/角色行组装整体跳过（外置恒零 fork）。
复用矩阵：

| 既有机制 | 外部 agent 获得的语义 |
|---|---|
| `spawnBackground` 两段式 | 后台 spawn、结论落任务日志、`task_wait` 等待 |
| 前台插入让路 `adoptForegroundRun` | 用户插消息 → 转后台续跑不杀 |
| `task_stop` / 父中断级联 | abort signal → runner 杀进程树 |
| worktree 隔离 | 树建好后 cwd 传给外部进程 |
| 插入发送让路门（PromoteGate） | 与 fork 同款 |
| 台账 | spawn 层统一登账（kind:'subagent'）；runner **不二次登账**（区别于 taskboard 执行体自登——那边是板分支不带 ledgerId 的特例） |

预算语义：deadline 是唯一硬闸（`budget.deadlineAt`）；token 硬顶对外部进程不可强制，方言带 usage 就记账、
不带就 0（诚实记账，不估算）。并发帽独立于 fork 的 8：缺省 **10**，env 槽 `SUNSHINEX_EXTERNAL_CONCURRENT`
可调（termination-config 同款 env 解析单点；2026-12-18 用户裁定「默认 10，可以配置」——外部进程是本机
资源，帽防失控非限能力）。

### 5.2 模块布局（`src/harness/external-agents/`）

```text
runner.ts      # run(req:{id,label,prompt,cwd,deadlineAt,signal,onEvent}) → Result；并发信号量；deadline/abort 竞速
transports/
  cli.ts       # 拉起 + stdin/promptFile 投递 + 行缓冲喂 dialect 解析器
  acp.ts       # 最小 ACP 客户端（JSON-RPC over stdio）
dialects.ts    # 纯函数行解析：claude-stream-json / codex-jsonl / text 兜底
semaphore.ts   # 并发信号量单点（taskboard 同款语义，收编时改引）
```

关键基建改动（`ProcessSandbox` 单文件内，平台分支纪律不破）：

- `execBackground` 加可选 `opts.input?: string`——写完 stdin 即 end（codex `-` / claude `-p` 投递）；
- 新增可选 `execInteractive`（stdio 三管道，返回 `{ pid, stdin }`）——ACP 双向 JSON-RPC 需要持续写 stdin，
  现有 execBackground 的 `stdin:'ignore'` 装不下；`ToolBackend` 接口加同名可选成员，`SshBackend` 缺席 →
  ssh:// root 上 external spawn 明确 `NOT_SUPPORTED`；
- `shellQuote` 从 taskboard/executors/external-cli.ts **抽中性叶单点**（`src/shellquote.ts`），external-agents
  与 taskboard 同引（一行 import 改动，行为零变化）；
- 同理 `dialects.ts` 的 claude-stream-json 翻译纯函数**从 external-cli.ts 抽出公共**，taskboard 改调公共函数
  （既有 `external-cli.test.ts` 断言不动，作为回归锚；taskboard 收编到新 runner 另批）。

promptFile 占位符：写 `<dataDir>/tmp/external-<taskId>.md`，run 收束删除；供不支持 stdin 的自定义 CLI 用。

### 5.3 CLI 传输语义

命令拼装（quote 单点）→ stdin/argv/promptFile 投递 → stdout/stderr 混流行缓冲 → dialect 解析：

- `claude-stream-json` / `codex-jsonl`：逐行翻译 token/tool-call 事件转发；`result` 行取正文与 usage；
- `text`：缓冲全量 stdout（cap 512KB 截尾），exit 0 = reply，**不发 token 事件**（非 agent CLI 的输出中间段
  无意义）；
- 解析失败行忽略（黑盒韧性先例）；stderr 文本进任务日志尾部 capped，失败时并入错误消息。

### 5.4 ACP 传输语义

`initialize`（协议协商，不支持则报协议版本错）→ `session/new`（带 cwd）→ `session/prompt`（简报）→ 消费
`session/update`：agentMessage delta → token 事件、tool_call → tool-call 事件（自增 callId FIFO 配对
tool_call_update → tool-result），其余 update 类型忽略 → prompt 请求响应（stopReason）即终态，**最终 reply =
该轮 agentMessage 文本聚合**。

- **审批（per 条目 `approval`，缺省 `'ask'`——2026-12-18 用户裁定「与主 agent 选择性适配，缺省 ask」）**：
  `session/request_permission` 到达时按策略处置——`ask` = 经 ask 缝（`AskUserSeam`，runner 构造注入，
  harness 装配透传既有 `opts.ask`；后台/teammate 场景与 fork 子面 ask 路由同构）弹主对话审批卡，
  用户点批/拒（批 → 选第一个非 reject 选项，拒/放弃 → 选 `reject_once` 选项）；`deny` = 直接回
  `reject_once` + 任务日志注记；`allow` = 自动选第一个非 reject 选项（无人值守场景自担）。ask 缝缺席
  （headless 装配）按 `deny` 兜底。CLI 传输不受此键影响（权限由各家自身 flag/配置管）。
- usage 字段 ACP 不保证 → tokens 记 0。

### 5.5 事件面与前缀缓存

翻译事件全部打 `payload.subagent = label` → GUI 子智能体卡片 / TUI / 任务日志既有通道，零前端改动。
**零写链**（不进提示词、不进 session 链）——外部过程与内部 fork 子代私有步骤同法，主链前缀缓存零影响。

### 5.6 错误与终态口径

- 命令不在/拉起失败 → `fail('EXTERNAL', 'external agent "x" unavailable: <cause>; login hint: ...')`；
- exit 0 但无正文 → `fail('EXTERNAL', '... finished without a reply')`（宁可明确失败不给空成功）；
- exit 非 0 → failed，正文有则带出（部分产出可读）；
- deadline 超时 → killBackground 进程树收割 + failed + 已累计 tokens。

### 5.7 外部会话续跑（resume，2026-12-19 用户裁定进 v1）

- **session id 捕获**（dialects 层，`DialectState.sessionId`）：claude-stream-json 自 result 行
  `session_id`；codex-jsonl 自 `thread.started` 的 `thread_id`；text/acp 不产出。
- **登记**：runner 内 `resumeSessions` 双键同映（label + 后台任务 id → `{ specId, sessionId }`），
  仅 ok 终态登记；帽 32 FIFO 淘汰（对齐内部 `RESUME_HISTORY_CAP` 语义）。
- **续跑路径**：`run(req)` 带 `resume?: string` → 查登记（在飞 → `INVALID_STATE`；未知名 →
  `INVALID_ARG` 带键清单；命中但当前 spec 无 `resumeArgs` → `INVALID_ARG` 明示不支持）→
  args 取 `resumeArgs` 模板（`{session}` → sessionId）→ prompt 走既有投递约定（stdin/argv/promptFile）
  作为**下一轮指令**。跨进程会话由外部 CLI 自身持久化承载（`--resume` / `exec resume`）。
- **五面通行**：spawn / dispatch_task / schedule_task / graph 节点经既有 `resume` 参数直接生效
  （validate 放行 + 分流透传）；teammate 面不适用（每任务独立简报语义不变）。

### 5.8 续指（steer，组合式语义 + v2 真流式登记）

- **组合式续指（v1 现行）**：外部运行中用户插入消息 → 前台 spawn 走既有 PromoteGate 转后台续跑
  （进程不杀），插入内容进主链；模型在轮边界看到插入内容后，可对同 label/任务 id 发起 **resume 续跑**，
  把用户意图作为下一轮简报送达外部 agent——「中途改指令」= 让路 + 续跑两段组合，零新传输机制。
- **真流式 steer（v2 登记）**：运行中直接向外部进程注入指令仅 claude-code 可行
  （`--input-format stream-json` 常开 stdin、用户消息 JSONL 帧）；ACP v1 协议无 turn/steer、
  codex exec 无中途注入口——登记为 preset capability `steerable` 传输增强，本轮不实施。
- 外部 agent 运行期不接收 Sunshinex 链尾 steer 行（那些行是主链模型面的）；其「收到用户意图」的唯一
  v1 通道即 resume 续跑简报。

## 6. 设置页 GUI（用户多轮修订定稿；2026-12-19 截图评审七改定稿）

**一行一 agent 横卡**（回归 `ul.sx-rc-list` 单列，卡内横排；不用多列小卡网格）：

- 左：产品 logo（**40px**，pane 级 `sx-rc-icon` 放大覆写，固定列宽防对齐抖动）；
- 中：第一行「产品名 · id」；**第二行内联详情**（无「详情」折叠钮）：description 一句 + 核心命令
  （`command args` 单行省略，hover title 全文）+ probe 状态点；probe 失败态该行换成 loginHint 一句
  （`sx-error-banner` 风格，如 `Run: claude auth login`）；
- 右：**动作图标（Test/Edit/Delete）+ enabled 开关置卡头最右**（照语音模型/模型卡同款结构——图标紧邻开关）；
- 卡高约 64–72px，视觉令牌全沿用现卡（`--surface-elevated`/边框/圆角/开关）。

**保存回执**：无回执行（2026-12-19 用户裁定删除「下个轮次生效」句；生效机制=DriftDetector 尾追告知不变）。

**原始产品图标**：官方原标——codex=openai、**claude-code=Claude 放射星**（simple-icons `claude`）、
opencode=官方、dsh=deepseek、**antigravity=四角星 ✦**（官方形，simple-icons 无则手绘）、**grok=Grok
黑洞涡**（simple-icons `grok`，无则手绘近似）、**glm=大写 Z**（Z.ai 标，手绘）；文件落
`gui/src/assets/agents/<preset>.svg`，custom 条目兜底 lucide `Bot`；装饰位 `aria-hidden`；icon ≥14px
铁律满足（icon-min.test 锚）。

**编辑弹窗**（EditorModal 同款）：preset 下拉 → id（编辑态锁定）→ name → description → command →
args（多行每行一个）→ **env 键值行（键/值两输入框等宽；值掩码不回显明文敏感面照 providers）**→
**审批 Select（选项 i18n 双语：询问 ask / 拒绝 deny / 允许 allow）**→ **dialect Select（仅 custom
条目显示，四值闭集，普通字段位）**；**高级折叠退役**（2026-12-19 用户裁定：probeArgs 字段从 GUI
退役——配置键保留供手编，探测恒用 `--version` 缺省）；字段只带 placeholder 示例，零字段说明文案。

**页面骨架**：工具栏 = 搜索 + **快速添加行**（七家 logo 一字排开，点一下即建 `{id: presetId, preset}`——
id 已存在自动后缀 `-2` 递进；全自填退居 Custom 入口）+ New。空态 EmptyState 一句话 + 快速添加行。
挂载链：`settings-groups.ts` Agents 组追加 `{ id: 'external-agents', title: { en: 'External agents',
zh: '外置智能体' } }`（agents 之后）→ SettingsShell/App 路由 + connection.ts 三方法 + i18n 词条 +
config-changed refreshTick 重拉。

## 7. serve HTTP 面

- `GET /settings`（config-handlers.ts）回执增 `externalAgents: { entries, presets, warnings }`——读面恒全局档，
  presets 带七家预置缺省（GUI 新建条目预填）；
- 新建 `src/serve/config-handlers.external-agents.ts`（照 `config-handlers.voice-models.ts` 全同款）：
  - `PUT /settings/external-agents/op`：`add | update | remove | enable | disable`，**只写全局档** settings.json
    的 `externalAgents` 键（结构化写管线：读原文 → 注释 409 引流 raw 面 → 改键 → 原子写）；
  - `POST /settings/external-agents/probe`：按条目探测。cli = 跑 `<command> --version` 解析版本；acp = 只做
    `initialize` 握手，**不开 session、不跑 prompt**（被动健康检查纪律）。实判状态闭集
    `ok | not_installed | handshake_failed | error` + detail（登录态不预判——运行时报错 + loginHint 呈现；
    `auth_required` 枚举保留，仅 acp 显式 authRequired 标志才返回）。设置页「测试」钮与 loginHint 配套。

## 8. 模型侧可见性与生效时机（前缀缓存纪律内）

**装配期注入**：spawn 工具 description 追加已启用实例清单，每实例一行（多实例下模型须能分辨并选择）：

```text
Configured external agents — pick one per task via the external parameter:
- codex (Codex)
- claude-work (Claude Code): work account, separate config dir
- dsh (DeepSeek Harness)
```

行格式 = `- <id> (<name>)` +（`description` 在场时）`: <description>`；**按 id 字母序**（装配期确定性，
字节冻结）；工具清单是请求级字段、会话内冻结（tools 数组整场冻结不变量）。

**轮次边界漂移尾追（2026-12-18 用户裁定「下个轮次生效」）**：外部 agent 清单入 DriftDetector 第八基线
（sig = 已启用条目 `id(name):description` 排序 join）——轮次边界探测比对，磁盘现值与基线不一致即尾追
英文说明行（`sigDiffNotices('[external agents]', …, 'spawn with the external parameter')` 同族；基线随
比对前进，同一变更只告知一次），append-only 链尾合法、读者后到者优先；执行面条目决议实时读盘（§3.5）。
净效果：**配置保存 → 下个轮次模型见增量行、spawn 决议即按新清单**。禁时间戳等动态源照 R3 纪律。

## 9. v1 边界清单（冻结）

1. 配置只落全局档；同 preset 可多条目（多实例，id 自由命名；写面同 id INVALID / 解析面保首条告警）；
2. `external+resume` 合法（§5.7：登记双键、在飞 INVALID_STATE、无 resumeArgs 明示不支持）；
   `external+agent_id` 合法（框定拼简报首行，§4.6）；真流式 steer 登记 v2（§5.8）；
3. spawn / dispatch_task / schedule_task 到点派发 / graph 节点 / create_agent_teammate 五面 v1 全支持
   external；外部成员为收窄形态（§4.5：每任务独立进程、无收件箱、不参与成员互发消息、会话续跑 v2）；
4. ACP 审批 per 条目 `approval`（缺省 ask 路由主对话审批卡，§5.4）；CLI 面权限归各家自身 flag；
5. 并发帽缺省 10，`SUNSHINEX_EXTERNAL_CONCURRENT` 可调；
6. taskboard `ExternalCliExecutor` 行为不动（仅抽 shellQuote/dialect 公共单点，既有测试作回归锚；收编另批）；
7. ssh:// root 一律 NOT_SUPPORTED；
8. tokens 诚实记账（无 usage = 0）；
9. 模型入口仅上述五面工具面，UI 不旁路直发；
10. Windows 经 Git Bash shell 决议 + taskkill 树收割（既有 killBackground 承载）。

## 10. 测试与验收

| 域 | 文件 | 要点 |
|---|---|---|
| 配置解析 | `src/config/external-agents.test.ts` | preset 合并/覆盖/告警/跳条目/`~`与`$ENV:`展开（voiceModels.test 同款） |
| 方言纯函数 | `src/harness/external-agents/dialects.test.ts` | 真录 claude stream-json / codex exec --json fixture 逐行翻译、撕裂行、坏行忽略、usage 抽取 |
| runner | `.../runner.test.ts` | fake sandbox（external-cli.test FakeSandbox 同款）：前后台、abort、deadline 竞速、并发帽 2、stdin input 断言 |
| ACP 客户端 | `.../acp.test.ts` | 预录 initialize/session/update 帧驱动：握手、审批 deny 回包、stopReason 终态、正文聚合 |
| spawn 契约 | `subagent.spawn.test.ts` 扩 | 新校验规则全分支；相邻帧前缀稳定用例（会话内冻结断言） |
| 外部续跑 | `dialects.test.ts` / `runner.test.ts` 扩（Task 14） | sessionId 捕获（claude result 行/codex thread.started）；resume 双键登记+32 FIFO；续跑命令 {session} 替换；在飞 INVALID_STATE / 未知名 INVALID_ARG 列清单 / 无 resumeArgs 明示；text/acp 拒绝 |
| steer 组合语义 | `subagent.spawn.test.ts` 扩（Task 14） | external+resume 五面放行（validate 逆转原拒绝）；让路转后台既有用例回归 |
| dispatch/schedule/graph 面 | `subagent.delegation.test.ts` / `schedule-tools.test.ts` / graph 面测试扩 | forkDispatch external 穿参到 spawnBackground、schedule taskSpec 存取回放、graph external 节点零 fork（种子历史缺席断言）+ 结论回节点 reply |
| 外部 teammate | `teammate-spawn.test.ts` 扩 | execute 分支：外部成员认领→runner.run（task spec 简报断言）→终态回板；无收件箱/定向消息 INVALID_ARG；abort→进程杀+cancelled；restore 重挂 claim 循环 |
| serve | `daemon.external-agents.test.ts` | op 五值写面（注释 409/原子写）、probe 状态闭集（fake 子进程） |
| GUI | `ExternalAgentsPane.test.tsx` | 增删改/开关/探测/预填 |
| 门禁 | — | `pnpm build` + 全量 + selfcheck；arch-check R1–R5（新文件动态源零泄漏 R3 + 提示词英文单语）；MANUAL.md 配置示例 + REPO-MAP 登记新目录 |

验收 = 运行真产物证据：build/test/selfcheck 全绿之外，附一次真机 smoke（本机已装任一外部 CLI，spawn external
前后台各一轮，GUI 卡片事件流与结论回写截图/日志为证）。
