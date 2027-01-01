# Sunshinex 开发路线图（Roadmap）

> 本文档从全局视角规划 Sunshinex 从骨架到 v1.0 的完整落地路径（原定 6 阶段 28 周；实况：2026-09 开工，2026-11-29 发布 v0.8.0，2026-12-11 发布 v1.0.0，阶段一至五全交付，阶段六余项见阶段六节）。
> 依据：目标形态定稿（docs/GOAL.md，单一权威）＋《Sunshinex 架构设计与技术选型》（docs/Arch-Plan.md）。设计原文存档于 docs/superpowers/specs/、plans/、reports/。
> 每个阶段以「可交付 + 可自检」为验收原则，阶段未通过自检不得进入下一阶段。

## 1. 总览

- **总目标**：交付 v1.0 个人开发者版（TUI 第一入口 + CLI 执行面 + Electron 桌面端），完整落地 Harness / Loop / Graph 三层范式。
- **总周期**：28 周，6 个阶段。
- **交付形态**：GitHub Release 附件直装 + npm 全局包（CLI 与交互式 TUI）+ 桌面端安装包（Windows / macOS / Linux）。
- **核心原则**：按层迭代，先 Harness → Loop → Graph，再生态与终端双端（TUI/GUI），最后测试发布。

## 2. 里程碑总览

| 阶段 | 周期 | 主题 | 核心交付物 |
|------|------|------|-----------|
| 一 | 第 1-6 周 | Harness 底座核心 | 可运行底座 + 项目感知 + 安全沙箱 + 基础工具集 |
| 二 | 第 7-12 周 | Loop Engine 与模板 | Loop 引擎 + /goal 验收修正环 + CLI 可执行 |
| 三 | 第 13-18 周 | Graph 编排层 | DAG 引擎 + 多角色协作 + 全链路流水线模板 |
| 四 | 第 19-22 周 | MCP 生态与全场景 | MCP 兼容 + 技能系统 + 向量知识库 |
| 五 | 第 23-26 周 | 终端双端（TUI + GUI） | 交互式 TUI（对标 Claude Code，含会话持久化 / resume / rewind / fork）+ 桌面端 GUI v1（对话 / 预览 / diff）+ 三面数据同步 |
| 六 | 第 27-28 周 | 测试优化与发布 | v1.0 正式版 + 长任务基准集 + 完整文档 + 安装包 |

## 3. 阶段推进与依赖

```mermaid
flowchart TB
  P1["阶段一 Harness 底座<br/>第 1-6 周"] --> P2["阶段二 Loop Engine<br/>第 7-12 周"]
  P1 --> P3["阶段三 Graph 编排<br/>第 13-18 周"]
  P2 --> P3
  P2 --> P4["阶段四 MCP 生态<br/>第 19-22 周"]
  P3 --> P4
  P4 --> P5["阶段五 TUI + GUI 双端<br/>第 23-26 周"]
  P5 --> P6["阶段六 测试与发布<br/>第 27-28 周"]
```

> 关键依赖：Graph 编排层（阶段三）同时依赖 Harness 底座（阶段一）与 Loop 引擎（阶段二）；MCP 生态（阶段四）依赖 Loop 与 Graph 双线收敛。

## 4. 各阶段详细规划

### 阶段一：Harness 底座核心（第 1-6 周）

**目标**：搭建生产级 Harness 底座，落地项目感知、工具、安全、记忆四大基础能力。

- [x] 项目初始化与工程化规范（pnpm 钉版、tsc strict、CI 矩阵 ubuntu+windows × Node 22/24——macOS POSIX 同源按性价比省略，口径见 docs/agents/PLATFORM.md）
- [x] 统一上下文管理（单一基座 + fork 会话链模型，快照冻结 + 压缩 + 尾追；设计规格 2026-09-14-context-fork-design）
- [x] 统一工具框架与内置工具集（read/write/grep/glob/exec/webfetch/websearch/kb_search/skill/memory_write/ask_question，参数 JSON Schema 声明化）
- [x] 项目深度感知引擎：目录扫描、依赖解析、AGENTS.md 配置、Git 读取
- [x] 记忆双轨体系：程序性（learned 技能沉淀）+ 陈述性（auto memory，MEMORY.md 索引 + 记录文件 + log.jsonl 变更历史——OKF 四件套齐备）
- [x] 分级沙箱与权限管控（ProcessSandbox 单点、权限三态、SafetyChain、路径判界 isWithin 单点）
- [x] 模型适配层与三档算力路由（tier 为用户级会话参数，请求级字段不进提示词）
- [x] 全局配置 settings.json 两级装载 + 全局约定层 ~/.sunshinex/AGENTS.md

