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

- **现状**：creator 面存在 12 词 zh 歧义（Env key / Env value / Ask 等英文词在 zh 语境下含义不定）。
- **P4d 义务（终局）**：经 `--keys` 迁移消除该有界集。
- **过渡期**：skill zh 回退英文的处置已登记（现行有效，P4d 消化后退役）。

## 六、新守卫建议（spec §6.3 落地）

1. **内部术语上屏扫描**：对上屏词库值扫描禁词（快照/压缩块/槽位/daemon 等内部术语）——可机检捕获本批第一节这类术语违规，防止复发。
2. **gui/src 裸用户字面量扫描**：现行位点计数守卫只钉 `\bt\(`，新增硬编码字面量或 `{en,zh}` 形态数据表不可见——settings-search.ts 即活证。须增扫描面把两类形态纳入可见性。

## 七、合并强制簿记（汇总防丢）

以下三条已在 §15 三行登记，此处汇总防丢；均在合并环节强制执行：

1. **§15 表归并**：worktree §15 表 P0–P4b 六行归并进 `docs/agents/RULE-ANCHORS.md`；`AGENTS.md` 恢复主仓 150 行 / R6 姿态。
2. **sweep-manifest 空 exempt 决策重申**：sweep-manifest 空 exempt（保持 uncovered 可见，防 P4d 误豁免）的决策在 RULE-ANCHORS 归并时重申。
3. **陈旧表述收口**：`AGENTS.md` §14 末条与 §15 既存锚行的陈旧表述随归并一并收口。
