import { ENTITY_TOKEN_PAD } from '../components/entity-ref';
import type { EntityRef } from '../components/entity-ref';
import { t } from '../i18n';

export type CreatorTarget =
  | 'skills' | 'agents' | 'teams' | 'mcp' | 'plugins' | 'external-agents'
  | 'providers' | 'voice-models' | 'prompts' | 'global-rules' | 'remote-hosts'
  | 'sunx' | 'sunx-group' | 'project' | 'channel' | 'custom-domain' | 'permissions';

const CREATOR_SKILLS: Record<CreatorTarget, { id: string; label: string }> = {
  skills: { id: 'sunshinex:skill-creator', label: 'skill-creator' },
  agents: { id: 'sunshinex:agent-creator', label: 'agent-creator' },
  teams: { id: 'sunshinex:team-creator', label: 'team-creator' },
  mcp: { id: 'sunshinex:mcp-creator', label: 'mcp-creator' },
  plugins: { id: 'sunshinex:plugin-creator', label: 'plugin-creator' },
  'external-agents': { id: 'sunshinex:external-agent-creator', label: 'external-agent-creator' },
  providers: { id: 'sunshinex:provider-creator', label: 'provider-creator' },
  'voice-models': { id: 'sunshinex:voice-creator', label: 'voice-creator' },
  prompts: { id: 'sunshinex:prompt-strategy-creator', label: 'prompt-strategy-creator' },
  'global-rules': { id: 'sunshinex:global-rules-creator', label: 'global-rules-creator' },
  'remote-hosts': { id: 'sunshinex:remote-host-creator', label: 'remote-host-creator' },
  sunx: { id: 'sunshinex:sunx-creator', label: 'sunx-creator' },
  'sunx-group': { id: 'sunshinex:sunx-creator', label: 'sunx-creator' },
  project: { id: 'sunshinex:project-creator', label: 'project-creator' },
  channel: { id: 'sunshinex:channel-creator', label: 'channel-creator' },
  'custom-domain': { id: 'sunshinex:custom-domain-creator', label: 'custom-domain-creator' },
  permissions: { id: 'sunshinex:security-creator', label: 'security-creator' },
};
export { CREATOR_SKILLS };
export function creatorEntity(target: CreatorTarget): EntityRef {
  const { id, label } = CREATOR_SKILLS[target];
  return { kind: 'skill', id, label };
}
export function creatorToken(target: CreatorTarget): string {
  return `⟦${ENTITY_TOKEN_PAD}${CREATOR_SKILLS[target].label}⟧`;
}
export function settingsCreateExample(target: CreatorTarget): string {
  return creatorToken(target);
}
/** 「在会话中解决」预填提示词：对应技能 token 开头 + 报错原文 + 简短排查说明。文案给用户看（输入框
 *  预填、发送前可编辑）——按当前界面语言 t() 求值，不用提示词单语口径 */
export function resolveInChatPrompt(target: CreatorTarget, errorText: string): string {
  const ask = t('Please look into this error and help me fix it.', '请排查并解决这个报错。');
  return `${creatorToken(target)}\n${errorText}\n${ask}`;
}
