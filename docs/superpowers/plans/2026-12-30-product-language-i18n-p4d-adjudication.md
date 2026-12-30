# P4d（文案裁定与残量收口）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 消化 P4d 输入文档 §一–§十 全部义务：术语收敛、同值键裁决（72 组）、locale 归一、settings-search 键化、creator 歧义有界集终局消除（--keys 切换）、join 连接符 7 位点收口、--json usage 怪癖、settings 错误结构化、两守卫新增、残量显示面清口——迁移期红线按显式清单解除，其余仍值逐字。

**Architecture:** P4a–P4c 已把 GUI/TUI/CLI/src-root 显示面全量迁词库（2731 键；sweep 残量 23 位点=17 可迁+6 扫描器伪影；旧 KV 目录 39 对逐对有主）。P4d 是裁定与收口阶段：解除显式登记的文案红线改词，补齐词库语言相关参数渲染能力（formatList），把最后 17 个真实 t() 位点清出口，KV 目录压到 0（或逐对豁免），新增两扫描守卫防复发。i18n-notice 文件本体与 --labels 别名的删除属 P5（spec :499/:589），本阶段只做状态收口。

**Tech Stack:** TypeScript strict + Node ≥22.12，node:test；词库五面（defineMessages/locales en|zh/generated catalog+shell/KV 目录）；sweep-coverage 核算（--sites/--pairs/--coverage/--check）。

**Spec:** docs/superpowers/specs/2026-12-25-product-language-i18n-design.md（§3.1 key、§4.2 术语、§5.2 阶段、§6.3 守卫、:231/:257/:514/:499/:589 P4d/P5 边界）+ docs/superpowers/plans/2026-12-28-product-language-i18n-p4d-inputs.md（义务源，§一–§十）。

## Global Constraints

- **值逐字红线的 P4d 豁免面（显式闭合清单，除此之外一律逐字）**：①§一 术语 9 键的目标词 ②§二 裁定「合并」类的键值收敛 ③§四 SPECIAL_ROWS 措辞裁定。其余一切迁移/键化仍逐字（含 §四 的 10 对 uncovered 主体、§九 7 位点、QueuePanel、chat-projection:104）。
- §14 归属判据照旧：写链面不迁；SKILL.md 属模型上下文，正文恒英文。
- KEY_RE `^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*(?:-[a-zA-Z0-9]+)*){2,}$`；新键五面同步（defineMessages/messages/locales en+zh/generated 两件）。
- `t()` 双语调用时求值、禁模块级冻结；`msg()` 唯一渲染入口。
- 每批：`pnpm build` → 涉面测试 → `pnpm selfcheck`（上屏证据）→ 生成器幂等 → sweep `--check` 绿 → 单提交（generated/manifest 同批）→ 全量 `pnpm test` 日志重定向取权威退出码（禁管道吞码）。
- 测试红=实现错（值逐字项下修实现不修断言值）；精确值 fixture 合法轮换附理由注释（批D/F 先例）。
- 提交信息前缀 `feat(i18n): P4d 批X …` / 收尾 `docs(i18n): …`；位点数以 sweep 实测为准。
- §七 合并簿记五项保持登记**不执行**（合并环节义务）。

---

## 前置事实（摸底 @ febeb22a，实现者动手前复核）

