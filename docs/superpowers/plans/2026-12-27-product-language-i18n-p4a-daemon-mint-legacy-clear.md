# 产品语言 P4a（daemon 铸造收口与 legacy 表清零）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 legacy 正则表剩余 43 行全部迁移为 daemon sidecar 铸造（/compact 四件套、plan 族 11、skills-rm/archive//status/interrupted 15、群控制/远程 stages 13），`LEGACY_PATTERN_COUNT` 钉 0；`userNotice` 复数铸造裁定落地；contextBreakdown 整块登记有据豁免。

**Architecture:** 全部沿 P2/P3 已建立的形态：产出侧 `userNotice(key, params)` → `{text(英文规范串逐字), i18n}`；tool-row 走 BatchB 捕获闭包/内核条目线程；notice 事件走 pump 直附；HTTP stages 走增量 `i18n?` 字段 + RemoteHostsPane 落参；消费侧 GUI `localizeNotice(md, i18n?)` 委托渲染器已就绪。每批删对应 GUI 正则行并更新 `LEGACY_PATTERN_COUNT` 钉值与 emission allowlist。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.12、node:test、React 18 + Vite/vitest、Electron 壳；零新依赖。

**Spec:** `docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（P4 = §5.2 P4 行；协议 = §3.5；守卫 = §6.3）

## Phase 拆分说明（writing-plans 范围检查）

spec P4「全量清扫」按独立子系统拆为四个后续子计划，本计划只做 **P4a**（衔接最紧、体量有界）：

| 子计划 | 内容 | 状态 |
|---|---|---|
| **P4a 本计划** | daemon 铸造收口（/compact 四件套、plan 族、BatchC 43 行 legacy 清零）+ plural 铸造裁定 + contextBlock 豁免登记 | 本节全部任务 |
| P4b | GUI 全量清扫（~2200 处 t()/150 文件，含 settings-rows/ProvidersPane/ScheduleConfig/McpPane 等——按面分多个批次计划） | P4a 落地后出计划 |
| P4c | TUI chrome（slashHelp/SLASH_DESCRIPTIONS/KeyHints/App）+ CLI 命令面余量（~170 处） | P4a 落地后出计划 |
| P4d | creator skills 迁 `--keys` + 旧扫描生成器收缩 + i18n-notice 文件退役 | P4b/P4c 落地后出计划（P5 只删桥） |

## 前置事实（执行者必读）

- **现存 43 行正则**（gui/src/i18n-notice.ts:22-74，P2 后余量）与生产者映射（P2 摸底 §5）：
  - exit_plan 链行 4（:22-25）← src/harness/tools/builtin.ts:994/:997/:999（execOut→tool-result，**模型可见链行**）
  - plan 模式回执 7（:27-33）← src/serve/session-commands.ts:324-:363（捕获闭包→tool-result）+:143（interruptedLabel 规划例）
  - /compact 族 4（:35-38）← session-commands.ts:162/:170/:179/:187 + session.ts:1089-1105 + reactor.ts:364-:400/:556-:571（含 P3 已建 tui.compact.* 三键——本计划改名复用）
  - /skills-rm 3（:43-45）← session-commands.ts:308/:312
  - 群控制 3（:47-49）← src/serve/groups-fanout.ts:130/:134/:138（runGroupControl 房间回执）
  - archive 族 8（:51-58）← session-commands.ts:254-:296
  - 远程 stages 10（:60-69）← src/serve/remote/connection-pool.ts:670/:817 + src/serve/remote/deployer.ts:137-:292（HTTP stage 面，消费=RemoteHostsPane.tsx:263 localizeNotice）
  - /status 三态 3（:71-73）← session-commands.ts:154
  - interrupted 泛式 1（:74）← session-commands.ts:144
  - contextBlockZh 整块分支（:102-113 非 PATTERNS 行）← session-commands.ts:121-138 —— **本计划登记有据豁免（结构化动态块，参数化收益低），P5 落英文原文**
- **P2/P3 已就绪接口**：`userNotice(key, params?)`（英文规范串取词库 en 通道）、`renderNoticeText(text, i18n, legacy)`、SessionEvent/KernelEntry/seg/journal/快照 sidecar 全链、GUI `localizeNotice(md, i18n?)`、BatchB 捕获闭包双字段形态（session-commands notice(text, i18n?))、emission allowlist 双向相等守卫、`LEGACY_PATTERN_COUNT`（现钉 43）。
- **锚测试**：daemon.pending（审批帧）、session.compact（压缩文本正则）、session-commands.test（回执文本）、session.skill-command（slashHelp）、session.wake/rewind-restore/reactor.notice/reactor——全部保持绿（text 逐字不变）。
- 已知预存在失败（裁定不阻断）：superellipse-aa、Chat 编辑卡（GUI）；e2e/serve real-daemon 并行负载 flake 族（隔离绿即认）。

## Global Constraints

- **text 逐字红线**：所有迁移位点 en 保持现行串逐字（含省略号后缀形态——生产者实际组合形态为准，正则的可选 `(…)?` 组对应生产者有无 … 两种组合的以生产者实际为准逐一登记）；zh=正则模板逐字（$n→占位符）。
- **模型视图零触**：sidecar 绝不进 buildMessages/链行 observation 文本；exit_plan 链行（模型可见）的 sidecar 只能走 KernelEntry/事件旁车字段（Task 3 有调查豁免fallback）。
- **旧正则表只减不增**：每批删行同步 i18n-notice.test（对应 it 改 sidecar 断言）+ `LEGACY_PATTERN_COUNT` 钉值更新（43→39→32→28→13→0，Task 3 走豁免则 28→24）+ emission allowlist 收缩。
- **零新依赖**；生成物纪律（改 messages/locales 提交 `src/i18n/generated/*`；旧 KV 目录本计划预计零变化——全部为 daemon 面，不在扫描域；若变化须查明）。
- **P 逐字规则**；每任务收尾 `pnpm build` + 目标测试绿 + 提交（只 add 本任务文件）。
- **测试模板**：`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs <dist 测试文件>`；GUI `pnpm --dir gui run typecheck && pnpm --dir gui exec vitest run <file>`。

## 文件结构（本计划新增/修改）

```text
src/i18n/render.ts                      # plural 铸造裁定注释（Task 0，无代码变化或一行注释）
src/i18n/messages/notices.ts            # BatchC 全部键（Task 1-5）
src/i18n/messages/tui.ts                # tui.compact.* → notice.compact.* 改名（Task 1）
src/i18n/messages/index.ts + locales/*  # 聚合与双语
gui/src/i18n-notice.ts                  # 按批删行；contextBlock 豁免注释（Task 6）
gui/src/i18n-notice.test.ts             # 对应 it 改 sidecar 断言；LEGACY_PIN 更新
gui/src/i18n-notice.guard.test.ts       # 钉值更新（Task 6 终值）
src/tui/command-entry.ts                # done/failed 内联 t 收口统一（Task 1）
src/tui/chat-projection.ts              # live 命令回执臂传 e.i18n（Task 1）
src/serve/session-commands.ts           # plan/skills-rm/archive/status/interrupted/compact 回执（Task 1/2/4）
src/serve/session.ts                    # 自动压缩三态 mint（Task 1）
src/harness/reactor.ts                  # 阈值/反应式压缩 mint（Task 1）
src/serve/session-approval.ts           # （已迁，无改动）
src/serve/groups-fanout.ts              # 群控制回执 mint（Task 4）
src/serve/remote/connection-pool.ts     # stages i18n 增量字段（Task 4）
src/serve/remote/deployer.ts            # 同上（Task 4）
src/harness/tools/builtin.ts            # exit_plan 链行线程或豁免（Task 3）
gui/src/settings/RemoteHostsPane.tsx    # stages 落参（Task 4）
AGENTS.md + spec 状态行                  # §15 P4a 行 + 状态推进（Task 6）
```

---

## Task 0: plural 铸造裁定（登记，无代码变化）

**Files:**
- Modify: `src/i18n/render.ts`（userNotice 文档注释补裁定一句）
- Modify: `src/i18n/render.test.ts`（追加注释性断言：复数键 userNotice 铸造恒取 other 形态 en=daemon 固定串）

**Interfaces:** Produces: 裁定注释——daemon 英文为固定不变形模板（如 `Cleared 3 queued messages`），`entryTexts().text.en`（other 形态）铸造=字节保真；en 屈折变化属 P5 打磨问题（需 daemon 侧改串），非缺陷。

- [ ] Step 1 注释+断言 → Step 2 `node --test … dist/i18n/render.test.js` 绿 → Step 3 提交 `docs(i18n): userNotice 复数铸造裁定注释(固定不变形模板字节保真,en 屈折归 P5)`

---

## Task 1: /compact 四件套（改名复用 + 铸造 + live 臂 + 闭包统一）

**Files:**
- Modify: `src/i18n/messages/tui.ts`（三键改名 tui.compact.*→notice.compact.*：running/done/failed；增 `notice.compact.interrupted`（en `Context compaction interrupted`/zh `上下文压缩已中断`）与 `notice.compact.activity`（Compacting/压缩中））+ locales + tui.ts 引用更新（src/tui/command-entry.ts P3 查询点同步改名）
- Modify: `src/serve/session.ts`（:1089-1105 自动压缩三态 mint，状态校验：成功态铸 done、中断铸 interrupted、失败铸 failed——按实际终态分流）
- Modify: `src/harness/reactor.ts`（:364-:400 阈值、:556-:571 反应式 mint，text 逐字）
- Modify: `src/serve/session-commands.ts`（:162/:170/:179/:187 /compact 回执 mint）
- Modify: `src/tui/chat-projection.ts`（:87/:112 live 命令回执臂传 `e.i18n`）
- Modify: `src/tui/command-entry.ts`（done/failed 内联 t() 收口：sidecar 优先已就绪，fallback 闭包改 `msg('notice.compact.done'/'notice.compact.failed', params)` 查询或直接删除重复内联——以渲染器优先+词库 fallback 形态统一）
- Modify: `gui/src/i18n-notice.ts`（删 :35-:38 四行）+ `gui/src/i18n-notice.test.ts` + `gui/src/i18n-notice.guard.test.ts`（43→39）
- Test: session.sidecar.test.ts 扩（/compact done 帧+内核+快照三面 + 状态校验：failed 回执不得铸 done 键）

**Interfaces:** Produces: `notice.compact.running/activity/done/failed/interrupted` 五键为 daemon/TUI 共用 canonical（改名裁定：键未发布，pre-merge 免费；namespace=域非平台）。

- [ ] Step 1 失败测试（改名后既有 tui 断言更新；四件套：mint 状态校验直测 + live 臂 e.i18n 落参断言 + 未注册键分支集成测试）→ Step 2 实现 → Step 3 确认（`node --test … dist/serve/session.sidecar.test.js dist/serve/session.compact.test.js dist/harness/reactor.test.js dist/i18n/render.test.js dist/i18n/messages.coverage.test.js` + `pnpm --dir gui exec vitest run src/i18n-notice.test.ts src/i18n-notice.guard.test.ts` + 全 GUI）→ Step 4 提交 `feat(i18n): /compact 四件套(改名复用+状态校验铸造+live 臂接线+闭包统一),GUI 表 43→39`

---

## Task 2: plan 族 11 行（plan 模式回执 7 + 规划中断 1 归并）

**Files:**
- Modify: `src/i18n/messages/notices.ts` + locales（键表：`notice.plan.approvedFullAccess`/`approvedWorkspaceEdits`/`replan {feedback}`/`discarded`（Task 3 的 exit_plan 四行中归属 session-commands 的部分在此——**注意**：:22-25 四行为 builtin 链行归 Task 3；本任务只做 :27-33 七行 + :33 Planning interrupted 归属 session-commands 的 interruptedLabel 规划例）+ `notice.plan.modeOn/already/left/not/busy/queued/interrupted` 七键）
- Modify: `src/serve/session-commands.ts`（:324-:363 回执 mint + :143 interruptedLabel 规划例）
- Modify: `gui/src/i18n-notice.ts`（删 :27-:33 七行）+ test + guard（39→32）
- Test: sidecar.test 扩（plan modeOn/queued 两代表）+ session.plan 相关锚

- [ ] Step 1 失败测试 → Step 2 实现（BatchB 捕获闭包形态）→ Step 3 确认（含 `dist/serve/session.plan` 相关锚 + GUI i18n-notice）→ Step 4 提交 `feat(i18n): plan 模式回执族迁移 sidecar(七键),GUI 表 39→32`

---

## Task 3: exit_plan 链行 4 行（调查 + 线程或豁免）

**Files:**
- Modify: `src/harness/tools/builtin.ts`（:994-:999）
- Modify: `src/i18n/messages/notices.ts` + locales（`notice.plan.approvedFullAccess/approvedWorkspaceEdits/replan {feedback}/discarded` 四键，en/zh=正则表逐字）——仅在线程路线
- Modify: `gui/src/i18n-notice.ts`（删 :22-:25 四行）+ test + guard（32→28）
- Test: sidecar.test 扩 exit_plan 代表用例

**Interfaces:** 调查优先：exit_plan 回执是模型可见链行（steering 内容）；sidecar 须走 KernelEntry/事件旁车（Task 1 已证先例——reactor announce 双通道）。实现者沿 execOut→tool-result 发射点追踪实际通路；**若线程需要把 i18n 塞进 observation 文本或模型视图→走豁免fallback**：四行保留 legacy + i18n-notice.ts 豁免注释 + §15 备注登记（P5 落英文原文），guard 钉 28 改 32 并注释豁免。

- [ ] Step 1 调查（追踪 execOut 通路，写明线程点或豁免理由入报告）→ Step 2 实现（线程或豁免）→ Step 3 确认（sidecar.test/锚 + GUI）→ Step 4 提交 `feat(i18n): exit_plan 裁决回执 sidecar 线程(链行旁车)或登记豁免(按调查结论)`

---

## Task 4: skills-rm/archive/status/interrupted 15 行

**Files:**
- Modify: `src/i18n/messages/notices.ts` + locales（15 键：`notice.skills.learnedRemoved {id}`/`learnedNone {id}`/`learnedUsage {usage}`；`notice.archive.none`/`done`/`unarchiveNone`/`notArchived`/`unarchived`/`deleteNone`/`archiveFirst`/`deleteDone`；`notice.status.sessionRunning/sessionIdle/sessionGeneric {id,status,model,mode}`；`notice.session.interrupted {command}`——en/zh=现行串/正则模板逐字，sessionGeneric 的 status 参数原样透传）
- Modify: `src/serve/session-commands.ts`（:154/:254-:296/:308-:312/:144 mint）
- Modify: `gui/src/i18n-notice.ts`（删 :43-:45/:51-:58/:71-:74 共 15 行）+ test + guard（32→17）
- Test: sidecar.test 扩（archive done + status running 两代表）+ session-commands.test 锚

- [ ] Step 1 失败测试 → Step 2 实现 → Step 3 确认（含 session-commands.test 锚全绿）→ Step 4 提交 `feat(i18n): skills-rm/archive/status/interrupted 回执族迁移 sidecar(15 键),GUI 表 32→17`

---

## Task 5: 群控制 3 行 + 远程 stages 10 行（HTTP 增量字段）

**Files:**
- Modify: `src/i18n/messages/notices.ts` + locales（`notice.group.paused`/`cleared {count}`/`resumed`；`notice.remote.connecting`/`ready`/`checking`/`downloading {version,asset}`/`uploading`/`nodeInstalled {version}`/`probeComplete {version}`/`autoInstalling {version}`/`serverReady`/`deploying`——en=生产者实际组合串逐字（含省略号形态，逐一核对源点），zh=正则模板逐字）
- Modify: `src/serve/groups-fanout.ts`（:130-:138 mint——实现者先核该回执实际通路（pump 事件 or 其他），沿实际通路线程）
- Modify: `src/serve/remote/connection-pool.ts`（:670/:817）+ `src/serve/remote/deployer.ts`（:137-:292）——stage 行结构增可选 `i18n?: I18nSidecar` 增量字段（HTTP JSON 纯增量）
- Modify: `gui/src/settings/RemoteHostsPane.tsx`（:263 落参 `localizeNotice(stage.text, stage.i18n)`）
- Modify: `gui/src/i18n-notice.ts`（删 :47-:49/:60-:69 共 13 行）+ test + guard（17→4）
- Test: sidecar.test 或新 remote-sidecar 测试（stage 帧面断言 + RemoteHostsPane 渲染单测沿既有 pane 测试形态）

- [ ] Step 1 失败测试 → Step 2 实现 → Step 3 确认（含 RemoteHostsPane 既有测试 + GUI 全套件）→ Step 4 提交 `feat(i18n): 群控制回执与远程 stages 迁移 sidecar(HTTP 增量字段),GUI 表 17→4`

---

## Task 6: contextBlock 豁免登记 + 守卫终值 + 锚点/状态行 + 全量验证

**Files:**
- Modify: `gui/src/i18n-notice.ts`（contextBlockZh 分支豁免注释：结构化动态块参数化收益低，P5 落英文原文——有据豁免登记）+ guard 钉终值（Task 3 线程路线→0；豁免路线→4，以实测为准注释依据）
- Modify: `AGENTS.md`（§15 P4a 行，P3 行后）+ spec 状态行（`P0–P4a 已落地…`）
- Test/验证：`pnpm build`；定向（sidecar/render/coverage/generator/daemon.pending/session.compact/session-commands/session.wake/reactor.notice/reactor/creator-skills/emission-sites/shell-source-sync）；`pnpm arch-check`；`pnpm selfcheck`；GUI typecheck+全套件；`pnpm --filter sunshinex-shell run test`；`pnpm gui:build`；`pnpm test` 全量一次；creator-skills --labels 并查 268 标签零回归复跑。

- [ ] Step 1 豁免注释+守卫终值 → Step 2 文档 → Step 3 全量验证（证据入报告）→ Step 4 提交 `docs(i18n): 登记 P4a 守卫锚点(contextBlock 豁免+表清零终值),spec 状态推进`

---

## 自审记录（对照 spec §5.2 P4 行拆分与 §3.5/§6.3）

- **逐批迁移**：43 行按 producer/通路分五批（compact 四件套/plan 族/exit_plan/skills-rm 组/群+远程），每批删行+钉值+allowlist 收缩——「按兼容窗收缩」的机检形态。
- **creator skills `--keys` 切换与旧扫描器收缩**：属 P4d（后续子计划，GUI/TUI/CLI 清扫完成后标签全集词库化才可切）——本计划表头登记拆分。
- **组件内硬写说明清零**：P4b 范围（GUI 全量）。
- **plural 裁定**：Task 0 登记——daemon 固定不变形英文模板下 other 铸造=字节保真，en 屈折归 P5。
- **contextBlock 豁免**：结构化动态块参数化收益低，登记有据豁免（spec §4.9/§6.3 精神）；P5 落英文原文。
- 类型一致性：notice.compact.* 改名后 Task 1 内全部消费点同步；tui.compact.activity→notice.compact.activity；stages i18n 字段与 RemoteHostsPane 消费一致；键表 params 与 en 占位符一一对应（generator 兜底）。
