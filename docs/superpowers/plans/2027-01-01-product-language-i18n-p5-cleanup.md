# P5（二期历史兼容清零）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 按 spec §5.3 把一期迁移留下的兼容桥/临时物一次性清零：删 `t(en,zh)` 导出、旧 KV 目录+静态扫描器、`--labels` 别名与英文反查索引、`gui/src/i18n-notice.ts` 整文件与 legacy 兜底、arch-check/迁移期临时豁免、`language === 'zh'` 散写分支——让仓库只剩单一产品语言系统（`msg(key, params)` + 运行时安全网）。

**Architecture:** P0–P4d 与 dev1 合并补迁后已具备前提：真实 `t()` 调用归零（sweep 4 伪影位点=3 注释+1 模板串假阳性）；词库 2936 keys；KV 目录仅 2 对（sunx 模板元数据豁免）；guards 三行全绿；GUI 298 文件 / 2345 测全绿。P5 是删除与收敛批：每删一个迁移期概念，全引用面同步清（AGENTS §9「删除即无痕」）。

**Spec:** docs/superpowers/specs/2026-12-25-product-language-i18n-design.md §5.2 P5 行 / §5.3 七项清零清单 / §5.4 兼容与数据边界。

## Global Constraints

- **保留的非兼容单点（spec §5.3 明示，不属于清零面）**：链/模型观察与 `--json` 机器字段规范英文；sidecar 缺失或 key 渲染失败时显示规范英文 `text`/`error` 的运行时安全网（missing locale → `en` 回退；missing key → key 诊断）；Electron 壳构建期 JSON artifact 与语言注册表；wire 上 `i18n?` 可选增量字段。
- **删除即无痕**（AGENTS §9）：删概念清出全部引用面（代码/文档/注释/测试/别名/scripts），正文零存在史；证据留提交历史与 spec 存档。
- **五面同步**：一切词库键删改（`--labels` 错误键、usage 串去 `--labels` 段）须 messages/locales en/zh/generated 同批重建（`node scripts/i18n-build.mjs`）；`--check` 绿。
- 每任务：`pnpm build`（tsc strict 零错）→ 相关测试 → `node scripts/i18n-sweep-coverage.mjs --check` 绿 → 全量 `pnpm test` 日志重定向取权威退出码（禁管道吞码；daemon.shadow 等 flake 按 ledger 协议隔离复跑）→ 单提交。
- 测试钉面轮换附理由注释；GUI 改动跑 `pnpm --dir gui run test`（298 文件基线全绿）。
- 值改动（usage 串等）是本阶段显式授权范围（spec §5.3 清零）；其余词库值不动。

---

## 摸底事实（@ 9a777d0a + 补迁提交）

