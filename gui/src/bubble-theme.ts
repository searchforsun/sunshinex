/**
 * 气泡主题（亮/暗各 20 套，跟随界面主题自动切换）：每套主题有独立亮色/暗色气泡令牌，
 * 选中项按模式分别持久化（bubbleThemeLight/bubbleThemeDark），界面主题切换即自动换用对应变体。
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

const INVERSE_TOKENS: Record<ThemeMode, BubbleTokens> = {
  light: { bg: '#111111', fg: '#fafafa', muted: '#a3a3a3' },
  dark: { bg: '#f4f4f5', fg: '#18181b', muted: '#52525b' },
};

const EXCLUDED_FAMILIES = new Set(['default', 'high-contrast']);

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
  const others = PALETTE_THEMES.filter((t) => !EXCLUDED_FAMILIES.has(t.family)).map((t): BubbleTheme => ({
    id: `${mode}-${t.family}`,
    mode,
    name: t.name,
    tokens: mode === 'light'
      ? { bg: mixHex(t.light.accent, t.light.surfaceElevated, 0.16), fg: t.light.fg, muted: mixHex(t.light.fg, mixHex(t.light.accent, t.light.surfaceElevated, 0.16), 0.58) }
      : { bg: mixHex(t.dark.accent, t.dark.surfaceSoft, 0.18), fg: t.dark.fg, muted: mixHex(t.dark.fg, mixHex(t.dark.accent, t.dark.surfaceSoft, 0.18), 0.58) },
  }));
  return [defaultTheme, inverseTheme, ...others];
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
