import { useCallback, useEffect, useRef } from 'react';
import { applyScrollFade } from './scroll-fade';

/** 滚动边缘渐隐挂载点（callback ref，可同 ref 对象合并使用）：
 *  挂载即算一次；scroll 实时重算；ResizeObserver 盯容器尺寸；MutationObserver 盯内容增减/文本更新
 *  （流式思考增长、工具结果到位都能刷新 data-fade-top/bottom）。 */
export function useScrollFadeRef<T extends HTMLElement = HTMLElement>(): (el: T | null) => void {
  const cleanupRef = useRef<(() => void) | null>(null);
  const bind = useCallback((el: T | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (el === null) return;
    let raf = 0;
    const sync = (): void => applyScrollFade(el);
    const schedule = (): void => {
      if (raf !== 0) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        sync();
      });
    };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    el.addEventListener('transitionend', schedule, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    ro?.observe(el);
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null;
    mo?.observe(el, { childList: true, subtree: true, characterData: true });
    cleanupRef.current = () => {
      el.removeEventListener('scroll', sync);
      el.removeEventListener('transitionend', schedule);
      ro?.disconnect();
      mo?.disconnect();
      if (raf !== 0) cancelAnimationFrame(raf);
    };
  }, []);
  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    },
    [],
  );
  return bind;
}
