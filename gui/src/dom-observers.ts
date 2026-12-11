/**
 * Global lightweight DOM layout observers (4A-1):
 * 1) Popover viewport/panel clamping without full-document scans on streaming chat mutations.
 * 2) `.sx-composer-foot` pills-tight auto-collapse scoped per foot with probe-lock and
 *    overflow-width caching so collapsed feet never trigger a 60fps clone+reflow loop.
 */

const POP_SELECTOR = '.sx-menu-pop, .pill-pop, .proj-pop';
const PANEL_SELECTOR = '.sx-main, .sx-sidebar';
const FOOT_SELECTOR = '.sx-composer-foot';

function nodeMatchesOrContains(node: Node, selector: string): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as Element;
  if (el.matches(selector)) return true;
  return el.childElementCount > 0 && el.querySelector(selector) !== null;
}

function clampPop(el: Element): void {
  const h = el as HTMLElement;
  h.style.translate = '';
  const b = h.getBoundingClientRect();
  if (b.width === 0 && b.height === 0) return;
  const panel = h.closest(PANEL_SELECTOR)?.getBoundingClientRect();
  let left = 4;
  let right = window.innerWidth - 4;
  if (panel !== undefined) {
    left = Math.max(left, panel.left + 4);
    right = Math.min(right, panel.right - 4);
  }
  let dx = 0;
  if (b.right > right) dx = right - b.right;
  if (b.left + dx < left) dx = left - b.left;
  h.style.translate = dx !== 0 ? `${Math.round(dx)}px 0` : '';
}

export function initPopClampObserver(root: Element = document.body): () => void {
  const observedPanels = new WeakSet<Element>();
  let rafId = 0;
  let needClamp = false;

  const flushClamp = (): void => {
    rafId = 0;
    if (!needClamp) return;
    needClamp = false;
    document.querySelectorAll(POP_SELECTOR).forEach(clampPop);
  };

  const scheduleClamp = (): void => {
    needClamp = true;
    if (rafId !== 0) return;
    rafId = requestAnimationFrame(flushClamp);
  };

  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
        if (document.querySelector(POP_SELECTOR) !== null) scheduleClamp();
      })
    : null;

  const observePanel = (el: Element): void => {
    if (ro === null || observedPanels.has(el)) return;
    observedPanels.add(el);
    ro.observe(el);
  };

  if (ro !== null) {
    ro.observe(document.documentElement);
    root.querySelectorAll(PANEL_SELECTOR).forEach(observePanel);
  }

  const mo = new MutationObserver((records) => {
    let sawPop = false;
    for (const rec of records) {
      for (const added of rec.addedNodes) {
        if (added.nodeType !== Node.ELEMENT_NODE) continue;
        const el = added as Element;
        if (!sawPop && nodeMatchesOrContains(el, POP_SELECTOR)) sawPop = true;
        if (el.matches(PANEL_SELECTOR)) observePanel(el);
        else if (el.childElementCount > 0) {
          const panels = el.querySelectorAll(PANEL_SELECTOR);
          if (panels.length > 0) panels.forEach(observePanel);
        }
      }
    }
    if (sawPop) scheduleClamp();
  });

  mo.observe(root, { childList: true, subtree: true });
  window.addEventListener('resize', scheduleClamp);
  if (root.querySelector(POP_SELECTOR) !== null) scheduleClamp();

  return () => {
    mo.disconnect();
    ro?.disconnect();
    window.removeEventListener('resize', scheduleClamp);
    if (rafId !== 0) cancelAnimationFrame(rafId);
  };
}

interface FootState {
  lastToggle: number;
  lastOverflowWidth: number;
  probeLocked: boolean;
  localMo: MutationObserver;
}

