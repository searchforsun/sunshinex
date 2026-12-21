import { afterEach, describe, expect, it } from 'vitest';
import { anchorDelta, chatAnchorOf, unitAnchorAtTop } from './use-chat-scroll';

/**
 * 视口顶内容锚/锚块回钉量(阅读位校正单点)单测:虚拟窗口的阅读位校正按锚块真实盒位移——
 * 记锚(unitAnchorAtTop)与量位移(anchorDelta)必须同一口径(未取整、/zoomScale),存档口径
 * (chatAnchorOf)只多一步取整。jsdom 无布局:逐元素桩 getBoundingClientRect。
 */

const setRect = (el: HTMLElement, top: number, bottom: number): void => {
  Object.defineProperty(el, 'getBoundingClientRect', { value: () => ({ top, bottom, height: bottom - top }), configurable: true });
};

/** 容器 top=100;块按 [top, bottom] 排布 */
function mount(children: Array<{ cls: string; key?: string; top: number; bottom: number }>): HTMLElement {
  const box = document.createElement('div');
  setRect(box, 100, 700);
  for (const c of children) {
    const el = document.createElement('div');
    el.className = c.cls;
    if (c.key !== undefined) el.dataset.unitKey = c.key;
    setRect(el, c.top, c.bottom);
    box.appendChild(el);
  }
  document.body.appendChild(box);
  return box;
}

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.style.zoom = '';
});

describe('unitAnchorAtTop:首个底边越过视口顶的已挂块', () => {
  it('越过 spacer/刻度条等非块包装,取首个 bottom>容器顶的块;偏移未取整', () => {
    const box = mount([
      { cls: 'sx-rail', top: 100, bottom: 600 },
      { cls: 'chat-spacer', top: 114, bottom: 4114 },
      { cls: 'chat-unit', key: 'u1', top: -40, bottom: -12 }, // 整体在视口顶之上
      { cls: 'chat-unit', key: 'reply', top: 158.4, bottom: 2158 },
    ]);
    expect(unitAnchorAtTop(box)).toEqual({ key: 'reply', off: 58.400000000000006 });
  });

  it('无块越过视口顶(已挂块全在上方)或块缺 key → undefined', () => {
    const above = mount([{ cls: 'chat-unit', key: 'u1', top: -80, bottom: -12 }]);
    expect(unitAnchorAtTop(above)).toBeUndefined();
    const noKey = mount([{ cls: 'chat-unit', top: -80, bottom: -12 }, { cls: 'chat-unit', top: 20, bottom: 60 }]);
    expect(unitAnchorAtTop(noKey)).toBeUndefined();
  });

  it('zoom 树下按 zoomScale 归一到本地布局 px', () => {
    document.documentElement.style.zoom = '2';
    const box = mount([{ cls: 'chat-unit', key: 'a', top: 140, bottom: 500 }]);
    // 视觉 40px ÷ zoom 2 = 本地 20px
    expect(unitAnchorAtTop(box)).toEqual({ key: 'a', off: 20 });
  });
});

describe('chatAnchorOf:存档口径=视口顶内容锚取整', () => {
  it('同一扫描结果,偏移取整落档', () => {
    const box = mount([{ cls: 'chat-unit', key: 'a', top: 100.4, bottom: 500 }]);
    expect(unitAnchorAtTop(box)).toEqual({ key: 'a', off: 0.4000000000000057 });
    expect(chatAnchorOf(box)).toEqual({ key: 'a', off: 0 });
  });
});

describe('anchorDelta:锚块真实盒位移', () => {
  it('当前偏移 − 记锚偏移;|量|≤1 视为未位移', () => {
    // 容器 top=100:块顶视口坐标 = 100 + 相对容器顶的偏移
    const box = mount([{ cls: 'chat-unit', key: 'a', top: 50, bottom: 1000 }]);
    const node = box.children[0] as HTMLElement;
    const place = (off: number): void => setRect(node, 100 + off, 100 + off + 950);
    const anchor = { key: 'a', off: -50 };
    expect(anchorDelta(box, node, anchor)).toBe(0);
    place(-1748); // 上方挂载了陈旧模型的块:内容整体上移 1698px
    expect(anchorDelta(box, node, anchor)).toBe(-1698);
    place(-49.4);
    expect(anchorDelta(box, node, anchor)).toBe(0);
  });

  it('zoom 树下按 zoomScale 归一', () => {
    document.documentElement.style.zoom = '1.25';
    const box = mount([{ cls: 'chat-unit', key: 'a', top: 150, bottom: 1100 }]);
    const node = box.children[0] as HTMLElement;
    // 视觉位移 50px ÷ zoom 1.25 = 本地 40px
    expect(anchorDelta(box, node, { key: 'a', off: 0 })).toBe(40);
  });
});
