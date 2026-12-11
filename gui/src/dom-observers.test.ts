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

  it('keeps effort chip under pills-tight, only collapses at extreme model-pill width (2026-12-11 用户裁定「按实际长度动态调整」)', async () => {
    const wrap = document.createElement('div');
    const foot = document.createElement('div');
    foot.className = 'sx-composer-foot';
    foot.innerHTML = '<span class="model-pill"><span class="pill-label">GLM-5.3-Flash</span><span class="model-effort-chip">中</span></span>';
    wrap.appendChild(foot);
    document.body.appendChild(wrap);

    // 底栏溢出（紧收）但模型 pill 自身仍有 150px 可用宽：强度徽标必须保留（不再按应用宽度一刀切）
    let pillWidth = 150;
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('sx-composer-foot')) return 200;
        if (this.classList.contains('model-pill')) return pillWidth;
        return 80;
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
      const stop = initPillsTightObserver(document.body, { cooldownMs: 0 });
      cleanups.push(stop);

      // ① 底栏紧收 + pill 宽裕 → 强度保留（pills-narrow 不挂）
      expect(foot.classList.contains('pills-tight')).toBe(true);
      expect(foot.classList.contains('pills-narrow')).toBe(false);

      // ② pill 被压到 60px（放不下 名下限 48 + 强度）→ 才收强度
      pillWidth = 60;
      foot.appendChild(document.createElement('span'));
      await new Promise((r) => setTimeout(r, 60));
      expect(foot.classList.contains('pills-narrow')).toBe(true);

      // ③ 滞回：100px 仍在关阈值(116)下 → 保持收着（防抖环）
      pillWidth = 100;
      foot.appendChild(document.createElement('span'));
      await new Promise((r) => setTimeout(r, 60));
      expect(foot.classList.contains('pills-narrow')).toBe(true);

      // ④ 120px ≥ 关阈值 → 强度复显
      pillWidth = 120;
      foot.appendChild(document.createElement('span'));
      await new Promise((r) => setTimeout(r, 60));
      expect(foot.classList.contains('pills-narrow')).toBe(false);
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
