/**
 * 外置智能体呈现面单点（设置页与会话呈现面同向消费）：
 * ①七家直装预置注册表（与主仓 EXTERNAL_AGENT_PRESETS 直装家族键序同序）——id→command 对位、
 *   预置 logo svg 原文（assets/agents/*.svg ?raw 内联，fill=currentColor 随主题换色）与预置显示名；
 * ②十三家 npx ACP 预置特征镜像（与主仓 EXTERNAL_AGENT_PRESETS npx 家族同值）：command 全走
 *   npx、command 一对一对位失效——区分特征唯一在 args '-y' 后的 package@version 串（版本钉
 *   主仓表值，漂移由 ext-agent-logos.test.ts 镜像锚拦截）；
 * ③条目 {command,args} → 预置 id/logo/名查表（custom/表外/版本漂移 = undefined → 调用侧
 *   lucide Bot 兜底；logo 别名面 claude-acp←claude-code、codex-acp←codex 复用同族 svg）；
 * ④外置条目注册表（GUI 轻量镜像）：外置 runner 转发事件经 runner 单点盖戳 payload.externalAgent=条目 id，
 *   呈现面按 id 查 {command,args} 出产品图标；
 * ⑤label → 外置条目 id 会话级路由表：runner 事件盖戳 / teammate-created / spawn 入参回填——
 *   实体芯片、消息气泡、通道行等只持 label 的呈现面按此出产品标（会话切换即清，防跨会话同名误标）。
 * 填充点：ExternalAgentsPane 装载（settings 回读）与 Chat 挂载一次性 effect（daemon 缓存读，廉价）。
 */
import codexLogo from './assets/agents/codex.svg?raw';
import claudeCodeLogo from './assets/agents/claude-code.svg?raw';
import opencodeLogo from './assets/agents/opencode.svg?raw';
import dshLogo from './assets/agents/dsh.svg?raw';
import antigravityLogo from './assets/agents/antigravity.svg?raw';
import grokLogo from './assets/agents/grok.svg?raw';
import glmLogo from './assets/agents/glm.svg?raw';

/** 七家直装预置（id + 显示名 + logo 原文） */
export const PRESET_LOGOS: ReadonlyArray<{ readonly id: string; readonly name: string; readonly svg: string }> = [
  { id: 'codex', name: 'Codex', svg: codexLogo },
  { id: 'claude-code', name: 'Claude Code', svg: claudeCodeLogo },
  { id: 'opencode', name: 'OpenCode', svg: opencodeLogo },
  { id: 'dsh', name: 'DeepSeek Harness', svg: dshLogo },
  { id: 'antigravity', name: 'Antigravity', svg: antigravityLogo },
  { id: 'grok', name: 'Grok Build', svg: grokLogo },
  { id: 'glm', name: 'GLM Agent', svg: glmLogo },
];

/** 预置 id → 特征 command（主仓 EXTERNAL_AGENT_PRESETS 直装家族对位键；仅用于把 presets/条目行映回预置 id；
 *  npx 不在此对位——13 家共享 command，走 presetIdOfEntry 的 args 特征面） */
const PRESET_COMMANDS: Readonly<Record<string, string>> = {
  codex: 'codex',
  'claude-code': 'claude',
  opencode: 'opencode',
  dsh: 'dsh',
  antigravity: 'antigravity',
  grok: 'grok',
  glm: 'glm-acp-agent',
};

/** 十三家 npx ACP 预置特征镜像（id → token/显示名；token=主仓表 args '-y' 后的 package@version 串，
 *  2026-12-25 Registry 快照同值） */
const PRESET_NPX: Readonly<Record<string, { readonly token: string; readonly name: string }>> = {
  'claude-acp': { token: '@agentclientprotocol/claude-agent-acp@0.119.2', name: 'Claude ACP' },
  'codex-acp': { token: '@agentclientprotocol/codex-acp@2.18.0', name: 'Codex ACP' },
  gemini: { token: '@google/gemini-cli@0.74.1', name: 'Gemini CLI' },
  copilot: { token: '@github/copilot@1.0.129', name: 'GitHub Copilot' },
  'qwen-code': { token: '@qwen-code/qwen-code@0.31.1', name: 'Qwen Code' },
  'kimi-code': { token: '@moonshotai/kimi-code@2.11.0', name: 'Kimi Code' },
  cline: { token: 'cline@3.0.77', name: 'Cline' },
  auggie: { token: '@augmentcode/auggie@1.3.1', name: 'Auggie' },
  droid: { token: 'droid@1.42.0', name: 'Droid' },
  kilo: { token: '@kilocode/cli@7.8.32', name: 'Kilo Code' },
  qoder: { token: '@qoder-ai/qodercli@1.2.5', name: 'Qoder' },
  'pi-acp': { token: 'pi-acp@0.36.0', name: 'Pi ACP' },
  'minimax-code': { token: '@minimax-ai/code-acp@0.9.2', name: 'MiniMax Code' },
};

/** logo 别名（无专属 svg 预置复用同族产品标） */
const PRESET_LOGO_ALIASES: Readonly<Record<string, string>> = {
  'claude-acp': 'claude-code',
  'codex-acp': 'codex',
};

/** 预置对位条目形状（外置条目镜像与 server presets 行的最小公共面；preset=盘上来源键，
 *  registry 初始化回写更新版本 args 后仍能对位回预置） */
export interface ExtAgentEntryRef {
  readonly preset?: string;
  readonly command: string;
  readonly args?: readonly string[];
}

/** command → 预置 id（直装家族面;custom/自填 command = 无预置 → undefined） */
export function presetIdOfCommand(command: string): string | undefined {
  return Object.keys(PRESET_COMMANDS).find((id) => PRESET_COMMANDS[id] === command);
}

