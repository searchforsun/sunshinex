# AGENTS.md

本文件是 Sunshinex 项目的 AI 协作规范，供智能体与开发者共同遵守。
它是项目的「工作说明书」，优先于模型默认行为；冲突时以本文件为准。

## 1. 项目概览

- 名称：Sunshinex —— 个人开发者的本机通用 AI Agent
- 范式：Harness / Loop / Graph 三层嵌套
- 技术栈：TypeScript（strict）+ Node.js（≥22.9），CommonJS 模块
- 分工：云端推理，本地负责编排、执行、安全与记忆
- 交互面：TUI（对标 Claude Code）与 GUI（对标 Codex 工作台，Electron 壳 + 浏览器双形态）均已交付——构建规范见 §12

## 2. 常用命令

```bash
pnpm install    # 安装依赖（pnpm 版本由 packageManager 钉定；store 固定仓内 .pnpm-store）
pnpm build      # 清空并编译 TS 到 dist/（clean-dist → tsc -p tsconfig.json → bundle-remote-server 出远程 server 束 dist-remote/）
pnpm start      # 运行入口（node dist/cli/index.js）
pnpm cli        # CLI 执行面（内置自动构建，自动装载 settings.json）
pnpm selfcheck  # 编译并运行全链路自检（dist 可启动性；shell/isolation 决议上屏）
pnpm gui:build  # 构建 GUI 前端产物 dist-gui/
```

| 层 | 命令 | 要点 |
|----|------|------|
| 主仓单测 | `pnpm test` | 清空编译 dist/ → `node --test` 全量；测试数据钉仓内 `.data-test`；pty.test 串行收尾（win32 conpty 与并发 daemon pty 即挂死，上游问题）+ `--test-force-exit` 兜 fs.watch 句柄迟滞 |
| GUI 全量 | `pnpm --dir gui run test` | pretest 先 typecheck 并编译主仓；vitest 单测 + e2e（起真 daemon） |
| GUI e2e 单跑 | `pnpm --dir gui run test:e2e` | pretest 先构建 dist-gui；主仓 dist 须先在 |
| 桌面壳 | `pnpm --filter sunshinex-shell run test`；冒烟 `pnpm shell:smoke` | 冒烟 = electron 真启动→加载→有序退，退出码判过 |
| 真实模型 e2e | `node scripts/e2e-real.mjs` | 手动门（花真金 token）：真适配器/流式/工具链/安全链全链唯此能验；需 providers 条目 apiKey 已配密钥 |
| 长任务基准集 | `node scripts/eval-run.mjs [--only <id>]` | 手动门：6 固定任务量化完成率与干预次数，脚本验盘为权威判定 |

联调：`pnpm --dir gui run typecheck`；`pnpm --dir gui run dev`（`VITE_SERVE_URL` 指向后端）；`pnpm cli serve` → `http://127.0.0.1:7788/`（host 恒回环；`--port` 覆盖 / `--port=0` 临时；缺省免鉴权，`--token` 启用）。HTTP posture（D58 裁定）：单用户本机工具，安全第一道=回环绑定；缺省免鉴权档不验 Host/Origin/Content-Type，跨站 simple POST 的理论可达面显式接受；多用户/不可信环境用 `--token`。daemon 服务 dist-gui 静态产物——改完 GUI 源码须 `pnpm gui:build` 再刷新（dev 热更免重建）。

### 桌面端部署与重装

```bash
node scripts/deploy-gui.mjs verify|deploy|reinstall [--dir ...|--no-build|--pristine]
NODE_OPTIONS=--use-system-ca pnpm shell:dist   # 壳全链：版本同步→主仓 build→gui build→壳 esbuild→NSIS 包
./shell/release/sunshinex-<version>-win-x64-setup.exe /S   # 静默重装（沿用上次安装目录，装毕自启）
# Git Bash 坑：裸 /S 会被 MSYS 路径转换吞掉→弹交互向导；前缀 `MSYS_NO_PATHCONV=1` 或改 cmd /c 执行
```

- 打包输出恒 `shell/release` 一个目录（用户裁定）：不同版本=文件名并存（deploy-gui 按 mtime 取本机架构最新），同版本=同名覆盖；禁止每轮换输出目录。
- 纯 `gui/` 改动 deploy 即可（dist-gui 推装+重启，留 dist-gui.old 回滚点）；改 `shell/` 源码必须 reinstall（改动落 app.asar，推装覆盖不到），装后装配校验自动化；`--pristine` 连用户态历史一并清（会话数据 `~/.sunshinex/projects/` 不动）。
- 壳链铁律：`NODE_OPTIONS=--use-system-ca` 必带；整链必须走根 `shell:dist`（壳包自身 dist 无 esbuild，出旧束）；退出码勿经管道取；装新先杀旧；asar 无压缩可 `grep -a` 直查新束标志。

### 发版

总入口 `node scripts/release.mjs --bump patch`（`--dry-run`/`--no-gui`/`--clobber`）：先过全量门禁（主仓全量→selfcheck→GUI 全量→壳单测→shell:smoke），再出 TUI tgz 与 GUI 安装包两线；参数细节见 `node scripts/release.mjs --help`（脚本内置用法说明），CI 见 §13 与 docs/PLATFORM.md；npm publish 经 `prepublishOnly` 强制 test+selfcheck。

## 3. 目录结构

