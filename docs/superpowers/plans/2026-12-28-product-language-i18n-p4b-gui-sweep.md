# 产品语言 P4b（GUI 全量清扫）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** gui/src 剩余 ~2,285 处内联 `t(en, zh)` 与 32 个 BiText 数据表（493 对字面量）全量迁入语义 key 词库；清扫核算守卫（位点计数 allowlist 只减不增 + 逐文件值保真对账）达到 gui/src 内联 t() 清零（豁免面登记）；BiText props 契约（MultiSelect/placeholder）退役。

**Architecture:** **批次协议**——每批按域迁移一组文件（键登记进 messages/<domain>.ts、值从被迁源逐字搬运、调用点 `t(en,zh)`→`msg(key)`、BiText 表→键+渲染期 msg/entryTexts、测试断言随值域更新），批后跑门禁并收缩清扫核算 allowlist。**清扫核算**（Task 0 建机检）：①位点守卫（gui/src 非测试文件 `\bt\(` 计数 allowlist 双向相等，只减不增）；②值保真守卫（逐文件用既有 i18n-catalog 扫描器提取该文件 (en,zh) 对，断言每对已被新索引键保真覆盖或在豁免清单）。豁免面（登记理由）：controls MultiSelect 外部 props 契约、i18n-notice contextBlock 分支、i18n 测试/生成物等。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.12、node:test、React 18 + Vite/vitest；零新依赖（扫描复用 scripts/i18n-catalog.mjs 的 TS AST 提取器）。

