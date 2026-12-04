# GUI Performance Phase 4C Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bound long-run memory growth (webview pool, image cache, parse caches), cap worst-case single-block DOM (giant code fences), remove the last always-on repaint (exec-shimmer), and harden the performance observability probes — with zero visual/behavioral regression beyond the sanctioned code-block collapse affordance.

**Architecture:** Three independent units: (4C-1) introduce a shared `LruMap` utility and apply it to `mdHastCache`/`hlCache`/`svgCache`/md image seats, give `images-cache` a dual cap (80 entries / ~24MB estimated), bound `WebTabPool` at 6 live `<webview>` guests with active/CDP-lease eviction exemptions (metadata preserved, remount on return), and cap `seenPids`; (4C-2) collapse code fences over 300 lines to an 80-line preview with expand/collapse (copy button always copies full source; ≤300-line blocks byte-identical), and switch `exec-shimmer` from `background-position` text repaint to a pure compositor `opacity` breathing animation; (4C-3) extend `freeze-probe` `__freezeDump()` with a structured summary and add an env-gated daemon event-loop-delay probe exposed at `/debug/perf`. The spec's M1/M2 upgrade gates remain documented evaluation criteria — nothing to implement.

**Tech Stack:** TypeScript 5.6, React 18, Vite 5, Vitest 2 + jsdom (`gui/`), Node 22 `node:test` + `tsc` (`src/`), Electron 44 `<webview>`.

**Spec:** `docs/superpowers/specs/2026-12-04-gui-performance-phase4-design.md` (Section 5: Phase 4C)

## Global Constraints

- All prior Global Constraints apply: Phase 1–3 + 4A + 4B guarantees preserved, zero visible UI/interaction regressions, `.jsonl` untouched, `shell/src/main.ts` untouched (including `disable-gpu-rasterization` at :30 — do NOT remove it), structural-invariant tests only, commit only files each task touches.
- **WebTabPool eviction red lines:** never evict the currently visible/focused web tab of the active seat; never evict a guest under an active agent/CDP lease (recent builtin-browser operation signal); when every over-cap candidate is protected, temporarily exceed the cap and reclaim on the next opportunity. Evicted tabs keep their `tabState` metadata (URL/title/position) and remount+navigate on demand.
- **Code collapse semantics:** ≤300-line fences render exactly as today (no wrapper change visible); >300-line fences default to the first 80 lines + an expand/collapse toggle; the copy action always copies the complete source regardless of collapse state; streaming fences past 300 lines must not mount tens of thousands of spans at once.
- **exec-shimmer:** keep the same visual role (a soft "executing" cue on running tool rows/run lines/group heads), compositor-only properties, and honor `prefers-reduced-motion`.
- Default cap values are exact: `WEB_TAB_POOL_MAX = 6`, `IMAGES_CACHE_MAX_ENTRIES = 80`, `IMAGES_CACHE_MAX_BYTES ≈ 24 * 1024 * 1024`, `CODE_COLLAPSE_THRESHOLD = 300`, `CODE_PREVIEW_LINES = 80`, `SEEN_PIDS_MAX = 2000`, cache LRU sizes unchanged (300/400/200).

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `gui/src/lru-map.ts` | Create | Minimal insertion-order `LruMap<K,V>` (`get` promotes to tail, `set` evicts head past cap, optional `onEvict`) |
| `gui/src/lru-map.test.ts` | Create | Unit tests: promotion, eviction order, cap, onEvict |
| `gui/src/pages/chat/md-render.tsx` | Modify | Replace `mdHastCache` (300), image seat buckets with `LruMap` (no `.clear()` cliffs) |
| `gui/src/highlight.ts` | Modify | Replace `hlCache` (400) with `LruMap` |
| `gui/src/Mermaid.tsx` | Modify | Replace `svgCache` (200) with `LruMap` |
| `gui/src/images-cache.ts` | Modify | Dual-cap LRU (80 entries, byte-estimate ≤24MB), evict-oldest loop |
| `gui/src/connection-transport.ts` | Modify | `seenPids` bounded at 2000 (FIFO only) — reset-clear deliberately omitted (fix round 1 ruling: both reset paths are test-anchored G4 reconnect-dedup contracts; clearing would resurface duplicate pending cards) |
| `gui/src/tabs/WebTabPool.tsx` + `gui/src/use-app-tabs.ts` | Modify | Pool LRU-6 with `lastTouch`, active/CDP exemptions, deferred reclaim |
| `gui/src/web-tab-pool.test.tsx` | Create | LRU eviction, exemption, remount-on-return tests |
| `gui/src/pages/chat/md-render-code.test.tsx` | Create | Code collapse: 300/301 boundary, preview lines, copy-full, expand/collapse |
| `gui/src/pages/chat/md-render.tsx` (`CodeBlock`) | Modify | Collapse affordance per constraints |
| `gui/src/app.css` | Modify | `exec-shimmer` → compositor `opacity` breathing (keep class name & reduced-motion gate) |
| `gui/src/freeze-probe.ts` | Modify | `__freezeDump()` structured summary `{count, maxMs, p95Ms, totalMs, errors, timeline}` |
| `src/serve/daemon.ts` | Modify | `SUNSHINEX_PERF_PROBE === '1'`-gated `monitorEventLoopDelay({resolution:20})` + `/debug/perf` route `{p50Ms,p95Ms,p99Ms,maxMs}` + journal buffer stats; zero overhead when unset |

