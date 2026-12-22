import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { ChatEntry } from '../../chat-reducer';
import type { Connection } from '../../connection';

/**
 * 虚拟窗口阅读位回钉回归(白屏一帧根修):块高实测 RO 回调里的阅读位校正必须按**锚块真实盒位移**,
 * 不得按「实测−模型」算术补差。算术补差在两种场合失真:
 * ① 挂载使可滚高度缩短、当前 scrollTop 越界——浏览器在布局期已把 scrollTop 钳回合法区(视口内容
 *    已稳),再按差值补=二次补差,视口被推进上方 spacer(白屏一帧;实机复现:模型停在展开高 4000、
 *    折叠实测 28,钳位之后又补 −3972,视口顶露出 395px spacer);
 * ② 块间 flex gap 不在高度模型内——每挂一块差 8px,换界即跳。
 * 断言面=RO 回调返回当拍的几何(=真浏览器里紧接着绘制的那一帧;提交后 layout effect 的锚回钉
 * 晚一拍,终态两版代码等价,判别力只在 RO 当拍)。
 * jsdom 无布局:UA 伪装激活真实虚拟路径(derivation-stability 同款手法)+ 假布局引擎
 * (scrollTop 读回值恒为钳位后的合法值=浏览器布局期钳位语义)。
 */

const CLIENT_H = 600;
const PAD_TOP = 14;
const PAD_BOTTOM = 100;
const GAP = 8; // .chat { gap: 8px }:块间真实间距,高度模型不含

