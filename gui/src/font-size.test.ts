import { describe, it, expect, beforeEach } from 'vitest';
import { applyCodeFontSize, applyUiFontSize, readCodeFontSize, readUiFontSize } from './font-size';
import { applyFontPreset, DEFAULT_UI_FAMILY, presetVars } from './font-preset';

describe('界面字号/代码字号(2026-11-07 外观两项)', () => {
  const root = document.documentElement.style;
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
  });

  it('缺省 14/12;非法存储值回落缺省', () => {
    expect(readUiFontSize()).toBe(14);
    expect(readCodeFontSize()).toBe(12);
    localStorage.setItem('sunshinex.ui-font-size', '99');
    expect(readUiFontSize()).toBe(14);
  });

  it('界面字号落 --f-base-size + --fz(文字缩放系数);回缺省清内联', () => {
    applyUiFontSize(16);
    expect(root.getPropertyValue('--f-base-size')).toBe('16px');
    expect(Number(root.getPropertyValue('--fz'))).toBeCloseTo(16 / 14);
    expect(readUiFontSize()).toBe(16);
    applyUiFontSize(14);
    expect(root.getPropertyValue('--f-base-size')).toBe('');
    expect(root.getPropertyValue('--fz')).toBe('');
  });

  it('代码字号落 --f-code;字体预设切换不覆盖字号(预设只管字族/行高)', () => {
    applyCodeFontSize(14);
    applyUiFontSize(15);
    applyFontPreset('serif');
    applyFontPreset('default');
    expect(root.getPropertyValue('--f-code')).toBe('14px');
    expect(root.getPropertyValue('--f-base-size')).toBe('15px');
  });

  it('mono 预设=终端等宽脸(2026-12-22 裁定):全界面等宽 + 紧凑行距段距;等宽面不归预设(--font-mono :root 单源)', () => {
    const v = presetVars('mono');
    expect(v['--font-ui']).toContain('JetBrains Mono');
    expect(v['--font-ui']).toContain('monospace');
    expect(v['--font-mono']).toBeUndefined();
    expect(v['--f-body-lh']).toBe('1.55');
    expect(v['--f-para-gap']).toBe('10px');
  });

  it('四预设区分轴:默认=Codex 系统字栈(空表回落),衬线/终端/宽松各自字族+节奏拉开', () => {
    expect(presetVars('default')).toEqual({});
    expect(DEFAULT_UI_FAMILY).toContain('-apple-system');
    expect(DEFAULT_UI_FAMILY).toContain('Segoe UI');
    expect(DEFAULT_UI_FAMILY).not.toContain('Inter');
    expect(presetVars('serif')['--font-ui']).toContain('Georgia');
    expect(presetVars('serif')['--fw-body']).toBe('500');
    expect(presetVars('mono')['--font-ui']).toContain('JetBrains Mono');
    expect(presetVars('roomy')['--font-ui']).toContain('Inter');
    const lh = (p: 'default' | 'serif' | 'mono' | 'roomy'): number => Number(presetVars(p)['--f-body-lh'] ?? '1.6');
    expect(lh('mono')).toBeLessThan(lh('default'));
    expect(lh('serif')).toBeGreaterThan(lh('default'));
    expect(lh('roomy')).toBeGreaterThan(lh('serif'));
    expect(presetVars('serif')['--f-para-gap']).toBe('18px');
    expect(presetVars('roomy')['--f-para-gap']).toBe('26px');
  });
});
