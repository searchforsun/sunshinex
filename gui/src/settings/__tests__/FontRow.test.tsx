import { describe, it, expect, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { FontRow } from '../settings-rows';
import { applyFontPreset } from '../../font-preset';

/**
 * 字体预设卡标本测:每卡工具行字族/字重必须内联钉本卡预设,不吃当前激活预设的全局继承
 * (曾:激活衬线时四卡工具行全是默认字族,标本失真;gui-verify 驱动器同口径断言)。
 */
describe('FontRow 预设卡标本', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
  });

  it('四卡工具行字族/字重绑定本卡预设(激活衬线时仍各自持标本)', () => {
    applyFontPreset('serif');
    render(<FontRow />);
    const cards = [...document.querySelectorAll('.sx-font-preset-card')];
    expect(cards).toHaveLength(4);
    const toolOf = (label: string): HTMLElement => {
      const card = cards.find((c) => c.getAttribute('aria-label') === label);
      expect(card, `预设卡缺失: ${label}`).toBeDefined();
      return card!.querySelector('.sx-font-pv-tool') as HTMLElement;
    };
    expect(toolOf('Default').style.fontFamily).toContain('-apple-system');
    expect(toolOf('Default').style.fontWeight).toBe('400');
    expect(toolOf('Serif reading').style.fontFamily).toContain('Georgia');
    expect(toolOf('Serif reading').style.fontWeight).toBe('500');
    expect(toolOf('Terminal mono').style.fontFamily).toContain('JetBrains Mono');
    expect(toolOf('Roomy').style.fontFamily).toContain('Inter');
  });
});
