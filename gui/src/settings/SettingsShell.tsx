import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Settings, SlidersHorizontal, Cpu, Radio, Database, Keyboard,
  Gauge, Brain, BookOpen, ScrollText, Terminal, Sparkles, Plug, Puzzle,
  Bot, BotMessageSquare, Users, ShieldCheck, Braces, Server, MessageSquareText, Mic,
} from 'lucide-react';
import { msg } from '../i18n';
import { chatMaxFor, THREAD_FILL_MAX_PX } from '../thread-width';
import { SETTINGS_GROUPS } from './settings-groups';
import { SettingsForm, SETTINGS_PANES } from './SettingsForm';
import type { SettingsFormConn } from './SettingsForm';
import { ProvidersPane } from './ProvidersPane';
import type { ProvidersPaneConn } from './ProvidersPane';
import { VoicePane } from './VoicePane';
import type { VoicePaneConn } from './VoicePane';
import { McpPane } from './McpPane';
import type { McpPaneConn } from './McpPane';
import { PluginsPane } from './PluginsPane';
import type { PluginsPaneConn } from './PluginsPane';
import { AgentsPane } from './AgentsPane';
import type { AgentsPaneConn } from './AgentsPane';
import { ExternalAgentsPane } from './ExternalAgentsPane';
import type { ExternalAgentsPaneConn } from './ExternalAgentsPane';
import { GlobalRulesPane } from './GlobalRulesPane';
import type { GlobalRulesPaneConn } from './GlobalRulesPane';
import { PromptsPane } from './PromptsPane';
import type { PromptsPaneConn } from './PromptsPane';
import { SkillsPane } from './SkillsPane';
import type { SkillsPaneConn } from './SkillsPane';
import { PermissionsPane } from './PermissionsPane';
import type { PermissionsPaneConn } from './PermissionsPane';
import { RawPane } from './RawPane';
import type { RawPaneConn } from './RawPane';
import { TeamsPane } from './TeamsPane';
import type { TeamsPaneConn } from './TeamsPane';
import { ShortcutsPane } from './ShortcutsPane';
import { StoragePane } from './StoragePane';
import { RemoteHostsPane } from './RemoteHostsPane';
import type { RemoteHostsPaneConn } from './RemoteHostsPane';
import type { SettingsScope } from './components';
import { isDefaultWorkspaceRow } from '../ui-util';
import type { WorkspaceRow } from '../connection';
import type { CacheClearResp, CacheStatusResp } from '../connection-types';
import { useConfigChanged } from '../use-config-changed';
import type { ConfigChangedSource } from '../use-config-changed';
import { useDeveloperMode } from '../developer-mode';
import { zoomScale } from '../ui-zoom';
import type { CreatorTarget } from './create-in-chat';

