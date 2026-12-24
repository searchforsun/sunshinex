/**
 * 代码字体预设（与界面字体独立）：默认 + 20 套等宽字体栈，常用在前；控制 --font-mono，
 * 联动代码块、Monaco、xterm、Mermaid、raw 编辑器与 diff；持久走 localStorage + /app/gui-state。
 */
import { notifyUiPref } from './ui-pref-sync';

export interface CodeFontPreset {
  readonly id: string;
  readonly en: string;
  readonly zh: string;
  readonly family: string;
}

const CJK_FALLBACK = `'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace`;

/** 与 app.css :root --font-mono 缺省栈一致（default 预设清空内联覆写回落此值） */
export const DEFAULT_CODE_FAMILY = `'Geist Mono', ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, 'Microsoft YaHei', monospace`;

export const CODE_FONT_PRESETS: readonly CodeFontPreset[] = [
  { id: 'default', en: 'Default', zh: '默认', family: DEFAULT_CODE_FAMILY },
  { id: 'geist-mono', en: 'Geist Mono', zh: 'Geist Mono', family: `'Geist Mono', ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'jetbrains-mono', en: 'JetBrains Mono', zh: 'JetBrains Mono', family: `'JetBrains Mono', 'Cascadia Mono', ui-monospace, 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'cascadia-code', en: 'Cascadia Code', zh: 'Cascadia Code', family: `'Cascadia Code', 'Cascadia Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'fira-code', en: 'Fira Code', zh: 'Fira Code', family: `'Fira Code', ui-monospace, 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
  { id: 'consolas', en: 'Consolas', zh: 'Consolas', family: `consolas, 'Cascadia Mono', ui-monospace, menlo, ${CJK_FALLBACK}` },
  { id: 'sf-mono', en: 'SF Mono', zh: 'SF Mono', family: `'SF Mono', 'SFMono-Regular', ui-monospace, menlo, monaco, ${CJK_FALLBACK}` },
  { id: 'menlo', en: 'Menlo', zh: 'Menlo', family: `menlo, monaco, 'SF Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'source-code-pro', en: 'Source Code Pro', zh: 'Source Code Pro', family: `'Source Code Pro', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'ibm-plex-mono', en: 'IBM Plex Mono', zh: 'IBM Plex Mono', family: `'IBM Plex Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'roboto-mono', en: 'Roboto Mono', zh: 'Roboto Mono', family: `'Roboto Mono', ui-monospace, 'SF Mono', consolas, ${CJK_FALLBACK}` },
  { id: 'ubuntu-mono', en: 'Ubuntu Mono', zh: 'Ubuntu Mono', family: `'Ubuntu Mono', ubuntu, ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'inconsolata', en: 'Inconsolata', zh: 'Inconsolata', family: `inconsolata, ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'hack', en: 'Hack', zh: 'Hack', family: `hack, ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'victor-mono', en: 'Victor Mono', zh: 'Victor Mono', family: `'Victor Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'noto-sans-mono', en: 'Noto Sans Mono', zh: 'Noto Sans Mono', family: `'Noto Sans Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'dejavu-sans-mono', en: 'DejaVu Sans Mono', zh: 'DejaVu Sans Mono', family: `'DejaVu Sans Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'liberation-mono', en: 'Liberation Mono', zh: 'Liberation Mono', family: `'Liberation Mono', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'lucida-console', en: 'Lucida Console', zh: 'Lucida Console', family: `'Lucida Console', ui-monospace, consolas, ${CJK_FALLBACK}` },
  { id: 'courier-new', en: 'Courier New', zh: 'Courier New', family: `'Courier New', courier, ui-monospace, ${CJK_FALLBACK}` },
  { id: 'system-mono', en: 'System Mono', zh: '系统等宽', family: `ui-monospace, 'SFMono-Regular', 'SF Mono', menlo, consolas, ${CJK_FALLBACK}` },
];

const KEY = 'sunshinex.code-font';

export function codeFontPresetOf(id: string): CodeFontPreset {
  return CODE_FONT_PRESETS.find((p) => p.id === id) ?? CODE_FONT_PRESETS[0]!;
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
