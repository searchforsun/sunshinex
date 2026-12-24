/**
 * 气泡主题（亮/暗各 20 套，跟随界面主题自动切换）：每套主题有独立亮色/暗色气泡令牌，
 * 选中项按模式分别持久化（bubbleThemeLight/bubbleThemeDark），界面主题切换即自动换用对应变体。
 */
import { notifyUiPref } from './ui-pref-sync';
import { mixHex, PALETTE_THEMES, type ThemeMode } from './palette';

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

export const BUBBLE_THEMES: readonly BubbleTheme[] = PALETTE_THEMES.flatMap((t) => {
  const lightBg = t.family === 'default' ? mixHex(t.light.fg, t.light.surface, 0.06) : mixHex(t.light.accent, t.light.surfaceElevated, 0.16);
  const darkBg = t.family === 'default' ? mixHex(t.dark.fg, t.dark.surface, 0.08) : mixHex(t.dark.accent, t.dark.surfaceSoft, 0.18);
  return [
    {
      id: `light-${t.family}`,
      mode: 'light' as const,
      name: t.name,
      tokens: { bg: lightBg, fg: t.light.fg, muted: mixHex(t.light.fg, lightBg, 0.58) },
    },
    {
      id: `dark-${t.family}`,
      mode: 'dark' as const,
      name: t.name,
      tokens: { bg: darkBg, fg: t.dark.fg, muted: mixHex(t.dark.fg, darkBg, 0.58) },
    },
  ];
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

export function applyBubbleTheme(): void {
  const mode = modeNow();
  const theme = bubbleThemeOf(mode, readBubbleTheme(mode));
  const root = document.documentElement;
  root.dataset.bubbleTheme = theme.id;
  root.style.setProperty('--sx-bubble-bg', theme.tokens.bg);
  root.style.setProperty('--sx-bubble-fg', theme.tokens.fg);
  root.style.setProperty('--sx-bubble-muted', theme.tokens.muted);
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
