/**
 * 代码主题（亮/暗成对、跟随界面主题自动切换）：代码块、文件预览、diff、行内代码等代码面底色与
 * 语法高亮令牌；选中项按模式分别持久化（codeThemeLight/codeThemeDark），界面主题切换即自动换用变体。
 */
import { notifyUiPref } from './ui-pref-sync';
import { mixHex, PALETTE_THEMES, type PaletteTokens, type ThemeMode } from './palette';
import { entryTexts } from './i18n';
import type { MessageKey } from './i18n';

export interface CodeTokens {
  readonly bg: string;
  readonly surface: string;
  readonly fg: string;
  readonly muted: string;
  readonly border: string;
  readonly comment: string;
  readonly keyword: string;
  readonly literal: string;
  readonly string: string;
  readonly variable: string;
  readonly attr: string;
  readonly name: string;
  readonly accent: string;
}

export interface CodeTheme {
  readonly id: string;
  readonly mode: ThemeMode;
  readonly name: { readonly en: string; readonly zh: string };
  readonly tokens: CodeTokens;
}

function syntaxOf(mode: ThemeMode, p: PaletteTokens): Pick<CodeTokens, 'comment' | 'keyword' | 'literal' | 'string' | 'variable' | 'attr' | 'name'> {
  if (mode === 'light') {
    return {
      comment: mixHex(p.fg, p.surfaceCode, 0.52),
      keyword: p.accent,
      literal: mixHex(p.accent, '#ac4f23', 0.55),
      string: mixHex(p.accent, '#3a843f', 0.6),
      variable: mixHex(p.accent, '#643cae', 0.55),
      attr: mixHex(p.accent, '#b8802b', 0.55),
      name: mixHex(p.accent, '#1f4e94', 0.5),
    };
  }
  return {
    comment: mixHex(p.fg, p.surfaceCode, 0.52),
    keyword: p.accent,
    literal: mixHex(p.accent, '#f1a275', 0.55),
    string: mixHex(p.accent, '#83d197', 0.6),
    variable: mixHex(p.accent, '#b897f4', 0.55),
    attr: mixHex(p.accent, '#f9dc78', 0.55),
    name: mixHex(p.accent, '#63a8f8', 0.5),
  };
}

const DEFAULT_SYNTAX_LIGHT = {
  comment: '#4f4f4f',
  keyword: '#ab4f7a',
  literal: '#ac4f23',
  string: '#3a843f',
  variable: '#643cae',
  attr: '#b8802b',
  name: '#1f4e94',
} as const;
const DEFAULT_SYNTAX_DARK = {
  comment: '#b9b9b9',
  keyword: '#f8a6c8',
  literal: '#f1a275',
  string: '#83d197',
  variable: '#b897f4',
  attr: '#f9dc78',
  name: '#63a8f8',
} as const;

/** 词库 key → 双语名（entryTexts 直读注册表，不随当前语言；代码主题名在模块期按此合成双语面） */
function namePairOf(key: MessageKey): { en: string; zh: string } {
  const texts = entryTexts(key);
  return { en: texts?.text.en ?? key, zh: texts?.text.zh ?? key };
}

function buildCodeTheme(
  slot: ThemeMode,
  src: ThemeMode,
  t: (typeof PALETTE_THEMES)[number],
  suffix?: MessageKey,
): CodeTheme {
  const p = t[src];
  const isDefault = t.family === 'default';
  const bg = isDefault ? (src === 'light' ? '#f9f9f9' : '#101010') : p.surfaceCode;
  const surface = isDefault ? (src === 'light' ? '#ffffff' : '#181818') : p.surface;
  const fg = p.fg;
  const syn = isDefault ? (src === 'light' ? DEFAULT_SYNTAX_LIGHT : DEFAULT_SYNTAX_DARK) : syntaxOf(src, p);
  const baseName = namePairOf(t.name);
  if (slot === src) {
    return {
      id: `${slot}-${t.family}`,
      mode: slot,
      name: baseName,
      tokens: {
        bg,
        surface,
        fg,
        muted: mixHex(fg, bg, 0.62),
        border: mixHex(fg, bg, 0.12),
        accent: p.accent,
        ...syn,
      },
    };
  }
  const suffixName = namePairOf(suffix!);
  return {
    id: `${slot}-x-${src}-${t.family}`,
    mode: slot,
    name: { en: `${baseName.en} ${suffixName.en}`, zh: `${baseName.zh}${suffixName.zh}` },
    tokens: {
      bg,
      surface,
      fg,
      muted: mixHex(fg, bg, 0.62),
      border: mixHex(fg, bg, 0.12),
      accent: p.accent,
      ...syn,
    },
  };
}