- `src/i18n/index.ts:46` 导出 `t(en, zh)`（唯一兼容桥）；`gui/src/i18n.ts:7` re-export 清单含 `t`。
- 测试引用 `t(`：`src/i18n.test.ts`（parseLanguage/getLanguage/setLanguage 与 t 双测）、`gui/src/tabs/TaskDag.test.tsx:98`（`label: t('Retry','重试')`）、`src/tui/tool-verbs.test.ts:89`（`t('all running','全部 running')`）。
- `--labels`：`src/cli/commands/i18n.ts`（`lookupLabel` :35、`--labels` 分支 :119/:143/:157-159、`I18N_CATALOG` import :10）；`cli.i18n.unknownLabels/ambiguousLabels` 两键 + `cli.i18n.unknownKeys` 保留；`cli.usage.text` en/zh 含 `--labels=<en,en,...>` 行与 `--labels: legacy UI labels` 说明；`src/cli/headless.ts:173` 注释；测试 `src/cli/commands/i18n.test.ts`（--labels 多例）。
- KV：`src/i18n-catalog.generated.ts`（2 对 sunx 元数据豁免）+ `scripts/i18n-catalog.mjs`（117 行；导出 `scanFile/scanCatalogPairs/renderCatalog`）；`scripts/i18n-sweep-coverage.mjs:42` `import { scanFile } from './i18n-catalog.mjs'`（:244/:324 用）；`package.json` 六处 `node scripts/i18n-catalog.mjs`（arch-check/gen:i18n/build/test/selfcheck/cli）；测试引用 `src/i18n/sweep-coverage.test.ts`、`src/cli/commands/i18n.test.ts`。
- `gui/src/i18n-notice.ts`（107 行）：`localizeNotice`/`localizeNoticeProgress`/`legacyLocalize`/`contextBlockZh`/`CTX_LABELS`/`PATTERNS`(=空)/`LEGACY_PATTERN_COUNT`；消费方 5 处：`chat-reducer.ts:4`、`EntryViews.tsx:8`、`tool-entry-body.tsx:6`、`group-message-view.tsx:5`、`RemoteHostsPane.tsx:7`（progress）；测试 `i18n-notice.test.ts`、`i18n-notice.guard.test.ts`。
- `src/i18n/render.ts:30` `renderNoticeText(text, i18n, legacy)`——legacy 参数由各调用方注入（cli/skills-install.ts:29、tui/commands-session.ts:163/172、serve/channels/router.ts:492、tui/command-entry.ts:17/26/36、tui/chat-projection.ts:100/104、gui 5 消费方经 i18n-notice 委托）。
- `language === 'zh'` 散写（非测试）：`gui/src/pages/chat/EntryViews.tsx:119`（`唤醒` 硬编码中文）、`gui/src/schedules/cycle.ts:171`（hour 格式分支）、`gui/src/schedules/schedule-controls.tsx:354`（年月格式分支）、`gui/src/settings/PromptsPane.tsx:72`（未知槽 wire 标题回落）、`gui/src/settings/settings-rows.tsx:257/399`（代码主题中文/英文名）、`gui/src/sidebar/project-menu-search.tsx:20`（pickBi 数据对取值）、`src/serve/config-handlers.skills.ts:40`（`lang` 查询参数，非显示分支）。

---

### Task 1: `t(en, zh)` 兼容桥退役

**Files:** `src/i18n/index.ts`（删 :46 `t` 导出）、`gui/src/i18n.ts:7`（re-export 去 `t`）、`src/i18n.test.ts`（重写：保留 parseLanguage/getLanguage/setLanguage 断言，删 t 两例）、`gui/src/tabs/TaskDag.test.tsx:98`、`src/tui/tool-verbs.test.ts:89`

**接口:** 删除 `export function t(en, zh)`；任何残留 `t(` 调用改 `msg(key)`（查同 (en,zh) 词库键复用；无则新键走 messages+locales 五面同步）。

- [ ] Step 1: 全仓 grep 残留：`git grep -n "\bt(" -- 'src/**/*.ts' 'gui/src/**/*.ts' 'gui/src/**/*.tsx' ':!*.test.*'` 确认仅注释/`\t` 制表符；测试面逐一处理（TaskDag `Retry/重试` 与 tool-verbs `all running` 找既有键或新立键）。
- [ ] Step 2: 删 `t` 导出 + gui re-export；重写 `src/i18n.test.ts`（保留语言状态面断言）。
- [ ] Step 3: `pnpm build` + 测试绿（src/i18n 域 + tui + gui TaskDag）+ 全量取码；提交 `feat(i18n): P5 批A t(en,zh) 兼容桥退役`。

### Task 2: `--labels` 别名 + lookupLabel 英文反查索引退役

**Files:** `src/cli/commands/i18n.ts`（删 `lookupLabel`/`--labels` 分支/`I18N_CATALOG` import；usage 串去 `--labels` 段；`--keys` 面保留）、`src/i18n/messages/cli.ts`（删 `cli.i18n.unknownLabels`/`cli.i18n.ambiguousLabels` 两键）、`locales en/zh`（删两键值 + `cli.usage.text` en/zh 去 `--labels` 行）、`src/cli/headless.ts:173`（注释）、`src/cli/commands/i18n.test.ts`（重写：--keys 用例保留，--labels 用例删除）、`src/harness/creator-skills.test.ts`（若仍 import lookupLabel 则删 — P4d 批B 后应已不依赖）