- **i18n-notice（gui/src/i18n-notice.ts，104 行）**：PATTERNS 表 P4a 已清零（43→0，撤行批注留档）；残留=①contextBlockZh 整块豁免分支（有据豁免注）②localizeNotice/Progress 对 renderNoticeText 的委托面（sidecar 优先/legacy 兜底，表空后非 context 行恒透传）。头注自登记「本文件整文件 P5 退役」——**P4d 不删文件**，只收口 AGENTS.md §14 末条的「模式表人工同源」陈旧纪律（Task 11）。
- **creator（§五）**：14 个 SKILL.md 于 `plugins/sunshinex/skills/{id}/`（CREATOR_IDS 清单见 src/harness/creator-skills.test.ts:11-26），内嵌 `sunshinex i18n --json --labels=<英文名单>` 行；`--keys` 面已在 src/cli/commands/i18n.ts（lookupKeys :90，--json 出 terms/descriptions/missing）。钉面：creator-skills.test.ts:39/:42/:95（--labels 断言+有效标签域=旧目录∪新目录 en 面）、i18n.test.ts zh 臂 ambiguous=['Name']。歧义有界集 13 词（'Name'/'Env key'/'Env value'/'Ask' 等）。
- **settings-search（§四，gui/src/settings/settings-search.ts 187 行）**：SPECIAL_ROWS 8 行裸 BiText（:31-59，16 对，注记「与 settings-rows.tsx 同文」）+ 兜底窗口（:134-160 附近 7 对）+ biTextOf（entryTexts 直读词库，先例在同文件）。P4d 文档口径「10 对 uncovered + SPECIAL_ROWS 表」。
- **术语键（§一）现值**（src/i18n/locales/zh.ts:261-270 一带）：chat.ctx.instructions='指令快照'、skills='技能快照'、compacted='压缩块'、chain='会话链'、system='系统段'；另有 group.menu.newSunx='新建 SUNX'、sidebar.section.sunx='SUNX'、schedule.target.sunx(en/zh)='SUNX'、welcome.newSunx.field.name='姓名'。**联动面**：gui/src/i18n-notice.ts CTX_LABELS（['compacted','压缩块'] ['chain','主链'] 等）与 chat.ctx.* 口径须同批统一（§4.2：用户面不显示压缩块/链/槽位等内部术语）。
- **--json usage 怪癖（§八）**：emitError('INVALID_ARG', usage(), json) 六位点=src/cli/commands/prompts.ts L62/L97/L124/L179 + rules.ts L25/L40；先例=批E remote-hosts（msg('cli.remoteHosts.usage').text 走 json 路径）。
- **join 连接符（§九）7 位点**：sunx.ts:392、skills-install.ts:352、mcp.ts:383、kb-index.ts:25、i18n.ts:139/158/159；根因=清单连接符 en `', '` vs zh `'、'`（部分连前导 `': '` vs `'：'`）。
- **settings 动态串（§十）**：src/config/settings.ts:618 `t(err.message, err.message)`；err=applySettings 抛中文裸串（:185/:188/:193 一带，动手时全量枚举 throw 面）。
- **残量 23 位点构成**：可迁 17（QueuePanel.tsx 7 真实 t()、join 7、settings:618 1、chat-projection:104 1、session:1010 1）+ 伪影 6（注释 :835 session / :102 chat-projection / :33 command-entry / L7 i18n / L609 settings + 模板串假阳性 :1076 session）。
- **KV 39 对构成（P4c Task 9 报告 §2）**：settings-search 16+7、registry.ts 7（title:{en,zh} 元数据）、sunx.ts 2、session goal 1、其余 4+2（动手时 `--coverage` 复核归因，QueuePanel 相关对在其中）。
- **session.ts:1010（/init goal）默认裁定**（缺席默认，评审可翻）：goal 本体恒英文进链（`'/init: analyze project and write AGENTS.md'` 字面量，appendInstructionLine/runTask 路径 §14 合规）；横幅显示行另立 `tui.init.*` 键随语言。
- **同值键（§二）**：机械口径（en+zh 全等）终审实测 72 组；6 组已逐名登记（p4d-inputs §二），余类级在案。生成器=scripts/i18n-build.mjs（分块渲染 index consts，头注登记 entry-line 不变量）。
- **locale 排序（§三）**：locales/en.ts、locales/zh.ts 源文件累计 22 处字母序倒置（生成物免疫，纯可读性）。
- spec 边界：creator 迁 --keys 属 P4（:257）；--labels 别名 P5 删（:514）；i18n-notice 文件/旧 KV 扫描器退役 P5（:499/:589）。

---

### Task 1: §八 CLI --json usage 怪癖收口（prompts/rules 六位点）

**Files:**
- Modify: `src/cli/commands/prompts.ts:62/97/124/179`、`src/cli/commands/rules.ts:25/40`
- Test: 沿 `src/cli/commands/*.test.ts` 既有 prompts/rules 锚

**Interfaces:**
- Consumes: 批D keyTexts 先例（skills-install 形态：`userNotice(key).text`=词库 en 通道）；remote-hosts 先例 `msg('cli.remoteHosts.usage').text`
- Produces: json 信封 usage 恒英文；人类通道本地化不变