export function initPillsTightObserver(
  root: Element = document.body,
  opts?: { cooldownMs?: number; onMeasureClone?: () => void },
): () => void {
  const cooldownMs = opts?.cooldownMs ?? 400;
  const states = new WeakMap<HTMLElement, FootState>();
  const pendingFeet = new Set<HTMLElement>();
  let rafId = 0;

  const expandedOverflows = (el: HTMLElement, st: FootState): boolean => {
    st.probeLocked = true;
    st.localMo.disconnect();
    opts?.onMeasureClone?.();
    try {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.classList.remove('pills-tight');
      clone.setAttribute('aria-hidden', 'true');
      clone.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:max-content;left:0;top:0;';
      el.parentElement?.appendChild(clone);
      const w = clone.scrollWidth;
      clone.remove();
      return w > el.clientWidth + 1;
    } finally {
      queueMicrotask(() => {
        st.probeLocked = false;
        if (el.isConnected) {
          st.localMo.observe(el, { childList: true, subtree: true, characterData: true });
        }
      });
    }
  };

  const judge = (el: HTMLElement): void => {
    const st = states.get(el);
    if (st === undefined || st.probeLocked || !el.isConnected) return;
    const lbl = el.querySelector<HTMLElement>('.model-pill .pill-label');
    const lblClipped = lbl !== null && lbl.scrollWidth > lbl.clientWidth + 1;
    const over = el.scrollWidth - el.clientWidth;
    const tight = el.classList.contains('pills-tight');
    const now = Date.now();
    if (!tight && (over > 1 || lblClipped)) {
      el.classList.add('pills-tight');
      st.lastToggle = now;
      st.lastOverflowWidth = el.clientWidth;
      return;
    }
    if (!tight || over > 1 || lblClipped) return;
    if (now - st.lastToggle <= cooldownMs) return;
    if (el.clientWidth <= st.lastOverflowWidth) return;
    if (expandedOverflows(el, st)) {
      st.lastOverflowWidth = el.clientWidth;
      st.lastToggle = now;
    } else {
      el.classList.remove('pills-tight');
      st.lastOverflowWidth = -1;
      st.lastToggle = now;
    }
  };

  const scheduleJudge = (foot: HTMLElement): void => {
    pendingFeet.add(foot);
    if (rafId !== 0) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const batch = [...pendingFeet];
      pendingFeet.clear();
      for (const f of batch) judge(f);
    });
  };

  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver((entries) => {
        for (const entry of entries) scheduleJudge(entry.target as HTMLElement);
      })
    : null;

  const attachFoot = (foot: HTMLElement): void => {
    if (states.has(foot)) return;
    const localMo = new MutationObserver(() => {
      const st = states.get(foot);
      if (st === undefined || st.probeLocked) return;
      st.lastOverflowWidth = -1;
      scheduleJudge(foot);
    });
    const st: FootState = {
      lastToggle: 0,
      lastOverflowWidth: -1,
      probeLocked: false,
      localMo,
    };
    states.set(foot, st);
    ro?.observe(foot);
    localMo.observe(foot, { childList: true, subtree: true, characterData: true });
    judge(foot);
  };

  root.querySelectorAll<HTMLElement>(FOOT_SELECTOR).forEach(attachFoot);

  // Only watch for newly mounted `.sx-composer-foot` nodes (no characterData on document.body)
  const mountMo = new MutationObserver((records) => {
    for (const rec of records) {
      for (const added of rec.addedNodes) {
        if (added.nodeType !== Node.ELEMENT_NODE) continue;
        const el = added as HTMLElement;
        if (el.matches(FOOT_SELECTOR)) attachFoot(el);
        else if (el.childElementCount > 0) {
          const found = el.querySelectorAll<HTMLElement>(FOOT_SELECTOR);
          if (found.length > 0) found.forEach(attachFoot);
        }
      }
    }
  });
  mountMo.observe(root, { childList: true, subtree: true });

  return () => {
    mountMo.disconnect();
    ro?.disconnect();
    if (rafId !== 0) cancelAnimationFrame(rafId);
    root.querySelectorAll<HTMLElement>(FOOT_SELECTOR).forEach((f) => states.get(f)?.localMo.disconnect());
  };
}
