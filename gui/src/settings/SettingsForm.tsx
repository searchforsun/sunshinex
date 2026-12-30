import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsKeyRow, SettingsView } from '../connection';
import { SourceBadge } from './SourceBadge';
import { Combo, Select } from '../components/controls';
import type { SelectOption } from '../components/controls';
import { EmptyState, ScopeSelect, SearchBar, Switch } from './components';
import { AppBackgroundRow, ArtifactCardsRow, BubbleThemeRow, ChangeCardsRow, CodeFontRow, CodeFontSizeRow, CodeThemeRow, SessionInfoCardsRow, ComposerSuggestionRow, ConciseModeRow, DeveloperModeRow, FontRow, PaletteRow, SpinnerRow, ThemeRow, UiFontRow, UiModeRow, UsageStatsRow, ZoomRow } from './settings-rows';
import type { ScopeSelectConn, SettingsScope } from './components';
import { isRemoteExpose, relTime, errText } from '../ui-util';
import { swrGet, swrSet } from '../swr-cache';
import { parseLanguage, setGuiLanguage, t } from '../i18n';
import { useAutoToast } from '../use-auto-toast';
import { FolderOpen } from 'lucide-react';
import { SessionRowMenu } from '../components/session-row-menu';
import { DirPicker, type DirPickerConn } from './DirPicker';
import { useDeveloperMode } from '../developer-mode';
import { SubagentModelControl } from './SubagentModelControl';
import type { ModelMenuChoice } from '../model-menu';

/**
 * G8c T8 通用键值表单引擎(设置自动保存轮):mount/effect 拉 conn.settings(root)→按 pane 分组
 * 卡片渲染(组=盒子卡,行=标题+描述+右控件;外观主题行随 general 首组)。控件三形——text/number
 * 自由输入、select 闭集自绘弹层、combo 自由文本+动态建议(模型 id 自 providers.choices 动态
 * 来,自由键入恒合法);envOverride 行禁编+title「env 覆盖中,改文件不生效」。
 * 自动生效(本轮;「添加类」表单——MCP 服务器/智能体/高级原文——仍显式保存,不在此列):
 * 无保存钮——text/number/combo 失焦(Enter 即提交)落值,select 换项即存;逐字段写回来源
 * 文件(行 source='project' → putSettings('project', root);global/default → putSettings
 * ('global'))。逐字段写经串行队列排队(两字段连跳=两笔 PUT,链式防同文件读改写竞态);
 * 未变更字段不写。成功 toast「已生效:新建会话起」+重拉;失败行内错误条原文示出,行值保持
 * 脏(可改后再触发)。重拉保脏合并:在途未保存编辑(输入值≠服务端值)不被重拉 clobber。
 * root 归一:''(仅全局)→ settings/memoryStats 省参;此时 source='project' 行不可写(无项目
 * 定位)——触发时报错提示自项目内打开。数字键保存时 number 化;清空值存 null(=delete)。
 * 记忆面板概览行(pane.memoryOverview):conn.memoryStats 只读展示「N 条记忆·最近 X」。
 * Task 25 行过滤:顶部 SearchBar(组件内 200ms 防抖)按行键名/双语标签/双语说明过滤——
 * 一 pane 实例一过滤态;过滤激活时特例行(theme/zoom/font)一并滤除,全不命中显空态。
 */

interface BiText {
  readonly en: string;
  readonly zh: string;
}

