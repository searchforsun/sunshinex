# 产品语言 P2（daemon 结构化提示 sidecar）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** daemon 用户可见 notice/error 事件获得可选 `{ key, params }` i18n sidecar（写链英文不变），sidecar 经 SessionEvent → KernelEntry → seg/journal → 快照全链存活；`src/i18n/render.ts` 共享渲染器落地（sidecar → legacy → 英文），GUI `localizeNotice` 委托渲染器并冻结旧正则表（只减不增）；首批迁移 notice-event 族 + /memory 回执族端到端（tool-row 双路径试点），GUI/TUI 对已迁移事件渲染一致。

**Architecture:** 新增 `SessionEvent.i18n?` 与 `KernelEntry.i18n?`（可选旁车字段，显式线程过 entry.ts 归约、seglog spread、journal 行与 parse——不自动穿透）；serve/harness 产出侧经 `userNotice(key, params)` 助手产 `{ text: 英文规范串(来自词库 en), i18n }`，daemon 零本地化；消费侧统一走 `src/i18n/render.ts` 的 `renderNoticeText(text, i18n, legacy)`（sidecar 命中→`msg(key, params)` 调用时求值；未命中→legacy 表；再未命中→英文原文）。GUI `localizeNotice(md, i18n?)` 委托渲染器，旧正则表成为 legacy 兼容面按批收缩。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.9、node:test + vitest（GUI）、React 18；零新依赖。

**Spec:** `docs/superpowers/specs/2026-12-25-product-language-i18n-design.md`（P2 = §5.2 P2 行；协议 = §3.5；守卫 = §6.3；兼容 = §5.4）

## 前置事实（执行者必读，源自 P2 摸底）

- **发射点**：13 个 pump/emit 位点；`session-commands.ts` 的回执经捕获闭包走 tool-result 事件（不是 notice 事件）；纯固定字面量 3 处（session-wake.ts:148、session.ts:510、reactor.ts:553）。
- **GUI 模式表 61 条**（gui/src/i18n-notice.ts:14-91 + contextBlockZh 整块）按种类：notice-event 6、tool-row 44、other 11（远程主机 stages ×10、群控制回执 ×3 等）。**tool-row 文本随链存储**——sidecar 以「journal/KernelEntry 旁车字段」存活（spec §3.5 明文允许：写链 observation 仍英文，i18n 为可选旁车），严禁进入 buildMessages 派生的模型视图。
- **双路径**：live=SessionEvent.text（EventFrame WS）；快照/回放=`kernel.replay()` 的 KernelEntry.md（GET /session/:id/snapshot）。sidecar 必须两处存活。
- **journal 显式挑字段**：SessionEvent→KernelEntry 归约在 src/session/entry.ts（notice :553-565、error :569，显式挑字段）；KernelEvent→seg 行 spread 在 src/session/seglog.ts:65-105；行解析 parseJournalFile 在 src/session/journal.ts:465-474，行型 journal.ts:71。新字段须三处显式线程 + 行型登记，**不会自动穿透**。
- **TUI**：内核投影 src/tui/chat-projection.ts:97-101 notice 原样 `pushMsg('system', e.md)`、error :103 `t('Error: …','错误：…')` 前缀双语；另有 /compact 迷你表 src/tui/command-entry.ts:23-39。
- **既有违规顺手修**：session.ts:1159 daemon 侧 `t()` 双语（违反「daemon 不本地化」）→ 改英文规范串 + sidecar；session.ts:534-539 中文写链行（潜在 §14 违规）→ 改英文规范串 + sidecar + zh 入词库。
- **localizeNotice 5 个调用点**：chat-reducer.ts:230（notice 归约，双源 live+快照）、EntryViews.tsx:383（斜杠命令完成回执）、tool-entry-body.tsx:228（exit_plan 链行——P2 不迁移，legacy 保留）、group-message-view.tsx:335（other 类，legacy 保留）、RemoteHostsPane.tsx:263（other 类，legacy 保留）。
- **锚测试**：gui/src/i18n-notice.test.ts（全表 zh 渲染 + en 门）；daemon.pending.test（WS 帧文本逐字）；session-commands.test（/memory 族文本）；reactor.notice.test（settle 双通道）；session.compact.test（压缩文本正则）——全部保持绿（text 不变）。
- **P0/P1 已有接口**：`msg/describe/entryTexts/SUPPORTED_LANGUAGES/MessageKey`（src/i18n/index.ts，GUI 经 gui/src/i18n.ts 转出）；词库域 messages/{common,approval,settings,agent,sunx,team,notices,errors}.ts（notices.ts 现有 notice.chat.cleared、errors.ts 现有 error.channel.duplicate）；`--labels` 并查。