- [ ] **Step 1**: 逐位点核对现状（六处 `emitError('INVALID_ARG', usage(), json)`），确认 usage() 返回本地化串
- [ ] **Step 2**: 改造——json 臂传词库 en（`emitError('INVALID_ARG', json ? userNotice('cli.prompts.usage').text /* 或等价 en 通道形态；msg() 返本地化 string 不可用 */ : usage(), json)`，与 remote-hosts 先例同构；en 值=改造前 en 通道逐字）
- [ ] **Step 3**: 测试——prompts/rules 各加/改一断言：`--json` 错误信封 message 与 `--language` 无关恒英文；人类通道 zh 仍出中文 usage
- [ ] **Step 4**: `pnpm build` + prompts/rules 测试绿；全量重定向取码
- [ ] **Step 5**: 提交 `feat(i18n): P4d 批A CLI --json 信封 usage 恒英文收口(prompts/rules 六位点)`

### Task 2: §五 creator --keys 切换（歧义有界集终局消除）

**Files:**
- Modify: `plugins/sunshinex/skills/{14 个 creator}/SKILL.md`（--labels 行 → --keys 行）
- Modify: `src/harness/creator-skills.test.ts`（:39/:42/:95 钉面轮换）、`src/cli/commands/i18n.test.ts`（zh 臂钉面）
- Modify: `src/cli/commands/i18n.ts`（仅当 --keys 面缺 descriptions 或歧义提示需要微调；否则零改动）

**Interfaces:**
- Consumes: `lookupKeys(keys, language)`（i18n.ts:90，terms/descriptions/missing 三返）；I18N_QUERY_INDEX（generated/catalog.generated.ts）
- Produces: creator 全部经 --keys 取词；--labels 面保留不动（P5 删）；歧义钉面轮换链终止（ambiguous 断言转空/消名）

