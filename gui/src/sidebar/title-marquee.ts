/**
 * 侧栏截断会话标题悬停跑马灯(2026-12-22 用户裁定):
 * hover 停留 1s 后开始,按固定像素速度匀速向左滚完溢出量(一圈)→ 瞬时归位 → 停 1s →
 * 再匀速滚一圈,循环直到移开;移开/点击/拖拽即撤掉内联过渡与位移,由基础 CSS transition 归位。
 * 滚动时长 = 溢出距离 / 固定速度(非固定时长),长短标题速度一致=音乐软件跑马灯观感。
 */

/** 匀速滚动速度(px/s):时长由溢出距离决定,不写死每圈秒数 */
export const TITLE_MARQUEE_SPEED_PX_PER_S = 40;
/** 首圈开始前的 hover 停留 */
export const TITLE_MARQUEE_DELAY_MS = 1000;
/** 每滚完一圈回到原位后的停驻 */
export const TITLE_MARQUEE_PAUSE_MS = 1000;

/** 溢出距离:优先取 markSideCut 实测落的 --cut-overflow,缺省回退 DOM 实测 */
export function titleOverflowOf(summary: HTMLElement): number {
  const raw = summary.style.getPropertyValue('--cut-overflow').trim();
  const inline = Number.parseFloat(raw);
  if (Number.isFinite(inline) && inline > 1) return inline;
  return Math.max(0, summary.scrollWidth - summary.clientWidth);
}

/** 启动跑马灯循环;返回停止器(清定时器并清空内联样式=回到原位) */
export function startTitleMarquee(summary: HTMLElement, inner: HTMLElement): () => void {
  const overflow = titleOverflowOf(summary);
  if (overflow <= 1) return () => {};
  const scrollMs = Math.max(1, Math.round((overflow / TITLE_MARQUEE_SPEED_PX_PER_S) * 1000));
  let timer: number | undefined;
  let stopped = false;

  const snapHome = (): void => {
    inner.style.transition = 'none';
    inner.style.transform = 'translateX(0)';
  };
  const runPass = (): void => {
    if (stopped) return;
    inner.style.transition = `transform ${scrollMs}ms linear`;
    inner.style.transform = `translateX(-${overflow}px)`;
    timer = window.setTimeout(() => {
      if (stopped) return;
      snapHome();
      timer = window.setTimeout(runPass, TITLE_MARQUEE_PAUSE_MS);
    }, scrollMs);
  };

  timer = window.setTimeout(runPass, TITLE_MARQUEE_DELAY_MS);
  return () => {
    stopped = true;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    inner.style.transition = '';
    inner.style.transform = '';
  };
}
