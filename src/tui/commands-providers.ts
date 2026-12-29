import { listProviders } from '../catalog/providers';
import { msg } from '../i18n';
import { idleGuard, readListing } from './commands-common';
import type { SessionController } from './session';

// Task 20（Phase E）拆分件：/providers 只读清单卡（commands-model/commands-mcp 先例——handleSlash 骨架
// 只留分发）。读全走 catalog 单点（listProviders：密钥随条目回显,apiKeyPresent 供状态点）；TUI 不做表单
// （缺省裁定，与 brief 一致）：写面（upsert/model/密钥）引导 CLI sunshinex providers ... 或 $EDITOR
// settings.json——TUI 面板零写盘。

/** /providers：模型提供方清单卡——源名/模型数/密钥在场状态/默认标记（默认恒 choices[0] 所属源，
 *  §15 缺省模型 = 首源首模型）+ 编辑引导行。未配置 providers 时给配置指引（/model 无卡同款引导面）。
 *  读面遏制与 idle 守卫走 commands-common 单点（D87 收口补齐本文件手写件）；名词注入。 */
const NOUN = 'tui.catalog.noun.providers' as const;

export function providersPanel(ctrl: SessionController): void {
  if (!idleGuard(ctrl, 'providers')) return;
  const listing = readListing(ctrl, NOUN, () => listProviders(ctrl.root));
  if (listing === undefined) return; // 读面遏制已出错误行
  const { providers, choices, warnings } = listing;
  if (providers.length === 0) {
    ctrl.pushNotice(msg('tui.provider.empty'), 'warn');
    return;
  }
  // 默认源 = choices[0]（首源首模型）所属 provider；choices 空（源存在但全部畸形被装载面跳过）→ 无默认标注
  const defaultProvider = choices[0]?.provider;
  const lines = [msg('tui.provider.listHeader', { count: providers.length })];
  for (const p of providers) {
    const isDefault = p.name === defaultProvider;
    const key = p.apiKeyPresent ? msg('tui.provider.keyPresent') : msg('tui.provider.keyMissing');
    lines.push(`- ${p.name}${isDefault ? ` · ${msg('tui.common.defaultBadge')}` : ''} — ${p.models.length} ${msg('tui.provider.modelsCount')} · ${key}`);
  }
  for (const w of warnings) lines.push(msg('tui.common.warningLine', { warning: w }));
  lines.push(msg('tui.provider.editHint'));
  ctrl.pushNotice(lines.join('\n'));
}