```text
src/
  index.ts            # package.json main 库导出面（loadSettingsChain/buildModel/buildHarness 再导出，零副作用；可执行入口唯一落 cli/index.ts）
  cli/                # CLI 执行面（commands/：selfcheck / run / pipeline / serve / skills install / kb-index / plugins / agents / providers / mcp / settings）
  entry-shared.ts     # 入口共享中性叶（CliArgs 形/flagList 归一/--worktree 装配前解析；cli/tui 两入口共引）
  types.ts            # 全局共享类型（新增共享类型一律在此登记）
  result.ts           # Result 统一结果类型
  runtime.ts          # 运行时装配根（buildHarness 单点；CLI/TUI/GUI 三面共用）
  paths.ts            # 路径工具单点（isWithin 子树判界，§13）
  textmatch.ts        # 文本匹配原语单点（escapeRegExp/globToRegex）
  frontmatter.ts      # 简易 YAML frontmatter 词法叶（skills/agent-defs 共用）
  rate-guard.ts       # 发送方滑动窗限流闸单点（RateGuard 60s/5 条——sunx 对等与团队消息共用；逃生通道由调用方豁免/写进错误）
  slug.ts             # slug 折叠单点（ASCII 小写折叠）
  ids.ts              # 统一随机标识单点（2026-12-08 裁定「前缀_UUIDv4」——newId(prefix)/randomUuid，主仓+GUI 两侧共引；实体/nonce 全走此，密钥与名字类除外）
  idstamp.ts          # UTC 紧凑时间戳单点（images-cache 缓存文件名）
  i18n.ts             # 外观双语 t(en, zh) 调用时求值（§14）
  images.ts           # 图片附件共享面（≤8 张/校验/钳制；serve+TUI+GUI 单源）
  warning-filter.ts   # node:sqlite ExperimentalWarning 定点过滤（入口首 import；拒全局静音）
  config.ts           # AGENTS.md 解析器
  catalog/            # 设置存储结构化单点（providers/agents/teams/plugins/mcp/skills/approvals/permissions/sunx 模板读写面 + watch；两级合并读 + 结构化写，CLI/TUI/serve 共用）
  config/             # settings.ts 两级装载、root-scheme（ssh:// root 谓词单点）、data-dir（sunxDomainDir/channelsContainerDir/daemonStateRoot 等域目录单点）、channels/channels-schema 键解析、effort/request-params/permission-rules/mcp-parse 校验词法叶、agent-teams/permissions/providers/termination/memory/plugins/image-history
  tui/                # 交互式终端（ink + React）：session 会话控制器、tui-loop/tail-rewrite 渲染循环、components/、markdown/md-ansi/md-theme/highlight 呈现、session-snapshots、ui-state-disk（§12 分层）、clipboard-image（Ctrl+V 贴图）、selfcheck-smoke
  harness/
    index.ts          # Harness 门面（生产主链唯一入口=KernelRuntime.runTask→Loop 模板）
    perception.ts     # 项目感知（目录/依赖/AGENTS.md/Git）
    reactor.ts        # 最小闭环引擎（observe→think→act）
    batch-runner.ts   # 批次执行器（签名去重/串并行政策/扇出/批后记账）
    plan-flow.ts      # 计划模式共用纯件单点（宿主接缝在 tui/serve）
    guardrail.ts      # 护栏停判纯函数（超时→预算→步数序；loop/graph 共用）
    ledger.ts         # per-run 成本账本
    entity-containers.ts # 实体数据容器事实行装配单点（projects/sunx/channels/groups 四根解析；行文=entityContainersLine 纯函数）
    agents-init.ts    # /init 目标构造器（模型驱动库分析任务的 goal 纯函数，写盘经安全链）
    skills.ts         # 技能装载与调度（多级根、resolve 回退链、清单注入）
    teams.ts          # 团队目录装载与调度（两级遮蔽、章程卡）
    skills/           # 学习级技能（learned.ts FIFO 沉淀、learned-extract.ts）
    memory/           # 记忆单点 + 后台管线（store/guards/extractor/consolidate/pipeline；Wiki 层 links/superseded_by、topics/ 综述页）
    tools.ts          # 工具注册表（统一执行面 + 安全链）
    tools/            # builtin.ts 内置工具（清单唯一登记见 §5）；task-wait/task-stop；schedule-tools（schedule_wakeup/schedule_task）、schedule-create-tool（create_scheduled_task，接缝缺席不注册）；artifact-collector（report_artifacts 产物收集）；sunx-peer-tools（跨 Sunx 对等两件 send_sunx_messages/list_sunx_peers，接缝缺席执行期降级）
    plugin-host.ts    # 插件宿主装配单点
    tasks.ts          # 统一后台任务账本（exec/spawn ID/生命周期/状态单点）
    mcp/              # MCP 客户端（官方 SDK 接缝，三传输；探活+断链重连 ≤2 次）
    subagent.ts       # 子智能体执行单元（spawn 工具面 + fork 执行/回写/预算/并发护栏）
    worktree.ts       # git worktree 单点模块
    prompts/          # 提示词模板单点（shared 稳定段共享行）+ 槽位注册表（registry：call-time 槽两级文件覆盖解析单点）
    knowledge/        # 本地向量知识库
    security/         # guard/policy/rules/modes/sandbox/chain + landlock（Linux 写围栏）/ssh-sandbox（ssh:// 远程工作区工具执行后端）/websearch-endpoint
    context/          # loader/messages（buildMessages 单点）/breakdown/window/summarizer/drift-detector/compaction/index.ts 门面
  loop/               # engine.ts 闭环引擎、nodes.ts 四类节点+/goal 判据、templates.ts
  graph/              # engine.ts DAG 拓扑、nodes.ts、agents.ts、templates.ts
  model/              # adapter.ts 适配器单点；effort.ts 七档阶梯降级；router.ts 三档算力路由；catalog.ts ModelSwitcher（换内芯热生效）；usage/wire/request-params/chat-stub
  eval/               # 长任务基准集数据面
  taskboard/          # 智能体团队域模型与协调器（model/board/store/teammate/team-registry/inbox/executors）
  delegation/         # 委派投影（spawn/后台/graph 节点统一生命周期，TUI/GUI 同源）
  session/            # 会话内核：kernel.ts（applyEvent 纯 reducer）、journal.ts（会话档持久化单点：v3 段级行，jsonl 逐字节权威 + transcript.md 镜像 + INDEX.md）、seglog.ts、runtime.ts（TUI/GUI 共用）、wake.ts/timer.ts/wake-host.ts（bg-wake 唤醒与定时）
  serve/              # GUI daemon：HTTP+WS 控制面（恒回环）、静态资源、PTY 中继、catalog 配置热载；schedules/（daemon 级定时任务引擎：落点三种=项目建席/SUNX/通道，schedules.json 落 userConfigDir）；channels/（IM 通道域：飞书·Telegram 适配、绑定会话双向收发+扫码快建（quickcreate），落 channelsDir 独立容器）；remote/（SSH 远程工作区子包：connection-pool 连接池/deployer 部署器+远程 node 自动安装/launcher/protocol-session sunx-remote 帧协议/handlers+server 运维面/host-store 主机档/backend-factory（经 config/root-scheme 分派 ssh:// root）/testkit）；expose.ts（手机远程访问：cloudflared 快速隧道 + 自定义域名命名隧道（customHost/customToken 永久链接）+ 长期 token 单消费槽，expose-state.json 落 daemonStateRoot）；sunx-groups.ts/sunx-peers.ts（群组域与对等投递：群存储+房间折叠/跨 Sunx 消息）、boot sunx 舰队活跃扫（容器全域 activate:false 后台开座——中断恢复轮/会话内定时唤醒免点击自动执行，归档域跳过）、workspace-registry.ts（/workspace 候选面）；/sunx 域路由（sessionKind 'sunx'）；retention/cache 清扫面
  storage/            # 本地 JSON 存储底座；archive.ts（归档读写单点）；atomic.ts（同目录 tmp+rename 原子写原语单点）
gui/                 # 浏览器 GUI 前端（React 18 + Vite 工作区包；直接 import 主仓 TS 源保类型同源）；@ 面板词法/调色板层（mention-lexer/mention-palette/ref-palette）与中性组件 components/（entity-ref、persisted-registry、use-chat-ref-entries、use-session-picks、welcome-logo）
shell/               # Electron 桌面壳工作区包（托盘/全局快捷键/无边框窗控/NSIS 打包；壳与主仓零编译期耦合）
plugins/             # 插件工作区根（内置插件 plugin.json + schema 校验；用户级根 ~/.sunshinex/plugins/；指南 docs/PLUGIN-DEV.md）
.sunshinex/skills/    # 项目级技能目录（{id}/SKILL.md；.agents/.claude/.codex/.cursor 同形兼容根见 §6）
.sunshinex/teams/     # 项目级智能体团队目录（{id}/team.md，正文=章程；两级遮蔽见 §6）
.sunshinex/agents/    # 项目级子智能体目录（{id}/agent.md；全局 ~/.sunshinex/agents/ 垫底→项目级就近遮蔽；enabled:false 装配期剔除；畸形文件整次 fail-fast）
.sunshinex/prompts/   # 项目级提示词槽位覆盖（{slot}.md；全局 ~/.sunshinex/prompts/ 垫底→项目遮蔽；mode: append|replace；槽位注册表见 harness/prompts/registry）
AGENTS.md            # 项目指令文件（/init 生成与维护）
CLAUDE.md            # 一行垫片（@AGENTS.md——兼容仅认 CLAUDE.md 的环境）
```

