/**
 * 全局弹窗退场动效（单点）：打开态由 modal-motion.css 的入场 keyframe 承担；关闭态各弹窗组件
 * 仍按原位条件卸载，DOM 节点消失后无法再跑退出过渡——本模块以 MutationObserver 捕获被卸载的
 * 弹窗根（.modal-overlay / .sx-editor-modal-backdrop），克隆一层不可交互的视觉残影挂到 body
 * 淡出 150ms 后移除。输入/滚动位置随克隆复制，残影与原弹窗视觉一致；测试环境不安装（零时序干扰）。
 */

const MODAL_ROOT_SELECTOR = '.modal-overlay, .sx-editor-modal-backdrop';
const GHOST_CLASS = 'sx-modal-ghost';
const EXIT_FALLBACK_MS = 220;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function copyFieldState(src: HTMLElement, dst: HTMLElement): void {
  const from = [...src.querySelectorAll<Field>('input, textarea, select')];
  const to = [...dst.querySelectorAll<Field>('input, textarea, select')];
  const n = Math.min(from.length, to.length);
  for (let i = 0; i < n; i += 1) {
    const a = from[i]!;
    const b = to[i]!;
    if (a instanceof HTMLInputElement && b instanceof HTMLInputElement) {
      if (a.type === 'checkbox' || a.type === 'radio') b.checked = a.checked;
    }
    try {
      b.value = a.value;
    } catch {
      /* file 等只读 value 字段跳过 */
    }
  }
  const srcAll = src.querySelectorAll<HTMLElement>('*');
  const dstAll = dst.querySelectorAll<HTMLElement>('*');
  const m = Math.min(srcAll.length, dstAll.length);
  for (let i = 0; i < m; i += 1) {
    const a = srcAll[i]!;
    const b = dstAll[i]!;
    if (a.scrollTop !== 0) b.scrollTop = a.scrollTop;
    if (a.scrollLeft !== 0) b.scrollLeft = a.scrollLeft;
  }
}

function spawnGhost(el: HTMLElement): void {
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.classList.add(GHOST_CLASS);
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.style.pointerEvents = 'none';
  const z = getComputedStyle(el).zIndex;
  if (z !== '' && z !== 'auto') ghost.style.zIndex = z;
  copyFieldState(el, ghost);
  document.body.appendChild(ghost);
  copyFieldState(el, ghost); // 入树后 textarea/select 的 value 属性方可稳定生效
  let removed = false;
  const done = (): void => {
    if (removed) return;
    removed = true;
    ghost.remove();
  };
  ghost.addEventListener('animationend', done, { once: true });
  window.setTimeout(done, EXIT_FALLBACK_MS);
}

function modalRootsIn(node: Node): HTMLElement[] {
  if (!(node instanceof HTMLElement)) return [];
  if (node.classList.contains(GHOST_CLASS)) return []; // 残影退场移除不再续生残影(防递归循环)
  if (node.matches(MODAL_ROOT_SELECTOR)) return [node];
  return [...node.querySelectorAll<HTMLElement>(MODAL_ROOT_SELECTOR)].filter((el) => !el.classList.contains(GHOST_CLASS));
}

export function installModalMotion(): void {
  if ((import.meta as { env?: { MODE?: string } }).env?.MODE === 'test') return;
  if (typeof MutationObserver === 'undefined' || document.body === null) return;
  const observer = new MutationObserver((records) => {
    for (const rec of records) {
      for (const node of rec.removedNodes) {
        for (const root of modalRootsIn(node)) {
          if (root.isConnected) continue;
          spawnGhost(root);
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