## Global Constraints

- **写链英文不变（红线）**：所有迁移位点的 `text/md` 保持现行英文规范串逐字不变（机器契约/锚测试钉住）；sidecar 只是旁车字段，绝不进 buildMessages 模型视图；daemon 零本地化（产出侧禁止调 `msg()` 的当前语言值——英文规范串取自词库 en 通道）。
- **行为兼容**：未迁移位点渲染零变化（legacy 表兜底）；旧 journal（无 i18n 字段）回放→legacy→英文（§5.4）；`--json`/WS 帧文本契约不变（帧加字段纯增量，旧客户端忽略）；live 与快照对已迁移事件渲染一致。
- **旧正则表冻结**：`gui/src/i18n-notice.ts` PATTERNS 只减不增；每迁移一批删除对应行并同步 i18n-notice.test（该测试的对应 it 改为 sidecar 断言或删除）。
- **零新依赖**；TypeScript strict CommonJS；提交只 `git add` 本任务文件；生成物纪律同前（改 messages/locales 必跑 gen 并提交 `src/i18n/generated/*` + `src/i18n-catalog.generated.ts`——本 P2 不迁移 GUI `t()` 面，旧目录预计零变化，若意外变化须查明）。
- **P2 逐字规则（沿 P1 Ruling）**：键值 en=现行英文规范串逐字；zh=既有正则表 zh 模板逐字（捕获组→params 占位）；无既有 zh 的新键按 spec §4 手册写规范 zh（去翻译腔、符号节制）。
- **测试模板**：主仓 `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/.worktrees/i18n-p0/scripts/test-env.cjs <dist 测试文件>`；GUI `pnpm --dir gui run typecheck && pnpm --dir gui exec vitest run <file>`。
- 已知预存在失败（裁定不阻断）：2 插件产物测试、superellipse-aa、Chat 编辑卡、real-daemon 并行负载 flake 族（daemon.groups/sandbox.abort/daemon.contract ⑨b/daemon.shadow/e2e.rewind——隔离跑绿即认）。

## 文件结构（本计划新增/修改）

```text
src/types.ts                            # SessionEvent.i18n?: I18nSidecar
src/session/kernel.ts + entry.ts        # KernelEntry.i18n?；notice/error/tool 归约线程（:553-569 邻域）
src/session/seglog.ts                   # seg 行 spread/parse 线程（:65-105、:231 邻域）
src/session/journal.ts                  # 行型 +i18n?（:71）、parseJournalFile 透传
src/i18n/render.ts                      # 新建：I18nSidecar 类型、userNotice 助手、renderNoticeText 渲染器
src/i18n/render.test.ts                 # 渲染器单测
src/i18n/messages/notices.ts            # 扩充：Batch A + Batch B 全部键
src/i18n/locales/en.ts / zh.ts          # 对应双语
src/i18n/index.ts                       # 转出 render.ts 面（如需）
src/serve/session.ts                    # 迁移位点（:510/:534-539/:1159）
src/serve/session-approval.ts           # 迁移（:136/:149）
src/serve/session-wake.ts               # 迁移（:148）
src/serve/session-handlers.ts           # 迁移（:1095-1100）
src/harness/index.ts + memory/*         # settle/memory 族迁移（经 reactor announce 双通道）
src/harness/reactor.ts                  # announce 双通道 sidecar（:620 邻域）
src/serve/session-commands.ts           # Batch B：/memory 族 12 条回执 sidecar 线程
gui/src/chat-reducer.ts                 # mapOne 传 i18n（:230）
gui/src/i18n.ts                         # 转出 renderNoticeText（如需）
gui/src/i18n-notice.ts                  # localizeNotice(md, i18n?) 委托渲染器；PATTERNS 按批删行
gui/src/i18n-notice.test.ts             # sidecar 优先级用例 + 已迁移行断言更新
gui/src/pages/chat/EntryViews.tsx       # /memory 完成回执落 i18n（Batch B）
src/tui/chat-projection.ts              # notice/error 经渲染器（一致性）
AGENTS.md + spec 状态行                  # §15 P2 锚点 + 状态推进
```

