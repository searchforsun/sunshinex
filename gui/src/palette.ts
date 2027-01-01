/**
 * 配色主题（跟随界面主题自动切换）：业界流行主题成对定义亮色/暗色令牌，去除近义冗余；
 * 选中 id 分别按当前亮/暗模式记忆（paletteLight/paletteDark），界面主题切换即自动使用对应变体。
 * 单源：本表是界面配色的唯一取值面；根节点 CSS 令牌与 Monaco/xterm/Mermaid 同源。
 */
import { notifyUiPref } from './ui-pref-sync';
import type { MessageKey } from './i18n';

export type ThemeMode = 'light' | 'dark';

export interface PaletteTokens {
  readonly surface: string;
  readonly surfaceUnder: string;
  readonly surfaceElevated: string;
  readonly surfaceSoft: string;
  readonly surfaceCode: string;
  readonly editor: string;
  readonly fg: string;
  readonly fgOnSolid: string;
  readonly accent: string;
}

export interface Palette {
  readonly id: string;
  /** 成对主题 slug（亮/暗共享，同 slug 一对） */
  readonly family: string;
  readonly mode: ThemeMode;
  /** 配色名=词库 key（渲染期 msg 求值） */
  readonly name: MessageKey;
  readonly tokens: PaletteTokens;
}

export interface PaletteTheme {
  readonly family: string;
  /** 配色名=词库 key（亮/暗共享；代码主题跨极性变体名由该 key+方向后缀合成） */
  readonly name: MessageKey;
  readonly light: PaletteTokens;
  readonly dark: PaletteTokens;
}

function tokens(mode: ThemeMode, surface: string, under: string, elevated: string, soft: string, code: string, fg: string, accent: string): PaletteTokens {
  return { surface, surfaceUnder: under, surfaceElevated: elevated, surfaceSoft: soft, surfaceCode: code, editor: code, fg, fgOnSolid: mode === 'light' ? '#ffffff' : '#0d0d0d', accent };
}

