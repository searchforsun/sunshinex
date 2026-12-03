# GUI Performance Phase 4A Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate the six highest-impact runtime jank sources across the GUI and Electron-hosted daemon without altering any visible UI behavior, WebSocket protocol, or `.jsonl` persistence format.

**Architecture:** Phase 4A splits into six isolated, independently testable units: (1) break the 60fps `pills-tight` DOM-clone reflow loop and body-wide `MutationObserver` scans in `gui/src/main.tsx`, (2) fix the dead `fenceDraft` throttle and make `streamMdCut` single-pass $O(n)$ in `stream-md.ts`/`EntryViews.tsx`, (3) add an $O(1)$ fast path for incremental `token`/`reasoning` events in `SessionKernel`/`entry.ts` plus frontend batch delta coalescing, (4) add opt-in 40ms/64KB async buffered writes with read-your-writes sync flushing in `SessionJournal` enabled on daemon sessions, (5) isolate subagent `recentVersion` bumps and split `agentActivities` out of shared `TabServices` into a dedicated Context with memoized tab slots, and (6) fix three `React.memo` breakers in `ChatTranscript`/`MessageList`/`Chat` plus the conditional hook call in `RunFooter`.

**Tech Stack:** TypeScript 5.6, React 18, Vite 5, Vitest 2 + jsdom (`gui/`), Node 22 `node:test` + `tsc` (`src/`).

**Spec:** `docs/superpowers/specs/2026-12-04-gui-performance-phase4-design.md` (Section 2 & Section 3: Phase 4A)

## Global Constraints

- Preserve all Phase 1–3 guarantees: virtual window + overscan hysteresis, stick-to-bottom anchor, lazy tab chunks + Freeze keep-alive, tail-200 snapshot + auto-prepend history, chatMem LRU-4 + 60min TTL.
- Zero visible UI or interaction regressions: Phase 4A changes must keep layout, copy, styling, and user workflows identical.
- Zero `.jsonl` / `.transcript.md` format regressions: byte-for-byte identical persisted lines, with strict read-your-writes consistency and forced flush on `user`, `seal`, `truncate`, run end (`done`/`error`), and daemon shutdown.
- Do not modify `shell/src/main.ts:30` (`disable-gpu-rasterization`).
- Do not stage or commit unrelated pre-existing dirty files (`gui/src/freeze-probe.ts`, unrelated hunks in `gui/src/pages/chat/MessageList.tsx`) when committing each task — always `git add` only the exact files touched by that task.
- All new regression tests must assert structural invariants (call counts, render counts, complexity bounds) rather than brittle wall-clock thresholds.

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `gui/src/dom-observers.ts` | Create | Pure, testable setup for scoped `pills-tight` layout controller (with probe lock & overflow-width cache) and targeted pop-clamp / panel `MutationObserver`s |
| `gui/src/dom-observers.test.ts` | Create | jsdom unit tests proving zero 60fps reflow loop and zero scans on unrelated transcript mutations |
| `gui/src/main.tsx` | Modify | Replace inline `document.body` MO blocks (`lines 160-258`) with `initPopClampObserver()` and `initPillsTightObserver()` |
| `gui/src/pages/chat/stream-md.ts` | Modify | Replace $O(B \cdot n)$ `streamMdCut` with single-pass $O(n)$ scanner; export `unclosedFenceLang(md)` |
| `gui/src/pages/chat/EntryViews.tsx` | Modify | Fix dead `fenceDraft` condition using `unclosedFenceLang`; extend 120ms throttle to long non-mermaid tails (`>= 2048` chars) |
| `gui/src/pages/chat/stream-md.test.ts` | Modify | Add unit tests for `unclosedFenceLang`, linear `streamMdCut`, and long-fence edge cases |
| `gui/src/pages/chat/entry-views-throttle.test.tsx` | Create | Verify `resolveTailThrottleMs` activates 120ms for code fences & `>=2048` tails, stays 0 for mermaid/short text/closed fences |
| `src/session/entry.ts` | Modify | Add $O(1)$ tail check for `state.openSeg` in `token` and `reasoning` branches |
| `src/session/kernel.ts` | Modify | Add $O(1)$ early return in `SessionKernel.pump()` for incremental `token`/`reasoning` appends to an already-open segment |
| `src/session/kernel.test.ts` | Modify | Add regression test verifying 2000-entry incremental token pump skips full diff while preserving exact `onKernelEvent` output |
| `gui/src/pages/chat/stream-coalesce.ts` | Create | Export `coalesceStreamBatch(batch)` to merge adjacent main-chain `token` or `reasoning` events in a 32ms flush |
| `gui/src/pages/chat/stream-coalesce.test.ts` | Create | Unit tests verifying delta merging preserves order, boundaries, and reducer equivalence |
| `gui/src/pages/chat/use-session-events.ts` | Modify | Run `coalesceStreamBatch(batch)` inside `flushStream` before reducing |
| `src/session/journal.ts` | Modify | Add opt-in `{ buffered?: boolean; flushIntervalMs?: number; maxBufferBytes?: number }` async batched writes, `flush()`, `flushSync()`, and active-file registry for automatic read-your-writes sync |
| `src/session/journal.buffered.test.ts` | Create | Unit tests verifying batched async writes, byte-for-byte parity, `flush()`/`flushSync()`, read-your-writes, and retry on transient error |
| `src/serve/session-lifecycle.ts` | Modify | Pass `{ buffered: true }` to the 3 live daemon `SessionJournal` instantiations (`lines 245, 251, 400`) |
| `src/serve/session.ts` | Modify | Expose `flushJournal(): Promise<void>` and `flushJournalSync(): void`; trigger `flushJournal()` on `done`/`error` |
| `src/serve/daemon.ts` | Modify | Call `flushJournalSync()` on all sessions inside `teardown()` |
| `gui/src/agent-activities-context.tsx` | Create | Dedicated `AgentActivitiesContext` + `useAgentActivities()` hook isolating 10Hz subagent activity updates from `TabServices` |
| `gui/src/use-connection-wiring.ts` | Modify | Gate `setRecentVersion` behind `!subFrame` (`lines 132-139`) |
| `gui/src/use-app-services.ts` | Modify | Remove `agentActivitiesBySession` from `services` `useMemo`; return `mergedAgentActivities` separately |
| `gui/src/tabs/registry.tsx` | Modify | Remove `agentActivities` from `TabServices`; wrap `'agent'` tab render with `AgentTabConsumer` reading `useAgentActivities()` |
| `gui/src/App.tsx` | Modify | Provide `AgentActivitiesContext.Provider` with `mergedAgentActivities` around `AppShellPanes` |
| `gui/src/app-shell-panes.tsx` | Modify | Extract memoized `TabPaneSlot` and stabilize inline tab callbacks so non-agent tabs have 0 re-renders on 10Hz subagent activity |
| `gui/src/agent-isolation.test.tsx` | Create | Unit tests proving subagent `model-start`/`done` does not bump `recentVersion` and non-agent tabs render 0 times during 20 subagent batches |
| `gui/src/pages/chat/chat-transcript.tsx` | Modify | Hoist `callIdOf` to module scope; stabilize `onOpenTodos` via `useRef` + `useCallback` |
| `gui/src/pages/chat/MessageList.tsx` | Modify | Reuse `EMPTY_STRING_SET` for empty `liveRunSegs`; read `liveRunSegs` via ref inside `renderUnit` with boolean `liveRunFolded` dependency |
| `gui/src/pages/Chat.tsx` | Modify | Freeze `turnLatestByPath` on `[chat.structureVersion, chat.seedGen, chat.running]` via `entriesRef` |
| `gui/src/pages/chat/RunFooter.tsx` | Modify | Move `useTurnLatest()` above conditional `return null` (`lines 85-94`) |
| `gui/src/pages/chat/memo-stability.test.tsx` | Create | Regression tests verifying historical `ToolEntryView`, `UnitView`, and `RunChangesBar` do not re-render across 10 streaming token batches |

---

### Task 1: Break 60fps `pills-tight` Reflow Loop and Narrow Body-Wide `MutationObserver`s (4A-1)

**Files:**
- Create: `gui/src/dom-observers.ts`
- Create: `gui/src/dom-observers.test.ts`
- Modify: `gui/src/main.tsx:160-259`

**Interfaces:**
- Consumes: DOM `MutationObserver`, `ResizeObserver`, `requestAnimationFrame`
- Produces:
  - `initPopClampObserver(root?: ParentNode): () => void`
  - `initPillsTightObserver(root?: ParentNode, opts?: { cooldownMs?: number; onMeasureClone?: () => void }): () => void`

- [ ] **Step 1: Write the failing test in `gui/src/dom-observers.test.ts`**

