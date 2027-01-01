import { createElement, memo } from 'react';
import { act, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '../../../../src/types';
import type { ChatEntry, ChatState } from '../../chat-reducer';
import { applyChatEvent, initialChatState, prependSeed, seedChatFromSnapshot } from '../../chat-reducer';
import { useCommandRunning, useEntryTexts, useRunFooterOfStable } from './use-chat-derived';

/**
 * 4B-1 长会话前端派生冻结 + MessageList 增量尾层的结构面回归:
 * - 流式 token 批(纯内容帧,structureVersion/seedGen 恒定)期间:dayGroups 全量分组 /
 *   unitIndexOfEntry / offsets 全量前缀和 / ChatRail 行 全部零重算;
 *   可见输出与全量重算基线逐字节等价(html equivalence 闸)。
 * - 结构变更(工具落账/折叠切换/前插历史)恰重建一次。
 * - reducer 尾槽快路径:token 帧只换 openSeg 槽位,其余槽位引用恒等,structureVersion 不变。
 * - 冻结 hooks(useEntryTexts/useCommandRunning/useRunFooterOfStable):流式帧引用恒定,
 *   结构/运行态翻面才重算,输出与逐帧全量等价。
 */

// ---------- 计数探针(vi.doMock 工厂闭包引用,模块级 let 可复位) ----------
let dayGroupsBuilds = 0; // groupEntriesByDay 全量日分组次数
let unitIndexOfEntryBuilds = 0; // unitIndexOfEntryOf 重建次数
let prefixOffsetsBuilds = 0; // prefixOffsets 全量前缀和次数
let railRenders = 0; // ChatRail 渲染次数(行重建的代理:行 memo 依赖 sv/seedGen,流式期渲染即重算)

beforeEach(() => {
  dayGroupsBuilds = 0;
  unitIndexOfEntryBuilds = 0;
  prefixOffsetsBuilds = 0;
  railRenders = 0;
  vi.resetModules();
  vi.doMock('../../chat-groups', async () => {
    const actual = await vi.importActual<typeof import('../../chat-groups')>('../../chat-groups');
    return {
      ...actual,
      groupEntriesByDay: (...args: Parameters<typeof actual.groupEntriesByDay>) => {
        dayGroupsBuilds += 1;
        return actual.groupEntriesByDay(...args);
      },
    };
  });
  vi.doMock('./transcript-units', async () => {
    const actual = await vi.importActual<typeof import('./transcript-units')>('./transcript-units');
    return {
      ...actual,
      dayUnitSpans: (...args: Parameters<typeof actual.dayUnitSpans>) => actual.dayUnitSpans(...args),
      prefixOffsets: (...args: Parameters<typeof actual.prefixOffsets>) => {
        prefixOffsetsBuilds += 1;
        return actual.prefixOffsets(...args);
      },
      unitIndexOfEntryOf: actual.unitIndexOfEntryOf === undefined
        ? undefined
        : (...args: Parameters<typeof actual.unitIndexOfEntryOf>) => {
            unitIndexOfEntryBuilds += 1;
            return actual.unitIndexOfEntryOf(...args);
          },
    };
  });
  vi.doMock('./ChatRail', () => {
    // 4B-1 探针:memo + 生产同款判等面(ChatRail.tsx 比较器镜像)——计数=「真实 ChatRail 是否
    // 会因本拍 props 重渲」。MessageList 流式帧必须为 ChatRail 提供判等面全等的 props
    // (chatScrollRef/sideChat/onReveal/activeKeyAt 恒定引用 + sv/seedGen 恒值),破约即计数增长
    interface ProbeProps {
      entries: unknown[];
      chatScrollRef?: unknown;
      sideChat?: unknown;
      onReveal?: unknown;
      activeKeyAt?: unknown;
      structureVersion?: number;
      seedGen?: number;
    }
    const Probe = (props: ProbeProps): JSX.Element => {
      railRenders += 1;
      return <div data-testid="rail-probe" data-rail-entries={(props.entries as ChatEntry[]).length} />;
    };
    return {
      ChatRail: memo(Probe, (a, b) =>
        a.chatScrollRef === b.chatScrollRef
        && a.sideChat === b.sideChat
        && a.onReveal === b.onReveal
        && a.activeKeyAt === b.activeKeyAt
        && a.structureVersion === b.structureVersion
        && a.seedGen === b.seedGen
        && (a.structureVersion !== undefined || a.entries === b.entries)),
    };
  });
});

afterEach(() => {
  vi.doUnmock('../../chat-groups');
  vi.doUnmock('./transcript-units');
  vi.doUnmock('./ChatRail');
  vi.resetModules();
});

// ---------- 转录构建:真实 reducer 事件链(30 轮 × 50 条 ≈ 1500 条) ----------
function buildTranscript(turns = 30, perTurn = 50): ChatState {
  let s = initialChatState();
  let ts = 1_700_000_000_000;
  let callId = 0;
  const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;
  for (let t = 0; t < turns; t += 1) {
    ts += 36_000_000; // 跨日:日分组多组
    s = applyChatEvent(s, ev({ type: 'user', text: `question ${t}`, ts }));
    s = applyChatEvent(s, ev({ type: 'model-start', ts: ++ts }));
    let emitted = 2;
    let i = 0;
    while (emitted < perTurn) {
      const mode = i % 6;
      if (mode === 0 || mode === 3) {
        s = applyChatEvent(s, ev({ type: 'token', text: `answer ${t} segment text `, ts: ++ts }));
      } else if (mode === 1) {
        s = applyChatEvent(s, ev({ type: 'reasoning', text: `thinking ${t} `, ts: ++ts }));
      } else if (mode === 2) {
        callId += 1;
        s = applyChatEvent(s, ev({ type: 'tool-call', text: 'bash', ts: ++ts, payload: { callId: `c${callId}`, input: { command: 'ls' } } }));
      } else if (mode === 4) {
        s = applyChatEvent(s, ev({ type: 'tool-result', text: 'ok', ts: ++ts, payload: { callId: `c${callId}`, ok: true } }));
      } else {
        s = applyChatEvent(s, ev({ type: 'notice', text: `[memory] saved: note ${t}`, ts: ++ts }));
      }
      emitted += 1;
      i += 1;
    }
    s = applyChatEvent(s, ev({ type: 'done', text: `final ${t}`, ts: ++ts }));
    s = applyChatEvent(s, ev({ type: 'runmeta', ts: ++ts, payload: { tokens: 100 + t, steps: 3 } }));
  }
  return s;
}

/** 快照种子路径(与 live 链等价的第二条构建面,防种子形态回归):快照直 seed(sv=1,seedGen 换代) */
function buildSnapshot(turns = 30, perTurn = 50): ChatState {
  const live = buildTranscript(turns, perTurn);
  return seedChatFromSnapshot(snapshotOf(live), { openRun: -1, openSeg: -1 });
}

function snapshotOf(s: ChatState) {
  return s.k.entries.map((e) => ({ ...e })) as unknown as Parameters<typeof seedChatFromSnapshot>[0];
}

/** MessageList 测试 props 基座(模块级单例,全 prop 引用恒定;逐帧只换 entries/structureVersion/
 *  seedGen)——chatScrollRef 等身份逐渲染漂移会击穿 ChatRail memo 探针判等面(生产链上恒稳定) */
const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_MAP: ReadonlyMap<string, ChatEntry> = new Map();
const LIST_PROPS_BASE: Record<string, unknown> = {
  hiddenKeys: EMPTY_SET,
  callIdOf: (): string | undefined => undefined,
  conn: {} as never,
  sessionId: 's-derivation',
  root: '/tmp',
  collapsedRuns: EMPTY_SET,
  toggleRun: (): void => undefined,
  runFooterByEntry: EMPTY_MAP,
  taskNameOf: (): string => '',
  onEntryToggleClick: (): void => undefined,
  chatScrollRef: { current: null },
  chatStickRef: { current: true },
  onScroll: (): void => undefined,
  onWheel: (): void => undefined,
  onEntryOpenDiff: (): void => undefined,
  onEntryRestore: (): void => undefined,
  running: true,
  liveSteps: 3,
  liveTokens: 120,
  heightScope: '',
};

function listProps(state: ChatState, structureVersion?: number): Record<string, unknown> {
  return { ...LIST_PROPS_BASE, entries: state.entries, structureVersion: structureVersion ?? state.structureVersion, seedGen: state.seedGen };
}

/** UA 伪装激活真实虚拟路径(jsdom 旁路反转,memo-stability 同款手法) */
async function importMessageListVirtual(): Promise<typeof import('./MessageList')['MessageList']> {
  const prevUa = window.navigator.userAgent;
  Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (derivation-virtual)', configurable: true });
  try {
    const mod = await import('./MessageList');
    return mod.MessageList;
  } finally {
    Object.defineProperty(window.navigator, 'userAgent', { value: prevUa, configurable: true });
  }
}

describe('4B-1 derivation stability (long-session freeze + incremental tail)', () => {
  it('streaming token batches trigger zero structural rebuilds and stay html-equivalent to a full recompute', async () => {
    const MessageList = await importMessageListVirtual();
    // 快照种子 + live 轮开口(user+model-start+首个 token 开段),随后 30 个纯 token 批
    let state = buildSnapshot();
    let ts = 1_800_000_000_000;
    const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;
    state = applyChatEvent(state, ev({ type: 'user', text: 'live question', ts }));
    state = applyChatEvent(state, ev({ type: 'model-start', ts: ++ts }));
    state = applyChatEvent(state, ev({ type: 'token', text: 'streaming ', ts: ++ts }));

    const view = render(createElement(MessageList, listProps(state) as never));
    const htmlAfterMount = view.container.innerHTML;
    expect(htmlAfterMount).not.toBe('');
    // 首拍基线:结构层已建,流式批前计数归零口径取当拍增量
    const base = { dayGroups: dayGroupsBuilds, unitIdx: unitIndexOfEntryBuilds, offsets: prefixOffsetsBuilds, rail: railRenders };

    for (let b = 0; b < 30; b += 1) {
      state = applyChatEvent(state, ev({ type: 'token', text: `x${b}`.repeat(8), ts: ++ts }));
      view.rerender(createElement(MessageList, listProps(state) as never));
    }

    // 流式批:结构面零重算(核心断言)
    expect(dayGroupsBuilds - base.dayGroups).toBe(0);
    expect(unitIndexOfEntryBuilds - base.unitIdx).toBe(0);
    expect(prefixOffsetsBuilds - base.offsets).toBe(0);
    expect(railRenders - base.rail).toBe(0);
    // 流式正文确实上屏(尾块内容随批增长,非冻结死面)
    expect(view.container.querySelector('.entry-stream-tail-md')?.textContent ?? '').toContain('x29x29');
    expect(view.container.innerHTML.length).toBeGreaterThan(htmlAfterMount.length);

    // html 等价闸①:同 entries 强制结构键翻面(sv+1)全量重算 → 输出逐字节等价
    const streamingHtml = view.container.innerHTML;
    view.rerender(createElement(MessageList, { ...listProps(state), structureVersion: state.structureVersion + 1 } as never));
    expect(view.container.innerHTML).toBe(streamingHtml);

    // html 等价闸②:全新挂载(零缓存)全量基线 → 输出逐字节等价
    view.unmount();
    const fresh = render(createElement(MessageList, listProps(state) as never));
    const stripFade = (html: string): string => html.replace(/<span class="sx-stream-chunk"[^>]*>([^<]*)<\/span>/g, '$1');
    expect(stripFade(fresh.container.innerHTML)).toBe(stripFade(streamingHtml));
    fresh.unmount();
  }, 30_000);

  it('tool append / collapse toggle / history prepend still rebuild structure exactly once', async () => {
    const MessageList = await importMessageListVirtual();
    const state = buildSnapshot();
    let ts = 1_900_000_000_000;
    const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;

    // ① 工具 call+result 一对同拍落账(一次 rerender)→ 结构重建恰 1
    let s = applyChatEvent(state, ev({ type: 'tool-call', text: 'bash', ts: ++ts, payload: { callId: 'live-1', input: { command: 'pwd' } } }));
    s = applyChatEvent(s, ev({ type: 'tool-result', text: 'done', ts: ++ts, payload: { callId: 'live-1', ok: true } }));
    const view = render(createElement(MessageList, listProps(state) as never));
    const base1 = { dayGroups: dayGroupsBuilds, unitIdx: unitIndexOfEntryBuilds, rail: railRenders };
    view.rerender(createElement(MessageList, listProps(s) as never));
    expect(dayGroupsBuilds - base1.dayGroups).toBe(1);
    expect(unitIndexOfEntryBuilds - base1.unitIdx).toBe(1);
    expect(railRenders - base1.rail).toBe(1);

    // ② 折叠集切换(collapsedRuns 换新;真实链上 hiddenKeys 由 collapsedRuns 派生同拍换新引用)
    //    → 结构重建恰 1
    const base2 = { dayGroups: dayGroupsBuilds, unitIdx: unitIndexOfEntryBuilds, rail: railRenders };
    const runKey = s.entries.find((e) => e.kind === 'run')!.key;
    view.rerender(createElement(MessageList, { ...listProps(s), collapsedRuns: new Set([runKey]), hiddenKeys: new Set<string>() } as never));
    expect(dayGroupsBuilds - base2.dayGroups).toBe(1);
    expect(unitIndexOfEntryBuilds - base2.unitIdx).toBe(1);
    // 刻度行=用户/正文配对,折叠切换不改行数据:ChatRail memo 判等面正确跳过(0=冻结面未破)
    expect(railRenders - base2.rail).toBe(0);

    // ③ 前插更早历史(prependSeed,structureVersion 翻面)→ 结构重建恰 1
    const older = Array.from({ length: 20 }, (_, i) => ({ seq: -(i + 1), ts: 1_690_000_000_000 + i, kind: 'assistant' as const, md: `old ${i}` }));
    const prepended = prependSeed(s, older as never, { oldestSeq: -20, hasMore: false });
    const base3 = { dayGroups: dayGroupsBuilds, unitIdx: unitIndexOfEntryBuilds, rail: railRenders };
    view.rerender(createElement(MessageList, listProps(prepended) as never));
    expect(dayGroupsBuilds - base3.dayGroups).toBe(1);
    expect(unitIndexOfEntryBuilds - base3.unitIdx).toBe(1);
    expect(railRenders - base3.rail).toBe(1);
    view.unmount();
  }, 30_000);

  it('usage/step frames (entries array swapped, elements reference-identical) keep the model frozen', async () => {
    const MessageList = await importMessageListVirtual();
    let state = buildSnapshot();
    let ts = 1_950_000_000_000;
    const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;
    const view = render(createElement(MessageList, listProps(state) as never));
    const html0 = view.container.innerHTML;
    const base = { dayGroups: dayGroupsBuilds, unitIdx: unitIndexOfEntryBuilds, offsets: prefixOffsetsBuilds, rail: railRenders };
    for (let i = 0; i < 5; i += 1) {
      state = applyChatEvent(state, ev({ type: 'usage', ts: ++ts, payload: { turnTotal: 1000 + i, promptTotal: 500 } }));
      view.rerender(createElement(MessageList, listProps(state) as never));
    }
    expect(dayGroupsBuilds - base.dayGroups).toBe(0);
    expect(unitIndexOfEntryBuilds - base.unitIdx).toBe(0);
    expect(prefixOffsetsBuilds - base.offsets).toBe(0);
    expect(railRenders - base.rail).toBe(0);
    expect(view.container.innerHTML).toBe(html0);
    view.unmount();
  }, 30_000);
});

// ---------- reducer 尾槽快路径(纯单元,无 DOM) ----------
describe('4B-1 reducer tail fast path', () => {
  it('token event patches only the openSeg slot, keeps other slots reference-identical and structureVersion unchanged', () => {
    // 1500 条种子 + live 开段 → 对尾段连打 token:每次归约 entries 新数组、仅尾槽换新
    const state = buildTranscript();
    let ts = 1_990_000_000_000;
    const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;
    let s = applyChatEvent(state, ev({ type: 'user', text: 'fast path', ts }));
    s = applyChatEvent(s, ev({ type: 'model-start', ts: ++ts }));
    s = applyChatEvent(s, ev({ type: 'token', text: 'seg ', ts: ++ts })); // 开段(尾条=assistant streaming)
    for (let b = 0; b < 10; b += 1) {
      const prev = s;
      const prevEntries = prev.entries;
      const prevLast = prevEntries[prevEntries.length - 1]!;
      s = applyChatEvent(s, ev({ type: 'token', text: `chunk${b} `, ts: ++ts }));
      expect(s.entries).not.toBe(prevEntries);
      expect(s.entries.length).toBe(prevEntries.length);
      for (let i = 0; i < prevEntries.length - 1; i += 1) {
        expect(s.entries[i]).toBe(prevEntries[i]);
      }
      expect(s.entries[s.entries.length - 1]!.key).toBe(prevLast.key);
      expect(s.entries[s.entries.length - 1]!.md).toBe(prevLast.md + `chunk${b} `);
      expect(s.structureVersion).toBe(prev.structureVersion);
      expect(s.seedGen).toBe(prev.seedGen);
    }
    // 终态 deepEqual 手构期望(即旧全量路径产物形状:开启段 status=running/streaming=true)
    const last = s.entries[s.entries.length - 1]!;
    expect(last).toEqual({ key: last.key, kind: 'assistant', md: `seg chunk0 chunk1 chunk2 chunk3 chunk4 chunk5 chunk6 chunk7 chunk8 chunk9 `, status: 'running', streaming: true, ts: expect.any(Number) });
  });

  it('reasoning stream and done keep full-path behavior (thinking merge boundary not fast-pathed)', () => {
    const state = buildTranscript(2, 20);
    let ts = 2_000_000_000_000;
    const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;
    let s = applyChatEvent(state, ev({ type: 'user', text: 'think', ts }));
    s = applyChatEvent(s, ev({ type: 'model-start', ts: ++ts }));
    s = applyChatEvent(s, ev({ type: 'reasoning', text: 'think ', ts: ++ts }));
    for (let b = 0; b < 5; b += 1) {
      const prev = s;
      s = applyChatEvent(s, ev({ type: 'reasoning', text: `t${b} `, ts: ++ts }));
      expect(s.entries[s.entries.length - 1]!.md).toBe(prev.entries[prev.entries.length - 1]!.md + `t${b} `);
    }
    // done 合终稿:思考段封口计秒、终稿独立成条、run 收口——全走旧路径(合并边界不快路径)
    s = applyChatEvent(s, ev({ type: 'done', text: 'think t0 t1 t2 t3 t4', ts: ++ts }));
    expect(s.status).toBe('idle');
    const lastEntry = s.entries[s.entries.length - 1]!;
    expect(lastEntry.kind).toBe('assistant');
    expect(lastEntry.md).toBe('think t0 t1 t2 t3 t4');
    expect(lastEntry.streaming).toBeUndefined();
    const lastRun = [...s.entries].reverse().find((e) => e.kind === 'run')!;
    expect(lastRun.streaming).toBeUndefined(); // run 收口
    expect(lastRun.endedTs).toBeDefined();
  });
});

// ---------- 冻结 hooks(4A frozen-resolver 同族) ----------
interface HookInput {
  entries: ChatEntry[];
  structureVersion: number;
  seedGen: number;
  status: ChatState['status'];
}

function hookInputOf(state: ChatState, status?: ChatState['status']): HookInput {
  return { entries: state.entries, structureVersion: state.structureVersion, seedGen: state.seedGen, status: status ?? state.status };
}

describe('4B-1 frozen derivation hooks', () => {
  it('useEntryTexts freezes across streaming frames and rebuilds on structureVersion', () => {
    let state = buildTranscript(3, 20);
    let ts = 2_050_000_000_000;
    const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;
    state = applyChatEvent(state, ev({ type: 'user', text: 'live user msg', ts }));
    state = applyChatEvent(state, ev({ type: 'model-start', ts: ++ts }));
    state = applyChatEvent(state, ev({ type: 'token', text: 'body ', ts: ++ts })); // 开段:后续 token=尾槽替换(sv 恒定)
    const { result, rerender } = renderHook((p: HookInput) => useEntryTexts(p), { initialProps: hookInputOf(state) });
    const frozen = result.current;
    expect(frozen.has('live user msg')).toBe(true);
    let cur = state;
    let last = cur;
    for (let b = 0; b < 5; b += 1) {
      cur = applyChatEvent(cur, ev({ type: 'token', text: `z${b} `, ts: ++ts }));
      last = cur;
      rerender(hookInputOf(cur));
      expect(result.current).toBe(frozen); // 流式帧零重算零换新
    }
    // 结构翻面(sv+1)重建:内容与逐帧全量等价
    rerender({ ...hookInputOf(last), structureVersion: last.structureVersion + 1 });
    expect(result.current).not.toBe(frozen);
    expect([...result.current]).toEqual([...new Set(last.entries.filter((e) => e.kind === 'user').map((e) => e.md.trim()))]);
  });

  it('useCommandRunning tracks slash-command tool lifecycle and stays frozen across streaming frames', () => {
    let state = buildTranscript(2, 20);
    let ts = 2_100_000_000_000;
    const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;
    state = applyChatEvent(state, ev({ type: 'tool-call', text: '/compact', ts, payload: { callId: 'cmd-1', input: {} } }));
    const { result, rerender } = renderHook((p: HookInput) => useCommandRunning(p), { initialProps: hookInputOf(state, 'running') });
    expect(result.current).toBe(true);
    let cur = state;
    for (let b = 0; b < 3; b += 1) {
      cur = applyChatEvent(cur, ev({ type: 'token', text: `w${b} `, ts: ++ts }));
      rerender({ ...hookInputOf(cur, 'running') });
      expect(result.current).toBe(true); // 命令未收口恒真
    }
    cur = applyChatEvent(cur, ev({ type: 'tool-result', text: 'compacted', ts: ++ts, payload: { callId: 'cmd-1', ok: true } }));
    rerender(hookInputOf(cur, 'idle'));
    expect(result.current).toBe(false); // 尾条 result 跃迁(sv 翻面)后重算收假
  });

  it('useRunFooterOfStable freezes the map across streaming frames and re-pairs at turn close', () => {
    let state = buildTranscript(3, 20);
    let ts = 2_150_000_000_000;
    const ev = (e: Partial<SessionEvent> & { type: SessionEvent['type'] }): SessionEvent => e as SessionEvent;
    state = applyChatEvent(state, ev({ type: 'user', text: 'footer turn', ts }));
    state = applyChatEvent(state, ev({ type: 'model-start', ts: ++ts }));
    state = applyChatEvent(state, ev({ type: 'token', text: 'body ', ts: ++ts }));
    const { result, rerender } = renderHook((p: HookInput) => useRunFooterOfStable(p), { initialProps: hookInputOf(state) });
    const frozen = result.current;
    let cur = state;
    for (let b = 0; b < 5; b += 1) {
      cur = applyChatEvent(cur, ev({ type: 'token', text: `f${b} `, ts: ++ts }));
      rerender(hookInputOf(cur));
      expect(result.current).toBe(frozen); // 流式帧 Map 引用恒定
    }
    // done:running 翻面 + 段收口/run 封条 → 重算
    cur = applyChatEvent(cur, ev({ type: 'done', text: 'body f0 f1 f2 f3 f4', ts: ++ts }));
    rerender(hookInputOf(cur));
    expect(result.current).not.toBe(frozen);
  });
});

// ---------- Fix round 1:悬停预览读实时流式文本(行冻结不破) ----------
describe('4B-1 fix round 1: ChatRail live hover preview over frozen rows', () => {
  /** ChatRail.test.tsx 同款几何桩:.chat 800×600、pad 40(余量门 pad−18≥17 开),用户气泡按表落位 */
  const stubGeometry = (chat: HTMLElement, tops: Map<string, number>): { restore: () => void } => {
    const origGBCR = Element.prototype.getBoundingClientRect;
    const origGCS = window.getComputedStyle;
    const rectOf = (top: number, height: number): DOMRect =>
      ({ top, bottom: top + height, height, width: 800, left: 40, right: 840, x: 40, y: top, toJSON: (): undefined => undefined }) as DOMRect;
    Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
      if (this === chat) return rectOf(0, 600);
      const k = this.getAttribute?.('data-entry-key');
      if (k !== null && k !== undefined) return rectOf(tops.get(k) ?? 0, 10);
      return origGBCR.call(this);
    };
    window.getComputedStyle = ((el: Element, pe?: string | null): CSSStyleDeclaration => {
      const st = pe === undefined ? origGCS(el) : origGCS(el, pe);
      return el === chat ? ({ ...st, paddingLeft: '40px' } as CSSStyleDeclaration) : st;
    }) as typeof getComputedStyle;
    return {
      restore: (): void => {
        Element.prototype.getBoundingClientRect = origGBCR;
        window.getComputedStyle = origGCS;
        document.body.innerHTML = '';
      },
    };
  };

  it('rows stay frozen across streaming (zero rail rebuilds) and hovering the last tick shows the latest streamed text', async () => {
    vi.doUnmock('./ChatRail'); // 本测用真实 ChatRail(其余测用探针 mock:0 重渲已由其覆盖)
    const { ChatRail } = await import('./ChatRail');
    const mk = (key: string, kind: 'user' | 'assistant', md: string): ChatEntry => ({ key, kind, md, seq: 1, ts: 0 }) as unknown as ChatEntry;
    const chat = document.createElement('div');
    chat.className = 'chat';
    const tops = new Map<string, number>([['u1', 0], ['u2', 100]]);
    for (const key of ['u1', 'u2']) {
      const node = document.createElement('div');
      node.className = 'entry-user';
      node.setAttribute('data-entry-key', key);
      chat.appendChild(node);
    }
    document.body.appendChild(chat);
    const { restore } = stubGeometry(chat, tops);
    try {
      // 两轮(≥MIN_USERS):行=[u1→r1, u2→r2];结构键(1|1)封存行
      const u1 = mk('u1', 'user', 'q1');
      const r1 = mk('r1', 'assistant', 'reply-v0 ');
      const u2 = mk('u2', 'user', 'q2');
      const r2 = mk('r2', 'assistant', 'answer-v0 ');
      const entries0 = [u1, r1, u2, r2];
      // 稳定镜像 ref(MessageList 直穿形态:对象引用恒定,.current 恒最新)
      const mirror: { current: readonly ChatEntry[] } = { current: entries0 };
      const view = render(<ChatRail entries={entries0} entriesRef={mirror} structureVersion={1} seedGen={1} chatScrollRef={{ current: chat }} />);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 120)); // 首亮沉降门(挂载即有行=40ms 档,取余量)
      });
      let ticks = document.querySelectorAll<HTMLButtonElement>('.sx-rail-tick');
      expect(ticks.length).toBe(2);

      // 纯文本流式 5 帧:条目换新但只落在镜像 .current(MessageList memo bail-out 期间的真实形态)
      // ——ChatRail 不重渲,行冻结(刻度数恒定)
      for (let b = 1; b <= 5; b += 1) {
        mirror.current = [u1, r1, u2, { ...r2, md: `answer-v${b} ` }];
      }
      ticks = document.querySelectorAll<HTMLButtonElement>('.sx-rail-tick');
      expect(ticks.length).toBe(2); // 行冻结:流式帧零重算零新刻度
      expect(view.container.querySelectorAll('.sx-rail-tick').length).toBe(2);

      // 悬停在途轮刻度 → 预览=镜像里最新流式正文(answer-v5),非冻结拍封存的 answer-v0
      fireEvent.mouseEnter(ticks[1]!);
      expect(document.querySelector('.sx-rail-pv-reply')!.textContent).toBe('answer-v5');
      fireEvent.mouseLeave(ticks[1]!);

      // 历史轮(镜像中条目未变)悬停照旧读行内 reply
      fireEvent.mouseEnter(ticks[0]!);
      expect(document.querySelector('.sx-rail-pv-reply')!.textContent).toBe('reply-v0');
      view.unmount();
    } finally {
      restore();
    }
  });
});
