/**
 * 2026-12-04 用户裁定「拖动排序要顺滑,不要死板」:全区三处拖动排序面(页签条/输入框队列/
 * 设置页模型列表)共用的「拖动让位」数学件——拖动经过时其余项按真实落点实时平滑滑开,
 * 松手清 transform 时像素恒等零跳变。
 *
 * 原理:dragstart 时刻量取各让位项沿轴坐标与尺寸成快照;dragover 活移 hover 位时,按与提交端
 * 完全同一的 splice 约定(splice(from,1) → splice(to,0,moved),三处提交端同款)逐项推演新坐标,
 * delta[i] = 新坐标 − 原坐标 即让位位移,配 inline transform 过渡即滑。因为推演的就是真实落点,
 * 松手提交+清位移的那一帧像素与让位预览逐像素相等——提交瞬移感连根消。
 * 变宽项目(页签题长不一)也精确:每项按自坐标推演,不做「±一项尺寸」近似。
 */

import type { CSSProperties } from 'react';

export type DragAxis = 'x' | 'y';

/** 拖拽区间(from=拖起项下标,to=当前 hover 落点下标,均指原始序) */
export interface DragRange {
  readonly from: number;
  readonly to: number;
}

/** 让位快照(dragstart 时刻冻结):各项沿轴坐标/尺寸与相邻间隙 */
export interface DragSnapshot {
  readonly pos: number[];
  readonly size: number[];
  readonly gap: number;
}

/** 量取容器内 [data-sort-item] 项的让位快照(非项子元素如队列暂停横幅自然被滤除;空集=null) */
export function measureDragSnapshot(container: HTMLElement | null, axis: DragAxis): DragSnapshot | null {
  if (container === null) return null;
  const items = Array.from(container.querySelectorAll<HTMLElement>('[data-sort-item]'));
  if (items.length === 0) return null;
  const pos = items.map((el) => (axis === 'x' ? el.offsetLeft : el.offsetTop));
  const size = items.map((el) => (axis === 'x' ? el.offsetWidth : el.offsetHeight));
  const gap = items.length > 1 ? Math.max(0, pos[1]! - pos[0]! - size[0]!) : 0;
  return { pos, size, gap };
}

/** 让位位移推演(纯函数):按 splice(from,1)→splice(to,to 越界钳制后,0,moved) 推演各项新坐标 */
export function dragShifts(snap: DragSnapshot, from: number, to: number): number[] {
  const n = snap.pos.length;
  const seq: number[] = [];
  for (let i = 0; i < n; i++) if (i !== from) seq.push(i);
  seq.splice(Math.max(0, Math.min(n - 1, to)), 0, from);
  const newPos = new Array<number>(n);
  let cursor = snap.pos[0]!;
  for (const idx of seq) {
    newPos[idx] = cursor;
    cursor += snap.size[idx]! + snap.gap;
  }
  return snap.pos.map((p, i) => newPos[i]! - p);
}

/** 让位过渡曲线(enter 曲线同款;时长略长于 --dur-basic——让位是持续跟随位移,稍缓更顺) */
const SHIFT_TRANSITION = 'transform 0.18s cubic-bezier(0.19, 1, 0.22, 1), opacity 0.15s ease';

/** 拖拽期项内联样式(仅拖拽期挂——transition 挂 stylesheet 会让松手清位移也滑,违零跳变):
 *  让位项=位移+过渡;拖起项=半透明(幽灵像由浏览器拖影承担);已提交保持帧不再染拖起项;
 *  非拖拽期/越界项=undefined 不侵入样式面 */
export function dragItemStyle(
  i: number,
  drag: (DragRange & { committed?: boolean }) | null,
  snap: DragSnapshot | null,
  axis: DragAxis,
): CSSProperties | undefined {
  if (drag === null || snap === null || i >= snap.pos.length) return undefined;
  const d = dragShifts(snap, drag.from, drag.to)[i] ?? 0;
  return {
    transform: d !== 0 ? `translate${axis === 'x' ? 'X' : 'Y'}(${d}px)` : undefined,
    transition: SHIFT_TRANSITION,
    ...(i === drag.from && drag.committed !== true ? { opacity: 0.5 } : {}),
  };
}
