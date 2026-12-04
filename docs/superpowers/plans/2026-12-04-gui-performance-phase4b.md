# GUI Performance Phase 4B Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate long-session O(N) derivation churn in the GUI, move daemon blocking I/O off the synchronous path, and slim the WebSocket protocol — with zero visible behavior change and full backward compatibility for old WS clients.

**Architecture:** Three independent units: (4B-1) freeze non-streaming O(N) derivations on `[structureVersion, seedGen(, running)]` across `Chat.tsx`/hooks, split `MessageList` into a frozen structural layer plus an $O(1)$ incremental tail layer, add a single-slot fast path in the GUI chat reducer, and memoize `ChatRail`/`ChatComposerDock`; (4B-2) asyncify `walkTreeBounded` and `listSessions` (keeping sync versions for CLI/tests), convert the 512-frame ring buffer to $O(1)$ head-index form, gate `nudgeEcho` behind `pendingCmdEchoRef` with a `tail=20` mini-snapshot, and add adaptive backoff to the `/changes` poll; (4B-3) merge adjacent same-track token/reasoning frames inside the daemon's 30ms batch window, add opt-in `{kind:'focus'}` per-session filtering that always passes state-boundary frames, scope reconnect replay to focused sessions, and give group-chat polling an $O(1)$ `rev` short-circuit.

**Tech Stack:** TypeScript 5.6, React 18, Vite 5, Vitest 2 + jsdom (`gui/`), Node 22 `node:test` + `tsc` (`src/`), `ws` 8.

**Spec:** `docs/superpowers/specs/2026-12-04-gui-performance-phase4-design.md` (Section 4: Phase 4B)

## Global Constraints

- Everything from the Phase 4A plan's Global Constraints still applies: Phase 1–3 guarantees preserved, zero visible UI/interaction regressions, `.jsonl` format/ordering untouched, `shell/src/main.ts` untouched, structural-invariant tests only (no wall-clock assertions), and never stage the main checkout's unrelated dirty files.
- **WS backward compatibility is a hard gate:** a client that never sends `{kind:'focus'}` must receive exactly the same frame stream as before 4B (full broadcast, full replay). Old clients must not break.
- **State-boundary frames are never filtered:** `model-start`, `done`, `error`, `approval*`, `bg-task`, `catalog-changed`, `task-*`, `delegation-*`, `team-*`/`teammate-created`, `agent-message`, `steer` and board frames always reach every client regardless of focus.
- **Frame merge is semantics-preserving:** only adjacent same-`sessionId`, same-`e.type` ∈ {`token`,`reasoning`}, same `payload.subagent` frames in the 30ms batch queue may merge (concat `text`, keep the later `seq`/`ts`); anything else (different type, different session, different subagent, non-batch clients) must pass through untouched, in order.
- Read paths that race live buffered journals must keep read-your-writes behavior introduced in 4A (`flushBufferedJournalForPath`) — `listSessionsAsync` included.
- Commit only files each task touches.

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `gui/src/chat-reducer.ts` | Modify | Single-slot tail fast path in the view remap: when the kernel advance touched exactly the openSeg entry (usually last), patch only that slot and skip the full `mapEntries` remap + `mergeSplitThinking` scan |
| `gui/src/pages/Chat.tsx` | Modify | Freeze `entryTexts`, `commandRunning`, `runFooterMapOfStable` on `[structureVersion, seedGen(, running)]` via entries refs |
| `gui/src/pages/chat/use-chat-changes.ts` | Modify | Freeze `hasRunChanges` |
| `gui/src/pages/chat/use-chat-session-info.ts` | Modify | Freeze `runCount` |
| `gui/src/pages/chat/use-chat-dyn-blocks.ts` | Modify | Replace `[...entries].reverse().find(...)` with a backward `for`; shallow-compare `dynBlocks` to keep reference when content equal |
| `gui/src/pages/chat/ChatRail.tsx` | Modify | `React.memo` + `rows` recomputed only on `[structureVersion, seedGen]` (entries via ref) |
| `gui/src/pages/chat/chat-composer-dock.tsx` | Modify | `React.memo` |
| `gui/src/pages/chat/MessageList.tsx` | Modify | Structural layer (`dayGroups`, `units` skeleton, `unitIndexByKey`, `unitIndexOfEntry`, `userUnitIdx`) frozen on `[structureVersion, seedGen, hiddenKeys, collapsedRuns]`; incremental layer patches only the changed entry's `UnitSpan` and suffix-recomputes `prefixOffsets`; falls back to full recompute when >1 non-tail block changes |
| `gui/src/pages/chat/derivation-stability.test.tsx` | Create | 1500-entry / 30-batch spy-counter tests: zero full rebuilds during streaming, equivalence vs full recompute, recompute-on-structure-change |
| `src/serve/file-handlers.ts` | Modify | `walkTreeEntriesAsync`: `fs.promises.readdir` BFS yielding via `setImmediate` every ~200 dirs + async `git check-ignore --stdin` batches; 10s TTL cache + per-root single-flight `inFlight` map |
| `src/serve/sessions-list-handlers.ts` | Modify | `/sessions`, `/sessions/recent` routes call `listSessionsAsync` |
| `src/session/journal.ts` | Modify | `listSessionsAsync` (readdir + bounded-concurrency stat/head reads reusing `sessionHeadCache`, cache capped at 5000 entries); sync `listSessions` kept verbatim |
| `src/serve/session.ts` | Modify | `frames` ring buffer: fixed array + `ringHead`/`ringCount`, $O(1)$ overwrite past 512, replay order identical |
| `src/serve/file-handlers.async.test.ts` | Create | Async/sync parity + single-flight dedup tests |
| `src/session/journal.listsessions.test.ts` | Create | `listSessionsAsync` parity/order + cache-cap test |
| `src/serve/session.ring.test.ts` | Create | Ring-buffer replay-order parity across the 512 boundary |
| `gui/src/pages/chat/use-session-events.ts` | Modify | `nudgeEcho`: skip when the pending command echo was already reconciled by live frames; otherwise fetch `tail=20` only |
| `src/serve/daemon-ws.ts` | Modify | 30ms-batch adjacent token/reasoning merge; per-connection `focusSet`; filter non-focus `token`/`reasoning` only; focused-scoped replay |
| `gui/src/connection-transport.ts` | Modify | Send `{kind:'focus'}` on connect and expose a `sendFocus(sessionId, sideIds)` |
| `gui/src/use-connection-wiring.ts` | Modify | Emit focus on session open/switch and side-list changes |
| `src/serve/sunx-groups.ts` + `src/serve/daemon.ts` | Modify | Group detail response gains monotonic `rev` |
| `gui/src/pages/group/use-group-room.ts` | Modify | `rev` O(1) compare replaces full `JSON.stringify` signature; pause polling when `document.hidden`; immediate refresh on visible |
| `src/serve/daemon-ws.focus.test.ts` | Create | Merge-equivalence, focus-filter, old-client-compat, replay-scope tests |
| `gui/src/pages/group/group-room-rev.test.ts` | Create | rev equal ⇒ no setState/no stringify; rev bump ⇒ refresh; hidden ⇒ poll paused |

