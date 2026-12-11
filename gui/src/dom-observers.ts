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

  /** 终端入口让位档（2026-12-11 用户裁定「阈值太高，还有这么长距离就隐藏终端」）：不再跟
   *  pills-tight（收紧即藏）也不按视口断点（CSS media 已撤）——紧收后**名字仍被裁/行仍溢出**
   *  才挂 pills-compact 收终端钮（空间让位顺序：收左侧标签 → 藏终端 → 不得已才截名字）；
   *  恢复要真实富余（名字不裁且底栏富余 ≥40，终端钮+间距 ~38）——防在阈值边缘反复闪 */
  /** 名字渐隐档（2026-12-11 用户实测「明明够宽还隐藏部分」）：只给**真被裁**（超出 >2px，缩放
   *  取整余量除外）的名字挂 pills-name-clip——够宽时完整显示，不做整段 14px 渐隐 */
  const applyNameClip = (el: HTMLElement, lbl: HTMLElement | null): void => {
    const clipped = lbl !== null && lbl.scrollWidth > lbl.clientWidth + 2;
    if (clipped) el.classList.add('pills-name-clip');
    else el.classList.remove('pills-name-clip');
  };

  const applyCompact = (el: HTMLElement, need: boolean): void => {
    const compact = el.classList.contains('pills-compact');
    if (!compact) {
      if (need && el.querySelector('.terminal-dock-entry') !== null) el.classList.add('pills-compact');
      return;
    }
    if (need) return;
    const left = el.querySelector<HTMLElement>('.sx-composer-foot-left');
    const right = el.querySelector<HTMLElement>('.sx-composer-foot-right');
    const free = el.clientWidth - (left?.clientWidth ?? 0) - (right?.clientWidth ?? 0);
    if (free >= 40) el.classList.remove('pills-compact');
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
      // 终端档按**收紧后**实测再判（2026-12-11 用户实测「还有这么长距离就隐藏终端」）：
      // 模式标签收起后名字往往已放得下，此时终端应留下——首拍先量再决定，不按收紧前状态误藏
      const lbl2 = el.querySelector<HTMLElement>('.model-pill .pill-label');
      const need2 = (lbl2 !== null && lbl2.scrollWidth > lbl2.clientWidth + 1) || el.scrollWidth - el.clientWidth > 1;
      applyCompact(el, need2);
      applyNameClip(el, lbl2);
      return;
    }
    if (!tight) {
      el.classList.remove('pills-compact'); // 回正常态：终端/渐隐档一并复位
      el.classList.remove('pills-name-clip');
      return;
    }
    applyCompact(el, over > 1 || lblClipped);
    applyNameClip(el, lbl);
    if (over > 1 || lblClipped) return;
    if (now - st.lastToggle <= cooldownMs) return;
    if (el.clientWidth <= st.lastOverflowWidth) return;
    if (expandedOverflows(el, st)) {
      st.lastOverflowWidth = el.clientWidth;
      st.lastToggle = now;
    } else {
      el.classList.remove('pills-tight');
      el.classList.remove('pills-compact');
      el.classList.remove('pills-name-clip');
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