**交付物**：可运行 Harness 底座、项目感知能力、安全沙箱、统一工具面、双轨记忆。
**验收**：`pnpm build` + `pnpm selfcheck` 通过，四大能力可实例化。

### 阶段二：Loop Engine 与验收修正环（第 7-12 周）

**目标**：落地完整 Loop Engine 与自我验证机制。

- [x] Loop 核心执行引擎：节点调度、流转控制、状态管理
- [x] 四类核心节点：Agent、Check、Gate、Router
- [x] `/goal` 验收修正环（模型判据 verdict 三值 met/not-yet/impossible、错误分级重试 ≤3 次、impossible 终局、paused 可续走）
- [x] 终止控制与成本管控（步数/轮次/节点宽预算收编 settings.json，token 预算，墙钟仅失控保底）
- [x] CLI 执行面接入（selfcheck / run / pipeline）

**交付物**：完整可用 Loop Engine、/goal 标准验收修正环、CLI 可执行。
**验收**：Loop 闭环跑通「生成→校验→修正→终止」，/goal 端到端可演示。

### 阶段三：Graph 编排层（第 13-18 周）

**目标**：实现 DAG 工作流编排、多角色 Agent 协作、全链路流水线。

- [x] DAG 工作流核心引擎：节点调度、依赖解析、并发控制（环检测携带环路径）
- [x] 四种流程模式：串行、并行、分支、汇合
- [x] 多角色子智能体（SubagentRunner fork 单点 + agents/ 目录注册制 + 并发上限 8 + 预算换算）
- [x] 软件工程全链路流水线模板（五节点）
- [x] CI/CD 集成节点（工作流内编排执行）
- [x] 人工审批节点与错误局部化（gate 审批、节点私有 fork、终态一行结论回写）

**交付物**：Graph 编排引擎、多角色协作、全链路流水线模板。
**验收**：DAG 环检测生效，多角色协作流水线可编排执行，Loop 子流程可嵌入 Graph 节点。

### 阶段四：MCP 生态与全场景能力（第 19-22 周）

**目标**：兼容 MCP 协议，完善全场景业务能力，优化体验。

- [x] MCP 协议兼容，支持第三方工具接入（官方 SDK stdio/http/sse 三传输，装配期 fail-fast 注册）
- [x] 内置工具集扩展（grep 目录级升级 + 网络双工具；git/db 专项经评审不做）
- [x] 模型路由观测与成本账本（route(hint) 可观测 + per-run 成本账本 + usage/缓存命中标准口径）
- [x] 本地向量知识库（sqlite-vec 可插拔后端，conformance 双后端全绿）
- [x] 技能体系（三级根装载 + 渐进披露：清单冻结注入 + skill 工具按需加载正文 + 语义化提炼 lessons-not-logs）

**交付物**：MCP 兼容、全场景基础能力、技能系统。
**验收**：标准 MCP 工具可注册并调用，技能模板可被 Harness 统一调度。

### 阶段五：终端双端——TUI + GUI（第 23-26 周）

**目标**：交付两种交互面——交互式 TUI 对标 Claude Code（个人开发者第一入口，优先交付），桌面端 GUI 对标 Codex 工作台；双端共享同一 Harness / Loop / Graph 运行时与数据底座。

**5A 交互式 TUI（对标 Claude Code）**：