const rect = (top: number, h: number): DOMRect => ({ top, bottom: top + h, height: h, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

/** RO 回调返回当拍的几何(=真浏览器里紧接着绘制的那一帧) */
interface Frame {
  top: number;
  /** 正文块顶相对容器顶的偏移(用户看到的位置) */
  replyOff: number;
  /** 视口顶露出的空白 spacer 高度(>0=白屏) */
  gap: number;
}

/** 假布局引擎:块真实高按 key 给定;容器 scrollTop 读回值恒钳位在 [0, max](布局期钳位语义) */
function installLayout(realH: Map<string, number>): {
  bind: (el: HTMLElement) => void;
  flushRO: () => Frame;
  /** 模拟浏览器 RO 对目标(含已卸载节点)交付 height=0 的条目 */
  deliverZero: (targets: Element[]) => void;
  /** 模拟驻留座隐藏(display:none):容器 clientHeight=0 */
  setHidden: (v: boolean) => void;
  replyOff: () => number;
  scroll: (top: number) => void;
  tick: () => Promise<void>;
  settle: () => Promise<void>;
} {
  let chat: HTMLElement | null = null;
  let requestedTop = 0;
  let hidden = false;
  const roCbs: ResizeObserverCallback[] = [];
  const observed = new Set<Element>();
  const reported = new WeakMap<Element, number>();
  class FakeRO {
    constructor(cb: ResizeObserverCallback) {
      roCbs.push(cb);
    }
    observe(t: Element): void {
      observed.add(t);
    }
    unobserve(t: Element): void {
      observed.delete(t);
    }
    disconnect(): void {
      observed.clear();
    }
  }
  vi.stubGlobal('ResizeObserver', FakeRO);
  const spacerH = (n: Element): number => parseFloat((n as HTMLElement).style.height) || 0;
  const isSpacer = (n: Element): boolean => n.classList.contains('chat-spacer');
  const isUnit = (n: Element): boolean => n.classList.contains('chat-unit');
  const unitH = (n: Element): number => realH.get((n as HTMLElement).dataset.unitKey ?? '') ?? 0;
  const childH = (n: Element): number => (isSpacer(n) ? spacerH(n) : isUnit(n) ? unitH(n) : 0) + GAP;
  const contentH = (): number => PAD_TOP + Array.from(chat?.children ?? []).reduce((acc, n) => acc + childH(n), 0) + PAD_BOTTOM;
  const topOf = (): number => Math.min(requestedTop, Math.max(0, contentH() - CLIENT_H));
  const docTopOf = (node: Element): number => {
    let y = PAD_TOP;
    for (const child of chat?.children ?? []) {
      if (child === node) break;
      y += childH(child);
    }
    return y;
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (chat === null) return rect(0, 0);
    if (this === chat) return rect(0, CLIENT_H);
    if (this.parentElement !== chat || (!isUnit(this) && !isSpacer(this))) return rect(0, 0);
    const y = docTopOf(this);
    return rect(y - topOf(), isUnit(this) ? unitH(this) : spacerH(this));
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => window.setTimeout(() => cb(performance.now()), 0) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    window.clearTimeout(id);
  });
  const bind = (el: HTMLElement): void => {
    chat = el;
    Object.defineProperty(el, 'clientHeight', { get: () => (hidden ? 0 : CLIENT_H), configurable: true });
    Object.defineProperty(el, 'scrollHeight', { get: () => contentH(), configurable: true });
    Object.defineProperty(el, 'scrollTop', {
      get: () => topOf(),
      set: (v: number) => {
        requestedTop = Math.max(0, v);
      },
      configurable: true,
    });
  };
  const replyNode = (): HTMLElement | null => chat?.querySelector<HTMLElement>('.chat-unit[data-unit-key="reply"]') ?? null;
  const spacerBottom = (): number => {
    for (const child of chat?.children ?? []) if (isSpacer(child)) return child.getBoundingClientRect().bottom;
    return 0;
  };
  const frame = (): Frame => {
    const n = replyNode();
    return { top: topOf(), replyOff: n === null ? Number.NaN : n.getBoundingClientRect().top, gap: Math.max(0, spacerBottom() - Math.max(PAD_TOP, topOf())) };
  };
  /** RO 交付(新观测/真实高变化的块;一次 flush 只构建一次条目再广播给全部观测者)并返回
   *  回调返回当拍的几何 */
  const flushRO = (): Frame => {
    const entries: ResizeObserverEntry[] = [];
    for (const t of observed) {
      if (!(t instanceof HTMLElement) || !t.isConnected || t === chat) continue;
      const key = t.dataset.unitKey;
      if (key === undefined) continue;
      const h = realH.get(key) ?? 0;
      if (reported.get(t) === h) continue;
      reported.set(t, h);
      entries.push({ target: t, contentRect: rect(0, h) } as unknown as ResizeObserverEntry);
    }
    if (entries.length > 0) for (const cb of [...roCbs]) cb(entries, {} as ResizeObserver);
    return frame();
  };
  const deliverZero = (targets: Element[]): void => {
    const entries = targets.map((t) => ({ target: t, contentRect: rect(0, 0) } as unknown as ResizeObserverEntry));
    if (entries.length > 0) for (const cb of [...roCbs]) cb(entries, {} as ResizeObserver);
  };
  const tick = async (): Promise<void> => {
    await act(async () => {
      await new Promise<void>((r) => {
        window.setTimeout(r, 0);
      });
    });
  };
  return {
    flushRO,
    deliverZero,
    setHidden: (v: boolean) => {
      hidden = v;
    },
    replyOff: () => frame().replyOff,
    bind,
    /** 用户滚动:写入并派发 scroll 事件 */
    scroll: (top: number) => {
      act(() => {
        requestedTop = top;
        chat?.dispatchEvent(new Event('scroll', { bubbles: true }));
      });
    },
    /** 推进一拍(rAF 合并窗内的重切片 flushSync 提交;RO 尚未交付) */
    tick,
    /** 让 rAF/React 提交跑完并交付 RO,直到静止 */
    settle: async () => {
      for (let i = 0; i < 4; i += 1) {
        await tick();
        act(() => {
          flushRO();
        });
      }
    },
  };
}

type Layout = ReturnType<typeof installLayout>;

/** 末轮:用户 → run → 工具段(seg:<工具 key>) → 长正文(key=reply);其前各轮为普通三件 */
function makeEntries(turns: number): ChatEntry[] {
  const out: ChatEntry[] = [];
  let n = 0;
  const key = (): string => `k${++n}`;
  for (let t = 0; t < turns; t += 1) {
    out.push({ key: key(), kind: 'user', md: '问题' });
    out.push({ key: key(), kind: 'run', md: '' });
    if (t === turns - 1) {
      out.push({ key: key(), kind: 'tool', md: '', name: 'exec', input: { cmd: 'ls' }, result: { text: 'ok', ok: true } });
      out.push({ key: 'reply', kind: 'assistant', md: 'x'.repeat(7040) });
    } else {
      out.push({ key: key(), kind: 'assistant', md: 'y'.repeat(800) });
    }
  }
  return out;
}

/** 各块真实高(与模型估算口径无关的任意排版结果);工具段折叠态 28px */
function realHeightsOf(entries: ChatEntry[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entries) {
    if (e.kind === 'assistant') m.set(e.key, 40 + 22 * Math.ceil(e.md.length / 88));
    else if (e.kind === 'user') m.set(e.key, 60);
    else if (e.kind !== 'tool') m.set(e.key, 30);
  }
  const tool = entries.find((e) => e.kind === 'tool');
  if (tool !== undefined) m.set(`seg:${tool.key}`, 28);
  return m;
}

/** UA 伪装激活真实虚拟路径(jsdom 旁路反转) */
async function importVirtual(): Promise<typeof import('./MessageList')['MessageList']> {
  const prevUa = window.navigator.userAgent;
  Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (vlist-pin-virtual)', configurable: true });
  try {
    return (await import('./MessageList')).MessageList;
  } finally {
    Object.defineProperty(window.navigator, 'userAgent', { value: prevUa, configurable: true });
  }
}

const ENTRIES = makeEntries(12);
const SEG_KEY = `seg:${ENTRIES.find((e) => e.kind === 'tool')!.key}`;

describe('虚拟窗口阅读位回钉:RO 当拍按锚块真实盒位移', () => {
  let realH: Map<string, number>;
  let layout: Layout;
  let container: HTMLElement;
  let chat: HTMLElement;
  let stick: { current: boolean };
  let lastTop: number;

  beforeEach(async () => {
    vi.resetModules();
    realH = realHeightsOf(ENTRIES);
    layout = installLayout(realH);
    const MessageList = await importVirtual();
    stick = { current: true };
    lastTop = 0;
    const chatScrollRef = { current: null as HTMLElement | null };
    const noop = (): void => undefined;
    const view = render(
      createElement(MessageList, {
        entries: ENTRIES,
        structureVersion: 1,
        seedGen: 1,
        hiddenKeys: new Set<string>(),
        callIdOf: () => undefined,
        conn: {} as unknown as Connection,
        sessionId: 'vlist-pin',
        collapsedRuns: new Set<string>(),
        toggleRun: noop,
        taskNameOf: () => '',
        runFooterByEntry: new Map<string, ChatEntry>(),
        onEntryOpenDiff: noop,
        onEntryRestore: noop,
        onEntryToggleClick: noop,
        chatScrollRef,
        chatStickRef: stick,
        onWheel: noop,
        // 镜像 Chat.handleChatScroll 贴底闩:距底<4 贴底;其余有位移即放手
        onScroll: (e: { currentTarget: HTMLElement }) => {
          const el = e.currentTarget;
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
          if (dist < 4) stick.current = true;
          else if (Math.abs(el.scrollTop - lastTop) > 1) stick.current = false;
          lastTop = el.scrollTop;
        },
        running: false,
        liveSteps: 0,
        liveTokens: 0,
        heightScope: 'vlist-pin',
      } as never),
    );
    container = view.container;
    chat = view.container.querySelector('main.chat') as HTMLElement;
    chatScrollRef.current = chat;
    layout.bind(chat);
    layout.scroll(1_000_000); // 贴底(真浏览器由宿主恢复效果落底)
    await layout.settle();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('陈旧展开高的工具段在正文顶滚入挂载:RO 当拍视口内容不动、不露 spacer(旧实现被推进 spacer=白屏一帧)', async () => {
    // ① 阅读态把工具段滚进挂载区,此时它是展开态:块实测=2500 落进模型
    realH.set(SEG_KEY, 2500);
    const replyTop = (): number => {
      const reply = container.querySelector('.chat-unit[data-unit-key="reply"]') as HTMLElement;
      return reply.getBoundingClientRect().top + chat.scrollTop + 50; // 正文顶在视口顶上方 50px
    };
    layout.scroll(replyTop());
    await layout.settle();
    expect(container.querySelector(`.chat-unit[data-unit-key="${SEG_KEY}"]`)).not.toBeNull();
    // ② 滚到顶:工具段滚出挂载区被卸载(展开态随组件实例丢失,真实高回到折叠 28;模型停在 2500)
    layout.scroll(0);
    await layout.settle();
    realH.set(SEG_KEY, 28);
    // ③ 回贴底:长正文把工具段挤出尾部切片,不重挂=陈旧模型不被纠正
    layout.scroll(1_000_000);
    await layout.settle();
    expect(container.querySelector(`.chat-unit[data-unit-key="${SEG_KEY}"]`)).toBeNull();

    // ④ 再上翻到正文顶(进入 240px 滞回边):重切片把工具段挂进来——真实高比模型矮 2472px,
    //    可滚高度随之缩短,浏览器把 scrollTop 钳回合法区
    layout.scroll(replyTop());
    await layout.tick();
    expect(container.querySelector(`.chat-unit[data-unit-key="${SEG_KEY}"]`)).not.toBeNull();
    const painted = layout.flushRO();
    expect(painted.gap).toBe(0);
    expect(Math.abs(painted.replyOff + 50)).toBeLessThanOrEqual(1.5);
  }, 30_000);

  it('模型全准的常规换界:新挂块的 flex gap 不让视口内容跳(旧实现每挂一块跳 8px)', async () => {
    const before = layout.replyOff();
    // 从贴底上翻 1700px:重切片向上新挂若干块
    layout.scroll(chat.scrollTop - 1700);
    await layout.tick();
    // 换界当拍:正文相对视口的位移必须恰等于用户滚动量
    const painted = layout.flushRO();
    expect(Math.abs(painted.replyOff - (before + 1700))).toBeLessThanOrEqual(1.5);
    expect(painted.gap).toBe(0);
  }, 30_000);

  it('收合翻零立即落账:高度表当场修正,实测收敛后边界换挂不再 ±旧高振荡(滚动条上下闪根修)', async () => {
    // 阅读态把工具段滚进挂载区并实测展开高(模型=2500)
    realH.set(SEG_KEY, 2500);
    const replyTop = (): number => {
      const reply = container.querySelector('.chat-unit[data-unit-key="reply"]') as HTMLElement;
      return reply.getBoundingClientRect().top + chat.scrollTop + 50;
    };
    layout.scroll(replyTop());
    await layout.settle();
    expect(container.querySelector(`.chat-unit[data-unit-key="${SEG_KEY}"]`)).not.toBeNull();
    // 段收合(data-instant 瞬时翻零):RO 交付 h=0 当场落账(已挂块的模型高只进 offsets,
    // 不改任何 spacer→落账零布局抖动)。不落账的反面=表永停旧高 2500,此后每次窗口边界
    // 换挂(段挂↔spacer 互换)都按 ±2500 振荡一遍=「滚动条上下闪」。
    // 首过新挂块的估算→实测收敛是虚拟列表固有的一过性,不算振荡;契约=实测过一遍后,
    // 边界换挂 scrollHeight 必须稳定(±1)
    realH.set(SEG_KEY, 0);
    layout.scroll(chat.scrollTop - 60);
    await layout.tick();
    layout.flushRO();
    // 第一遍:估算→实测收敛(顶部老块首挂,sh 自然变化)
    layout.scroll(0);
    await layout.settle();
    layout.scroll(chat.scrollTop + 500);
    await layout.settle();
    // 第二遍:高度表已实测——边界换挂必须稳定
    const shA = chat.scrollHeight;
    layout.scroll(0);
    await layout.settle();
    const shOut = chat.scrollHeight;
    layout.scroll(chat.scrollTop + 500);
    await layout.settle();
    expect(Math.abs(chat.scrollHeight - shA)).toBeLessThanOrEqual(1);
    expect(Math.abs(shOut - shA)).toBeLessThanOrEqual(1);
  }, 30_000);

  it('卸载节点的 RO 归零收尾交付不落账:高度表保持实测高,换界 spacer 不塌', async () => {
    realH.set(SEG_KEY, 2500);
    const replyTop = (): number => {
      const reply = container.querySelector('.chat-unit[data-unit-key="reply"]') as HTMLElement;
      return reply.getBoundingClientRect().top + chat.scrollTop + 50;
    };
    layout.scroll(replyTop());
    await layout.settle();
    const segNode = container.querySelector(`.chat-unit[data-unit-key="${SEG_KEY}"]`) as HTMLElement;
    expect(segNode).not.toBeNull();
    // 回贴底:长正文把工具段挤出尾部切片 → 卸载;顶 spacer 按实测 2500 计入
    layout.scroll(0);
    await layout.settle();
    layout.scroll(1_000_000);
    await layout.settle();
    expect(container.querySelector(`.chat-unit[data-unit-key="${SEG_KEY}"]`)).toBeNull();
    const shBefore = chat.scrollHeight;
    // 模拟 Chrome RO 对卸载节点的收尾交付:target 已脱离文档、height=0(旧实现当真实收缩清零)
    layout.deliverZero([segNode]);
    await layout.tick();
    expect(chat.scrollHeight).toBe(shBefore);
  }, 30_000);

  it('隐藏驻留座(容器 clientHeight=0)的 RO 归零交付不落账:切回后高度表仍为实测高', async () => {
    realH.set(SEG_KEY, 2500);
    const replyTop = (): number => {
      const reply = container.querySelector('.chat-unit[data-unit-key="reply"]') as HTMLElement;
      return reply.getBoundingClientRect().top + chat.scrollTop + 50;
    };
    layout.scroll(replyTop());
    await layout.settle();
    // 基线:段卸载后贴底内容高(含段实测 2500)
    layout.scroll(0);
    await layout.settle();
    layout.scroll(1_000_000);
    await layout.settle();
    const shBottom = chat.scrollHeight;
    layout.scroll(replyTop());
    await layout.settle();
    const seg2 = container.querySelector(`.chat-unit[data-unit-key="${SEG_KEY}"]`) as HTMLElement;
    expect(seg2).not.toBeNull();
    // 切到其他会话/隐藏驻留座:容器 display:none(clientHeight=0),RO 把全部挂载块交成 0 高
    layout.setHidden(true);
    layout.deliverZero([seg2]);
    await layout.tick();
    layout.setHidden(false);
    layout.scroll(0);
    await layout.settle();
    layout.scroll(1_000_000);
    await layout.settle();
    expect(chat.scrollHeight).toBe(shBottom);
  }, 30_000);
});