const SPECS: ReadonlyArray<{ family: string; name: MessageKey; light: readonly [string, string, string, string, string, string, string]; dark: readonly [string, string, string, string, string, string, string] }> = [
  { family: 'default', name: 'settings.palette.default',
    light: ['#fdfdfd', '#f9f9f9', '#ffffff', '#f2f2f2', '#fcfcfc', '#1a1c1f', '#339cff'],
    dark: ['#181818', '#131313', '#212121', '#303030', '#101010', '#dfdfdf', '#339cff'] },
  { family: 'vscode', name: 'settings.palette.vscode',
    // 2026-12-28 用户裁定「亮色菜单/输入框太灰，和左侧卡片浅色一致」：surfaceUnder #f3f3f3→#f6f6f6(=fg4%叠白目标卡浅底)
    light: ['#ffffff', '#f6f6f6', '#ffffff', '#ececec', '#f5f5f5', '#1f1f1f', '#007acc'],
    dark: ['#1e1e1e', '#181818', '#252526', '#2d2d30', '#1b1b1b', '#d4d4d4', '#007acc'] },
  { family: 'github', name: 'settings.palette.github',
    light: ['#ffffff', '#f6f8fa', '#ffffff', '#eaeef2', '#f6f8fa', '#1f2328', '#0969da'],
    dark: ['#0d1117', '#010409', '#161b22', '#21262d', '#0d1117', '#e6edf3', '#58a6ff'] },
  { family: 'one', name: 'settings.palette.one',
    light: ['#fafafa', '#f0f0f0', '#ffffff', '#e5e5e6', '#f5f5f5', '#383a42', '#4078f2'],
    dark: ['#282c34', '#21252b', '#2c313a', '#3a3f4b', '#1f232a', '#abb2bf', '#61afef'] },
  { family: 'solarized', name: 'settings.palette.solarized',
    light: ['#f8f1dd', '#eee8d5', '#fdf6e3', '#f3eddf', '#eee8d5', '#073642', '#268bd2'],
    dark: ['#002b36', '#00212b', '#073642', '#28525d', '#001f27', '#93a1a1', '#268bd2'] },
  { family: 'nord', name: 'settings.palette.nord',
    light: ['#eef1f6', '#e5e9f0', '#f7f9fc', '#d8dee9', '#e9edf3', '#2e3440', '#5e81ac'],
    dark: ['#181d27', '#12161e', '#212836', '#2d3644', '#10141b', '#dfe6f1', '#88c0d0'] },
  { family: 'gruvbox', name: 'settings.palette.gruvbox',
    light: ['#fbf1c7', '#f2e5bc', '#fbf1c7', '#ebdbb2', '#f2e5bc', '#3c3836', '#b57614'],
    dark: ['#201e1b', '#191714', '#2a2724', '#36322e', '#14120f', '#e4dcc0', '#fabd2f'] },
  { family: 'monokai', name: 'settings.palette.monokai',
    light: ['#f8f8f2', '#f0f0ea', '#ffffff', '#e8e8e2', '#f5f5ef', '#272822', '#f92672'],
    dark: ['#272822', '#1e1f1c', '#2f302a', '#3e3d32', '#1f201d', '#f8f8f2', '#f92672'] },
  { family: 'dracula', name: 'settings.palette.dracula',
    light: ['#f7f7fb', '#ececf5', '#ffffff', '#e3e3ee', '#f2f2f8', '#282a36', '#bd93f9'],
    dark: ['#282a36', '#1e1f29', '#343746', '#44475a', '#20222c', '#f8f8f2', '#bd93f9'] },
  { family: 'catppuccin', name: 'settings.palette.catppuccin',
    light: ['#eff1f5', '#e6e9ef', '#ffffff', '#dce0e8', '#e9ecf2', '#4c4f69', '#1e66f5'],
    dark: ['#1e1e2e', '#181825', '#313244', '#45475a', '#181825', '#cdd6f4', '#cba6f7'] },
  { family: 'tokyo-night', name: 'settings.palette.tokyoNight',
    light: ['#f2f5ff', '#e9edf9', '#ffffff', '#dfe5f5', '#eef1fa', '#1a1b26', '#3457d5'],
    dark: ['#1a1b26', '#16161e', '#24283b', '#2f3549', '#16161e', '#c0caf5', '#7aa2f7'] },
  { family: 'rose-pine', name: 'settings.palette.rosePine',
    light: ['#fffaf3', '#faf4ed', '#fffaf3', '#f2e9e1', '#faf4ed', '#575279', '#907aa9'],
    dark: ['#191724', '#1f1d2e', '#26233a', '#403d52', '#1f1d2e', '#e0def4', '#c4a7e7'] },
  { family: 'ayu', name: 'settings.palette.ayu',
    light: ['#fcfcfc', '#f3f4f5', '#ffffff', '#e8eaed', '#f7f8fa', '#5c6166', '#ff9940'],
    dark: ['#0f1419', '#0b0f14', '#131920', '#1f2933', '#0b0f14', '#e6e1cf', '#ff9940'] },
  { family: 'everforest', name: 'settings.palette.everforest',
    light: ['#fdf6e3', '#f4f0d9', '#fffbef', '#eae4cc', '#f7f2e0', '#5c6a72', '#8da101'],
    dark: ['#2d353b', '#232a2e', '#343f44', '#3d484d', '#232a2e', '#d3c6aa', '#a7c080'] },
  { family: 'kanagawa', name: 'settings.palette.kanagawa',
    light: ['#f2f0ee', '#e8e5e1', '#fbfaf8', '#ddd8d2', '#eeece8', '#54546d', '#7e9cd8'],
    dark: ['#1f1f28', '#16161d', '#2a2a37', '#363646', '#16161d', '#dcd7ba', '#7e9cd8'] },
  { family: 'night-owl', name: 'settings.palette.nightOwl',
    light: ['#f6f7f9', '#eef1f5', '#ffffff', '#e7ebf1', '#f1f4f8', '#1f2937', '#2563eb'],
    dark: ['#011627', '#01111d', '#0b2942', '#1d3b53', '#01111d', '#d6deeb', '#82aaff'] },
  { family: 'synthwave', name: 'settings.palette.synthwave',
    light: ['#fff7fb', '#f9edf5', '#ffffff', '#f3e1ef', '#faf0f7', '#2d1b3d', '#d926a9'],
    dark: ['#241b2f', '#1b1425', '#2f2440', '#3a2b4f', '#1a1325', '#f4eee1', '#ff7edb'] },
  { family: 'flexoki', name: 'settings.palette.flexoki',
    light: ['#fffcf0', '#f2f0e5', '#ffffff', '#e6e4d9', '#f7f5ed', '#100f0f', '#205ea6'],
    dark: ['#100f0f', '#0a0a09', '#1c1b1a', '#282726', '#0b0b0a', '#cecdc3', '#4385be'] },
  { family: 'darcula', name: 'settings.palette.darcula',
    light: ['#f7f8fa', '#eceef2', '#ffffff', '#e5e8ed', '#f1f3f6', '#1e1f22', '#3574f0'],
    dark: ['#2b2b2b', '#242424', '#313335', '#3c3f41', '#1e1f22', '#a9b7c6', '#4a88c7'] },
  { family: 'palenight', name: 'settings.palette.palenight',
    light: ['#fafafa', '#f0f0f0', '#ffffff', '#e5e6ea', '#f5f5f7', '#292d3e', '#7e57c2'],
    dark: ['#292d3e', '#212431', '#34394f', '#44496a', '#1f2230', '#a6accd', '#82aaff'] },
  { family: 'high-contrast', name: 'settings.palette.highContrast',
    light: ['#ffffff', '#f2f2f2', '#ffffff', '#e6e6e6', '#f5f5f5', '#000000', '#005fcc'],
    dark: ['#000000', '#0a0a0a', '#141414', '#262626', '#050505', '#ffffff', '#66b3ff'] },
];

