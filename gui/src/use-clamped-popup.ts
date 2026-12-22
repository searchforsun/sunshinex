import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import { zoomScale } from './ui-zoom';

/** 弹层与可用边界的最小留白（视觉 px） */
export const POPUP_EDGE_GAP = 8;
/** 可用宽度下限（CSS px）：再窄的描述面也不至于不可读 */
const MIN_POPUP_WIDTH = 160;

/** 可用边界内首选宽度收口（CSS px）：首选与可用取小，保底 MIN_POPUP_WIDTH */
export function clampedPopupWidth(preferred: number, boundsWidth: number, gap = POPUP_EDGE_GAP): number {
  const available = Math.max(MIN_POPUP_WIDTH, boundsWidth - gap * 2);
  return Math.round(Math.min(preferred, available));
}

/** 越界平移量（视觉 px）：左越界右移、右越界左移、界内零位移（先收左界） */
export function clampedPopupShift(left: number, right: number, boundsLeft: number, boundsRight: number, gap = POPUP_EDGE_GAP): number {
  if (left < boundsLeft + gap) return boundsLeft + gap - left;
  if (right > boundsRight - gap) return boundsRight - gap - right;
  return 0;
}

/** 上开弹层默认最大高度（CSS px；与 branch-pop/tall 弹层同量级） */
export const POPUP_MAX_HEIGHT = 320;

/** 上开弹层可用高度（CSS px）：底边到应用边界顶的距离扣留白，再收进上限 */
export function clampedPopupMaxHeight(bottom: number, boundsTop: number, maxHeight = POPUP_MAX_HEIGHT, gap = POPUP_EDGE_GAP, scale = 1): number {
  const available = (bottom - boundsTop) / scale - gap;
  return Math.max(0, Math.min(maxHeight, Math.floor(available)));
}

/**
 * 底部弹层(权限/上下文/模型)展开期动态收口（「不是调整覆盖关系,
 * 而是动态调整左右位置和宽度」）：
 * - 可用边界 = 弹层最近的 .sx-main / .sx-schedules-layer（定时任务覆盖层独立；缺省回退视口）；
 * - 宽度 = min(CSS 首选宽, 可用宽 - 两侧留白)，锚定侧不动，再按左右越界平移收回；
 * - 开签时先量一次，窗口 resize 与边界元素尺寸变化（侧栏拖拽/开合、主区收放）持续重算；
 * - transform 写本地空间（视觉 px / zoomScale），与 ContextRing 原口径一致。
 */
export function useClampedPopup(open: boolean, ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    if (!open) return;
    const pop = ref.current;
    if (pop === null) return;
    let preferred: number | undefined;
    const clamp = (): void => {
      const bound = pop.closest<HTMLElement>('.sx-main, .sx-schedules-layer');
      const br = bound?.getBoundingClientRect();
      const boundsLeft = br?.left ?? 0;
      const boundsRight = br?.right ?? window.innerWidth;
      const scale = zoomScale();
      if (preferred === undefined) {
        // 首选宽度源自 CSS(--composer-pop-w,三弹层同宽);清内联宽量一次,resize 复用
        pop.style.width = '';
        preferred = pop.getBoundingClientRect().width / scale;
      }
      pop.style.width = `${clampedPopupWidth(preferred, (boundsRight - boundsLeft) / scale)}px`;
      pop.style.transform = '';
      const r = pop.getBoundingClientRect();
      const shift = clampedPopupShift(r.left, r.right, boundsLeft, boundsRight);
      if (shift !== 0) pop.style.transform = `translateX(${Math.round(shift / scale)}px)`;
    };
    clamp();
    window.addEventListener('resize', clamp);
    const bound = pop.closest<HTMLElement>('.sx-main, .sx-schedules-layer');
    const ro = bound !== null && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => clamp()) : null;
    if (bound !== null) ro?.observe(bound);
    return () => {
      window.removeEventListener('resize', clamp);
      ro?.disconnect();
    };
  }, [open, ref]);
}
