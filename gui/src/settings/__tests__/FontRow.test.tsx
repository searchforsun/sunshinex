import { describe, it, expect, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FontRow } from '../settings-rows';
import { applyFontPreset } from '../../font-preset';

/**
 * 界面字体行：下拉选择 + 样张预览。预览字族/字重必须内联钉当前预设，
 * 不吃全局继承（曾：标本失真）；常用六项按用户指定顺序置前且无括号注释。
 */
describe('FontRow 下拉与样张', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
  });

  it('预览样张绑定当前预设(切换衬线/等宽/宽松即换字族与字重)', () => {
    applyFontPreset('serif');
    const first = render(<FontRow />);
    const pv = (): HTMLElement => document.querySelector('.sx-theme-pv-font') as HTMLElement;
    expect(pv().style.fontFamily).toContain('Georgia');
    expect(pv().style.fontWeight).toBe('500');
    expect(screen.getByRole('button', { name: 'UI font' }).textContent).toContain('Serif reading');
    first.unmount();

    applyFontPreset('mono');
    const second = render(<FontRow />);
    expect(pv().style.fontFamily).toContain('JetBrains Mono');
    second.unmount();

    applyFontPreset('roomy');
    render(<FontRow />);
    expect(pv().style.fontFamily).toContain('Inter');
  });

  it('20 套预设、常用六项置前且标签无括号注释', () => {
    render(<FontRow />);
    fireEvent.click(screen.getByRole('button', { name: 'UI font' }));
    const opts = screen.getAllByRole('option').map((o) => (o.textContent ?? '').replace('✓', ''));
    expect(opts).toHaveLength(20);
    expect(opts.slice(0, 7)).toEqual(['Default', 'Serif reading', 'Noto Serif', 'Roomy', 'Terminal mono', 'Geist Mono', 'System mono']);
    expect(opts.join('|')).not.toContain('(');
    expect(opts.join('|')).not.toContain('（');
  });
});