---

## Task 1: 协议基座——sidecar 字段全链线程（零行为变化）

**Files:**
- Modify: `src/types.ts`（SessionEvent +i18n?）
- Modify: `src/session/kernel.ts`、`src/session/entry.ts`（KernelEntry +i18n?；notice/error/tool 归约线程）
- Modify: `src/session/seglog.ts`、`src/session/journal.ts`（seg 行型/解析线程）
- Test: `src/serve/session.sidecar.test.ts`（新建）

**Interfaces:**
- Produces: `interface I18nSidecar { readonly key: string; readonly params?: Readonly<Record<string, string | number>> }`（登记 src/types.ts，SessionEvent/KernelEntry 共用）；`userNotice(key, params?)` 与 `renderNoticeText` 在 Task 2 落地（本任务先落类型与线程，助手占位可同文件先行导出类型）。
- 线程点（摸底行号）：entry.ts notice 归约（:553-565，+`i18n: e.i18n`，仅在有值时携带）；error 归约（:569 同法）；tool-result→tool 条目归约（同文件内 tool 分支，+i18n 透传）；seglog spread（:65-105）notice/error/tool 行 +i18n；journal.ts 行型（:71 邻域三类行 +`i18n?`）；parseJournalFile 透传（:465-474）；kernel.replay() 产出的 KernelEntry 天然携带（内存条目直通）。

- [ ] **Step 1: 写失败测试** `src/serve/session.sidecar.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
// 断言一：SessionEvent 带 i18n 时，pump 后 KernelEntry 携带同值 sidecar（内存直通）
// 断言二：该条目经 seg 行落盘 → parseJournalFile → reduceSegRows 回放后 i18n 原样存活
// 断言三：不带 i18n 的旧形态事件，KernelEntry 无 i18n 字段（undefined），回放兼容
// 断言四：snapshot messages（kernel.replay()）中条目携带 i18n
// 具体装配沿 src/serve/session.compact.test.ts 的既有 daemon/kernel 测试惯例
// （构造 SessionRuntime 或直接驱动 SessionKernel + SessionJournal；断言对象深比较 sidecar）；
// 实现者读该文件后按同风格落 4 个用例——此处钉行为契约，不钉装配细节。
test('sidecar threads through kernel entry, seg row, journal round-trip and snapshot', async () => {
  // …按上述四断言实现（RED：字段不存在）
});
```

（测试文件正文由实现者按既有 daemon 测试惯例写全——四断言即验收契约：内存直通、落盘回放存活、旧形态 undefined、快照可见。）

- [ ] **Step 2: 确认失败**（i18n 字段不存在，tsc + 断言双红）
- [ ] **Step 3: 实现**线程五点（types/kernel+entry/seglog/journal 行型/parse；全部可选字段、显式携带；严禁改动 buildMessages 面与工具观察文本）
- [ ] **Step 4: 确认通过**：`pnpm build && node --test --require …/scripts/test-env.cjs dist/serve/session.sidecar.test.js dist/session/journal.test.js dist/harness/reactor.notice.test.js dist/serve/daemon.pending.test.js`（锚全绿=text 契约未动）+ `pnpm test` 全量一次（预存在失败清单外零新增）
- [ ] **Step 5: 提交** `git add src/types.ts src/session src/serve/session.sidecar.test.ts && git diff --cached --stat && git commit -m "feat(i18n): sidecar 旁车字段全链线程(SessionEvent/KernelEntry/seg/journal/快照),可选增量零行为变化"`