---

### Task 1 (4B-1): Long-Session Frontend Derivation Freezing + MessageList Incremental Layer

**Files:**
- Modify: `gui/src/chat-reducer.ts`, `gui/src/pages/Chat.tsx`, `gui/src/pages/chat/use-chat-changes.ts`, `gui/src/pages/chat/use-chat-session-info.ts`, `gui/src/pages/chat/use-chat-dyn-blocks.ts`, `gui/src/pages/chat/ChatRail.tsx`, `gui/src/pages/chat/chat-composer-dock.tsx`, `gui/src/pages/chat/MessageList.tsx`
- Create: `gui/src/pages/chat/derivation-stability.test.tsx`

**Interfaces:**
- Consumes: `chat.structureVersion`, `chat.seedGen`, `chat.entries` (ChatState), existing memo helpers in `use-chat-derived.ts` (frozen-resolver pattern from Phase 4A: read live data through a ref, depend only on structure keys).
- Produces:
  - Behavioral contract: during pure streaming token/reasoning appends (no structure change), NONE of `dayGroups` full grouping, `unitIndexByKey`, `unitIndexOfEntry`, `userUnitIdx`, `ChatRail.rows`, `entryTexts`, `runFooterMapOfStable`, `hasRunChanges`, `runCount` recomputes; the only DOM-facing change is the streaming entry's own unit.
  - `prefixOffsets` suffix recompute starting at the changed unit index (loop length 1 when the changed entry is the transcript tail).

- [ ] **Step 1: Write failing tests (`gui/src/pages/chat/derivation-stability.test.tsx`)**