- [ ] **Step 1**: 枚举 14 个 SKILL.md 的全部 `--labels=<名单>` 行，逐名经目录反查得稳定键（机械可映射者直取；歧义词按 SKILL 正文语境择键——'Name' 在 agent 命名语境=common.field.name、表头语境=对应 *Head 键；映射表全文写进报告）
- [ ] **Step 2**: 改写 SKILL.md 行为 `sunshinex i18n --json --keys=<键名单>`（键名单按正文消费序）；SKILL 正文英文不动
- [ ] **Step 3**: 钉面轮换——creator-skills.test.ts：:39 断言改 --keys 形态、:42/:95 matchAll 改 `--keys=([^`\n]+)`、有效域检查改「键全量 ∈ I18N_QUERY_INDEX」；i18n.test.ts zh 臂 --labels 歧义断言改（保留 --labels 面行为测试但歧义集期望按切换后实际态重钉，附轮换理由注释）
- [ ] **Step 4**: 验证歧义终局——creator 消费路径零 --labels 调用后，`sunshinex i18n --labels='Name'` 仍歧义（面保留）但无消费方；creator-skills 全套绿；真二进制抽验 1 个 creator 链路（--json terms 命中）
- [ ] **Step 5**: `pnpm build` + harness/cli 涉面绿 + 全量取码；提交 `feat(i18n): P4d 批B creator 十四技能 --keys 切换,歧义有界集终局消除`

### Task 3: §四 settings-search 键化（SPECIAL_ROWS 消表）

**Files:**
- Modify: `gui/src/settings/settings-search.ts`（SPECIAL_ROWS 8 行裸 BiText + 兜底窗口 7 对 → 词库键；表删除）
- Modify: `src/i18n/messages/settings.ts` + `src/i18n/locales/en.ts` + `zh.ts`（新键或复用裁定）
- Test: gui settings 搜索面既有测试（settings-search 相关）+ `pnpm --filter` gui typecheck

**Interfaces:**
- Consumes: entryTexts(key)（biTextOf 先例在同文件）；settings-rows.tsx 同文键优先复用
- Produces: settings-search 零裸 BiText；KV 目录 -23 对（16+7）

- [ ] **Step 1**: `node scripts/i18n-sweep-coverage.mjs --coverage --file gui/src/settings/settings-search.ts` 取 uncovered 精确清单；逐对与 settings-rows.tsx 消费键比对——同文者**复用既有键**（biTextOf 直读），真无键者新立 `settings.search.*`（值逐字；SPECIAL_ROWS 八行的 label/desc 若与 settings-rows.tsx 同文即零新键）
- [ ] **Step 2**: SPECIAL_ROWS 措辞裁定（唯一文案裁定点）：若与 settings-rows.tsx 有措辞差，以 settings-rows.tsx（词库正身）为准统一，差值登记报告——消表后搜索面与设置面板同源
- [ ] **Step 3**: 兜底窗口 7 对键化（同 Step 1 口径）；删 SPECIAL_ROWS 表与裸 BiText 类型残留
- [ ] **Step 4**: gui 全套件 + typecheck 绿（基线 2 红属 GUI 辖区欠账，照 Task 9 报告 §7 口径披露不计本批）；KV 目录对数核验 -23；`--check` 绿
- [ ] **Step 5**: `pnpm build` + `pnpm gui:build` + 全量取码；提交 `feat(i18n): P4d 批C settings-search 键化消表,KV -23 对`

### Task 4: §一 术语收敛（9 键 + CTX_LABELS 联动）

**Files:**
- Modify: `src/i18n/locales/zh.ts`（+en.ts 仅 schedule.target.sunx）、`gui/src/i18n-notice.ts`（CTX_LABELS 同步）、`src/i18n/messages/*.ts` 相应 context 注记
- Test: 词库 messages.coverage（双语覆盖机械锚零改动自然绿）+ GUI chat-ctx 渲染面既有测试

**Interfaces:**
- Consumes: §一 清单（9 键现值→目标）；§4.2 术语手册
- Produces: 用户面零内部术语（快照/压缩块/链/段/SUNX/姓名）

- [ ] **Step 1**: 文案裁定（写入报告对账表）：`指令快照→指令正文`（§4.2.1 既裁）；`SUNX→Sunx` 三键（品牌，en/zh 同改 schedule.target.sunx）；`姓名→名称`；上下文构成族（skills/compacted/chain/system）目标词随 §4.2「用户面不显示内部术语」统一裁定——建议口径：`技能快照→技能注入`、`压缩块→压缩摘要`、`会话链→历史对话`、`系统段→系统提示`（实现者可在报告中提出替代，但四词必须一致摆脱「快照/块/链/段」内部语素）
- [ ] **Step 2**: locales 改值（9 键）+ i18n-notice.ts CTX_LABELS 同步（['compacted','压缩摘要'] 等——与 chat.ctx.* 一字不差）+ group.menu.newSunx/sidebar.section.sunx
- [ ] **Step 3**: 全仓 grep 旧词（'指令快照'/'技能快照'/'压缩块'/'会话链'/'系统段'/'SUNX'/'姓名'）确认用户显示面零残留（i18n-notice 撤行批注等纯注释/存档面除外，逐处列豁免）；schedule.target.sunx en 改值后核对其消费面（调度表显示）双语一致
- [ ] **Step 4**: 测试绿 + `pnpm build` + gui:build + 全量取码；提交 `feat(i18n): P4d 批D 术语收敛九键,上下文构成族口径统一(§4.2)`

### Task 4b（rider，Task 4 评审裁定增设）: 清单外残留术语收口

**Files:** 5 键 SUNX 值臂（group.panel.sunx/sunxTitle、sidebar.search.loadingSunx/noSunx、sidebar.sunx.groupSource）+ sidebar.section.sunx en 臂（SUNX→Sunx，en 钉面 project-menu.test.tsx 11 处随裁轮换）+ `tui.context.part.chain`（会话链→历史对话，族内一致化——compacted 已是压缩摘要）+ 3 条 TUI 散文措辞（报告 §4-B 清单）+ 波及钉面轮换。**Task 4 报告 §4-B 为位点权威清单。**
**口径:** SUNX→Sunx 与 会话链→历史对话 系 §4.2.1 普适裁定与 Task 4 已裁词的执行非新裁；3 条散文按同族词表执行；零新键零删键。
**提交:** `feat(i18n): P4d 批D2 清单外残留术语收口(rider),守卫禁词表出生即净`
**依据:** Task 4 评审第 5 项——Task 10 守卫禁词表对这些位点必红，豁免清单承载已知违规=「守卫绿而违规在」假信号；rider 在前守卫清单出生即净。

### Task 5: §二 同值键裁决（72 组分类执行 + 生成器警告）

**Files:**
- Modify: `scripts/i18n-build.mjs`（同值警告，非门禁）、`src/i18n/messages/*.ts` + locales（合并类执行）、spec §3.1（惯例句）
- Test: scripts/i18n-build 自测（若有）+ 全量

**Interfaces:**
- Consumes: 机械口径=「en 值与 zh 值双双全等」的键组清单（Task 内脚本现算）
- Produces: 裁决规则入 spec；警告入生成器日志（不阻断）

- [ ] **Step 1**: 现算 72 组全清单（脚本：扫 catalog.generated.ts 分组 en+zh 全等），逐组标注消费面（`grep msg('key')` 调用点）
- [ ] **Step 2**: 逐组裁定，规则先行（写入报告+spec §3.1 句改写）：**合并类**=同 surface/同语义角色（表头对表头、行标签对行标签）→ 并回 canonical 键（保留更通用命名者），调用点迁移、被并键删除（无痕）；**保留类**=跨面孪生（状态标签 vs 组件词、回执 vs 按钮、特殊消费族 Record 键表）→ 双键并存，逐组一行理由。已知保留先例：tui.status.state.*（StatusBar Record）、graph.gate.*（回执）、sidebar.subagent.failed（状态徽标）
- [ ] **Step 3**: 合并类执行（键删五面同步+调用点改写+归并后重算同值组数，报告给前后值）；保留类登记进 p4d-inputs §二（终态清单）
- [ ] **Step 4**: 生成器警告——i18n-build.mjs 在构建输出加「same-value key pairs: N (review P4d §二)」提示行（非门禁、不阻断、不进 --check 语义）
- [ ] **Step 5**: `pnpm build`（幂等）+ 全量取码；提交 `feat(i18n): P4d 批E 同值键裁决,合并类并回/保留类登记+生成器警告`

### Task 6: §三 locale 源排序归一（22 处一次性）

**Files:**
- Modify: `src/i18n/locales/en.ts`、`src/i18n/locales/zh.ts`（纯行序调整，零值改）

- [ ] **Step 1**: 脚本现算倒置清单（相邻键字母序比较；22 处为 P4b 时点计数，以现算为准）
- [ ] **Step 2**: 归位（只动行序；若某「倒置」实为分域注释块分隔所致的有意编排，登记豁免不改）
- [ ] **Step 3**: 生成器幂等核验（产物排序免疫实证：`i18n catalog unchanged`）+ 全量取码
- [ ] **Step 4**: 提交 `feat(i18n): P4d 批F locales 源排序归一(N 处,生成物免疫)`

### Task 7: §九 join 连接符收口（词库列表渲染能力 + 7 位点）

**Files:**
- Modify: `src/i18n/index.ts`（新增 `formatList(items: string[]): string`——en `join(', ')` / zh `join('、')`，调用时按 getLanguage 求值；定位=格式化辅助，与日期/数字同域，注释登记 P4b T5 豁免先例）
- Modify: 7 位点：`src/cli/commands/sunx.ts:392`、`skills-install.ts:352`、`mcp.ts:383`、`kb-index.ts:25`、`i18n.ts:139/158/159`
- Modify: `src/i18n/messages/cli.ts` + locales（7 键或复用）；`src/i18n/sweep-manifest.json`（-7）
- Test: src/i18n 新增 formatList 单测（en/zh 分支+空表/单元素边界）+ 各位点既有测试

**Interfaces:**
- Produces: `formatList` 导出（后续列表位点统一入口）；7 位点 msg 化

- [ ] **Step 1**: 先写 formatList 失败测试（en `['a','b']→'a, b'`；zh `['a','b']→'a、b'`；单元素/空表恒等）——跑红
- [ ] **Step 2**: 实现 formatList（getLanguage 分支仅此一处、注释登记格式化域豁免依据）——跑绿
- [ ] **Step 3**: 7 位点迁移：`msg('cli.xxx.listLine', { list: formatList(items) })` 形态；键 en/zh 值与原 t(en,zh) 逐字等值（含 i18n.ts 三处的前导 `': '`/`：` 分叉——前导符差异若属模板本体则进键值，若随 list 参数则入 formatList 口径，动手时逐位点核）；根因注释拆除（收口即无痕）
- [ ] **Step 4**: manifest 计数收缩 + `--check` 绿；各文件既有测试绿 + 全量取码
- [ ] **Step 5**: 提交 `feat(i18n): P4d 批G formatList 列表渲染+join 七位点收口,位点 -7`

### Task 8: 残量显示面清口（QueuePanel/chat-projection/session goal + KV 残余对处置）

**Files:**
- Modify: `src/tui/components/QueuePanel.tsx`（7 位点 → `tui.queue.*`）、`src/tui/chat-projection.ts:104`（`msg('tui.chat.errorPrefix', { body })`，值逐字）、`src/tui/session.ts:1010`（默认裁定：goal 恒英文字面量进链 + 横幅显示行 `tui.init.*` 键）
- Modify: KV 残余对消费面（registry.ts 7 title 元数据、sunx.ts 2、session goal 1、其余 4+2）——逐对「迁词库 or 豁免登记」二选一；`src/i18n/sweep-manifest.json`
- Test: TUI 既有测试 + QueuePanel 相关

**Interfaces:**
- Consumes: P4c Task 9 报告 §2（KV 39 对归因表）
- Produces: sweep 域真实 t() 调用清零（伪影 6 处除外）；KV 目录→0 或逐对豁免清单（P5 退役前提达成形态）

- [ ] **Step 1**: QueuePanel 7 位点键化（值逐字；域 `tui.queue.*`）+ chat-projection:104 键化（en `Error: {body}` / zh `错误：{body}` 逐字）+ session:1010 按默认裁定拆分（goal 字面量英文进链；横幅行另键随语言）——**此裁定如遇评审异议按用户翻案执行**
- [ ] **Step 2**: KV 残余对逐对处置：display 消费→迁词库（KV -n）；纯元数据（registry title 等 storage/登记面）→ 豁免登记（p4d-inputs 附录：逐对理由，P5 处置）；给出 KV 终态数
- [ ] **Step 3**: manifest 更新 + `--check` 绿（终态=6 伪影位点）；creator-skills/i18n 钉面若受 session:1010 改动波及按实测轮换
- [ ] **Step 4**: TUI 全套 + `pnpm build` + 全量取码；提交 `feat(i18n): P4d 批H 残量显示面清口,真实 t() 调用清零,KV 终态 N 对`

### Task 9: §十 settings 错误结构化（:618 收口）

**Files:**
- Modify: `src/config/settings.ts`（applySettings throw 面 → 结构化错误：`{ code, key?, params? }` 或轻量 SettingsError 类；显示面 :618 → `msg('settings.load.error', {...})` 词库化）
- Modify: `src/i18n/messages/settings.ts` + locales（错误码→文案键表）
- Test: settings 既有测试（fail-fast 面）+ 新错误形态断言

**Interfaces:**
- Produces: applySettings 错误=结构化对象（code+插值参数）；throw 零中文裸串；:618 位点消出

- [ ] **Step 1**: 全量枚举 applySettings 族 throw 面（裸串清单+各自触发条件），映射错误码（如 `invalidValue`/`unknownKey`/…）与参数
- [ ] **Step 2**: 结构化改造（错误对象携带 code+params；既有 catch 面消费 code 兼容——凡 catch 后拼串进 stdout 的位点随键化）；:618 改 `msg('settings.load.error', { code, detail })` 形态，en/zh 文案键化（zh 文案=现中文串逐字迁移，en 为新写规范英文——此键属 §十 裁定面，en 值不属「值逐字」约束对象）
- [ ] **Step 3**: settings fail-fast 测试绿（错误行为语义不变：仍 fail-fast、仍 stderr、退出码不变）+ 全量取码；manifest -1
- [ ] **Step 4**: 提交 `feat(i18n): P4d 批I applySettings 错误结构化,动态串位点收口`

### Task 10: §六 两守卫新增（防复发扫描面）

**Files:**
- Create/Modify: `scripts/i18n-sweep-coverage.mjs` 或新 `scripts/i18n-guards.mjs`（两扫描）+ 测试；评估挂接点（sweep --check 扩展 vs arch-check R 规则 vs 独立 test）
- Modify: `docs/agents/RULE-ANCHORS.md` 无涉（合并簿记不动）；守卫登记 spec §6.3 对应句

**Interfaces:**
- Consumes: §六 两项建议；禁词表=Task 4 裁定后定稿（快照/压缩块/槽位/daemon/SUNX/姓名 + §4.2 清单）
- Produces: ①词库值禁词扫描（locales en/zh 值含禁词即红，豁免清单显式）②gui/src 裸字面量扫描（BiText 形态 `{ en: '…', zh: '…' }` 数据表与裸双语字面量纳入位点可见性——settings-search 消证后防新增）

- [ ] **Step 1**: 守卫①：禁词表（Task 4 定稿）+ 扫描 locales 值 + 豁免清单（显式数组，逐条理由）；测试：注入禁词样例即红
- [ ] **Step 2**: 守卫②：扫描 gui/src 的 `{ en:` / `{ zh:` 形态字面量与残留双语裸串，产出位点计数（落 manifest 同目录或守卫报告；门禁阈值=Task 3 消表后的基线数，只许降不许升）
- [ ] **Step 3**: 挂接：优先并入 sweep --check 单命令面（保持核算单入口）；挂接语义登记 sweep-coverage 头注
- [ ] **Step 4**: 全量取码 + 提交 `feat(i18n): P4d 批J 两守卫落地(禁词上屏扫描+gui 裸字面量扫描)`

### Task 11: 终态收尾（文档四处 + 全量验证 + p4d-inputs 归档）

**Files:**
- Modify: `AGENTS.md`（§14 末条 i18n-notice 模式表纪律收口为 sidecar 单源表述；§15 加 P4d 行）、spec 状态行（`P0–P4d 已落地，P5 计划待产出`）、`docs/superpowers/plans/2026-12-28-product-language-i18n-p4d-inputs.md`（头部标注「§一–§十 已消化 @ P4d 终态，文档转归档」+ 各节消化回执行）
- Verify: `pnpm build`；sweep 全套；`pnpm arch-check`；`pnpm selfcheck`；TUI/CLI 测试；`pnpm --filter sunshinex-shell run test`；GUI typecheck+全套件（基线 2 红口径披露）；`pnpm gui:build`；`pnpm test` 全量（日志存档 SDD 目录）；creator-skills --keys 真二进制复验；KV 终态对账（0 或豁免清单）；守卫②基线数登记

- [ ] **Step 1**: 文档四处改/收口（§14 末条只述现行：daemon userNotice 铸 sidecar 单源、renderNoticeText 解析序、contextBlock 豁免与 P5 退役指针；删除「模式表人工同源、两处同添」陈旧纪律）
- [ ] **Step 2**: 全量验证清单逐项跑（管道禁吞码），证据入报告
- [ ] **Step 3**: p4d-inputs 文档逐节回执（§N→P4d 批X 提交哈希）+ 归档标注；§七 合并簿记保持登记
- [ ] **Step 4**: 提交 `docs(i18n): 登记 P4d 裁定终态(红线解除面/守卫/KV 终态),spec 状态推进`

---

## Self-Review 结论

- **覆盖核对**：p4d-inputs §一（T4）§二（T5）§三（T6）§四（T3）§五（T2）§六（T10）§八（T1）§九（T7）§十（T9）全有任务；§七=合并簿记保持登记（Global Constraints 明示不执行）；残量 17 位点全部落位（T7 七位点+T8 十位点）；KV 39 对全落位（T3 -23 + T8 余 16）。i18n-notice 文件退役/--labels 删除按 spec 划归 P5（前置事实钉定）。
- **类型一致性**：formatList 签名 `（items: string[]): string` 全任务一致；lookupKeys/entryTexts/biTextOf 引用与现库签名一致。
- **占位扫描**：无 TBD；T5 逐步裁定的「72 组逐组」属执行期判定（规则先行+报告对账，非占位）；T8 KV「4+2 对」显式要求动手时 `--coverage` 复核归因（前置事实已给来源）。
