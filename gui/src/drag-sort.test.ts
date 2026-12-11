import { describe, expect, it } from 'vitest';
import { dragItemStyle, dragShifts, measureDragSnapshot, type DragSnapshot } from './drag-sort';

/** 2026-12-04 用户裁定「拖动排序要顺滑」:让位数学件锚测——位移推演与提交端 splice 约定
 *  (splice(from,1)→splice(to,0,moved))逐项一致是零跳变的根,变宽项目也须精确 */
const snap = (pos: number[], size: number[], gap: number): DragSnapshot => ({ pos, size, gap });

describe('drag-sort 拖动让位数学件(2026-12-04 拖动排序顺滑化)', () => {
  it('dragShifts 均匀项目:from→to 位移与 splice 语义逐项一致(下移=落点后邻,越过项反向上移)', () => {
    const s = snap([0, 31, 62, 93], [30, 30, 30, 30], 1);
    expect(dragShifts(s, 0, 2)).toEqual([62, -31, -31, 0]); // A 拖过 B,C:A 落 C 后,B/C 上移
    expect(dragShifts(s, 3, 1)).toEqual([0, 31, 31, -62]); // D 拖到 B:B/C 下滑,D 落 B 原位
    expect(dragShifts(s, 1, 1)).toEqual([0, 0, 0, 0]); // 原位=零位移
  });

  it('dragShifts 变宽项目精确推演(不做 ±一项尺寸近似——页签题长不一也零跳变)', () => {
    const s = snap([0, 105, 150], [100, 40, 60], 5);
    expect(dragShifts(s, 2, 0)).toEqual([65, 65, -150]); // 60 宽项拖到最前:其余两项右移 60+5
    expect(dragShifts(s, 0, 2)).toEqual([110, -105, -105]); // 100 宽项拖到最后:前两项左移 100+5
  });

  it('dragShifts 越界落点钳制与单项目退化', () => {
    const s = snap([0, 31, 62], [30, 30, 30], 1);
    expect(dragShifts(s, 0, 99)).toEqual(dragShifts(s, 0, 2));
    expect(dragShifts(s, 0, -5)).toEqual(dragShifts(s, 0, 0));
    expect(dragShifts(snap([0], [30], 0), 0, 0)).toEqual([0]);
  });

  it('dragItemStyle:让位项=位移+过渡,拖起项=半透明,已提交保持帧不染,非拖拽期 undefined', () => {
    const s = snap([0, 31, 62, 93], [30, 30, 30, 30], 1);
    expect(dragItemStyle(3, null, s, 'y')).toBeUndefined();
    expect(dragItemStyle(3, { from: 0, to: 2 }, s, 'y')).toEqual({ transform: undefined, transition: expect.any(String), opacity: undefined });
    expect(dragItemStyle(0, { from: 0, to: 2 }, s, 'x')).toMatchObject({ transform: 'translateX(62px)', opacity: 0.5 });
    expect(dragItemStyle(1, { from: 0, to: 2 }, s, 'y')).toMatchObject({ transform: 'translateY(-31px)' });
    const held = dragItemStyle(0, { from: 0, to: 2, committed: true }, s, 'x');
    expect(held).toMatchObject({ transform: 'translateX(62px)' }); // 保持帧位移仍在
    expect(held).not.toHaveProperty('opacity'); // 已提交不再染拖起项半透明
    expect(dragItemStyle(9, { from: 0, to: 2 }, s, 'y')).toBeUndefined(); // 快照越界项不侵入
  });

  it('measureDragSnapshot:[data-sort-item] 项量测,非项子元素(如暂停横幅)滤除,空集=null', () => {
    const container = document.createElement('div');
    const banner = document.createElement('div');
    container.appendChild(banner);
    const mk = (left: number, width: number): HTMLElement => {
      const el = document.createElement('div');
      el.setAttribute('data-sort-item', '');
      Object.defineProperty(el, 'offsetLeft', { value: left });
      Object.defineProperty(el, 'offsetWidth', { value: width });
      Object.defineProperty(el, 'offsetTop', { value: 0 });
      Object.defineProperty(el, 'offsetHeight', { value: 24 });
      container.appendChild(el);
      return el;
    };
    mk(0, 100);
    mk(105, 40);
    expect(measureDragSnapshot(container, 'x')).toEqual({ pos: [0, 105], size: [100, 40], gap: 5 });
    expect(measureDragSnapshot(container, 'y')).toEqual({ pos: [0, 0], size: [24, 24], gap: 0 });
    expect(measureDragSnapshot(document.createElement('div'), 'x')).toBeNull();
    expect(measureDragSnapshot(null, 'x')).toBeNull();
  });
});
