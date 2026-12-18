/**
 * 内置插件展示名/描述双语单点（对齐 tool-names 同族做法）：插件 manifest 的 name/description
 * 是单语字符串（第三方插件原样展示），内置插件（随仓 browser-use / computer-use / sunshinex）
 * 在设置页按当前语言渲染——否则英文界面露出中文名（「浏览器操作」「桌面操作」），中文界面
 * 露出英文名。未知/用户插件（source!=='builtin' 或 id 未登记）一律透传 manifest 原文。
 */
import { t } from './i18n';

interface BuiltinPluginLabel {
  readonly name: readonly [en: string, zh: string];
  readonly description: readonly [en: string, zh: string];
}

const BUILTIN_PLUGIN_LABELS: Record<string, BuiltinPluginLabel> = {
  'browser-use': {
    name: ['Browser control', '浏览器操作'],
    description: [
      'Browser automation: lets the model open and operate web pages — clicking, filling forms, screenshots and more.',
      '浏览器自动化：让模型打开和操作网页，自动完成点击、填表、截图等任务',
    ],
  },
  'computer-use': {
    name: ['Desktop control', '桌面操作'],
    description: [
      'Windows desktop observation and control (UIA structured first, screenshot fallback)',
      'Windows 桌面观察与操作（UIA 结构化优先 + 截屏兜底）',
    ],
  },
  sunshinex: {
    name: ['Sunshinex built-in skills', 'Sunshinex 内置技能'],
    description: [
      'Built-in skills shipped with sunshinex: demand shaping, adversarial review, catch-up briefs and ledger audit.',
      'Sunshinex 内置技能：需求澄清、对抗评审、进度简报与台账审计。',
    ],
  },
};

/** 插件展示名/描述：内置插件随语言双语渲染，其余原样透传 manifest */
export function pluginLabelsOf(p: { id: string; name: string; description: string; source?: string }): { name: string; description: string } {
  if (p.source !== 'builtin') return { name: p.name, description: p.description };
  const hit = BUILTIN_PLUGIN_LABELS[p.id];
  if (hit === undefined) return { name: p.name, description: p.description };
  return { name: t(hit.name[0], hit.name[1]), description: t(hit.description[0], hit.description[1]) };
}