```tsx
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initPillsTightObserver, initPopClampObserver } from './dom-observers';

describe('dom-observers (4A-1)', () => {
  let cleanups: Array<() => void> = [];

  beforeEach(() => {
    document.body.innerHTML = '';
    cleanups = [];
  });

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn();
    vi.restoreAllMocks();
  });

  it('does not loop expandedOverflows when pills-tight foot stays narrow during body transcript mutations', async () => {
    const main = document.createElement('div');
    main.className = 'sx-main';
    const chat = document.createElement('div');
    chat.className = 'chat';
    const wrap = document.createElement('div');
    const foot = document.createElement('div');
    foot.className = 'sx-composer-foot';
    foot.innerHTML = '<span class="model-pill"><span class="pill-label">GPT-5</span></span>';
    wrap.appendChild(foot);
    main.appendChild(chat);
    main.appendChild(wrap);
    document.body.appendChild(main);

    // Simulate narrow container (200px) whose expanded content always needs 320px,
    // while collapsed pills-tight fits inside 190px.
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('sx-composer-foot') ? 200 : 80;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains('sx-composer-foot')) return 80;
        return this.classList.contains('pills-tight') ? 190 : 320;
      },
    });

    try {
      let measureCount = 0;
      const stop = initPillsTightObserver(document.body, {
        cooldownMs: 0,
        onMeasureClone: () => { measureCount += 1; },
      });
      cleanups.push(stop);

      expect(foot.classList.contains('pills-tight')).toBe(true);

      // Simulate 50 streaming text updates in .chat (outside .sx-composer-foot)
      for (let i = 0; i < 50; i += 1) {
        const p = document.createElement('p');
        p.textContent = `token-${i}`;
        chat.appendChild(p);
        await new Promise((r) => setTimeout(r, 0));
      }

      // Expanded width was checked at most once (never looped across 50 streaming frames)
      expect(measureCount).toBeLessThanOrEqual(1);
      expect(foot.classList.contains('pills-tight')).toBe(true);
    } finally {
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      if (origScrollWidth) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', origScrollWidth);
    }
  });

  it('ignores non-popover mutations in initPopClampObserver', async () => {
    const spy = vi.spyOn(document, 'querySelectorAll');
    const stop = initPopClampObserver(document.body);
    cleanups.push(stop);
    spy.mockClear();

    const chat = document.createElement('div');
    chat.className = 'chat';
    document.body.appendChild(chat);
    for (let i = 0; i < 10; i += 1) {
      const span = document.createElement('span');
      span.textContent = `delta ${i}`;
      chat.appendChild(span);
    }
    await new Promise((r) => setTimeout(r, 20));

    expect(spy).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --dir gui exec vitest run src/dom-observers.test.ts`
Expected: FAIL with module `./dom-observers` not found.

- [ ] **Step 3: Implement `gui/src/dom-observers.ts`**

```ts
/**
 * Global lightweight DOM layout observers (4A-1):
 * 1) Popover viewport/panel clamping without full-document scans on streaming chat mutations.
 * 2) `.sx-composer-foot` pills-tight auto-collapse scoped per foot with probe-lock and
 *    overflow-width caching so collapsed feet never trigger a 60fps clone+reflow loop.
 */

const POP_SELECTOR = '.sx-menu-pop, .pill-pop, .proj-pop';
const PANEL_SELECTOR = '.sx-main, .sx-sidebar';
const FOOT_SELECTOR = '.sx-composer-foot';

function nodeMatchesOrContains(node: Node, selector: string): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as Element;
  if (el.matches(selector)) return true;
  return el.childElementCount > 0 && el.querySelector(selector) !== null;
}

function clampPop(el: Element): void {
  const h = el as HTMLElement;
  h.style.translate = '';
  const b = h.getBoundingClientRect();
  if (b.width === 0 && b.height === 0) return;
  const panel = h.closest(PANEL_SELECTOR)?.getBoundingClientRect();
  let left = 4;
  let right = window.innerWidth - 4;
  if (panel !== undefined) {
    left = Math.max(left, panel.left + 4);
    right = Math.min(right, panel.right - 4);
  }
  let dx = 0;
  if (b.right > right) dx = right - b.right;
  if (b.left + dx < left) dx = left - b.left;
  h.style.translate = dx !== 0 ? `${Math.round(dx)}px 0` : '';
}

export function initPopClampObserver(root: Element = document.body): () => void {
  const observedPanels = new WeakSet<Element>();
  let rafId = 0;
  let needClamp = false;

  const flushClamp = (): void => {
    rafId = 0;
    if (!needClamp) return;
    needClamp = false;
    document.querySelectorAll(POP_SELECTOR).forEach(clampPop);
  };

  const scheduleClamp = (): void => {
    needClamp = true;
    if (rafId !== 0) return;
    rafId = requestAnimationFrame(flushClamp);
  };

  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
        if (document.querySelector(POP_SELECTOR) !== null) scheduleClamp();
      })
    : null;

  const observePanel = (el: Element): void => {
    if (ro === null || observedPanels.has(el)) return;
    observedPanels.add(el);
    ro.observe(el);
  };

  if (ro !== null) {
    ro.observe(document.documentElement);
    root.querySelectorAll(PANEL_SELECTOR).forEach(observePanel);
  }

  const mo = new MutationObserver((records) => {
    let sawPop = false;
    for (const rec of records) {
      for (const added of rec.addedNodes) {
        if (added.nodeType !== Node.ELEMENT_NODE) continue;
        const el = added as Element;
        if (!sawPop && nodeMatchesOrContains(el, POP_SELECTOR)) sawPop = true;
        if (el.matches(PANEL_SELECTOR)) observePanel(el);
        else if (el.childElementCount > 0) {
          const panels = el.querySelectorAll(PANEL_SELECTOR);
          if (panels.length > 0) panels.forEach(observePanel);
        }
      }
    }
    if (sawPop) scheduleClamp();
  });

  mo.observe(root, { childList: true, subtree: true });
  window.addEventListener('resize', scheduleClamp);
  if (root.querySelector(POP_SELECTOR) !== null) scheduleClamp();

  return () => {
    mo.disconnect();
    ro?.disconnect();
    window.removeEventListener('resize', scheduleClamp);
    if (rafId !== 0) cancelAnimationFrame(rafId);
  };
}

interface FootState {
  lastToggle: number;
  lastOverflowWidth: number;
  probeLocked: boolean;
  localMo: MutationObserver;
}

export function initPillsTightObserver(
  root: Element = document.body,
  opts?: { cooldownMs?: number; onMeasureClone?: () => void },
): () => void {
  const cooldownMs = opts?.cooldownMs ?? 400;
  const states = new WeakMap<HTMLElement, FootState>();
  const pendingFeet = new Set<HTMLElement>();
  let rafId = 0;

  const expandedOverflows = (el: HTMLElement, st: FootState): boolean => {
    st.probeLocked = true;
    st.localMo.disconnect();
    opts?.onMeasureClone?.();
    try {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.classList.remove('pills-tight');
      clone.setAttribute('aria-hidden', 'true');
      clone.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:max-content;left:0;top:0;';
      el.parentElement?.appendChild(clone);
      const w = clone.scrollWidth;
      clone.remove();
      return w > el.clientWidth + 1;
    } finally {
      queueMicrotask(() => {
        st.probeLocked = false;
        if (el.isConnected) {
          st.localMo.observe(el, { childList: true, subtree: true, characterData: true });
        }
      });
    }
  };

  const judge = (el: HTMLElement): void => {
    const st = states.get(el);
    if (st === undefined || st.probeLocked || !el.isConnected) return;
    const lbl = el.querySelector<HTMLElement>('.model-pill .pill-label');
    const lblClipped = lbl !== null && lbl.scrollWidth > lbl.clientWidth + 1;
    const over = el.scrollWidth - el.clientWidth;
    const tight = el.classList.contains('pills-tight');
    const now = Date.now();
    if (!tight && (over > 1 || lblClipped)) {
      el.classList.add('pills-tight');
      st.lastToggle = now;
      st.lastOverflowWidth = el.clientWidth;
      return;
    }
    if (!tight || over > 1 || lblClipped) return;
    if (now - st.lastToggle <= cooldownMs) return;
    if (el.clientWidth <= st.lastOverflowWidth) return;
    if (expandedOverflows(el, st)) {
      st.lastOverflowWidth = el.clientWidth;
      st.lastToggle = now;
    } else {
      el.classList.remove('pills-tight');
      st.lastOverflowWidth = -1;
      st.lastToggle = now;
    }
  };

  const scheduleJudge = (foot: HTMLElement): void => {
    pendingFeet.add(foot);
    if (rafId !== 0) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const batch = [...pendingFeet];
      pendingFeet.clear();
      for (const f of batch) judge(f);
    });
  };

  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver((entries) => {
        for (const entry of entries) scheduleJudge(entry.target as HTMLElement);
      })
    : null;

  const attachFoot = (foot: HTMLElement): void => {
    if (states.has(foot)) return;
    const localMo = new MutationObserver(() => {
      const st = states.get(foot);
      if (st === undefined || st.probeLocked) return;
      st.lastOverflowWidth = -1;
      scheduleJudge(foot);
    });
    const st: FootState = {
      lastToggle: 0,
      lastOverflowWidth: -1,
      probeLocked: false,
      localMo,
    };
    states.set(foot, st);
    ro?.observe(foot);
    localMo.observe(foot, { childList: true, subtree: true, characterData: true });
    judge(foot);
  };

  root.querySelectorAll<HTMLElement>(FOOT_SELECTOR).forEach(attachFoot);

  // Only watch for newly mounted `.sx-composer-foot` nodes (no characterData on document.body)
  const mountMo = new MutationObserver((records) => {
    for (const rec of records) {
      for (const added of rec.addedNodes) {
        if (added.nodeType !== Node.ELEMENT_NODE) continue;
        const el = added as HTMLElement;
        if (el.matches(FOOT_SELECTOR)) attachFoot(el);
        else if (el.childElementCount > 0) {
          const found = el.querySelectorAll<HTMLElement>(FOOT_SELECTOR);
          if (found.length > 0) found.forEach(attachFoot);
        }
      }
    }
  });
  mountMo.observe(root, { childList: true, subtree: true });

  return () => {
    mountMo.disconnect();
    ro?.disconnect();
    if (rafId !== 0) cancelAnimationFrame(rafId);
    root.querySelectorAll<HTMLElement>(FOOT_SELECTOR).forEach((f) => states.get(f)?.localMo.disconnect());
  };
}
```

