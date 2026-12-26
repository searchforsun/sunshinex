/**
 * 设置导航分组数据(从 SettingsShell 抽出):壳层与全局搜索索引共用同一份
 * 面板清单/标题——settings-search 不再反向 import 组件模块,消除循环依赖。
 * 标题=词库 key(设置面 i18n 迁移轮):导航项 settings.nav.<id>、分组节标题
 * settings.nav.section.<slug>,文案登记 src/i18n/locales,渲染点 msg() 求值。
 */
import type { MessageKey } from '../i18n';

export interface SettingsGroupDef {
  readonly group: MessageKey | '';
  readonly advanced?: boolean;
  readonly items: ReadonlyArray<{ readonly id: string; readonly title: MessageKey }>;
}

export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroupDef> = [
  {
    group: 'settings.nav.section.basics',
    items: [
      { id: 'general', title: 'settings.nav.general' },
      { id: 'providers', title: 'settings.nav.providers' },
      // 语音输入(VoicePane,2026-12-17):总开关+语音模型配置卡片列表——从通用页迁出的
      // 独立设置页(用户裁定「单独的设置页,弹窗探出配置详情」);STT 端点是机器级全局档
      { id: 'voice', title: 'settings.nav.voice' },
      // 远程主机(remote-workspace-ssh T13,spec §9;Codex Settings → Connections 同位):
      // 主机档案管理面(RemoteHostsPane)——机器级全局档,基础组恒显
      { id: 'remote', title: 'settings.nav.remote' },
      // 通道项撤除(「通道移到远程控制处」):通道管理面整体迁远程访问弹窗右列
      // (MobileExposeDialog 嵌 ChannelsPane 原件)——设置壳不再设入口
      { id: 'storage', title: 'settings.nav.storage' },
      { id: 'shortcuts', title: 'settings.nav.shortcuts' },
    ],
  },
  {
    group: 'settings.nav.section.context-memory',
    advanced: true,
    items: [
      { id: 'limits', title: 'settings.nav.limits' },
      { id: 'memory', title: 'settings.nav.memory' },
      { id: 'kb', title: 'settings.nav.kb' },
      { id: 'global-rules', title: 'settings.nav.global-rules' },
      // 提示词策略（动态提示词槽位 spec §7,PromptsPane）——七槽覆盖编辑
      // （记忆提取/记忆整理/技能沉淀/压缩摘要/init 写法/计划书结构/Sunx 编排）,紧随全局规范（同为「改系统怎么干活」的策略面）
      { id: 'prompts', title: 'settings.nav.prompts' },
    ],
  },
  {
    group: 'settings.nav.section.execution-extensions',
    advanced: true,
    items: [
      { id: 'paths', title: 'settings.nav.paths' },
      { id: 'skills', title: 'settings.nav.skills' },
      { id: 'mcp', title: 'settings.nav.mcp' },
      { id: 'plugins', title: 'settings.nav.plugins' },
    ],
  },
  {
    group: 'settings.nav.section.agents',
    advanced: true,
    items: [
      { id: 'agents', title: 'settings.nav.agents' },
      // 外置智能体(external-agents Task 12,spec §6):七家预置产品横卡+快速添加行——
      // 恒全局档(op 无 scope/root 参数),agents 之后 teams 之前
      { id: 'external-agents', title: 'settings.nav.external-agents' },
      { id: 'teams', title: 'settings.nav.teams' },
    ],
  },
  {
    group: 'settings.nav.section.system',
    advanced: true,
    items: [
      { id: 'permissions', title: 'settings.nav.permissions' },
      { id: 'raw', title: 'settings.nav.raw' },
    ],
  },
];