---

## Task 2: `src/i18n/render.ts` 渲染器与 `userNotice` 助手

**Files:**
- Create: `src/i18n/render.ts`
- Modify: `src/i18n/index.ts`（转出）
- Test: `src/i18n/render.test.ts`

**Interfaces:**
- Consumes: Task 1 `I18nSidecar`；P0 `msg/entryTexts/getLanguage/MessageKey/interpolate`（interpolate 为 index.ts 私有——如需复用则从 index.ts 导出或在本文件实现等价占位符替换，实现者按最小侵入选择并在报告记偏差）。
- Produces:
  - `userNotice(key: MessageKey, params?: Readonly<Record<string, string | number>>): { text: string; i18n: I18nSidecar }` — text=词库 **en 通道**插值结果（`entryTexts(key).text.en` 经占位符替换；daemon 语言无关），i18n={key,params}；
  - `renderNoticeText(text: string, i18n: I18nSidecar | undefined, legacy: (md: string) => string): string` — i18n 命中且词库有该 key→`msg(key, params)`（当前语言，调用时求值）；i18n 存在但 key 不在词库→legacy(text)；无 i18n→legacy(text)；legacy 返回原样（未命中）时即英文原文兜底——语义即「渲染器只做解析序，legacy 表由调用方注入」。

- [ ] **Step 1: 失败测试** `src/i18n/render.test.ts`（用例：①en 规范串=词库 en 值插值；②renderNoticeText zh 语言下 sidecar 命中返回 zh（setLanguage 切换验证调用时求值）；③key 不在词库→legacy(text)；④无 sidecar→legacy(text)；⑤legacy 未命中→英文原文兜底；⑥params 数值/字符串双型；⑦userNotice 对无 params 键省略 params 字段）
- [ ] **Step 2: 确认失败** → **Step 3: 实现** → **Step 4: 确认通过**（`pnpm build && node --test … dist/i18n/render.test.js dist/i18n/index.test.js`）
- [ ] **Step 5: 提交** `feat(i18n): 渲染器 renderNoticeText(sidecar→legacy→英文)与 userNotice 助手(daemon 英文规范串取词库 en 通道)`

---

## Task 3: GUI `localizeNotice` 委托渲染器（表冻结锚）

**Files:**
- Modify: `gui/src/i18n-notice.ts`、`gui/src/i18n.ts`（转出 renderNoticeText）
- Modify: `gui/src/chat-reducer.ts`（mapOne :230 传 `entry.i18n`/`e.i18n`）
- Modify: `gui/src/i18n-notice.test.ts`
- Test: 同 i18n-notice.test.ts

**Interfaces:**
- Produces: `localizeNotice(md: string, i18n?: I18nSidecar): string`——内部改为一行委托 `renderNoticeText(md, i18n, legacyLocalize)`（legacyLocalize=现 PATTERNS 匹配函数提extracted，表内容零变化）；未传 i18n 的 4 个既有调用点（EntryViews/tool-entry-body/group-message-view/RemoteHostsPane）签名兼容零改动。
- 新锚用例（i18n-notice.test.ts 追加）：①传 sidecar（词库键）时 zh 返回词库值、**优先于**表内同文模式；②sidecar key 不在词库→走 legacy；③未传 sidecar→旧行为逐字节不变（全表既有断言即锚）。

- [ ] Step 1 失败测试 → Step 2 委托实现（PATTERNS 原样内提为 legacy 函数，行数计数导出 `LEGACY_PATTERN_COUNT` 供 Task 6 守卫）→ Step 3 确认（`pnpm --dir gui run typecheck && pnpm --dir gui exec vitest run src/i18n-notice.test.ts src/chat-reducer.test.ts`+全 GUI 套件）→ Step 4 提交 `feat(gui): localizeNotice 委托共享渲染器,sidecar 优先/legacy 兜底,模式表冻结为 legacy`

---