/**
 * G8c T8/T9 设置态壳(设置重构轮):App settingsOpen 时整体替换三栏内容——左栏(顶栏「← 返回」
 * + 导航列表)+ 主区(所选面板);右标签栏由 App 不渲染(设置态外置)。Esc 与返回钮同路径回
 * 会话态(document keydown——设置态独占窗,Chat 已卸载无冲突面)。
 * 顶部项目选择器与外观行已移除(设置重构轮):项目区分下沉到配置项——行首 SourceBadge 徽标
 * 逐项标示 effective 来源(env/项目/全局/缺省),改动逐项写回来源文件(表单引擎见 SettingsForm);
 * 外观主题移入「通用」首卡(ThemeRow)。root 为隐式项目上下文(App 快照打开设置时的活动工作区),
 * 只读不改——项目级行的读写锚,无顶部切换面。
 * 导航两分组(SETTINGS_GROUPS,共 15 项):「General/通用」组恒显(通用/模型与提供方/快捷键);
 * 「Advanced/高级」组仅开发者模式开启时渲染(上下文与限额/记忆/全局规范/知识库与搜索/
 * 路径与执行环境/技能/MCP/插件/智能体/智能体团队/权限/高级)。五简单页走 SettingsForm
 * (SETTINGS_PANES:general/limits/memory/kb/paths),其余复杂页各自组件
 * (ProvidersPane/ShortcutsPane/GlobalRulesPane/SkillsPane/McpPane/PluginsPane/AgentsPane/
 * TeamsPane/PermissionsPane/RawPane;设置重构二轮起「技能」「权限」两导航项各自独立面板
 * ——原同体渲染致内容重复,已拆分)。
 * 选中态 activePane 本地 state(默认「通用」),主区以 key={paneId} 挂载(面板互切强制重挂——
 * 键集/输入值面整体复位)。
 * T21(设置共享组件轮):scope 状态提升本壳('global'|'project',缺省 project、
 * 无 root 强制 global,root 快照语义不变),连同 config-changed 订阅 tick(useConfigChanged——
 * WS 帧按 resource 合并 200ms 递增,见 use-config-changed)经 props 下发各 pane(pane 侧可选
 * props,本任务零行为变化;T22 起逐页解构消费)。
 *  (工具栏三件套入页):壳顶 ScopeSwitcher 分段控件撤除——scope 切换面
 * 下沉为各资源页工具栏内联 ScopeSelect 下拉(五资源页:MCP/插件/Skills/智能体/提供方);
 * scope 状态仍留本壳统一持有,经 scope + onScopeChange 两 props 下发(pane 内下拉只上抛,
 * 状态回写本壳后随 re-render 回流)。原 T21 顶栏挂点移除,本壳其余职责不变。
 *  (作用域下拉改目标选择器):两选项「具体项目|全局」退役——下拉改
 * **目标选择器**:选项=「全局」+ 全部已注册项目(GET /workspaces 注册表,按项目名=basename
 * 排序;当前打开项目不在注册表仍补列),选哪个项目,资源页就读写哪个项目的配置(不再限
 * 于当前打开的会话项目)。壳层状态 targetRoot('' = 全局;缺省=当前打开项目 root)替换旧
 * scope 二值;下发给资源 pane 的换发内容=scope(按 targetRoot 推导)+ root=targetRoot +
 * scopeOptions(选项清单)+ onScopeChange(上抛新 targetRoot 字符串)——pane 读写逻辑零改动,
 * 仅壳层换发内容变。五 SettingsForm 简单页与高级(Raw)页维持快照 root 语义(非资源页,不随
 * 下拉);权限页 2026-12-21 起入目标选择器形态——快照锚致项目区不显示锚的是哪个项目也无入口
 * 切换(用户报障),换发改 targetRoot 同资源页。注册表拉取失败时保留缺省选项面(全局+当前
 * 打开项目),不阻塞设置态。
 *  (五条修正):①Skills 工具栏合并为**项目下拉**(全部项目|全局|项目们)
 * ——'all' 态壳层不感知(壳不下发 root,SkillsPane 自持 scope=all 拉取);全局/项目两态仍上抛
 * 同步本壳 targetRoot。④提供方页即全局(模型/提供方全局豁免)——本壳不再向 ProvidersPane
 * 下发 root/scope/选项面,页面工具栏只留新增钮。
 *  agents-teams P1 Task 3:高级组 agents 后插「智能体团队」
 *  (TeamsPane,spec §6.2):teams 三端点(GET 清单/PUT op 写面/GET body 章程全文)接线,五件套
 *  (root/scope/onScopeChange/scopeOptions/refreshTick.teams)下发同款,目标选择器状态留本壳。
 *  remote-workspace-ssh Task 13:基础组插「远程主机」(RemoteHostsPane,spec §9;
 *  Codex Settings → Connections 同位)——主机档案机器级全局档,channels pane 即全局先例:壳不下发
 *  root/scope,只下发 refreshTick['remote-hosts'](T10 handlers CRUD 直发 config-changed 帧,
 *  pane 收帧重拉清单)。
 */

/** 壳连接面:全部面板连接面的并集(结构满足即收,App 传整只 Connection)。
 *  RawPaneConn 的 settings 以 Omit 剥除——SettingsFormConn 已供全量 SettingsView 形(其含可选
 *  warnings,结构满足 RawPane/PermissionsPane 的告警/权限子集面;接口 extends 同名成员须同一性,
 *  故在此收窄拼接)。T21 并入 config-changed 订阅面(ConfigChangedSource——顶栏 useConfigChanged
 *  的 conn 依赖;App 的 Connection 已供 onConfigChanged 注册点)。T26 并入 ProvidersPaneConn
 *  (providers 面扩 putProviderOp op 端点写面——旧形=SettingsFormConn 子集无需单列)。
 *  目标选择器并入 workspaces(GET /workspaces 注册表——五资源页作用域下拉的
 *  注册项目清单数据源;既有端点,零新造)。 agents-teams P1 Task 3 并入
 *  TeamsPaneConn(teams 三端点:teamsView/putTeamOp/teamBody——成员多选数据源复用
 *  AgentsPaneConn.agentsView)。 remote-workspace-ssh T13 并入 RemoteHostsPaneConn
 *  (remote 主机 CRUD+test 五方法,channels 并集先例同款——T11 Connection 已落,结构满足零新造) */