- [ ] **Step 4: Wire `initPopClampObserver` and `initPillsTightObserver` into `gui/src/main.tsx`**

Replace lines 161–258 of `gui/src/main.tsx` (the two inline IIFEs for pop-clamp and pills-tight) with:

```ts
import { initPillsTightObserver, initPopClampObserver } from './dom-observers';
```
at the top of `gui/src/main.tsx`, and at the bottom (before `freezeProbeInit()`):

```ts
initPopClampObserver();
initPillsTightObserver();
```

- [ ] **Step 5: Run tests and typecheck to verify Task 1 passes**

Run: `pnpm --dir gui exec vitest run src/dom-observers.test.ts && pnpm --dir gui run typecheck`
Expected: PASS (2 tests in `src/dom-observers.test.ts`, 0 typecheck errors).

- [ ] **Step 6: Commit Task 1**

```bash
git add gui/src/dom-observers.ts gui/src/dom-observers.test.ts gui/src/main.tsx
git commit -m "perf(gui): break 60fps pills-tight reflow loop and scope global MutationObservers (4A-1)"
```

---

### Task 2: Fix Dead `fenceDraft` Throttle and Linearize `streamMdCut` (4A-2)

**Files:**
- Modify: `gui/src/pages/chat/stream-md.ts:1-66`
- Modify: `gui/src/pages/chat/EntryViews.tsx:30-45, 768-788`
- Modify: `gui/src/pages/chat/stream-md.test.ts`
- Create: `gui/src/pages/chat/entry-views-throttle.test.tsx`

**Interfaces:**
- Consumes: `useThrottledValue` in `gui/src/pages/chat/EntryViews.tsx`
- Produces:
  - `unclosedFenceLang(md: string): string | null` (in `stream-md.ts`)
  - `hasUnclosedFence(md: string): boolean` (in `stream-md.ts`, backwards-compatible)
  - `streamMdCut(md: string): { head: string; tail: string }` (single-pass $O(n)$, in `stream-md.ts`)
  - `STREAM_LONG_TAIL_CHARS = 2048` and `resolveTailThrottleMs(streaming: boolean, tailMd: string): { mermaidDraft: boolean; throttleMs: number }` (exported from `EntryViews.tsx`)

- [ ] **Step 1: Add failing tests to `gui/src/pages/chat/stream-md.test.ts` and create `gui/src/pages/chat/entry-views-throttle.test.tsx`**

Append to `gui/src/pages/chat/stream-md.test.ts`:

```ts
import { unclosedFenceLang } from './stream-md';

describe('stream-md 4A-2 linear scan & unclosedFenceLang', () => {
  it('identifies unclosed fence language and returns null when closed', () => {
    expect(unclosedFenceLang('plain text')).toBeNull();
    expect(unclosedFenceLang('```ts\nconst x = 1;')).toBe('ts');
    expect(unclosedFenceLang('```MERMAID\ngraph TD\nA-->B')).toBe('mermaid');
    expect(unclosedFenceLang('```\nno lang')).toBe('');
    expect(unclosedFenceLang('```ts\nconst x = 1;\n```\nafter')).toBeNull();
  });

  it('handles 200KB unclosed fence with 500 blank lines in single pass without splitting', () => {
    const body = Array.from({ length: 500 }, (_, i) => `const line${i} = "${'x'.repeat(380)}";`).join('\n\n');
    const md = `intro paragraph\n\n\`\`\`ts\n${body}`;
    const cut = streamMdCut(md);
    expect(cut.head).toBe('intro paragraph');
    expect(cut.tail.startsWith('```ts\n')).toBe(true);
    expect(unclosedFenceLang(cut.tail)).toBe('ts');
  });
});
```

Create `gui/src/pages/chat/entry-views-throttle.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest';
import { resolveTailThrottleMs, STREAM_FENCE_TAIL_MS, STREAM_LONG_TAIL_CHARS } from './EntryViews';