## Task 4: Batch A——notice-event 族迁移（含两处既有违规修正）

**Files:**
- Modify: `src/i18n/messages/notices.ts`、`src/i18n/locales/*`
- Modify: `src/serve/session-approval.ts`（:136/:149）、`src/serve/session.ts`（:510/:534-539/:1159）、`src/serve/session-wake.ts`（:148）、`src/serve/session-handlers.ts`（:1095-1100）
- Modify: `src/harness/index.ts` + `src/harness/memory/*` + `src/harness/reactor.ts`（settle/[skills]/[memory] 族双通道 sidecar）
- Modify: `gui/src/i18n-notice.ts`（删对应 6 行）+ `gui/src/i18n-notice.test.ts`（对应 it 改 sidecar 断言）
- Modify: `src/tui/chat-projection.ts`（notice/error 投影经 renderNoticeText，i18n 取 KernelEntry；error 前缀 t() 保留）
- Test: 扩 `src/serve/session.sidecar.test.ts` + 既有锚测试保持绿

**Batch A 键表**（en=现行英文串逐字；zh=正则表模板逐字（$n→占位）；无既有 zh 的按 §4 手册新写）：

| key | params | en（现行串逐字） | zh |
|---|---|---|---|
| notice.approval.resolvedAllow | pid | `approval {pid} resolved: allow` | `审批 {pid} 已裁决：允许` |
| notice.approval.resolvedDeny | pid | `approval {pid} resolved: deny` | `审批 {pid} 已裁决：拒绝` |
| notice.approval.resolvedAlways | pid | `approval {pid} resolved: always` | `审批 {pid} 已裁决：总是允许` |
| notice.ask.answered | pid | `ask {pid} answered` | `问询 {pid} 已作答` |
| notice.wake.autoWakeLimit | — | `auto-wake limit reached (no user message in between)` | `连续唤醒已达上限（期间无用户消息）` |
| notice.wake.recoveryBusy | — | `recovery round skipped: session busy` | `恢复轮跳过：会话忙`（新写） |
| notice.rewind.files | restored/removed/skipped (number) | `Files rewound ({restored} restored, {removed} removed, {skipped} skipped)` | `文件已回退(恢复 {restored}、删除 {removed}、跳过 {skipped})` |
| notice.model.switched | from/to | `Model switched from {from} to {to}` | `模型从 {from} 切换至 {to}`（原 daemon t() zh 逐字） |
| notice.task.questionCancelled | label/taskId | `[{label}] Question cancelled together with the stopped task (task {taskId})`（新写英文规范串，修中文写链） | `[{label}] 提问已随任务停止取消（task {taskId}）`（现行中文逐字） |
| notice.skills.updated | id | `[skills] updated: {id}` | `[skills] 已更新：{id}`（新写） |
| notice.skills.learnedOrUpdated | id | `[skills] learned\|updated: {id}` | `[skills] 已沉淀\|更新：{id}`（新写） |
| notice.memory.saved | slugs | `[memory] saved: {slugs}` | `[memory] 已保存：{slugs}`（新写） |
| notice.memory.capacity | text | （容量后缀按现行串逐字，实现者以 store.ts:513 实串为准登记） | 新写规范 zh |
| notice.memory.consolidationNotApplied | reason | 现行串逐字（consolidate.ts:35） | 新写规范 zh |
| notice.memory.topicPagesNotUpdated | error | 现行串逐字（consolidate.ts:174） | 新写规范 zh |

迁移动作（每位点同法）：produce 侧 `pump({type:'notice', text, i18n, ts})` 其中 `{text, i18n} = userNotice(key, params)`（**text 值与现行串逐字一致**——reactor settle 双通道的链尾 notice 行与事件同 text；动态 id/数量照旧拼接进 params）。session.ts:534-539 的中文行与 :1159 的 daemon t() 是两处**许可的值变**（修 §14/daemon 本地化违规；en 为新写规范串），报告中单独列章。GUI：删 PATTERNS 对应 6 行（approval×3/ask×1/auto-wake×1/rewind×1），i18n-notice.test 对应 it 改断言「sidecar 命中 zh」并保留 en 门透传语义。TUI：chat-projection notice 投影改 `pushMsg('system', renderNoticeText(e.md, entry.i18n, (md)=>md))`（TUI 无 legacy 表，未迁移事件英文原样=现状）；error 前缀不变。