---

### Task 1 (4C-1): Bounded Memory Governance

**Files:** Create `gui/src/lru-map.ts`, `gui/src/lru-map.test.ts`, `gui/src/web-tab-pool.test.tsx`; Modify `gui/src/pages/chat/md-render.tsx`, `gui/src/highlight.ts`, `gui/src/Mermaid.tsx`, `gui/src/images-cache.ts`, `gui/src/connection-transport.ts`, `gui/src/tabs/WebTabPool.tsx`, `gui/src/use-app-tabs.ts`.

**Interfaces (produces):**
- `LruMap<K, V>` with `constructor(cap: number, onEvict?: (k: K, v: V) => void)`, `get` (promotes), `set` (evicts oldest past cap), `has`, `delete`, `clear`, `size`.
- `images-cache`: dual cap enforced on every insert (byte estimate = dataURL string length); evict-oldest until both bounds satisfied.
- `WebTabPool`: pool of live guests ≤ `WEB_TAB_POOL_MAX = 6`; `lastTouch` refreshed on activate/visibility; eviction picks the oldest non-protected guest; protected = (a) visible web tab of the active seat, (b) guest with an active CDP/agent lease signal (inspect how builtin-browser/CDP facade tracks targets — if a per-tab lease flag does not exist, treat "session in `runningIds` OR a CDP target attach recorded for that tab uid within the last 60s" as the lease signal; document the chosen signal in code); if all over-cap candidates are protected, allow temporary exceed and retry reclaim on the next activate/close event. Eviction destroys the guest; remount happens via the existing pool mount path when the tab is shown again (metadata untouched).
- `seenPids`: FIFO cap 2000 only — reset-clear deliberately omitted (fix round 1 ruling: both reset paths are test-anchored G4 reconnect-dedup contracts; daemon re-sends pendingFrames on every WS connect, so clearing resurfaces duplicate pending cards).

- [ ] **Step 1:** Failing tests first (`lru-map.test.ts`, `web-tab-pool.test.tsx` — LRU eviction order incl. hot-key survival, exemption of active + CDP-leased guests, temporary-exceed then reclaim, remount-on-return preserves tab metadata; plus cache-cap probes in existing cache-related tests if present). Verify RED.
- [ ] **Step 2:** Implement per contracts. Replace every `.clear()`-on-overflow cache cliff found in the three parse caches and md image seats with `LruMap` (keep existing cap constants). Verify GREEN + full GUI suite + typecheck.
- [ ] **Step 3:** Commit — `perf(gui): bound webview pool, image cache, parse caches and seenPids with LRU caps (4C-1)`

---

### Task 2 (4C-2): Long-Tail DOM Control + Compositor-Only Shimmer

