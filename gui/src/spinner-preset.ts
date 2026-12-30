/**
 * 运行中指示器样式（外观预设；GUI 本地偏好，双写 localStorage + /app/gui-state）：
 * 缺省保留既有转圈环，其余档位走单色产品意象与常见动态形态（星环/日芒/脉动/流光/声波/三点/扫描/弹跳/双星）。
 * 生效方式=根节点 data-spinner + 全局 RunSpinner 单件，一处切换全站运行中指示器同步换形。
 */
import { notifyUiPref } from './ui-pref-sync';

export type SpinnerPreset = 'ring' | 'orbit' | 'sunburst' | 'pulse' | 'comet' | 'wave' | 'dots' | 'scan' | 'bounce' | 'binary';

export interface SpinnerPresetChoice {
  readonly id: SpinnerPreset;
  readonly name: { readonly en: string; readonly zh: string };
}

export const SPINNER_PRESETS: ReadonlyArray<SpinnerPresetChoice> = [
  { id: 'ring', name: { en: 'Ring', zh: '转圈' } },
  { id: 'orbit', name: { en: 'Orbit', zh: '星环' } },
  { id: 'sunburst', name: { en: 'Sunburst', zh: '日芒' } },
  { id: 'pulse', name: { en: 'Pulse', zh: '脉动' } },
  { id: 'comet', name: { en: 'Comet', zh: '流光' } },
  { id: 'wave', name: { en: 'Waveform', zh: '声波' } },
  { id: 'dots', name: { en: 'Dots', zh: '三点' } },
  { id: 'scan', name: { en: 'Scan', zh: '扫描' } },
  { id: 'bounce', name: { en: 'Bounce', zh: '弹跳' } },
  { id: 'binary', name: { en: 'Binary', zh: '双星' } },
];

const KEY = 'sunshinex.spinner-preset';
export const SPINNER_PRESET_EVENT = 'sunshinex:spinner-preset';
const DEFAULT_PRESET: SpinnerPreset = 'ring';

export function spinnerPresetOf(id: string): SpinnerPreset {
  return SPINNER_PRESETS.some((p) => p.id === id) ? (id as SpinnerPreset) : DEFAULT_PRESET;
}

export function readSpinnerPreset(): SpinnerPreset {
  try {
    return spinnerPresetOf(localStorage.getItem(KEY) ?? '');
  } catch {
    return DEFAULT_PRESET;
  }
}

export function applySpinnerPreset(id: string): void {
  const preset = spinnerPresetOf(id);
  notifyUiPref('spinnerPreset', preset);
  try {
    localStorage.setItem(KEY, preset);
  } catch {
    /* 隐私模式等持久化失败：仅内存态生效，不阻断 */
  }
  document.documentElement.dataset.spinner = preset;
  window.dispatchEvent(new CustomEvent(SPINNER_PRESET_EVENT));
}
