/**
 * 运行中指示器样式（外观预设；GUI 本地偏好，双写 localStorage + /app/gui-state）：
 * 仅作用于任务运行中指示器（运行中会话/任务状态/目标/任务板/后台任务等）；缺省保留既有转圈环，
 * 其余档位为单色线框动效与 Sunx 产品图标动态。普通按钮 loading 与内容占位加载不消费本预设。生效方式=根节点 data-spinner（Mermaid 双件切换）+ RunSpinner 单件自带 data-spinner，
 * 一处切换全站同步换形；设置页方格样张以 preset 显式指定，各自独立演示。
 */
import { notifyUiPref } from './ui-pref-sync';

export type SpinnerPreset =
  | 'ring' | 'dualring' | 'streak' | 'globe' | 'pulse' | 'particles'
  | 'matrix' | 'hexagram' | 'spiral' | 'trail' | 'gyro' | 'sunx';

export interface SpinnerPresetChoice {
  readonly id: SpinnerPreset;
  readonly name: { readonly en: string; readonly zh: string };
}

export const SPINNER_PRESETS: ReadonlyArray<SpinnerPresetChoice> = [
  { id: 'ring', name: { en: 'Ring', zh: '转圈' } },
  { id: 'sunx', name: { en: 'Sunx', zh: '产品图标' } },
  { id: 'dualring', name: { en: 'Dual ring', zh: '双环对旋' } },
  { id: 'streak', name: { en: 'Ring streak', zh: '环形流光' } },
  { id: 'globe', name: { en: 'Wireframe globe', zh: '线框球' } },
  { id: 'pulse', name: { en: 'Energy pulse', zh: '能量脉冲环' } },
  { id: 'particles', name: { en: 'Particle pull', zh: '粒子吸附' } },
  { id: 'matrix', name: { en: 'Dot matrix', zh: '晶格点阵' } },
  { id: 'hexagram', name: { en: 'Hexagram', zh: '双三角叠加' } },
  { id: 'spiral', name: { en: 'Data spiral', zh: '数据流螺旋' } },
  { id: 'trail', name: { en: 'Aurora trail', zh: '极光拖尾' } },
  { id: 'gyro', name: { en: 'Gyroscope', zh: '陀螺仪三轴环' } },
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