## 4. 架构约定

- 分层依赖方向：graph → loop → harness → model / storage
- Graph 节点可嵌入 Loop 子流程，二者都运行在 Harness 底座之上
- 技能与子智能体经「目录约定」加载，第三方工具经 MCP 接入（登记于项目/全局 mcp.json，项目遮蔽全局）；插件 = MCP server 与技能的可开关治理单元（docs/PLUGIN-DEV.md）
- 错误通道分域：工具与安全域返回 `Result`；引擎在节点边界 `catch` 转节点状态与 `reply`——两通道不得跨域混用
- 运行时装配收敛于 `src/runtime.ts`，交互面只做参数解析与呈现
- **统一随机标识（2026-12-08 用户裁定，破坏性更新）**：一切随机生成的 id 一律走 `src/ids.ts` 单点——`newId(prefix)` 产出 **`前缀_UUIDv4`**（小写前缀 `[a-z0-9-]+` + `_` + 36 字符 v4），`randomUuid()` 取裸 v4。实体前缀方言：会话 `sess_`、任务（后台+看板）`task_`、团队 `team_`、定时任务 `sched_`、运行（定时+账本）`run_`、群 `grp_`、群消息 `msg_`、远程主机 `host_`、暴露消费端 `cons_`、通道卡 `<平台>_`；进程内 nonce（`term_`/`cmsg_`/`mmd_`/`proc_` 等）同走此单点。**禁止**新代码散写 `Math.random().toString(36)`/`randomBytes` 拼接/`Date.now` 拼接式 id（旧方言已全量退役，不迁移不删除——旧档 id 字符集仍过 `validSessionId` 安全校验）。例外两类不走本单点：凭据类（expose/plugin token 等，独立密钥格式）与名字类（worktree 树名、projectSlug 等 slug 派生名）；id 不承载可排序/归属语义（排序走时间戳列，归属走 meta）

## 5. 编码规范

