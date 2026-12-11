import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { MAIN_MIN_WIDTH } from './thread-width';
import { MIN_TAB_WIDTH } from './tabs/tab-state';
import { zoomScale } from './ui-zoom';

/** G12 左栏宽度偏好键（theme/ui-zoom 同族面私有持久化）。
 *  MIN 与 .sx-menu CSS min-width 240 同值:状态与 CSS 下限分叉会让视口护栏少算渲染宽
 *  (曾漏 20px 越视口)。G14.2xx 用户裁定:最大宽退役——三栏均只留最小宽钳制 */
const MENU_WIDTH_KEY = 'sunshinex.menuWidth';
const MENU_WIDTH_MIN = 240;
const MENU_WIDTH_DEFAULT = 260;

/**
 * G12 左栏宽度可调（D42 自 App.tsx 钩子化）：拖右缘边条改 --menu-w（只钳最小
 * 240），localStorage 持久；SettingsShell 的左栏同为 .sx-menu，随同一变量联动。
 * 停靠态拖宽上界=视口−右栏−主区最小宽（无固定最大宽但不越视口，G14.2xx 用户裁定）；
 * 2026-12-09 用户裁定「浮窗抽屉可随意调宽,有最大最小宽度」：floatMode=true（浮窗抽屉=覆盖层
 * 不占布局宽）上界放宽为 视口−24（留点外关闭边），下限仍 240。
 * 2026-12-10 用户裁定「主对话关闭时用左侧菜单分割线调宽」：mainHidden=true（右栏占满余宽、
 * 本手柄成为唯一分割线）上界=视口−主栏最小宽−侧栏最小宽（右侧区域恒 ≥ 两者最小宽之和）。
 * 起拖基线取当前渲染宽（状态可能滞留护栏外，不取渲染宽则向窄拖先空走死区）+ 起拖定格右栏
 * 占宽（拖拽中三栏不重排，与原渲染闭包同口径）。mouseup 解绑+持久化；卸载兜底解绑。
 *
 * getSidebarOccupied 由宿主按渲染态提供（未渲染=0：欢迎页/折叠/settings 态）。
 */
export function useMenuResize(
  shellRef: RefObject<HTMLDivElement | null>,
  getSidebarOccupied: () => number,
  floatMode: boolean,
  mainHidden = false,
): { menuWidth: number; startMenuResize: (e: ReactMouseEvent<HTMLDivElement>) => void } {
  const [menuWidth, setMenuWidth] = useState<number>(() => {
    // 隐私模式/存储禁用下 localStorage 抛 SecurityError——theme/ui-zoom 同款守卫口径,缺省宽兜底
    try {
      const raw = Number(localStorage.getItem(MENU_WIDTH_KEY));
      return Number.isFinite(raw) && raw >= MENU_WIDTH_MIN ? raw : MENU_WIDTH_DEFAULT;
    } catch {
      return MENU_WIDTH_DEFAULT;
    }
  });
  /** 左栏拖宽在途清理句柄(mouseup 解绑;卸载兜底) */
  const cleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupRef.current?.(), []);

  const startMenuResize = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>): void => {
      e.preventDefault();
      const el = e.currentTarget;
      el.classList.add('active');
      const startX = e.clientX;
      const occupied = getSidebarOccupied();
      // zoom 契约(ui-zoom.ts):innerWidth/clientX 视觉 px,宽度状态本地 px——上界与 delta 同 /zoomScale()
      // 2026-12-09 浮窗抽屉=覆盖层:上界=视口−24(留点外关闭边),不再预留主区最小宽
      // 2026-12-10 主区覆盖态(mainHidden,[|] 收起):右侧栏占满余宽(宽=视口−菜单),本手柄即
      // 唯一可用的分割线——上界改钉「视口 − 主栏最小宽 − 侧栏最小宽」(=右侧区域恒 ≥ 636,
      // 覆盖「主对话+侧栏」两者的最小宽之和,还原主对话时两边都放得下);旧口径拿
      // getSidebarOccupied()(此时已被占满=视口−菜单)算 cap 得负值→菜单被钳成 240 塌缩
      const cap = (): number =>
        floatMode
          ? window.innerWidth / zoomScale() - 24
          : mainHidden
            ? window.innerWidth / zoomScale() - MAIN_MIN_WIDTH - MIN_TAB_WIDTH
            : window.innerWidth / zoomScale() - occupied - MAIN_MIN_WIDTH;
      const startWidth = Math.min(menuWidth, cap());
      // 拖拽期壳类:iframe 指针让位 + 侧栏过渡停用(侧栏宽=视口−菜单,随本拖拽逐帧联动;
      // 若侧栏 width 仍走 200ms 过渡=菜单即时、侧栏缓动追赶=观感「分割线不同步/橡皮筋」)
      shellRef.current?.classList.add('sx-dragging', 'sx-menu-drag');
      let next = startWidth;
      const onMove = (ev: MouseEvent): void => {
        // 同右栏:菜单拖宽至触底即停——停靠=右栏实际占宽计入+主区最小宽;浮窗=视口−24 覆盖帽
        next = Math.max(
          MENU_WIDTH_MIN,
          Math.min(cap(), startWidth + (ev.clientX - startX) / zoomScale()),
        );
        setMenuWidth(next);
      };
      const stop = (): void => {
        el.classList.remove('active');
        shellRef.current?.classList.remove('sx-dragging', 'sx-menu-drag');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', stop);
        cleanupRef.current = null;
        // 持久化失败(隐私模式)仅内存态生效,拖宽不受阻
        try {
          localStorage.setItem(MENU_WIDTH_KEY, String(next));
        } catch { /* 降级静默 */ }
      };
      cleanupRef.current = stop;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', stop);
    },
    [menuWidth, shellRef, getSidebarOccupied, floatMode, mainHidden],
  );

  return { menuWidth, startMenuResize };
}
