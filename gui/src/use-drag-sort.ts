/**
 * 2026-12-04 用户裁定「拖动排序要顺滑」:拖动让位状态机(数学件见 drag-sort.ts,三处排序面
 * 共用)。dragstart 量快照,dragover 活移落点(项平滑滑开),drop 交出 from/to 交提交端落序,
 * dragend 未落=取消滑回原位再清态。tag 支持同挂多清单的面(设置页按 provider 分清单)。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { dragItemStyle, measureDragSnapshot, type DragAxis, type DragRange, type DragSnapshot } from './drag-sort';

export interface DragSortState extends DragRange {
  readonly tag: unknown;
  /** 已交提交端落序(drop 已回);holdOnDrop 面在服务确认落位前保持让位帧 */
  readonly committed?: boolean;
}

export interface DragSort {
  readonly drag: DragSortState | null;
  /** 拖拽期项样式(让位位移+过渡;tag 用于多清单面只染本清单) */
  readonly style: (i: number, tag?: unknown) => import('react').CSSProperties | undefined;
  readonly start: (index: number, container: HTMLElement | null, tag?: unknown) => void;
  readonly hover: (index: number, tag?: unknown) => void;
  /** drop:交出 from/to(同/异落点判定交提交端);holdOnDrop=true 保持让位帧待服务确认 */
  readonly drop: () => DragRange | null;
  /** dragend:未提交=滑回原位一拍后清态;已提交(hold 帧)=不动,由 clear()/revert() 收尾 */
  readonly revert: () => void;
  /** holdOnDrop 面判定:drop 已回且保持帧中(服务确认落位后 clear) */
  readonly isCommitted: () => boolean;
  /** 即时清态(holdOnDrop 面服务确认落位后调——落位帧与让位帧像素恒等,清即无感) */
  readonly clear: () => void;
}

export function useDragSort(axis: DragAxis, opts: { holdOnDrop?: boolean } = {}): DragSort {
  const [drag, setDrag] = useState<DragSortState | null>(null);
  /** 命令式镜(setDrag 是异步渲染面,dragend/drop 同帧连击须读即时值) */
  const dragRef = useRef<DragSortState | null>(null);
  const snapRef = useRef<DragSnapshot | null>(null);
  const timerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);
  const apply = useCallback((d: DragSortState | null): void => {
    dragRef.current = d;
    setDrag(d);
  }, []);

  const start = useCallback(
    (index: number, container: HTMLElement | null, tag: unknown = null): void => {
      snapRef.current = measureDragSnapshot(container, axis);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      apply({ tag, from: index, to: index });
    },
    [apply, axis],
  );

  const hover = useCallback(
    (index: number, tag: unknown = null): void => {
      const d = dragRef.current;
      if (d === null || d.tag !== tag || d.to === index || d.from === index) return;
      apply({ ...d, to: index });
    },
    [apply],
  );

  const drop = useCallback((): DragRange | null => {
    const d = dragRef.current;
    if (d === null) return null;
    // 原位松手(from=to)无序可落:直接清态,holdOnDrop 面也不留无人收的保持帧
    if (opts.holdOnDrop === true && d.from !== d.to) apply({ ...d, committed: true });
    else apply(null);
    return { from: d.from, to: d.to };
  }, [apply, opts.holdOnDrop]);

  const revert = useCallback((): void => {
    const d = dragRef.current;
    if (d === null || d.committed === true) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    /** 让位过渡 0.18s 内存活期内不清态→位移归零即平滑滑回;一拍后清(时值≥过渡) */
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      apply(null);
    }, 220);
    apply({ ...d, to: d.from });
  }, [apply]);

  const clear = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    apply(null);
  }, [apply]);

  const style = useCallback(
    (i: number, tag: unknown = null) => {
      const d = dragRef.current;
      return dragItemStyle(i, d !== null && d.tag === tag ? d : null, snapRef.current, axis);
    },
    [axis],
  );

  return { drag, style, start, hover, drop, revert, clear, isCommitted: () => dragRef.current?.committed === true };
}
