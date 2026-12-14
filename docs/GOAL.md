# Sunshinex 目标形态定稿（GOAL）

> 本文档是 Sunshinex 的目标形态单一权威定稿：产品定位、方向性验收与非目标。
> 量化里程碑与阶段排期归 `docs/ROADMAP.md`；工程纪律与硬性约束以 `CLAUDE.md` 为准。
> 最近核证：2026-12-11（v1.0.0）——定位 / 边界 / 口径以本文为准，功能清单以 README 为准。

## 一句话定位

Sunshinex 是个人开发者的本机通用 AI Agent：以复杂编码长任务为北极星场景，CLI / TUI / GUI 三交互面 + daemon 常驻运行（定时调度、IM 通道触达、无人值守到期补跑），凭 MCP / 技能·子智能体·智能体团队 / 插件生态保持开放扩展，以「宽预算 + 验收收敛 + 基准集量化」保证长任务稳定可靠执行。

## 北极星场景

**复杂编码长任务**：跨文件重构、测试闭环、多步工程任务，延续 Claude Code 对标线。

- 既有底座承接：Loop 验收修正环（条件自由化、Impossible 三值裁决、判据错误分级重试）、Reactor 400 步宽预算、子智能体并行 fork、上下文单一基座 + 模型驱动压缩。
- 「通用」指任务机制通用而非放弃纵深：内核契约保持领域无关（通用提示词、工具 / 技能 / MCP 均可扩展），能力建设优先服务编码域；开放域不专门建设场景纵深——内核自带通用工具面（webfetch / websearch / kb_search / 产物库）+ 生态自然获得，两条通路都不投入开放域专项。

## 交互面：三面 + daemon 常驻

| 交互面 | 对标 | 定位 |
|--------|------|------|
| CLI | — | 基础执行面（已交付：selfcheck / run / pipeline / serve / skills install / kb-index / plugins / agents / providers / mcp / settings；TUI 由裸命令或路径形态进入） |
| TUI | Claude Code | 第一入口，v1.0 默认交互面，持续打磨 |
| GUI | Codex 工作台 | 已交付：16 类页签工作台——对话 / Git 审查 / 任务 DAG / 子智能体转录 / PTY 终端 / 内置浏览器（元素拾取）/ 产物库 / 记忆 / 学习技能 / Sunx 看板 / 群聊 / 定时任务等——+ 左栏 VSCode 式目录树与全层级搜索 + 设置管理面（Electron 桌面壳与浏览器双形态） |

三面共用 `src/runtime.ts` 装配根，只消费 SessionEvents 事件面与 asker 审批契约；最外层一律开源组件优先（CLAUDE.md §12）。

会话形态三型并存——项目会话（工作区域）、Sunx 编排会话（kind='sunx'：只拆解分派不执行，一 Sunx 一独立持久化域 `~/.sunshinex/sunx/`，后台完成自动唤醒接续）、群聊（多 Sunx 群发 @成员/@全体、成员间跨 Sunx 对等消息）。

## 长任务稳定可靠：双口径

1. **工程门禁**（既有）：`pnpm build`（tsc strict）零报错 + 全量单测 + `pnpm selfcheck`。
2. **长任务基准集**（机器可判半边已落地 `src/eval/`——固定任务库 + 脚本验盘权威判定；需人工判定的走观察台账）；不入提交门禁（防端点抖动污染 CI），作为阶段性能力评估口径。

**跨天持久化 + resume 升格一等能力**：全会话口径——会话链、消息、UI 状态全还原（对标 `claude --resume`），并扩至 rewind 回退 / fork 分叉 / 消息排队（可编辑重排插队）；`/goal` 跨天续走为首个消费场景。

## 扩展生态：按序深化

1. **MCP 三传输生产化收尾**（stdio / streamable http / sse 接缝已交付）。
2. **插件治理层**（已交付）：manifest 规范 + 两级装载 + 工具审批三类声明 + plugins CLI + 设置页插件 pane，内置 browser-use / computer-use 双形态样例（`docs/PLUGIN-DEV.md`）。
3. **技能 / 子智能体生态**：学习级技能自动沉淀已交付（memory/pipeline + skills/learned）；智能体团队已交付——agentTeams 八件套工具面 + taskboard 按会话隔离持久化 + 长驻 teammate / 外部 CLI 执行体 / 定向消息收件箱（kill -9 可恢复）。后续：沉淀技能的分享机制 + agents 注册制深化。

架构保持通用、不与编码域耦合——编码工作方式由 SUNSHINE.md 承载，内核契约任何领域可用。

## 用户形态与分发

- **用户**：个人开发者的本机 Agent——本机安装运行、会话与记忆数据本地（`~/.sunshinex/`，含 sunx 独立持久化域）、单实例单机；工作区可本地或远程（远程工作区=本机主动外连 SSH，项目文件与命令在远程机、远程机零网络监听）；触达面四路——本机 CLI / TUI / GUI、手机远程访问（远程暴露线：长期 token 鉴权隧道送达 GUI，单消费槽）、IM 通道（飞书 / Telegram 单聊群聊绑定会话双向收发）、定时调度落点（新建会话 / 发已有 Sunx / 发通道绑定聊天）——daemon 本体只绑 loopback，隧道侧另有长期 token+单消费槽 cookie 鉴权。
- **分发**：GitHub Release 附件直装为主、npm registry 正式发布为辅（`scripts/release.mjs` 一条命令发版）。

## 非目标（防漂移）

- 开放域任务（编码之外的文档 / 数据 / 运维）：不专门建设场景纵深——内核自带通用工具面（webfetch / websearch / kb_search / 产物库）+ MCP / 技能生态自然获得。
- 多租户、多人多账号服务化、企业管控（组织权限 / 审计 / 集中管控）：不做——agent teams（单实例内多智能体协同）与 IM 群聊（单实例服务一个群聊）不属此列，不做账号体系。
- 对外服务面：不做——daemon 只绑 loopback（127.0.0.1），不开 Web / API 托管；远程触达收敛两路=IM 通道适配器与远程暴露线（受控 token 鉴权快速隧道送达 GUI，非托管服务面）；调度器只落本机 daemon。

## 近期排期（归口 ROADMAP）

扩展生态深化（MCP 三传输生产化收尾 → 技能/子智能体生态沉淀分享）。技术债台账 D110–D128 已全数关账;在册 D73 大文件回弹伞项留观口径=触线再动刀（详见 docs/TECH-DEBT-LOG.md）。远程暴露已交付（daemon ExposeManager + cloudflared 快速隧道，v0.8.1）。长任务基准集已于 2026-10-24 落地，移出待办。量化里程碑与阶段排期见 `docs/ROADMAP.md`。