interface SettingsFieldDef {
  readonly key: string;
  /** text/number=自由输入;select=闭集弹层;combo=自由文本+动态建议;path=文本+右侧选择钮(pick 定目录/文件);
   *  switch=布尔开关(「有开关的下拉都换开关,默认值开或关」——按服务端实际值显态,拨动写 on/off);
   *  model=子智能体模型+思考强度选择器（复用主对话 ModelMenu，主键存模型，extraKeys[0] 存强度覆写） */
  readonly control: 'text' | 'number' | 'select' | 'combo' | 'path' | 'switch' | 'model';
  /** 空值时的输入提示（示例/语义；不承载实际默认值——实际值由后端 source=default 行给出） */
  readonly placeholder?: BiText;
  /** 随主控件联合读写但不单列一行行的附加键（如 subagentModel 的 subagentReasoningEffort） */
  readonly extraKeys?: readonly string[];
  /** path 控件选择对象:dir=目录(桌面壳原生对话框,浏览器态回落应用内目录浏览)/file=文件(仅桌面壳) */
  readonly pick?: 'dir' | 'file';
  /** select 选项集;combo 建议集。函数形 = 动态源(入参 models=providers 现配模型去重集) */
  readonly options?:
    | readonly SettingsOption[]
    | ((ctx: { models: readonly string[] }) => readonly SettingsOption[]);
  /** number 控件的硬限（输入面与 HTML min/max 属性同源；服务端仍有同款校验兜底） */
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

/** 分组卡(设置重构轮):一卡一语义盒——标题+可选描述+字段行;themeRow/zoomRow=组首渲染
 *  外观/界面放缩行(GUI 本地偏好,非 settings 键)。标题双语对(G14.213):渲染期 t() 求值,
 *  模块常量只存数据不冻结文案(语言切换即翻) */
export interface SettingsGroupDef {
  readonly title: { readonly en: string; readonly zh: string };
  readonly desc?: { readonly en: string; readonly zh: string };
  readonly fields: readonly SettingsFieldDef[];
  readonly themeRow?: boolean;
  readonly zoomRow?: boolean;
  /** 功能组特例行序(界面模式/用量统计/产物卡/改动卡/会话信息卡/输入建议/简洁模式/终端) */
  readonly functionalRow?: boolean;
  readonly fontRow?: boolean;
  readonly paletteRow?: boolean;
  readonly codeFontRow?: boolean;
  readonly bubbleThemeRow?: boolean;
  readonly codeThemeRow?: boolean;
  readonly appBackgroundRow?: boolean;
  readonly spinnerRow?: boolean;
  readonly developerRow?: boolean;
}

/** 面板配置:id(导航/重挂键)+title(导航项与面板标题双语对)+groups(分组卡列)+记忆概览行开关 */
export interface SettingsPaneDef {
  readonly id: string;
  readonly title: { readonly en: string; readonly zh: string };
  readonly groups: readonly SettingsGroupDef[];
  /** 记忆面板:true = 顶部概览行(memoryStats 只读) */
  readonly memoryOverview?: boolean;
  /** 项目作用域面板（上下文与限额 / 记忆）:顶部目标项目选择器 + 读写锚随所选作用域 */
  readonly scopeSelect?: boolean;
}

/** 表单引擎连接面(结构满足即收,App 传整只 Connection) */
export interface SettingsFormConn {
  settings(root?: string): Promise<SettingsView>;
  /** Shell 候选可执行文件（GET /settings/shell-candidates；旧桩缺名=仅手动/原生文件选择） */
  shellCandidates?(): Promise<{ paths: string[] }>;
  putSettings(scope: 'project' | 'global', root: string | undefined, updates: Record<string, string | number | null>): Promise<void>;
  memoryStats(root?: string): Promise<{ entries: number; lastWriteAt: number | null }>;
  /** 浏览器态目录选择回落(应用内目录浏览);缺省=浏览器态不出目录钮 */
  dirpicker?: DirPickerConn['dirpicker'];
}

/** 键描述(i18n 补全):label=行标题短标签双语对(desc 分离)——行标题不再
 *  裸显键名(language/projectsDir 中文页露英文);标题显本地化 label,键名降为 data-tip。
 *  en/zh=说明句(既有) */
export const KEY_DESCRIPTIONS: Record<string, { label: { en: string; zh: string }; en: string; zh: string }> = {
  language: { label: { en: 'Language', zh: '语言' }, en: 'Language for the app UI', zh: '界面语言' },
  shell: { label: { en: 'Shell', zh: 'Shell' }, en: 'Shell used for command execution', zh: '命令执行所用 shell' },
  projectsDir: { label: { en: 'Projects directory', zh: '项目目录' }, en: 'Root directory of workspace registry', zh: '工作区注册表根目录' },
  userSkillsDir: { label: { en: 'User skills directory', zh: '用户技能目录' }, en: 'Global user skills directory', zh: '全局用户技能目录' },
  globalAgents: { label: { en: 'Global AGENTS.md', zh: '全局 AGENTS.md' }, en: 'Directory holding the global AGENTS.md', zh: '全局 AGENTS.md 所在目录' },
  model: { label: { en: 'Default model', zh: '默认模型' }, en: 'Default model id', zh: '缺省模型 id' },
  modelSmall: { label: { en: 'Small-tier model', zh: 'small 档模型' }, en: 'Model bound to small tier', zh: 'small 档绑定模型' },
  modelMedium: { label: { en: 'Medium-tier model', zh: 'medium 档模型' }, en: 'Model bound to medium tier', zh: 'medium 档绑定模型' },
  modelLarge: { label: { en: 'Large-tier model', zh: 'large 档模型' }, en: 'Model bound to large tier', zh: 'large 档绑定模型' },
  tier: { label: { en: 'Model tier', zh: '模型档位' }, en: 'Default model tier', zh: '缺省模型档位' },
  reasoningEffort: { label: { en: 'Reasoning effort', zh: '思考强度' }, en: 'Reasoning effort for requests', zh: '请求思考强度' },
  baseUrl: { label: { en: 'API base URL', zh: 'API 地址' }, en: 'OpenAI-compatible API base URL', zh: 'OpenAI 兼容 API 地址' },
  contextWindow: { label: { en: 'Context window', zh: '上下文窗口' }, en: 'Model context window in tokens', zh: '模型上下文窗口，单位为 tokens' },
  compactionThreshold: {
    label: { en: 'Compaction threshold', zh: '上下文压缩阈值' },
    en: 'Auto-compact when context usage reaches this percent, valid from 10 to 95',
    zh: '上下文占用达到该百分比时自动压缩，可设 10 到 95',
  },
  toolOutputLimit: {
    label: { en: 'Tool output limit', zh: '工具输出上限' },
    en: 'Max characters in a single tool result. Longer output is truncated to the preview length and the full text is saved to disk',
    zh: '单次工具结果的字符上限。超出时截断为预览长度，并将全文保存到磁盘',
  },
  toolOutputPreview: {
    label: { en: 'Truncated preview length', zh: '截断预览长度' },
    en: 'Leading characters kept in context when a tool result exceeds the limit. Cannot exceed the limit above',
    zh: '工具结果超限时保留在上下文中的开头字符数。不得超过上方上限',
  },
  maxTokens: { label: { en: 'Max tokens', zh: '单请求上限' }, en: 'Hard cap on tokens per request. 0 means no limit', zh: '单请求 token 硬顶。0 表示不限制' },
  subagentModel: {
    label: { en: 'Subagent model', zh: '子智能体模型' },
    en: 'Model and reasoning effort for subagents. Empty follows the main conversation',
    zh: '子智能体使用的模型与思考强度。留空跟随主对话',
  },
  subagentReasoningEffort: {
    label: { en: 'Subagent reasoning effort', zh: '子智能体思考强度' },
    en: 'Reasoning effort for subagents',
    zh: '子智能体思考强度',
  },
  subagentTokenCap: { label: { en: 'Subagent cap', zh: '子智能体上限' }, en: 'Token cap for subagents. 0 means no limit', zh: '子智能体 token 上限。0 表示不限制' },
  teamTokenCap: { label: { en: 'Team cap', zh: '团队上限' }, en: 'Token cap for the team registry. 0 means no limit', zh: '团队注册表 token 上限。0 表示不限制' },
  agentTeams: {
    label: { en: 'Agent teams', zh: '智能体团队' },
    en: 'When off, hides the Agent teams tab and does not inject team tools',
    zh: '关闭后隐藏智能体团队页签且不注入团队工具',
  },
  maxSteps: { label: { en: 'Max steps', zh: '最大步数' }, en: 'Max reactor steps per run', zh: '单 run 最大 reactor 步数' },
  maxLoopIterations: { label: { en: 'Loop iterations', zh: '修正环轮数' }, en: 'Max verify-fix loop iterations', zh: '验收修正环最大轮数' },
  maxGraphNodes: { label: { en: 'Graph nodes', zh: '链路节点数' }, en: 'Max graph nodes per pipeline', zh: '全链路最大节点步数' },
  maxWakeChain: {
    label: { en: 'Auto-wake limit', zh: '自动唤醒上限' },
    en: 'Max consecutive auto-wakes with no user message in between',
    zh: '两次用户消息之间连续自动唤醒的上限',
  },
  readFence: { label: { en: 'Read fence', zh: '读审批围栏' }, en: 'Read-approval fence mode', zh: '读审批围栏模式' },
  sandbox: { label: { en: 'Sandbox', zh: '命令沙箱' }, en: 'Command sandbox policy', zh: '命令沙箱策略' },
  networkPolicy: {
    label: { en: 'Network policy', zh: '网络策略' },
    en: 'When on, subprocess traffic goes through the local filter proxy and only loopback and allowlisted hosts are reachable. Off connects directly',
    zh: '开启后子进程出站经本地过滤代理，仅放行回环与放行域名清单中的主机。关闭即直连',
  },
  isolation: { label: { en: 'Isolation', zh: '隔离后端' }, en: 'Isolation backend', zh: '隔离后端' },
  autoMemory: { label: { en: 'Memory pipeline', zh: '记忆管线' }, en: 'Persistent memory pipeline', zh: '持久记忆管线' },
  learnedSkills: { label: { en: 'Learned skills', zh: '技能沉淀' }, en: 'Learned skills pipeline', zh: '学习技能沉淀管线' },
  terminalDock: { label: { en: 'Terminal', zh: '终端' }, en: 'Terminal dock under the chat composer', zh: '主对话输入框下方的内嵌终端下栏' },
  learnedSkillLimit: { label: { en: 'Skill capacity', zh: '技能容量' }, en: 'Learned skill capacity', zh: '学习技能容量上限' },
  memoryIdleKickMs: { label: { en: 'Memory idle kick', zh: '记忆空闲触发' }, en: 'Idle kick for memory pipeline in milliseconds', zh: '记忆管线空闲触发间隔，单位为毫秒' },
  stepDigestMaxSteps: { label: { en: 'Digest max steps', zh: '摘要归纳步数' }, en: 'Digest: max steps summarized', zh: '摘要:最大归纳步数' },
  stepDigestItemChars: { label: { en: 'Digest item chars', zh: '摘要单条预算' }, en: 'Digest: per-item char budget', zh: '摘要:单条字符预算' },
  stepDigestTotalChars: { label: { en: 'Digest total chars', zh: '摘要总预算' }, en: 'Digest: total char budget', zh: '摘要:总字符预算' },
  kbBackend: { label: { en: 'Vector backend', zh: '向量后端' }, en: 'Knowledge-base vector backend', zh: '知识库向量后端' },
  kbDataDir: { label: { en: 'KB data directory', zh: '知识库数据目录' }, en: 'Knowledge-base data directory', zh: '知识库数据目录' },
  sunxDir: { label: { en: 'Sunx data directory', zh: 'Sunx 数据目录' }, en: 'Sunx persistence container directory', zh: 'Sunx 持久化容器目录' },
  channelsDir: { label: { en: 'Channels data directory', zh: '通道数据目录' }, en: 'Channels persistence container directory', zh: '通道持久化容器目录' },
  embeddingBaseUrl: { label: { en: 'Embedding API URL', zh: 'Embedding API 地址' }, en: 'Embedding API base URL. Empty falls back to the main model endpoint', zh: 'Embedding API 地址。留空回退主模型端点' },
  embeddingModel: { label: { en: 'Embedding model', zh: 'Embedding 模型' }, en: 'Embedding model id. Empty falls back to the main model', zh: 'Embedding 模型 id。留空回退主模型' },
  websearchProvider: { label: { en: 'Search provider', zh: '搜索提供方' }, en: 'Web search provider', zh: '网页搜索提供方' },
  websearchEndpoint: { label: { en: 'Search endpoint', zh: '搜索端点' }, en: 'Web search endpoint. Empty uses the provider built-in endpoint', zh: '网页搜索端点。留空使用提供方内置端点' },
  archiveRetentionDays: {
    label: { en: 'Archive retention', zh: '归档保留天数' },
    en: 'Archived sessions older than this many days are purged daily. 0 keeps them forever',
    zh: '归档超过该天数的会话每日自动清理。0 表示永不清理',
  },
};

/** 行过滤匹配(Task 25):键名/双语标签/双语说明四元大小写不敏感包含——键名、本地化标签、
 *  说明句任一命中即留(空查询=不限;中英混检双侧可达:中文页键 'model'、英文页键 '模型' 均命中) */
const rowMatches = (fd: SettingsFieldDef, q: string): boolean => {
  if (q === '') return true;
  const matchOne = (key: string): boolean => {
    const d = KEY_DESCRIPTIONS[key];
    return (
      key.toLowerCase().includes(q) ||
      (d !== undefined &&
        (d.label.en.toLowerCase().includes(q) || d.label.zh.includes(q) || d.en.toLowerCase().includes(q) || d.zh.includes(q)))
    );
  };
  return [fd.key, ...(fd.extraKeys ?? [])].some(matchOne);
};

/** providers 现配模型去重集(动态建议/选项源的 ctx;choices 缺面=空集) */
const modelsOf = (view: SettingsView): string[] => [...new Set(view.providers.choices.map((c) => c.model))].filter((m) => m !== '');

/** providers choices → ModelMenu 选项形（设置页复用主对话模型选择框的数据面） */
const modelChoicesOf = (view: SettingsView): ModelMenuChoice[] =>
  view.providers.choices.map((c) => ({
    id: c.id,
    model: c.model,
    ...(c.displayName !== undefined ? { displayName: c.displayName } : {}),
    ...(c.reasoningEffort !== undefined ? { effort: c.reasoningEffort } : {}),
    ...(c.supportsImages !== undefined ? { supportsImages: c.supportsImages } : {}),
    provider: c.provider,
  }));

const ABS_DIR_PH: BiText = { en: 'Absolute directory path', zh: '目录绝对路径' };
const NO_LIMIT_PH: BiText = { en: '0 = no limit', zh: '0 = 不限制' };
const ex = (n: number): BiText => ({ en: `e.g. ${n}`, zh: `如 ${n}` });

/** 文本行(清值=存 null 删键) */
const text = (key: string, placeholder: BiText): SettingsFieldDef => ({ key, control: 'text', placeholder });
/** 路径行(目录/文件地址行右侧放选择钮,点开系统资源管理器选取) */
const dirPath = (key: string, placeholder: BiText = ABS_DIR_PH): SettingsFieldDef => ({ key, control: 'path', pick: 'dir', placeholder });
const filePath = (key: string, placeholder: BiText): SettingsFieldDef => ({ key, control: 'path', pick: 'file', placeholder });
const num = (key: string, limits: { min?: number; max?: number; step?: number }, placeholder: BiText): SettingsFieldDef => ({
  key,
  control: 'number',
  min: 0,
  placeholder,
  ...limits,
});
/** 闭集选项(lz=中文标签,渲染期 t 求值——选项标签曾于模块加载期 t() 冻结,切中文后仍显英文) */
type SettingsOption = SelectOption & { readonly lz?: string };
const sel = (key: string, options: readonly SettingsOption[]): SettingsFieldDef => ({ key, control: 'select', options });
/** 布尔开关行:on/off 二态键统一换 Switch——按服务端实际值显态 */
const sw = (key: string): SettingsFieldDef => ({ key, control: 'switch' });
const modelCombo = (key: string, placeholder: BiText): SettingsFieldDef => ({ key, control: 'combo', placeholder });
/** 子智能体模型/强度联合选择器行：主键=模型，extraKeys[0]=思考强度覆写（两者缺省空=跟随主对话） */
const subagentModelPicker = (key: string, effortKey: string): SettingsFieldDef => ({ key, control: 'model', extraKeys: [effortKey] });

/** 四简单面板(SETTINGS_PANES):键名与 daemon SEMANTIC_KEYS 逐字对齐;分组卡=语义盒。
 *  标题双语对(G14.213 设置面 i18n):渲染期 t() 求值——此前裸中文字面量,设置页永不随语言切换 */
export const SETTINGS_PANES: readonly SettingsPaneDef[] = [
  {
    id: 'general',
    title: { en: 'General', zh: '通用' },
    groups: [
      { title: { en: 'Developer', zh: '开发者' }, developerRow: true, fields: [] },
      { title: { en: 'Appearance', zh: '外观' }, themeRow: true, paletteRow: true, fontRow: true, codeFontRow: true, bubbleThemeRow: true, codeThemeRow: true, appBackgroundRow: true, spinnerRow: true, zoomRow: true, fields: [sel('language', [
        { v: 'en', l: 'English' },
        { v: 'zh-CN', l: '简体中文' },
      ])] },
      { title: { en: 'Functionality', zh: '功能' }, functionalRow: true, fields: [sw('terminalDock')] },
      // 语音输入行迁移:总开关与条目配置整体迁独立「语音输入」页(VoicePane)——通用页不再承载
    ],
  },
  {
    // Task 3(ui-mode-layering):路径/执行环境从通用页抽出独立 pane(高级组)
    id: 'paths',
    title: { en: 'Paths & shell', zh: '路径与执行环境' },
    groups: [
      {
        title: { en: 'Paths', zh: '路径' },
        fields: [dirPath('projectsDir'), dirPath('sunxDir'), dirPath('channelsDir'), dirPath('userSkillsDir'), dirPath('globalAgents', { en: 'Directory holding AGENTS.md', zh: 'AGENTS.md 所在目录' })], // 语义键 sunxDir（SUNSHINEX_SUNX_DIR 写槽）：容器切换对新建 Sunx 生效，既有域不迁移
      },
      { title: { en: 'Command execution', zh: '命令执行' }, fields: [filePath('shell', { en: 'Shell executable path', zh: 'Shell 可执行文件路径' })] },
    ],
  },
  {
    id: 'limits',
    title: { en: 'Context & limits', zh: '上下文与限额' },
    scopeSelect: true,
    groups: [
      { title: { en: 'Context window', zh: '上下文窗口' }, fields: [num('contextWindow', { min: 1 }, ex(128000)), num('maxTokens', { min: 0 }, NO_LIMIT_PH), num('compactionThreshold', { min: 10, max: 95, step: 5 }, ex(75))] },
      {
        title: { en: 'Tool output', zh: '工具输出' },
        fields: [
          num('toolOutputLimit', { min: 1, step: 1000 }, ex(20000)),
          num('toolOutputPreview', { min: 1, step: 500 }, ex(4000)),
        ],
      },
      { title: { en: 'Subagents & team', zh: '子智能体与团队' }, fields: [subagentModelPicker('subagentModel', 'subagentReasoningEffort'), num('subagentTokenCap', { min: 0 }, NO_LIMIT_PH), num('teamTokenCap', { min: 0 }, NO_LIMIT_PH), sw('agentTeams')] },
      { title: { en: 'Steps & loops', zh: '步数与循环' }, fields: [num('maxSteps', { min: 1 }, ex(300)), num('maxLoopIterations', { min: 1 }, ex(100)), num('maxGraphNodes', { min: 1 }, ex(500)), num('maxWakeChain', { min: 1 }, ex(5))] },
      {
        title: { en: 'Safety fences', zh: '安全围栏' },
        fields: [
          sel('readFence', [
            { v: 'off', l: 'off', lz: '关闭' },
            { v: 'sensitive', l: 'sensitive', lz: '敏感文件' },
            { v: 'all', l: 'all', lz: '全部文件' },
          ]),
          sw('sandbox'),
          sel('isolation', [
            { v: 'auto', l: 'auto', lz: '自动' },
            { v: 'landlock', l: 'Landlock' },
            { v: 'seatbelt', l: 'Seatbelt' },
            { v: 'container', l: 'container', lz: '容器' },
            { v: 'host', l: 'host', lz: '宿主机' },
          ]),
          sw('networkPolicy'),
        ],
      },
    ],
  },
  {
    id: 'memory',
    title: { en: 'Memory', zh: '记忆' },
    memoryOverview: true,
    scopeSelect: true,
    groups: [
      { title: { en: 'Pipeline switches', zh: '管线开关' }, fields: [sw('autoMemory'), sw('learnedSkills')] },
      { title: { en: 'Capacity & triggers', zh: '容量与触发' }, fields: [num('learnedSkillLimit', { min: 1, max: 1000 }, ex(30)), num('memoryIdleKickMs', { min: 1 }, ex(60000))] },
      { title: { en: 'Turn digests', zh: '轮次摘要' }, fields: [num('stepDigestMaxSteps', { min: 1 }, ex(10)), num('stepDigestItemChars', { min: 1 }, ex(80)), num('stepDigestTotalChars', { min: 1 }, ex(1000))] },
    ],
  },
  {
    id: 'kb',
    title: { en: 'Knowledge & search', zh: '知识库与搜索' },
    groups: [
      {
        title: { en: 'Knowledge base', zh: '知识库' },
        fields: [
          sel('kbBackend', [
            { v: 'local-json', l: 'local-json', lz: '本地 JSON' },
            { v: 'sqlite-vec', l: 'SQLite-vec' },
          ]),
          dirPath('kbDataDir'),
        ],
      },
      { title: { en: 'Embedding', zh: 'Embedding' }, fields: [text('embeddingBaseUrl', { en: 'https://api.example.com/v1', zh: 'https://api.example.com/v1' }), modelCombo('embeddingModel', { en: 'text-embedding-3-small', zh: 'text-embedding-3-small' })] },
      {
        title: { en: 'Web search', zh: '网页搜索' },
        fields: [
          sel('websearchProvider', [
            { v: 'bing-html', l: 'bing-html' },
            { v: 'duckduckgo', l: 'duckduckgo' },
            { v: 'bing', l: 'bing' },
          ]),
          text('websearchEndpoint', { en: 'https://search.example.com', zh: 'https://search.example.com' }),
        ],
      },
    ],
  },
];



interface SettingsFormProps {
  readonly conn: SettingsFormConn;
  /** 项目上下文('' = 仅全局;读面归一为省参;source='project' 行的写回锚) */
  readonly root: string;
  readonly pane: SettingsPaneDef;
  /** G14.213 语言键保存后上抛(壳层 tick 重渲染——t 非响应式,本组件外的 t() 面才需要) */
  readonly onLanguageChanged?: () => void;
  /** T21 设置壳注入:作用域(顶栏 ScopeSwitcher;'global'|'project')——可选,本任务零行为变化,
   *  T22+ 起解构消费(作用域感知的行读写锚切换) */
  readonly scope?: SettingsScope;
  /** 目标选择器连接面（scopeSelect 面板用；壳直传 Connection，结构满足 ScopeSelectConn；缺席不出选择器） */
  readonly scopeConn?: ScopeSelectConn;
  /** 目标选择器上抛口（状态留壳层）：上抛新目标项目 root 字符串（'' = 全局） */
  readonly onScopeChange?: (targetRoot: string) => void;
  /** T21 config-changed 订阅 tick(settings 资源计数——外部改动信号,变化即重拉;未消费可忽略) */
  readonly refreshTick?: number;
}

/** 改动桶(逐项写回来源文件):source='project' → project;global/default → global */

/** 从 SettingsView 按当前面板字段集提取行表与初始值（首次缓存播种与网络回拉共用） */
function seedPaneFromView(view: SettingsView | undefined, pane: SettingsPaneDef): {
  rows: Record<string, SettingsKeyRow> | null;
  values: Record<string, string>;
  models: string[];
  choices: ModelMenuChoice[];
} {
  if (view === undefined) return { rows: null, values: {}, models: [], choices: [] };
  const byKey = new Map(view.keys.map((k) => [k.key, k]));
  const rows: Record<string, SettingsKeyRow> = {};
  const values: Record<string, string> = {};
  for (const g of pane.groups) {
    for (const fd of g.fields) {
      for (const key of [fd.key, ...(fd.extraKeys ?? [])]) {
        const row = byKey.get(key);
        if (row === undefined) continue;
        rows[key] = row;
        values[key] = row.value ?? '';
      }
    }
  }
  return { rows, values, models: modelsOf(view), choices: modelChoicesOf(view) };
}

export function SettingsForm({ conn, root, pane, onLanguageChanged, scopeConn, onScopeChange }: SettingsFormProps): JSX.Element {
  /** Task 3:开发者模式关(普通态)不渲染来源徽标——工程细节收起 */
  const dev = useDeveloperMode();
  const initial = seedPaneFromView(swrGet<SettingsView>(conn, `settings:view:${root}`), pane);
  /** 键行表(pane 键过滤后;null = 加载中) */
  const [rows, setRows] = useState<Record<string, SettingsKeyRow> | null>(() => initial.rows);
  /** 行过滤词(Task 25 顶部 SearchBar,防抖沿组件契约;trim 小写后匹配) */
  const [filter, setFilter] = useState('');
  /** 浏览器态目录浏览弹层的目标字段(null=未开) */
  const [dirPickFor, setDirPickFor] = useState<SettingsFieldDef | null>(null);
  /** 输入当前值(键→字符串面;number 输入亦暂存字符串,保存时化型) */
  const [values, setValues] = useState<Record<string, string>>(() => initial.values);
  /** Shell 候选项(本机探测到的可执行文件路径;WindowsApps 别名无法经系统文件框选中,点选择钮走此菜单) */
  const [shellChoices, setShellChoices] = useState<string[]>([]);
  const [shellMenu, setShellMenu] = useState<{ x: number; y: number; anchorTop: number } | null>(null);
  /** providers 现配模型去重集(combo 动态建议源;视图应答即定格) */
  const [models, setModels] = useState<string[]>(() => initial.models);
  /** providers choices（模型选择器选项源；视图应答即定格） */
  const [modelChoices, setModelChoices] = useState<ModelMenuChoice[]>(() => initial.choices);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  /** toast 3s 自隐（useAutoToast 单点，D113） */
  const { toast, showToast } = useAutoToast<string>();
  /** 记忆概览行数据(memoryOverview 面板拉取;null = 无/未落定) */
  const [stats, setStats] = useState<{ entries: number; lastWriteAt: number | null } | null>(
    () => swrGet<{ entries: number; lastWriteAt: number | null }>(conn, `settings:memStats:${root}`) ?? null,
  );
  /** load 代计数(竞态守卫):每次发起新拉即递增;应答到达时代不齐 = 陈旧——弃,不覆写行表 */
  const loadGenRef = useRef(0);
  /** 行/值镜像(重拉保脏合并读前一态;渲染期同步——事件回调读当帧值) */
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const valuesRef = useRef(values);
  valuesRef.current = values;
  /** 自动保存串行队列:逐字段触发连发时链式排队(同文件读改写不并发交错) */
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  /** 拉取:settings(root)+ 记忆面板附 memoryStats;成功落行表与输入值——**保脏合并**(自动
   *  保存轮):输入值≠前一服务端值的字段(在途未保存编辑)保留本地值,其余回落服务端值,
   *  重拉不 clobber 正在输入的行;代守卫:root 快切/保存重拉时旧应答迟到弃(终态=最新代) */
  const load = useCallback((): void => {
    const gen = ++loadGenRef.current;
    const r = root === '' ? undefined : root; // 仅全局 = 省参(空串 root 服务端不可靠)
    conn.settings(r).then(
      (view) => {
        if (loadGenRef.current !== gen) return; // 陈旧代:root 已切走,弃
        swrSet(conn, `settings:view:${root}`, view);
        const byKey = new Map(view.keys.map((k) => [k.key, k]));
        const nextRows: Record<string, SettingsKeyRow> = {};
        const nextValues: Record<string, string> = {};
        const prevRows = rowsRef.current;
        const prevValues = valuesRef.current;
        for (const g of pane.groups) {
          for (const fd of g.fields) {
            for (const key of [fd.key, ...(fd.extraKeys ?? [])]) {
              const row = byKey.get(key);
              if (row === undefined) continue; // daemon 未报键(旧版缺面)——行省略
              nextRows[key] = row;
              const prevRow = prevRows?.[key];
              const dirty = prevRow !== undefined && prevValues[key] !== undefined && prevValues[key] !== (prevRow.value ?? '');
              nextValues[key] = dirty ? prevValues[key] : (row.value ?? ''); // 脏字段保本地,余回落服务端
            }
          }
        }
        setRows(nextRows);
        setValues(nextValues);
        setModels(modelsOf(view));
        setModelChoices(modelChoicesOf(view));
        setLoadError('');
      },
      (err: unknown) => {
        if (loadGenRef.current !== gen) return; // 陈旧代:错误也不落(新代在途/已落)
        setLoadError(errText(err));
      },
    );
    if (pane.memoryOverview)
      conn.memoryStats(r).then(
        (v) => {
          if (loadGenRef.current === gen) {
            swrSet(conn, `settings:memStats:${root}`, v);
            setStats(v);
          }
        },
        () => {
          if (loadGenRef.current === gen) setStats(null);
        },
      );
  }, [conn, root, pane]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (typeof conn.shellCandidates !== 'function') {
      setShellChoices([]);
      return;
    }
    let alive = true;
    conn.shellCandidates().then(
      (r) => {
        if (alive) setShellChoices(r.paths);
      },
      () => {
        if (alive) setShellChoices([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [conn]);

  /** 多键自动保存(入队串行):逐键比对来源文件行，未变更跳过;空值→null=delete,数字键 number 化;
   *  按行 source 归桶合并写回('project' → 项目档需 root;余 → 全局档)。成功 toast+重拉(保脏合并),
   *  失败错误条示出、行值保持脏(改后再触发可重试) */
  const persistFields = (entries: ReadonlyArray<{ key: string; raw: string; numeric?: boolean }>): void => {
    const pending: Array<{ key: string; v: string | number | null; isProject: boolean }> = [];
    for (const { key, raw, numeric } of entries) {
      const row = rowsRef.current?.[key];
      if (row === undefined || row === null || row.envOverride) continue;
      if (raw === (row.value ?? '')) continue; // 未变更不写
      const v = raw === '' ? null : numeric === true ? Number(raw) : raw;
      // scopeSelect 面板（上下文与限额 / 记忆）按所选目标作用域写入（项目根→项目档，''=全局档）；
      // 其余简单页维持来源归桶（改来源文件）
      pending.push({ key, v, isProject: pane.scopeSelect === true ? root !== '' : row.source === 'project' });
    }
    if (pending.length === 0) return;
    setSaveError('');
    saveChainRef.current = saveChainRef.current
      .then(() => {
        const projectUpdates: Record<string, string | number | null> = {};
        const globalUpdates: Record<string, string | number | null> = {};
        for (const p of pending) (p.isProject ? projectUpdates : globalUpdates)[p.key] = p.v;
        const hasProject = Object.keys(projectUpdates).length > 0;
        if (hasProject && root === '') {
          throw new Error(t('Project-level settings need a project context — open settings inside a project', '项目级配置需项目上下文——请在项目内打开设置再修改'));
        }
        let chain: Promise<void> = Promise.resolve();
        if (hasProject) chain = chain.then(() => conn.putSettings('project', root, projectUpdates));
        if (Object.keys(globalUpdates).length > 0) chain = chain.then(() => conn.putSettings('global', undefined, globalUpdates));
        return chain;
      })
      .then(() => {
        // 语言键保存即热切换 GUI chrome 双语(G10-C3c;其余键新建会话起);onLanguageChanged 上抛
        // 重渲染壳(G14.213——t 非响应式,导航/标题等本组件外的 t() 面不重拉不翻面)
        for (const p of pending) {
          if (p.key === 'language' && typeof p.v === 'string') {
            const lang = parseLanguage(p.v);
            if (lang !== undefined) {
              setGuiLanguage(lang);
              onLanguageChanged?.();
            }
          }
        }
        showToast(t('Applied — takes effect for new sessions', '已生效：新建会话起'));
        load(); // 重拉:来源徽标重归因(保脏合并——在途编辑不被 clobber)
      })
      .catch((err: unknown) => {
        setSaveError(errText(err)); // 400/409 原文行内示出;行值保持脏,可改后再触发
      });
  };
  const persistField = (fd: SettingsFieldDef, raw: string): void => {
    persistFields([{ key: fd.key, raw, numeric: fd.control === 'number' }]);
  };

  /** 行控件装配(select 当值不在闭集内→前插现实值项保回显;combo 建议=providers 动态集) */
  const renderControl = (fd: SettingsFieldDef, row: SettingsKeyRow): JSX.Element => {
    const value = values[fd.key] ?? '';
    const disabled = row.envOverride || (fd.extraKeys ?? []).some((k) => rows?.[k]?.envOverride === true);
    const title = disabled ? t('Overridden by env — read-only', 'env 覆盖中,改文件不生效') : undefined;
    const placeholder = fd.placeholder !== undefined ? t(fd.placeholder.en, fd.placeholder.zh) : undefined;
    if (fd.control === 'model') {
      const effortKey = fd.extraKeys?.[0];
      const effort = effortKey !== undefined ? (values[effortKey] ?? '') : '';
      return (
        <SubagentModelControl
          value={value}
          effort={effort}
          choices={modelChoices}
          disabled={disabled}
          title={title}
          onPickModel={(id) => {
            setValues((vals) => ({ ...vals, [fd.key]: id }));
            persistFields([{ key: fd.key, raw: id }]);
          }}
          onPickEffort={(ev) => {
            if (effortKey === undefined) return;
            setValues((vals) => ({ ...vals, [effortKey]: ev }));
            persistFields([{ key: effortKey, raw: ev }]);
          }}
          onFollow={() => {
            setValues((vals) => ({ ...vals, [fd.key]: '', ...(effortKey !== undefined ? { [effortKey]: '' } : {}) }));
            persistFields([{ key: fd.key, raw: '' }, ...(effortKey !== undefined ? [{ key: effortKey, raw: '' }] : [])]);
          }}
        />
      );
    }
    if (fd.control === 'select') {
      const base0 = typeof fd.options === 'function' ? fd.options({ models }) : (fd.options ?? []);
      const base = base0.map((o) => (o.lz !== undefined ? { ...o, l: t(o.l, o.lz) } : o));
      const opts = base.some((o) => o.v === value) || value === '' ? base : [{ v: value, l: value }, ...base];
      return (
        <Select
          ariaLabel={fd.key}
          value={value}
          options={opts}
          disabled={disabled}
          title={title}
          onChange={(v) => {
            setValues((vals) => ({ ...vals, [fd.key]: v }));
            persistField(fd, v); // 换项即存(自动生效轮)
          }}
        />
      );
    }
    if (fd.control === 'switch') {
      // 值由服务端返回实际生效值(缺省即默认值)；拨动写显式 on/off
      const on = value === 'on';
      return (
        <Switch
          on={on}
          onToggle={() => {
            const v = on ? 'off' : 'on';
            setValues((vals) => ({ ...vals, [fd.key]: v }));
            persistField(fd, v); // 拨动即存(自动生效轮)
          }}
          ariaLabel={fd.key}
          disabled={disabled}
          title={title}
        />
      );
    }
    if (fd.control === 'combo') {
      return (
        <Combo
          ariaLabel={fd.key}
          value={value}
          suggestions={models}
          placeholder={placeholder}
          disabled={disabled}
          title={title}
          onChange={(v) => setValues((vals) => ({ ...vals, [fd.key]: v }))}
          onCommit={(v) => persistField(fd, v)}
        />
      );
    }
    if (fd.control === 'path') {
      const remoteLocked = isRemoteExpose();
      const shellBridge = window.sunshinex;
      const nativePick = fd.pick === 'file' ? shellBridge?.pickFile : shellBridge?.pickFolder;
      const shellChoicesForField = fd.key === 'shell' ? shellChoices : [];
      const canPick = !remoteLocked && (nativePick !== undefined || shellChoicesForField.length > 0 || (fd.pick === 'dir' && conn.dirpicker !== undefined));
      const pathDisabled = disabled || remoteLocked;
      const pathTip = remoteLocked ? t('Edit local paths on desktop', '请在桌面端修改本地路径') : title;
      const commit = (v: string): void => {
        setValues((vals) => ({ ...vals, [fd.key]: v }));
        persistField(fd, v);
      };
      const pick = (): void => {
        if (nativePick !== undefined) {
          void nativePick(value !== '' ? value : undefined).then(
            (p) => {
              if (p !== null) commit(p);
            },
            () => undefined, // 主进程 invoke 异常(旧壳缺 IPC/窗口销毁)降级无动作:取消=null 已在上支处理,字段仍可手填
          );
          return;
        }
        setDirPickFor(fd);
      };
      const fullPathTip = value !== '' ? (pathTip !== undefined ? `${pathTip}\n${value}` : value) : pathTip;
      return (
        <>
        <div className="sx-setting-path">
          <input
            type="text"
            className="sx-setting-input"
            aria-label={fd.key}
            value={value}
            placeholder={placeholder}
            disabled={pathDisabled}
            data-tip={fullPathTip}
            onChange={(e) => setValues((vals) => ({ ...vals, [fd.key]: e.target.value }))}
            onBlur={(e) => persistField(fd, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
          {canPick && (
            <button
              type="button"
              className="sx-setting-path-btn"
              aria-label={`${t('Browse', '浏览')} ${fd.key}`}
              data-tip={fd.pick === 'file' ? t('Choose file', '选择文件') : t('Choose folder', '选择文件夹')}
              disabled={pathDisabled}
              onClick={(e) => {
                if (shellChoicesForField.length > 0) {
                  const b = e.currentTarget.getBoundingClientRect();
                  setShellMenu({ x: b.right, y: b.bottom, anchorTop: b.top });
                  return;
                }
                pick();
              }}
            >
              <FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
        {fd.key === 'shell' && shellMenu !== null && (
          <SessionRowMenu
            x={shellMenu.x}
            y={shellMenu.y}
            anchorTop={shellMenu.anchorTop}
            onClose={() => setShellMenu(null)}
            items={[
              ...shellChoicesForField.map((p) => ({
                id: `shell:${p}`,
                label: p,
                active: value === p,
                onSelect: () => commit(p),
              })),
              ...(nativePick !== undefined
                ? [{ id: 'shell-browse-file', divider: true, label: '', onSelect: () => {} }, { id: 'shell-browse', label: t('Browse for executable...', '选择其他可执行文件...'), onSelect: () => pick() }]
                : []),
            ]}
          />
        )}
        </>
      );
    }
    const commitNumber = (raw: string): void => {
      const trimmed = raw.trim();
      if (trimmed === '') {
        setValues((vals) => ({ ...vals, [fd.key]: '' }));
        persistField(fd, '');
        return;
      }
      const parsed = Number(trimmed);
      const min = fd.min ?? 0;
      const max = fd.max ?? Number.POSITIVE_INFINITY;
      const normalized = Number.isFinite(parsed) ? String(Math.min(max, Math.max(min, Math.trunc(parsed)))) : String(min);
      setValues((vals) => ({ ...vals, [fd.key]: normalized }));
      persistField(fd, normalized);
    };
    return (
      <input
        type={fd.control === 'number' ? 'number' : 'text'}
        className="sx-setting-input"
        aria-label={fd.key}
        value={value}
        placeholder={placeholder}
        min={fd.control === 'number' ? (fd.min ?? 0) : undefined}
        max={fd.control === 'number' ? fd.max : undefined}
        step={fd.control === 'number' ? (fd.step ?? 1) : undefined}
        disabled={disabled}
        data-tip={title}
        onChange={(e) => setValues((vals) => ({ ...vals, [fd.key]: e.target.value }))}
        onBlur={(e) => {
          if (fd.control === 'number') commitNumber(e.target.value);
          else persistField(fd, e.target.value); // 失焦即存(自动生效轮)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); // Enter=提交(同失焦)
        }}
      />
    );
  };

  /** 行过滤词规一(渲染期求值——输入词 trim 小写;空=不限) */
  const q = filter.trim().toLowerCase();

  return (
    <section className="sx-settings-form sx-settings-body" aria-label={`settings pane ${pane.id}`}>
      <h2>{t(pane.title.en, pane.title.zh)}</h2>
      {/* T25 行过滤入口(四 SETTINGS_PANES 共用本引擎,一 pane 实例一过滤态):按行标签/键过滤;
          scopeSelect 面板(上下文与限额/记忆)项目选择器与搜索同行(资源页工具栏 sx-res-toolbar 同构) */}
      {pane.scopeSelect === true && scopeConn !== undefined ? (
        <div className="sx-res-toolbar">
          <ScopeSelect root={root} onChange={(v) => onScopeChange?.(v)} conn={scopeConn} />
          <SearchBar value={filter} onChange={setFilter} placeholder={t('Filter settings...', '筛选设置项...')} />
        </div>
      ) : (
        <SearchBar value={filter} onChange={setFilter} placeholder={t('Filter settings...', '筛选设置项...')} />
      )}
      {pane.memoryOverview && stats !== null && (
        <div className="sx-card sx-memory-card">
          <p className="sx-memory-stats" aria-label="memory stats">
            {t(`${stats.entries} memories`, `${stats.entries} 条记忆`)}
            {stats.lastWriteAt !== null ? t(` · last write ${relTime(stats.lastWriteAt)}`, ` · 最近 ${relTime(stats.lastWriteAt)}`) : ''}
          </p>
        </div>
      )}
      {loadError !== '' && <p className="home-error" role="alert">{loadError}</p>}
      {rows === null && loadError === '' && <p className="home-loading">{t('Loading settings...', '加载设置...')}</p>}
      {rows !== null &&
        pane.groups.map((g) => {
          const visible = g.fields.filter((fd) => rows[fd.key] !== undefined && rowMatches(fd, q));
          if (visible.length === 0 && !(q === '' && (g.themeRow || g.zoomRow || g.functionalRow || g.paletteRow || g.fontRow || g.codeFontRow || g.bubbleThemeRow || g.codeThemeRow || g.appBackgroundRow || g.spinnerRow || g.developerRow))) return null; // 无可见行组卡省略(过滤命中零行同;特例行仅空查询保留)
          /** 通用键值行渲染单点(字段行与 terminalDock 特例共用):标题+来源徽标+说明+右控件 */
          const renderField = (fd: SettingsFieldDef): JSX.Element => {
            const row = rows[fd.key]!;
            const desc = KEY_DESCRIPTIONS[fd.key];
            const dirRow = fd.control === 'path' && fd.pick === 'dir';
            return (
              <div key={fd.key} className={`sx-setting-row${dirRow ? ' sx-setting-row-dir' : ''}`} data-setting-key={fd.key}>
                <div className="sx-setting-main">
                  <div className="sx-setting-title">
                    <span className="sx-setting-label" data-tip={fd.key}>{desc !== undefined ? t(desc.label.en, desc.label.zh) : fd.key}</span>
                    {/* 参数描述紧随名称同一行(2026-12-30 用户裁定) */}
                    {desc !== undefined && <span className="sx-setting-desc">{t(desc.en, desc.zh)}</span>}
                    {dev && row.source !== 'global' && row.source !== 'default' && <SourceBadge source={row.source} />}
                  </div>
                </div>
                <div className="sx-setting-ctl">{renderControl(fd, row)}</div>
              </div>
            );
          };
          /** terminalDock 行(「终端调到简洁模式下方」):从字段序抽出、按
           *  外观特例行序插在简洁模式之后;普通态(开发者模式关)整行不渲染——终端下栏恒关 */
          const dockDef = visible.find((fd) => fd.key === 'terminalDock');
          return (
            <div key={g.title.en} className="sx-card sx-settings-card">
              <div className="sx-card-head">
                <span className="sx-card-title">{t(g.title.en, g.title.zh)}</span>
              </div>
              <div className="sx-card-rows">
                {g.developerRow && q === '' && <DeveloperModeRow />}
                {/*  语言/放缩/字号置顶(外观区);「非开发者模式下办公模式/简洁模式/用量统计/终端都是关的,没有用且冲突」:
                    普通态隐藏 uimode/usagestats/concisemode/terminaldock 四行(取值由模式派生,见各模块) */}
                {[...visible.filter((fd) => fd.key === 'language'), ...(g.zoomRow && q === '' ? (['zoom', 'uifont', 'codefontsize'] as const) : []), ...(g.functionalRow && q === '' ? (['uimode', 'usagestats', 'artifactcards', 'changecards', 'sessioninfocards', 'inputsuggestions', 'concisemode', 'terminaldock'] as const).filter((k) => dev || (k !== 'uimode' && k !== 'usagestats' && k !== 'changecards' && k !== 'concisemode' && k !== 'sessioninfocards' && k !== 'terminaldock')) : [])].map((fd) => {
                  if (fd === 'zoom') return <ZoomRow key="zoom" />;
                  if (fd === 'uimode') return <UiModeRow key="uimode" />;
                  if (fd === 'usagestats') return <UsageStatsRow key="usagestats" />;
                  if (fd === 'artifactcards') return <ArtifactCardsRow key="artifactcards" />;
                  if (fd === 'changecards') return <ChangeCardsRow key="changecards" />;
                  if (fd === 'sessioninfocards') return <SessionInfoCardsRow key="sessioninfocards" />;
                  if (fd === 'inputsuggestions') return <ComposerSuggestionRow key="inputsuggestions" />;
                  if (fd === 'concisemode') return <ConciseModeRow key="concisemode" />;
                  if (fd === 'terminaldock') return dockDef !== undefined ? renderField(dockDef) : null;
                  if (fd === 'uifont') return <UiFontRow key="uifont" />;
                  if (fd === 'codefontsize') return <CodeFontSizeRow key="codefontsize" />;
                  return renderField(fd);
                })}
                {g.themeRow && q === '' && <ThemeRow />}
                {g.paletteRow && q === '' && <PaletteRow />}
                {g.fontRow && q === '' && <FontRow />}
                {g.codeFontRow && q === '' && <CodeFontRow />}
                {g.bubbleThemeRow && q === '' && <BubbleThemeRow />}
                {g.codeThemeRow && q === '' && <CodeThemeRow />}
                {g.appBackgroundRow && q === '' && <AppBackgroundRow />}
                {g.spinnerRow && q === '' && <SpinnerRow />}
                {visible.filter((fd) => fd.key !== 'language' && fd.key !== 'terminalDock').map(renderField)}
              </div>
            </div>
          );
        })}
      {rows !== null && q !== '' && !pane.groups.some((g) => g.fields.some((fd) => rows[fd.key] !== undefined && rowMatches(fd, q))) && (
        <EmptyState text={t('No matching settings.', '无匹配设置项。')} />
      )}
      {saveError !== '' && <p className="home-error" role="alert">{saveError}</p>}
      {toast !== null && (
        <div className="sx-toast" role="status">
          {toast}
        </div>
      )}
      {dirPickFor !== null && conn.dirpicker !== undefined && (
        <div className="modal-overlay" onClick={() => setDirPickFor(null)}>
          <div className="modal-body" onClick={(e) => e.stopPropagation()}>
            <DirPicker
              conn={{ dirpicker: conn.dirpicker.bind(conn) }}
              showManual={false}
              onCancel={() => setDirPickFor(null)}
              onConfirm={(p) => {
                const fd = dirPickFor;
                setDirPickFor(null);
                setValues((vals) => ({ ...vals, [fd.key]: p }));
                persistField(fd, p);
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
