/**
 * 设置页默认值单点（展示面）：所有字段的默认值/默认选项用纯双语文本承载；
 * value 供 select 默认选项匹配与 switch 默认极性使用。默认值显示在控件占位/状态中，
 * 不在描述句重复书写，也不使用括号/破折号/方括号等特殊符号。
 */

export interface SettingDefaultDef {
  readonly en: string;
  readonly zh: string;
  /** select 选项值或 switch on/off 极性 */
  readonly value?: string;
}

export const SETTINGS_DEFAULTS: Readonly<Record<string, SettingDefaultDef>> = {
  language: { en: 'English', zh: 'English', value: 'en' },
  shell: { en: 'System default', zh: '系统默认' },
  projectsDir: { en: '~/.sunshinex/projects', zh: '~/.sunshinex/projects' },
  sunxDir: { en: '~/.sunshinex/sunx', zh: '~/.sunshinex/sunx' },
  channelsDir: { en: '~/.sunshinex/channels', zh: '~/.sunshinex/channels' },
  userSkillsDir: { en: '~/.sunshinex/skills', zh: '~/.sunshinex/skills' },
  globalAgents: { en: '~/.sunshinex', zh: '~/.sunshinex' },
  contextWindow: { en: '200000', zh: '200000' },
  maxTokens: { en: 'No limit', zh: '不设上限' },
  compactionThreshold: { en: '80', zh: '80' },
  toolOutputLimit: { en: '30000', zh: '30000' },
  toolOutputPreview: { en: '6000', zh: '6000' },
  subagentModel: { en: 'Follow main conversation', zh: '跟随主对话' },
  subagentReasoningEffort: { en: 'Follow main conversation', zh: '跟随主对话' },
  subagentTokenCap: { en: 'No limit', zh: '不设上限' },
  teamTokenCap: { en: 'No limit', zh: '不设上限' },
  agentTeams: { en: 'On', zh: '开启', value: 'on' },
  maxSteps: { en: '400', zh: '400' },
  maxLoopIterations: { en: '200', zh: '200' },
  maxGraphNodes: { en: '1000', zh: '1000' },
  maxWakeChain: { en: '10', zh: '10' },
  readFence: { en: 'off', zh: '关闭', value: 'off' },
  sandbox: { en: 'off', zh: '关闭', value: 'off' },
  isolation: { en: 'auto', zh: '自动', value: 'auto' },
  networkPolicy: { en: 'off', zh: '关闭', value: 'off' },
  autoMemory: { en: 'on', zh: '开启', value: 'on' },
  learnedSkills: { en: 'on', zh: '开启', value: 'on' },
  terminalDock: { en: 'Off', zh: '关闭', value: 'off' },
  learnedSkillLimit: { en: '50', zh: '50' },
  memoryIdleKickMs: { en: '300000', zh: '300000' },
  stepDigestMaxSteps: { en: '20', zh: '20' },
  stepDigestItemChars: { en: '120', zh: '120' },
  stepDigestTotalChars: { en: '1500', zh: '1500' },
  kbBackend: { en: 'local-json', zh: '本地 JSON', value: 'local-json' },
  kbDataDir: { en: 'Data directory kb', zh: '数据目录 kb' },
  embeddingBaseUrl: { en: 'Follow main model', zh: '跟随主模型' },
  embeddingModel: { en: 'Follow main model', zh: '跟随主模型' },
  websearchProvider: { en: 'bing-html', zh: 'bing-html', value: 'bing-html' },
  websearchEndpoint: { en: 'Provider default', zh: '提供方默认' },
  archiveRetentionDays: { en: '30', zh: '30' },
};
