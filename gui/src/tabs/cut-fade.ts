/** 页签标题截断隐现打点：溢出才挂 data-cut，并按实际溢出量收窄 --cut-fade（窄页签上限 6px，
 *  宽会话名保留 12px 缺省）——避免固定 12px mask 把仅轻微截断的末字整字吃光。 */
export const TAB_CUT_FADE_MAX = 6;

export function markTitleCut(el: HTMLElement, maxFade = 12): void {
  const overflow = el.scrollWidth - el.clientWidth;
  if (overflow > 1) {
    el.setAttribute('data-cut', '');
    const fade = Math.min(maxFade, Math.max(2, Math.ceil(overflow) + 1));
    el.style.setProperty('--cut-fade', `${fade}px`);
  } else {
    el.removeAttribute('data-cut');
    el.style.removeProperty('--cut-fade');
  }
}
