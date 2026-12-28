/**
 * 内置插件展示名/描述双语单点（对齐 tool-names 同族做法）：插件 manifest 的 name/description
 * 是单语字符串（第三方插件原样展示），内置插件（随仓 browser-use / computer-use / sunshinex）
 * 在设置页按当前语言渲染——否则英文界面露出中文名（「浏览器操作」「桌面操作」），中文界面
 * 露出英文名。未知/用户插件（source!=='builtin' 或 id 未登记）一律透传 manifest 原文。
 * 键面 plugin.name.* / plugin.desc.*（P4b 批14 词库收编，Task 4 评审建议）。
 */
import { msg } from './i18n';
import type { MessageKey } from './i18n';

interface BuiltinPluginLabel {
  readonly name: MessageKey;
  readonly description: MessageKey;
}

const BUILTIN_PLUGIN_LABELS: Record<string, BuiltinPluginLabel> = {
  'browser-use': {
    name: 'plugin.name.browserUse',
    description: 'plugin.desc.browserUse',
  },
  'computer-use': {
    name: 'plugin.name.computerUse',
    description: 'plugin.desc.computerUse',
  },
  sunshinex: {
    name: 'plugin.name.sunshinex',
    description: 'plugin.desc.sunshinex',
  },
};

/** 插件展示名/描述：内置插件随语言双语渲染，其余原样透传 manifest */
export function pluginLabelsOf(p: { id: string; name: string; description: string; source?: string }): { name: string; description: string } {
  if (p.source !== 'builtin') return { name: p.name, description: p.description };
  const hit = BUILTIN_PLUGIN_LABELS[p.id];
  if (hit === undefined) return { name: p.name, description: p.description };
  return { name: msg(hit.name), description: msg(hit.description) };
}
