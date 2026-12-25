import { ipcRenderer } from 'electron';

/**
 * computer-use 桌面悬浮窗 preload：只做气泡文案与渐入渐出（无 Node/网络暴露面）。
 * 主进程在 did-finish-load 后及每次状态更新发 overlay:state；DOM 就绪后到达，写文本节点 +
 * 重放气泡切换动画；active=true 加 .shown 触发 CSS 渐入（双 rAF 保证首帧从隐藏态起过渡），
 * active=false 撤 .shown 触发渐出（主进程延迟 FADE_OUT_MS 后隐藏窗口）。
 */
interface OverlayPayload {
  readonly active?: boolean;
  readonly action?: string;
  readonly theme?: 'light' | 'dark';
}

let activeNow = false;

function applyState(state: OverlayPayload | undefined): void {
  if (state?.theme === 'light' || state?.theme === 'dark') {
    document.documentElement.dataset.theme = state.theme;
  }
  const hud = document.querySelector<HTMLElement>('.hud');
  const text = document.getElementById('action');
  const bubble = document.getElementById('bubble');
  const active = state?.active === true;
  activeNow = active;
  if (active) {
    if (text !== null && bubble !== null) {
      const next = typeof state?.action === 'string' ? state.action : '';
      if (next !== '' && text.textContent !== next) {
        text.textContent = next;
        bubble.classList.remove('swap');
        void bubble.offsetWidth; // 重排一口保证动画重放（动作切换时气泡轻弹）
        bubble.classList.add('swap');
      }
    }
    if (hud !== null && !hud.classList.contains('shown')) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (activeNow) hud.classList.add('shown');
        });
      });
    }
  } else if (hud !== null) {
    hud.classList.remove('shown');
  }
}

ipcRenderer.on('overlay:state', (_event, state: OverlayPayload | undefined) => {
  applyState(state);
});
