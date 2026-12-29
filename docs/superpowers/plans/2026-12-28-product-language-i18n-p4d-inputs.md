# P4d 计划输入持久登记（P4b 终审裁定）

- **日期**：2026-12-28
- **来源**：P4b（GUI 全量清扫）全分支终审裁定——两项 Important 均为披露/登记缺口，按「值逐字红线」不可在本波代码修复，转化为 P4d 计划输入的持久登记
- **消化方式**：P4d 出计划时须逐项消化；消化完成后本文档归档
- **裁定背景**：终审判定为「small docs commit alongside the already-due RULE-ANCHORS consolidation at merge」；RULE-ANCHORS 归并在合并环节执行，本波先建本文档使义务在合并前持久可见
- **关联规格**：`docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（术语 §4.2、守卫 §6.3）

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

## 二、同值重复键惯例裁决 + 生成器警告

- **现状**：现存约 20 组同 (en, zh) 重复值键——批 7 去重后批 8–14 回升。
- **根因**：批次域前缀规则与「值同文共用一键」去重规则对跨域串的冲突未裁决，执行者各批自行取舍导致反复。
- **P4c 增补实例（Task 9 补登，防遗失；随批次 ledger 归档的近碰撞对并入本节既有族）**：
  1. `graph.gate.approved/rejected/waitingApproval` vs `approval.action.*` 卡动词族（Task 8）——值异文（`Approval granted: {label}` 带 label 参数 vs 卡动词）、语境异（gate 节点终态回执 vs 审批卡按钮）；P4d 裁决是否承认「回执 vs 按钮」为合法孪生语境。
  2. `tui.browse.running` / `tui.spinner.awaitingApproval` vs `tui.status.state.running/awaitingApproval`（Task 4）——全等同值异名键；撞的 status.state.* 是 StatusBar Record 特殊消费族，直接复用会混淆状态标签与组件词。
  3. `cli.common.enabled/shadowed` + `cli.prompts.titleHead` vs 批D `cli.channels.enabledHead` / `cli.sunx.shadowedHead` / `cli.sunx.titleHead`（Task 6）——CLI 表头词跨命令同文（enabled/shadowed/title）；合并需动批D 文件，超出批E 清单故保留登记。
- **P4d 义务**：
  1. 裁决惯例：canonical 共享键 vs 认可的域孪生键（何时允许同值两键并存、以哪个为准）。
  2. `scripts/i18n-build.mjs` 增同值警告（**非门禁**，只提示不阻断）。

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