- TypeScript strict，禁止无理由 any；一文件一职责；IO 集中在 adapter/store；测试与被测模块同目录（`*.test.ts`，统一 `pnpm test`）；新增共享类型登记 `src/types.ts`；改动后跑 `pnpm selfcheck`
- **主链工具面**（装配期一次性登记，selfcheck `tools :` 行同源；全量清单唯一登记处）：
  - builtin（`tools/builtin.ts`）：`exec` / `read` / `write` / `edit` / `grep` / `glob` / `webfetch` / `websearch` / `kb_search` / `skill` / `todo_write` / `memory_write` / `ask_question` / `worktree` / `load_subagent` / `load_agent_teams` / `exit_plan`（挂起型出牌工具，plan 接缝在场恒注入）/ `report_artifacts`（恒注册；artifacts 接缝缺席执行期 artifacts_not_configured 确定降级）/ `send_channel_message`（通道接缝在场才注册——IM 通道绑定会话的主动推送出口；缺席不注册，TUI/CLI 零工具面变化，未绑定执行报 not_bound）
  - 另册：`spawn`（subagent.ts 工厂）/ `task_stop` / `task_wait`（仅 exec/spawn 台账；板 id 走点名 `agent_team_task_wait/stop`）/ `create_scheduled_task`（schedule-create-tool 工厂；定时任务创建接缝在场才注册，缺省 TUI/CLI 不注册）；用户面列任务走 `/tasks`，不另增模型工具
  - Sunx face 档案表（SESSION_FACE_PROFILES，kind='sunx' 才注册；standard 零注册）：`dispatch_task`（分派即返回两段式，只分派一次性子智能体）/ `task_status`（恒窥视台账查询，状态分档）/ `schedule_wakeup`·`schedule_task`（定时调度两件，宿主 TimerController arm 接缝；接缝缺省执行期 NOT_SUPPORTED 确定降级）
  - Sunx 对等两件（`tools/sunx-peer-tools.ts` 工厂，daemon `sunxPeersFor` 按 sessionId 注入接缝；两件恒注册——face 白名单精确集合不变量，接缝缺席执行期 NOT_SUPPORTED 确定降级）：`list_sunx_peers`（同群实例人读清单+群目标行）/ `send_sunx_messages`（跨 Sunx 投递，对方视角=用户气泡，busy 排队；护栏三闸 2026-12-07：发送方滑动窗限流 RateGuard 60s/5 条**仅拦实例间互发**（用户会话回复与 grp_ 群主房间通道是止损汇报面恒不限流——2026-12-07 用户裁定「限流后,可以发送给用户或者群主」）、目标连环深度上限 peerTurnDepth=8 拒发防两方乒乓与多方环（用户输入归零/唤醒轮中性）、排队同文重复拒发+queuedAhead 随回执透出——报错与队列深度均模型面可见且内含逃生指引；`realtime=true` 实时旗 2026-12-07 用户裁定：目标忙/有排队强制阻断，回执只出排队元数据（条数/来源方/己方条数）**零内容泄露**——其他 Sunx 的消息内容对第三方发送方不可见（隔离口径，披露面=目标会话队列 chips 归用户））
  - 智能体团队八件套（`agentTeams` 门禁，缺省开）：`create_agent_team` / `create_agent_teammate` / `create_agent_team_task` / `update_agent_team_task` / `get_agent_team_board` / `send_agent_team_message` / `agent_team_task_wait`（仅板任务）/ `agent_team_task_stop`；板态 `pending/running/success/failed/cancelled`；关开关则不注入且 GUI 隐页签；`send_agent_team_message` 带发送方滑动窗限流（2026-12-07 用户裁定——RateGuard harness 单实例两面共享，仅拦 teammate→teammate 平级互发，teammate→leader 与 leader→teammate 双向豁免：主 agent 与当前执行体的协调/升级面恒畅通，闸键=队:成员名跨队不串账）
  - 插件贡献工具以 `mcp__<server>__<tool>` 前缀进模型面，不入内置清单；guard 按 manifest `safety` 三类驱动问线（`act` 按档位分流：read-only 拒、full-access 自动放行、acceptEdits/缺省档弹确认；`confirm` 通用 ask+会话一次放行、`observe` 直放），未声明走通用 MCP 审批；schema 由 server 经 `tools/list` 下发，harness 不手写
- **原始工具面复用**：原始操作能靠既有原子工具+既有参数完成的一律不新增专属工具；核心 harness 能力（记忆/技能/子智能体/任务停止）可为模型定义专属工具。工具清单属稳定段（§10）——每加一个工具即一次全量前缀断点，新增须论证并经用户裁决
- **工具参数声明化**：每工具必须 JSON Schema 声明 `parameters`（function calling strict 口径——`additionalProperties` 显式闭合、可选项 null 联合进 `required`；自由入参属例外须显式登记宽松点），无 schema 不得入清单
- **依赖引入**：优先 node: 内置；引入第三方须解决真实问题、维护活跃、类型完善、许可证与依赖面可控；登记 `package.json` + README/Arch-Plan 标注，跑全量 build/test。已引入依赖的收敛边界与回退预案：

| 依赖 | 用途与收敛边界 | 回退预案 |
|------|----------------|----------|
| @modelcontextprotocol/sdk | MCP 客户端三传输，收敛于 `harness/mcp/client.ts` 接缝 | 自研最小 stdio JSON-RPC 客户端同接口 |
| ink + react | TUI 组件化渲染层（仅组件/入口），收敛于 `src/tui/` | 退原生 ANSI 最小面 |
| sqlite-vec | KB 向量后端（`SUNSHINEX_KB_BACKEND=sqlite-vec`），收敛于 store 接缝 | local-json 缺省回退，禁静默切换 |
| markdown-it | Markdown→IR，唯一消费=markdansi 表格网格回路 | IR 稳定，换解析实现不动渲染层 |
| markdansi | Markdown→ANSI 渲染，收敛于 `tui/md-ansi.ts` 单点出口 | renderMd 接缝稳定，替换不动渲染分流 |
| cli-table3 | 表格框线渲染，收敛于 `tui/markdown.ts` 与 `cli/commands/` 列表命令（agents/mcp/plugins/providers/skills） | 降级原文行 |
| highlight.js | 围栏代码块高亮，收敛于 `tui/highlight.ts` | `HiSpan` 接口稳定，替换不动渲染层 |
| katex + remark-math + rehype-katex（GUI） | 数学公式渲染管线，收敛于 `gui/src/pages/chat/md-render.tsx` 插件单点 | 公式回落原文（不阻断正文渲染） |
| unified 管线件（GUI）：remark-parse / remark-rehype / rehype-raw / rehype-sanitize / hast-util-to-jsx-runtime | markdown→hast→JSX 直拼管线（流式渲染面），收敛于 `md-render.tsx` 单点 | 回退 react-markdown 封装面 |
| vscode-icons-js + @iconify-json/vscode-icons（GUI） | 文件树/工具行文件图标（离线 SVG 内联），收敛于 `gui/src/file-icon.tsx`（含 `ChatTopbar` 图标集消费） | 回落缺省文件图标 |
| mermaid（GUI） | 会话流围栏图渲染，收敛于 `gui/src/Mermaid.tsx` | 回落原文 |
| @deepseek-ai/node-addon-landlock-run | exec 内核级写围栏（Linux-only），收敛于 `security/landlock.ts`；缺失/不支持静默降级不阻断 | `SUNSHINEX_SANDBOX=off` 回 JS 检查 |
| ws | daemon WS 服务面，收敛于 `serve/daemon-ws.ts` + `serve/cdp-facade.ts` | 退 HTTP 快照轮询（路径已在） |
| node-pty | 终端标签 PTY 宿主，收敛于 `serve/pty.ts`（原生模块） | 终端降级不可用提示 |
| @xyflow/react + @dagrejs/dagre | 团队编排图，收敛于 `gui/src/tabs/TaskDag.tsx` | 降级任务列表；布局接缝 `layoutTaskDag` 纯函数 |
| @playwright/mcp | browser-use 插件的浏览器 MCP server（钉版，插件目录开发依赖非主仓依赖；esbuild 内联单宿主束 host.js=manifest 启动入口） | 插件不启用即零依赖面 |
| @larksuiteoapi/node-sdk | 飞书 IM 通道官方 SDK（WS 长连接事件 + HTTP 回复），收敛于 `serve/channels/adapters/feishu.ts` 动态 import | 飞书通道未启用零加载；回退自定义 HTTP 轮询/回调适配器 |
| ssh2 | SSH 远程执行通道（远程工作区唯一新增运行时依赖，2026-12-05 候选池转正：维护活跃 / 类型完善 @types/ssh2 / 许可证 BSD-2），收敛于 `serve/remote/`（连接池/sunx-remote 帧协议/部署器/HTTP 运维面）+ `security/ssh-sandbox.ts`（SshBackend 兑现 ToolBackend ssh 预留位）；仅远程工作区面消费——回环绑定与 token 体系零变化、远程零网络监听 | 原生 ssh 命令包装 |