- [x] 交互式会话 REPL：连续对话式任务下达，会话内多任务上下文延续
- [x] 流式输出：token 流与工具调用事件逐条实时渲染（Markdown 全框线表格、代码高亮、流式切块增量入档）
- [x] plan-mode：先出执行计划、用户确认后再动代码
- [x] 待办清单展示：任务拆解与状态实时同步（Tab 两态两全）
- [x] 权限与审批终端化：deny/ask/allow 审批卡 + OptionSelector 统一选择器（对标 CC 交互）
- [x] 会话持久化 + resume（journal 逐事件落盘、崩溃丢失窗口收敛至在飞一个工具步；/resume、--continue、/rewind 代码回退、/fork 不可变分档；账本可读面 sessions/INDEX.md + transcript 镜像）
- [x] 运行控制：中断停止（Esc/Ctrl+C）、steering 穿插提示词（↑ 撤回重排）、ask_question 工具
- [x] 思考强度 effort 七档（/model-effort 会话内切换、端点能力阶梯降级探测）
- [x] 斜杠命令选择题化 + 命令面扁平化 + CLI 入口判界统一（设计规格 2026-09-21-cli-tui-interaction-redesign；fe12d6a / 17f7712 落地）
- [x] Worktree 隔离特性线（设计规格 2026-09-20-worktree-isolation-design；d332a90 / b4cede3 落地）

**5B 桌面端 GUI（对标 Codex 工作台，spec 先行）**：

- [x] GUI 设计规格（复用 SessionEvents 事件面与 asker 契约，三面同源）（2026-10-06 两 spec：gui-v1-design + multi-agent-orchestration，G1-G7 七批次全交付）；G8 UI 层重构 G8a-e 五批全交付（2026-10-07-gui-redesign-design.md，门禁=主仓 1781/0+gui 244/0+e2e 19/0）
- [x] 对话交互、代码预览、diff 对比（GUI v1 范围）（G2-G4/G6/G7 交付：会话中心首页/对话页流式与审批问询、Files 预览高亮、write pre-image diff 双列）
- [x] 工作流可视化编排与实时监控（任务委派式看板，后置 GUI v2）（G5 已交付——会话中心修正后范围：Board List/DAG 双视图/gate 审批/teammate 侧栏）
- [x] GUI 管理面：智能体 / MCP 管理（设置页增删改 + 测试连接）、记忆清单与删除（右栏记忆面板）、技能与权限只读查看（编辑走文件面）
- [x] 双端数据同步：配置、任务、记忆、日志（CLI/TUI/GUI 三面同源）（同 dataDir 三面同源：会话 journal/工作区注册表/write blob 互通）
- [x] 系统托盘、全局快捷键（壳批次 H1-H4 已交付：Electron 44 桌面壳——托盘驻留序 / 全局快捷键 Alt+Shift+S / 原生外开 / NSIS 单安装包，spec 2026-10-08-shell-electron-design.md；门禁=主仓 1781/0+gui 245/0+e2e 19/0+shell 14/0+双冒烟 0）
- [x] 消息通知（桌面端系统通知：run 完成 Notification + 点击经 win:focus-main 唤起主窗）

**交付物**：交互式 TUI（第一入口，含会话持久化 / resume / rewind / fork）+ 桌面端 GUI v1（对话交互 / 代码预览 / diff / 任务看板 / 终端 / 设置管理面），CLI/TUI/GUI 三面数据互通。GUI 线 G1-G7 已交付（daemon 会话中心/对话页/审批问询/看板/预览 diff/收口）+ 壳批次 H1-H4 已交付（Electron 打包/托盘/快捷键）。
**验收**：TUI 会话内完成一次含计划确认、审批与修正环的真实任务（流式可视、待办同步）；CLI 与 GUI 双端共享同一数据底座，核心功能可视化可用。已过：GUI 无头 e2e 11 例全绿 + 全量测试/selfcheck 门禁绿。

### 阶段六：测试优化与发布（第 27-28 周）

**目标**：全量测试、性能优化、打包发布。