**Spec:** `docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（P4 = §5.2 P4 行；守卫 = §6.3；术语 = §4.2）

## 前置事实（执行者必读，源自 P4b 摸底，HEAD 176630e9）

- **存量**：gui/src 154 文件 **2,285 处 `\bt\(`**；BiText 数据表 **493 处 `en: '`**/32 文件；旧 KV 目录 2,011 对；新索引 276 键。
- **已迁净零文件**：AgentsPane.tsx=0、settings-groups.ts=0、settings-search.ts=0（t() 口径）；controls.tsx=2（MultiSelect allLabel/noneLabel props）；SettingsForm.tsx≈16（placeholder BiText 消费）；StoragePane.tsx=24（CACHE_ITEMS 表）。
- **特殊形态**：模板插值 t() 128 处（tool-entry-data 9、EntryViews 8、ProvidersPane 7…）；App.tsx searchActions 用 `` `${a.en} ${a.zh}` `` 做模糊匹配（迁移须同步改 entryTexts 双语匹配面）；BiText 消费全部为渲染期/调用期 `t(pair.en, pair.zh)`。
- **跨文件共享串**：如 `Default workspace` 出现在 6 个测试文件锚——键去重按「值同文共用一键」，测试锚由值不变自然保持。
- **zh 钉测试 28 个**（setLanguage('zh') 断言串值）——值逐字规则下自然保持绿。
- **P2/P3 已就绪**：`msg/describe/entryTexts`（gui/src/i18n.ts 转出）；渲染器 sidecar 链；LEGACY_PATTERN_COUNT=0 终态；emission allowlist 双向守卫形态。
- 已知预存在失败（裁定不阻断）：superellipse-aa、Chat 编辑卡（GUI）；e2e/serve real-daemon 并行负载 flake 族（隔离绿即认）；2 插件产物测试（束未建时）。

## Global Constraints

- **值逐字红线 + 机检保真**：键 en/zh 值从被迁源逐字搬运（含标点/省略号/全半角）；**清扫核算值保真守卫**机检兜底——每个被迁 (en,zh) 对必须能在新索引中按值精确命中（Task 0 的对账守卫），杜绝人工搬运漂移。
- **键命名**：`<域>.<主体>.<角色>`（spec §3.1），域前缀按下表批次域映射；角色 ∈ label/button/error/status/title/hint/placeholder/aria/desc/state；同文跨文件共用一键（值同文去重）；键未发布，批次内可改名。
- **零行为变化**：渲染输出逐字不变（值逐字+调用时求值）；`--json`/WS 契约不变；零新依赖。
- **生成物纪律**：改 messages/locales → `src/i18n/generated/*` 随任务提交；旧 KV 目录随迁移对缩减（缩减对账入报告）。
- **P 逐字规则**；每任务收尾 `pnpm build` + 目标测试绿 + GUI 相关套件 + 提交（只 add 本任务文件）。
- **测试模板**：`pnpm build && pnpm --dir gui run typecheck && pnpm --dir gui exec vitest run <相关测试>`；主仓侧 `node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs dist/i18n/messages.coverage.test.js`（每批追加键断言）。
- 已知预存在失败（裁定不阻断）：superellipse-aa、Chat 编辑卡；e2e/serve 并行 flake 族（隔离绿即认）。
- 提交信息中文 conventional；本计划为 P4b 单一计划（15 任务），P4c（TUI chrome+CLI）/P4d（creator skills+扫描器收缩）另行出计划。

## 批次协议（每个批次任务共同遵守——执行者把本节当 SOP）

1. **提取**：对批次文件逐个跑 `node -e "const{scanFile}=require('./scripts/i18n-catalog.mjs');console.log(JSON.stringify(scanFile('<file>'),null,1))"` 得 (en,zh) 对清单（含模板串的以源码形态人工补齐动态参数）。
2. **登记**：按域命名规则在 messages/<domain>.ts 登记（surface 按角色；context 英文一句话）；同文已登记键直接复用（grep 词库确认）。占位符插值 `${x}` → `{x}` 占位符（params 类型：数字用 number）。
3. **迁移调用点**：`t(en, zh)` → `msg(key)` / `msg(key, params)`；t() import 改 msg（保留文件内其他用途）。BiText 表 → 删除表，消费点 `t(pair.en, pair.zh)` → `msg(key, params)`；模糊匹配/搜索拼接面改 `entryTexts(key)` 双语面。
4. **测试更新**：值逐字 ⇒ 断言自然绿；如断言钉的是旧值形态（如 'zh-CN'）按值域事实最小修正并披露。
5. **核算收缩**：sweep allowlist 文件计数更新；值保真对账守卫保持绿。
6. **门禁**：`pnpm build` + GUI typecheck + 批次文件相关测试 + 全 GUI 套件一次 + coverage/generator node tests。
7. **提交**（中文 conventional，报告列全偏差）。

## 文件结构（本计划新增/修改总览）

```text
src/i18n/messages/{provider,mcp,channel,voice,agent,team,schedule,expose,group,welcome,sidebar,tabs,files,composer,chat,settings,app}.ts  # 各批域文件扩充/新建
src/i18n/messages/index.ts + locales/en.ts + zh.ts   # 聚合与双语（每批）
scripts/i18n-sweep-coverage.mjs           # 新建：清扫核算（位点计数 + 逐文件值保真对账）
src/i18n/sweep-coverage.test.ts           # 新建：spawn 脚本断言（Task 0）
src/i18n/sweep-manifest.json              # 新建：豁免/deferred 清单（收缩式）
gui/src/...（批次文件清单见各任务）         # 调用点迁移
AGENTS.md + spec 状态行                    # Task 15
```

---

## Task 0: 清扫核算基础设施（位点守卫 + 值保真对账 + 豁免清单）

**Files:**
- Create: `scripts/i18n-sweep-coverage.mjs`
- Create: `src/i18n/sweep-coverage.test.ts`
- Create: `src/i18n/sweep-manifest.json`
- Modify: `package.json`（`sweep:check` script 可选）

**Interfaces:**
- Produces: `node scripts/i18n-sweep-coverage.mjs --sites` → JSON `{file: count}`（gui/src 非测试文件 `\bt\(` 计数）；`--pairs --file <rel>` → 该文件 (en,zh) 对数组（复用 scripts/i18n-catalog.mjs 的 scanFile）；`--coverage` → 对账结果（每文件每对：新索引按值命中=covered / 未命中=列出）；`--check` → 跑位点 allowlist（内置于 `src/i18n/sweep-manifest.json`：`{ "files": {路径: 计数}, "exemptPairs": [文件+对指纹], "reasons": {...} }`）双向相等断言，exit code。sweep-coverage.test.ts spawn 脚本断言 allowlist 相等 + 豁免清单格式。
- sweep-manifest.json 初始内容 = Task 0 时点实测（154 文件中 t()>0 的文件计数表）+ 豁免对（controls MultiSelect props 无独立对可豁免——props 契约在 Task 14 改；i18n-notice contextBlock 分支不在 gui 扫描域外——无需豁免条目；初版豁免=空）。

- [ ] Step 1 写失败测试（spawn --check 对当前树绿；人为给某文件计数 +1 → 红）→ Step 2 实现脚本（复用 i18n-catalog.mjs 的 scanFile/extract 逻辑；位点计数用 `\bt\(` regex 口径与摸底一致）→ Step 3 确认（`pnpm build && node --test … dist/i18n/sweep-coverage.test.js`）→ Step 4 提交 `feat(i18n): 清扫核算基础设施(位点 allowlist+逐文件值保真对账+豁免清单)`

---

## Task 1: 批次·设置外观行（settings-rows + 主题/字体/背景 BiText 表 + SettingsForm 占位符）

**Files:** settings-rows.tsx(57)、bubble-theme.ts(26)、code-font.ts(21)、palette.ts(20)、font-preset.ts(20)、code-theme.ts(8)、app-background.ts(8)、SettingsForm.tsx 占位符残留(16)、settings/components(12)
**域:** `settings.*`（appearance/theme/font/bg 子族）；BiText 表整表退役→键。
**锚:** settings-defaults.test、settings-language-registry.test、FontRow/palette/code-theme 相关测试。
**预计:** ~176 位点。

按批次协议执行（提取→登记 settings.*→迁移→核算收缩→门禁→提交）。提交信息：`feat(i18n): P4b 批1 设置外观行迁词库(主题/字体/背景/占位符),位点 -176`

---

## Task 2: 批次·设置 pane A（Providers/Mcp/ExternalAgents）

**Files:** ProvidersPane.tsx(69)、McpPane.tsx(56)、ExternalAgentsPane.tsx(50)
**域:** `provider.*`/`mcp.*`/`agent.external.*`；模板插值 7+4+3 处→params。
**锚:** ProvidersPane/McpPane/ExternalAgentsPane.test（zh 断言面）。
**预计:** ~175 位点。提交：`feat(i18n): P4b 批2 Providers/Mcp/ExternalAgents pane 迁词库,位点 -175`

---

## Task 3: 批次·设置 pane B + 通道（Voice/Channels/ChannelModalForm/ChannelCard/ChannelQuickCreate/ChannelInfoBar/channel-drafts/channel-platforms）

**Files:** VoicePane(51)、ChannelsPane(37)、ChannelModalForm(52)、ChannelCard(14)、ChannelQuickCreate(10)、ChannelInfoBar(21)、channel-drafts(22)、channel-platforms(6)
**域:** `voice.*`/`channel.*`。
**锚:** VoicePane.test（zh 语音模型兼容）、ChannelsPane.test、channel 相关侧栏测试。
**预计:** ~213 位点。提交：`feat(i18n): P4b 批3 通道/语音面迁词库,位点 -213`

---

## Task 4: 批次·设置 pane C（Teams/Permissions/Plugins/Skills/Prompts/GlobalRules/Raw/SettingsShell/settings-components/SourceBadge/SubagentModelControl）

**Files:** TeamsPane(38)、PermissionsPane(28)、PluginsPane(24)、SkillsPane(18)、PromptsPane(16)、GlobalRulesPane(6)、RawPane(5)、SettingsShell(8)、settings/components(12)、SourceBadge(5)、SubagentModelControl(3)
**域:** `team.*`/`settings.permissions.*`/`plugin.*`/`settings.skills.*`/`prompt.*`。
**预计:** ~163 位点。提交：`feat(i18n): P4b 批4 Teams/Permissions/Plugins/Skills/Prompts 面迁词库,位点 -163`

---

## Task 5: 批次·定时任务群（ScheduleConfig/ScheduleCard/ScheduleRuns/SchedulePage/schedule-controls/cycle/schedule-target/use-schedule-targets）

**Files:** ScheduleConfig(60)、ScheduleCard(20)、ScheduleRuns(17)、SchedulePage(17)、schedule-controls(21)、cycle.ts(6)、schedule-target(3)、use-schedule-targets(6)
**域:** `schedule.*`（cycle.ts 的 BiText 模板拼接→params 化键）。
**锚:** ScheduleConfig.test（en 'Title is required' + zh 跟随当前会话）。
**预计:** ~150 位点。提交：`feat(i18n): P4b 批5 定时任务群迁词库,位点 -150`

---

## Task 6: 批次·远程访问/暴露群（MobileExposeDialog/use-app-expose/ExposeConnectGate + expose 残留）

**Files:** MobileExposeDialog(54)、use-app-expose(27)、ExposeConnectGate(12)、use-app-menu(1) 中 expose 相关
**域:** `expose.*`（App.test 锚 'Restoring live connection'/'Link expired'）。
**预计:** ~94 位点。提交：`feat(i18n): P4b 批6 远程访问/暴露面迁词库,位点 -94`

---

## Task 7: 批次·远程主机/存储/工作区操作（remote-host-form/RemoteHostsPane/StoragePane/use-delete-workspace/use-rename-workspace）

**Files:** remote-host-form(34)、RemoteHostsPane(31，localizeNotice 调用面不动)、StoragePane(24)、use-delete-workspace(12)、use-rename-workspace(8)
**域:** `remoteHost.*`/`storage.*`/`project.ops.*`。
**锚:** remote-host-form.test（en 'Port must be an integer'）。
**预计:** ~109 位点。提交：`feat(i18n): P4b 批7 远程主机/存储/工作区操作迁词库,位点 -109`

---

## Task 8: 批次·欢迎页/项目创建（NewSunxDialog/welcome-send-dialogs/WelcomeComposer/welcome-branch-menu/ProjectCreateDialog/DirPicker/ProjectSelect/use-welcome-*）

**Files:** NewSunxDialog(35)、welcome-send-dialogs(32)、WelcomeComposer(12)、welcome-branch-menu(13)、welcome-overlays(2)、use-welcome-send(2)、use-welcome-images(1)、use-welcome-branch(1)、ProjectCreateDialog(26)、DirPicker(18)、ProjectSelect(14)
**域:** `welcome.*`/`project.create.*`。共享串 'Default workspace' 等按值去重共用键。
**锚:** welcome-switch-send.test（'Counting branch differences'）、NewSunxDialog.test、ProjectSelect.test（6 文件共享锚）。
**预计:** ~156 位点。提交：`feat(i18n): P4b 批8 欢迎页/项目创建迁词库,位点 -156`

---

## Task 9: 批次·侧栏/项目菜单（project-menu-projects/search/util/sunx/channels/recents/ProjectMenu/archive-group/pinned-section/project-row-ui/branch-switch/use-session-picks）

**Files:** project-menu-projects(30)、project-menu-search(29)、project-menu-util(20)、project-menu-sunx(14)、project-menu-channels(8)、ProjectMenu(10)、project-menu-recents(6)、archive-group(9)、pinned-section(7)、project-row-ui(4)、branch-switch(12)、use-session-picks(12)
**域:** `sidebar.*`/`chat.archive.*`。
**锚:** project-menu 系列测试（'归档 Sunx'/'归档通道'）。
**预计:** ~161 位点。提交：`feat(i18n): P4b 批9 侧栏/项目菜单迁词库,位点 -161`

---

## Task 10: 批次·页签/文件/终端（WebTab/InsightTabs/SunxBoardTab/TaskBoardTab/DiffTab/TurnDiffTab/DirectoryTab/TabStrip/TabSearchPop/registry/TabSkeleton/tab-bits/TerminalTab/terminal-dock/AgentTranscriptTab/Files/DirBrowsePanel/use-resource-pane）

**Files:** WebTab(27)、InsightTabs(23)、SunxBoardTab(18)、TaskBoardTab(19)、DiffTab(19)、TurnDiffTab(10)、DirectoryTab(15)、TabStrip(4)、TabSearchPop(11)、tabs/registry(20)、TabSkeleton(1)、tab-bits(1)、TerminalTab(6)、terminal-dock(8)、AgentTranscriptTab(8)、Files(24)、DirBrowsePanel(9)、use-resource-pane(3)
**域:** `tabs.*`/`files.*`。
**锚:** App.test（'Reload'）、e2e.test（'Reload'）、DirectoryTab.test。
**预计:** ~226 位点。提交：`feat(i18n): P4b 批10 页签/文件/终端面迁词库,位点 -226`

---

## Task 11: 批次·聊天输入/调度/确认（ComposerPlusPanel/mention-palette/chat-composer-dock/edit-composer/ComposerPills/ComposerCard/side-chat-composer/SteerQueue/PendingCards/full-access-confirm/rewind-confirm/mode-menu/effort-slider/model-menu）

**Files:** ComposerPlusPanel(40)、mention-palette(26)、chat-composer-dock(11)、edit-composer(5)、ComposerPills(5)、ComposerCard(4)、side-chat-composer(2)、SteerQueue(16)、PendingCards(6)、full-access-confirm(5)、rewind-confirm(11)、mode-menu(10)、effort-slider(7)、model-menu(7)
**域:** `composer.*`/`chat.steer.*`/`chat.mode.*`/`model.*`。
**锚:** composer-plus-panel.test（'Sub-agents'）、Chat.test。
**预计:** ~149 位点。提交：`feat(i18n): P4b 批11 聊天输入/调度/确认面迁词库,位点 -149`

---

## Task 12: 批次·工具行/产物/渲染（tool-entry-data/tool-entry-body/tool-entry-media/ToolEntry/tool-names/ToolGroups/ArtifactsStrip/artifacts.ts/pages.Artifacts/md-render/diff-lines/office-summary/RunFooter/PlanCard/PlansTab）

**Files:** tool-entry-data(12)、tool-entry-body(14)、tool-entry-media(3)、ToolEntry(10)、tool-names(65 BiText)、ToolGroups(2)、ArtifactsStrip(7)、artifacts.ts(5)、pages/Artifacts(3)、md-render(19)、diff-lines(3)、office-summary(8)、RunFooter(11)、PlanCard(11)、PlansTab(2)
**域:** `tool.*`/`artifacts.*`/`chat.render.*`/`plan.*`。tool-names 65 对 BiText→`tool.name.<toolId>` 键；App searchActions 模糊匹配面同步 entryTexts。
**锚:** tool 相关展示测试。
**预计:** ~188 位点。提交：`feat(i18n): P4b 批12 工具行/产物/渲染面迁词库(含 tool-names 表),位点 -188`

---

## Task 13: 批次·聊天顶栏/群聊（ChatTopbar/chat-topbar-title-card/ChatRail/chat-transcript/use-chat-*/chat-reducer/group-message-view/group-side-panels/GroupChatPage/group-page-parts/NewGroupDialog）

**Files:** ChatTopbar(23)、chat-topbar-title-card(8)、ChatRail(4)、chat-transcript(2)、use-chat-notify(2)、use-chat-images(2)、use-chat-undo(1)、use-chat-title(1)、use-chat-fold(1)、chat-reducer(1)、group-message-view(4)、group-side-panels(12)、GroupChatPage(20)、group-page-parts(48)、NewGroupDialog(9)、pages/Chat(1)
**域:** `chat.topbar.*`/`group.*`。
**锚:** Chat.test、ChatTopbar 系列测试、group-chat-page.test、group-page 相关（'归档 Sunx' 等已在批 9 键则复用）。
**预计:** ~138 位点。提交：`feat(i18n): P4b 批13 聊天顶栏/群聊面迁词库,位点 -138`

---

## Task 14: 批次·应用壳/杂项（App/App-shell-panes/CommandPalette/NavButtons/modal-shell/clamp-block/window-shell/ImageLightbox/context-ring/ui-util/cache-clear/use-raw-editor/search-kit/pages.Chat 残留/connection/controls MultiSelect props 契约/SkillsPane 残留等零散）

**Files:** App(4+15 BiText searchActions)、app-shell-panes(14)、CommandPalette(6)、NavButtons(2)、modal-shell(1)、clamp-block(1)、window-shell(1)、ImageLightbox(9)、context-ring(16)、ui-util(8)、cache-clear(3)、use-raw-editor(1)、search-kit(2)、controls.tsx MultiSelect props(2)、connection(1)、余量零散
**域:** `app.*`。searchActions 模糊匹配 `entryTexts` 化；MultiSelect props 契约改 plain string（调用方 msg()）。
**预计:** ~110 位点。提交：`feat(i18n): P4b 批14 应用壳/杂项收尾迁词库(MultiSelect props 契约退役),位点 -110`

---

## Task 15: 清扫核算终态 + 锚点/状态行 + 全量验证

**Files:**
- Modify: `src/i18n/sweep-manifest.json`（终态：gui/src t() 位点仅剩豁免面——i18n.ts 注释、i18n-notice contextBlock 分支测试面等，逐一登记理由）
- Modify: `AGENTS.md`（§15 P4b 行）+ spec 状态行（`P0–P4a 已落地，P4b 已落地…`）
- 验证：`pnpm build`；sweep-coverage 全绿（位点豁免面清零或全豁免）；值保真对账全绿；`pnpm arch-check`；`pnpm selfcheck`；GUI typecheck + **全 GUI 套件**；`pnpm --filter sunshinex-shell run test`；`pnpm gui:build`；`pnpm test` 全量；旧 KV 目录对账（残余=src/tui+src/cli 面，P4c 辖区——数量入报告）。
- 提交：`docs(i18n): 登记 P4b 清扫终态(gui 内联 t 清零/豁免面登记),spec 状态推进`

---

## 自审记录

- **spec §5.2 P4 行覆盖**：硬编码清零=清扫核算守卫终态；说明文案入 description=批内协议（hint 类字符串登记 description 或独立键由实现者按 §4 判定，报告披露）；creator skills --keys=**P4d**（表头拆分登记）；旧扫描器收缩=**P4d**（P4b 后旧目录仅余 TUI/CLI 面）。
- **规模应对**：逐键枚举不可行→批次协议+值保真机检（Task 0 对账守卫）取代人工对照；实现者按 SOP 执行，控制器按批评审。
- **值保真**：逐字规则 + Task 0 机器对账双保险（对账=每对按值精确命中索引）。
- **跨文件共享串**：值同文共用键——先 grep 词库再登记（SOP 第 2 步）。
- **已知风险**：①同文串在不同语境 zh 不同（如 'Open' 打开/公开）——SOP 要求按语境登记不同键（spec §3.1），实现者遇到时以消费语境判定并报告；②测试断言值域漂移——值逐字下仅形态类断言需动；③大 diff 评审负荷——每批 -100~250 位点、独立评审门。
