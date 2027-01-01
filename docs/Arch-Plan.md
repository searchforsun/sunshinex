# Sunshinex 架构设计与技术选型

> 本文档记录 Sunshinex 的目标架构、技术栈与核心能力现状，随实现同步维护。产品愿景与验收口径以 `docs/GOAL.md` 为单一权威；工程协作规范见根目录 `AGENTS.md`；阶段路线与进度见 `docs/ROADMAP.md`。

## 一、项目定位

Sunshinex 是个人开发者本机运行的通用 AI Agent：云端大模型负责推理，本地负责编排、执行、安全与记忆。北极星场景锁定复杂编码长任务（跨文件重构、测试闭环、多步工程）。

- 对标基线：Claude Code（交互形态与工程闭环）、OpenAI Codex（分层算力与工作台）、Hermes（模型无关与持久进化）
- 用户形态：本机安装运行、单人使用；会话与记忆数据本地，工作区可本地或远程（SSH）；IM 通道与远程暴露线为受控外联扩展
- 交互面：TUI 为第一入口（对标 Claude Code），CLI 承载执行面，GUI 已交付（对标 Codex 工作台，浏览器 + Electron 桌面壳双形态）；IM 通道（飞书/Telegram）与跨实例 Sunx 对等为外接入口（见 2.8）
- 分发：GitHub Release 附件直装为主，npm registry 正式发布为辅

## 二、系统架构

### 2.1 分层与装配

分层依赖方向：`graph → loop → harness → model / storage`。Graph 节点可嵌入 Loop 子流程，二者均运行在 Harness 底座之上。运行时装配收敛于 `src/runtime.ts`（buildHarness 单点 + buildDeps CLI 整形层），CLI/TUI/GUI 交互面只做参数解析与呈现、共用同一装配根。运行服务面独立成层：serve daemon（src/serve/）承载 GUI 控制面与常驻域件（调度/通道/Sunx/群域/PTY 中继），见 2.8。

### 2.2 上下文模型：单一基座 + fork

前缀缓存是产品第一要义（相邻请求 token 前缀命中率最大化）。一帧上下文自上而下：

```text
[稳定段]      身份/输出约定/工具清单/JSON 协议/工作目录/执行协议行  ← 逐字节冻结
[AGENTS.md] 全局 ~/.sunshinex/AGENTS.md → 项目 AGENTS.md            ← 会话级冻结快照
[技能清单]    name+description 索引（按名排序冻结）                  ← 模型经 skill 工具按需加载正文
[压缩块]      会话链前缀折叠摘要（checksum 门禁 → 模型六要素摘要，失败回退确定性 join → 重读最近文件重注入）← 唯一合法重写产物
[会话链]      任务指令行 + 全量执行轨迹 + 环境事实行(env)                       ← append-only，只在尾部变
[fork 尾追]   角色行 + 节点任务行 + 私有步骤                          ← 仅 graph 节点 / 子智能体
[技能块]      一次性注入置尾（loop 内部面）
```

会话开始装载 → 运行中动态改动一律尾追 → 轮次起点主动探测漂移并尾追差异；快照重写只发生在刷新点（构造 / /init / /new / 压缩成功）。完整不变量见 `docs/agents/PREFIX-CACHE.md`，设计原文见 `docs/superpowers/specs/2026-09-14-context-fork-design.md`。

### 2.3 Harness 运行时层（src/harness/）