- [ ] Step 1: 删 `lookupLabel` + `--labels` 解析分支；`usage:` 串仅 `[--keys=<key,...>] [--json]`；删两错误键五面同步（messages/locales en/zh/generated 由 i18n-build 重建）。
- [ ] Step 2: `cli.usage.text` en/zh 值更新：i18n 行改 `sunshinex i18n [--keys=<key,key,...>] [--json]`；说明行改「look up current-language UI text and descriptions (--keys: semantic catalog)」/ zh 对应；同段其它行保持逐字。
- [ ] Step 3: 重写 `i18n.test.ts`（--keys 查询/缺键错误/JSON 形状）；`creator-skills.test.ts` 若引 `lookupLabel` 清理。
- [ ] Step 4: build + 涉面测试 + 全量取码；提交 `feat(i18n): P5 批B --labels 别名与英文反查索引退役`。

### Task 3: 旧 KV 目录与静态扫描器退役

**Files:** 删 `src/i18n-catalog.generated.ts`、`scripts/i18n-catalog.mjs`；`scripts/i18n-sweep-coverage.mjs`（内联 `scanFile`+所需 helpers 自 i18n-catalog.mjs；头注去 `i18n-catalog.mjs` 措辞；`OUT_OF_DOMAIN` 去 KV 项）；`package.json`（六脚本去 `node scripts/i18n-catalog.mjs &&`：arch-check/gen:i18n/build/test/selfcheck/cli）；`src/i18n/sweep-coverage.test.ts`（KV 相关引用清理）

**Interfaces:** `scripts/i18n-sweep-coverage.mjs` 继续导出/使用 `--sites/--pairs/--coverage/--check` 四模式（`scanFile` 成为工具内部函数）。

- [ ] Step 1: `scanFile`（及 walk/literalText 等依赖）迁入 `i18n-sweep-coverage.mjs`；验证 `--pairs --file <f>` 输出形状不变。
- [ ] Step 2: 删两文件 + package.json 六处 + OUT_OF_DOMAIN 条目 + 头注；sweep-coverage.test.ts 清理（如引用 KV 计数断言改无）。
- [ ] Step 3: `pnpm build`、`pnpm arch-check`（现在两 check：i18n-build --check + arch-check）、sweep --check 三行、全量取码；提交 `feat(i18n): P5 批C 旧 KV 目录与静态扫描器退役`。

### Task 4: `renderNoticeText` legacy 臂退役

**Files:** `src/i18n/render.ts`（`renderNoticeText(text, i18n?)`——删 `legacy` 参数；无 sidecar/未知 key 时返回 `text` 原文；头注同步）、全部调用方：`src/cli/commands/skills-install.ts:29`、`src/tui/commands-session.ts:163/172`、`src/serve/channels/router.ts:492`、`src/tui/command-entry.ts:17/26/36`（核 legacy 闭包是否承载语义——若含词库兜底键改直用 msg/保留等价逻辑）、`src/tui/chat-projection.ts:100/104`、以及经 `i18n-notice.ts` 委托的 gui 5 消费方（本任务只改 `i18n-notice.ts` 的委托语句 `renderNoticeText(md, i18n)`）。

- [ ] Step 1: 改签名与默认回落；调用方全部去 legacy 实参（`(md)=>md` 这类直接删）。
- [ ] Step 2: 更新 `src/i18n/render.test.ts`（legacy 臂用例删/改）；确认无 legacy 兜底测试残留。
- [ ] Step 3: build + i18n/serve/tui/cli 涉面测试 + 全量取码；提交 `feat(i18n): P5 批D renderNoticeText legacy 臂退役`。

### Task 5: `gui/src/i18n-notice.ts` 整文件退役（含 contextBlock 整块豁免）

**Files:** 删 `gui/src/i18n-notice.ts`、`gui/src/i18n-notice.test.ts`、`gui/src/i18n-notice.guard.test.ts`；改 5 消费方：`gui/src/chat-reducer.ts:4`、`gui/src/pages/chat/EntryViews.tsx:8`、`gui/src/pages/chat/tool-entry-body.tsx:6`、`gui/src/pages/group/group-message-view.tsx:5`（`localizeNotice(md, i18n?)` → `renderNoticeText(md, i18n)`）、`gui/src/settings/RemoteHostsPane.tsx:7`（`localizeNoticeProgress` → 本地小助手或 `src/i18n/render.ts` 导出 `renderNoticeProgress(text, i18n)`：sidecar 渲染后按原文尾 `...` 补回；参照现 `localizeNoticeProgress` 实现）。
- **contextBlock 整块**：随文件退役 → `/context` 回执落英文原文（spec §5.3/§5.4 既定：整块映射不再保留）。核对是否有测试钉 contextBlock 中文渲染（随 i18n-notice.test 一并删）。