- [ ] Step 1 失败测试（sidecar.test 扩：approval/auto-wake/rewind 三代表位点断言帧 text 逐字不变 + i18n 值正确 + zh 渲染经 renderNoticeText）→ Step 2 实现 → Step 3 确认（`node --test … dist/serve/session.sidecar.test.js dist/serve/daemon.pending.test.js dist/serve/session.wake.test.js dist/serve/session.rewind-restore.test.js dist/harness/reactor.notice.test.js dist/harness/reactor.test.js` + `pnpm --dir gui exec vitest run src/i18n-notice.test.ts` + 全 GUI）→ Step 4 提交 `feat(i18n): BatchA notice 事件族迁移 sidecar(审批/问询/唤醒/回退/模型切换/沉淀双通道),修中文写链与 daemon 本地化两处违规,GUI 表冻结收缩`

---

## Task 5: Batch B——/memory 回执族端到端（tool-row 双路径试点）

**Files:**
- Modify: `src/i18n/messages/notices.ts`、`src/i18n/locales/*`
- Modify: `src/serve/session-commands.ts`（/memory 族 12 条捕获闭包→sidecar 线程至 tool-result/kernel tool 条目）
- Modify: `gui/src/i18n-notice.ts`（删对应 12 行）+ test、`gui/src/pages/chat/EntryViews.tsx`（:383 落 i18n）
- Test: session.sidecar.test.ts 扩 + session-commands.test.ts（文本锚保持）+ i18n-notice.test.ts

**Batch B 键表**（zh=正则表模板逐字；en=现行串逐字；params 名实现者按捕获组语义定并登记 context）：

| key | en | zh |
|---|---|---|
| notice.memory.none | `No memories yet` | `暂无记忆` |
| notice.memory.list | `Persistent memories ({count}):\n{list}` | `持久记忆（{count} 条）：\n{list}` |
| notice.memory.noneRemove | `No memories yet — nothing to remove` | `暂无记忆——没有可删除的内容` |
| notice.memory.removeUsage | `Usage: /memory-rm <name or index>. Memories:\n{list}` | `用法：/memory-rm <名称或序号>。持久记忆：\n{list}` |
| notice.memory.unknown | `Unknown memory: {name}` | `没有这条记忆：{name}` |
| notice.memory.removed | `Memory removed: {slug}` | `已删除记忆：{slug}` |
| notice.memory.removalFailed | `Removal failed` | `删除失败` |
| notice.memory.noneConsolidate | `No memories yet — nothing to consolidate` | `暂无记忆——没有可整理的内容` |
| notice.memory.consolidateNeedsModel | `Consolidation requires a real model (current channel is stub/scripted)` | `整理需要真实模型（当前通道为 stub/scripted）` |
| notice.memory.consolidated | `Memory consolidated` | `记忆整理完成` |
| notice.memory.sessionOn | `Persistent memory on for this session` | `本会话持久记忆已开启` |
| notice.memory.sessionOff | `Persistent memory off for this session` | `本会话持久记忆已关闭` |

端到端路径（试点证明双路径）：捕获闭包 `notice(text)` → `notice(userNotice(key, params))` 携带 sidecar → 完成 pump 的 tool-result 事件 + kernel tool 条目（Task 1 已线程）→ GUI 双源（live mapOne 已传；**EntryViews.tsx:383 完成回执面**从 tool 条目数据落 `i18n` 参数）→ zh 渲染；正则表删 12 行。EntryViews 数据链若中途形状不支持（tool entry view data 无 i18n 通道），实现者沿 tool-entry-data 派生链补可选字段（最小侵入），报告记偏差。

