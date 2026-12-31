/**
 * 设置导航分组数据(从 SettingsShell 抽出):壳层与全局搜索索引共用同一份
 * 面板清单/标题——settings-search 不再反向 import 组件模块,消除循环依赖。
 */
export interface SettingsGroupDef {
  readonly group: { readonly en: string; readonly zh: string } | '';
  readonly advanced?: boolean;
  readonly items: ReadonlyArray<{ readonly id: string; readonly title: { readonly en: string; readonly zh: string } }>;
}

export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroupDef> = [
  {
    group: { en: 'Basics', zh: '基础' },
    items: [
      { id: 'general', title: { en: 'General', zh: '通用' } },
      { id: 'providers', title: { en: 'Models & providers', zh: '模型与提供方' } },
      // 语音输入(VoicePane,2026-12-17):总开关+语音模型配置卡片列表——从通用页迁出的
      // 独立设置页(用户裁定「单独的设置页,弹窗探出配置详情」);STT 端点是机器级全局档
      { id: 'voice', title: { en: 'Voice input', zh: '语音输入' } },
      // 远程主机(remote-workspace-ssh T13,spec §9;Codex Settings → Connections 同位):
      // 主机档案管理面(RemoteHostsPane)——机器级全局档,基础组恒显
      { id: 'remote', title: { en: 'Remote hosts', zh: '远程主机' } },
      // 通道项撤除(「通道移到远程控制处」):通道管理面整体迁远程访问弹窗右列
      // (MobileExposeDialog 嵌 ChannelsPane 原件)——设置壳不再设入口
      { id: 'storage', title: { en: 'Storage', zh: '存储' } },
      { id: 'shortcuts', title: { en: 'Shortcuts', zh: '快捷键' } },
    ],
  },
  {
    group: { en: 'Context & memory', zh: '上下文与记忆' },
    advanced: true,
    items: [
      { id: 'limits', title: { en: 'Context & limits', zh: '上下文与限额' } },
      { id: 'memory', title: { en: 'Memory', zh: '记忆' } },
      { id: 'kb', title: { en: 'Knowledge & search', zh: '知识库与搜索' } },
      { id: 'global-rules', title: { en: 'Global norms', zh: '全局规范' } },
      // 提示词策略（动态提示词槽位 spec §7,PromptsPane）——七槽覆盖编辑
      // （记忆提取/记忆整理/技能沉淀/压缩摘要/init 写法/计划书结构/Sunx 编排）,紧随全局规范（同为「改系统怎么干活」的策略面）
      { id: 'prompts', title: { en: 'Prompt policies', zh: '提示词策略' } },
    ],
  },
  {
    group: { en: 'Execution & extensions', zh: '执行与扩展' },
    advanced: true,
    items: [
      { id: 'paths', title: { en: 'Paths & shell', zh: '路径与执行环境' } },
      { id: 'skills', title: { en: 'Skills', zh: '技能' } },
      { id: 'mcp', title: { en: 'MCP', zh: 'MCP' } },
      { id: 'plugins', title: { en: 'Plugins', zh: '插件' } },
    ],
  },
  {
    group: { en: 'Agents', zh: '智能体' },
    advanced: true,
    items: [
      { id: 'agents', title: { en: 'Agents', zh: '智能体' } },
      // 外置智能体(external-agents Task 12,spec §6):七家预置产品横卡+快速添加行——
      // 恒全局档(op 无 scope/root 参数),agents 之后 teams 之前
      { id: 'external-agents', title: { en: 'External agents', zh: '外置智能体' } },
      { id: 'teams', title: { en: 'Agent Teams', zh: '智能体团队' } },
    ],
  },
  {
    group: { en: 'System', zh: '系统' },
    advanced: true,
    items: [
      { id: 'permissions', title: { en: 'Security & permissions', zh: '安全与权限' } },
      { id: 'raw', title: { en: 'Advanced', zh: '高级' } },
    ],
  },
];
