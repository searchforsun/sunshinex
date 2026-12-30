/**
 * 运行中指示器样式（外观预设；GUI 本地偏好，双写 localStorage + /app/gui-state）：
 * 缺省保留既有转圈环，其余档位走单色产品意象与常见动态形态。
 * 生效方式=根节点 data-spinner（Mermaid 双件切换）+ RunSpinner 单件自带 data-spinner，
 * 一处切换全站同步换形；设置页方格样张以 preset 显式指定，各自独立演示。
 */
import { notifyUiPref } from './ui-pref-sync';

export type SpinnerPreset =
  | 'ring' | 'orbit' | 'sunburst' | 'pulse' | 'comet' | 'aurora'
  | 'galaxy' | 'morph' | 'binary' | 'dots' | 'wave' | 'radar';

export interface SpinnerPresetChoice {
  readonly id: SpinnerPreset;
  readonly name: { readonly en: string; readonly zh: string };
}

export const SPINNER_PRESETS: ReadonlyArray<SpinnerPresetChoice> = [
  { id: 'ring', name: { en: 'Ring', zh: '转圈' } },
  { id: 'orbit', name: { en: 'Orbit', zh: '星环' } },
  { id: 'sunburst', name: { en: 'Sunburst', zh: '日芒' } },
  { id: 'pulse', name: { en: 'Ripple', zh: '涟漪' } },
  { id: 'comet', name: { en: 'Comet', zh: '流光' } },
  { id: 'aurora', name: { en: 'Aurora', zh: '极光' } },
  { id: 'galaxy', name: { en: 'Galaxy', zh: '星系' } },
  { id: 'morph', name: { en: 'Morph', zh: '星变' } },
  { id: 'binary', name: { en: 'Binary', zh: '双星' } },
  { id: 'dots', name: { en: 'Dots', zh: '三点' } },
  { id: 'wave', name: { en: 'Waveform', zh: '声波' } },
  { id: 'radar', name: { en: 'Radar', zh: '雷达' } },
];

const KEY = 'sunshinex.spinner-preset';
export const SPINNER_PRESET_EVENT = 'sunshinex:spinner-preset';
const DEFAULT_PRESET: SpinnerPreset = 'ring';
const listeners = new Set<() => void>();
let memoryPreset: SpinnerPreset = DEFAULT_PRESET;

export function spinnerPresetOf(id: string): SpinnerPreset {
  return SPINNER_PRESETS.some((p) => p.id === id) ? (id as SpinnerPreset) : DEFAULT_PRESET;
}

export function readSpinnerPreset(): SpinnerPreset {
  try {
    memoryPreset = spinnerPresetOf(localStorage.getItem(KEY) ?? '');
  } catch {
    /* 隐私模式等读失败：沿用内存态（applySpinnerPreset 已写入） */
  }
  return memoryPreset;
}

/** RunSpinner 订阅入口（useSyncExternalStore）：切换预设时全站实例同拍换形 */
export function subscribeSpinnerPreset(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function applySpinnerPreset(id: string): void {
  const preset = spinnerPresetOf(id);
  memoryPreset = preset;
  notifyUiPref('spinnerPreset', preset);
  try {
    localStorage.setItem(KEY, preset);
  } catch {
    /* 隐私模式等持久化失败：仅内存态生效，不阻断 */
  }
  document.documentElement.dataset.spinner = preset;
  for (const fn of listeners) fn();
  window.dispatchEvent(new CustomEvent(SPINNER_PRESET_EVENT));
}