/** 跨极性补充：亮色界面可选少量暗色代码主题，暗色界面可选少量亮色代码主题 */
const CROSS_THEMES: Record<ThemeMode, ReadonlyArray<{ family: string; suffix: MessageKey }>> = {
  light: [
    { family: 'vscode', suffix: 'settings.codeTheme.crossSuffix.dark' },
    { family: 'one', suffix: 'settings.codeTheme.crossSuffix.dark' },
    { family: 'monokai', suffix: 'settings.codeTheme.crossSuffix.dark' },
    { family: 'dracula', suffix: 'settings.codeTheme.crossSuffix.dark' },
  ],
  dark: [
    { family: 'vscode', suffix: 'settings.codeTheme.crossSuffix.light' },
    { family: 'github', suffix: 'settings.codeTheme.crossSuffix.light' },
    { family: 'solarized', suffix: 'settings.codeTheme.crossSuffix.light' },
    { family: 'one', suffix: 'settings.codeTheme.crossSuffix.light' },
  ],
};

const BASE_CODE_FAMILIES = PALETTE_THEMES.filter((t) => t.family !== 'high-contrast');
const BY_FAMILY = new Map(PALETTE_THEMES.map((t) => [t.family, t]));

export const CODE_THEMES: readonly CodeTheme[] = [
  ...BASE_CODE_FAMILIES.flatMap((t) => [buildCodeTheme('light', 'light', t), buildCodeTheme('dark', 'dark', t)]),
  ...(['light', 'dark'] as const).flatMap((slot) => {
    const src: ThemeMode = slot === 'light' ? 'dark' : 'light';
    return CROSS_THEMES[slot].map((c) => buildCodeTheme(slot, src, BY_FAMILY.get(c.family)!, c.suffix));
  }),
];

const KEYS: Record<ThemeMode, string> = { light: 'sunshinex.code-theme-light', dark: 'sunshinex.code-theme-dark' };
const SYNC_KEYS: Record<ThemeMode, 'codeThemeLight' | 'codeThemeDark'> = { light: 'codeThemeLight', dark: 'codeThemeDark' };

export function codeThemesFor(mode: ThemeMode): readonly CodeTheme[] {
  return CODE_THEMES.filter((t) => t.mode === mode);
}

function modeNow(): ThemeMode {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function codeThemeOf(mode: ThemeMode, id: string): CodeTheme {
  return CODE_THEMES.find((t) => t.mode === mode && t.id === id) ?? CODE_THEMES.find((t) => t.id === `${mode}-default`)!;
}

export function readCodeTheme(mode: ThemeMode): string {
  try {
    return codeThemeOf(mode, localStorage.getItem(KEYS[mode]) ?? '').id;
  } catch {
    return `${mode}-default`;
  }
}

export function currentCodeTheme(): CodeTheme {
  const mode = modeNow();
  return codeThemeOf(mode, readCodeTheme(mode));
}

export function applyCodeTheme(): void {
  const theme = currentCodeTheme();
  const t = theme.tokens;
  const root = document.documentElement;
  root.dataset.codeTheme = theme.id;
  const vars: Record<string, string> = {
    '--sx-code-bg': t.bg,
    '--sx-code-surface': t.surface,
    '--sx-code-fg': t.fg,
    '--sx-code-muted': t.muted,
    '--sx-code-border': t.border,
    '--syntax-comment': t.comment,
    '--syntax-keyword': t.keyword,
    '--syntax-literal': t.literal,
    '--syntax-string': t.string,
    '--syntax-variable': t.variable,
    '--syntax-attr': t.attr,
    '--syntax-name': t.name,
  };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
}

export function setCodeTheme(mode: ThemeMode, id: string): void {
  const theme = codeThemeOf(mode, id);
  notifyUiPref(SYNC_KEYS[mode], theme.id);
  try {
    localStorage.setItem(KEYS[mode], theme.id);
  } catch {
    /* 隐私模式写失败静默 */
  }
  applyCodeTheme();
}