远程 server bundle 打包件 esbuild 与 ssh2 类型件 @types/ssh2 仅 devDependencies（esbuild 收敛于 `scripts/bundle-remote-server.mjs` 单文件打包；壳束同款已登记 §12）。

GUI 规划选型唯一登记于 §12 组件选型表，不在此重复。

- **核心契约零兼容**：模型核心契约不支持即换模型/端点，禁止提示词层兼容适配。允许的容错仅两类：①wire 层差异（闭集形态+确定归一+未知可判定回退）；②运行时自愈与增强降级（反应式压缩、effort 探测降级）。判据：需要预测「模型下一步输出什么」的补丁一律不做

## 6. 技能规范

- 标准形态 `{根}/skills/{id}/SKILL.md`（SKILL.md 优先、skill.md 兜底），frontmatter name/description/version+正文。**装载面仅限标准形态**——`rules/*.mdc`、裸 `AGENTS.md`、`commands/*.md` 均不装载
- 装载优先级（右遮左，id 撞名就近遮蔽；resolve 仅 SKILL_NOT_FOUND 逐级回退、SKILL_PARAM_MISSING 就近不回退）：

```text
.sunshinex > .agents > .claude > .codex > .cursor（项目级五根，只认 {root}/<根>/skills/{id}/SKILL.md）
  > ~/.sunshinex/skills/（全局，SUNSHINEX_USER_SKILLS_DIR 覆盖）
  > ~/.sunshinex/projects/<工作区>/data/skills/（学习级，自动沉淀，FIFO 上限）
  > plugins/<id>/skills/（插件链尾，启用且平台可用才并入）
```

- 发现与加载（渐进披露）：name+description 清单由 `formatSkillsIndex` 注入会话冻结段，模型经 `skill` 工具按 id 加载正文。用户入口 = `/skill-id` 软引用与 `/skill` 选择卡；命令面仅内置命令
- 技能启停：settings 语义键 `disabledSkills`（槽 `SUNSHINEX_DISABLED_SKILLS`）按 id 停用装载，停用条目不进清单注入（GUI 技能面板开关落点）
- 智能体团队：`.sunshinex/teams/{id}/team.md`（frontmatter name/description/members/lead/enabled，正文=章程），成员按 id 引用 agents 注册表；两级落位=项目级遮蔽全局 `~/.sunshinex/teams/`；清单进冻结快照，`#team-id` 软引用经 `load_agent_teams` 加载章程，实例化走八件套（受 `agentTeams` 门禁）；`$agent-id` 软引用经 `load_subagent` 出卡、spawn 委派

## 7. 提交与验证

- 提交前必须过 `pnpm build`（tsc strict 零报错）；涉加载/解析逻辑补示例物料并 selfcheck
- 运行时数据统一落盘 `~/.sunshinex/projects/<工作区>/data`（`SUNSHINEX_PROJECTS_DIR` 重定向；工作区保持干净）。sunx 编排会话独立持久化域 `~/.sunshinex/sunx/<journalId>/data`（出生即铸档，域容器随语义键 `sunxDir`）。`SUNSHINEX_DATA_DIR`（整目录直指）为开发与测试专用重定向口，留在 env 面不进 settings 语义键表
- **SUNSHINEX_* 环境槽是语义键的运行时载体**（`SEMANTIC_KEYS` 为全仓唯一权威；装载链按「显式 env > 语义键落槽」写槽）：运行面读槽属契约消费，槽是装载链输出端而非第二配置面

## 8. 信息对齐与执行准则

- 信息充分：直接执行，不重复追问
- 缺失关键信息：最多提 3 个关键问题；不影响推进时明确假设、先做探索版再收敛
- 主动指出更优替代与取舍，不盲从原方案；共同未知转最小实验验证（控制单一变量、明确成功/失败信号）

## 9. 代码与文档修改纪律

- 禁止补丁式修改：追溯根因重构，禁临时 if/开关变量/复制粘贴兜底；同一 bug 反复 2–3 轮即质疑架构与提示词
- 代码自解释；注释只写业务规则与决策背景，不复述逻辑
- 无残渣：清死代码、未用 import/字段、注释掉的代码；上新删旧不留悬空引用
- **删除即无痕**：删一个概念即清出全部引用面（文档/代码/注释/配置/分支），正文零存在史——完整证据只留提交历史与规格存档
- **正向表述**：规则以「现行是什么、做什么」承载，反向限定仅作边界短标注
- **命令是底层实现，GUI 只是渲染层**：命令执行与状态变更全在 daemon/命令通道层，GUI 不发旁路、不拦截、不替代语义，仅在命令成功后同步渲染态。回执 i18n 归属见 §14

## 10. 前缀缓存：产品第一要义（Prompt Caching）

推理成本与时延是核心竞争指标，前缀缓存是最有效杠杆——能力建设必须建立在「相邻请求 token 前缀命中率最大化」之上。对标 Claude Code：系统提示词与工具清单整场冻结、对话只尾部追加、历史仅在压缩点重写。

**上下文模型：单一基座 + fork**（设计原文 `docs/superpowers/specs/2026-09-14-context-fork-design.md`）：