- **项目感知**（perception.ts）：目录/依赖/AGENTS.md/Git 扫描
- **Reactor 最小闭环**（reactor.ts）：observe→think→act，缺省 400 步宽预算（`SUNSHINEX_MAX_STEPS` 可调）；token 硬顶缺省不设（`SUNSHINEX_MAX_TOKENS` 显式注入才生效——预算是兜底不是限制，子智能体同口径走 `SUNSHINEX_SUBAGENT_TOKEN_CAP` 独享值、不继承主链剩余）
- **统一工具面**（tools.ts / tools/）：builtin 内置族（exec/read/write/edit/grep/glob/webfetch/websearch/kb_search/skill/todo_write/memory_write/ask_question/worktree/load_subagent/load_agent_teams/exit_plan/report_artifacts）+ 智能体团队八件套（create_agent_team / create_agent_teammate / create_agent_team_task / update_agent_team_task / get_agent_team_board / send_agent_team_message / agent_team_task_wait / agent_team_task_stop）+ Sunx face 两件（dispatch_task/task_status，kind='sunx' 才注册）+ 调度三件（schedule_wakeup/schedule_task/create_scheduled_task，接缝缺席不注册）+ 后台任务另册 task_wait/task_stop，统一注册表 + 安全链；工具参数一律 JSON Schema 声明化（全量清单唯一登记于 `AGENTS.md §5`）
- **安全管控**（security/）：权限三态（deny/ask/allow）、SafetyChain、ProcessSandbox 子进程单点（exec shell 由 `resolveShell()` 跨平台解析）、凭据脱敏
- **记忆双轨**（memory/ + skills/）：程序性记忆 LearnedSkillStore（任务收口沉淀可复用技能，FIFO 上限）+ 陈述性记忆 auto memory（MEMORY.md 索引 + 记录文件 + log.jsonl 追加只增变更历史——OKF 四件套齐备；store 五写原语单点落账、摘要指纹粒度、失败旁路，提取挂 settle 单点、后台管线空闲消化、/memory 命令族管理；Wiki 层：记录可选 links/superseded_by、整理面随整理生成 topics/ 主题综述页（派生物），索引两段化=主题段+散条段，关联全部由后台整理承载、主链零负担）
- **技能体系**（skills.ts）：多级根装载（项目级五根 `.sunshinex` > `.agents` > `.claude` > `.codex` > `.cursor` > 全局级 `~/.sunshinex` > 学习级 `data/skills` > 插件链尾），标准形态 `{id}/SKILL.md`，清单冻结注入 + skill 工具按需加载正文；`disabledSkills` 语义键停用
- **子智能体**（subagent.ts）：SubagentRunner 单点承载 fork 组装/结论回写/预算源挂载/并发护栏；spawn 工具 + agent.md 目录注册制（两级=项目级 `.sunshinex/agents/` 就近遮蔽全局 `~/.sunshinex/agents/`；enabled:false 装配期剔除）；`external:<条目id>` 分流零 fork 直达外置 runner；同层并发上限 8（`SUBAGENT_CONCURRENCY_LIMIT`）；智能体团队目录 `.sunshinex/teams/{id}/team.md`（章程卡，两级遮蔽）经 load_agent_teams 装载，长驻执行由 taskboard 承载（teammate 常驻——外置成员为每任务独立外部进程，同走 ExternalAgentRunner；定向消息收件箱 inbox，板态五值 pending/running/success/failed/cancelled）
- **会话持久化**（session/journal.ts 会话档持久化单点，v3 段级行）：journal 逐事件落盘，崩溃丢失窗口收敛至在飞一个工具步；/resume、CLI `--continue` 恢复、/rewind 代码回退（write 影子快照）、/fork 不可变分档；账本可读面=listSessions 派生 sessions/INDEX.md + `<id>.transcript.md` 镜像（模型经 read 直读，jsonl 为逐字节权威）
- **MCP 客户端**（mcp/）：官方 SDK 接缝，stdio/http/sse 三传输，装配期 fail-fast 注册
- **插件治理层**（plugin-host.ts）：插件 = MCP server 与技能的可开关治理单元，两级装载 + 启用态合并、manifest JSON Schema 校验、guard 按 safety 三类驱动问线；内置 browser-use / computer-use 双形态（规范 `docs/PLUGIN-DEV.md`）
- **知识库**（knowledge/）：本地向量知识库，local-json 与 sqlite-vec 可插拔双后端——与记忆/账本分工：kb_search=语义检索，账本镜像=原文核对（context 协议行登记）

### 2.4 Loop 迭代层（src/loop/）

闭环引擎 + Agent/Check/Gate/Router 四类节点；`/goal` 验收修正环：目标整体为自由文本判据（模型判据，verdict 三值 met / not-yet / impossible）、可恢复错误分级重试 ≤3 次、impossible 即终局、预算耗尽 paused 可重跑续走；模板注册表为内部扩展点。终止参数收编 settings.json（maxSteps / maxLoopIterations / maxGraphNodes），兜底宽预算（400 步 / 200 轮 / 1000 节点步），墙钟时长仅作失控保底。

### 2.5 Graph 编排层（src/graph/）

DAG 拓扑引擎（环检测携带环路径）+ loop/agent/gate 三类节点 + 五节点软件工程流水线模板；角色代理经 makeRoleAgent 薄入口复用 SubagentRunner；节点私有 fork、终态一行结论/补丁行回写主链；gate 人工审批、错误局部化、预算跨层贯通。spawn/后台任务/graph 节点统一生命周期经委派投影（src/delegation，纯函数从 SessionEvent 流推导，TUI/GUI 同源）。

### 2.6 模型适配层（src/model/）

OpenAI 协议兼容适配器（内置 fetch 直连、流式/非流式双路），核心契约走模型原生 function calling；三档算力路由（small/medium/large）为用户级会话参数（`--tier`、`/model-tier`），请求级字段不进提示词；`/model` 为多源模型切换（settings `providers` 清单，`源/模型` 即选即切；providers 配置变更经 `ModelSwitcher.reload()` 原地换芯热生效）；reasoning_effort 七档思考强度（`--effort`、`/model-effort`）按端点能力阶梯降级探测；per-run 成本账本（ledger.ts）承载 usage 与缓存命中口径。

