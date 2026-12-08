import { useEffect } from 'react';

/** 弹层外点收单点（D62 批D 收敛——model/mode/proj/plus 四 effect 同形四份）：open 期间监听 document
 *  mousedown，点击落在弹层面板（panelSel）、锚钮（anchorSel）或行菜单 portal（.sx-session-row-pop,
 *  2026-12-08 用户实测「通道里点编辑/删除无法弹出弹窗」根修——弹层内嵌行菜单点选时 mousedown 落
 *  body 级 portal,先于 click 卸载弹层吞掉 onSelect)之外即收。close 经参注入（setter 直传）。 */
export function usePopOutsideClose(open: boolean, panelSel: string, anchorSel: string, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (e.target instanceof Element && e.target.closest(panelSel) === null && e.target.closest(anchorSel) === null && e.target.closest('.sx-session-row-pop') === null) {
        close();
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- close=setXxx(false) 形 setter 直传,语义恒定
  }, [open, panelSel, anchorSel]);
}
