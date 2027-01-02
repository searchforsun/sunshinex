# 仓库目录地图（REPO-MAP）

> 2026-12-16 自 AGENTS.md §3 外迁（搬家零删减）；主干分层在 AGENTS.md §3。
> 新增/删除目录与文件按 TECH-DEBT E 类登记本图。

```text
src/
  index.ts            # package.json main 库导出面（loadSettingsChain/buildModel/buildHarness 再导出，零副作用；可执行入口唯一落 cli/index.ts）
  cli/                # CLI 执行面（commands/：selfcheck / run / pipeline / serve / paths / skills(list/remove/install) / kb-index / plugins / agents / teams / mcp / providers / voice-models / external-agents / prompts / rules / settings / channels / sunx / projects / remote-hosts / expose / permissions / i18n）
  entry-shared.ts     # 入口共享中性叶（CliArgs 形/flagList 归一/--worktree 装配前解析；cli/tui 两入口共引）
  types.ts            # 全局共享类型（新增共享类型一律在此登记）
  result.ts           # Result 统一结果类型
  runtime.ts          # 运行时装配根（buildHarness 单点；CLI/TUI/GUI 三面共用）
  paths.ts            # 路径工具单点（isWithin 子树判界，§13）
  textmatch.ts        # 文本匹配原语单点（escapeRegExp/globToRegex）
  shellquote.ts       # POSIX 单引号转义单点（外部 agent 命令拼装与 taskboard 外部执行体共用）
  frontmatter.ts      # 简易 YAML frontmatter 词法叶（skills/agent-defs 共用）
  rate-guard.ts       # 发送方滑动窗限流闸单点（RateGuard 60s/5 条——sunx 对等与团队消息共用；逃生通道由调用方豁免/写进错误）
  slug.ts             # slug 折叠单点（ASCII 小写折叠）
  ids.ts              # 统一随机标识单点（2026-12-08 裁定「前缀_UUIDv4」——newId(prefix)/randomUuid，主仓+GUI 两侧共引；实体/nonce 全走此，密钥与名字类除外）
  idstamp.ts          # UTC 紧凑时间戳单点（images-cache 缓存文件名）
  i18n/               # 产品语言库：语言状态+msg/describe 渲染入口+格式化辅助；messages/ 语义 key 定义 · locales/ 双语译文 · generated/ 构建产物（查询索引+壳 JSON，勿手改）· validate/format；外观双语单一入口 msg(key, params)（§14）
  images.ts           # 图片附件共享面（≤8 张/校验/钳制；serve+TUI+GUI 单源）
  warning-filter.ts   # node:sqlite ExperimentalWarning 定点过滤（入口首 import；拒全局静音）
  config.ts           # AGENTS.md 解析器
  catalog/            # 设置存储结构化单点（providers/agents/teams/plugins/mcp/skills/approvals/permissions/voice-models/external-agents/prompts/sunx 模板读写面 + watch；两级合并读 + 结构化写，CLI/TUI/serve 共用）
  config/             # settings.ts 两级装载、root-scheme（ssh:// root 谓词单点）、data-dir（sunxDomainDir/channelsContainerDir/daemonStateRoot 等域目录单点）、channels/channels-schema 键解析、effort/request-params/permission-rules/mcp-parse 校验词法叶、agent-teams/permissions/providers/termination/memory/plugins/image-history/voice-models（语音模型清单解析：mode=stream|batch、params 校验、两级整键遮蔽、active 解析零默认）/external-agents（外置智能体清单解析：20 家预置缺省展开+逐键覆盖、preset 来源键回显（预置卡片对位）、preset env 缺省+条目 env 逐键覆盖合并、宽容解析跳条目逐条告警、env ~/$ENV: 展开、恒全局档、model/mode/config 会话默认值三键、registry 来源登记字段）、external-agent-presets（二十家预置纯数据表单源零 node 依赖——gui 直 import 防浏览器束炸；13 家 npx ACP 预置带 registryId 映射）、external-agent-probe（安装态探测：acp initialize 握手注入展开后条目 env）、acp-registry（ACP Registry 安装源：registry.json fetch 宽容解析 5s 超时、npx/uvx 形直装命令返回、binary 形下载+sha256 校验+tar 解包+entry.cmd 解析为可执行绝对路径，fs 错误归 Result）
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
    subagent.ts       # 子智能体执行单元（spawn 工具面 + fork 执行/回写/预算/并发护栏；external 分流零 fork 直达外置 runner）
    teammate/         # 智能体团队运行时（teammate.ts Teammate 长驻执行体+TeamRegistry/teammate-tools.ts 成员派生工具面/message-tools.ts send_agent_team_message 双面工具；板数据面归 taskboard/）
    promote.ts        # 插入发送让路门（前台 exec 在途转后台/阻塞工具让路，ProcessSandbox/execInteractive 双通道）
    tool-args-progress.ts # 工具入参渐进呈现（长参工具观察行前缀）
    external-agents/  # 外置智能体执行（runner：并发信号量护在飞 turn + ACP 常驻会话表/帽/TTL/LRU 淘汰/control/openSession（建会话不 prompt：幂等/跨档案校验/帽准入）/别名/dispose + cli/acp 传输分派 + 续跑登记册双键 32 FIFO；acp/：SDK 连接/行过滤/update 归约/ask 桥/ExternalSession 状态机；transports/ cli 子进程 headless；dialects claude/codex 事件翻译；semaphore 并发帽单点）
    worktree.ts       # git worktree 单点模块
    prompts/          # 提示词模板单点（shared 稳定段共享行）+ 槽位注册表（registry：七槽三态 call-time|chain-tail|session-frozen，两级文件覆盖解析单点）
    knowledge/        # 本地向量知识库
    security/         # guard/policy/rules/modes/sandbox/chain + landlock（Linux 写围栏）/ssh-sandbox（ssh:// 远程工作区工具执行后端）/websearch-endpoint
    context/          # loader/messages（buildMessages 单点）/breakdown/window/summarizer/drift-detector/compaction/index.ts 门面
  loop/               # engine.ts 闭环引擎、nodes.ts 四类节点+/goal 判据、templates.ts
  graph/              # engine.ts DAG 拓扑、nodes.ts、agents.ts、templates.ts
  model/              # adapter.ts 适配器契约+薄壳+工厂（createModelAdapter）；transport.ts 传输底座（协议无关 HTTP 面）；wire-profile.ts wire profile 闭集接口+分帧器；wire.openai.ts openai profile；wire.anthropic.ts anthropic profile（Messages API 原生形态；parseDataURL 共用件 google 复用）；wire.google.ts google profile（Generative Language API 原生形态）；effort.ts 七档阶梯降级；router.ts 三档算力路由；catalog.ts ModelSwitcher（换内芯热生效）；request-params/chat-stub
  eval/               # 长任务基准集数据面
  taskboard/          # 智能体团队域数据面（model/board/store/team-registry/inbox/file-inbox/leader 收件名哨兵零依赖叶/translate/crash 崩溃注入夹具；成员运行时面居 harness/teammate/）
  delegation/         # 委派投影（spawn/后台/graph 节点统一生命周期，TUI/GUI 同源）
  session/            # 会话内核：kernel.ts（applyEvent 纯 reducer）、journal.ts（会话档持久化域宿主：v3 段级行事件词汇/解析重放/列表索引/分支复制，jsonl 逐字节权威 + transcript.md 镜像 + INDEX.md；写面 journal-writer.ts〔SessionJournal 缓冲批量落盘+读-your-writes 注册表〕与原语叶 journal-base.ts〔sessionsDir/newSessionId〕公开面经 journal.ts 再导出）、seglog.ts、runtime.ts（TUI/GUI 共用）、front-steer.ts（插入发送让路广播）、wake.ts/timer.ts/wake-host.ts（bg-wake 唤醒与定时）
  serve/              # GUI daemon：HTTP+WS 控制面（恒回环）、静态资源、PTY 中继、catalog 配置热载；transcribe.ts（POST /transcribe 批量语音转写代理：voiceModels 首个 enabled batch 条目）、voice-stream.ts + voice-stream-wire.ts（/voice-stream 真流式语音 WS：OpenAI Realtime transcription 标准协议单实现，零厂商方言；wire 叶共享常量/帧类型供 GUI 同源 import）、voice-models-probe.ts（语音模型兼容性探测：OpenAI 标准协议断言——配置后自动测试，不兼容 toast+禁用）、voice-upstream.ts（语音三面共用传输原语：鉴权头/错误摘要/error 事件 detail/batch multipart 表单）、config-handlers.voice-models.ts（PUT /settings/voice-models/op 单条目操作 + POST /settings/voice-models/probe）、config-handlers.external-agents.ts（PUT /settings/external-agents/op 单条目操作（含 initialize 预置卡片初始化：registry 映射预置取安装决议回写条目（npx/uvx 命令行；binary 下载解包绝对路径）+ 本地预置补建档 + probe 信息性回执）+ POST /settings/external-agents/probe 安装态探测 {id|preset}：ok/not_installed/handshake_failed/error 闭集）、session-handlers.external-sessions.ts（GET /session/:id/external-sessions 常驻会话视图列表 + POST /session/:id/external-sessions/op 七 action：open/prompt/status/set/cancel/close/reopen——open 自动命名 ext-<specId>-<n>、prompt fire-and-forget 30min deadline）、session-goal.ts（/goal 目标域：goalsSnapshotOn/ensureGoalsLoadedOn/syncGoalsMetaOn/emitGoalFrameOn 快照与帧面 + controlGoalOn pause/stop/resume/adjust 控制面 + beginGoalRunOn/goalNodeHooksOn/finishGoalOn submit 运行块三件〔开轮建档/续档+名称程序性回填、agent/check 成对节点钩子+轮次头 marker 泵、迭代终态+goalEndIntent 优先映射+终态回执泵；闭合同组局部态经 GoalRunState 袋承载，goal-name.ts 名称回填小调用〕）、remote-config.ts（ssh 远程工作区配置面镜像管理器：pull/write-through/unlink-through + ensureRemoteMirror）；schedules/（daemon 级定时任务引擎：落点三种=项目建席/SUNX/通道，schedules.json 落 userConfigDir）；channels/（IM 通道域：飞书·Telegram 适配、绑定会话双向收发+扫码快建（quickcreate），落 channelsDir 独立容器）；remote/（SSH 远程工作区子包：connection-pool 连接池/deployer 部署器+远程 node 自动安装/launcher/protocol-session sunx-remote 帧协议/handlers+server 运维面/host-store 主机档/backend-factory（经 config/root-scheme 分派 ssh:// root）/testkit）；expose.ts（手机远程访问：cloudflared 快速隧道 + 自定义域名命名隧道（customHost/customToken 永久链接）+ 长期 token 单消费槽，expose-state.json 落 daemonStateRoot）；sunx-groups.ts/sunx-peers.ts（群组域与对等投递：群存储+房间折叠/跨 Sunx 消息）、groups-handlers.ts（/sunx/groups 八端点 HTTP 面：群 CRUD/详情 rev/房间读搜/发送+删除收编，GroupsHandlerIo 注入——D31 io 注入 handler 族同形）、journal-attach-handlers.ts（/sunx/attach+/sessions/attach-by-id HTTP 面+boot sunx 舰队活跃扫〔容器全域 activate:false 后台开座——中断恢复轮/会话内定时唤醒免点击自动执行，归档域跳过〕journalId 开座域三件：JournalAttachHandlerIo 注入——D31 io 注入 handler 族同形，attachSunxRuntime 开座缝留宿主）、workspace-registry.ts（/workspace 候选面）；/sunx 域路由（sessionKind 'sunx'）；retention/cache 清扫面
  storage/            # 本地 JSON 存储底座；archive.ts（归档读写单点）；atomic.ts（同目录 tmp+rename 原子写原语单点）
gui/                 # 浏览器 GUI 前端（React 18 + Vite 工作区包；直接 import 主仓 TS 源保类型同源）；surfaces/（A2UI/MCP Apps/动态 HTML 三族沙箱呈现子系统：blocks/catalog/render 渲染面+block-controller/catalog-registry/draft-salvage/host-bridge/manager/runtime-store/sdk-contract/jsonl/replay 支撑面+html-app/（html-runtime 纯函数层：HTML_APP_* 常量/prelude 注入/消息解析；HtmlAppHost 双层代理 iframe 宿主；HtmlAppBlock 围栏块+灯箱缩放态；register 懒注册）+mcp-app/+surfaces.css）；@ 面板词法/调色板层（mention-lexer/mention-palette/ref-palette）与中性组件 components/（entity-ref、agent-logo 外置/内置智能体图标单点、persisted-registry、use-chat-ref-entries、use-session-picks、welcome-logo）；ext-agent-logos.ts（外置智能体呈现面单点：20 家预置 logo/名称表（command 精确对位+npx 条目按 args 包@版本特征对位，无 logo 预置 Bot+name 兜底）+条目注册镜像+label 路由表）、assets/agents/（七家官方品牌 SVG，?raw 内联 currentColor）、assets/fonts/（内置字族 @font-face 源：字体预设全部拉丁字族 latin 子集 woff2——Geist Mono/Inter/JetBrains Mono 等 24 族，SIL OFL/UFL-1.0/MIT，font-preset/code-font 管线消费、按所选预设懒加载；默认 Codex 对标（系统界面字 + Geist Mono 代码字）；纯 CJK/平台专属族不打包，经 font-availability.ts 探测本机安装后按可用性过滤下拉）
shell/               # Electron 桌面壳工作区包（托盘/全局快捷键/无边框窗控/NSIS 打包；壳与主仓零编译期耦合）
plugins/             # 插件工作区根（内置插件 plugin.json + schema 校验：browser-use/computer-use/sunshinex（首启播种到 ~/.sunshinex/plugins/<插件id>/，sunshinex 二十五种子技能默认启用）；用户级根 ~/.sunshinex/plugins/；指南 docs/PLUGIN-DEV.md）
examples/mcp-apps/expense-ledger/  # 本地费用报销台账 MCP Apps 生产级示例服务（SQLite 持久化/金额分单位/审批状态机/审计日志/严格校验/交互看板 + 自动化测试；说明见目录 README）
scripts/             # 构建/门禁/验证脚本（clean-dist、run-tests、bundle-remote-server、ensure-vendor、sync-versions、eval-run、arch-check R1–R6（含 AGENTS 行数上限）、i18n-build（词库编目+unused 报告）/i18n-guards/i18n-sweep-coverage 三守卫、install-builtin-plugins（npm postinstall 播种）、gui-verify/ CLI+lib+features 驱动器）
docs/                # 规范与手册（Arch-Plan、GOAL、HARNESS-BACKLOG、VERIFY-GUI + verify-gui/features、REVIEW-PROTOCOL、PLUGIN-DEV、ROADMAP、TECH-DEBT 等）
docs/agents/         # AGENTS.md 分出的规则文档（RELEASE-DEPLOY、DEPS-LEDGER、GUI-STYLE、REPO-MAP、PLATFORM、PREFIX-CACHE、RULE-ANCHORS）
.sunshinex/skills/    # 项目级技能目录（{id}/SKILL.md；.agents/.claude/.codex/.cursor 同形兼容根见 §6）
.sunshinex/teams/     # 项目级智能体团队目录（{id}/team.md，正文=章程；两级遮蔽见 §6）
.sunshinex/agents/    # 项目级子智能体目录（{id}/agent.md；全局 ~/.sunshinex/agents/ 垫底→项目级就近遮蔽；enabled:false 装配期剔除；畸形文件整次 fail-fast）
.sunshinex/prompts/   # 项目级提示词槽位覆盖（{slot}.md；全局 ~/.sunshinex/prompts/ 垫底→项目遮蔽；mode: append|replace；槽位注册表见 harness/prompts/registry）
AGENTS.md            # 项目指令文件（/init 生成与维护）
CLAUDE.md            # 一行垫片（@AGENTS.md——兼容仅认 CLAUDE.md 的环境）
```
