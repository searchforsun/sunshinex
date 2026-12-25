import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatScrollbar } from './ChatScrollbar';

/** 滚动条:长度始终响应式;贴底闩在 scrollTop 未跟上的撑高帧仍粘底。jsdom 无布局,尺寸面
 *  defineProperty 桩定。rAF 合流后落值在下一帧——用例 await 帧冲洗。 */

function stubBox(): { box: HTMLElement } {
  const box = document.createElement('div');
  let top = 0;
  Object.defineProperty(box, 'clientHeight', { value: 500, configurable: true });
  Object.defineProperty(box, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(box, 'scrollTop', { get: () => top, set: (v: number) => { top = v; }, configurable: true });
  document.body.appendChild(box);
  return { box };
}

function mount(barHost: HTMLElement): { thumb: HTMLElement } {
  // 先挂空轨再桩 clientHeight,再触发 scroll——避免 useEffect 首帧 trackH=0 冻成 THUMB_MIN
  render(<ChatScrollbar containerRef={{ current: barHost }} />);
  const track = document.querySelector('.sx-vbar') as HTMLElement;
  const thumb = document.querySelector('.sx-vbar-thumb') as HTMLElement;
  expect(track).not.toBeNull();
  expect(thumb).not.toBeNull();
  Object.defineProperty(track, 'clientHeight', { value: 300, configurable: true });
  return { thumb };
}

/** 帧冲洗:rAF 合流后落值在下一动画帧(jsdom rAF=定时器实现,16ms 窗足够) */
const flushFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 30));

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('ChatScrollbar', () => {
  it('非贴底:长度响应式,位置映射 scrollTop 比例(y 整数落写)', async () => {
    const { box } = stubBox();
    const { thumb } = mount(box);
    // max=1500,track 300,thumb=300×500/2000=75:半程 scrollTop=750 → y=0.5×(300-75)=112.5→取整 113
    box.scrollTop = 750;
    box.dispatchEvent(new Event('scroll'));
    await flushFrame();
    expect(thumb.style.opacity).toBe('1');
    expect(thumb.style.height).toBe('75px');
    expect(thumb.style.transform).toBe('translateY(113px)');
  });

  it('贴底:长度仍响应式,位置钉轨道底', async () => {
    const { box } = stubBox();
    const { thumb } = mount(box);
    box.scrollTop = 1500; // max
    box.dispatchEvent(new Event('scroll'));
    await flushFrame();
    expect(thumb.style.height).toBe('75px');
    expect(thumb.style.transform).toBe('translateY(225px)'); // trackH-th=300-75
  });

  it('贴底闩:撑高后 scrollTop 未跟上仍粘底(冷加载抖动根)', async () => {
    const { box } = stubBox();
    const { thumb } = mount(box);
    box.scrollTop = 1500;
    box.dispatchEvent(new Event('scroll'));
    await flushFrame();
    expect(thumb.style.transform).toBe('translateY(225px)');

    // 内容撑高,scrollTop 仍停在旧 max——距底已远;MO 路径不得按比例式脱底
    Object.defineProperty(box, 'scrollHeight', { value: 3000, configurable: true });
    box.appendChild(document.createElement('div'));
    await flushFrame();
    // th=500/3000×300=50;粘底 y=300-50=250(比例式会落到 1500/2500×250=150)
    expect(thumb.style.height).toBe('50px');
    expect(thumb.style.transform).toBe('translateY(250px)');
  });

  it('滚动窗冻结高度基准:滚动中内容撑高不改非贴底 thumb 位置,静默后重校', async () => {
    const { box } = stubBox();
    const { thumb } = mount(box);
    box.scrollTop = 750;
    box.dispatchEvent(new Event('scroll'));
    await flushFrame();
    expect(thumb.style.height).toBe('75px');
    expect(thumb.style.transform).toBe('translateY(113px)');

    // 滚动窗内内容撑高(scrollHeight 2000→3000):高度基准/长度冻结,thumb 不随内容增减跳位
    Object.defineProperty(box, 'scrollHeight', { value: 3000, configurable: true });
    box.dispatchEvent(new Event('scroll'));
    await flushFrame();
    expect(thumb.style.height).toBe('75px');
    expect(thumb.style.transform).toBe('translateY(113px)');

    // 静默后全量重校:th=500/3000×300=50,y=750/2500×(300-50)=75
    await new Promise((r) => setTimeout(r, 380));
    expect(thumb.style.height).toBe('50px');
    expect(thumb.style.transform).toBe('translateY(75px)');
  });

  it('无溢出(scrollHeight≤clientHeight):thumb 隐藏', async () => {
    const { box } = stubBox();
    Object.defineProperty(box, 'scrollHeight', { value: 400, configurable: true });
    const { thumb } = mount(box);
    box.dispatchEvent(new Event('scroll'));
    await flushFrame();
    expect(thumb.style.opacity).toBe('0');
  });

  it('滚动窗内吞 MO:中段滚动时撑高不改 thumb(防历史 cv/锚定回退)', async () => {
    const { box } = stubBox();
    const { thumb } = mount(box);
    box.scrollTop = 750;
    box.dispatchEvent(new Event('scroll'));
    await flushFrame();
    expect(thumb.style.height).toBe('75px');
    expect(thumb.style.transform).toBe('translateY(113px)');

    // 滚动窗未静默:MO 整段吞掉——高与位置都保持
    Object.defineProperty(box, 'scrollHeight', { value: 3000, configurable: true });
    box.appendChild(document.createElement('div'));
    await flushFrame();
    expect(thumb.style.height).toBe('75px');
    expect(thumb.style.transform).toBe('translateY(113px)');
  });
});

