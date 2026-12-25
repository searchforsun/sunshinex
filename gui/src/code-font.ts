/**
 * 代码字体预设（与界面字体独立）：默认 + 常见流行等宽字体栈，去除系统回退近义冗余；控制 --font-mono，
 * 联动代码块、Monaco、xterm、Mermaid、raw 编辑器与 diff；持久走 localStorage + /app/gui-state。
 * 清单内拉丁字族全部随包内置（app.css @font-face）；平台专属族（SF Mono/Menlo/Consolas）经
 * font-availability 探测，本机未安装则下拉隐藏（避免选了回退到系统等宽、看起来没效果）。
 */
import { notifyUiPref } from './ui-pref-sync';
import { isSystemFontAvailable } from './font-availability';

export interface CodeFontPreset {
  readonly id: string;
  readonly en: string;
  readonly zh: string;
  readonly family: string;
  /** 本机系统字族候选名：全部缺失则下拉隐藏（内置字族/系统等宽不填） */
  readonly systemProbes?: readonly string[];
}

const CJK_FALLBACK = `'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace`;

/** 与 app.css :root --font-mono 缺省栈一致（default 预设清空内联覆写回落此值） */
export const DEFAULT_CODE_FAMILY = `'Geist Mono', ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, ${CJK_FALLBACK}`;

export const CODE_FONT_PRESETS: readonly CodeFontPreset[] = [
  { id: 'default', en: 'Default', zh: '默认', family: DEFAULT_CODE_FAMILY },
  { id: 'geist-mono', en: 'Geist Mono', zh: 'Geist Mono', family: `'Geist Mono', ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'jetbrains-mono', en: 'JetBrains Mono', zh: 'JetBrains Mono', family: `'JetBrains Mono', 'Cascadia Mono', ui-monospace, 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'fira-code', en: 'Fira Code', zh: 'Fira Code', family: `'Fira Code', ui-monospace, 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'cascadia-code', en: 'Cascadia Code', zh: 'Cascadia Code', family: `'Cascadia Code', 'Cascadia Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'google-sans-code', en: 'Google Sans Code', zh: 'Google Sans Code', family: `'Google Sans Code', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'consolas', en: 'Consolas', zh: 'Consolas', family: `consolas, 'Cascadia Mono', ui-monospace, menlo, ${CJK_FALLBACK}`, systemProbes: ['Consolas'] },
  { id: 'sf-mono', en: 'SF Mono', zh: 'SF Mono', family: `'SF Mono', 'SFMono-Regular', ui-monospace, menlo, monaco, ${CJK_FALLBACK}`, systemProbes: ['SF Mono'] },
  { id: 'menlo', en: 'Menlo', zh: 'Menlo', family: `menlo, monaco, 'SF Mono', ui-monospace, consolas, ${CJK_FALLBACK}`, systemProbes: ['Menlo'] },
  { id: 'source-code-pro', en: 'Source Code Pro', zh: 'Source Code Pro', family: `'Source Code Pro', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'ibm-plex-mono', en: 'IBM Plex Mono', zh: 'IBM Plex Mono', family: `'IBM Plex Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'roboto-mono', en: 'Roboto Mono', zh: 'Roboto Mono', family: `'Roboto Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'ubuntu-mono', en: 'Ubuntu Mono', zh: 'Ubuntu Mono', family: `'Ubuntu Mono', ubuntu, ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'inconsolata', en: 'Inconsolata', zh: 'Inconsolata', family: `'Inconsolata', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'hack', en: 'Hack', zh: 'Hack', family: `'Hack', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'victor-mono', en: 'Victor Mono', zh: 'Victor Mono', family: `'Victor Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'maple-mono', en: 'Maple Mono', zh: 'Maple Mono', family: `'Maple Mono', 'Maple Mono Normal', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'monaspace', en: 'Monaspace', zh: 'Monaspace', family: `'Monaspace Neon', 'Monaspace Argon', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'commit-mono', en: 'Commit Mono', zh: 'Commit Mono', family: `'Commit Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'intel-one-mono', en: 'Intel One Mono', zh: 'Intel One Mono', family: `'Intel One Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'system-mono', en: 'System Mono', zh: '系统等宽', family: `ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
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
