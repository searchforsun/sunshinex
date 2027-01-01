/** 可滚容器上下缘渐隐判定（纯函数）：仅当内容真可纵向滚动时启用；
 *  顶部渐隐在滚离顶部才出现，底部渐隐在未到底时出现（到顶/到底立即隐藏）。
 *  左栏滚动区/工具·思考展开内滚/对话底部输入框上侧共用同一判据。 */
export interface ScrollFadeState {
  readonly top: boolean;
  readonly bottom: boolean;
}

export function scrollFadeOf(el: { scrollTop: number; clientHeight: number; scrollHeight: number }): ScrollFadeState {
  if (el.scrollHeight <= el.clientHeight + 1) return { top: false, bottom: false };
  return {
    top: el.scrollTop > 1,
    bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 1,
  };
}

/** 把渐隐态落到滚动容器 data-fade-top / data-fade-bottom（CSS mask-image 单点消费） */
export function applyScrollFade(el: HTMLElement): void {
  const fade = scrollFadeOf(el);
  el.toggleAttribute('data-fade-top', fade.top);
  el.toggleAttribute('data-fade-bottom', fade.bottom);
}