- [x] 全量测试体系（node:test 全量 1800+ 用例，tsc strict 零报错 + pnpm selfcheck 双门禁，CI 双平台矩阵）
- [x] 长任务基准集（目标形态可靠性口径）：固定任务库量化完成率与人工干预次数，可自动判定走脚本化、需人工判定走观察台账，不入提交门禁（防端点抖动污染 CI）——2026-10-24 落地：5 固定任务库（src/eval/tasks.ts,脚本验盘权威）+ scripts/eval-run.mjs 手动门 + 干预双计数（guard ask 决策/ask_question 调用）；glm-5.3-flash 首轮真跑 5/5（约 29.4 万 tokens）；2026-10-24 后续扩至 6 固定任务（+T6 长循环多步创建，O4 recitation 实验载体）
- [x] 缓存命中率观测（探针 probe-usage-frames / probe-context-usage + 状态栏 cache/ctx 会话累计面，实测 41.1%→97.9%）
- [ ] 响应速度与内存占用优化（未立项无量化目标；随真实使用反馈定形态——D73 大文件外迁 gui 面已于 2026-12-14 收敛（五件出线）,本项独立待反馈立项）
- [x] 发版链：`node scripts/release.mjs` 一条命令——全量门禁 → TUI tgz + GUI NSIS 安装包 + 静默装冒烟（v0.8.0 实跑验证；CI 打包矩阵当前仅 Windows）
- [ ] GUI 桌面端 macOS/Linux 安装包（docs/agents/PLATFORM.md 登记「待验证」，随用户面扩平台再立项）
- [x] 使用手册拆分：MANUAL.md（CLI + TUI）+ MANUAL-GUI.md（GUI 桌面端/浏览器），开发文档以 AGENTS.md / docs/ 承载

**交付物**：v1.0 正式版本、完整文档、安装包。
**验收**：全量测试通过，Windows 安装包可静默安装运行（macOS/Linux 桌面包待验证，见 docs/agents/PLATFORM.md）。

## 5. 当前进度

阶段一至四已全部完成，阶段五（5A TUI + 5B GUI 与桌面壳批次）已交付：

- [x] 阶段一 Harness 底座（perception / reactor / tools / security / context / memory / skills）
- [x] 阶段二 Loop Engine（engine + 四类节点、/goal 验收修正环、CLI run）
- [x] 阶段三 Graph 编排（DAG 引擎 + 四类节点 + 五节点流水线、CLI pipeline）
- [x] 阶段四 MCP 生态（三传输 + sqlite-vec 知识库 + 技能体系）
- [x] 模型 SDK 接入 OpenAI 协议兼容供应商（settings.json 配置，模型侧原生 function calling）
- [x] 阶段五 5A 主体（会话 REPL、流式渲染、plan、审批与选择器、会话持久化 + resume + rewind/fork、中断与 steering、记忆/技能命令族、effort、上下文压缩模型驱动六要素、后台任务账本与 task 工具族、worktree 隔离）
- [x] 插件治理层（manifestVersion 1 规范 + JSON Schema、两级装载 + 启用态合并、guard 声明式 safety 三类问线、`plugins list/validate` CLI、设置页插件 pane、工具结果图片通道；内置 browser-use / computer-use 双形态——规格 docs/superpowers/specs/2026-10-26-plugin-system-browser-computer-use-design.md）
- [x] 智能体团队（agentTeams 八件套工具面 + taskboard 域模型按 journalId 会话隔离持久化 + GUI 三分栏页签；规格 docs/superpowers/specs/2026-11-01-agent-teams-tools-gui-design.md）
- [x] 设置存储规范化 catalog（providers/agents/plugins/mcp/skills/permissions 结构化读写单点 + 目录监听实时同步 + CLI 结构化管理命令族 + GUI 设置六面板共享 kit）
- [x] 内置浏览器融合（GUI Web 标签 webview 真实页面 + 壳 CDP facade 过滤代理；M1/M2/M3 三批）+ 浏览器状态按会话隔离（页签常驻池按会话分区 persist:sx-<浏览器键>、每进程浏览器宿主 host.mjs——内置插件只有开关、TUI/serve 会话浏览器键、删会话清理页签与浏览器状态、页签焦点同步）
- [x] IM 通道（飞书/Telegram 适配器 + 通道引擎/路由/存储，src/serve/channels/）
- [x] daemon 定时任务调度器（schedules 引擎/执行器/recurrence + schedule 工具族，src/serve/schedules/）
- [x] 产物库（artifacts 收集聚合 + GUI Artifacts 页）
- [x] Sunx 路由型编排会话 + 群聊（catalog sunx 模板 + GUI GroupChatPage）
- [x] 多 Agent 编排深化（任务板五态 / 审批门 / 裁决 / 长驻 teammate / 外部 CLI 执行体 / 定向消息收件箱 / kill -9 崩溃恢复）
- [x] 上下文 checksum 压缩 + TUI 消息排队
- [x] 手机远程访问（daemon ExposeManager + cloudflared 快速隧道 + 长期 token 单消费槽 + 手机连接门；GUI 手机扫码接入、飞书扫码快建通道——规格 docs/superpowers/specs/2026-11-29-remote-expose-design.md）
- [x] 动态提示词槽位（七槽三级 timing + 两级文件遮蔽 + daemon 四端点 + GUI PromptsPane + AGENTS.md 硬切 + configRoot 前置的底座解耦——规格 docs/superpowers/specs/2026-12-14-dynamic-prompt-slots-design.md，批一/批二 2026-12-15 定谳）
- [x] 提示词槽位批三：第六内置种子 `sunshinex:reflect` + Sunx 反向采访建席模板 + Judge 客观证据接缝（2026-12-16 落库）
- [x] B-P2：`skills install` 集合模式（install/remove/list，2026-12-16 落库）
- [x] 批后文档登记：提示词策略节与 AGENTS.md §10 七槽三态 timing 已对齐（2026-12-17 技术债轮）
- [x] 远程工作区配置面：configRoot 接缝 + 远端镜像 write-through（spec docs/superpowers/specs/2026-12-15-remote-config-plane-design.md；R1 装配接线+镜像管理器与 R2 全端点读写面已落，镜像 staleness 上屏（状态记账+会话信息卡徽标+建席一次性 notice）已落——D135 2027-01-02 关账，详见 docs/TECH-DEBT-LOG.md；spec R2 的 mtime 驱动增量重拉轮询不在 D135 面（通道 stat 无 mtime），留座另议）

