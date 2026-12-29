# 产品语言 P4c（TUI chrome + CLI 命令面清扫）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** src/tui（398 位点/35 文件）与 src/cli（165 位点/24 文件）+ src-root 30 位点/11 文件全量迁入语义 key 词库（批次协议 SOP 沿用）；P2/P3/P4a 登记携带项收口（session.ts:1226 Compressed 内联、child-panel 四调用 e.i18n、IM 通道 /compact running 回执 capture 边界 sidecar 线程）；sweep 核算域扩展至 src/tui+src/cli+src-root；旧 KV 目录清零（残余=0，P4d 扫描器退役前提达成）。

**Architecture:** 批次协议 SOP 沿 P4b（提取→登记→迁移→测试→核算收缩→门禁→提交）；sweep 核算域从 gui/src 扩展为显式文件清单域（gui/src + src/tui/** + src/cli/** + 11 个 src-root 枚举文件——**不做 src/ 泛走**，防 prompt/chain 面误入扫描域）；IM 通道 capture 签名扩展 `(text) => void` → `(text, i18n?) => void`（engine.ts lambda + session-commands capture 边界透传 sidecar）。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.12、node:test、React 18 (ink) + Vite/vitest；零新依赖。

**Spec:** `docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（P4 = §5.2 P4 行 TUI/CLI 子阶段；§14 归属判据；§6.3 守卫）

## 前置事实（执行者必读，源自 P4c 摸底，HEAD 89b5eb33）

- **src/tui**：398 处/35 文件。大头：session.ts 57、commands-session 42、KeyHints 38、chat-model 38、slash-commands 37、App 31、commands-memory 31、commands-model 15、commands-mcp 14、format 12、commands-teams/providers/agents/plugins/plan 各 8-9、长尾 20 文件各 1-7。
- **src/cli**：165 处/24 文件。providers 20、channels 17、sunx 13、skills-install 12、serve/settings-cli/remote-hosts/mcp/external-agents 各 8、projects 7、teams/plugins/voice-models/expose/agents 各 5-6、skills/prompts/kb-index/i18n 各 4、selfcheck/rules 3、headless/dir-arg 2、paths 1。providers.ts 有自己的 printUsage 块（L78-96，单条 t() 19 行）。
- **src-root**：11 文件/30 调用点——catalog/providers 6、catalog/io 4、loop/engine 4、graph/engine 3、graph/nodes 3、harness/guardrail 3、catalog/permissions 2、config/settings 2、harness/reactor 1、graph/templates 1、model/adapter 1。
- **登记携带项现态**：①session.ts:1226 Compressed 仍内联 t()；②child-panel.ts:121/:122/:141/:142 四调用未传 e.i18n（command-entry 三函数签名已带尾参）；③IM 通道 /compact running：capture 边界 `capture?.(text)`（session-commands.ts:80）只透传 text、engine.ts:188 lambda 只收 text——notice 闭包已存 resultI18n（:79）但被截断；④command-entry.ts 已全 msg 化零真实 t()；⑤chat-projection.ts:89/:112 live 臂已传 e.i18n，残留 :104 Error 前缀 t()（R2 rider 保留）。
- **TUI 锚测试**：StatusBar.test（zh 空闲帧）、resume-sidecar.test（sidecar 键）、task-stats.test（英文逐字）、skill-command.test（slashHelp 锚）、slash-commands.test（36 命令清单）、KeyHints.test（9 组 key 数组 deepEqual + 双语动作白名单）、format.test——值逐字下自然绿。
- **P4b 核算基建**：scripts/i18n-sweep-coverage.mjs（--sites/--pairs --file/--coverage/--check + --file 过滤 + --manifest 注入 + 多旗标互斥）现域=gui/src；sweep-manifest.json 空 {files:{},exempt:{}}。
- 已知预存在失败（裁定不阻断）：superellipse-aa、Chat 编辑卡（GUI）；e2e/serve real-daemon 并行负载 flake 族（隔离绿即认）；2 插件产物测试（束未建时）。

## Global Constraints

- **值逐字红线 + 机检保真**：键值从被迁源逐字搬运；sweep 核算（--coverage 逐文件 0 uncovered + --check 两向相等）每批绿。
- **§14 归属判据**：迁移面=写死且零写链的外观 t()；**sidecar 绝不进 buildMessages/observation**；src/tui session.ts 链行/提示词装配面零触（只迁 pushNotice/选择卡/状态 chrome）。
- **sweep 域扩展为显式清单域**：src/tui/** + src/cli/** + 11 个 src-root 枚举文件——**禁止 src/ 泛走**（prompt/chain/daemon 面不在扫描域）；新增位点发现于域外文件时不迁移，报告登记。
- **键命名**：`tui.<主体>.<角色>`（src/tui 面）、`cli.<命令>.<角色>`（src/cli 面）、src-root 引擎面按就近域（`approval.*`/`tui.run.*`/`catalog.*` 等，实现者判定+报告）；同文去重（先 grep 词库）；键未发布批次内可改名。
- **零行为变化**：TUI 渲染逐字不变（值逐字+调用时求值）；`--json` 机器契约不变；零新依赖。
- **生成物纪律**：改 messages/locales → `src/i18n/generated/*` 随任务提交；旧 KV 目录逐批缩减（对账入报告；P4c 完成态≈0——残余（如有）逐对登记豁免理由）。
- **P 逐字规则**；批次 SOP 第 4 步测试更新=值逐字自然绿（测试文件零改动为合格形态）；「每批追加键断言」已裁定作废。
- **测试模板**：`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs <dist 测试文件>`；TUI 测试 `node --test`（ink 面在主仓 node:test）；CLI 面 spawn 模板沿 src/cli/commands/i18n.test.ts。
- 已知预存在失败（裁定不阻断）清单见前置事实。

## 文件结构（本计划新增/修改总览）

```text
scripts/i18n-sweep-coverage.mjs           # 域扩展（Task 0）
src/i18n/sweep-manifest.json              # 域扩展初始建账（Task 0）
src/i18n/sweep-coverage.test.ts           # 域扩展测试更新（Task 0）
src/i18n/messages/tui.ts                  # 扩充（TUI 各批）
src/i18n/messages/cli.ts                  # 扩充（CLI 各批）
src/i18n/messages/{approval,catalog,graph,loop,harness...}.ts  # src-root 域（Task 8）
src/i18n/messages/index.ts + locales/*    # 聚合与双语（每批）
src/tui/**（批次文件清单见各任务）          # 调用点迁移
src/cli/**（批次文件清单见各任务）          # 调用点迁移
src/{catalog,loop,graph,harness,config,model}/*.ts  # src-root 11 文件（Task 8）
src/serve/session-commands.ts + src/serve/channels/engine.ts  # capture 边界扩展（Task 1）
src/tui/child-panel.ts                    # 四调用 e.i18n（Task 1）
src/tui/session.ts                        # :1226 + 余量（Task 1/4）
AGENTS.md + spec 状态行                    # Task 9
```

---

## Task 0: sweep 核算域扩展（src/tui + src/cli + src-root 显式清单）

**Files:**
- Modify: `scripts/i18n-sweep-coverage.mjs`（domainFiles → 显式清单域：gui/src + src/tui + src/cli + 11 个 src-root 枚举文件；OUT_OF_DOMAIN 扩 src/i18n 运行时面全套；resolveGuiFile → resolveSweepFile；--sites/--pairs/--coverage/--check 全域生效；错误文案去 gui 硬编码）
- Modify: `src/i18n/sweep-manifest.json`（初始建账：全域实测计数表）
- Modify: `src/i18n/sweep-coverage.test.ts`（spawn 断言更新：域扩展后计数 + 篡改红证用 src/tui 文件）
- Test: 同 sweep-coverage.test.ts

**Interfaces:**
- Produces: sweep 核算域=显式清单域（gui/src + src/tui/** + src/cli/** + src-root 11 枚举文件）；manifest 建账实测（预计 gui 0 + tui 398 + cli 165 + root 30 ≈ 593 位点）；`--sites/--pairs/--coverage/--check` 对全域生效。

- [ ] Step 1 失败测试（--sites 应含 src/tui/session.ts≈57 → 现不含即红）→ Step 2 实现域扩展（显式清单常量 + walk 三域合并；OUT_OF_DOMAIN 增 src/i18n/**（index/locales/messages/generated/validate/format/catalog/render/sweep-manifest）——**src/tui 内的 t 桥本体 src/i18n/index.ts 不在 tui 扫描域**）→ Step 3 manifest 初始建账（实测计数写入）→ Step 4 确认（`node scripts/i18n-sweep-coverage.mjs --sites` 全域 + `--check` 绿 + node --test sweep-coverage）→ Step 5 提交 `feat(i18n): sweep 核算域扩展至 src/tui+src/cli+src-root(显式清单域),manifest 建账`

---

## Task 1: 登记携带项收口（/compact 四件套 TUI 侧 + IM 通道 sidecar 线程）

**Files:**
- Modify: `src/tui/session.ts`（:1226 Compressed 迁 `notice.compact.compressed` 键——P4a 已注册）
- Modify: `src/tui/child-panel.ts`（:121/:122/:141/:142 四调用传 e.i18n——读上下文取 KernelEntry/事件 i18n 形态）
- Modify: `src/serve/session-commands.ts`（capture 边界：`capture?: (text: string, i18n?: I18nSidecar) => void`；:80 `capture?.(text, resultI18n)` 条件透传）
- Modify: `src/serve/channels/engine.ts`（:188 lambda 形参 `(t, i18n?) => void`；commandText 回执面透传——/compact running 的 IM 面接收词库 zh）
- Test: `src/tui/session.compact-tui.test.ts` 或既有 compact TUI 锚 + channels/engine IM 回执测试

**Interfaces:**
- Consumes: P2 BatchB capture 双字段形态、notice.compact.* 五键、command-entry 尾参签名。
- Produces: IM 通道 /compact running 回执 zh（'上下文压缩中'）；TUI /compact 完成回执经词库；child-panel 四调用 sidecar 全通。

- [ ] Step 1 失败测试（IM 回执 running 态 zh 断言——沿 channels engine 既有测试形态；child-panel e.i18n 渲染断言）→ Step 2 实现（capture 边界扩展：session-commands capture 签名+透传、engine lambda、notice.compact.running 侧随行；session.ts:1226 迁 notice.compact.compressed；child-panel 四调用读上下文补 e.i18n 实参）→ Step 3 确认（`node --test … dist/serve/channels 相关 dist/tui/child-panel 相关 dist/serve/session.sidecar.test.js` + `pnpm --filter sunshinex-shell run test` 无关跳过）→ Step 4 提交 `feat(i18n): /compact IM 通道 sidecar 线程与 TUI 恢复面收口(登记携带项闭环)`

---

## Task 2: TUI 命令回执批（commands-memory/session 余量/model/mcp/providers/teams/agents/plugins/plan/common）

**Files:** commands-memory(31)、commands-session 余量(约 35——恢复面 P3 已迁后余量)、commands-model(15)、commands-mcp(14)、commands-providers(9)、commands-teams(9)、commands-agents(9)、commands-plugins(8)、commands-plan(8)、commands-common(3)
**域:** `tui.memory.*`/`tui.session.*`/`tui.model.*`/`tui.mcp.*`/`tui.provider.*`/`team.*` 复用/`tui.agents.*`/`plugin.*` 复用/`approval.*` 复用或 `tui.plan.*`。
**锚:** session.memory.test（/memory 清单）、slash-commands.test（描述非空）、KeyHints.test。
**预计:** ~112 位点。按批次 SOP；提交 `feat(i18n): P4c 批A TUI 命令回执面迁词库,位点 -112`

---

## Task 3: TUI chrome 批（slashHelp/slashCommandDescriptions/KeyHints/App/format/stop-reason/StatusBar/approval/SlashMenu）

**Files:** chat-model.ts slashHelp(36)+任务统计(2)、slash-commands.ts slashCommandDescriptions(36)、KeyHints.tsx(38)、components/App.tsx(31)、format.ts(12)、stop-reason.ts(4)、StatusBar.tsx(2)、approval.ts(2)、SlashMenu.tsx(1)
**域:** `tui.help.*`/`tui.hints.*`/`tui.status.*`/`tui.format.*`/`approval.*` 复用。
**锚:** session.skill-command.test（slashHelp 锚）、slash-commands.test（36 命令）、KeyHints.test（9 组 deepEqual）、StatusBar.test（zh 空闲帧）、format.test（formatTokens 英文）。
**预计:** ~162 位点。提交 `feat(i18n): P4c 批B TUI chrome 面迁词库( slashHelp/描述/键位/状态),位点 -162`

---

## Task 4: TUI session.ts 余量 + 组件长尾

**Files:** session.ts 余量(~52——Task 1/2 未覆盖的 pushNotice 回执/选择卡/横幅)、entry.ts(2)、TodoList/StatusBar/Spinner/OptionSelector/ChildInspector/BrowseList/BoardList(各 2)、tool-verbs(1)、selfcheck-smoke(1)、event-route(1)、banner-info(1)、SlashMenu(1)、child-panel(1 非 i18n 注释除外)
**域:** `tui.*` 就近。
**锚:** 各组件测试。
**预计:** ~74 位点。提交 `feat(i18n): P4c 批C TUI session 余量与组件长尾迁词库,位点 -74`

---

## Task 5: CLI 大头批（providers/channels/sunx/skills-install）

**Files:** providers.ts(20——含 printUsage 块 19 行)、channels.ts(17)、sunx.ts(13——含 USAGE 块)、skills-install.ts(12)
**域:** `cli.providers.*`/`cli.channels.*`/`cli.sunx.*`/`cli.skills.*`。usage 块=单键全文（P3 cli.usage.text 先例：`cli.providers.usage` 等，{languages} 占位符无需——CLI usage 无语言行插值）。
**锚:** providers/channels/sunx 表头与回执测试（沿 src/cli/commands/*.test.ts 既有）。
**预计:** ~62 位点。提交 `feat(i18n): P4c 批D CLI providers/channels/sunx/skills-install 迁词库,位点 -62`

---

## Task 6: CLI 中量批（serve/settings-cli/remote-hosts/mcp/external-agents/plugins/teams/skills/prompts/kb-index/i18n）

**Files:** serve(9)、settings-cli(8)、remote-hosts(8)、mcp(8)、external-agents(8)、plugins(5)、teams(5)、skills(4)、prompts(4)、kb-index(4)、i18n.ts(4——注意 i18n.ts 自身 4 处 t() 为命令帮助/错误面，可迁；其 --labels/--keys 查询面不属迁移)
**域:** `cli.*` 就近。
**预计:** ~69 位点。提交 `feat(i18n): P4c 批E CLI 中量命令面迁词库,位点 -69`

---

## Task 7: CLI 长尾批（headless/dir-arg/selfcheck/rules/projects/voice-models/expose/agents/paths）

**Files:** headless(2)、dir-arg(2)、selfcheck(3)、rules(3)、projects(7)、voice-models(6)、expose(6)、agents(6)、paths(1)
**域:** `cli.*` 就近。
**锚:** flag-validation/worktree-launch/entry-resume（usage 锚已在 P3 键化）、projects/voice-models/expose/agents 测试。
**预计:** ~36 位点。提交 `feat(i18n): P4c 批F CLI 长尾命令面迁词库,位点 -36`

---

## Task 8: src-root 引擎面 30 位点

**Files:** catalog/providers(6)、catalog/io(4)、loop/engine(4)、graph/engine(3)、graph/nodes(3)、harness/guardrail(3)、catalog/permissions(2)、config/settings(2)、harness/reactor(1)、graph/templates(1)、model/adapter(1)
**域:** 就近映射（`catalog.*`/`loop.*`/`graph.*`/`harness.run.*`/`model.stub.*`——实现者判定+报告；审批卡动词归 `approval.*` 复用或新键）。
**注意:** 这 11 文件在扫描域显式清单内（Task 0 枚举）；**零写链核验**——每处 t() 迁移前确认其输出面为显示（console/TUI/回执）而非 observation 写链。
**预计:** ~30 位点。提交 `feat(i18n): P4c 批G src-root 引擎显示面迁词库,位点 -30`

---

## Task 9: 清扫核算终态 + 锚点/状态行 + 全量验证

**Files:**
- Modify: `src/i18n/sweep-manifest.json`（终态：三域位点清零或豁免登记——旧 KV 目录残余对账：预期≈0，残余逐对豁免理由）
- Modify: `AGENTS.md`（§15 P4c 行）+ spec 状态行（`P0–P4c 已落地，P4d 与 P5 计划待产出`）
- 验证：`pnpm build`；sweep 全套；`pnpm arch-check`；`pnpm selfcheck`；GUI typecheck+全套件；TUI 测试（src/tui node --test 全量）；CLI 测试；`pnpm --filter sunshinex-shell run test`；`pnpm gui:build`；`pnpm test` 全量；旧 KV 目录终态对账（预期 0 对或豁免清单——P4d 扫描器退役前提达成登记）；creator-skills 并查复验。
- 提交：`docs(i18n): 登记 P4c 清扫终态(TUI/CLI 内联 t 清零),spec 状态推进`

---

## 自审记录（对照 spec §5.2 P4 行 TUI/CLI 子阶段）

- **TUI 状态与提示接入词库**：批 A/B/C 覆盖 commands-*回执、slashHelp/描述/键位/状态/format、session 余量、组件长尾——TUI 面全量。
- **CLI 人类模式**：批 D/E/F 覆盖 24 文件全量（usage 块单键先例、表头/回执/错误/进度面）。
- **登记携带项**：Task 1 闭环四件（:1226/child-panel 四调用/capture 边界/IM running zh）。
- **src-root 30 位点**：Task 8（显式清单域内；零写链核验为每处迁移前置）。
- **P4d 移交**：creator skills --keys 切换、settings-search 10 对+SPECIAL_ROWS、扫描器与 i18n-notice 文件退役、creator zh-ambiguity 12 词消除、locale 归一、同值键惯例裁决——已在 P4d 输入文档登记（89b5eb33）。
- **已知风险**：①TUI 面测试为 node:test（ink 组件测试）非 vitest——测试模板不同但值逐字下自然绿同判据；②session.ts 57 处含审批卡 0（approval.ts 另文件）与 /init 派发标签等非回执面——批 C 按语境逐一判定；③src-root 引擎面零写链核验为每处前置（若发现某处写链→该处不迁报告登记）。