**Files:** Modify `gui/src/pages/chat/md-render.tsx` (`CodeBlock`), `gui/src/app.css` (`exec-shimmer` block ~:1937-1945); Create `gui/src/pages/chat/md-render-code.test.tsx`.

**Interfaces (produces):**
- `CodeBlock`: constants `CODE_COLLAPSE_THRESHOLD = 300`, `CODE_PREVIEW_LINES = 80`; fence line count > threshold ⇒ render only the first `CODE_PREVIEW_LINES` highlighted lines + footer toggle `已折叠，共 N 行 · 展开全部` / `收起`; expand renders full content (state per block instance, resets on remount); copy button copies the complete original source in every state; ≤300-line blocks: DOM output identical to today (assert via render equivalence in tests); a streaming fence that crosses 300 lines mid-stream collapses at the next render without mounting the full content first.
- `exec-shimmer`: same class name and placement; replace the `background-position` keyframes with a compositor-only `opacity` breathing (`1 ↔ 0.55`, ~1.6s ease-in-out infinite); delete the `background-clip:text` gradient machinery for this class; `prefers-reduced-motion: reduce` keeps/sets the element static (follow the file's existing reduced-motion conventions).

- [ ] **Step 1:** Failing tests (`md-render-code.test.tsx`: 300-line block renders full & identical DOM to baseline; 301-line block renders 80 preview lines + toggle; toggle expands to 301 and back; copy handler receives full 301-line source; streaming incremental append past threshold does not mount >preview until expand). Verify RED.
- [ ] **Step 2:** Implement; verify GREEN + full GUI suite + typecheck. Grep `app.css` to confirm no other rule depends on the removed shimmer background machinery.
- [ ] **Step 3:** Commit — `perf(gui): collapse >300-line code fences to 80-line preview and make exec-shimmer compositor-only (4C-2)`

---

### Task 3 (4C-3): Observability Hardening

**Files:** Modify `gui/src/freeze-probe.ts`, `src/serve/daemon.ts`.

**Interfaces (produces):**
- `__freezeDump()` prints `{ summary: { count, maxMs, p95Ms, totalMs, errors }, timeline: [...] }` (keep printing the raw timeline array for compatibility with the existing manual workflow; summary computed over `task` entries; `errors` = entries with `dur < 0`).
- Daemon: when `process.env.SUNSHINEX_PERF_PROBE === '1'`, create `monitorEventLoopDelay({ resolution: 20 })` at startup, `enable()` it, sample into p50/p95/p99/max on demand; expose `GET /debug/perf` returning `{ eventLoop: { p50Ms, p95Ms, p99Ms, maxMs }, journal: { bufferedSessions: <count from a new tiny exported stat or 0> } }` (auth-gate the route the same way neighboring debug/health routes are gated — follow the file's existing pattern). When the env var is unset: no histogram object, no interval, route returns 404/empty per existing route conventions. Document M1/M2 trigger thresholds in a short comment at the probe site (from spec §5.3): M1 = `.jsonl` >50MB or shadow-hydration P95 >500ms; M2 = Electron-main loop P99 >100ms.

- [ ] **Step 1:** Failing tests: extend/`freeze-probe` unit test (feed synthetic entries, assert summary math incl. p95 on unsorted input); daemon test: env off ⇒ `/debug/perf` not registered (or per convention), env on ⇒ route returns numeric percentiles after pumping the loop (bounded, structural). Verify RED.
- [ ] **Step 2:** Implement; verify GREEN (`pnpm exec tsc && node --test` targeted; GUI typecheck).
- [ ] **Step 3:** Commit — `perf(serve+gui): structured freeze-probe summary and env-gated daemon event-loop probe (4C-3)`

---

### Task 4: Phase 4C Full Verification Gate + Final Phase Review

- [ ] `pnpm --dir gui run typecheck && pnpm --dir gui run test && pnpm --dir gui run build`
- [ ] `pnpm exec tsc -p tsconfig.json && node --test` targeted backend suites (full `pnpm test` acknowledged: 2 pre-existing plugin-root failures in this worktree are the documented environmental baseline)
- [ ] Final phase review over the 4C range with deferred-minor triage; one fix wave + scoped re-review if findings.