基线快照（2026-11-29，v0.8.0 发版日）：tsc strict 零报错、主仓全量 1619 例 0 败（另 2 例 win32 符号链接语义平台跳过）+ selfcheck OK、gui 全量 1214 例全绿（含真 daemon e2e）、壳单测 + shell:smoke 双冒烟绿。实施记录见各 plan 执行回写与 reports/。

下一步：扩展生态深化（MCP 三传输生产化收尾 → 技能/子智能体生态沉淀分享）。技术债台账 D110–D134 已全数关账（D110 channels 扫描域裁定 2026-12-13 落地,D126 serve 大文件七批/D127 轮询定版/D128 tag 链收口同批闭;D129–D134 架构违规专项 2026-12-14 全清）;在册 D73 大文件回弹伞项留观口径=触线再动刀，D135 远程配置面装配/端点接续已于 2027-01-02 全账关账（详见 docs/TECH-DEBT-LOG.md）。长任务基准集已于 2026-10-24 落地（6 固定任务），移出待办。

## 6. 验证策略

| 阶段 | 验证方式 |
|------|---------|
| 一 | `pnpm build` + `pnpm selfcheck` 零报错 |
| 二起 | 每个 Loop / Graph 模块补充单测，CI 跑通 |
| 六 | 全量单测 / 集成 / 安全测试 + 三平台打包 |

- 每阶段结束必须 `pnpm build`（tsc 严格模式零报错）+ `pnpm selfcheck` 输出正确。
- 涉及加载 / 解析逻辑时补充示例物料并确保自检覆盖。

## 7. 目录结构

实装为 src/ 扁平分层（既定形态）：`src/harness`（perception/reactor/tools/mcp/subagent/worktree/tasks/prompts/knowledge/security/context/memory/skills）、`src/loop`、`src/graph`、`src/model`、`src/taskboard`、`src/delegation`、`src/serve`、`src/catalog`、`src/storage`、`src/config`、`src/session`、`src/eval`、`src/runtime.ts`、`src/tui`、`src/cli`；GUI 双件为根级 pnpm 工作区包 `gui/`（React 前端，构建产物 dist-gui/）与 `shell/`（Electron 桌面壳）。逐目录职责见 `docs/agents/REPO-MAP.md`（AGENTS.md §3 为主干分层指针）。