/** 轨道几何用例:jsdom 无布局/offsetParent,桩定容器盒与 offsetParent 面板盒 */
describe('ChatScrollbar 轨道下沿', () => {
  const protoOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
  let panel: HTMLElement | null = null;
  afterEach(() => {
    panel = null;
    if (protoOffsetParent !== undefined) Object.defineProperty(HTMLElement.prototype, 'offsetParent', protoOffsetParent);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetParent;
  });

  function stubRect(el: Element, r: { top: number; bottom: number }): void {
    const rect = {
      x: 0, y: r.top, width: 800, height: r.bottom - r.top, top: r.top, right: 800, bottom: r.bottom, left: 0,
      toJSON: () => ({}),
    } as DOMRect;
    Object.defineProperty(el, 'getBoundingClientRect', { value: () => rect, configurable: true });
  }

  function mountTrack(opts: { extend: boolean; dock: boolean }): { box: HTMLElement; track: HTMLElement } {
    const main = document.createElement('div');
    main.className = 'sx-main';
    stubRect(main, { top: 0, bottom: 700 });
    const seat = document.createElement('div');
    seat.className = 'sx-chat-seat';
    const wrap = document.createElement('div');
    wrap.style.display = 'contents';
    const box = document.createElement('main');
    box.className = 'chat';
    stubRect(box, { top: 40, bottom: 600 });
    Object.defineProperty(box, 'clientHeight', { value: 500, configurable: true });
    Object.defineProperty(box, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(box, 'scrollTop', { value: 0, writable: true, configurable: true });
    wrap.appendChild(box);
    seat.appendChild(wrap);
    if (opts.dock) {
      const shell = document.createElement('div');
      shell.className = 'terminal-dock-shell';
      stubRect(shell, { top: 540, bottom: 700 });
      seat.appendChild(shell);
    }
    main.appendChild(seat);
    document.body.appendChild(main);
    panel = main;
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get() { return this.classList.contains('sx-vbar') ? panel : null; },
    });
    render(<ChatScrollbar containerRef={{ current: box }} extendToPanelBottom={opts.extend} />);
    const track = document.querySelector('.sx-vbar') as HTMLElement;
    expect(track).not.toBeNull();
    Object.defineProperty(track, 'clientHeight', { value: 300, configurable: true });
    return { box, track };
  }

  it('extendToPanelBottom:无终端下栏时轨道下沿贴应用面板底（不停在输入卡上侧）', () => {
    const { track } = mountTrack({ extend: true, dock: false });
    expect(track.style.top).toBe('42px');
    expect(track.style.bottom).toBe('2px');
  });

  it('extendToPanelBottom:终端下栏在座时轨道下沿止于下栏上檐', () => {
    const { track } = mountTrack({ extend: true, dock: true });
    expect(track.style.top).toBe('42px');
    expect(track.style.bottom).toBe('162px');
  });

  it('未开启 extendToPanelBottom（侧栏页签等）:轨道仍夹在容器自身盒内', () => {
    const { track } = mountTrack({ extend: false, dock: false });
    expect(track.style.top).toBe('42px');
    expect(track.style.bottom).toBe('102px');
  });
});

