import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initPillsTightObserver, initPopClampObserver } from './dom-observers';

describe('dom-observers (4A-1)', () => {
  let cleanups: Array<() => void> = [];

  beforeEach(() => {
    document.body.innerHTML = '';
    cleanups = [];
  });

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn();
    vi.restoreAllMocks();
  });

  it('does not loop expandedOverflows when pills-tight foot stays narrow during body transcript mutations', async () => {
    const main = document.createElement('div');
    main.className = 'sx-main';
    const chat = document.createElement('div');
    chat.className = 'chat';
    const wrap = document.createElement('div');
    const foot = document.createElement('div');
    foot.className = 'sx-composer-foot';
    foot.innerHTML = '<span class="model-pill"><span class="pill-label">GPT-5</span></span>';
    wrap.appendChild(foot);
    main.appendChild(chat);
    main.appendChild(wrap);
    document.body.appendChild(main);

    // Simulate narrow container (200px) whose expanded content always needs 320px,
    // while collapsed pills-tight fits inside 190px.
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('sx-composer-foot') ? 200 : 80;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains('sx-composer-foot')) return 80;
        return this.classList.contains('pills-tight') ? 190 : 320;
      },
    });

    try {
      let measureCount = 0;
      const stop = initPillsTightObserver(document.body, {
        cooldownMs: 0,
        onMeasureClone: () => { measureCount += 1; },
      });
      cleanups.push(stop);

      expect(foot.classList.contains('pills-tight')).toBe(true);

      // Simulate 50 streaming text updates in .chat (outside .sx-composer-foot)
      for (let i = 0; i < 50; i += 1) {
        const p = document.createElement('p');
        p.textContent = `token-${i}`;
        chat.appendChild(p);
        await new Promise((r) => setTimeout(r, 0));
      }

      // Expanded width was checked at most once (never looped across 50 streaming frames)
      expect(measureCount).toBeLessThanOrEqual(1);
      expect(foot.classList.contains('pills-tight')).toBe(true);
    } finally {
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      if (origScrollWidth) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', origScrollWidth);
    }
  });


  it('终端入口让位档：名字被裁时才挂 pills-compact，空间回来即复显（2026-12-11 用户裁定「阈值太高」）', async () => {
    const wrap = document.createElement('div');
    const foot = document.createElement('div');
    foot.className = 'sx-composer-foot';
    foot.innerHTML = '<span class="sx-composer-foot-left"><button class="composer-pill composer-plus-btn terminal-dock-entry"></button></span>'
      + '<span class="sx-composer-foot-right"><span class="model-pill"><span class="pill-label">deepseek-v4-pro</span></span></span>';
    wrap.appendChild(foot);
    document.body.appendChild(wrap);

    let footW = 300;
    let lblCW = 60;
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('sx-composer-foot')) return footW;
        if (this.classList.contains('pill-label')) return lblCW;
        return 80;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('sx-composer-foot')) return footW;
        if (this.classList.contains('pill-label')) return 100; // 名字内容宽恒 100
        return 80;
      },
    });

    try {
      const stop = initPillsTightObserver(document.body, { cooldownMs: 0 });
      cleanups.push(stop);

      // 窄：名字被裁 → 先 tight（收左侧标签），再 compact（藏终端）
      expect(foot.classList.contains('pills-tight')).toBe(true);
      expect(foot.classList.contains('pills-compact')).toBe(true);

      // 变宽：名字不再被裁 → compact 立即复显（富余 ≥40）
      footW = 600;
      lblCW = 100;
      foot.appendChild(document.createElement('span'));
      await new Promise((r) => setTimeout(r, 60));
      expect(foot.classList.contains('pills-compact')).toBe(false);
    } finally {
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      if (origScrollWidth) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', origScrollWidth);
    }
  });

  it('ignores non-popover mutations in initPopClampObserver', async () => {
    const spy = vi.spyOn(document, 'querySelectorAll');
    const stop = initPopClampObserver(document.body);
    cleanups.push(stop);
    spy.mockClear();

    const chat = document.createElement('div');
    chat.className = 'chat';
    document.body.appendChild(chat);
    for (let i = 0; i < 10; i += 1) {
      const span = document.createElement('span');
      span.textContent = `delta ${i}`;
      chat.appendChild(span);
    }
    await new Promise((r) => setTimeout(r, 20));

    expect(spy).not.toHaveBeenCalled();
  });

  it('removes pills-tight cleanly once the foot widens enough for expanded content', async () => {
    const wrap = document.createElement('div');
    const foot = document.createElement('div');
    foot.className = 'sx-composer-foot';
    foot.innerHTML = '<span class="model-pill"><span class="pill-label">GPT-5</span></span>';
    wrap.appendChild(foot);
    document.body.appendChild(wrap);

    // Same model as the loop test, but the container widens from 200px to 400px:
    // expanded content (320px) then fits, so pills-tight must come off — exactly one
    // clone probe, no oscillation, and follow-up foot-local mutations stay clean.
    let footWidth = 200;
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('sx-composer-foot') ? footWidth : 80;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains('sx-composer-foot')) return 80;
        return this.classList.contains('pills-tight') ? 190 : 320;
      },
    });

    try {
      let measureCount = 0;
      const stop = initPillsTightObserver(document.body, {
        cooldownMs: 0,
        onMeasureClone: () => { measureCount += 1; },
      });
      cleanups.push(stop);

      // Initial overflow collapses the foot without probing the clone.
      expect(foot.classList.contains('pills-tight')).toBe(true);
      expect(measureCount).toBe(0);

      // Widen, then trigger a foot-local mutation (async model-name load path).
      footWidth = 400;
      await new Promise((r) => setTimeout(r, 20)); // let cooldownMs: 0 strictly elapse
      foot.appendChild(document.createElement('span'));
      await new Promise((r) => setTimeout(r, 60)); // rAF batch + clone probe

      expect(measureCount).toBe(1);
      expect(foot.classList.contains('pills-tight')).toBe(false);

      // Follow-up foot-local mutation: stays expanded, no extra probe, no re-collapse.
      foot.appendChild(document.createElement('span'));
      await new Promise((r) => setTimeout(r, 60));
      expect(measureCount).toBe(1);
      expect(foot.classList.contains('pills-tight')).toBe(false);
    } finally {
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      if (origScrollWidth) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', origScrollWidth);
    }
  });
});