### 2.7 交互面

- **CLI**（src/cli/）：selfcheck / run / pipeline / serve / skills install / kb-index / plugins / agents / providers / mcp / settings 子命令 + 全局 flags（`--mode`、`--language`、`--tier`、`--effort`、`--continue`、`--worktree`、`--workdir`）；命令面统一化重设计（设计规格 `specs/2026-09-21-cli-tui-interaction-redesign.md`）
- **TUI**（src/tui/，已交付）：会话 REPL、Static 化历史 + 动态帧流式渲染、Markdown 全框线表格（对标 Claude Code）、plan/goal/子智能体面板、审批卡与统一选择器、斜杠命令族、状态栏（cache/ctx/turns/steps/tier/effort）、运行中中断与 steering 穿插提示词、worktree 隔离入口
- **GUI**（已交付）：React 前端（gui/ 工作区包，浏览器模式经 `serve` daemon）+ Electron 桌面壳（shell/ 工作区包，托盘/全局快捷键/安装包）；页签族覆盖对话/文件目录/Diff/终端（PTY 中继）/看板/DAG/Sunx 总览/计划/待办卡/Web 标签（内置浏览器 CDP facade + 元素拾取）/产物库/调度卡，组件选型唯一登记于 `docs/agents/GUI-STYLE.md`

### 2.8 运行服务层（src/serve/）

GUI daemon（HTTP+WS 控制面恒回环、静态资源、catalog 配置热载）之上承载常驻域件：

- **调度器引擎**（schedules/）：daemon 级定时任务（recurrence 周期解析 + executor 派发 + schedules.json 落 userConfigDir），指令落点三种=项目建席 / Sunx 会话 / 通道在座会话；GUI 调度卡/配置/运行记录三面板
- **IM 通道域**（channels/）：飞书·Telegram 适配器（mock 测试面）、绑定会话双向收发、settings `channels` 条目内联密钥、独立落 channelsDir 容器；扫码快建（quickcreate，飞书设备码流程，凭证过境落 settings）
- **远程暴露**（expose.ts）：手机远程访问——cloudflared 快速隧道 + 长期 token 鉴权（单消费槽：新消费端接管旧端下线；expose-state.json 落 daemonStateRoot）；GUI 手机扫码接入（连接门四步）+ 飞书快建入口
- **Sunx 域**（/sunx 路由 + sessionKind 'sunx'）：路由型编排会话——装配期 profile 化（编排章程提示词 + dispatch_task/task_status 分派白名单工具面），独立持久化域 `~/.sunshinex/sunx/<journalId>/data`；sunx-peers 跨实例对等投递
- **群域 fanout**（sunx-groups / groups-fanout）：群存储 + 房间折叠、群主消息向成员逐目标投递、群控制命令（/stop /clear /continue）

另有 PTY 中继（pty.ts，node-pty 宿主，GUI 终端页签）、bg-wake 唤醒（session/wake·timer·wake-host）、产物库页签消费 report_artifacts 收集面、retention/cache 清扫。

## 三、技术栈

- 底座：Node.js ≥ 22.12、TypeScript（strict）、pnpm（packageManager 钉版）、node:test（测试零框架依赖）
- 已引入依赖（用途/收敛边界/回退预案）唯一登记于 `docs/agents/DEPS-LEDGER.md` 依赖台账
- GUI 组件选型（已引入与规划选型分态登记）唯一登记于 `docs/agents/GUI-STYLE.md` 组件选型登记表
- 存储：本地 JSON 底座（src/storage/）；运行时数据（账本/记忆/学习技能/KB/会话日志/worktree/团队板）统一落 `~/.sunshinex/projects/<工作区>/data`；Sunx 编排会话独立域 `~/.sunshinex/sunx/<journalId>/data`，IM 通道落 channelsDir 独立容器，调度 jobs 落 userConfigDir/schedules.json
- 配置：settings.json 两级装载（全局 `~/.sunshinex/settings.json` + 项目级 `.sunshinex/settings.json`），语义键 + providers/通道条目内联密钥，JSONC 容忍；全局约定层 `~/.sunshinex/AGENTS.md` 对标 `~/.claude/CLAUDE.md`
- 平台：Windows / macOS / Linux 三平台可部署，LF 由 `.gitattributes` + `.editorconfig` 机器强制，CI 矩阵 ubuntu+windows × Node 22/24；机制细节见 `docs/agents/PLATFORM.md`
- 远程工作区（SSH）：任意多台远程主机上的项目目录以一等工作区进入项目分组与 Sunx 域——`ssh://<hostId>/<绝对路径>` root 形态（谓词单点 `src/config/root-scheme.ts`），ssh2 连接池 + 自部署纯 JS server bundle（模块根 `src/serve/remote/`，远程零网络监听），`SshBackend` 兑现 `ToolBackend` ssh 预留位（`src/harness/security/ssh-sandbox.ts`）；远程前提 = 可 ssh + 登录 shell PATH 有 node ≥ 22；daemon 回环绑定与 token 体系零变化。设计规格 `specs/2026-11-24-remote-workspace-ssh-design.md`