describe('EntryViews streaming tail throttle (4A-2)', () => {
  it('throttles unclosed code fences at STREAM_FENCE_TAIL_MS (fixes dead A && !A bug)', () => {
    const r = resolveTailThrottleMs(true, '```ts\nconst x = 1;');
    expect(r.mermaidDraft).toBe(false);
    expect(r.throttleMs).toBe(STREAM_FENCE_TAIL_MS);
  });

  it('keeps mermaid draft on its own throttle path (throttleMs=0, mermaidDraft=true)', () => {
    const r = resolveTailThrottleMs(true, '```mermaid\ngraph TD\nA-->B');
    expect(r.mermaidDraft).toBe(true);
    expect(r.throttleMs).toBe(0);
  });

  it('throttles long non-fenced tails (e.g., large tables) once >= STREAM_LONG_TAIL_CHARS', () => {
    const row = '| col1 | col2 | col3 | col4 |\n';
    const bigTable = row.repeat(Math.ceil(STREAM_LONG_TAIL_CHARS / row.length) + 1);
    expect(resolveTailThrottleMs(true, bigTable)).toEqual({ mermaidDraft: false, throttleMs: STREAM_FENCE_TAIL_MS });
  });

  it('flushes immediately (throttleMs=0) for short text, closed fences, or when streaming ends', () => {
    expect(resolveTailThrottleMs(true, 'short paragraph')).toEqual({ mermaidDraft: false, throttleMs: 0 });
    expect(resolveTailThrottleMs(true, '```ts\nconst x = 1;\n```')).toEqual({ mermaidDraft: false, throttleMs: 0 });
    expect(resolveTailThrottleMs(false, '```ts\nconst x = 1;')).toEqual({ mermaidDraft: false, throttleMs: 0 });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --dir gui exec vitest run src/pages/chat/stream-md.test.ts src/pages/chat/entry-views-throttle.test.tsx`
Expected: FAIL because `unclosedFenceLang` and `resolveTailThrottleMs` are not exported yet.

- [ ] **Step 3: Implement single-pass `streamMdCut` + `unclosedFenceLang` in `gui/src/pages/chat/stream-md.ts`**

Replace lines 6–43 of `gui/src/pages/chat/stream-md.ts`:

```ts
/** CommonMark 围栏开/闭行（行首最多 3 空格 + 3 及以上 ` 或 ~） */
const FENCE_LINE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/** 返回末尾未闭合围栏的语言标识（小写首词；无语言返回 ''；全部闭合返回 null） */
export function unclosedFenceLang(md: string): string | null {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceLang = '';
  let pos = 0;
  const len = md.length;
  while (pos <= len) {
    const nl = md.indexOf('\n', pos);
    const end = nl === -1 ? len : nl;
    const line = md.slice(pos, end);
    const m = FENCE_LINE.exec(line);
    if (m !== null) {
      const marker = m[2]!;
      const rest = m[3] ?? '';
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0]!;
        fenceLen = marker.length;
        fenceLang = rest.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? '';
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
        inFence = false;
        fenceLang = '';
      }
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  return inFence ? fenceLang : null;
}

/** 文本是否含未闭合的 fenced code（开闭配对手算） */
export function hasUnclosedFence(md: string): boolean {
  return unclosedFenceLang(md) !== null;
}

/** 单遍正向扫描：定位最后一个不落在未闭合围栏内的 `\n\n` 切点；无安全切点则整段进尾块 */
export function streamMdCut(md: string): { head: string; tail: string } {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let lastSafeCut = -1;
  let pos = 0;
  const len = md.length;
  while (pos <= len) {
    const nl = md.indexOf('\n', pos);
    const end = nl === -1 ? len : nl;
    const line = md.slice(pos, end);
    const m = FENCE_LINE.exec(line);
    if (m !== null) {
      const marker = m[2]!;
      const rest = m[3] ?? '';
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0]!;
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
        inFence = false;
      }
    }
    if (!inFence && nl !== -1 && nl + 1 < len && md.charCodeAt(nl + 1) === 10) {
      lastSafeCut = nl;
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (lastSafeCut < 0) return { head: '', tail: md };
  return { head: md.slice(0, lastSafeCut), tail: md.slice(lastSafeCut).replace(/^\n+/, '') };
}
```

- [ ] **Step 4: Fix `EntryViews.tsx` throttle resolution**

In `gui/src/pages/chat/EntryViews.tsx`:
1. Update import on line 30:
```ts
import { sealPartialImage, streamMdCut, unclosedFenceLang } from './stream-md';
```
2. Export constants and helper right at line 40:
```ts
export const STREAM_FENCE_TAIL_MS = 120;
export const STREAM_LONG_TAIL_CHARS = 2048;

export function resolveTailThrottleMs(
  streaming: boolean,
  tailMd: string,
): { mermaidDraft: boolean; throttleMs: number } {
  if (!streaming) return { mermaidDraft: false, throttleMs: 0 };
  const openLang = unclosedFenceLang(tailMd);
  const mermaidDraft = openLang === 'mermaid';
  if (mermaidDraft) return { mermaidDraft: true, throttleMs: 0 };
  const needThrottle = openLang !== null || tailMd.length >= STREAM_LONG_TAIL_CHARS;
  return { mermaidDraft: false, throttleMs: needThrottle ? STREAM_FENCE_TAIL_MS : 0 };
}
```
3. Replace lines 776–785 in `ChatEntryView` with:
```ts
  const { mermaidDraft, throttleMs } = resolveTailThrottleMs(streaming, tailMd);
  const mdcTail = useMemo(
    () => buildMdComponents(onOpenFile ?? (() => undefined), isDir, { mermaidDraft, onOpenDirectory: openDir ?? undefined }),
    [onOpenFile, isDir, mermaidDraft, openDir],
  );
  const tailShown = useThrottledValue(tailMd, throttleMs);
```

- [ ] **Step 5: Run tests and typecheck to verify Task 2 passes**

Run: `pnpm --dir gui exec vitest run src/pages/chat/stream-md.test.ts src/pages/chat/entry-views-throttle.test.tsx && pnpm --dir gui run typecheck`
Expected: PASS (all existing + new `stream-md` and `entry-views-throttle` tests green, 0 typecheck errors).

- [ ] **Step 6: Commit Task 2**

```bash
git add gui/src/pages/chat/stream-md.ts gui/src/pages/chat/stream-md.test.ts gui/src/pages/chat/EntryViews.tsx gui/src/pages/chat/entry-views-throttle.test.tsx
git commit -m "perf(gui): fix dead fenceDraft throttle and linearize streamMdCut to O(n) (4A-2)"
```

---

### Task 3: `SessionKernel` Incremental $O(1)$ Fast Path & Frontend Stream Delta Coalescing (4A-3)

**Files:**
- Modify: `src/session/entry.ts:391-415`
- Modify: `src/session/kernel.ts:118-138`
- Modify: `src/session/kernel.test.ts`
- Create: `gui/src/pages/chat/stream-coalesce.ts`
- Create: `gui/src/pages/chat/stream-coalesce.test.ts`
- Modify: `gui/src/pages/chat/use-session-events.ts:124-138`

**Interfaces:**
- Consumes: `SessionEvent`, `applyChatEvent`
- Produces:
  - `coalesceStreamBatch(batch: ReadonlyArray<SessionEvent>): SessionEvent[]` (in `gui/src/pages/chat/stream-coalesce.ts`)
  - Fast-path `SessionKernel.pump()` with identical `KernelEvent` semantics

- [ ] **Step 1: Write failing backend and frontend tests**

Append to `src/session/kernel.test.ts`:

```ts
test('4A-3: incremental token/reasoning appends to openSeg emit zero KernelEvents and preserve final seg-close', () => {
  const emitted: Array<KernelEvent['t']> = [];
  const k = new SessionKernel({ onKernelEvent: (ev) => emitted.push(ev.t) });
  // Seed 500 prior entries to simulate a long session
  const seeded = Array.from({ length: 500 }, (_, i) => ({
    seq: i + 1,
    ts: i,
    kind: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    md: `turn-${i}`,
    status: 'done' as const,
  }));
  k.seed(seeded);
  emitted.length = 0;

  k.pump({ type: 'token', text: 'hello', ts: 1000 });
  assert.deepEqual(emitted, ['seg-open']);
  emitted.length = 0;

  // Spy on entries.map via Array.prototype.map during 50 incremental tokens
  const origMap = Array.prototype.map;
  let mapCalls = 0;
  Array.prototype.map = function (...args: Parameters<typeof origMap>) {
    mapCalls += 1;
    return origMap.apply(this, args);
  };
  try {
    for (let i = 0; i < 50; i += 1) {
      k.pump({ type: 'token', text: ` ${i}`, ts: 1001 + i });
    }
  } finally {
    Array.prototype.map = origMap;
  }

  assert.equal(mapCalls, 0, 'incremental token appends must skip O(N) prevBySeq Map rebuild');
  assert.deepEqual(emitted, []);

  k.pump({ type: 'done', text: '', ts: 2000 });
  assert.ok(emitted.includes('seg-close'));
  const last = k.replay().at(-1)!;
  assert.equal(last.kind, 'assistant');
  assert.ok(last.md.startsWith('hello 0 1') && last.md.endsWith(' 49'));
});
```

Create `gui/src/pages/chat/stream-coalesce.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '../../../../src/types';
import { applyChatEvent, initialChatState } from '../../chat-reducer';
import { coalesceStreamBatch } from './stream-coalesce';

describe('coalesceStreamBatch (4A-3)', () => {
  it('merges adjacent main-chain token and reasoning events while preserving boundaries', () => {
    const batch: SessionEvent[] = [
      { type: 'reasoning', text: 'think ', ts: 1 },
      { type: 'reasoning', text: 'more', ts: 2 },
      { type: 'token', text: 'hel', ts: 3 },
      { type: 'token', text: 'lo', ts: 4 },
      { type: 'token', text: 'sub', ts: 5, payload: { subagent: 'w1' } },
      { type: 'token', text: '!', ts: 6 },
      { type: 'tool-call', text: 'read', ts: 7, payload: { callId: 'c1', input: { path: 'a.ts' } } },
      { type: 'token', text: 'after', ts: 8 },
    ];
    const merged = coalesceStreamBatch(batch);
    expect(merged).toHaveLength(6);
    expect(merged[0]).toEqual({ type: 'reasoning', text: 'think more', ts: 2 });
    expect(merged[1]).toEqual({ type: 'token', text: 'hello', ts: 4 });
    expect(merged[2]?.payload?.subagent).toBe('w1');
    expect(merged[3]).toEqual({ type: 'token', text: '!', ts: 6 });

    // Reducer output is identical to reducing unmerged batch event-by-event
    let sRaw = initialChatState();
    for (const ev of batch) sRaw = applyChatEvent(sRaw, ev);
    let sMerged = initialChatState();
    for (const ev of merged) sMerged = applyChatEvent(sMerged, ev);
    expect(sMerged.entries.map((e) => [e.kind, e.md])).toEqual(sRaw.entries.map((e) => [e.kind, e.md]));
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:
- `pnpm exec tsc -p tsconfig.json && node --test dist/session/kernel.test.js`
  Expected: FAIL with `mapCalls` == 50 (expected 0).
- `pnpm --dir gui exec vitest run src/pages/chat/stream-coalesce.test.ts`
  Expected: FAIL because `./stream-coalesce` does not exist.

- [ ] **Step 3: Implement $O(1)$ tail lookup in `src/session/entry.ts` and fast-path early return in `src/session/kernel.ts`**

In `src/session/entry.ts`, add a helper above `applyEvent`:

```ts
function findEntryIndexBySeq(entries: ReadonlyArray<KernelEntry>, seq: number): number {
  const lastIdx = entries.length - 1;
  if (lastIdx >= 0 && entries[lastIdx]!.seq === seq) return lastIdx;
  for (let i = lastIdx - 1; i >= 0; i -= 1) {
    if (entries[i]!.seq === seq) return i;
  }
  return -1;
}
```

Use `findEntryIndexBySeq(state.entries, state.openSeg)` in both `case 'token':` (`line 396`) and `case 'reasoning':` (`line 408`) of `src/session/entry.ts`.

In `src/session/kernel.ts` at line 119 (right after `if (prev.entries === this.state.entries) return;`), add:

```ts
    if (
      (e.type === 'token' || e.type === 'reasoning') &&
      prev.openSeg >= 0 &&
      prev.openSeg === this.state.openSeg &&
      prev.entries.length === this.state.entries.length
    ) {
      return;
    }
```

- [ ] **Step 4: Create `gui/src/pages/chat/stream-coalesce.ts` and wire into `gui/src/pages/chat/use-session-events.ts`**

Create `gui/src/pages/chat/stream-coalesce.ts`:

```ts
import type { SessionEvent } from '../../../../src/types';

function isCoalescableDelta(e: SessionEvent): boolean {
  if (e.type !== 'token' && e.type !== 'reasoning') return false;
  if (e.payload !== undefined && typeof e.payload.subagent === 'string') return false;
  return true;
}

/** Merge adjacent main-chain token/reasoning deltas inside one 32ms stream flush. */
export function coalesceStreamBatch(batch: ReadonlyArray<SessionEvent>): SessionEvent[] {
  if (batch.length <= 1) return batch.slice();
  const out: SessionEvent[] = [];
  for (const ev of batch) {
    const prev = out.length > 0 ? out[out.length - 1]! : undefined;
    if (
      prev !== undefined &&
      isCoalescableDelta(prev) &&
      isCoalescableDelta(ev) &&
      prev.type === ev.type
    ) {
      out[out.length - 1] = {
        ...prev,
        text: `${prev.text ?? ''}${ev.text ?? ''}`,
        ts: ev.ts,
      };
    } else {
      out.push(ev);
    }
  }
  return out;
}
```

In `gui/src/pages/chat/use-session-events.ts`:
1. Import `coalesceStreamBatch` from `./stream-coalesce`.
2. In `flushStream` (`lines 129-136`):
```ts
    const batch = coalesceStreamBatch(streamQueueRef.current);
    if (batch.length === 0) return;
    streamQueueRef.current = [];
    startTransition(() => setChat((c) => {
      let next = c;
      for (const ev of batch) next = applyChatEvent(next, ev);
      return next;
    }));
```

- [ ] **Step 5: Run tests and typecheck to verify Task 3 passes**

Run:
- `pnpm exec tsc -p tsconfig.json && node --test dist/session/kernel.test.js`
- `pnpm --dir gui exec vitest run src/pages/chat/stream-coalesce.test.ts && pnpm --dir gui run typecheck`
Expected: PASS on both backend and GUI tests, 0 typecheck errors.

- [ ] **Step 6: Commit Task 3**

```bash
git add src/session/entry.ts src/session/kernel.ts src/session/kernel.test.ts gui/src/pages/chat/stream-coalesce.ts gui/src/pages/chat/stream-coalesce.test.ts gui/src/pages/chat/use-session-events.ts
git commit -m "perf(session+gui): O(1) incremental kernel token fast path and stream batch delta coalescing (4A-3)"
```

---

### Task 4: `SessionJournal` Bounded Async Batched Writes (4A-4)

**Files:**
- Modify: `src/session/journal.ts` (around `SessionJournal` class `lines 1108-1186` + read entrypoints `parseJournalFile` / `branchFrom`)
- Create: `src/session/journal.buffered.test.ts`
- Modify: `src/serve/session-lifecycle.ts:245, 251, 400`
- Modify: `src/serve/session.ts` (expose `flushJournal()` / `flushJournalSync()`, call `flushJournal()` on `done`/`error`)
- Modify: `src/serve/daemon.ts:945-958` (call `flushJournalSync()` on all sessions during `teardown()`)

**Interfaces:**
- Consumes: `fs.promises.appendFile`, `fs.appendFileSync`
- Produces:
  - `export interface SessionJournalOptions { buffered?: boolean; flushIntervalMs?: number; maxBufferBytes?: number; maxRetryBytes?: number }`
  - `new SessionJournal(dataDir: string, opts?: SessionJournalOptions)` (default `buffered: false` preserves sync fixtures)
  - `SessionJournal.flush(): Promise<void>`
  - `SessionJournal.flushSync(): void`
  - `flushBufferedJournalForPath(filePath: string): void` (called automatically before disk reads of `.jsonl`)
  - `SessionRuntime.flushJournal(): Promise<void>` & `SessionRuntime.flushJournalSync(): void`

- [ ] **Step 1: Write failing test `src/session/journal.buffered.test.ts`**

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionJournal, parseJournalFile, sessionsDir } from './journal';

test('4A-4: buffered SessionJournal batches 200 subagent tokens asynchronously with byte-exact parity', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-buf-'));
  try {
    const jSync = new SessionJournal(path.join(tmp, 'sync'));
    const jBuf = new SessionJournal(path.join(tmp, 'buf'), { buffered: true, flushIntervalMs: 30 });
    jSync.startWithId('s1', 3);
    jBuf.startWithId('s1', 3);

    const origAppendSync = fs.appendFileSync;
    const origAppendAsync = fs.promises.appendFile;
    let syncCalls = 0;
    let asyncCalls = 0;

    fs.appendFileSync = ((...args: Parameters<typeof origAppendSync>) => {
      syncCalls += 1;
      return origAppendSync(...args);
    }) as typeof fs.appendFileSync;
    fs.promises.appendFile = (async (...args: Parameters<typeof origAppendAsync>) => {
      asyncCalls += 1;
      return origAppendAsync(...args);
    }) as typeof fs.promises.appendFile;

    try {
      for (let i = 0; i < 200; i += 1) {
        const ev = { t: 'subagent' as const, e: { type: 'token' as const, text: `tk-${i}`, ts: 1000 + i, payload: { subagent: 'w1' } } };
        jBuf.log(ev);
      }
      assert.equal(syncCalls, 0, 'buffered subagent logs must not call appendFileSync');
      await jBuf.flush();
      assert.ok(asyncCalls >= 1 && asyncCalls <= 5, `expected batched async writes, got ${asyncCalls}`);
    } finally {
      fs.appendFileSync = origAppendSync;
      fs.promises.appendFile = origAppendAsync;
    }

    for (let i = 0; i < 200; i += 1) {
      jSync.log({ t: 'subagent', e: { type: 'token', text: `tk-${i}`, ts: 1000 + i, payload: { subagent: 'w1' } } });
    }

    const bufFile = path.join(sessionsDir(path.join(tmp, 'buf')), 's1.jsonl');
    const syncFile = path.join(sessionsDir(path.join(tmp, 'sync')), 's1.jsonl');
    // Compare all lines after header (createdAt timestamp differs)
    const bufLines = fs.readFileSync(bufFile, 'utf8').trim().split('\n').slice(1);
    const syncLines = fs.readFileSync(syncFile, 'utf8').trim().split('\n').slice(1);
    assert.deepEqual(bufLines, syncLines);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4A-4: read-your-writes flushes buffered journal automatically before parseJournalFile', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-ryw-'));
  try {
    const j = new SessionJournal(tmp, { buffered: true, flushIntervalMs: 5000 });
    j.startWithId('s2', 3);
    j.log({ t: 'user', text: 'immediate read' });
    const file = path.join(sessionsDir(tmp), 's2.jsonl');
    const rows = parseJournalFile(file);
    assert.ok(rows.some((r) => r.t === 'user' && r.text === 'immediate read'));
    j.flushSync();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4A-4: flushSync drains pending mirror and jsonl synchronously for shutdown safety', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-sync-'));
  try {
    const j = new SessionJournal(tmp, { buffered: true, flushIntervalMs: 5000 });
    j.startWithId('s3', 3);
    j.log({ t: 'user', text: 'shutdown check' });
    j.flushSync();
    const jsonl = fs.readFileSync(path.join(sessionsDir(tmp), 's3.jsonl'), 'utf8');
    const mirror = fs.readFileSync(path.join(sessionsDir(tmp), 's3.transcript.md'), 'utf8');
    assert.ok(jsonl.includes('shutdown check'));
    assert.ok(mirror.includes('[user] shutdown check'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4A-4: transient async appendFile failure requeues chunk and succeeds on next flush', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-journal-retry-'));
  try {
    const j = new SessionJournal(tmp, { buffered: true, flushIntervalMs: 5000 });
    j.startWithId('s4', 3);
    j.log({ t: 'subagent', e: { type: 'token', text: 'must-not-lose', ts: 1, payload: { subagent: 'w1' } } });

    const origAppendAsync = fs.promises.appendFile;
    let attempts = 0;
    fs.promises.appendFile = (async (...args: Parameters<typeof origAppendAsync>) => {
      attempts += 1;
      if (attempts === 1) throw new Error('EAGAIN simulated');
      return origAppendAsync(...args);
    }) as typeof fs.promises.appendFile;

    try {
      await j.flush(); // first attempt fails and requeues chunk
      await j.flush(); // second attempt succeeds
    } finally {
      fs.promises.appendFile = origAppendAsync;
    }

    const content = fs.readFileSync(path.join(sessionsDir(tmp), 's4.jsonl'), 'utf8');
    assert.equal(attempts, 2);
    assert.ok(content.includes('must-not-lose'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec tsc -p tsconfig.json && node --test dist/session/journal.buffered.test.js`
Expected: FAIL because `SessionJournal` constructor does not accept options and `flush`/`flushSync` do not exist.

- [ ] **Step 3: Implement buffered async writing + active registry in `src/session/journal.ts`**

Add the options interface and active-file registry directly above `export class SessionJournal`:

```ts
export interface SessionJournalOptions {
  /** Enable 40ms/64KB async batched writes (daemon live sessions). Default false keeps sync test fixtures unchanged. */
  buffered?: boolean;
  flushIntervalMs?: number;
  maxBufferBytes?: number;
  maxRetryBytes?: number;
}

const DEFAULT_FLUSH_INTERVAL_MS = 40;
const DEFAULT_MAX_BUFFER_BYTES = 64 * 1024;
const DEFAULT_MAX_RETRY_BYTES = 8 * 1024 * 1024;

/** Active buffered journals keyed by normalized .jsonl path so sync readers always see latest writes. */
const activeBufferedJournals = new Map<string, SessionJournal>();

export function flushBufferedJournalForPath(filePath: string): void {
  const j = activeBufferedJournals.get(path.resolve(filePath));
  if (j !== undefined) j.flushSync();
}
```

Call `flushBufferedJournalForPath(filePath)` at the start of `parseJournalFile(filePath)` and `flushBufferedJournalForPath(srcFile)` at the start of `branchFrom(...)` in `src/session/journal.ts`.

Update `SessionJournal` in `src/session/journal.ts`:

```ts
export class SessionJournal {
  private id: string | undefined;
  private readonly dir: string;
  private readonly buffered: boolean;
  private readonly flushIntervalMs: number;
  private readonly maxBufferBytes: number;
  private readonly maxRetryBytes: number;
  private jsonlBuf: string[] = [];
  private jsonlBytes = 0;
  private mirrorBuf: string[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private registeredPath: string | undefined;

  constructor(dataDir: string, opts?: SessionJournalOptions) {
    this.dir = sessionsDir(dataDir);
    this.buffered = opts?.buffered === true;
    this.flushIntervalMs = opts?.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.maxBufferBytes = opts?.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
    this.maxRetryBytes = opts?.maxRetryBytes ?? DEFAULT_MAX_RETRY_BYTES;
  }

  get currentId(): string | undefined {
    return this.id;
  }

  private registerActive(): void {
    if (!this.buffered) return;
    if (this.registeredPath !== undefined) {
      if (activeBufferedJournals.get(this.registeredPath) === this) {
        activeBufferedJournals.delete(this.registeredPath);
      }
      this.registeredPath = undefined;
    }
    if (this.id !== undefined) {
      const resolved = path.resolve(this.dir, this.id + '.jsonl');
      activeBufferedJournals.set(resolved, this);
      this.registeredPath = resolved;
    }
  }

  start(version = 3): void {
    if (this.id) return;
    this.startId(newSessionId(), version);
  }

  startWithId(id: string, version = 3): void {
    if (this.id) return;
    this.startId(id, version);
  }

  rotate(id: string, version = 3): void {
    this.flushSync();
    this.startId(id, version);
  }

  attach(id: string): void {
    if (this.id !== id) this.flushSync();
    this.id = id;
    this.registerActive();
  }

  log(event: JournalEvent): void {
    if (!this.id) return;
    const line = JSON.stringify(event) + '\n';
    const mirrorLine = this.formatMirrorLine(event);
    if (!this.buffered) {
      fs.appendFileSync(path.join(this.dir, this.id + '.jsonl'), line, 'utf8');
      if (mirrorLine !== undefined) this.writeMirrorSync(mirrorLine);
      return;
    }
    this.jsonlBuf.push(line);
    this.jsonlBytes += line.length;
    if (mirrorLine !== undefined) this.mirrorBuf.push(mirrorLine);

    if (event.t === 'user' || event.t === 'snapshots' || event.t === 'truncate' || this.jsonlBytes >= this.maxBufferBytes) {
      void this.flush();
    } else if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, this.flushIntervalMs);
      this.flushTimer.unref?.();
    }
  }

  flush(): Promise<void> {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.buffered || !this.id || (this.jsonlBuf.length === 0 && this.mirrorBuf.length === 0)) {
      return this.writeChain;
    }
    const id = this.id;
    const jsonlChunk = this.jsonlBuf.length > 0 ? this.jsonlBuf.join('') : '';
    const mirrorChunk = this.mirrorBuf.length > 0 ? this.mirrorBuf.join('') : '';
    this.jsonlBuf = [];
    this.jsonlBytes = 0;
    this.mirrorBuf = [];
    const jsonlPath = path.join(this.dir, id + '.jsonl');
    const mirrorPath = path.join(this.dir, id + '.transcript.md');

    this.writeChain = this.writeChain.then(async () => {
      if (jsonlChunk !== '') {
        try {
          await fs.promises.appendFile(jsonlPath, jsonlChunk, 'utf8');
        } catch {
          if (this.id === id) {
            if (jsonlChunk.length + this.jsonlBytes <= this.maxRetryBytes) {
              this.jsonlBuf.unshift(jsonlChunk);
              this.jsonlBytes += jsonlChunk.length;
            }
          }
        }
      }
      if (mirrorChunk !== '') {
        try {
          await fs.promises.appendFile(mirrorPath, mirrorChunk, 'utf8');
        } catch {
          /* 旁路：镜像是投影，失败不阻断主档 */
        }
      }
    });
    return this.writeChain;
  }

  flushSync(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.id) return;
    if (this.jsonlBuf.length > 0) {
      const chunk = this.jsonlBuf.join('');
      this.jsonlBuf = [];
      this.jsonlBytes = 0;
      fs.appendFileSync(path.join(this.dir, this.id + '.jsonl'), chunk, 'utf8');
    }
    if (this.mirrorBuf.length > 0) {
      const mChunk = this.mirrorBuf.join('');
      this.mirrorBuf = [];
      this.writeMirrorSync(mChunk);
    }
  }

  private formatMirrorLine(event: JournalEvent): string | undefined {
    let line: string | undefined;
    if (event.t === 'user' && event.text.length > 0) {
      line = `[user] ${event.text}`;
    } else if (
      event.t === 'seg' &&
      (event.kind === 'user' || event.kind === 'assistant' || event.kind === 'notice' || event.kind === 'error') &&
      event.md.length > 0
    ) {
      line = `[${event.kind}] ${event.md}`;
    }
    if (line === undefined) return undefined;
    return `${line.replace(/\s+/g, ' ').trim().slice(0, 500)}\n`;
  }

  private writeMirrorSync(chunk: string): void {
    if (!this.id) return;
    try {
      fs.appendFileSync(path.join(this.dir, this.id + '.transcript.md'), chunk, 'utf8');
    } catch {
      /* 旁路：镜像是投影，失败不阻断主档 */
    }
  }

  seal(files: SnapshotEntry[]): void {
    if (!this.id || files.length === 0) return;
    this.log({ t: 'snapshots', files });
  }

  private startId(id: string, version = 3): void {
    this.id = id;
    fs.mkdirSync(this.dir, { recursive: true });
    const header: JournalHeader = { t: 'header', v: version, id, createdAt: new Date().toISOString() };
    fs.writeFileSync(path.join(this.dir, id + '.jsonl'), JSON.stringify(header) + '\n', 'utf8');
    this.registerActive();
  }
}
```

- [ ] **Step 4: Enable `{ buffered: true }` on daemon sessions and wire shutdown flush**

1. In `src/serve/session-lifecycle.ts`:
   - Line 245: `const journal = new SessionJournal(domainDir, { buffered: true });`
   - Line 251: `session.attachJournal(new SessionJournal(domainDir ?? dataDir!, { buffered: true }));`
   - Line 400: `const journal = new SessionJournal(dataDir, { buffered: true });`
2. In `src/serve/session.ts`:
   - Add two methods on `SessionRuntime`:
     ```ts
     flushJournal(): Promise<void> {
       return this.journal?.flush() ?? Promise.resolve();
     }
     flushJournalSync(): void {
       this.journal?.flushSync();
     }
     ```
   - In `pump(rawEvent)` (`src/serve/session.ts:1161`), after `this.kernel.pump(e);`, if `e.type === 'done' || e.type === 'error'` (and `typeof e.payload?.subagent !== 'string'`), call `void this.journal?.flush();`.
3. In `src/serve/daemon.ts` inside `teardown()` right after `await Promise.all([...this.sessions.values()].map((s) => s.abortAndSettle()));` (`line 950`):
   ```ts
   for (const rt of this.sessions.values()) rt.flushJournalSync();
   ```

- [ ] **Step 5: Run tests to verify Task 4 passes**

Run: `pnpm exec tsc -p tsconfig.json && node --test dist/session/journal.buffered.test.js dist/serve/daemon.shadow.test.js dist/serve/session-handlers.test.js`
Expected: PASS (all buffered journal tests + existing shadow & session handler tests green).

- [ ] **Step 6: Commit Task 4**

```bash
git add src/session/journal.ts src/session/journal.buffered.test.ts src/serve/session-lifecycle.ts src/serve/session.ts src/serve/daemon.ts
git commit -m "perf(session+serve): async batched SessionJournal writes for daemon sessions with read-your-writes sync (4A-4)"
```

---

### Task 5: Isolate Subagent `recentVersion` Bumps and Decouple `agentActivities` from `TabServices` (4A-5)

**Files:**
- Create: `gui/src/agent-activities-context.tsx`
- Modify: `gui/src/use-connection-wiring.ts:130-141`
- Modify: `gui/src/use-app-services.ts:124-155`
- Modify: `gui/src/tabs/registry.tsx:48-60, 285-313`
- Modify: `gui/src/App.tsx:735-745, 920-960`
- Modify: `gui/src/app-shell-panes.tsx:555-622`
- Create: `gui/src/agent-isolation.test.tsx`

**Interfaces:**
- Consumes: `AgentActivities` from `gui/src/tabs/agent-activity.ts`
- Produces:
  - `AgentActivitiesContext` & `useAgentActivities(): AgentActivities` (in `gui/src/agent-activities-context.tsx`)
  - `useAppServices(...)` returns `{ onActivateTab, onTabMeta, services, mergedAgentActivities, bgRunningCount, projectNameOfOpenRoot }`
  - `TabServices` no longer contains `agentActivities`
  - Memoized `TabPaneSlot` component inside `gui/src/app-shell-panes.tsx`

- [ ] **Step 1: Write failing test `gui/src/agent-isolation.test.tsx`**

```tsx
import React, { memo } from 'react';
import { render, act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AgentActivitiesContext, useAgentActivities } from './agent-activities-context';
import { shouldBumpRecentVersion } from './use-connection-wiring';
import type { AgentActivities } from './tabs/agent-activity';

describe('4A-5 subagent isolation', () => {
  it('ignores subagent model-start/done for recentVersion bumps', () => {
    expect(shouldBumpRecentVersion({ type: 'model-start', ts: 1 })).toBe(true);
    expect(shouldBumpRecentVersion({ type: 'done', ts: 2 })).toBe(true);
    expect(shouldBumpRecentVersion({ type: 'model-start', ts: 3, payload: { subagent: 'w1' } })).toBe(false);
    expect(shouldBumpRecentVersion({ type: 'done', ts: 4, payload: { subagent: 'w1' } })).toBe(false);
    expect(shouldBumpRecentVersion({ type: 'token', ts: 5 })).toBe(false);
  });

  it('does not re-render non-agent memoized tab panes when AgentActivitiesContext updates 20 times', () => {
    let diffRenders = 0;
    let agentRenders = 0;

    const MockDiffTab = memo(function MockDiffTab({ services }: { services: { id: number } }) {
      diffRenders += 1;
      return <div data-testid="diff">{services.id}</div>;
    });

    const MockAgentTab = memo(function MockAgentTab() {
      const acts = useAgentActivities();
      agentRenders += 1;
      return <div data-testid="agent">{Object.keys(acts).length}</div>;
    });

    const stableServices = { id: 1 };
    const Harness = ({ acts }: { acts: AgentActivities }) => (
      <AgentActivitiesContext.Provider value={acts}>
        <MockDiffTab services={stableServices} />
        <MockAgentTab />
      </AgentActivitiesContext.Provider>
    );

    const { rerender } = render(<Harness acts={{}} />);
    expect(diffRenders).toBe(1);
    expect(agentRenders).toBe(1);

    for (let i = 1; i <= 20; i += 1) {
      act(() => {
        rerender(<Harness acts={{ [`w${i}`]: {} as never }} />);
      });
    }

    expect(diffRenders).toBe(1);
    expect(agentRenders).toBe(21);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --dir gui exec vitest run src/agent-isolation.test.tsx`
Expected: FAIL because `./agent-activities-context` and `shouldBumpRecentVersion` do not exist.

- [ ] **Step 3: Create `gui/src/agent-activities-context.tsx` and export `shouldBumpRecentVersion` in `gui/src/use-connection-wiring.ts`**

Create `gui/src/agent-activities-context.tsx`:

```tsx
import { createContext, useContext } from 'react';
import type { AgentActivities } from './tabs/agent-activity';

const EMPTY_AGENT_ACTIVITIES: AgentActivities = {};

export const AgentActivitiesContext = createContext<AgentActivities>(EMPTY_AGENT_ACTIVITIES);

export function useAgentActivities(): AgentActivities {
  return useContext(AgentActivitiesContext);
}
```

In `gui/src/use-connection-wiring.ts`:
1. Export pure helper near top of file:
```ts
export function shouldBumpRecentVersion(e: SessionEvent): boolean {
  if (e.type !== 'model-start' && e.type !== 'done') return false;
  return typeof e.payload?.subagent !== 'string';
}
```
2. Replace lines 132–138 inside `onEvent`:
```ts
        const subFrame = typeof e.payload?.subagent === 'string';
        if (shouldBumpRecentVersion(e)) setRecentVersion((v) => v + 1);
```

- [ ] **Step 4: Split `mergedAgentActivities` out of `services` and update `'agent'` tab + `TabPaneSlot` memo**

1. In `gui/src/use-app-services.ts`:
   - Extract `mergedAgentActivities` into its own `useMemo`:
     ```ts
     const mergedAgentActivities = useMemo(() => {
       const merged = { ...(agentActivitiesBySession[openSessionId] ?? {}) };
       for (const [sid, parent] of sideParentRef.current) {
         if (parent !== openSessionId) continue;
         for (const [label, acts] of Object.entries(agentActivitiesBySession[sid] ?? {})) {
           const prev = merged[label];
           merged[label] = prev === undefined ? acts : { ...prev, ...acts };
         }
       }
       return merged;
     }, [agentActivitiesBySession, openSessionId, sideParentRef.current.size]);
     ```
   - Remove `agentActivities` property and `agentActivitiesBySession` dependency from `services` `useMemo`.
   - Return `{ onActivateTab, onTabMeta, services, mergedAgentActivities, bgRunningCount, projectNameOfOpenRoot }`.

2. In `gui/src/tabs/registry.tsx`:
   - Remove `readonly agentActivities: import('./agent-activity').AgentActivities;` from `TabServices` interface (`line 54`).
   - Add a tiny wrapper component for the `'agent'` tab:
     ```tsx
     function AgentTabConnected(props: { p: TabRenderProps }): JSX.Element {
       const agentActivities = useAgentActivities();
       const { p } = props;
       return (
         <AgentTranscriptTab
           conn={p.conn}
           sessionId={p.sessionId}
           activities={agentActivities[p.params.label ?? '']}
           board={p.services.board}
           teams={p.services.teams}
           task={p.params.task}
           focusTaskId={p.params.focusTaskId}
           onInsertMain={(text: string) => window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { text } }))}
           onSideAsk={(text: string) => p.startSideChat?.(text)}
           onOpenFile={fileTabOf(p)}
           onOpenDiff={(callId, path) => p.openTab('diff', { callId, path })}
           onOpenAgent={(label2, agentTitle, task2) => p.openTab('agent', { label: label2, agentTitle, task: task2 })}
           onOpenLeader={p.services.onOpenLeader}
           onOpenTask={p.services.onOpenTask}
         />
       );
     }
     ```
   - Change the `'agent'` entry's `render: (p) => <AgentTabConnected p={p} />`.

3. In `gui/src/App.tsx`:
   - Destructure `mergedAgentActivities` from `useAppServices(...)`.
   - Wrap `<AppShellPanes ... />` with `<AgentActivitiesContext.Provider value={mergedAgentActivities}>...</AgentActivitiesContext.Provider>`.

4. In `gui/src/app-shell-panes.tsx`:
   - Stabilize per-tab callbacks inside `AppShellPanes` using `useCallback` + refs:
     ```tsx
     const sideSeatRef = useRef(isWelcome ? WELCOME_TAB_SEAT : openSessionId);
     sideSeatRef.current = isWelcome ? WELCOME_TAB_SEAT : openSessionId;
     const sideReleasedRef = useRef(sideReleased);
     sideReleasedRef.current = sideReleased;

     const onSideGoalDoneStable = useCallback((uid2: string) => {
       setSideGoals((m) => { const n = new Map(m); n.delete(uid2); return n; });
     }, [setSideGoals]);
     const onDraftTextStable = useCallback((uid2: string, v: string) => {
       setTabStates((s) => patchTabMeta(s, sideSeatRef.current, uid2, { draftText: v }));
     }, [setTabStates]);
     const onDraftRefContentsStable = useCallback((uid2: string, json: string) => {
       setTabStates((s) => patchTabMeta(s, sideSeatRef.current, uid2, { draftRefContents: json }));
     }, [setTabStates]);
     const sideReadyStable = useCallback((id: string) => sideReleasedRef.current.has(id), []);
     ```
   - Define `TabPaneSlot` above `AppShellPanes` wrapped in `React.memo`:
     ```tsx
     const TabPaneSlot = memo(function TabPaneSlot(props: {
       tab: TabItem;
       renderProps: TabRenderProps;
     }): JSX.Element {
       return <>{tabEntry(props.tab.type).render(props.renderProps)}</>;
     }, (a, b) =>
       a.tab === b.tab &&
       a.renderProps.conn === b.renderProps.conn &&
       a.renderProps.sessionId === b.renderProps.sessionId &&
       a.renderProps.root === b.renderProps.root &&
       a.renderProps.services === b.renderProps.services &&
       a.renderProps.sideGoal === b.renderProps.sideGoal &&
       a.renderProps.memoryFocus === b.renderProps.memoryFocus &&
       a.renderProps.learnedFocus === b.renderProps.learnedFocus &&
       a.renderProps.bgFocus === b.renderProps.bgFocus &&
       a.renderProps.panelRefreshNonce === b.renderProps.panelRefreshNonce &&
       a.renderProps.catalogTick === b.renderProps.catalogTick
     );
     ```
   - Render `<TabPaneSlot tab={t} renderProps={{ ... }} />` in `tabState.tabs.map(...)` (`lines 586-616`) using the four stabilized callbacks above.

- [ ] **Step 5: Run tests and typecheck to verify Task 5 passes**

Run: `pnpm --dir gui exec vitest run src/agent-isolation.test.tsx && pnpm --dir gui run typecheck`
Expected: PASS (all assertions green, 0 typecheck errors across all tabs and tests).

- [ ] **Step 6: Commit Task 5**

```bash
git add gui/src/agent-activities-context.tsx gui/src/use-connection-wiring.ts gui/src/use-app-services.ts gui/src/tabs/registry.tsx gui/src/App.tsx gui/src/app-shell-panes.tsx gui/src/agent-isolation.test.tsx
git commit -m "perf(gui): isolate subagent recentVersion bumps and decouple agentActivities from TabServices (4A-5)"
```

---

### Task 6: Fix Three Chat `React.memo` Breakers and `RunFooter` Conditional Hook (4A-6)

**Files:**
- Modify: `gui/src/pages/chat/chat-transcript.tsx:29-35, 99-107`
- Modify: `gui/src/pages/chat/MessageList.tsx:549-560, 1035-1047, 1108`
- Modify: `gui/src/pages/Chat.tsx:641-655`
- Modify: `gui/src/pages/chat/RunFooter.tsx:83-96`
- Create: `gui/src/pages/chat/memo-stability.test.tsx`

**Interfaces:**
- Consumes: `TurnLatestContext`, `useTurnLatest`, `ToolEntryView`, `UnitView`
- Produces:
  - Stable module-level `callIdOf` and ref-backed `onOpenTodos` in `ChatTranscript`
  - Shared `EMPTY_STRING_SET` + ref-backed `liveRunSegs` inside `MessageList.renderUnit`
  - `structureVersion`/`seedGen`/`running`-frozen `turnLatestByPath` in `Chat`
  - Unconditional `useTurnLatest()` hook call in `RunFooter`

- [ ] **Step 1: Write failing test `gui/src/pages/chat/memo-stability.test.tsx`**

```tsx
import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatEntry } from '../../chat-reducer';
import { RunChangesBar, TurnLatestContext, TurnUndoContext } from './RunFooter';

describe('4A-6 Chat memo stability & RunFooter hooks', () => {
  it('keeps RunChangesBar hook order valid when toggling isRunUndone', () => {
    const changes = [{ path: 'a.ts', status: 'M' as const, add: 1, del: 0 }];
    const run = { runSeq: 1, turn: [{ path: 'a.ts', before: 'old' }] };
    const latest = new Map([['a.ts', 1]]);

    const { rerender } = render(
      <TurnLatestContext.Provider value={latest}>
        <TurnUndoContext.Provider value={{ journalId: 'j1', isRunUndone: () => true, markRunUndone: vi.fn() }}>
          <RunChangesBar changes={changes} run={run as never} />
        </TurnUndoContext.Provider>
      </TurnLatestContext.Provider>,
    );

    expect(() =>
      rerender(
        <TurnLatestContext.Provider value={latest}>
          <TurnUndoContext.Provider value={{ journalId: 'j1', isRunUndone: () => false, markRunUndone: vi.fn() }}>
            <RunChangesBar changes={changes} run={run as never} />
          </TurnUndoContext.Provider>
        </TurnLatestContext.Provider>,
      ),
    ).not.toThrow();
  });

  it('stabilizes onOpenTodos and callIdOf identity across ChatTranscript streaming updates', async () => {
    vi.resetModules();
    const capturedOpenTodos: unknown[] = [];
    const capturedCallIdOf: unknown[] = [];
    vi.doMock('./MessageList', () => ({
      MessageList: (props: { onOpenTodos?: unknown; callIdOf?: unknown }) => {
        capturedOpenTodos.push(props.onOpenTodos);
        capturedCallIdOf.push(props.callIdOf);
        return <div data-testid="mock-ml" />;
      },
    }));
    const { ChatTranscript: MockedTranscript } = await import('./chat-transcript');

    const makeEntries = (md: string): ChatEntry[] => [
      { key: 'k1', seq: 1, ts: 1, kind: 'user', md: 'hi' } as ChatEntry,
      { key: 'k2', seq: 2, ts: 2, kind: 'tool', name: 'todo_write', md: '', status: 'done', input: { todos: [] } } as ChatEntry,
      { key: 'k3', seq: 3, ts: 3, kind: 'assistant', md, streaming: true } as ChatEntry,
    ];

    const baseProps = {
      sessionId: 's1',
      root: '/tmp',
      conn: {} as never,
      history: { complete: true },
      setChat: vi.fn(),
      onOpenMemory: vi.fn(),
      onOpenLearned: vi.fn(),
      onOpenTab: vi.fn(),
      onTodoLocate: vi.fn(),
      onSideAsk: vi.fn(),
      chatScrollRef: { current: null },
      hiddenKeys: new Set<string>(),
      collapsedRuns: new Set<string>(),
      runFooterByEntry: new Map(),
      structureVersion: 1,
      seedGen: 1,
      active: true,
      running: true,
    };

    const { rerender } = render(<MockedTranscript {...(baseProps as never)} entries={makeEntries('a')} />);
    for (let i = 0; i < 5; i += 1) {
      rerender(<MockedTranscript {...(baseProps as never)} entries={makeEntries(`a${'x'.repeat(i + 1)}`)} />);
    }
    expect(capturedOpenTodos).toHaveLength(6);
    expect(new Set(capturedOpenTodos).size).toBe(1);
    expect(new Set(capturedCallIdOf).size).toBe(1);
    vi.doUnmock('./MessageList');
  });
});
```

- [ ] **Step 2: Run test to verify `RunChangesBar` hooks test fails**

Run: `pnpm --dir gui exec vitest run src/pages/chat/memo-stability.test.tsx`
Expected: FAIL on `RunChangesBar` with React's "Rendered more hooks than during the previous render" error.

- [ ] **Step 3: Fix `chat-transcript.tsx`, `MessageList.tsx`, `Chat.tsx`, and `RunFooter.tsx`**

1. In `gui/src/pages/chat/chat-transcript.tsx`:
   - Hoist `callIdOf` outside the component:
     ```ts
     function callIdOf(entry: ChatEntry): string | undefined {
       const cid = entry.callId;
       return cid !== undefined && cid.length > 0 ? cid : undefined;
     }
     ```
   - Inside `ChatTranscript`, import `useCallback, useRef` from `react` and stabilize `onOpenTodos`:
     ```ts
     const todoHandlersRef = useRef({ onOpenTab, onTodoLocate });
     todoHandlersRef.current = { onOpenTab, onTodoLocate };
     const onOpenTodosStable = useCallback((todos: Parameters<NonNullable<MessageListProps['onOpenTodos']>>[0], title?: string) => {
       todoHandlersRef.current.onOpenTab?.('tasks');
       todoHandlersRef.current.onTodoLocate?.(todos, title);
     }, []);
     ```
   - Pass `onOpenTodos={onOpenTodosStable}` to `<MessageList ... />`.

2. In `gui/src/pages/chat/MessageList.tsx`:
   - Add module-level constant near the top:
     ```ts
     const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
     ```
   - Update `liveRunSegs` (`lines 549-559`) and keep a ref + stable identity:
     ```ts
     const liveRunSegsPrevRef = useRef<ReadonlySet<string>>(EMPTY_STRING_SET);
     const liveRunSegs = useMemo<ReadonlySet<string>>(() => {
       if (liveRunKey === undefined || !liveRunFolded) {
         liveRunSegsPrevRef.current = EMPTY_STRING_SET;
         return EMPTY_STRING_SET;
       }
       const out = new Set<string>();
       let cur: string | undefined;
       for (const u of units) {
         if (u.kind === 'run') cur = u.key;
         else if (u.kind === 'user') cur = undefined;
         else if (u.kind === 'seg' && cur === liveRunKey) out.add(u.key);
       }
       const prev = liveRunSegsPrevRef.current;
       if (prev.size === out.size) {
         let same = true;
         for (const k of out) if (!prev.has(k)) { same = false; break; }
         if (same) return prev;
       }
       liveRunSegsPrevRef.current = out;
       return out;
     }, [units, liveRunKey, liveRunFolded]);
     ```
   - Because `liveRunSegs` now returns `EMPTY_STRING_SET` whenever `!liveRunFolded` and preserves reference identity when folded keys are unchanged, `renderUnit`'s existing dependency on `liveRunSegs` stays referentially stable across all streaming token batches.

3. In `gui/src/pages/Chat.tsx`:
   - Maintain `const entriesForTurnLatestRef = useRef(chat.entries); entriesForTurnLatestRef.current = chat.entries;` right above `turnLatestByPath` (`line 643`).
   - Change `turnLatestByPath` `useMemo` to read `entriesForTurnLatestRef.current` with dependency array `[chat.structureVersion, chat.seedGen, chat.running]`.

4. In `gui/src/pages/chat/RunFooter.tsx`:
   - Move `const latestByPath = useTurnLatest();` from line 94 up to line 84 (immediately after `const office = useUiMode() === 'office';` and **before** `if (journalId !== '' && ... && undoApi.isRunUndone(...)) return null;`).

- [ ] **Step 4: Run tests and typecheck to verify Task 6 passes**

Run: `pnpm --dir gui exec vitest run src/pages/chat/memo-stability.test.tsx && pnpm --dir gui run typecheck`
Expected: PASS (0 hook errors, 0 typecheck errors).

- [ ] **Step 5: Commit Task 6**

```bash
git add gui/src/pages/chat/chat-transcript.tsx gui/src/pages/chat/MessageList.tsx gui/src/pages/Chat.tsx gui/src/pages/chat/RunFooter.tsx gui/src/pages/chat/memo-stability.test.tsx
git commit -m "perf(gui): fix ToolEntryView/UnitView/RunChangesBar memo breakers and RunFooter hook order (4A-6)"
```

---

### Task 7: Phase 4A Full Verification Gate

**Files:**
- Verify only (no code edits)

**Interfaces:**
- Consumes: Tasks 1–6

- [ ] **Step 1: Run full backend build + test suite**

Run: `pnpm test`
Expected: PASS (all backend unit & integration tests green).

- [ ] **Step 2: Run full GUI typecheck + test suite**

Run: `pnpm --dir gui run typecheck && pnpm --dir gui run test`
Expected: PASS (0 typecheck errors, all Vitest suites green).

- [ ] **Step 3: Run production GUI build to confirm bundle health**

Run: `pnpm --dir gui run build`
Expected: PASS (Vite production build succeeds with zero errors).