```text
[稳定段]     身份/输出约定/工具政策等共享行/工作目录（stableSegmentOf 单点）      ← 全层共享，逐字节冻结
[AGENTS.md]    全局 → 项目两层冻结快照                                        ← 会话级常量
[技能清单]   name+description 索引（同刷新点冻结、按名排序）                   ← 会话级常量，按需加载
[压缩块]     会话链前缀折叠摘要                                              ← 唯一合法重写产物
[会话链]     任务指令行+全量执行轨迹+结论行+环境事实行('env')                  ← append-only，只在尾部变
[fork 尾追]  角色行+节点任务行+私有步骤                                        ← 仅 graph 节点/子智能体
```

主任务、plan 步骤、loop 修正轮是主链追加；graph 节点与子智能体是主链 fork（私有步骤不回主链，只回写结论/补丁行）。任何相邻帧差异只允许出现在尾部。

**核心不变量**（违反即回归；任何新能力先回答「落在提示词哪个位置、击穿多长前缀」）：

- **消息视图单一来源**：模型上下文只由 `buildMessages`（`context/messages.ts`）派生；稳定段单点 `stableSegmentOf`（`prompts/shared.ts`）；loop/graph 角色框定与任务文本复用主链（判据仲裁等独立一次性调用模板收 `prompts/`，内部同样禁时变字段）；call-time 提示词槽（memory-extraction / memory-consolidation / learned-distill / compaction，`prompts/registry.ts` 两级覆盖解析）属各自构造点的独立一次性小调用，不进主链任何帧——主链前缀零影响；各层禁止自行拼提示词
- **前置段字节冻结**：禁时间戳/随机值/时变字段；工具清单按名排序；环境事实行静态报装配根（会话级常量；运行期可变事实走链尾 env 行，见三段分流）；观察与事件一律尾部追加，禁写回前置段——链即记忆
- **系统提示三段分流**：新增模型面信息按「信息会不会变」归段，禁止混装——**不变 → 稳定段；会变 → env 行；只说一次 → 普通行**
  - 会话级常量 → 稳定段槽位（`stableSegmentOf` 单点，字节冻结零缓存失效）：数据域行、长会话提示行、技能/团队安装行、静态工作目录行（恒报装配根）、实体数据容器事实行（四根缺席=不落行）
  - 运行期可变事实 → 链尾 `env` 行：当前工作目录（worktree 翻转）等——落链时机=**run 收束块尾（reply 行之后，链尾纯尾追）**，`ensureEnvWorkdirFact` 幂等对齐（措辞单点 `envWorkdirLine` 自带 supersedes，终态一行胜出；中途翻转不落中间行）；restoreSession 三位点（daemon attach/TUI resume+rewind 共用函数）后强制对齐活动根；仅 session 作用域（fork/clean 子代零主链写入）
  - 一次性提示 → 普通链行/notice 双面：不承载持续事实，说完即逝——模型切换提示（notice=用户面 t() 双语、note 行=模型面英文单语）、工具回执、后台任务回执
- **只增不改**：会话链 append-only，过期以补丁行追加修正；压缩是唯一合法重写点（预算驱动、滞回节流）；任务边界不重置上下文
- **消息形态不变量**：tools 清单为请求级字段不进提示词文本；system 双消息（稳定段+会话冻结段）逐字节冻结
- **用户级会话参数**：tier/模型选择/思考强度整场恒定或显式切换（经 `ModelSwitcher` 外壳换内芯、持有者引用不变）、不进提示词、模型无自调通道、系统不自动换档；effort 按七档阶梯降级、全不支持省略参数——前缀缓存零影响
- **渲染期剪枝只随轮边界前移**：thinking 回传半径与图片半径同以「末条 reply 之后的首条 task」为轮起点——轮中穿插（steer）与目标重申行不改轮起点，轮内尾追任意链行既有帧逐字节不变；图片轮前历史按半径、轮内全保（超半径×4 才剪）。请求级字段（`models[].params` 自定义参数、自动 `prompt_cache_key` 按稳定段摘要派生、端点拒即省略）不进提示词正文
- **动态改动一律尾追**：会话开始装载（AGENTS.md 两层/技能清单/记忆索引进冻结快照）→ 运行中任何变更只尾追说明行 → 轮次边界与跨天 resume 主动探测读盘比对，差异一律尾追。快照重写只发生在既有刷新点（构造/`/init`/`/new`/压缩成功），其余任何时刻不重建
  - 注入面：AGENTS.md 两层独立基线（全局层 `SUNSHINEX_GLOBAL_AGENTS`（语义键 `globalAgents`）覆盖，缺失为合法态、消失同样尾追告知；全局文件在模型可写边界外）；技能清单变更尾追一行增量告知，正文经 `skill` 实时读盘置尾；记忆索引变更尾追全文块+supersession+slug 失联警告（索引快照不动，记录文件经 `read` 恒 live）
  - 过期与冲突：新确认与链中旧条目冲突时不删不改，只尾追「过期/冲突说明行」声明以最新为准；读者按「后到者优先」取尾行，历史行留作审计
  - 反面即回归：新内容插回前置段、就地改写历史行、为生效提前重建快照——任一条击穿其后全部前缀

**验证与回归**（改动强制项）：

- 提示词组装面改动附「相邻步前缀稳定」用例（首个差异点落尾部）；跨层改动附「主链↔fork 首帧严格前缀连续」用例；动态面会中变更附「相邻帧逐字节不变、新内容只以尾追行出现」用例。跑 `pnpm build` + 全量 + selfcheck
- 新增进上下文的装配面/提示词产出面时，全仓审计动态源零泄漏（`new Date`/`Math.random`/`toISOString` 仅限旁路遥测与耗时统计）；确认无第四类动态面时同步更新本节清单
- 端点侧缓存能力以探针口径观测（第二轮 `cached_tokens` > 0 即命中）；端点侧缺口归端点侧

## 11. 长任务设计取向

任务由完成判定驱动，非保守步数/超时中断驱动。**缺省放宽原则**：超时/轮次/步数/预算缺省按「真实长任务」量级取值——模型调用 600s、命令 1800s、输出缓冲 32MB、Reactor 400 步（`SUNSHINEX_MAX_STEPS`）、修正环 200 轮/12h（`SUNSHINEX_MAX_LOOP_ITERATIONS`）、全链 1000 节点步/2M tokens/24h（`SUNSHINEX_MAX_GRAPH_NODES`）；主链与子智能体 token 硬顶缺省**不设**（`SUNSHINEX_MAX_TOKENS`/`SUNSHINEX_SUBAGENT_TOKEN_CAP` 显式注入才生效；子智能体硬顶不继承父级）；墙钟为失控保底不进 settings 常规面。宁可放宽缺省，不靠保守中断制造假失败。

