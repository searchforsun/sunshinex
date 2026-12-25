import * as path from 'node:path';
import { BrowserWindow, screen } from 'electron';
import { overlayHtml, type ComputerUseOverlayState, type OverlayTheme } from './lib/computer-use-overlay';

/** computer-use 桌面悬浮窗宿主（Windows 最上层顶部居中）：透明无边框、可穿透点击、不抢焦点、
 * 不进任务栏；首次有控制动作才惰性创建，空闲隐藏复用。内容=产品动态图标 + 动作气泡。 */
export interface ComputerUseOverlay {
  update(state: ComputerUseOverlayState): void;
  /** 随应用明暗主题切换气泡/光晕/阴影（亮/暗 CSS 变量） */
  setTheme(theme: OverlayTheme): void;
  dispose(): void;
}

const OVERLAY_WIDTH = 500;
const OVERLAY_HEIGHT = 184;
const TOP_OFFSET = 8;
/** 渐出兜底（略大于 CSS 220ms/260ms 过渡）：渐出结束后再隐藏透明窗口 */
const FADE_OUT_MS = 280;

export function createComputerUseOverlay(initialTheme: OverlayTheme = 'dark'): ComputerUseOverlay {
  let theme: OverlayTheme = initialTheme;
  let win: BrowserWindow | undefined;
  let loaded = false;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let current: ComputerUseOverlayState = { active: false, action: '' };

  const cancelHide = (): void => {
    if (hideTimer === null) return;
    clearTimeout(hideTimer);
    hideTimer = null;
  };

  const sendState = (): void => {
    if (win === undefined || win.isDestroyed() || !loaded) return;
    try {
      win.webContents.send('overlay:state', { ...current, theme });
    } catch {
      /* 窗口收口竞态忽略 */
    }
  };

  /** 顶部居中落位（主显示器工作区）：多屏/缩放取 DIP workArea，宽度不足时收窄不越界 */
  const place = (w: BrowserWindow): void => {
    const wa = screen.getPrimaryDisplay().workArea;
    const width = Math.max(240, Math.min(OVERLAY_WIDTH, wa.width));
    const x = Math.round(wa.x + (wa.width - width) / 2);
    const y = Math.round(wa.y + TOP_OFFSET);
    w.setBounds({ x, y, width, height: OVERLAY_HEIGHT }, false);
  };

  const show = (): void => {
    if (win === undefined || win.isDestroyed()) return;
    place(win);
    try {
      win.setAlwaysOnTop(true, 'screen-saver');
    } catch {
      /* 平台不支持层级名时沿用缺省 topmost */
    }
    win.showInactive();
  };

  const ensure = (): BrowserWindow => {
    if (win !== undefined && !win.isDestroyed()) return win;
    loaded = false;
    const w = new BrowserWindow({
      width: OVERLAY_WIDTH,
      height: OVERLAY_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: path.join(__dirname, 'overlay-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
        devTools: false,
      },
    });
    win = w;
    w.setMenu(null);
    try {
      w.setIgnoreMouseEvents(true);
    } catch {
      /* 尽力：点击穿透失败不阻指示器显示 */
    }
    try {
      w.setAlwaysOnTop(true, 'screen-saver');
    } catch {
      /* 尽力 */
    }
    w.webContents.once('did-finish-load', () => {
      if (win !== w || w.isDestroyed()) return;
      loaded = true;
      sendState();
      if (current.active) show();
    });
    void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(overlayHtml())}`).catch((err) => {
      console.error('[shell] computer-use overlay load failed:', err);
    });
    return w;
  };

  const update = (state: ComputerUseOverlayState): void => {
    current = state;
    if (!state.active) {
      if (win === undefined || win.isDestroyed() || !loaded) return;
      sendState(); // 先撤 .shown 触发渐出；延迟后再真正隐藏透明窗
      if (win.isVisible() && hideTimer === null) {
        hideTimer = setTimeout(() => {
          hideTimer = null;
          if (!current.active && win !== undefined && !win.isDestroyed() && win.isVisible()) win.hide();
        }, FADE_OUT_MS);
      }
      return;
    }
    cancelHide();
    const w = ensure();
    if (!loaded) return; // 首帧载入由 did-finish-load 收口（发状态 + show）
    sendState();
    if (!w.isVisible()) show();
    else place(w);
  };

  const setTheme = (next: OverlayTheme): void => {
    if (next === theme) return;
    theme = next;
    if (win !== undefined && !win.isDestroyed() && loaded) sendState();
  };

  const dispose = (): void => {
    cancelHide();
    const w = win;
    win = undefined;
    loaded = false;
    if (w !== undefined && !w.isDestroyed()) {
      try {
        w.destroy();
      } catch {
        /* 退出竞态忽略 */
      }
    }
  };

  return { update, setTheme, dispose };
}