Build a 1500-entry transcript via the real reducer (`applyChatEvent`/seed path), wrap counters around the pure helpers where possible (`dayGroups` grouping fn, `unitIndexOfEntry` builder, `ChatRail` rows builder) using `vi.fn` wrappers or module spies, then render `MessageList` (use the Phase 4A UA-spoof pattern from `memo-stability.test.tsx` to activate the real virtual path) and:

```ts
// sketch — follow memo-stability.test.tsx harness conventions
it('streaming token batches trigger zero structural rebuilds', async () => {
  // seed 1500 entries (mix of user/assistant/tool/run across ~30 runs)
  // render MessageList with counters wired
  // push 30 assistant token batches through applyChatEvent + rerender
  expect(dayGroupsBuilds).toBe(0);        // full day-group slicing count during streaming
  expect(unitIndexOfEntryBuilds).toBe(0); // per-entry index map rebuilds
  expect(railRowsBuilds).toBe(0);         // ChatRail rows rebuilds
  // visible output equals a full-recompute baseline render (html equivalence)
});

it('tool append / collapse / prepend still rebuild structure exactly once', () => {
  // append a tool-call+result pair → structure rebuild count increments exactly 1
  // toggle a collapsedRuns key → exactly 1 rebuild
  // prepend older history (structureVersion bump) → exactly 1 rebuild
});
```

Also unit-test the reducer fast path directly: applying a `token` event to a state whose openSeg is the last entry returns a state where `entries` is a new array but every index except the openSeg slot is reference-identical to the previous array's slots, `structureVersion` unchanged, and the result `deepEqual`s the old full-path output.

- [ ] **Step 2: Run tests to verify RED** — Run: `pnpm --dir gui exec vitest run src/pages/chat/derivation-stability.test.tsx` → FAIL (counters > 0 during streaming).

- [ ] **Step 3: Implement**

1. **`gui/src/chat-reducer.ts` tail fast path** — in the kernel-advance → view-remap section, before the generic remap: if the new kernel state differs from the previous only in the openSeg entry object (same `entries.length`, same `openSeg`, all other slots reference-identical), produce the next view by copying the previous view arrays and replacing only that slot's view entry (reusing the existing per-entry view builder for that one entry). Skip `mergeSplitThinking` only when the patched entry is not a `thinking` segment whose merge boundary could change (thinking appends must keep the old path, or extend the fast path to patch the merged thinking view directly — implementer's judgment, correctness first, and the equivalence test is the gate). `structureVersion` unchanged.
2. **`Chat.tsx` / hooks freezing** — convert `entryTexts`, `commandRunning`, `runFooterMapOfStable`, `hasRunChanges`, `runCount` to the Phase 4A frozen-resolver pattern: read `entries` through a ref, depend on `[structureVersion, seedGen]` (add `running` where the value flips with run state: `commandRunning`, `hasRunChanges`). Keep outputs deep-equal to current values.
3. **`use-chat-dyn-blocks.ts`** — replace `[...entries].reverse().find(...)` with a backward `for` loop; wrap `dynBlocks` result in a content shallow-compare that returns the previous array reference when every `{kind,count,done,state}` matches.
4. **`ChatRail` / `ChatComposerDock`** — wrap both in `React.memo`; `ChatRail`'s `rows` memo moves to deps `[structureVersion, seedGen]` reading entries via ref. Audit every prop `ChatRail`/`ChatComposerDock` receives from `Chat`/`MessageList` and stabilize any newly-breaking inline callbacks with the latest-ref pattern (Phase 4A convention).
5. **`MessageList.tsx` two-layer split** — introduce `structureKey` = compact join of `[structureVersion, seedGen, hiddenKeys signature, collapsedRuns signature]`; `dayGroups`/`units` skeleton/`unitIndexByKey`/`unitIndexOfEntry`/`userUnitIdx` memos depend on `[structureKey]` (computed via refs for the set signatures). Add an incremental effect/memo: when `entries` ref changed but `structureKey` did not, locate the single changed entry by seq (the streaming entry — detect by comparing tail slot references backward, stop at first difference; if more than one difference or the difference is not the last entry, fall back to full rebuild), patch that one `UnitSpan`, and recompute `prefixOffsets` only from that unit index onward. `offsets`, `liveRun*` and scroll consumers must keep working unchanged — suffix recompute must leave earlier offsets untouched (verify via the equivalence test).

- [ ] **Step 4: Run tests + typecheck + existing suites** — `pnpm --dir gui exec vitest run src/pages/chat/derivation-stability.test.tsx src/pages/chat/memo-stability.test.tsx && pnpm --dir gui run typecheck` → GREEN; then full GUI suite → no new failures.