**放宽不等于无界**：预算记账、错误局部化、fail-bounded 全保留——上限是安全网非期望路径。

**新增参数**：缺省按长任务场景论证；测试可用显式小值构造边界，不得因测试便利反推缩水产品缺省；**各层缺省同量级一致——单层缩水即整链瓶颈**（入口/模板层显式覆盖值视同产品缺省同等论证）。调整任一处须同步评估其余层级（task_wait 阻塞到终态缺省 1800s 占工具执行槽等敏感点）。

## 12. 交互面构建规范（TUI / GUI）

质量基线对标明星产品：TUI 对标 Claude Code、GUI 对标 Codex 工作台。好用易用优先于实现优雅；**开源优先**：新增交互能力先调研活跃开源组件，有则直接采用、无合格件才自研且在接缝处隔离（可替换），选型标准沿用 §5。

**组件选型登记**（唯一登记处；引入时同步 §5 依赖台账）：

| 层位 | 开源件 | 状态 | 收敛边界 |
|------|--------|------|----------|
| TUI 渲染 | ink + React | 已引入 | `src/tui/`（仅渲染层，运行时零接触） |
| TUI Markdown | markdown-it | 已引入 | `tui/markdown.ts` |
| TUI Markdown 流式 | markdansi | 已引入 | `tui/md-ansi.ts` 单点出口 |
| TUI 高亮 | highlight.js | 已引入 | `tui/highlight.ts` |
| TUI 宽度 | string-width | 已引入 | 中英混排宽度测量 |
| GUI 框架 | React 18 + Vite | 已引入 | `gui/` 工作区包 |
| GUI 状态管理 | React hooks/useReducer | 已引入 | Chat reducer + App 级 hook，无外部状态库 |
| GUI Markdown | react-markdown + remark-gfm + remark-math/rehype-katex + unified 直拼管线 | 已引入 | 会话流正文渲染，收敛 `md-render.tsx` |
| GUI 编辑器 | Monaco（@monaco-editor/react） | 已引入 | `gui/src/monaco-setup.ts` + `diff-panel.tsx` |
| GUI 图渲染 | mermaid | 已引入 | `gui/src/Mermaid.tsx`（懒加载/失败回落） |
| GUI 图标 | lucide-react + @iconify/react + vscode-icons-js/@iconify-json/vscode-icons（文件图标） | 已引入 | 界面图标与文件树图标（后者收敛 `file-icon.tsx`） |
| GUI 终端 | @xterm/xterm + addon-fit + node-pty | 已引入 | gui 渲染、daemon 分配 PTY |
| GUI 团队编排 | @xyflow/react + @dagrejs/dagre | 已引入 | `gui/src/tabs/TaskDag.tsx` |
| GUI 桌面壳 | Electron | 已引入 | `shell/` 工作区包 |
| GUI 壳工程化 | esbuild + electron-builder | 已引入 | 壳束构建与 NSIS 打包 |
| GUI 文件监听 | HTTP 轮询（自适应退避） | 定版·chokidar 不引入 | 变动面=GET /changes 轮询 10s→30s 封顶（`use-live-changes` 4B-2 退避）+会话切换/run 收尾/回焦/事件刷新；渲染进程无工作区 FS 面（远端 SSH 工作区无本地路径），改动源恒在 daemon 侧（D127 裁定） |
| GUI 内嵌浏览器 | Electron `<webview>` | 已引入 | Web 标签真实页面；页签常驻池按座位+会话复合键常挂（poolKey 单点）、登录态按会话持久分区 `persist:sx-<浏览器键>`；收敛于 `gui/src/tabs/WebTab.tsx`+`WebTabPool.tsx` |
| GUI 可选增强 | dockerode + tree-kill | 可选增强 | 容器化执行按需引入 |

- **架构边界**：交互面只做参数解析与呈现，共用 `src/runtime.ts` 装配根，只消费 SessionEvents 与 asker 契约；IR 与契约稳定时允许整体替换开源件
- **持久化分层（TUI/GUI 双面口径）**：两会面共有的数据一律同一底层实现、同一落盘位置、共享模块单点读写；禁止各面自建私有副本或平行写面。三档落位：
  - 会话级共享：`data/sessions/<会话id>.jsonl(+.meta.json)` 一会话一档（转录/段档/影子行/等待队列全在档内）；同目录 `<id>.transcript.md` 镜像与派生 `INDEX.md`；团队板/inbox 落 `data/teams/<journalId>/`
  - 工作区级共享：`data/` 其余子目录（记忆/学习技能/KB/workspace.json），跨会话共用
  - 面私有 UI 态：与 `data/` 平级的 `gui/`、`tui/` 子目录——按会话键的档键=journal id，工作区级偏好落 `gui/ui-state.json`，应用级指针档落 `userConfigDir()/gui/ui-state.json`。判断口径：换面打开同一会话，数据仍在=共享面，消失=面私有面
- **体验基线**：快捷键符合终端惯例、输出有渲染降级、状态与错误用户可读；拿不准以「明星产品怎么做」为参照
- **引入流程**：按 §5 登记与验证；规划选型转正同步更新本表

### GUI 风格铁律

