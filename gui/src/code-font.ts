/**
 * 代码字体预设（与界面字体独立）：默认 + 常见流行等宽字体栈，去除系统回退近义冗余；控制 --font-mono，
 * 联动代码块、Monaco、xterm、Mermaid、raw 编辑器与 diff；持久走 localStorage + /app/gui-state。
 * 清单内拉丁字族全部随包内置（app.css @font-face）；平台专属族（SF Mono/Menlo/Consolas）经
 * font-availability 探测，本机未安装则下拉隐藏（避免选了回退到系统等宽、看起来没效果）。
 */
import { notifyUiPref } from './ui-pref-sync';
import { isSystemFontAvailable } from './font-availability';
import type { MessageKey } from './i18n';

export interface CodeFontPreset {
  readonly id: string;
  /** 预设名=词库 key（渲染期 msg 求值） */
  readonly label: MessageKey;
  readonly family: string;
  /** 本机系统字族候选名：全部缺失则下拉隐藏（内置字族/系统等宽不填） */
  readonly systemProbes?: readonly string[];
}

const CJK_FALLBACK = `'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace`;

/** 与 app.css :root --font-mono 缺省栈一致（default 预设清空内联覆写回落此值） */
export const DEFAULT_CODE_FAMILY = `'Geist Mono', ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, ${CJK_FALLBACK}`;

export const CODE_FONT_PRESETS: readonly CodeFontPreset[] = [
  { id: 'default', label: 'settings.codeFont.default', family: DEFAULT_CODE_FAMILY },
  { id: 'geist-mono', label: 'settings.codeFont.geistMono', family: `'Geist Mono', ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'jetbrains-mono', label: 'settings.codeFont.jetbrainsMono', family: `'JetBrains Mono', 'Cascadia Mono', ui-monospace, 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'fira-code', label: 'settings.codeFont.firaCode', family: `'Fira Code', ui-monospace, 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'cascadia-code', label: 'settings.codeFont.cascadiaCode', family: `'Cascadia Code', 'Cascadia Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'google-sans-code', label: 'settings.codeFont.googleSansCode', family: `'Google Sans Code', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'consolas', label: 'settings.codeFont.consolas', family: `consolas, 'Cascadia Mono', ui-monospace, menlo, ${CJK_FALLBACK}`, systemProbes: ['Consolas'] },
  { id: 'sf-mono', label: 'settings.codeFont.sfMono', family: `'SF Mono', 'SFMono-Regular', ui-monospace, menlo, monaco, ${CJK_FALLBACK}`, systemProbes: ['SF Mono'] },
  { id: 'menlo', label: 'settings.codeFont.menlo', family: `menlo, monaco, 'SF Mono', ui-monospace, consolas, ${CJK_FALLBACK}`, systemProbes: ['Menlo'] },
  { id: 'source-code-pro', label: 'settings.codeFont.sourceCodePro', family: `'Source Code Pro', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'ibm-plex-mono', label: 'settings.codeFont.ibmPlexMono', family: `'IBM Plex Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'roboto-mono', label: 'settings.codeFont.robotoMono', family: `'Roboto Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'ubuntu-mono', label: 'settings.codeFont.ubuntuMono', family: `'Ubuntu Mono', ubuntu, ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'inconsolata', label: 'settings.codeFont.inconsolata', family: `'Inconsolata', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'hack', label: 'settings.codeFont.hack', family: `'Hack', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'victor-mono', label: 'settings.codeFont.victorMono', family: `'Victor Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'maple-mono', label: 'settings.codeFont.mapleMono', family: `'Maple Mono', 'Maple Mono Normal', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'monaspace', label: 'settings.codeFont.monaspace', family: `'Monaspace Neon', 'Monaspace Argon', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'commit-mono', label: 'settings.codeFont.commitMono', family: `'Commit Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'intel-one-mono', label: 'settings.codeFont.intelOneMono', family: `'Intel One Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'system-mono', label: 'settings.codeFont.systemMono', family: `ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
];

const KEY = 'sunshinex.code-font';

export function codeFontPresetOf(id: string): CodeFontPreset {
  return CODE_FONT_PRESETS.find((p) => p.id === id) ?? CODE_FONT_PRESETS[0]!;
}

/** 下拉可选清单：隐藏本机缺失的平台专属族；当前选中项恒保留（跨机同步设置时触发器不空） */
export function visibleCodeFontPresets(current?: string): readonly CodeFontPreset[] {
  return CODE_FONT_PRESETS.filter(
    (p) => p.id === current || p.systemProbes === undefined || p.systemProbes.some(isSystemFontAvailable),
  );
}

export function readCodeFont(): string {
  try {
    const v = localStorage.getItem(KEY);
    return CODE_FONT_PRESETS.some((p) => p.id === v) ? v! : CODE_FONT_PRESETS[0]!.id;
  } catch {
    return CODE_FONT_PRESETS[0]!.id;
  }
}

export function applyCodeFont(id: string): void {
  const preset = codeFontPresetOf(id);
  notifyUiPref('codeFont', preset.id);
  if (preset.id === 'default') document.documentElement.style.removeProperty('--font-mono');
  else document.documentElement.style.setProperty('--font-mono', preset.family);
  try {
    localStorage.setItem(KEY, preset.id);
  } catch {
    /* 隐私模式写失败静默 */
  }
  // Monaco/xterm/Mermaid 与设置行经同一事件热更代码字体（持久化先落，监听方实时读盘得新值）
  window.dispatchEvent(new CustomEvent('sunshinex:font-preset'));
}
