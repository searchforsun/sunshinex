/**
 * 触摸模式（手机/触控）hover 冲突抑制单点（用户反馈 2026-12-01）：
 * 手机触摸模式下点击会同时触发合成 mouseover 与 click，导致 hover 气泡盖住刚弹出的菜单/弹窗或
 * 在跳转后残留；桌面端鼠标浏览器则保持完整 hover 体验。
 * - isTouchMode()：结合最近一次指针类型（支持触控本鼠标/手指实时切换）与 `(hover: none) and (pointer: coarse)` 媒体查询。
 * - isInteractiveTipTarget(el)：凡自身或祖先属于按钮/链接/表单控件/菜单项/会话行/工作区头等带点击行为的元素即判交互控件。
 * - shouldShowTooltip(el)：桌面端恒 true；触摸模式下仅对纯 hover 信息元素（无点击弹窗/跳转，如会话名称 span.chat-title）返回 true。
 */

let lastPointerType: string | null = null;
let listenersInstalled = false;

export function installTouchModeTracker(): void {
  if (listenersInstalled || typeof document === 'undefined') return;
  listenersInstalled = true;
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (typeof e.pointerType === 'string' && e.pointerType !== '') {
        lastPointerType = e.pointerType;
      }
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    'pointermove',
    (e) => {
      // 触控本切回鼠标移动时立即恢复桌面 hover
      if (e.pointerType === 'mouse') lastPointerType = 'mouse';
    },
    { capture: true, passive: true },
  );
}

/** 当前是否处于触摸模式（非桌面鼠标浏览器） */
export function isTouchMode(): boolean {
  installTouchModeTracker();
  if (lastPointerType === 'touch') return true;
  if (lastPointerType === 'mouse') return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  }
  return false;
}

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'a[role="button"]',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="tab"]',
  '[role="link"]',
  '[role="switch"]',
  '[aria-haspopup]',
  '[aria-expanded]',
  '.sx-session-row',
  '.sx-ws-head',
].join(', ');

/** 判定元素是否附着在可点击弹窗/跳转控件上（触摸模式下抑制其 hover 提示，避免与点击结果冲突） */
export function isInteractiveTipTarget(el: Element): boolean {
  return el.closest(INTERACTIVE_SELECTOR) !== null;
}

/** 是否允许展示全局 data-tip 悬浮提示：桌面鼠标恒显；触摸模式仅纯展示信息（如会话名称）可显 */
export function shouldShowTooltip(anchor: Element): boolean {
  if (!isTouchMode()) return true;
  return !isInteractiveTipTarget(anchor);
}

/** 测试用状态复位（不对外导出给业务代码消费） */
export function _setPointerTypeForTest(type: string | null): void {
  lastPointerType = type;
}
