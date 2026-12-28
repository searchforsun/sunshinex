import { useEffect, useState } from 'react';
import { Copy, Minus, PanelRight, Square, X } from 'lucide-react';
import { msg } from './i18n';

/** 桌面壳窗控面（D62 批B，自 App.tsx 外提——逐字平移零行为变化）：壳判定/窗控桥/窗控簇/程序化拖拽 */

/** 桌面壳判定:UA 含 Electron 不充分——ZCode 等 Electron 系
 *  浏览器的内嵌页同样命中,致 web 误吃桌面让位(页签条 92px 幽灵簇位,[|] 不贴右缘);
 *  须自家 preload 桥在场才算桌面壳(桥由 contextBridge 注入,先于页面脚本,模块期可判) */
export const IS_SHELL =
  typeof navigator !== 'undefined' &&
  navigator.userAgent.includes('Electron') &&
  typeof window.sunshinexWindow !== 'undefined';

/** 桌面窗控桥(preload 注入;浏览器态无此全局——形态单点声明见 env-global.d.ts Window.sunshinexWindow) */
const winBridge = (): Window['sunshinexWindow'] => (IS_SHELL ? window.sunshinexWindow : undefined);

/** 桌面窗控簇:[|] 侧栏开关(web 贴窗口最右/桌面 −□× 左,同件同尺寸不随收展
 *  变形)+ − □ × 自绘按钮(桌面态)——sx-iconbtn 同款圆角 hover,
 *  撤原生 WCO 方块。−□× 走 preload IPC,关闭=驻留 hide 语义 */
export function WindowControls({
  showSideToggle,
  onToggleRightSidebar,
  groupChat,
}: {
  showSideToggle: boolean;
  onToggleRightSidebar: () => void;
  /** 群聊页：无右侧页签栏，[|] 位不渲染；查询入口在群聊顶栏（⋯ 右侧），
   *  避开顶栏覆盖窗控簇导致的点击不可达。 */
  groupChat?: boolean;
}): JSX.Element {
  const bridge = winBridge();
  const [maximized, setMaximized] = useState(false);
  useEffect(() => bridge?.onMaximizedChange(setMaximized), [bridge]);
  return (
    <div className="sx-wincontrols">
      {groupChat === true ? null : showSideToggle && (
        <button type="button" className="sx-winbtn" aria-label="toggle side panel" data-tip={msg('app.shell.openSidePanel')} onClick={onToggleRightSidebar}>
          <PanelRight size={14} strokeWidth={1.75} />
        </button>
      )}
      {bridge !== undefined && (
        /* 「手机不管开着还是收起都要显示 [|]——开着为了关闭,关闭为了开启」:
           −□× 独立成组(sx-winbtns)——左菜单宽抽屉盖住右上角时只隐这组窗控钮(防残影),
           [|] 恒可见(移动端无桥时簇内只有 [|],旧整簇隐=把一个功能开关一起藏掉) */
        <div className="sx-winbtns">
          <button type="button" className="sx-winbtn" aria-label="minimize window" onClick={() => bridge.minimize()}>
            <Minus size={14} strokeWidth={1.75} />
          </button>
          <button type="button" className="sx-winbtn" aria-label={maximized ? 'restore window' : 'maximize window'} onClick={() => bridge.toggleMaximize()}>
            {maximized ? <Copy size={14} strokeWidth={1.75} /> : <Square size={14} strokeWidth={1.75} />}
          </button>
          <button type="button" className="sx-winbtn" aria-label="close window" onClick={() => bridge.close()}>
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      )}
    </div>
  );
}

/** 拖拽/双击最大化排除面：交互控件与弹窗/浮层——弹窗即使挂在 drag band 内（如顶栏改名弹窗）
 *  也不得触发拖窗或双击最大化 */
export function isWindowDragExcluded(target: Element | null): boolean {
  return (
    target === null ||
    target.closest('button, input, textarea, select, [role="button"], [role="dialog"], [role="menu"], .modal-overlay, .sx-editor-modal-backdrop, .token-gate') !== null
  );
}

/** 窗口程序化拖拽:拖拽面是 [data-drag-band]。按下后光标移动满 4px 才发 drag-start,
 *  纯点击不通知壳(壳侧 setPosition 在无边框窗上会改宽高)。mouseup 发 drag-end。
 *  双击拖拽面切换最大化。按钮、输入和弹层不进入拖拽。 */
export function useWindowDrag(): void {
  useEffect(() => {
    if (!IS_SHELL) return;
    let armed = false;
    let sx = 0;
    let sy = 0;
    const onDown = (e: MouseEvent): void => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement | null;
      if (t === null || isWindowDragExcluded(t)) return;
      if (t.closest('[data-drag-band]') === null) return;
      armed = true;
      sx = e.screenX;
      sy = e.screenY;
    };
    const onMove = (e: MouseEvent): void => {
      if (!armed || e.buttons !== 1) return;
      if (Math.hypot(e.screenX - sx, e.screenY - sy) < 4) return;
      armed = false;
      winBridge()?.dragStart?.();
    };
    const onUp = (): void => {
      armed = false;
      winBridge()?.dragEnd?.();
    };
    const onDbl = (e: MouseEvent): void => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement | null;
      if (t === null || isWindowDragExcluded(t)) return;
      if (t.closest('[data-drag-band]') === null) return;
      winBridge()?.toggleMaximize?.();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    window.addEventListener('dblclick', onDbl, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
      window.removeEventListener('dblclick', onDbl, true);
      winBridge()?.dragEnd?.();
    };
  }, []);
}
