# P4d 计划输入持久登记（P4b 终审裁定，归档）

- **日期**：2026-12-28
- **归档状态（2027-01-01，Task 11）**：**§一–§十 已消化 @ P4d 终态，文档转归档**（逐节回执见下表；附录保留为档案）
- **消化计划**：`docs/superpowers/plans/2026-12-30-product-language-i18n-p4d-adjudication.md`（计划提交 `ebdf79a4`）
- **来源**：P4b（GUI 全量清扫）全分支终审裁定——两项 Important 均为披露/登记缺口，按「值逐字红线」不可在本波代码修复，转化为 P4d 计划输入的持久登记
- **消化方式**：P4d 出计划时须逐项消化；消化完成后本文档归档
- **裁定背景**：终审判定为「small docs commit alongside the already-due RULE-ANCHORS consolidation at merge」；RULE-ANCHORS 归并在合并环节执行，本波先建本文档使义务在合并前持久可见
- **关联规格**：`docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（术语 §4.2、守卫 §6.3）

## 消化回执（§一–§十 → P4d 提交）

| 节 | 消化批次 | 提交 | 终态结果 |
| --- | --- | --- | --- |
| §一 术语规范违规键清单 | 批D + 批D2（rider）+ 勘误 | `389795d4`（批D）· `137fa432`（批D 评审勘误）· `61eefbb8`（批D2） | 九键术语收敛（上下文构成族=系统提示/指令正文/技能注入/压缩摘要/历史对话；品牌统一 Sunx；姓名→名称），上下文构成族口径统一；清单外残留术语 rider 收口，守卫禁词表出生即净 |
| §二 同值重复键惯例裁决 + 生成器警告 | 批E | `b688980e` | 规则先行入 spec §3.1；合并 43 组（48 键五面删除，2734→2686），保留 39 组逐组登记（本文档 §二终态清单）；生成器 `same-value key pairs: N` 提示行非门禁（终态 N=39） |
| §三 locale 排序归一批次 | 批F | `9b408e53` | `src/i18n/messages/` en/zh 280 处倒置一次性归位；生成物排序免疫 |
| §四 settings-search 10 对 uncovered + SPECIAL_ROWS 措辞裁定 | 批C | `f7411c7d` | settings-search 键化迁入词库并消表；KV -23 对（39→16） |
| §五 creator zh-ambiguity 有界集消除 | 批B | `18337817` | creator 十四技能 `--keys` 切换，zh 歧义有界集终局消除；钉面轮换链终止 |
| §六 新守卫建议 | 批J + 复核修复 | `4711f3f4`（批J）· `005ef8db`（复核修复） | 守卫①禁词上屏扫描与守卫②gui 裸双语字面量扫描落地，并入 `--check` 单入口；豁免 25 条双向相等、字面量基线 0 |
| §七 合并强制簿记 | 保持登记（合并环节执行） | — | 合并 dev1 时执行 §15 归并/AGENTS.md 150 行 R6 姿态/空 exempt 决策重申/陈旧表述收口 |
| §八 CLI `--json` 信封 usage 恒英文 | 批A + 计划勘误 | `5964ba73`（批A）· `6d32d440`（计划 Task1 勘误） | prompts/rules 八位点 `--json` usage 改取词库 en 通道，人类通道保持本地化 |
| §九 join 连接符延期位点清单 | 批G | `87972875` | `formatList(items)` 列表渲染能力落地（en `', '` / zh `'、'`），7 位点迁键收口，位点 -7 |
| §十 settings.ts:618 动态串残量 | 批I | `66c9e3f1` | applySettings 错误结构化（code+参数），显示面词库化，`t(err.message, ...)` 位点消出 |

## 一、术语规范违规键清单（§4.2 目标词收敛）

执行前提：**值逐字红线解除后执行**——这些键的 zh 值随 daemon 源串改写后才可改，本波值逐字纪律下不动。

| 键 | 现值 | 目标 | 依据 |
| --- | --- | --- | --- |
| `chat.ctx.instructions` | zh=`指令快照` | zh=`指令正文` | §4.2.1：不叫「指令快照」 |
| `chat.ctx.skills` | zh=`技能快照` | 目标词随 P4d 文案裁定 | §4.2.4：用户面不显示压缩块/链/槽位；建议随「上下文构成」明细行统一口径 |
| `chat.ctx.compacted` | zh=`压缩块` | 同上 | 同上 |
| `chat.ctx.chain` | zh=`会话链` | 同上 | 同上 |
| `chat.ctx.system` | zh=`系统段` | 同上 | 同上 |
| `group.menu.newSunx` | zh=`新建 SUNX` | zh=`新建 Sunx` | §4.2.1：品牌统一写 Sunx，不写 SUNX |
| `sidebar.section.sunx` | zh=`SUNX` | zh=`Sunx` | 同上 |
| `schedule.target.sunx` | en/zh=`SUNX` | en/zh=`Sunx` | 同上 |
| `welcome.newSunx.field.name` | zh=`姓名` | zh=`名称` | agent 名非人名 |

## 二、同值重复键惯例裁决 + 生成器警告（P4d 批E 已裁决——本节为终态清单）

- **原状**：批 7 去重后批 8–14 回升，P4c 终审 72 组 → 批C/D/D2 后现算 82 组/174 键；根因=批次域前缀规则与「值同文共用一键」去重规则对跨域串的冲突未裁决。
- **裁决（P4d 批E，规则先行入 spec §3.1）**：canonical 共享键为正——同语义角色且存在可承载共享语义的 canonical（通用族键或跨组件消费键）时并回 canonical；认可域孪生（指称物异、特殊消费族 Record 键表、描述承载键、跨面角色异、成对/成族破坏）为例外须登记。P4c 增补实例 1（graph.gate.* vs approval.action.*——回执 vs 卡钮）与 2（status.state.* Record 族）落保留类；实例 3（CLI 表头词）中 enabled/shadowed 并回 `cli.common.*`（canonical=通用族）、titleHead 双组件私有且无通用 canonical 落保留类。
- **批E 执行回执**：合并 43 组（48 键五面删除，2734→2686；调用点 49 处全迁，含 provider-creator SKILL.md --keys 取词串轮换；canonical 值面零变化——`notice.group.cleared` 维持非复数与原值，daemon 恒不变形模板裁定不动）；保留 39 组（下表终态）；生成器 `same-value key pairs: N (see p4d-inputs §二)` 提示行非门禁上屏（N=39）。
- **保留类终态清单（39 组，逐组一行理由；理由码：K1 指称物异 · K2 特殊消费族 Record 键表 · K3 描述承载键禁并 · K4 跨面角色异 · K5 成对/成族破坏 · K6 已登记先例）**：
  1. `schedule.target.sunx ≡ sidebar.section.sunx`（Sunx）——调度目标注册表 Record 键表 vs 侧栏节头，指称物异（K2/K1）。
  2. `settings.codeFont.geistMono ≡ settings.fontPreset.geistUi`（Geist Mono）——两个独立选项注册表的品牌选项，键随表治理（K2）。
  3. `settings.nav.mcp ≡ tui.catalog.noun.mcp`（MCP）——设置导航项 vs TUI catalog 名词族（K2/K6 跨面）。
  4. `agent.external.field.approval ≡ tui.approval.cardTitle`（Approval/审批）——表单字段标签 vs 审批卡标题，角色异（K4）。
  5. `agent.field.instructions ≡ chat.ctx.instructions`（Instructions/指令正文）——表单字段标签 vs 上下文构成标签族（context-ring/CTX_LABELS 特殊消费族，K2）。
  6. `app.block.collapse ≡ sidebar.group.collapse`（Collapse/收起）——clamp-block aria 折叠/展开成对消费族，单边并入破坏成对（K5）。
  7. `app.conn.fetchFailed ≡ welcome.branch.fetchFailed`（Fetch failed/拉取失败）——连接层错误 vs 欢迎页分支清单提示，指称物异（K1）。
  8. `app.nav.back ≡ tabs.web.back`（Back/后退）——应用级导航历史 vs Web 页签浏览历史，指称物异（K1）。
  9. `app.nav.forward ≡ tabs.web.forward`（Forward/前进）——同上（K1）。
  10. `channel.commands.none ≡ settings.effort.none`（None/不开启）——渠道命令空选项 vs effort 档位族，互不相关选项族（K1/K2）。
  11. `channel.test.code.connectFailed ≡ expose.title.gateFailed`（Connection failed/连接失败）——通道测试结果 vs expose 网关失败标题，角色异（K4）。
  12. `chat.ctx.memory ≡ settings.nav.memory`（Memory/记忆）——上下文构成标签族 vs 设置导航标题，指称物异（K2/K1）。
  13. `chat.ctx.teams ≡ settings.key.agentTeams ≡ tabs.registry.agentTeams`（Agent teams/智能体团队）——上下文构成标签族 / 描述承载键（needsDescription 行标签，K3）/ 页签标题，三角色异。
  14. `chat.notice.reconnecting ≡ tui.spinner.reconnecting`（Reconnecting {attempt}/{max}）——GUI 重连横幅 vs TUI spinner 词，角色异（K4）。
  15. `chat.render.zoomIn ≡ shortcuts.hint.zoomIn`（Zoom in/放大）——操作钮标签 vs 快捷键提示描述，角色异（K4）。
  16. `chat.render.zoomOut ≡ shortcuts.hint.zoomOut`（Zoom out/缩小）——同上（K4）。
  17. `chat.wake.taskName ≡ tui.session.wokenByTaskUnnamed`（Woken by background task/后台任务唤醒）——GUI wake 三型两臂族（task/command/subagent × 有名/无名）与 TUI 两臂族各自成族，单臂并入破坏成族（K5）。
  18. `cli.channels.failed ≡ sidebar.subagent.failed`（failed/失败）——CLI 测试结果回执 vs GUI 子智能体状态徽标（K6 已登记先例，指称物异）。
  19. `cli.externalAgents.detail ≡ tui.hints.detail`（detail/详情）——CLI 回执行标签 vs TUI 按键提示词，角色异（K4）。
  20. `cli.prompts.titleHead ≡ cli.sunx.titleHead`（title/标题）——双组件私有表头、无通用 canonical（cli.common.* 无 titleHead），任一并键皆任意绑定（K1/K5）。
  21. `cli.sunx.defaultHead ≡ tui.common.defaultBadge`（default/默认）——sunx 表头 vs TUI 徽标词，指称物异（K1）。
  22. `cli.sunx.membersHead ≡ tui.common.members`（members/成员）——CLI 表头 vs TUI 行内名词，角色异（K4）。
  23. `common.action.confirm ≡ tabs.diff.confirmArm`（Confirm/确认）——独立确认钮 vs 动作标签前缀语句片段（messages context 已登记的角色区分，K4/K6 先例）。
  24. `common.status.default ≡ settings.bubbleTheme/codeFont/fontPreset/palette.default`（Default/默认）——通用下拉缺省选项 vs 四个选项注册表各自的 default 选项，指称物异（K1/K2）。
  25. `composer.plus.filterSessionsPh ≡ schedule.placeholder.filterSessions`（Filter sessions…）——composer + 面板筛选 vs 调度目标筛选，不同功能同文占位符（K1）；schedule 侧为三占位符族成员（K2）。
  26. `mcp.error.invalidJson ≡ plugin.error.invalidJson`（Invalid JSON: {message}）——两表单域各自的 JSON 非法错误，无通用 error canonical（K1/K5）。
  27. `notice.compact.running ≡ tool.running.cmd.compact`（Compacting context/上下文压缩中）——daemon 回执 vs GUI tool.running.* Record 键表（K2/K4）。
  28. `settings.effort.medium ≡ settings.level.medium`（Medium/中）——effort 档位族 vs 模型档位族，互不相关（K1/K2）。
  29. `settings.key.terminalDock ≡ tabs.terminal.title`（Terminal/终端）——描述承载键（needsDescription 行标签，K3）vs 页签标题，角色异（K4）。
  30. `settings.nav.agents ≡ settings.nav.section.agents`（Agents/智能体）——导航条目 vs 导航分组节标题，指称物异（K1）。
  31. `shell.session.untitled ≡ welcome.heading.newSession`（New session/新会话）——未命名会话缺省名 vs 欢迎页标题，指称物异（K1）。
  32. `sidebar.subagent.running ≡ tui.browse.running ≡ tui.status.state.running`（running/运行中）——GUI 状态徽标 / TUI 清单词 / StatusBar Record 状态族（K6 先例 + K2）。
  33. `tabs.board.idle ≡ tui.status.state.idle`（idle/空闲）——看板徽标 vs StatusBar Record 状态族（K6/K2）。
  34. `tool.name.browser-click ≡ tool.name.click`（Click/点击）——browser 插件工具与内建工具两个工具的显示动词，指称物异且键随 tool-names 注册表（K1/K2）。
  35. `tool.name.browser-drag ≡ tool.name.drag`（Drag/拖拽）——同上（K1/K2）。
  36. `tool.name.browser-type ≡ tool.name.type`（Type/输入）——同上（K1/K2）。
  37. `tool.name.browser-wait-for ≡ tool.name.wait-for`（Wait for/等待至）——同上（K1/K2）。
  38. `tool.name.spawn ≡ tui.catalog.noun.agents`（Subagent/子智能体）——工具显示名 vs TUI catalog NOUN 族（K2）。
  39. `tui.spinner.awaitingApproval ≡ tui.status.state.awaitingApproval`（awaiting approval/等待审批）——spinner 组件词 vs StatusBar Record 状态族（K6 已登记先例）。

## 三、locale 排序归一批次

- **现状**：`src/i18n/messages/` en.ts / zh.ts 累计 22 处字母序倒置（P4b 多批插入引入）。
- **影响面**：生成器产物排序免疫（生成物按工具排序输出），仅源文件可读性问题。
- **P4d 义务**：源文件排序一次性归位，作为一个独立批次消化。

## 四、settings-search 10 对 uncovered + SPECIAL_ROWS 措辞裁定

- **现状**：`gui/src/settings/settings-search.ts` 是 gui 面唯一残余的词库外表（10 对 (en,zh) uncovered + SPECIAL_ROWS 表）。
- **P4d 义务**：键化迁入词库并消除该表；同时裁定 SPECIAL_ROWS 的措辞口径（属文案裁定非逐字搬运）。

## 五、creator zh-ambiguity 有界集消除

- **现状（P4c Task 9 刷新）**：creator 面存在 13 词 zh 歧义（Env key / Env value / Ask 等英文词在 zh 语境下含义不定；P4c 批F 起增 'Name'——common.field.name='名称' vs welcome.newSunx.field.name='姓名'，旧目录小写 'name' 仲裁对随迁移删除后由 legacy 兜底转入可判定歧义）。回归钉面：`src/harness/creator-skills.test.ts`（有界集 ['Name','Env key','Env value','Ask']）与 `src/cli/commands/i18n.test.ts`（zh 臂 ambiguous=['Name']）。
- **P4d 义务（终局）**：经 `--keys` 迁移消除该有界集。
- **过渡期**：skill zh 回退英文的处置已登记（现行有效，P4d 消化后退役）。
- **轮换链预警（Task 7/9）**：legacy 仲裁对随迁移清零持续推动 creator-skills/i18n 钉面轮换（批F 'name'→'Name' 即一例）——P4d 同 en 异 zh 组消除排期须**优先收口**，钉面轮换链随收口终止。

## 六、新守卫建议（spec §6.3 落地）

1. **内部术语上屏扫描**：对上屏词库值扫描禁词（快照/压缩块/槽位/daemon 等内部术语）——可机检捕获本批第一节这类术语违规，防止复发。
2. **gui/src 裸用户字面量扫描**：现行位点计数守卫只钉 `\bt\(`，新增硬编码字面量或 `{en,zh}` 形态数据表不可见——settings-search.ts 即活证。须增扫描面把两类形态纳入可见性。

## 七、合并强制簿记（汇总防丢）

以下三条已在 §15 三行登记，此处汇总防丢；均在合并环节强制执行：

1. **§15 表归并**：worktree §15 表 P0–P4b 六行归并进 `docs/agents/RULE-ANCHORS.md`；`AGENTS.md` 恢复主仓 150 行 / R6 姿态。
2. **sweep-manifest 空 exempt 决策重申**：sweep-manifest 空 exempt（保持 uncovered 可见，防 P4d 误豁免）的决策在 RULE-ANCHORS 归并时重申。
3. **陈旧表述收口**：`AGENTS.md` §14 末条与 §15 既存锚行的陈旧表述随归并一并收口。

## 八、CLI `--json` 错误信封本地化 usage 预存怪癖（P4c 批E/F 观察登记，Task 9 补登防遗失）

- **现状**：CLI 参数错误路径 `emitError('INVALID_ARG', usage(), json)` 把**本地化 usage 串**（`msg('cli.*.usage')` 求值结果）传入错误信封——`--json` 分支同样收到本地化文本，违反「`--json` 恒英文」机器契约。迁移前行为即如此（`t(en, zh)` 时代 usage 同样随语言分叉），P4c 值逐字红线下一并保形未顺手「修正」。
- **位点**：`src/cli/commands/prompts.ts` L62/L97/L124/L179（list/get/set/delete 四子命令，批E 登记 L62/L97/L124、delete 同族补登）；`src/cli/commands/rules.ts` L25/L40（同族，批F）。
- **P4d 义务**：`--json` 信封 usage 改取词库 en 通道（批E remote-hosts `invalidArg` 沿 `msg('cli.remoteHosts.usage').text` 的 json 路径改造先例已立）；人类通道保持本地化。

## 九、join 连接符延期位点清单（词库语言相关参数渲染能力缺口，Task 9 终态补登防遗失）

- **现状**：7 处残量 `t(en, zh)` 位点，同一根因——清单类插值串的连接符语言相关（en `', '` vs zh `'、'`，部分连清单前导符 `': '` vs `'：'`），词库单键单参数集无法逐字承载双形态，各留迁移期双语桥并附根因注释。sweep-manifest 计数各保留 1（i18n.ts 3）。
- **位点全清单**：`src/cli/commands/sunx.ts:392`（session updated 已应用清单）、`src/cli/commands/skills-install.ts:352`（安装技能名清单）、`src/cli/commands/mcp.ts:383`（test ok 工具清单）、`src/cli/commands/kb-index.ts:25`（未配置 env 名清单）、`src/cli/commands/i18n.ts:139/158/159`（unknown keys / unknown labels / ambiguous labels 查询错误行）。
- **P4d/P5 义务**：词库支持语言相关参数渲染能力（如连接符作 locale 参数或列表参数化形态）后，7 处收口迁键；在此之前位点计数为最强持久态（终态对账见 P4c Task 9 报告）。

## 十、settings.ts:618 动态串残量（applySettings 预存怪癖，Task 8/9 登记）

- **现状**：`src/config/settings.ts:618` fail-fast 错误行 `t(err.message, err.message)`——err 来自 applySettings 抛出的中文裸串，词库单键不可承载动态串，P4c 批G 按「宁可残量不可误迁」保留原样（根因注释在案）。sweep-manifest 计数 2（1 残量调用 + 1 既有注释行 L609）。
- **P4d/P5 义务**：applySettings 错误抛出改结构化（错误码+参数），显示面词库化；中文裸串 throw 为预存怪癖，改造涉 settings 错误域契约，随 P4d 排期。

## 附录：KV 目录残量对处置（P4d 批H 终态）

- **实测构成**（`src/i18n-catalog.generated.ts` 16 对）：QueuePanel.tsx 6 + session.ts:1010 1 + harness/prompts/registry.ts 7（`PROMPT_SLOTS` title 元数据）+ catalog/sunx.ts 2（`BUILTIN_SUNX_TEMPLATES` name/description）。（预估分账 registry 8 + sunx 1，实读为 registry 7 + sunx 2，合计仍 16 对。）
- **迁词库/随源消失（14 对）**：
  - QueuePanel.tsx 6 对（Queued messages / · PAUSED (R to resume) / empty — press I to insert / [inject] / edit / insert）——7 位点迁词库（4 个 `tui.queue.*` 新键 + 复用既有 `tui.hints.edit`/`tui.hints.insert`/`tui.page.indicator`；同值键 canonical 共享，同值组 39 不变）；t() 源消失即 KV 对消失。
  - session.ts:1010 1 对（`/init` goal）——Ruling 1：goal 本体恒英文进链（`'/init: analyze project and write AGENTS.md'` 字面量，§14），显示行已由 `tui.init.*` 键承载；t() 源消失即 KV 对消失。
  - harness/prompts/registry.ts 7 对（`PROMPT_SLOTS` title:{en,zh}）——注册表改经 `entryTexts` 读词库镜像键 `prompt.slot.*.title`（显示元数据，不进 buildMessages/提示词链，§14/§10 无涉）；字面量源消失即 KV 对消失。
- **豁免登记（2 对，纯元数据，P5 随旧 KV 目录/扫描器退役处置）**：
  - `src/catalog/sunx.ts:63` `Reverse-interview standup` / `反向采访建席`（`BUILTIN_SUNX_TEMPLATES.name` 双语元数据）：grep 词库无镜像键；内置品性模板的 name/description/charter 同属一个双语模板记录，非 t() 位点、非 sweep 域；当前仅 CLI `sunx templates list` 经 daemon 缺省 en 透出，双语元数据随模板一起治理。
  - `src/catalog/sunx.ts:65-66` `Question-driven charter building: ...` / `以提问驱动的品性构建：...`（`BUILTIN_SUNX_TEMPLATES.description` 双语元数据）：grep 词库无镜像键；GUI 创建弹窗只消费 charter（不渲染 description），描述属模板元数据；与 name 同族豁免。
- **终态**：KV 目录 16 → **2 对**（2 对均豁免登记在案）；`scripts/i18n-catalog.mjs` 实测输出 `2 pairs`。扫描器与旧 KV 目录本体退役仍按 spec P5 执行。
