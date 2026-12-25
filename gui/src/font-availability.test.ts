import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isSystemFontAvailable, resetSystemFontAvailabilityCache } from './font-availability';
import { visibleFontPresetChoices } from './font-preset';
import { visibleCodeFontPresets } from './code-font';

/** OffscreenCanvas 探测桩：installed 集内的族宽≠三个通用基线，其余与基线恒等（判缺） */
function stubCanvas(installed: readonly string[]): () => void {
  const set = new Set(installed);
  const ctx = {
    font: '',
    measureText(text: string): { width: number } {
      const m = /^72px(?: '([^']+)',)? (monospace|serif|sans-serif)$/.exec(this.font);
      if (m === null) return { width: text.length * 10 };
      const installedHit = m[1] !== undefined && set.has(m[1]);
      const base = m[2] === 'monospace' ? 6 : m[2] === 'serif' ? 7 : 8;
      return { width: text.length * (installedHit ? 9 : base) };
    },
  };
  class StubOffscreenCanvas {
    constructor(_w: number, _h: number) {}
    getContext(): typeof ctx {
      return ctx;
    }
  }
  const g = globalThis as unknown as { OffscreenCanvas?: unknown };
  const prev = g.OffscreenCanvas;
  g.OffscreenCanvas = StubOffscreenCanvas;
  resetSystemFontAvailabilityCache();
  return () => {
    g.OffscreenCanvas = prev;
    resetSystemFontAvailabilityCache();
  };
}

describe('系统字族可用性探测与预设过滤', () => {
  let restore: (() => void) | null = null;
  beforeEach(() => resetSystemFontAvailabilityCache());
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('探测：已装字族判可用，缺失判不可用；无 OffscreenCanvas 环境不隐藏', () => {
    restore = stubCanvas(['Microsoft YaHei']);
    expect(isSystemFontAvailable('Microsoft YaHei')).toBe(true);
    expect(isSystemFontAvailable('PingFang SC')).toBe(false);
    restore();
    restore = null;
    expect(isSystemFontAvailable('PingFang SC')).toBe(true);
  });

  it('界面字体下拉：隐藏本机缺失的系统字族，内置与通用栈恒在；当前选中项恒保留', () => {
    restore = stubCanvas(['Microsoft YaHei']);
    const ids = visibleFontPresetChoices().map((p) => p.v);
    expect(ids).toContain('mona-sans');
    expect(ids).toContain('roboto');
    expect(ids).toContain('yahei');
    expect(ids).not.toContain('pingfang');
    expect(ids).not.toContain('misans');
    // 跨机同步的当前值即便本机缺失也保留（触发器不空）
    expect(visibleFontPresetChoices('pingfang').map((p) => p.v)).toContain('pingfang');
  });

  it('代码字体下拉：平台专属族按安装过滤，内置字族恒在；当前选中项恒保留', () => {
    restore = stubCanvas([]);
    const ids = visibleCodeFontPresets().map((p) => p.id);
    expect(ids).toContain('google-sans-code');
    expect(ids).toContain('fira-code');
    expect(ids).not.toContain('consolas');
    expect(ids).not.toContain('sf-mono');
    expect(ids).not.toContain('menlo');
    expect(visibleCodeFontPresets('consolas').map((p) => p.id)).toContain('consolas');

    restore();
    restore = stubCanvas(['Consolas']);
    const winIds = visibleCodeFontPresets().map((p) => p.id);
    expect(winIds).toContain('consolas');
    expect(winIds).not.toContain('menlo');
  });
});
