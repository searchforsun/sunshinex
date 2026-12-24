/**
 * 配色主题（「亮/暗各 20 套，跟随界面主题自动切换」）：每套主题成对定义亮色/暗色令牌；
 * 选中 id 分别按当前亮/暗模式记忆（paletteLight/paletteDark），界面主题切换即自动使用对应变体。
 * 单源：本表是界面配色的唯一取值面；根节点 CSS 令牌与 Monaco/xterm/Mermaid 同源。
 */
import { notifyUiPref } from './ui-pref-sync';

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
  readonly name: { readonly en: string; readonly zh: string };
  readonly tokens: PaletteTokens;
}

export interface PaletteTheme {
  readonly family: string;
  readonly name: { readonly en: string; readonly zh: string };
  readonly light: PaletteTokens;
  readonly dark: PaletteTokens;
}

function tokens(mode: ThemeMode, surface: string, under: string, elevated: string, soft: string, code: string, fg: string, accent: string): PaletteTokens {
  return { surface, surfaceUnder: under, surfaceElevated: elevated, surfaceSoft: soft, surfaceCode: code, editor: code, fg, fgOnSolid: mode === 'light' ? '#ffffff' : '#0d0d0d', accent };
}

const SPECS: ReadonlyArray<{ family: string; en: string; zh: string; light: readonly [string, string, string, string, string, string, string]; dark: readonly [string, string, string, string, string, string, string] }> = [
  { family: 'default', en: 'Default', zh: '默认',
    light: ['#fdfdfd', '#f9f9f9', '#ffffff', '#f2f2f2', '#fcfcfc', '#1a1c1f', '#339cff'],
    dark: ['#181818', '#131313', '#212121', '#303030', '#101010', '#dfdfdf', '#339cff'] },
  { family: 'vscode', en: 'VS Code', zh: 'VS Code',
    light: ['#ffffff', '#f3f3f3', '#ffffff', '#ececec', '#f5f5f5', '#1f1f1f', '#007acc'],
    dark: ['#1e1e1e', '#181818', '#252526', '#2d2d30', '#1b1b1b', '#d4d4d4', '#007acc'] },
  { family: 'github', en: 'GitHub', zh: 'GitHub',
    light: ['#ffffff', '#f6f8fa', '#ffffff', '#eaeef2', '#f6f8fa', '#1f2328', '#0969da'],
    dark: ['#0d1117', '#010409', '#161b22', '#21262d', '#0d1117', '#e6edf3', '#58a6ff'] },
  { family: 'one', en: 'One', zh: 'One',
    light: ['#fafafa', '#f0f0f0', '#ffffff', '#e5e5e6', '#f5f5f5', '#383a42', '#4078f2'],
    dark: ['#282c34', '#21252b', '#2c313a', '#3a3f4b', '#1f232a', '#abb2bf', '#61afef'] },
  { family: 'solarized', en: 'Solarized', zh: '日晒',
    light: ['#f8f1dd', '#eee8d5', '#fdf6e3', '#f3eddf', '#eee8d5', '#073642', '#268bd2'],
    dark: ['#002b36', '#00212b', '#073642', '#28525d', '#001f27', '#93a1a1', '#268bd2'] },
  { family: 'nord', en: 'Nord', zh: '北境',
    light: ['#eef1f6', '#e5e9f0', '#f7f9fc', '#d8dee9', '#e9edf3', '#2e3440', '#5e81ac'],
    dark: ['#181d27', '#12161e', '#212836', '#2d3644', '#10141b', '#dfe6f1', '#88c0d0'] },
  { family: 'gruvbox', en: 'Gruvbox', zh: '暖棕',
    light: ['#fbf1c7', '#f2e5bc', '#fbf1c7', '#ebdbb2', '#f2e5bc', '#3c3836', '#b57614'],
    dark: ['#201e1b', '#191714', '#2a2724', '#36322e', '#14120f', '#e4dcc0', '#fabd2f'] },
  { family: 'monokai', en: 'Monokai', zh: 'Monokai',
    light: ['#f8f8f2', '#f0f0ea', '#ffffff', '#e8e8e2', '#f5f5ef', '#272822', '#f92672'],
    dark: ['#272822', '#1e1f1c', '#2f302a', '#3e3d32', '#1f201d', '#f8f8f2', '#f92672'] },
  { family: 'dracula', en: 'Dracula', zh: 'Dracula',
    light: ['#f7f7fb', '#ececf5', '#ffffff', '#e3e3ee', '#f2f2f8', '#282a36', '#bd93f9'],
    dark: ['#282a36', '#1e1f29', '#343746', '#44475a', '#20222c', '#f8f8f2', '#bd93f9'] },
  { family: 'catppuccin', en: 'Catppuccin', zh: 'Catppuccin',
    light: ['#eff1f5', '#e6e9ef', '#ffffff', '#dce0e8', '#e9ecf2', '#4c4f69', '#1e66f5'],
    dark: ['#1e1e2e', '#181825', '#313244', '#45475a', '#181825', '#cdd6f4', '#cba6f7'] },
  { family: 'tokyo-night', en: 'Tokyo Night', zh: '东京夜色',
    light: ['#f2f5ff', '#e9edf9', '#ffffff', '#dfe5f5', '#eef1fa', '#1a1b26', '#3457d5'],
    dark: ['#1a1b26', '#16161e', '#24283b', '#2f3549', '#16161e', '#c0caf5', '#7aa2f7'] },
  { family: 'rose-pine', en: 'Rosé Pine', zh: '玫瑰松',
    light: ['#fffaf3', '#faf4ed', '#fffaf3', '#f2e9e1', '#faf4ed', '#575279', '#907aa9'],
    dark: ['#191724', '#1f1d2e', '#26233a', '#403d52', '#1f1d2e', '#e0def4', '#c4a7e7'] },
  { family: 'ayu', en: 'Ayu', zh: 'Ayu',
    light: ['#fcfcfc', '#f3f4f5', '#ffffff', '#e8eaed', '#f7f8fa', '#5c6166', '#ff9940'],
    dark: ['#0f1419', '#0b0f14', '#131920', '#1f2933', '#0b0f14', '#e6e1cf', '#ff9940'] },
  { family: 'material', en: 'Material', zh: 'Material',
    light: ['#fafafa', '#f0f0f0', '#ffffff', '#e7e7e7', '#f5f5f5', '#212121', '#2196f3'],
    dark: ['#263238', '#1e272c', '#2e3b42', '#37474f', '#1c2429', '#eeffff', '#82aaff'] },
  { family: 'everforest', en: 'Everforest', zh: '森野',
    light: ['#fdf6e3', '#f4f0d9', '#fffbef', '#eae4cc', '#f7f2e0', '#5c6a72', '#8da101'],
    dark: ['#2d353b', '#232a2e', '#343f44', '#3d484d', '#232a2e', '#d3c6aa', '#a7c080'] },
  { family: 'kanagawa', en: 'Kanagawa', zh: '神奈川',
    light: ['#f2f0ee', '#e8e5e1', '#fbfaf8', '#ddd8d2', '#eeece8', '#54546d', '#7e9cd8'],
    dark: ['#1f1f28', '#16161d', '#2a2a37', '#363646', '#16161d', '#dcd7ba', '#7e9cd8'] },
  { family: 'mist', en: 'Mist', zh: '雾蓝',
    light: ['#f3f5f9', '#e9edf3', '#ffffff', '#edf1f7', '#e8ecf2', '#172033', '#2b6be0'],
    dark: ['#1a1f2b', '#141923', '#242c3b', '#303a4d', '#121722', '#dce4f2', '#6f9df5'] },
  { family: 'sage', en: 'Sage', zh: '鼠尾草',
    light: ['#f2f5f0', '#e7ece4', '#fbfcfa', '#edf1ea', '#e6ebe2', '#1d261f', '#3d8058'],
    dark: ['#1a201c', '#141a16', '#242d27', '#303d35', '#111713', '#dce8df', '#78b890'] },
  { family: 'mocha', en: 'Mocha', zh: '摩卡',
    light: ['#f4f1ec', '#e9e3d9', '#fffdf9', '#eee8de', '#f0ebe2', '#2b2620', '#b07a3c'],
    dark: ['#181826', '#12121e', '#232336', '#2e2e44', '#11111b', '#cdd6f4', '#cba6f7'] },
  { family: 'high-contrast', en: 'High contrast', zh: '高对比',
    light: ['#ffffff', '#f2f2f2', '#ffffff', '#e6e6e6', '#f5f5f5', '#000000', '#005fcc'],
    dark: ['#000000', '#0a0a0a', '#141414', '#262626', '#050505', '#ffffff', '#66b3ff'] },
];

export const PALETTE_THEMES: readonly PaletteTheme[] = SPECS.map((s) => ({
  family: s.family,
  name: { en: s.en, zh: s.zh },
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