- [ ] Step 1: 消费方替换（renderNoticeText 直调；progress 助手落位按最小改动定，优先 `src/i18n/render.ts` 同源导出）。
- [ ] Step 2: 删三文件；`grep -rn i18n-notice gui/src src` 零引用。
- [ ] Step 3: `pnpm --dir gui run test`（298 文件全绿基线；渲染面断言按实测轮换附理由）+ 主仓全量取码；提交 `feat(i18n): P5 批E i18n-notice 整文件退役,contextBlock 整块豁免随文件退役`。

### Task 6: `language === 'zh'` 散写分支收敛

**Files:** 逐位点判定（见摸底）：
- `gui/src/pages/chat/EntryViews.tsx:119` 硬编码 `唤醒` → 词库键（如 `tui.wake.tail` 查既有或新立）。
- `gui/src/settings/settings-rows.tsx:257/399`（codeTheme 名）与 `gui/src/sidebar/project-menu-search.tsx:20`（pickBi）→ 若数据源为 `{en,zh}` BiText（词库派生）→ 改词库直读（`msg(key)` 或 `entryTexts`）；若是外部数据则登记豁免（格式化/数据域，非显示文案分支）。
- `gui/src/schedules/schedule-controls.tsx:354` 年月格式、`gui/src/schedules/cycle.ts:171` hour 格式 → **格式化域豁免**（P4b T5 先例：日期/数字格式规则同域，spec §3.3/§6.4 已立条文）→ 保留并核注释在案。
- `gui/src/settings/PromptsPane.tsx:72` 未知槽 wire 标题回落（`row.titleZh/titleEn`）→ 属 wire 回落（非词库显示分支），保留并注释说明（已知槽走词库）。
- `src/serve/config-handlers.skills.ts:40`（`lang` 查询参数）→ 数据面参数，非显示分支，保留。
- 结论逐项入报告；能迁的迁、保留的写依据。

- [ ] Step 1: 逐点判定与改码；新键五面同步；注释登记豁免依据。
- [ ] Step 2: build + gui 全套件 + 主仓全量取码；提交 `feat(i18n): P5 批F zh 散写分支收敛(格式/数据域豁免登记)`。

### Task 7: 终态收尾（文档 + spec 状态 + 全量验证）

**Files:** `AGENTS.md`（§14 现行表述对齐——`t(en,zh)` 提法归旧史；保持 ≤150 行 R6）、`docs/agents/RULE-ANCHORS.md`（P5 行 + 相关锚点更新）、spec 状态行 `P0–P5 已落地（i18n 统一工程完成）` + §5.3 清点回执（七项逐项→提交哈希）、`docs/superpowers/plans/2026-12-30-product-language-i18n-p4d-adjudication.md`?（不改）；`src/i18n/sweep-manifest.json`（4 伪影位点随 t 桥退役复核是否仍计注释——保持 --check 绿）。

- [ ] Step 1: 文档四处 + spec §5.3 回执；AGENTS §14 检查 `t()` 引用面（§14 引 `t()` 双语提法 → 更新为词库 msg 体系；`/no-prose` 与 R6 ≤150 行）。
- [ ] Step 2: 全量验证清单：`pnpm build` / sweep --check（三行）/ `pnpm arch-check` / `pnpm selfcheck` / 主仓 `pnpm test`（日志存档）/ `pnpm --dir gui run test` / `pnpm --filter sunshinex-shell run test`（若 shell 有）/ `pnpm gui:build` / creator-skills 真二进制 `--keys` 复验 / `--labels` 已无。
- [ ] Step 3: 提交 `docs(i18n): P5 终态收尾(spec 状态推进,§5.3 清零回执,锚点更新)`。
