/**
 * 界面字体预设（常用在前，去除近义系统字体冗余）：只控制 --font-ui 与界面排版节奏，不影响代码等宽字体
 * （代码字体独立见 code-font.ts，控制 --font-mono）；持久走 localStorage + /app/gui-state 双写。
 * 覆盖聊天正文/思考/工具行、设置页、文件 md 预览等界面文字面；Monaco/xterm 经事件热更。
 * 清单内拉丁字族全部随包内置（app.css @font-face）；纯 CJK/平台专属字族经 font-availability 探测，
 * 本机未安装则下拉隐藏（避免选了回退到默认、看起来没效果）。
 */
import { notifyUiPref } from './ui-pref-sync';
import { isSystemFontAvailable } from './font-availability';

export type FontPreset =
  | 'default' | 'serif' | 'noto-serif' | 'roomy' | 'mono' | 'geist-ui' | 'system-mono-ui'
  | 'inter' | 'geist-sans' | 'roboto' | 'source-sans' | 'ibm-plex-sans' | 'mona-sans' | 'atkinson-legible'
  | 'lora' | 'yahei' | 'pingfang' | 'noto-sans' | 'misans' | 'lxgw-wenkai';

const KEY = 'sunshinex.font-preset';

const MONO = `'JetBrains Mono', 'Cascadia Mono', ui-monospace, 'SF Mono', menlo, consolas, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace`;
const GEIST_UI = `'Geist Mono', ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace`;
const SYSTEM_MONO_UI = `ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace`;
export const DEFAULT_UI_FAMILY = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
export const DEFAULT_BODY_WEIGHT = '400';
const INTER = `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const GEIST_SANS = `'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const IBM_PLEX_SANS = `'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const ROBOTO = `'Roboto', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const SOURCE_SANS = `'Source Sans 3', 'Source Sans Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const MONA_SANS = `'Mona Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const ATKINSON = `'Atkinson Hyperlegible', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const LORA = `'Lora', Georgia, 'Noto Serif SC', 'Noto Serif CJK SC', 'Songti SC', 'SimSun', serif`;
const MISANS = `'MiSans', 'MiSans Latin', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const LXGW_WENKAI = `'LXGW WenKai', 'LXGW WenKai Screen', 'Noto Serif SC', 'Noto Serif CJK SC', 'Songti SC', 'SimSun', serif`;
const SERIF = `Georgia, 'Times New Roman', 'Source Han Serif SC', 'Noto Serif SC', 'Noto Serif CJK SC', 'SimSun', serif`;
const NOTO_SERIF = `'Noto Serif SC', 'Source Han Serif SC', 'Noto Serif CJK SC', 'Songti SC', 'SimSun', serif`;
const PINGFANG = `'PingFang SC', 'Hiragino Sans GB', -apple-system, BlinkMacSystemFont, 'Microsoft YaHei', sans-serif`;
const YAHEI = `'Microsoft YaHei', 'PingFang SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
const NOTO_SANS = `'Noto Sans SC', 'Noto Sans CJK SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', sans-serif`;

/** 预设 → CSS 变量表；带节奏的档位同时落行高/段距 */
const PRESETS: Record<FontPreset, Record<string, string>> = {
  default: {},
  serif: {
    '--font-ui': SERIF, '--fw-body': '500', '--f-base-lh': '1.85', '--f-para-gap': '18px',
    '--f-body-lh': '1.9', '--f-tool': '14px', '--f-tool-lh': '1.7', '--f-code-lh': '1.7', '--f-code-pad': '10px 14px', '--f-think-lh': '1.85',
  },
  'noto-serif': {
    '--font-ui': NOTO_SERIF, '--fw-body': '500', '--f-base-lh': '1.85', '--f-para-gap': '18px',
    '--f-body-lh': '1.9', '--f-tool': '14px', '--f-tool-lh': '1.7', '--f-code-lh': '1.7', '--f-code-pad': '10px 14px', '--f-think-lh': '1.85',
  },
  roomy: {
    '--font-ui': INTER, '--f-base-lh': '1.9', '--f-para-gap': '26px',
    '--f-body-lh': '2', '--f-tool': '14px', '--f-tool-lh': '1.75', '--f-code-lh': '1.8', '--f-code-pad': '12px 16px', '--f-think-lh': '1.9',
  },
  mono: {
    '--font-ui': MONO, '--f-base-lh': '1.5', '--f-para-gap': '10px',
    '--f-body-lh': '1.55', '--f-tool': '14px', '--f-tool-lh': '1.4', '--f-code-lh': '1.45', '--f-code-pad': '6px 8px', '--f-think-lh': '1.45',
  },
  'geist-ui': { '--font-ui': GEIST_UI },
  'system-mono-ui': { '--font-ui': SYSTEM_MONO_UI },
  inter: { '--font-ui': INTER },
  'geist-sans': { '--font-ui': GEIST_SANS },
  roboto: { '--font-ui': ROBOTO },
  'source-sans': { '--font-ui': SOURCE_SANS },
  'ibm-plex-sans': { '--font-ui': IBM_PLEX_SANS },
  'mona-sans': { '--font-ui': MONA_SANS },
  'atkinson-legible': { '--font-ui': ATKINSON },
  lora: { '--font-ui': LORA },
  yahei: { '--font-ui': YAHEI },
  pingfang: { '--font-ui': PINGFANG },
  'noto-sans': { '--font-ui': NOTO_SANS },
  misans: { '--font-ui': MISANS },
  'lxgw-wenkai': { '--font-ui': LXGW_WENKAI },
};

const ALL_VARS = [...new Set(Object.values(PRESETS).flatMap((v) => Object.keys(v)))];

export interface FontPresetChoice {
  readonly v: FontPreset;
  readonly l: { en: string; zh: string };
  /** 本机系统字族候选名：全部缺失则下拉隐藏（内置字族/系统字栈/通用回退不填） */
  readonly systemProbes?: readonly string[];
}

export const FONT_PRESET_CHOICES: ReadonlyArray<FontPresetChoice> = [
  { v: 'default', l: { en: 'Default', zh: '默认' } },
  { v: 'serif', l: { en: 'Serif reading', zh: '衬线阅读' } },
  { v: 'noto-serif', l: { en: 'Noto Serif', zh: '思源宋体' }, systemProbes: ['Noto Serif SC', 'Source Han Serif SC', 'Noto Serif CJK SC'] },
  { v: 'roomy', l: { en: 'Roomy', zh: '宽松' } },
  { v: 'mono', l: { en: 'Terminal mono', zh: '终端等宽界面' } },
  { v: 'geist-ui', l: { en: 'Geist Mono', zh: 'Geist Mono' } },
  { v: 'system-mono-ui', l: { en: 'System mono', zh: '系统等宽界面' } },
  { v: 'inter', l: { en: 'Inter', zh: 'Inter' } },
  { v: 'geist-sans', l: { en: 'Geist', zh: 'Geist' } },
  { v: 'roboto', l: { en: 'Roboto', zh: 'Roboto' } },
  { v: 'source-sans', l: { en: 'Source Sans', zh: '思源黑体 Source Sans' } },
  { v: 'ibm-plex-sans', l: { en: 'IBM Plex Sans', zh: 'IBM Plex Sans' } },
  { v: 'mona-sans', l: { en: 'Mona Sans', zh: 'Mona Sans' } },
  { v: 'atkinson-legible', l: { en: 'Atkinson Hyperlegible', zh: 'Atkinson Hyperlegible' } },
  { v: 'lora', l: { en: 'Lora', zh: 'Lora' } },
  { v: 'yahei', l: { en: 'Microsoft YaHei', zh: '微软雅黑' }, systemProbes: ['Microsoft YaHei'] },
  { v: 'pingfang', l: { en: 'PingFang SC', zh: '苹方' }, systemProbes: ['PingFang SC'] },
  { v: 'noto-sans', l: { en: 'Noto Sans', zh: '思源黑体' }, systemProbes: ['Noto Sans SC', 'Noto Sans CJK SC'] },
  { v: 'misans', l: { en: 'MiSans', zh: '小米 MiSans' }, systemProbes: ['MiSans'] },
  { v: 'lxgw-wenkai', l: { en: 'LXGW WenKai', zh: '霞鹜文楷' }, systemProbes: ['LXGW WenKai', 'LXGW WenKai Screen'] },
];

/** 下拉可选清单：隐藏本机缺失的系统字族；当前选中项恒保留（跨机同步设置时触发器不空） */
export function visibleFontPresetChoices(current?: FontPreset): ReadonlyArray<FontPresetChoice> {
  return FONT_PRESET_CHOICES.filter(
    (p) => p.v === current || p.systemProbes === undefined || p.systemProbes.some(isSystemFontAvailable),
  );
}

export function readFontPreset(): FontPreset {
  try {
    const v = localStorage.getItem(KEY);
    return FONT_PRESET_CHOICES.some((p) => p.v === v) ? (v as FontPreset) : 'default';
  } catch {
    return 'default';
  }
}

export function applyFontPreset(p: FontPreset): void {
  notifyUiPref('fontPreset', p);
  const rootStyle = document.documentElement.style;
  const vars = PRESETS[p] ?? PRESETS.default;
  for (const name of ALL_VARS) {
    const v = vars[name];
    if (v === undefined) rootStyle.removeProperty(name);
    else rootStyle.setProperty(name, v);
  }
  try {
    localStorage.setItem(KEY, p);
  } catch {
    /* 隐私模式等持久化失败：仅内存态生效，不阻断 */
  }
  window.dispatchEvent(new CustomEvent('sunshinex:font-preset'));
}

/** 终端字体规格：family=--font-mono（含 code-font 内联覆写），size=--f-code */
export function terminalFontSpec(): { family: string; size: number } {
  let family = '';
  let size = 12;
  try {
    const cs = getComputedStyle(document.documentElement);
    family = cs.getPropertyValue('--font-mono').trim();
    size = parseFloat(cs.getPropertyValue('--f-code')) || 12;
  } catch {
    /* 非浏览器环境守卫 */
  }
  return { family: family || 'monospace', size };
}

export function codeFontSize(): number {
  try {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--f-code')) || 12;
  } catch {
    return 12;
  }
}

export function codeFontFamily(): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace';
  } catch {
    return 'monospace';
  }
}

function codeLineHeightPx(): number {
  let lh = 1.55;
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--f-code-lh').trim();
    const n = parseFloat(raw);
    if (Number.isFinite(n) && n > 0) lh = n;
  } catch {
    /* 非浏览器守卫 */
  }
  return Math.round(codeFontSize() * lh);
}

export function monacoCodeFontOptions(): { fontSize: number; fontFamily: string; lineHeight: number } {
  return { fontSize: codeFontSize(), fontFamily: codeFontFamily(), lineHeight: codeLineHeightPx() };
}

export function presetVars(p: FontPreset): Record<string, string> {
  return PRESETS[p] ?? {};
}