## 四、依赖引入与候选池

引入原则与评审标准见 `AGENTS.md §5`（解决真实问题、维护活跃、类型完善、许可证兼容、依赖面可控）。候选选型池（引入前逐项评审）：项目感知增强 tree-sitter / depcheck；执行后端 dockerode（已登记 GUI 可选增强）。ssh2（远程工作区线，spec 2026-11-24）已于 2026-12-05 评审转正——维护活跃、类型完善（@types/ssh2）、许可证 BSD-2，登记入 `docs/agents/DEPS-LEDGER.md` 依赖台账。存储 better-sqlite3 / keyv（node:sqlite 内置已承载 KB 存储）与向量匹配 chromadb（KB 已以 sqlite-vec/local-json 交付）候选失效，除名。

## 五、关键设计规格索引

历史规格与实施计划全量存档于 `docs/superpowers/specs/` 与 `docs/superpowers/plans/`，代表性设计：

| 主题 | 规格 |
|------|------|
| 统一运行时主链 | 2026-09-04-harness-unified-spine-design.md |
| 上下文单一基座 + fork | 2026-09-14-context-fork-design.md |
| 子智能体 | 2026-09-14-subagent-design.md |
| /goal 对齐 Claude Code | 2026-09-16-goal-claude-code-alignment-design.md |
| 模型驱动压缩 | 2026-09-16-model-compaction-design.md |
| auto memory / 记忆管线 | 2026-09-18-auto-memory-design.md、2026-09-19-memory-pipeline-learned-extraction-design.md |
| 全局配置 settings.json | 2026-09-19-global-settings-json-design.md |
| 提示词语言规范 | 2026-09-18-prompt-english-only-design.md |
| Worktree 隔离 | 2026-09-20-worktree-isolation-design.md |
| 交互重设计（CLI 判界 / 斜杠选择题化 / 文档拆分） | 2026-09-21-cli-tui-interaction-redesign.md |
| GUI v1 与桌面壳 | 2026-10-06-gui-v1-design.md、2026-10-08-shell-electron-design.md |
| 会话内核（kernel/段级 journal） | 2026-10-17-session-kernel-design.md |
| 插件治理 + browser/computer-use | 2026-10-26-plugin-system-browser-computer-use-design.md |
| 智能体团队 | 2026-11-01-agent-teams-tools-gui-design.md |
| 轮末产物卡与产物库 | 2026-11-12-turn-artifacts-design.md |
| Sunx 编排会话 | 2026-11-14-sunx-orchestrator-design.md |
| 定时任务 | 2026-11-20-scheduled-tasks-design.md |
| IM 通道 | 2026-11-21-channels-design.md |
| Sunx 群组 | 2026-11-26-sunx-groups-design.md |
| 远程暴露（手机远程访问） | 2026-11-29-remote-expose-design.md |
| 远程工作区（SSH） | 2026-11-24-remote-workspace-ssh-design.md |

会话持久化 + resume、rewind/fork 回溯、事件级落盘、思考强度 effort、终止参数 settings 化、模型侧原生 function calling 迁移等线的设计原文同见 `specs/` 对应日期文档。

## 六、核心风险与对策

| 风险 | 对策 |
|------|------|
| Loop 失控（无限循环 / token 超支） | 步数/轮次/节点宽预算 + token 预算 + 墙钟失控保底；超支 paused 不伪造完成 |
| 端点能力差异（function calling / effort / 缓存） | 核心契约零兼容（不支持即换端点）；effort 阶梯降级；前缀缓存以探针口径观测、缺口归端点侧 |
| 跨文件重构依赖漏改 | 模型判据 + 测试闭环 + /goal 修正环定向回修 |
| 误操作与越界写 | safePath / isWithin 路径判界单点 + 权限三态审批 + write 影子快照支撑 /rewind 回退 |
| 平台差异（shell / 路径 / 文件锁） | ProcessSandbox 与 resolveShell 单点收敛 + CI 双平台矩阵 + 平台差异登记（`docs/agents/PLATFORM.md`） |
| daemon 常驻面失控（调度风暴 / 通道消息洪峰 / PTY 句柄） | 调度 catch-up 显式触发口径 + 通道 allow 三态（first-user/list/all）+ PTY 生命周期 daemon 单点回收；远程暴露线缺省回环绑定 |
