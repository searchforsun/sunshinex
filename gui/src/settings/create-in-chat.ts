import { t } from '../i18n';
import { ENTITY_TOKEN_PAD } from '../components/entity-ref';
import type { EntityRef } from '../components/entity-ref';

/**
 * 设置资源页「在会话中创建」示例提示词(参考定时任务同款入口):skills/agents/
 * teams/mcp 四面板各一条,点击时按当前语言求值。提示词钉**全局作用域**(对所有项目生效)
 * ——设置页的写面默认目标随下拉可切,会话创建无下拉,全局是最不意外的落点;具体要创建什么
 * 留给用户改后发送,agent 让用户补细节后经既有写面落档。
 * 'prompts'(动态提示词槽位):提示词策略面同款入口——七槽覆盖文件写面示例。
 */
export type SettingsCreatePane = 'skills' | 'agents' | 'teams' | 'mcp' | 'prompts';

/** 技能创建预填实体：与技能面板选中插入同形（`⟦   skill-creator⟧` 实体 chip，发送期展开 skill: mdlink） */
export const SKILL_CREATOR_ENTITY: EntityRef = { kind: 'skill', id: 'sunshinex:skill-creator', label: 'skill-creator' };
export const SKILL_CREATOR_TOKEN = `⟦${ENTITY_TOKEN_PAD}skill-creator⟧`;

export function settingsCreateExample(pane: SettingsCreatePane): string {
  switch (pane) {
    case 'skills':
      // 技能创建直接引用内置 skill-creator 技能（实体 chip 预填，一个引用即可，不附示例正文）
      return SKILL_CREATOR_TOKEN;
    case 'agents':
      return t(
        'Create a new agent in the global agents directory (available to all projects): ask me for its name and role first, then create the agent config.',
        '帮我在全局创建一个新智能体（对所有项目生效）：先问我它的名字和职责，再创建智能体配置。',
      );
    case 'teams':
      return t(
        'Create a new agent team in the global teams directory (available to all projects): ask me which member agents I need first, then create the team charter.',
        '帮我在全局创建一个新智能体团队（对所有项目生效）：先问我需要哪些成员智能体，再创建团队章程。',
      );
    case 'mcp':
      return t(
        'Add a new MCP server to the global MCP config (available to all projects): ask me for the server name and connection (command or URL) first, then write it to the global config.',
        '帮我在全局添加一个新 MCP 服务器（对所有项目生效）：先问我服务器名称和连接方式（命令或 URL），再写进全局 MCP 配置。',
      );
    case 'prompts':
      return t(
        'Customize a system prompt policy (memory extraction / memory consolidation / skill distillation / compaction /init writing norms / plan document structure / Sunx strategy): ask me which policy I want to tune and how, then write the override file.',
        '定制一条系统提示词策略（记忆提取/记忆整理/技能沉淀/压缩摘要//init 写法/计划书结构/Sunx 策略）：先问我想调哪条、怎么调，再写覆盖文件。',
      );
  }
}
