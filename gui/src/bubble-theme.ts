/**
 * 气泡主题（亮/暗成对、按真实颜色命名，跟随界面主题自动切换）：默认跟随界面配色，
 * 黑色/白色为高对比相反色，其余为常见色相；亮色界面另含深色气泡（藏青/深紫/墨绿/酒红），
 * 暗色界面另含浅色气泡（浅蓝/浅紫/浅绿/奶油黄）；选中项按模式分别持久化。
 */
import { notifyUiPref } from './ui-pref-sync';
import { currentPalette, mixHex, PALETTE_THEMES, type ThemeMode } from './palette';

export interface BubbleTokens {
  readonly bg: string;
  readonly fg: string;
  readonly muted: string;
}

export interface BubbleTheme {
  readonly id: string;
  readonly mode: ThemeMode;
  readonly name: { readonly en: string; readonly zh: string };
  readonly tokens: BubbleTokens;
}

function bubbleTokensFrom(fg: string, surface: string, mode: ThemeMode): BubbleTokens {
  const bg = mixHex(fg, surface, mode === 'light' ? 0.05 : 0.08);
  return { bg, fg, muted: mixHex(fg, bg, 0.58) };
}

function bubbleTokens(bg: string, fg: string): BubbleTokens {
  return { bg, fg, muted: mixHex(fg, bg, 0.58) };
}

const INVERSE_TOKENS: Record<ThemeMode, BubbleTokens> = {
  light: { bg: '#111111', fg: '#fafafa', muted: '#a3a3a3' },
  dark: { bg: '#f4f4f5', fg: '#18181b', muted: '#52525b' },
};

/** 颜色命名气泡主题（亮/暗各一对 bg/fg）；色相覆盖蓝/紫/绿/粉/琥珀/青/石墨，避免近义重复 */
const COLOR_SPECS: ReadonlyArray<{
  id: string;
  en: string;
  zh: string;
  light: readonly [string, string];
  dark: readonly [string, string];
}> = [
  { id: 'blue', en: 'Blue', zh: '蓝色', light: ['#e6efff', '#1e3a8a'], dark: ['#162a4a', '#dbeafe'] },
  { id: 'sky', en: 'Sky', zh: '天蓝', light: ['#e2f2ff', '#0c4a6e'], dark: ['#112b3d', '#d4ecff'] },
  { id: 'indigo', en: 'Indigo', zh: '靛蓝', light: ['#e8eaff', '#312e81'], dark: ['#1d2146', '#e0e7ff'] },
  { id: 'purple', en: 'Purple', zh: '紫色', light: ['#f1e9ff', '#4c1d95'], dark: ['#2d2145', '#ede9fe'] },
  { id: 'lavender', en: 'Lavender', zh: '薰衣草', light: ['#f3f0ff', '#5b21b6'], dark: ['#29213f', '#ede9fe'] },
  { id: 'pink', en: 'Pink', zh: '粉色', light: ['#fdeaf3', '#831843'], dark: ['#3f1d30', '#fce7f3'] },
  { id: 'rose', en: 'Rose', zh: '玫瑰', light: ['#ffe9ef', '#881337'], dark: ['#3d1a24', '#ffe4e6'] },
  { id: 'coral', en: 'Coral', zh: '珊瑚', light: ['#ffeae3', '#7c2d12'], dark: ['#3b211a', '#ffedd5'] },
  { id: 'peach', en: 'Peach', zh: '蜜桃', light: ['#fff0df', '#9a3412'], dark: ['#3a2818', '#ffedd5'] },
  { id: 'amber', en: 'Amber', zh: '琥珀', light: ['#fff3dc', '#78350f'], dark: ['#3b2a12', '#fef3c7'] },
  { id: 'lemon', en: 'Lemon', zh: '柠檬', light: ['#fff8d9', '#713f12'], dark: ['#362f14', '#fef9c3'] },
  { id: 'lime', en: 'Lime', zh: '青柠', light: ['#eefbe0', '#365314'], dark: ['#23311a', '#ecfccb'] },
  { id: 'green', en: 'Green', zh: '绿色', light: ['#e6f6ec', '#14532d'], dark: ['#173225', '#dcfce7'] },
  { id: 'emerald', en: 'Emerald', zh: '翡翠', light: ['#e0f7ee', '#064e3b'], dark: ['#113229', '#d1fae5'] },
  { id: 'teal', en: 'Teal', zh: '青色', light: ['#e0f5f4', '#134e4a'], dark: ['#123335', '#ccfbf1'] },
  { id: 'graphite', en: 'Graphite', zh: '石墨', light: ['#eceef2', '#1f2937'], dark: ['#2b3038', '#e5e7eb'] },
];