export interface SettingsShellConn extends SettingsFormConn, ProvidersPaneConn, VoicePaneConn, McpPaneConn, PluginsPaneConn, AgentsPaneConn, ExternalAgentsPaneConn, TeamsPaneConn, SkillsPaneConn, PermissionsPaneConn, GlobalRulesPaneConn, PromptsPaneConn, ConfigChangedSource, RemoteHostsPaneConn, Omit<RawPaneConn, 'settings'> {
  /** GET /workspaces:工作区注册表扫描(T2;行含 slug+root——root 缺档历史行不可选) */
  workspaces(): Promise<WorkspaceRow[]>;
  /** 目录浏览(ProjectCreateDialog 三臂;RawPaneConn 缺省可选,ScopeSelect 作用域选择器要求必备) */
  dirpicker(path?: string): Promise<import('../connection').DirPickerResp>;
  /** 建项目(ProjectCreateDialog 三臂;ScopeSelect 作用域选择器「添加项目」消费) */
  createWorkspace(body: { path?: string; remote?: { hostId: string; path: string } }): Promise<{ ok: true; root: string; slug: string }>;
  /** GET/POST /cache(存储页):缓存清点与受控清理 */
  cacheStatus(): Promise<CacheStatusResp>;
  clearCache(categories?: string[]): Promise<CacheClearResp>;
}

/** 导航分组数据单源在 settings-groups.ts(壳层渲染 + 全局搜索索引共用;避免搜索面反向
 *  import 本壳产生循环依赖)。「基础」组恒显,其余四组仅开发者模式开启时渲染(
 *  用户裁定);标题=词库 key,渲染期 msg() 求值(G14.213)。 */
const SETTINGS_NAV = SETTINGS_GROUPS.flatMap((g) => g.items);
/** 高级组 pane id 集(普通态回退锚点) */
const ADVANCED_IDS = new Set(SETTINGS_GROUPS.filter((g) => g.advanced === true).flatMap((g) => g.items.map((i) => i.id)));

/** 导航图标映射(菜单项前置图标,窄栏收纯图标+悬浮提示):
 *  pane id → lucide 组件;数据单源仍 settings-groups.ts,图标面留本壳(搜索索引不消费) */
const NAV_ICONS: Record<string, typeof SlidersHorizontal> = {
  general: SlidersHorizontal,
  providers: Cpu,
  voice: Mic,
  remote: Server,
  channels: Radio,
  storage: Database,
  shortcuts: Keyboard,
  limits: Gauge,
  memory: Brain,
  kb: BookOpen,
  'global-rules': ScrollText,
  prompts: MessageSquareText,
  paths: Terminal,
  skills: Sparkles,
  mcp: Plug,
  plugins: Puzzle,
  agents: Bot,
  'external-agents': BotMessageSquare,
  teams: Users,
  permissions: ShieldCheck,
  raw: Braces,
};

/** 错误文案归一:G8e-T2 抽共享 ui-util */

interface SettingsShellProps {
  readonly conn: SettingsShellConn;
  /** 隐式项目上下文('' = 仅全局;App 快照打开设置时的活动工作区,无切换面) */
  readonly root: string;
  /** 「← 返回」/Esc:回会话态(App 侧关设置态) */
  readonly onBack: () => void;
  /** 指定落点面板(托盘「快捷键」直达/全局搜索跳转):对象身份变化即切换,缺省=「通用」;
   *  row=目标行锚(data-setting-key),面板异步装载后重试滚入视野 */
  readonly requestedPane?: { readonly id: string; readonly row?: string };
  /** 「在会话中创建」上抛口(参考定时任务同款入口):各面板工具栏/页头钮 →
   *  App 退设置层回欢迎页预填创作者技能 chip;未接不渲染钮 */
  readonly onCreateInChat?: (pane: CreatorTarget) => void;
}

