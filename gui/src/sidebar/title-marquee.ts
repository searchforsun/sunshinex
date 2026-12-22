/**
 * 侧栏截断会话标题悬停跑马灯(2026-12-22 用户裁定):
 * hover 停留 1s 后开始,标题按「环」处理——末尾与下一个标题开头之间留固定字符间距(gap=2em),
 * 以固定像素速度匀速向左走完一整圈(标题整宽+gap)回到原位 → 停 1s → 再走一圈,循环到移开。
 * 滚动时长 = 一圈距离 / 固定速度(不写死秒数);移开/点击/拖拽/卸载即撤副本并归位。
 *
 * 环形副本用 CSS `::after { content: attr(data-marquee-copy) }` 承载(app.css 单点):
 * 不往 React 管理的 DOM 里塞重复文本(避免污染 scrollWidth 测量/文本查询与读屏),副本间距
 * 由 --cut-marquee-gap 驱动,与控制器计算的整圈距离同源。
 */

/** 匀速滚动速度(px/s):时长由环形距离决定,不写死每圈秒数 */
export const TITLE_MARQUEE_SPEED_PX_PER_S = 40;
/** 首圈开始前的 hover 停留 */
export const TITLE_MARQUEE_DELAY_MS = 1000;
/** 每走完一圈回到原位后的停驻 */
export const TITLE_MARQUEE_PAUSE_MS = 1000;
/** 标题末尾与下一个标题开头之间的间距(字符距离:2em) */
export const TITLE_MARQUEE_GAP_EM = 2;

/** 溢出距离:优先取 markSideCut 实测落的 --cut-overflow,缺省回退 DOM 实测 */
export function titleOverflowOf(summary: HTMLElement): number {
  const raw = summary.style.getPropertyValue('--cut-overflow').trim();
  const inline = Number.parseFloat(raw);
  if (Number.isFinite(inline) && inline > 1) return inline;
  return Math.max(0, summary.scrollWidth - summary.clientWidth);
}

/** 标题整宽(环形一圈的文本段):真实布局取 scrollWidth;无布局环境按 clientWidth+溢出量/溢出量回落 */
function titleWidthOf(summary: HTMLElement, overflow: number): number {
  const measured = summary.scrollWidth;
  const client = summary.clientWidth;
  if (measured - client > 1) return measured;
  if (client > 0) return client + overflow;
  return measured > 0 ? measured : overflow;
}

/** 收尾字符间距(px):按当前字体尺寸的 2em */
export function titleGapOf(summary: HTMLElement): number {
  let fontSize = 14;
  try {
    const v = Number.parseFloat(getComputedStyle(summary).fontSize);
    if (Number.isFinite(v) && v > 0) fontSize = v;
  } catch {
    /* 非浏览器环境守卫:回落 14px */
  }
  return Math.round(fontSize * TITLE_MARQUEE_GAP_EM);
}

/** 启动跑马灯循环;返回停止器(清定时器/环形副本/内联样式=回到原位) */
export function startTitleMarquee(summary: HTMLElement, inner: HTMLElement): () => void {
  const overflow = titleOverflowOf(summary);
  if (overflow <= 1) return () => {};
  const gap = titleGapOf(summary);
  const lap = titleWidthOf(summary, overflow) + gap;
  const scrollMs = Math.max(1, Math.round((lap / TITLE_MARQUEE_SPEED_PX_PER_S) * 1000));
  const copyText = inner.textContent ?? '';
  let timer: number | undefined;
  let stopped = false;
  let prepared = false;

  const prepareRing = (): void => {
    if (prepared) return;
    prepared = true;
    inner.setAttribute('data-marquee-copy', copyText);
    inner.style.setProperty('--cut-marquee-gap', `${gap}px`);
  };
  const snapHome = (): void => {
    inner.style.transition = 'none';
    inner.style.transform = 'translateX(0)';
  };
  const runPass = (): void => {
    if (stopped) return;
    prepareRing();
    inner.style.transition = `transform ${scrollMs}ms linear`;
    inner.style.transform = `translateX(-${lap}px)`;
    timer = window.setTimeout(() => {
      if (stopped) return;
      // 一整圈后副本恰好落在原位(与原帧一致):复位到 0 停 1s,再走下一圈
      snapHome();
      timer = window.setTimeout(runPass, TITLE_MARQUEE_PAUSE_MS);
    }, scrollMs);
  };

  timer = window.setTimeout(runPass, TITLE_MARQUEE_DELAY_MS);
  return () => {
    stopped = true;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    inner.removeAttribute('data-marquee-copy');
    inner.style.removeProperty('--cut-marquee-gap');
    inner.style.transition = '';
    inner.style.transform = '';
  };
}