/** npx 条目特征 token：args 中首个非 '-y' 段（缺省 npx 安装形态 '-y' 后即 package@version 串） */
function npxTokenOf(args: readonly string[] | undefined): string | undefined {
  return args?.find((a) => a !== '-y');
}

/** 条目 → 预置 id（对位单点）：盘上 preset 来源键命中即优先（registry 初始化回写版本 args 仍归位）；
 *  否则按 command 精确对位（7 家直装家族），command='npx' 时按 args 特征对位（13 家 ACP 家族全走
 *  npx）——token 精确等于才算命中，未知包/版本漂移 = 表外 → undefined → 调用侧 lucide Bot 兜底 */
export function presetIdOfEntry(e: ExtAgentEntryRef): string | undefined {
  if (e.preset !== undefined && (PRESET_COMMANDS[e.preset] !== undefined || PRESET_NPX[e.preset] !== undefined)) return e.preset;
  if (e.command !== 'npx') return presetIdOfCommand(e.command);
  const token = npxTokenOf(e.args);
  if (token === undefined) return undefined;
  return Object.keys(PRESET_NPX).find((id) => PRESET_NPX[id].token === token);
}

/** 预置 id → logo 原文（别名复用同族产品标;表外 id = undefined） */
export function presetLogoOf(presetId: string): string | undefined {
  const target = PRESET_LOGO_ALIASES[presetId] ?? presetId;
  return PRESET_LOGOS.find((p) => p.id === target)?.svg;
}

/** 预置 id → 显示名（直装家族出 PRESET_LOGOS 名、npx 家族出镜像名;表外 id = undefined） */
export function presetNameOf(presetId: string): string | undefined {
  return PRESET_LOGOS.find((p) => p.id === presetId)?.name ?? PRESET_NPX[presetId]?.name;
}

/** 条目 → 预置 logo 原文（entry 对位——npx 家族同出;custom/表外 = undefined → 调用侧 Bot 兜底） */
export function presetLogoOfEntry(e: ExtAgentEntryRef): string | undefined {
  const presetId = presetIdOfEntry(e);
  return presetId === undefined ? undefined : presetLogoOf(presetId);
}

/** 条目 → 预置显示名（entry 对位;custom/表外 = undefined） */
export function presetNameOfEntry(e: ExtAgentEntryRef): string | undefined {
  const presetId = presetIdOfEntry(e);
  return presetId === undefined ? undefined : presetNameOf(presetId);
}

/** command → 预置 logo 原文（执行器下拉 leading 消费;custom/表外 = undefined） */
export function externalLogoOf(command: string): string | undefined {
  const presetId = presetIdOfCommand(command);
  return presetId === undefined ? undefined : presetLogoOf(presetId);
}

/** command → 预置显示名（类型锁定回显;custom/表外 = undefined → 显示「自定义」） */
export function externalPresetNameOf(command: string): string | undefined {
  const presetId = presetIdOfCommand(command);
  return presetId === undefined ? undefined : presetNameOf(presetId);
}

let entries: Array<{ id: string; preset?: string; command: string; args: string[] }> = [];

/** 外置条目注册表回灌（preset 来源键随行优先对位；args 特征兜底——npx 家族 logo 对位特征在 args;
 *  缺省归空数组兼容旧调用面） */
export function setExtAgentEntries(list: Array<{ id: string; preset?: string; command: string; args?: string[] }>): void {
  entries = list.map((e) => ({ id: e.id, ...(e.preset !== undefined ? { preset: e.preset } : {}), command: e.command, args: e.args ?? [] }));
}

/** 条目 id → {preset, command, args}（呈现面 entry 对位单点;未登记/undefined = undefined） */
export function extAgentEntryOf(id: string | undefined): { preset?: string; command: string; args: string[] } | undefined {
  if (id === undefined) return undefined;
  const e = entries.find((x) => x.id === id);
  return e !== undefined ? { ...(e.preset !== undefined ? { preset: e.preset } : {}), command: e.command, args: e.args } : undefined;
}

/** 外置条目 id -> 预置 logo 原文（会话呈现面产品图标路由单点——entry 对位，npx 家族按 args 特征命中;
 *  custom/未登记/undefined = undefined） */
export function extAgentLogoOf(id: string | undefined): string | undefined {
  const entry = extAgentEntryOf(id);
  return entry === undefined ? undefined : presetLogoOfEntry(entry);
}

/** 子智能体/团队成员 label -> 外置条目 id（会话级路由表）。会话切换经 resetSubagentExternals 清端——
 *  同名 label 在不同会话可指向不同条目（含内置同名），不清端则旧会话映射误标产品图标。 */
const labelExternal = new Map<string, string>();

export function noteSubagentExternal(label: string, externalAgent: string): void {
  if (label === '' || externalAgent === '') return;
  labelExternal.set(label, externalAgent);
}

/** 会话切换清端（App 活动会话变更 effect 调用） */
export function resetSubagentExternals(): void {
  labelExternal.clear();
}

export function extAgentIdOfLabel(label: string | undefined): string | undefined {
  if (label === undefined || label === '') return undefined;
  return labelExternal.get(label);
}

/** 外置条目 id 解析单点（呈现面回退序单源，D142②）：显式盖戳（payload.externalAgent/行字段）优先，
 *  其余候选按序走会话 label 路由表——五呈现面此前各自散写 2-3 级 `??` 链，回退序漂移即产品图标错标。 */
export function extAgentIdOf(external: string | undefined, ...labelCandidates: Array<string | undefined>): string | undefined {
  if (external !== undefined && external !== '') return external;
  for (const candidate of labelCandidates) {
    const hit = extAgentIdOfLabel(candidate);
    if (hit !== undefined) return hit;
  }
  return undefined;
}