export function SettingsShell({ conn, root, onBack, requestedPane, onCreateInChat }: SettingsShellProps): JSX.Element {
  /** 设置内容列动态宽度(「设置内容宽度像正文输入框一样动态调整最大宽」):
   *  设置覆盖层是 .sx-main 的兄弟节点(App 三栏恒挂)拿不到其 --chat-max——壳内容区自挂同一
   *  chatMaxFor 阶梯 RO,内容列(.sx-settings-form/.sx-providers 等)经 var(--chat-max) 消费 */
  const settingsMainRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = settingsMainRef.current;
    if (el === null) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        el.style.setProperty('--chat-max', `${Math.round(chatMaxFor(entry.contentRect.width))}px`);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /** 窄栏收图标判据:锚点=视口 CSS 宽(html contentRect×zoomScale
   *  −菜单 220)< 1002(782 第一阶梯满宽下界+菜单)即收。**关键=contentRect×zoomScale**:
   *  html 的 RO 宽度在 html 自身 zoom 坐标系(界面放缩>100% 时=CSS 宽÷zoom),旧版漏乘致
   *  展开阈值 1122 zoomed px ≙ 1683+ CSS px 常规窗口不可达=变宽永不展开卡死图标态(实测
   *  最大化仍图标),48px 栏也随 zoom 渲染偏大;乘回后判据在纯 CSS 域,任意放缩一致。观测
   *  节点 html 不受菜单收/展影响,零反馈回路;滞回 120px 吞拖拽抖动 */
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const COLLAPSE_AT = THREAD_FILL_MAX_PX + 220; // 1002:视口 CSS 宽低于此=右区将进满宽收窄区
    const ro = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]!.contentRect.width * zoomScale();
      // 滞回:收起态要 w≥EXPAND_AT 才翻展开(否则保持收起);展开态 w<COLLAPSE_AT 才翻收起。
      // 此前写成 `G ? A>=Z+120 : A<Z`——三目取反了:收起态任何 <1122 都翻回展开,
      // 即每个 resize 事件在全部 <1122 区间反复横跳=历轮「闪动/卡图标态」的真正根子
      setCollapsed((cur) => (cur ? w >= COLLAPSE_AT + 120 ? false : true : w < COLLAPSE_AT));
    });
    ro.observe(document.documentElement);
    return () => ro.disconnect();
  }, []);
  const [activePane, setActivePane] = useState(requestedPane?.id ?? SETTINGS_NAV[0]!.id); // 默认「通用」
  useEffect(() => {
    if (requestedPane !== undefined) setActivePane(requestedPane.id);
  }, [requestedPane]);
  /** 全局搜索跳转落行:面板异步装载,按 data-setting-key 重试滚入视野
   *  (最多 2.5s;行未渲染/不存在=只落面板不滚,面板级跳转仍成立) */
  useEffect(() => {
    const row = requestedPane?.row;
    if (row === undefined) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let tries = 0;
    const find = (): void => {
      const el = settingsMainRef.current?.querySelector(`[data-setting-key="${row}"]`);
      if (el !== null && el !== undefined) {
        el.scrollIntoView({ block: 'center' });
        return;
      }
      if (tries++ < 25) timer = setTimeout(find, 100);
    };
    timer = setTimeout(find, 0);
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, [requestedPane]);
  /** Task 3 导航分层:开发者模式关(普通态)隐藏高级组导航;停在高级 pane(如刚关掉开关)时
   *  回退到通用,避免渲染不可见页面。全局搜索深链是显式用户动作——落点面板为高级页时不回退
   *  (否则搜「上下文压缩阈值」等设置项只能落到通用页,搜索直达失效) */
  const dev = useDeveloperMode();
  useEffect(() => {
    if (!dev && ADVANCED_IDS.has(activePane) && activePane !== requestedPane?.id) setActivePane('general');
  }, [dev, activePane, requestedPane]);
  /** G14.213 语言切换 tick:SettingsForm 语言键保存 → onLanguageChanged → 本壳重渲染
   *  (t 非响应式——导航/分组/壳头等本组件的文案面不 tick 不翻面) */
  const [, setLangTick] = useState(0);
  /** 作用域目标选择器状态(替换旧 scope 二值):targetRoot=当前目标
   *  项目 root('' = 全局;缺省=当前打开项目 root——root='' 时缺省全局)。root 维持快照语义
   *  (打开设置时的活动工作区,只读不改——仅作缺省目标与兜底) */
  const [targetRoot, setTargetRoot] = useState<string>(root);
  /** 快照 root 的哨兵解析态(非资源页/表单页 root 源:它们不随工具条下拉,但同样不能
   *  吃字面哨兵 'default'——同由下方锚解析换发) */
  const [snapshotRoot, setSnapshotRoot] = useState<string>(root);
  useEffect(() => {
    if (root === '') setTargetRoot(''); // root 快照变化兜底(理论不发生——防御面)
  }, [root]);
  /** 默认锚解析(远程配置面选择器 v2 后本壳仅存此职责):'default' 是欢迎页默认工作区的
   *  字面哨兵(锚点未解析前;默认工作区会话的 openRoot 即字面 'default'),真身=注册表里默认
   *  锚行(root/slug 末段 default|sunshinex-default*,isDefaultWorkspaceRow 判定单点——别名 name
   *  可缺/可改,不作判据)。映射换发真 root(用户已手选其他目标时不覆盖);解析在途/失败不把
   *  哨兵外泄给 pane(哨兵当 root 发端点会被 400 拒,2026-12-18 用户报障),失败回落全局
   *  ('' 安全面,不阻塞设置态) */
  useEffect(() => {
    if (root !== 'default') return;
    let alive = true;
    const settle = (real: string): void => {
      setSnapshotRoot(real);
      setTargetRoot((cur) => (cur === 'default' ? real : cur));
    };
    conn.workspaces().then(
      (rows) => {
        if (!alive) return;
        const anchor = (rows as WorkspaceRow[]).find(isDefaultWorkspaceRow);
        settle(anchor !== undefined && anchor.root !== undefined && anchor.root !== '' ? anchor.root : '');
      },
      () => {
        if (alive) settle('');
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, root]);
  /** 换发取参单点:scope 按 targetRoot 推导('' = global);五资源 pane 的 onScopeChange 上抛
   *  新 targetRoot 字符串,回写后随 re-render 换发(pane 按新 root/scope 重拉) */
  const scope: SettingsScope = targetRoot === '' ? 'global' : 'project';
  const onTargetChange = (next: string): void => setTargetRoot(next);
  /** T21 config-changed 订阅:按 resource 合并 200ms 的 tick 计数——逐 pane 经 props 下发
   *  (pane 以自身 resource 的 tick 变化为外部改动信号触发重拉;T22 起逐页消费) */
  const refreshTick = useConfigChanged(conn);

  /** Esc → 回会话态(与返回钮同路径) */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onBack();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onBack]);

  /** 主区渲染分发:表单面板查 SETTINGS_PANES 定义,复杂面板各归其件(skills/permissions 同体)。
   *  T21:scope 与对应 resource 的 refreshTick 经 props 下发各 pane(可选 props——本任务 pane
   *  零行为变化,T22 起逐页解构消费;RawPane 全局/项目 raw 文件共用,下发 scope+root——T27 起
   *  project 作用域读写带 root 定位,global 省参)。:五资源页再加 onScopeChange
   *  下发(pane 工具栏 ScopeSelect 上抛,状态回写本壳)。
   *  目标选择器:五资源 pane 换发内容改 root=targetRoot + scope(按 targetRoot
   *  推导)+ scopeOptions(注册项目清单)+ onScopeChange(targetRoot 字符串)——pane 读写逻辑
   *  零改动;通用/路径与执行环境简单页与高级页维持快照 root(非资源页不随下拉;上下文与限额/记忆两页入项目选择器;权限页
   *  同日入目标选择器形态,见壳头注) */
  const renderPane = (): JSX.Element => {
    // 哨兵在途(2026-12-18 用户报障「每次进入提示词页都报 root must be an absolute workspace
    // path: default,选一次下拉才正常」根因):锚未解析前 targetRoot 仍是字面 'default',直接
    // 下发给 pane 会被端点 400 拒——等 workspaces 落定换真 root(或失败回落 '')再渲 pane
    if (targetRoot === 'default') {
      return <p className="home-loading">{msg('common.status.loading')}</p>;
    }
    const formDef = SETTINGS_PANES.find((p) => p.id === activePane);
    if (formDef !== undefined)
      return (
        <SettingsForm key={formDef.id} conn={conn} root={formDef.scopeSelect === true ? targetRoot : snapshotRoot} pane={formDef} scope={scope} scopeConn={formDef.scopeSelect === true ? conn : undefined} onScopeChange={formDef.scopeSelect === true ? onTargetChange : undefined} refreshTick={refreshTick.settings} onLanguageChanged={() => setLangTick((v) => v + 1)} />
      );
    switch (activePane) {
      case 'providers':
        //  提供方页即全局——不下发 root/scope/下拉选项(页面不再提供项目切换)
        return <ProvidersPane key="providers" conn={conn} refreshTick={refreshTick.providers} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('providers') : undefined} />;
      case 'voice':
        // 语音输入(2026-12-17):总开关+语音模型配置——STT 端点机器级全局档,providers 即全局先例
        return <VoicePane key="voice" conn={conn} refreshTick={refreshTick.settings} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('voice-models') : undefined} />;
      case 'remote':
        // 远程主机(remote-workspace-ssh T13,spec §9):主机档案机器级全局档,channels pane 即
        // 全局先例——不下发 root/scope;refreshTick['remote-hosts']=T10 handlers CRUD 直发帧,
        // pane 收帧重拉清单(外部/他窗改档实时回显)
        return <RemoteHostsPane key="remote" conn={conn} refreshTick={refreshTick['remote-hosts']} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('remote-hosts') : undefined} />;
      // case 'channels' 撤除:通道面迁远程访问弹窗右列,设置壳不再承载
      case 'mcp':
        return <McpPane key="mcp" conn={conn} root={targetRoot} scope={scope} onScopeChange={onTargetChange} refreshTick={refreshTick.mcp} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('mcp') : undefined} />;
      case 'plugins':
        return <PluginsPane key="plugins" conn={conn} root={targetRoot} scope={scope} onScopeChange={onTargetChange} refreshTick={refreshTick.plugins} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('plugins') : undefined} />;
      case 'agents':
        return <AgentsPane key="agents" conn={conn} root={targetRoot} scope={scope} onScopeChange={onTargetChange} refreshTick={refreshTick.agents} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('agents') : undefined} />;
      case 'external-agents':
        // 外置智能体(external-agents Task 12,spec §6):页面即全局——externalAgents 恒全局档,
        // providers/voice 即全局先例,不下发 root/scope;refreshTick.settings=op 写内 notify 帧
        return <ExternalAgentsPane key="external-agents" conn={conn} refreshTick={refreshTick.settings} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('external-agents') : undefined} />;
      case 'global-rules':
        // 全局规范:全局 AGENTS.md 编辑器——仅全局作用域,无 root/下拉
        return <GlobalRulesPane key="global-rules" conn={conn} refreshTick={refreshTick['agents-doc']} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('global-rules') : undefined} />;
      case 'prompts':
        // 提示词策略(动态提示词槽位 T19,spec §7; 改版资源页
        // 统一形态):MCP 同款五件下发——目标选择器状态留本壳(scope/onScopeChange/scopeOptions);
        // 远程(ssh://)项目直编由 daemon 镜像+写穿承载(远程配置面 spec R1,撤前版滤除);
        // refreshTick['prompts']=T18 PUT/DELETE 直发帧,pane 收帧重拉清单
        return <PromptsPane key="prompts" conn={conn} root={targetRoot} scope={scope} onScopeChange={onTargetChange} refreshTick={refreshTick.prompts} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('prompts') : undefined} />;
      case 'teams':
        // agents-teams P1 Task 3:智能体团队面(TeamsPane 五件套下发同款——目标选择器状态留本壳)
        return <TeamsPane key="teams" conn={conn} root={targetRoot} scope={scope} onScopeChange={onTargetChange} refreshTick={refreshTick.teams} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('teams') : undefined} />;
      case 'skills':
        //  Skills 工具栏合并为项目下拉; 统一件=ScopeSelect v2
        // (scopeConn 直传)——'all' 态壳层不感知(pane 自持 scope=all 拉取,不上抛);全局/项目
        // 两态经 onScopeChange 同步本壳
        return <SkillsPane key="skills" conn={conn} scopeConn={conn} title={msg('settings.nav.skills')} onScopeChange={onTargetChange} refreshTick={refreshTick.skills} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('skills') : undefined} />;
      case 'permissions':
        // 安全与权限页(2026-12-31 整合安全围栏):root/scopeConn/onScopeChange 同资源页换发——
        // 项目区随下拉目标读写(root='' 全局态项目列按 pane 既有 canWrite 退只读);
        // 「在会话中定制」钮与其它资源页同链,目标=security-creator 内置技能
        return (
          <PermissionsPane
            key="permissions"
            conn={conn}
            root={targetRoot}
            title={msg('settings.nav.permissions')}
            scope={scope}
            scopeConn={conn}
            onScopeChange={onTargetChange}
            refreshTick={refreshTick.permissions}
            onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('permissions') : undefined}
          />
        );
      case 'shortcuts':
        // 快捷键说明页(纯静态文档面,无连接面/读写)
        return <ShortcutsPane key="shortcuts" />;
      case 'storage':
        // 存储页:归档保留天数+缓存清点/清理——快照 root(保留天数行随行 source 归桶)
        return <StoragePane key="storage" conn={conn} root={snapshotRoot} />;
      default:
        return <RawPane key="raw" conn={conn} root={snapshotRoot} scope={scope} />;
    }
  };

  return (
    <>
      {/* sx-settings-menu:设置态菜单列随窗收窄可缩(flex 0 1 auto),
          下限=导航最长项「知识库与搜索」min-content——窄窗先压左栏到导航可读下限,右侧表单
          (240px 控件列)不再被挤压逐字断行;会话态菜单列保持 flex:none 拖宽钉值不受此影响 */}
      <nav className={`sx-menu sx-settings-menu${collapsed ? ' sx-settings-collapsed' : ''}`} aria-label={msg('settings.aria.nav')}>
        <header className="sx-menu-head sx-settings-head" data-drag-band>
          {/*  返回钮套用侧栏目录视图返回钮同款样式槽(sx-new-chat=图标+文字胶囊) */}
          {/* 悬浮提示带键位:Esc 与本钮同路径回会话态(§快捷键说明页);窄栏收图标态文字隐去,
              名称走 data-tip 右侧浮现(sx-settings-collapsed 样式面) */}
          <button type="button" className="sx-new-chat" onClick={onBack} aria-label="back to sessions" data-tip={`${msg('common.action.back')} · Esc`} data-tip-pos={collapsed ? 'right' : undefined}>
            <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>{msg('common.action.back')}</span>
          </button>
          {/*  头行「设置」字样退役(左栏身份由导航列表自明) */}
          {/*  壳顶作用域分段控件撤除——切换面下沉五资源页工具栏 ScopeSelect
              (scope 状态仍本壳持有,经 scope+onScopeChange 下发,见 renderPane) */}
        </header>
        <ul className="sx-settings-nav">
          {SETTINGS_GROUPS.filter((g) => g.advanced !== true || dev).map((g) => (
            <li key={g.group === '' ? 'plain' : g.group}>
              {g.group !== '' && <div className="sx-settings-group"><span className="sx-settings-group-label">{msg(g.group)}</span></div>}
              <ul className="sx-settings-group-items">
                {g.items.map((p) => {
                  const NavIcon = NAV_ICONS[p.id];
                  const title = msg(p.title);
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        className={`sx-settings-nav-item${p.id === activePane ? ' active' : ''}`}
                        aria-current={p.id === activePane ? 'true' : undefined}
                        data-tip={collapsed ? title : undefined}
                        data-tip-pos={collapsed ? 'right' : undefined}
                        onClick={() => setActivePane(p.id)}
                      >
                        {NavIcon !== undefined && <NavIcon className="sx-settings-nav-icon" size={15} strokeWidth={1.75} aria-hidden="true" />}
                        <span className="sx-settings-nav-label">{title}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
        {/* 左栏右下角齿轮=会话态进入设置的同一钮同位(sx-menu-foot),再点即关设置——开关同位 */}
        <footer className="sx-menu-foot">
          <button type="button" aria-label="close settings" className="sx-iconbtn" data-tip={`${msg('settings.aria.close')} · Esc`} onClick={onBack}>
            <Settings size={18} strokeWidth={1.75} />
          </button>
        </footer>
      </nav>
      <main className="sx-main sx-settings-main" ref={settingsMainRef}>
        {/* 顶部遮盖条(「右侧设置正文顶部一行作为遮盖区,和主对话一样」):
            正文在视口内滚动,物理上进不了条区;空带兼窗拖拽 */}
        <div className="sx-settings-topbar" data-drag-band aria-hidden="true" />
        <div className="sx-settings-viewport">{renderPane()}</div>
      </main>
    </>
  );
}