- [ ] **Step 5: Commit** — `git add` the touched files; message: `perf(gui): freeze non-streaming O(N) chat derivations and add MessageList incremental tail layer (4B-1)`

---

### Task 2 (4B-2): Daemon Blocking-Source Asyncification + Reseed Slimming

**Files:**
- Modify: `src/serve/file-handlers.ts`, `src/serve/sessions-list-handlers.ts`, `src/session/journal.ts`, `src/serve/session.ts`, `gui/src/pages/chat/use-session-events.ts`, `gui/src/pages/chat/use-live-changes.ts`
- Create: `src/serve/file-handlers.async.test.ts`, `src/session/journal.listsessions.test.ts`, `src/serve/session.ring.test.ts`

**Interfaces:**
- Produces:
  - `walkTreeEntriesAsync(root: string, opts?): Promise<SameShapeAsSync>` — output集合/字段与同步版完全一致；per-root single-flight（并发调用共享同一 in-flight Promise）；10s TTL 缓存语义不变。
  - `listSessionsAsync(dataDir: string, opts?): Promise<SessionMeta[]>` — 排序与字段与同步 `listSessions` 一致；`sessionHeadCache` 复用并加 5000 条上限（满额删最旧，不整清）；读前对活跃 buffered journal 执行 `flushBufferedJournalForPath`（4A 契约）。
  - Ring buffer：`frames` 固定长度数组 + head/count 游标；`snapshotReplay()`（或既有读取面）输出顺序与 `Array.shift` 版完全一致；写入 $O(1)$。
  - `nudgeEcho` 行为契约：实时帧已核销 `pendingCmdEchoRef` 时 0 次 HTTP；未核销时仅 `GET snapshot?tail=20` 并走既有合入路径。
  - `/changes` 轮询：响应耗时 >300ms ⇒ 间隔 10s→20s→30s（封顶）；收到新改动事件或 `window` focus ⇒ 立即复位 10s 并刷新；`document.hidden` ⇒ 暂停。

- [ ] **Step 1: Write failing tests**
  - `file-handlers.async.test.ts`: 在临时目录构造含 `.gitignore` 的嵌套树（git init 或 monkeypatch `execFile` 为受控 stub——若环境无 git，stub 必须覆盖同步与异步两条路径），断言 `walkTreeEntriesAsync` 与 `walkTreeBounded` 输出集合/字段 deep-equal；并发 5 次调用仅触发 1 次底层扫描（计数 stub）；TTL 内第二次调用不再扫描。
  - `journal.listsessions.test.ts`: 建多档（不同 mtime/size/头部 meta），`listSessionsAsync` 与同步版输出 deep-equal（排序一致）；写入 5001 个缓存键后断言缓存 size ≤ 5000 且热键仍在；对带 buffered journal 在写未落盘行的档，`listSessionsAsync` 立即可见该行（read-your-writes）。
  - `session.ring.test.ts`: 泵入 1200 帧后按既有回放面读取，顺序与旧 `Array.shift` 语义（保留最新 512、最老先出）逐帧一致；恰在 512 边界（第 511/512/513 帧）处断言无重排/无缺帧。
  - GUI 侧（可并入 derivation-stability 文件或独立）：`nudgeEcho` 在 `pendingCmdEchoRef` 已清时 0 次 `conn.snapshot` 调用；未清时恰好 1 次且 URL 带 `tail=20`（mock conn 断言参数）。

- [ ] **Step 2: Run to verify RED.**

- [ ] **Step 3: Implement** per the Interfaces contracts above; keep sync `walkTreeBounded`/`listSessions` verbatim for CLI/tests; route handlers swap to async versions; `use-live-changes.ts` gains the backoff state machine (pure, testable helper `nextPollInterval(lastMs: number, currentMs: number): number` exported and unit-tested: >300 → next step up, ≤300 → 10s cap reset logic lives at call sites).

- [ ] **Step 4: Run tests** — `pnpm exec tsc -p tsconfig.json && node --test dist/serve/file-handlers.async.test.js dist/session/journal.listsessions.test.js dist/serve/session.ring.test.js` + GUI typecheck/targeted vitest → GREEN; affected existing suites (`session-handlers`, `daemon.*`, `file-handlers` sync tests) stay green.

- [ ] **Step 5: Commit** — `perf(serve+gui): asyncify workspace/session scans, O(1) event ring, lightweight nudgeEcho, adaptive /changes backoff (4B-2)`

---