export const PALETTE_THEMES: readonly PaletteTheme[] = SPECS.map((s) => ({
  family: s.family,
  name: s.name,
  light: tokens('light', ...s.light),
  dark: tokens('dark', ...s.dark),
}));

export const PALETTES: readonly Palette[] = PALETTE_THEMES.flatMap((t) => [
  { id: `light-${t.family}`, family: t.family, mode: 'light' as const, name: t.name, tokens: t.light },
  { id: `dark-${t.family}`, family: t.family, mode: 'dark' as const, name: t.name, tokens: t.dark },
]);

const DEFAULT_FAMILY: Record<ThemeMode, string> = { light: 'default', dark: 'default' };
const KEYS: Record<ThemeMode, string> = { light: 'sunshinex.palette-light', dark: 'sunshinex.palette-dark' };
const SYNC_KEYS = { light: 'paletteLight', dark: 'paletteDark' } as const;

const CSS_VARS: ReadonlyArray<[keyof PaletteTokens, string]> = [
  ['surface', '--surface'],
  ['surfaceUnder', '--surface-under'],
  ['surfaceElevated', '--surface-elevated'],
  ['surfaceSoft', '--surface-soft'],
  ['surfaceCode', '--surface-code'],
  ['fg', '--fg'],
  ['fgOnSolid', '--fg-on-solid'],
  ['accent', '--accent'],
];

export function palettesFor(mode: ThemeMode): readonly Palette[] {
  return PALETTES.filter((p) => p.mode === mode);
}

function byId(mode: ThemeMode, id: string): Palette {
  return PALETTES.find((p) => p.mode === mode && p.id === id) ?? PALETTES.find((p) => p.id === `${mode}-${DEFAULT_FAMILY[mode]}`)!;
}

export function readPalettePref(mode: ThemeMode): string {
  try {
    return byId(mode, localStorage.getItem(KEYS[mode]) ?? '').id;
  } catch {
    return `${mode}-${DEFAULT_FAMILY[mode]}`;
  }
}

function modeNow(): ThemeMode {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function currentPalette(): Palette {
  return byId(modeNow(), readPalettePref(modeNow()));
}

export function effectivePalette(): Palette {
  return currentPalette();
}

export function syncPalette(): void {
  const p = currentPalette();
  const root = document.documentElement;
  const defaultId = `${p.mode}-${DEFAULT_FAMILY[p.mode]}`;
  const isDefault = p.id === defaultId;
  for (const [k, name] of CSS_VARS) {
    if (isDefault) root.style.removeProperty(name);
    else root.style.setProperty(name, p.tokens[k]);
  }
  root.dataset.palette = p.id;
  // 同步桌面壳窗口背景色=当前主题底层色（暗色不再沿用系统亮色白底，最小化/还原不露白屏）
  try {
    const shellWin = (window as unknown as { sunshinexWindow?: { setWindowBackground?: (bg: string) => void } }).sunshinexWindow;
    shellWin?.setWindowBackground?.(p.tokens.surfaceUnder);
  } catch {
    /* 浏览器态/旧壳无桥：静默 */
  }
}

export function setPalettePref(mode: ThemeMode, id: string): void {
  const p = byId(mode, id);
  notifyUiPref(SYNC_KEYS[mode], p.id);
  try {
    localStorage.setItem(KEYS[mode], p.id);
  } catch {
    /* 隐私模式等持久化失败：仅内存态生效，不阻断 */
  }
  syncPalette();
}

/** 色值混合（画布面派生色：mix(a, b, t) = a×t + b×(1−t)，#rrggbb） */
export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number): number => Math.round(((pa >> shift) & 255) * t + ((pb >> shift) & 255) * (1 - t));
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

/** 某模式下的指定配色（供语义主题/预览读取） */
export function paletteTokenOf(mode: ThemeMode, id: string): PaletteTokens {
  return byId(mode, id).tokens;
}