1. **圆角一致**：`--radius-sm/md/lg/xl/2xl` 全量 22px（=`--radius-composer`），面状容器与控件面一律同弧度；`--radius-xs`（5px）仅行内 code/chip/徽标；新增面状组件一律走 `--radius-*`；带边框容器以 `overflow:hidden` 裁齐内表格
2. **悬浮提示统一自定义**：hover 提示一律 `data-tip`（CSS 属性驱动），贴右缘加 `tip-right`；**禁原生 `title` 提示**（`title` 仅允许无障碍名）；测试/e2e 定位走 `[data-tip=…]`
3. **展开/收合一律平滑过渡**：可折叠区域必须高度过渡动画（grid `0fr→1fr`，`--dur-relaxed`），禁瞬切；贴底场景动画期逐帧钉底；复用 `.sx-collapse`/`.seg-collapse` 模式
4. **悬浮提示克制但图标钮强制**：可见文字已说明的元素不加提示；**裸图标按钮必须带 `data-tip`**（两段式确认钮两段各带）；图标+文字按钮不加；有截断/省略/溢出风险的文本必须带
5. **全局超椭圆圆角禁止回归正圆（全局与单件同禁）**：`corner-shape: superellipse(1.5)` 全局级联是既定视觉语言，任何理由不得撤全局规则或单件换正圆；唯一豁免=圆形语义件（状态点/转圈环/滑块拇指，app.css G14.207 豁免组）。毛刺修复手段：阴影收敛（浮层统一 `--elev-prominent`）、撤高亮描边环与 1px 实线边框、小尺寸件羽化边（底色移 `::before` + `blur(0.45px)`）、局部豁免仅限用户明示单一目标、浮层定位一律 `Math.round` 整数化
6. **跳转定位行级蓝亮**：跨页签/行级定位保持瞬跳（`scrollIntoView({block:'center'})`，禁平滑滑动），**页签不亮、只亮行**——落点行打 `.jump-hl` 整体蓝底半透明遮罩（浅，accent 10%，ui-util `markJumpHighlight`）：3s 自动解除、点击即灭、重复点击重新计时、同一面板同时只亮一行。触发点=各类跳转（open*Tab/openTaskFocus/openBgTaskFocus/todoLocateStable）与**顶栏计数钮**（无特定落点时点亮面板第一行，`lightFirstPanelRow`，轮询 2.5s 上限）；+ 菜单/搜索等手动开签不涉高亮
7. **图标钮尺寸、亮度与命中盒**：图标一律 ≥14px（`--icon-min`），只随界面放缩不随字号（唯一豁免=状态点内装饰符号）；亮度 ≥`--fg-icon`，禁 `--fg-secondary/tertiary` 直作图标钮色（hover 提亮到 `--fg`）；自检走 `gui/src/icon-min.test.ts`；一切图标钮 hover 背景盒 24px×24px（`.sx-iconbtn` 基准形），盒内图标仍 14px
8. **界面字号下限 14px**：一切界面文字最小 `calc(14px * var(--fz))`；唯一例外=代码内容面走 `--f-code`（缺省 12px）；字号上调后容器随之放大，已有省略的容器尺寸不动
9. **系统提示色四档**：异常=红 `--err`、警告=系统警示橘黄 `--warn`（禁改黄——警示效果是既有语言）、普通信息=默认黑白 `--fg`、成功=绿 `--ok`；行内提示与 toast 一律走这四个语义变量，禁自造色值（toast 用 `.sx-toast-ok/err/warn`）。文案配套：人性化一句话，不透露底层实现细节（steer/env/槽位等内部术语不出现在用户面）

## 13. 平台兼容性目标

「一份代码、三平台可部署」：Windows / macOS / Linux（Node ≥ 22.9）；命令执行以 POSIX sh 为基线，Windows 经 Git Bash 原生支持。机制细节见 docs/PLATFORM.md，本节只留编码强制的工程约束。

- 版本下限 Node ≥ 22.9（engines 为准），实测基线 22 LTS 与 24.x
- 路径一律 `path.join/resolve/relative` 禁手拼分隔符；子树包含判定一律走 `isWithin`（`src/paths.ts`）；命令执行收敛 `ProcessSandbox` 单点，平台分支只允许在该文件（登记例外见 `docs/PLATFORM.md` 子进程执行收敛面：工具型 git 直调、`serve/pty.ts` PTY 接缝与宿主侧生命周期/外设托管面）；pnpm scripts 零 shell 语法依赖（仅 `&&`）；glob 匹配与产物统一 `/` 分隔
- 机器强制：CI 矩阵 ubuntu+windows × Node 22/24（fail-fast: false）；`.gitattributes`+`.editorconfig` 双管 LF 契约；子进程统一 `spawn(ComSpec, ['/c', cmd, ...])`，不用 `shell: true` 与 `args` 并用（DEP0190）
- Landlock exec 写围栏 Linux-only（内核 ABI 探测），macOS/Windows 为 host 口径（ask 兜底）；隔离三态 `landlock | container | host`，auto 探测、selfcheck 上屏；`SUNSHINEX_SANDBOX=off` 一键关
- 新增平台相关行为须在本节登记差异与结论，并同步复核 docs/PLATFORM.md
- 测试命令对 shell 中立：断言前提以脚本文件或跨 shell 命令承载；shell 语义用例集中 `security/sandbox.test.ts`

## 14. 语言规范：外观双语、提示词恒英文

两条线各自独立、不得混用。

- **外观（双语，可配置）**：用户直接看到的界面呈现——TUI chrome、审批卡、系统消息、命令帮助、CLI 用法与自检输出。`--language=en|zh`（缺省 en）经 `setLanguage()` 装配前一次性设定、会话内恒定；一律 `t(en, zh)` 调用时求值，禁模块级常量冻结
- **提示词（恒英文单语，不可配置）**：凡进模型上下文的一切文案（系统提示词、工具名与描述、观察与错误、压缩摘要提示词、角色框定、生成类 goal、判据与链行）一律英文单语。理由：提示词是行为契约而非外观，单语可机械校验
- **归属判据**：只看串有无写链（`appendChain`/`observation`/`steps`）——写链→英文单语；写死且零写链、只上屏→`t()` 双语。同文件两形态可并存，不按目录一刀切
- **模型产出不译**：链行承载的模型产出正文照原样保留；我们自写的前缀与兜底文案用英文
- **机械校验**：「非 `t()` 包裹的中文字面量零出现」于提示词与链产出面。豁免：项目专名与功能性非 ASCII（分句标点、框线字形）
- **产出语言（模型自判）**：生成文档/答复正文/代码注释/提交说明由模型按当前项目既有文档风格自判，产品侧不设配置项
- **daemon 回执产出**：serve 层命令回执与 notice/pump 提示恒英文单语字面量，不走 `t()`；例外=不可控动态照原样透传。渲染权在前端：GUI 用 `t()` + 固定头模式表（`gui/src/i18n-notice.ts`），TUI 在展示层 `t()`。模式表与 daemon 文案人工同源、两处同添（`i18n-notice.test.ts` 为防脱节锚）