### Task 3 (4B-3): WS Batch Merge + Focus Filtering + Group `rev` Poll

**Files:**
- Modify: `src/serve/daemon-ws.ts`, `gui/src/connection-transport.ts`, `gui/src/use-connection-wiring.ts`, `src/serve/sunx-groups.ts`, `src/serve/daemon.ts`, `gui/src/pages/group/use-group-room.ts`
- Create: `src/serve/daemon-ws.focus.test.ts`, `gui/src/pages/group/group-room-rev.test.ts`

**Interfaces:**
- Client→server control frame: `{ kind: 'focus', sessionId: string, sideIds?: string[] }`（ws message 通道，与既有上行消息共存；未知 `kind` 忽略不抛）。
- Server per-connection state: `focusSet: Set<string> | null`（null = 未声明 = 旧客户端 = 全量广播）。
- Filter rule（仅当 `focusSet !== null`）: `sessionId ∉ focusSet` 且 `e.type === 'token' | 'reasoning'` ⇒ 跳过；其余一切帧照发。`focus` 帧本身不广播。
- Merge rule（仅 batch=1 队列内）: 队尾帧与新帧 `sessionId` 相同、`e.type` 相同且 ∈ {`token`,`reasoning`}、`payload.subagent` 相同（含同为缺席）⇒ `prev.e = { ...prev.e, text: prev.e.text + next.e.text, ts: next.ts }`，`seq` 取 `next.seq`；其余一律原样入队。
- Replay rule: 连接建立/重连回放时，`focusSet === null` ⇒ 现状全量（全会话环窗 + journal shadow 面）；否则仅对 focus 会话全量回放，非 focus 会话只回放状态边界帧（同 Filter rule 的非 token/reasoning 帧）。连接 URL 可选 `?focus=<sessionId>` 首连即带 focusSet。
- Group `rev`: `sunx-groups` 详情响应新增单调递增整数 `rev`（任何会改变 detail 的状态变更自增）；GUI 轮询先比 `rev`，相等 ⇒ 不 `setState`、不做全量 `JSON.stringify`；`document.hidden` ⇒ 暂停 interval，`visibilitychange` 回可见 ⇒ 立即拉一次并恢复轮询。

- [ ] **Step 1: Write failing tests** — `daemon-ws.focus.test.ts`（复用既有 daemon-ws 测试的 hub/client 装配模式）:
  - merge：30ms 窗内同会话 20 个 token ⇒ 客户端收到 1 帧且 `text` 逐字拼接、`seq` 为末帧；夹 `tool-call` 或不同 subagent ⇒ 不误合并；非 batch 客户端收到逐帧原文。
  - focus：声明 `focus='s1'` 后 s2 的 token/reasoning 不下发，s2 的 `model-start`/`done`/`tool-call`/`bg-task` 必达；未发 focus 的第二连接全量收到（兼容性断言）；`?focus=` URL 形态同断言。
  - replay：focus 客户端重连回放仅含 focus 会话 token + 全客户端边界帧；旧客户端回放不变。
  - `group-room-rev.test.ts`：mock `sunxGroupDetail` 返回相同 `rev` ⇒ 轮询 N 次后 setState/`JSON.stringify` 计数不增长；`rev` 变化 ⇒ 刷新；`document.hidden` ⇒ interval 停，回可见 ⇒ 立即一次。

- [ ] **Step 2: Run to verify RED.**

- [ ] **Step 3: Implement** per contracts; `use-connection-wiring.ts` 在 openSessionId 变化与 side 列表变化时经 `sendFocus` 上行（debounce/合并不强求，切会话频率低）。

- [ ] **Step 4: Run tests** — backend `node --test dist/serve/daemon-ws.focus.test.js dist/serve/daemon.groups.test.js dist/serve/daemon.shadow.test.js` + GUI targeted vitest + typecheck → GREEN; full suites no new failures.

- [ ] **Step 5: Commit** — `perf(serve+gui): merge batch-window deltas, focus-scoped WS filtering with legacy compat, group rev polling (4B-3)`

---

### Task 4: Phase 4B Full Verification Gate

- [ ] `pnpm test`（backend 全量）
- [ ] `pnpm --dir gui run typecheck && pnpm --dir gui run test`
- [ ] `pnpm --dir gui run build`
- [ ] 对照 spec §2.1 验收表逐行核对 4B 行（长会话 0 全量重建 / walkTree+listSessions 异步 / WS 合并 + focus 过滤 + 群聊 rev），记录到最终报告。
