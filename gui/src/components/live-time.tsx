import { useEffect, useState } from 'react';
import { t } from '../i18n';

/**
 * 会话行右侧计时文案：生命周期事件（开始/结束/暂停/失败）时刻显示「刚刚」，
 * 之后运行中/空闲态按事件时间累计计时（<1分 按秒、<1时 按分、<1天 按时、否则按天）。
 * 纯函数单测直测；LiveTime 负责到显示变更边界再触发一次渲染（不到边界不重渲）。
 */
export function liveElapsed(ts: number, now: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diff = Math.max(0, now - ts);
  if (diff < 1_000) return t('now', '刚刚');
  if (diff < 60_000) {
    const s = Math.floor(diff / 1_000);
    return t(`${s}s`, `${s}秒`);
  }
  if (diff < 3_600_000) {
    const m = Math.floor(diff / 60_000);
    return t(`${m}m`, `${m}分钟`);
  }
  if (diff < 86_400_000) {
    const h = Math.floor(diff / 3_600_000);
    return t(`${h}h`, `${h}小时`);
  }
  const d = Math.floor(diff / 86_400_000);
  return t(`${d}d`, `${d}天`);
}

/** 表格/列表行时间格：只在文案跨秒/跨分/跨时/跨天时更新自身，不牵动整张列表 */
export function LiveTime({ ts }: { ts: number }): JSX.Element {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const schedule = (at: number): void => {
      if (!alive) return;
      const diff = Math.max(0, at - ts);
      const boundary = diff < 60_000 ? 1_000 : diff < 3_600_000 ? 60_000 : diff < 86_400_000 ? 3_600_000 : 86_400_000;
      const delay = Math.max(50, boundary - (diff % boundary));
      timer = window.setTimeout(() => {
        if (!alive) return;
        const next = Date.now();
        setNow(next);
        schedule(next);
      }, delay);
    };
    const start = Date.now();
    setNow(start);
    schedule(start);
    return () => {
      alive = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [ts]);
  return <>{liveElapsed(ts, now)}</>;
}
