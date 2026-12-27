import { describe, it, expect, beforeEach } from 'vitest';
import { applyTheme } from './theme';
import { entryTexts } from './i18n';
import { applyBubbleTheme, bubbleThemeOf, bubbleThemesFor, BUBBLE_THEMES, readBubbleTheme, setBubbleTheme } from './bubble-theme';
import { applyCodeTheme, codeThemeOf, codeThemesFor, CODE_THEMES, currentCodeTheme, readCodeTheme, setCodeTheme } from './code-theme';
import { applyCodeFont, CODE_FONT_PRESETS, codeFontPresetOf, readCodeFont } from './code-font';
import { FONT_PRESET_CHOICES, readFontPreset, applyFontPreset } from './font-preset';

/** 气泡主题名=词库 key（P4b 批1 键化）：断言经 entryTexts 取 en 通道值（值逐字不变） */
const bubbleEnName = (t: { readonly name: Parameters<typeof entryTexts>[0] }): string => entryTexts(t.name)?.text.en ?? t.name;

/**
 * 颜色性主题（配色/气泡/代码）与独立代码字体/界面字体预设：每类按业界流行与区分度精选，
 * 模式切换自动切变体，亮暗偏好分记，持久化键与根数据集单一。
 */
describe('主题预设（气球/代码/字体）', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.bubbleTheme;
    delete document.documentElement.dataset.codeTheme;
    applyTheme('light');
  });

  it('配色/气泡/代码主题亮暗成对且 id 唯一；气泡按颜色命名、代码与字体精选', () => {
    expect(bubbleThemesFor('light')).toHaveLength(22);
    expect(bubbleThemesFor('dark')).toHaveLength(22);
    expect(bubbleThemesFor('light').slice(-4).map(bubbleEnName)).toEqual(['Navy', 'Deep Purple', 'Forest', 'Wine']);
    expect(bubbleThemesFor('dark').slice(-4).map(bubbleEnName)).toEqual(['Light Blue', 'Lilac', 'Mint', 'Cream']);
    expect(bubbleThemesFor('light').map(bubbleEnName)).toEqual(['Default', 'Black', 'Blue', 'Sky', 'Indigo', 'Purple', 'Lavender', 'Pink', 'Rose', 'Coral', 'Peach', 'Amber', 'Lemon', 'Lime', 'Green', 'Emerald', 'Teal', 'Graphite', 'Navy', 'Deep Purple', 'Forest', 'Wine']);
    expect(bubbleEnName(bubbleThemesFor('dark')[1]!)).toBe('White');
    expect(new Set(BUBBLE_THEMES.map((t) => t.id)).size).toBe(BUBBLE_THEMES.length);
    expect(codeThemesFor('light')).toHaveLength(24);
    expect(codeThemesFor('light').slice(-4).map((t) => t.name.en)).toEqual(['VS Code Dark', 'One Dark', 'Monokai Dark', 'Dracula Dark']);
    expect(codeThemesFor('dark')).toHaveLength(24);
    expect(codeThemesFor('dark').slice(-4).map((t) => t.name.en)).toEqual(['VS Code Light', 'GitHub Light', 'Solarized Light', 'One Light']);
    expect(new Set(CODE_THEMES.map((t) => t.id)).size).toBe(CODE_THEMES.length);
    expect(CODE_FONT_PRESETS).toHaveLength(21);
    expect(FONT_PRESET_CHOICES).toHaveLength(20);
    // 反色气泡亮/暗各一枚且置前（亮色=黑底，暗色=浅底）
    expect(bubbleThemesFor('light')[1]!.id).toBe('light-inverse');
    expect(bubbleThemesFor('light')[1]!.tokens.bg).toBe('#111111');
    expect(bubbleThemesFor('dark')[1]!.id).toBe('dark-inverse');
    expect(bubbleThemesFor('dark')[1]!.tokens.bg).toBe('#f4f4f5');
  });

  it('气泡主题按模式分记；切暗色自动用暗色变体并保留亮色选择', () => {
    setBubbleTheme('light', 'light-blue');
    expect(readBubbleTheme('light')).toBe('light-blue');
    expect(document.documentElement.dataset.bubbleTheme).toBe('light-blue');
    expect(document.documentElement.style.getPropertyValue('--sx-bubble-bg')).toBe(bubbleThemeOf('light', 'light-blue').tokens.bg);

    applyTheme('dark');
    expect(document.documentElement.dataset.bubbleTheme).toBe('dark-default');
    setBubbleTheme('dark', 'dark-purple');
    expect(readBubbleTheme('dark')).toBe('dark-purple');
    expect(document.documentElement.style.getPropertyValue('--sx-bubble-bg')).toBe(bubbleThemeOf('dark', 'dark-purple').tokens.bg);

    applyTheme('light');
    expect(document.documentElement.dataset.bubbleTheme).toBe('light-blue');
    expect(document.documentElement.style.getPropertyValue('--sx-bubble-bg')).toBe(bubbleThemeOf('light', 'light-blue').tokens.bg);
  });

  it('代码主题按模式分记；切暗色自动用暗色变体并保留亮色选择', () => {
    setCodeTheme('light', 'light-dracula');
    expect(currentCodeTheme().id).toBe('light-dracula');
    expect(document.documentElement.dataset.codeTheme).toBe('light-dracula');
    expect(document.documentElement.style.getPropertyValue('--sx-code-bg')).toBe(codeThemeOf('light', 'light-dracula').tokens.bg);

    applyTheme('dark');
    expect(document.documentElement.dataset.codeTheme).toBe('dark-default');
    setCodeTheme('dark', 'dark-tokyo-night');
    expect(readCodeTheme('dark')).toBe('dark-tokyo-night');
    expect(document.documentElement.style.getPropertyValue('--syntax-keyword')).toBe(codeThemeOf('dark', 'dark-tokyo-night').tokens.keyword);

    applyTheme('light');
    expect(document.documentElement.dataset.codeTheme).toBe('light-dracula');
    expect(document.documentElement.style.getPropertyValue('--sx-code-bg')).toBe(codeThemeOf('light', 'light-dracula').tokens.bg);
  });

  it('非法持久化值回退默认；apply 函数幂等', () => {
    localStorage.setItem('sunshinex.bubble-theme-light', 'nope');
    localStorage.setItem('sunshinex.code-theme-light', 'light-unknown');
    localStorage.setItem('sunshinex.code-font', 'nope');
    localStorage.setItem('sunshinex.font-preset', 'nope');
    expect(readBubbleTheme('light')).toBe('light-default');
    expect(readCodeTheme('light')).toBe('light-default');
    expect(readCodeFont()).toBe('default');
    expect(readFontPreset()).toBe('default');
    applyBubbleTheme();
    applyCodeTheme();
    expect(document.documentElement.dataset.bubbleTheme).toBe('light-default');
    expect(document.documentElement.dataset.codeTheme).toBe('light-default');
  });

  it('代码字体独立于界面字体：各自改自己的 CSS 变量', () => {
    applyCodeFont('fira-code');
    expect(readCodeFont()).toBe('fira-code');
    expect(document.documentElement.style.getPropertyValue('--font-mono')).toContain('Fira Code');
    expect(document.documentElement.style.getPropertyValue('--font-ui')).toBe('');

    applyFontPreset('serif');
    expect(document.documentElement.style.getPropertyValue('--font-ui')).toContain('Georgia');
    expect(document.documentElement.style.getPropertyValue('--font-mono')).toContain('Fira Code');
    expect(codeFontPresetOf('fira-code').family).toBe(CODE_FONT_PRESETS.find((p) => p.id === 'fira-code')!.family);

    // 默认代码字=清空内联覆写，回落 app.css 缺省栈
    applyCodeFont('default');
    expect(readCodeFont()).toBe('default');
    expect(document.documentElement.style.getPropertyValue('--font-mono')).toBe('');
  });
});