- [ ] Step 1 失败测试（sidecar.test：/memory none 与 list 两代表回执的帧/快照双路径断言）→ Step 2 实现 → Step 3 确认（`node --test … dist/serve/session.sidecar.test.js dist/serve/session-commands.test.js dist/serve/session.compact.test.js` + GUI i18n-notice/EntryViews 相关 + 全 GUI）→ Step 4 提交 `feat(i18n): BatchB /memory 回执族端到端 sidecar(捕获闭包→tool-result→内核条目→EntryViews),GUI 表再收 12 行`

---

## Task 6: 守卫、锚点与全量验证收尾

**Files:**
- Modify: `gui/src/i18n-notice.ts`（导出 `LEGACY_PATTERN_COUNT`，若 Task 3 未落）+ 新守卫测试 `gui/src/i18n-notice.guard.test.ts`
- Modify: `src/serve/emission-sites.test.ts`（新建）
- Modify: `AGENTS.md`、spec 状态行

- [ ] **守卫 1（表只减不增）**：`gui/src/i18n-notice.guard.test.ts` 断言 `LEGACY_PATTERN_COUNT === 43`（61−6−12；实现者以实测数为准写入并在报告记实测依据）——任何新增行即红。
- [ ] **守卫 2（位点只减不增）**：`src/serve/emission-sites.test.ts` 用正则扫描 `src/serve` + `src/harness`（非测试文件）中 `type: 'notice'`/`type: 'error'` 事件构造位点清单，与测试内置 allowlist 比对——清单只允许缩小（当前清单=摸底 13 位点 + session-commands 捕获闭包族；实现者以 grep 实测列全）；新增未迁移位点即红。
- [ ] **锚点登记**：AGENTS.md §15 追加 P2 行（守卫=render.test + i18n-notice.guard.test + emission-sites.test + session.sidecar.test；备注=PATTERNS 只减不增、tool-row 双路径、P5 清表方向）。
- [ ] **spec 状态行**：`- 状态：**实施中：P0/P1 已落地，P2 daemon 结构化提示计划已产出**（plans/2026-12-26-product-language-i18n-p2-daemon-sidecar.md）`
- [ ] **全量验证**：`pnpm build`；主仓定向（sidecar/render/i18n 套件/daemon.pending/session-commands/session.compact/session.wake/reactor.notice/reactor/creator-skills）；`pnpm arch-check`；`pnpm selfcheck`；GUI typecheck + 全 GUI 套件 + `pnpm gui:build`；`pnpm test` 全量一次。
- [ ] 提交 `docs(i18n): 登记 P2 sidecar 守卫锚点(表只减不增+位点 allowlist),spec 状态推进`

---

## 自审记录（对照 spec §5.2 P2 行与 §3.5）

- **sidecar 可选增量、写链英文不变**：Task 1 线程全可选；text 逐字红线（锚测试钉）；模型视图零触（buildMessages 不读 i18n）。
- **共用渲染器**：Task 2 单点解析序；GUI Task 3 委托；TUI Task 4 接入（一致性=已迁移事件双语一致；未迁移事件维持现状 GUI-zh/TUI-en，非回归）。
- **逐批迁移**：Batch A（notice-event 6 条 + 双通道族）+ Batch B（/memory 12 条端到端试点）；tool-row 其余 32 条与 other 11 条留 P4（正则表已冻结只减）。
- **旧 journal 兜底**：Task 1 兼容断言 + Task 6 全量（§5.4）。
- **新固定提示无 sidecar 即失败**：守卫 2 位点 allowlist 只减不增（§6.3 的可机检形态）。
- **两处既有违规顺手修**（daemon t() :1159、中文写链 :534-539）：en 为新写规范串=许可值变，报告单列。
- 风险内嵌：contextBreakdownNotice 整块、exit_plan 链行、群控制/远程 stages 均 P2 不动（legacy 保留），避免整块映射与跨包线程摊大饼；`userNotice` en 取词库 en 通道防 daemon 本地化泄漏。
- 类型一致性：I18nSidecar 单点登记 src/types.ts；userNotice/renderNoticeText 签名与三任务消费一致；Batch A/B params 名与 en 占位符一一对应（generator 校验兜底）。