/** 跨极性气泡：亮色界面可选的深色气泡 / 暗色界面可选的浅色气泡 */
const CROSS_SPECS: Record<ThemeMode, ReadonlyArray<{ id: string; en: string; zh: string; bg: string; fg: string }>> = {
  light: [
    { id: 'navy', en: 'Navy', zh: '藏青', bg: '#1e3a8a', fg: '#eff6ff' },
    { id: 'deep-purple', en: 'Deep Purple', zh: '深紫', bg: '#4c1d95', fg: '#f5f3ff' },
    { id: 'forest', en: 'Forest', zh: '墨绿', bg: '#14532d', fg: '#f0fdf4' },
    { id: 'wine', en: 'Wine', zh: '酒红', bg: '#7f1d1d', fg: '#fef2f2' },
  ],
  dark: [
    { id: 'light-blue', en: 'Light Blue', zh: '浅蓝', bg: '#dbeafe', fg: '#1e3a8a' },
    { id: 'lilac', en: 'Lilac', zh: '丁香紫', bg: '#ede9fe', fg: '#4c1d95' },
    { id: 'mint', en: 'Mint', zh: '浅绿', bg: '#dcfce7', fg: '#14532d' },
    { id: 'cream', en: 'Cream', zh: '奶油黄', bg: '#fef3c7', fg: '#78350f' },
  ],
};

export const BUBBLE_THEMES: readonly BubbleTheme[] = (['light', 'dark'] as const).flatMap((mode) => {
  const base = PALETTE_THEMES[0]!;
  const defaultTheme: BubbleTheme = {
    id: `${mode}-default`,
    mode,
    name: { en: 'Default', zh: '默认' },
    tokens: bubbleTokensFrom(base[mode].fg, base[mode].surface, mode),
  };
  const inverseTheme: BubbleTheme = {
    id: `${mode}-inverse`,
    mode,
    name: mode === 'light' ? { en: 'Black', zh: '黑色' } : { en: 'White', zh: '白色' },
    tokens: INVERSE_TOKENS[mode],
  };
  const colors = COLOR_SPECS.map((c): BubbleTheme => ({
    id: `${mode}-${c.id}`,
    mode,
    name: { en: c.en, zh: c.zh },
    tokens: bubbleTokens(c[mode][0], c[mode][1]),
  }));
  const cross = CROSS_SPECS[mode].map((c): BubbleTheme => ({
    id: `${mode}-${c.id}`,
    mode,
    name: { en: c.en, zh: c.zh },
    tokens: bubbleTokens(c.bg, c.fg),
  }));
  return [defaultTheme, inverseTheme, ...colors, ...cross];
});

const KEYS: Record<ThemeMode, string> = { light: 'sunshinex.bubble-theme-light', dark: 'sunshinex.bubble-theme-dark' };
const SYNC_KEYS: Record<ThemeMode, 'bubbleThemeLight' | 'bubbleThemeDark'> = { light: 'bubbleThemeLight', dark: 'bubbleThemeDark' };

export function bubbleThemesFor(mode: ThemeMode): readonly BubbleTheme[] {
  return BUBBLE_THEMES.filter((t) => t.mode === mode);
}

function modeNow(): ThemeMode {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function bubbleThemeOf(mode: ThemeMode, id: string): BubbleTheme {
  return BUBBLE_THEMES.find((t) => t.mode === mode && t.id === id) ?? BUBBLE_THEMES.find((t) => t.id === `${mode}-default`)!;
}

export function readBubbleTheme(mode: ThemeMode): string {
  try {
    return bubbleThemeOf(mode, localStorage.getItem(KEYS[mode]) ?? '').id;
  } catch {
    return `${mode}-default`;
  }
}

/** 当前生效气泡令牌：default 跟随当前配色（与真实 .user-bubble 的 --bubble-user 同源），其余取主题预设 */
export function effectiveBubbleTokens(mode: ThemeMode, id: string): BubbleTokens {
  const theme = bubbleThemeOf(mode, id);
  if (theme.id === `${mode}-default`) {
    const p = currentPalette().tokens;
    return bubbleTokensFrom(p.fg, p.surface, mode);
  }
  return theme.tokens;
}

export function applyBubbleTheme(): void {
  const mode = modeNow();
  const theme = bubbleThemeOf(mode, readBubbleTheme(mode));
  const root = document.documentElement;
  root.dataset.bubbleTheme = theme.id;
  if (theme.id === `${mode}-default`) {
    // 默认气泡跟随界面配色（--bubble-user / --fg 实时生效），不落内联覆盖
    root.style.removeProperty('--sx-bubble-bg');
    root.style.removeProperty('--sx-bubble-fg');
    root.style.removeProperty('--sx-bubble-muted');
    return;
  }
  const tokens = theme.tokens;
  root.style.setProperty('--sx-bubble-bg', tokens.bg);
  root.style.setProperty('--sx-bubble-fg', tokens.fg);
  root.style.setProperty('--sx-bubble-muted', tokens.muted);
}

export function setBubbleTheme(mode: ThemeMode, id: string): void {
  const theme = bubbleThemeOf(mode, id);
  notifyUiPref(SYNC_KEYS[mode], theme.id);
  try {
    localStorage.setItem(KEYS[mode], theme.id);
  } catch {
    /* 隐私模式写失败静默 */
  }
  applyBubbleTheme();
}
