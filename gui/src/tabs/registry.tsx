/**
 * G8a 标签类型注册表(task-3 简报):每类标签的五件套声明——id/group/title/resolveKey/
 * singleton/render——新标签页类型卡/「+」开签、uid 判重探针(registryProbe)与 T5 标签体渲染共此一表;
 * G8b-d 增类(diff/agents/directory/terminal/web)只需在此追加条目,菜单/判重自动跟进。
 * render 直接复用既有 pages 组件(Files/Board,不改它们);T6 才接线 App——本模块零 App
 * 依赖,投影面经 TabServices 注入(T5 组装)。
 */

import { lazy } from 'react';
import { useState } from 'react';
import { SideChatComposer } from './side-chat-composer';
import { useAgentActivities } from '../agent-activities-context';
import { msg } from '../i18n';
import { newId } from '../../../src/ids';
import { FileText, GitCompare, FileDiff, Goal, ListTodo, Hourglass, Database, MessageCircle, Sparkles, SquareTerminal, SquarePlus, Bot, Globe, KanbanSquare, NotebookPen, Package, UsersRound } from 'lucide-react';
import { normalizeWebUrl, webPageName } from './tab-meta';
import { BoardEmptyState } from './tab-bits';
import type { SingletonProbe, TabTypeId, TabParams } from './tab-state';

// 二期分包:标签体 lazy 化——Monaco/xterm 等重依赖随体出主包
// (主包 9.4MB→目标 <1.5MB);元数据(title/resolveKey/icon)同步层不受影响
const Files = lazy(() => import('../pages/Files').then((m) => ({ default: m.Files })));
const TerminalTab = lazy(() => import('./TerminalTab').then((m) => ({ default: m.TerminalTab })));
const DiffTab = lazy(() => import('./DiffTab').then((m) => ({ default: m.DiffTab })));
const TurnDiffTab = lazy(() => import('./TurnDiffTab').then((m) => ({ default: m.TurnDiffTab })));
const AgentTranscriptTab = lazy(() => import('./AgentTranscriptTab').then((m) => ({ default: m.AgentTranscriptTab })));
const TodoCardsTab = lazy(() => import('./TodoCardsTab').then((m) => ({ default: m.TodoCardsTab })));
const GoalTab = lazy(() => import('./GoalTab').then((m) => ({ default: m.GoalTab })));
const PlansTab = lazy(() => import('./PlansTab').then((m) => ({ default: m.PlansTab })));
const TaskBoardTab = lazy(() => import('./TaskBoardTab').then((m) => ({ default: m.TaskBoardTab })));
const BgTasksTab = lazy(() => import('./InsightTabs').then((m) => ({ default: m.BgTasksTab })));
const SubagentsTab = lazy(() => import('./InsightTabs').then((m) => ({ default: m.SubagentsTab })));
const MemoryTab = lazy(() => import('./InsightTabs').then((m) => ({ default: m.MemoryTab })));
const LearnedSkillsTab = lazy(() => import('./InsightTabs').then((m) => ({ default: m.LearnedSkillsTab })));
const WebTab = lazy(() => import('./WebTab').then((m) => ({ default: m.WebTab })));
const ArtifactsTab = lazy(() => import('../pages/Artifacts').then((m) => ({ default: m.ArtifactsTab })));
const SunxBoardTab = lazy(() => import('./SunxBoardTab').then((m) => ({ default: m.SunxBoardTab })));
const NewTabPage = lazy(() => import('./NewTabPage').then((m) => ({ default: m.NewTabPage })));

import type { MutableRefObject } from 'react';
import type { Connection } from '../connection';

/** G14.114 标签条/标题行文件名化:取路径末段(win/posix 双分隔,滤空段防尾分隔符) */
const baseName = (p: string): string =>
  p
    .split(/[\\/]/)
    .filter((s) => s.length > 0)
    .pop() ?? p;

export interface TabServices {
  // App 投影面(G8a:任务标签消费;后续批次按需扩)
  readonly board: import('../projection').TaskBoardState;
  readonly delegations: readonly import('../projection').Delegation[];
  readonly team: readonly { name: string; busy: boolean; teamId?: string }[];
  /** 快照 teams：智能体团队卡头 */
  readonly teams: readonly { teamId: string; name: string; createdAt: number }[];
  /** 智能体团队停钮 → conn.boardStop */
  readonly onStopTask: (taskId: string) => void;
  /** G14.137 会话待办(todo_write 上抛):任务标签「会话待办」区数据源 */
  readonly todos: import('../../../src/types').TodoItem[];
  /** G14.174 待办批次(每批 todo_write 一卡;Chat 从转录重建上抛)——「待办」页签数据面 */
  readonly todoBatches: readonly import('../pages/Chat').TodoBatch[];
  /** 待办批次上抛(「辅助投影挂主对话下」:side 会话待办同收主待办页签) */
  readonly onTodoBatches?: (batches: import('../pages/Chat').TodoBatch[]) => void;
  /** 成员转录 leader 链接点击(App 注入):主对话定位对应消息位置(nonce 变更即滚动高亮) */
  readonly onOpenLeader?: (m: { member: string; text: string; dir: 'toLeader' | 'fromLeader' }) => void;
  /** 工具行点开的定位信号(App 注入;nonce 变更即滚动高亮;kind=team 定位队卡) */
  readonly taskFocus: { ref: string; nonce: number; kind?: 'task' | 'team' | 'agent' } | null;
  /** 待办行点击定位信号:待办页签滚到同签名卡并闪光 */
  readonly todoLocateSig: { sig: string; nonce: number; title?: string } | null;
  /** G14.2xx b create_agent_team_task 行任务名点击 → 开智能体团队页签并定位高亮(App 注入 openBoardTab+setTaskFocus;
   *  子智能体转录页与主对话 Chat 同构消费) */
  readonly onOpenTask: (ref: string) => void;
  /** G14.2xx web 标签元数据回写(页内导航 url/页名/站标 → 标签 params;App 落 patchTabMeta) */
  readonly onTabMeta: (sessionId: string, uid: string, patch: { url?: string; pageTitle?: string; pageIcon?: string; insert?: string; insertContent?: string }) => void;
  /** 切到该页签(内置浏览器:agent 驱动哪个页签,侧栏就显示哪个——用户所见即 agent 所操作) */
  readonly onActivateTab?: (sessionId: string, uid: string) => void;
  /** 智能体团队顶部刷新:App 注入——sessionSnapshot 拉 journal 权威 board 整替投影。
   *  可选(旧装配/测试桩缺省,刷新钮不渲染) */
  readonly refreshBoard?: (sessionId: string) => Promise<void>;
  /** 后台任务账本 live(App 经 bg-task 事件维护;开签/手动刷新仍走 GET 带 outputTail) */
  readonly bgTasks?: readonly import('../projection').BgTaskRow[];
  /** 手动刷新后台任务(GET /tasks → 整替 App bgTasks) */
  readonly onRefreshBgTasks?: () => Promise<void>;
  /** /goal 目标运行记录(快照 goals + goal 事件整替;目标页签数据面) */
  readonly goals: readonly import('../../../src/types').GoalRun[];
  /** 四面板(bg/subagent/memory/learned)定位信号消费回收:定位 effect 消费成功(nonce 消费制)
   *  即调——App 侧清位,信号一次性;旧 focus 不再随行数据更新/页签重挂复燃
   *  (「莫名高亮+滚动被拽回」根修配套)。可选(旧装配/测试桩缺省=不清位,nonce 闸仍生效) */
  readonly onPanelFocusConsumed?: (kind: 'bg' | 'subagent' | 'memory' | 'learned') => void;
}

export interface TabRenderProps {
  readonly conn: import('../connection').Connection;
  readonly sessionId: string;
  readonly params: import('./tab-state').TabParams;
  readonly services: TabServices;
  /** G8b:标签实例 uid(App 渲染面单点注入——TerminalTab 记账/守卫单实例面;file/tasks 忽略) */
  readonly uid: string;
  /** G8b pty 记账读取(TerminalTab 重挂重连判据):命中 = 该标签 pty 存活未 kill,跳过
   *  openPty 直连同 ptyId(replay 恢复屏幕);App 侧读 ptyIdsRef.current */
  readonly ptyIdFor: (uid: string) => string | undefined;
  /** G8b pty 生命周期钩子:terminal 标签 openPty 落定回传(App 侧 ptyIdsRef 记账,关标签 kill) */
  readonly onPtyAllocated: (uid: string, ptyId: string, draft?: boolean) => void;
  /** G8b T7 会话内开标签面(标签体自治跳转——DirectoryTab 文件行 → openTab('file',{path});
   *  App 注入 openTabInSession,判重/单例经 tab-state 共口径;file/tasks 忽略) */
  readonly openTab: (type: TabTypeId, params?: TabParams) => void;
  /** 关自身页签(file 页签探测到目录:目录移交左侧树定位后自关——文件夹不作右侧标签) */
  readonly closeTab: (uid: string) => void;
  /** 目录分流(「正文点目录=左侧目录树定位展开;区外目录按左上角配置的打开
   *  方式外开」):App openFileTab——尾斜杠/目录回抛走 openDirectoryPath,file 照旧开签;缺省回落
   *  openTab(直开 file 签,旧行为) */
  readonly openFilePath?: (path: string) => void;
  /** G14.154 辅助对话带问启动(文件选区「在辅助对话中提问」通道)——开/聚焦草稿页,首条发送
   *  才 fork(见 upgradeSideChat) */
  readonly startSideChat?: (insert?: string) => void;
  /** 记忆/学习技能页签+定位(「辅助会话里点击技能、记忆、文件等与主对话一致」):
   *  App openMemoryTab/openLearnedTab——辅助对话 Chat 回显行点击走主对话同一开签+定位口径 */
  readonly openMemory?: (focus?: string) => void;
  readonly openLearned?: (focus?: string) => void;
  /** 草稿升级(首条发送才 fork):App 注入——fork 主会话(运行中亦放行)、取编号题、
   *  params 落 sideId 并登记首条目标(sideGoal);selection=草稿里选定的模型/思考强度(落新 side 会话);
   *  拒绝(无会话/连接断)以 rejection 上抛 */
  readonly upgradeSideChat?: (uid: string, text: string, selection?: { model?: string; effort?: string }) => Promise<void>;
  /** 首条目标(升级后挂真 Chat 时经 pendingGoal 播种落定自动提交;App 态位,done 即清)
   *  rawText=草稿原文(真 Chat 输入框先显示它,用户气泡落屏后才清空) */
  readonly sideGoal?: { root: string; goal: string; rawText?: string; images?: string[] };
  readonly onSideGoalDone?: (uid: string) => void;
  /** 草稿文本持久化(「欢迎页输入框内容持久化,页签打开状态下」):回档初值
   *  与变更上报——App 落 params.draftText 随 gui-state 落盘 */
  readonly onDraftText?: (uid: string, text: string) => void;
  /** 草稿芯片账本快照上抛(落地即清配套:随 gui-state 落盘,重启回灌) */
  readonly onDraftRefContents?: (uid: string, json: string) => void;
  /** G10-C6 记忆面板寻址(App 注入 openRoot;file/tasks 忽略) */
  readonly root: string;
  /** 记忆定位(「点击打开侧栏对应记忆行」:saved 回显行点击下发 slug,
   *  MemoryTab 展开滚至对应行;nonce 防同 slug 重入不触发;他型忽略) */
  readonly memoryFocus?: { slug: string; nonce: number };
  /** 学习技能定位(「点击正文 学习|更新技能 → 侧栏展开指定技能」:learned 回显行
   *  点击下发 slug,LearnedSkillsTab 展开滚至对应行并原样展示正文;他型忽略) */
  readonly learnedFocus?: { slug: string; nonce: number };
  /** 后台命令定位(task_wait 行点击:开后台命令页签并瞬跳到指定账本行;他型忽略) */
  readonly bgFocus?: { id: string; nonce: number };
  /** 子智能体定位(task_wait 行点击子智能体目标:开子智能体页签瞬跳对应行;他型忽略) */
  readonly subagentFocus?: { id: string; nonce: number };
  /** 同步 spawn 子智能体清单(Chat 转录派生 hoist;子智能体页数据源=同步腿+后台账本异步腿) */
  readonly subagentRows?: import('../pages/chat/use-chat-derived').SubagentListRow[];
  /** 可刷新侧栏打开信号(App openTabInSession 递增;带刷新钮页签据此主动拉一次) */
  readonly panelRefreshNonce?: number;
  /** 记忆/学习技能清单变点(catalog-changed 递增) */
  readonly catalogTick?: { memory: number; learned: number };
  /** G14.29 辅助对话(App 按 sideId 注入旁路聊天 sink——App onEvent 同键路由帧;他型忽略) */
  readonly chatSinkRef?: MutableRefObject<import('../pages/Chat').ChatSink | null>;
  /** 辅助对话挂载闸门:sideId 经 App 恢复对账核验/改指后才挂真 Chat——持久化旧 id
   *  (上个 daemon 生命周期)直挂必 snapshot 404。缺省=放行(旧装配/测试桩) */
  readonly sideReady?: (sideId: string) => boolean;
  /** SUNX 总览页进实例(sunx P2 Task 8,App 注入;他型忽略):journalId=attach 两步(newSession 壳+
   *  attach 收养→openSession canonical,Chat fork 横幅回父同链);sessionId=新建成功裸 openSession。
   *  可选(旧装配/测试桩不接线,卡点击/建会话成功无动作) */
  readonly onOpenSunxInstance?: (target: { journalId?: string; sessionId?: string; root: string }) => void;
}

/** G14.2xx 类型图标(标签条/标签搜索弹窗共用;G8b-d 增类在此补图标) */
export const TAB_ICONS: Partial<Record<TabTypeId, typeof FileText>> = {
  sidechat: MessageCircle,
  file: FileText,
  diff: GitCompare, // G14.180 审查(改动对比)——与欢迎页快捷卡同图标
  turndiff: FileDiff, // 本轮改动单文件页签
  tasks: ListTodo, // G14.180 待办——与欢迎页快捷卡同图标
  agents: UsersRound, // 智能体团队聚合面(「智能体团队的图标换成双人...和子智能体区分」——Bot 归单个子智能体)
  agent: Bot, // G14.175 子智能体只读转录页(机器人图标,用户裁决)
  bgtasks: Hourglass, // G14.180 后台命令(等待执行;页签拆分更名)
  subagents: Bot, // 子智能体清单页(同步+异步;与单开转录页 agent 同族机器人)
  memory: Database, // G14.180 持久记忆(与正文 [memory] 回显同件,Brain 退役)
  learned: Sparkles, // 学习技能([skills] 回显同族图标)
  plans: NotebookPen, // 计划页签(与计划卡卡头/计划模式 pill 同件)
  artifacts: Package, // 产物库
  sunxboard: KanbanSquare, // SUNX 总览页(spec §17.3;与侧栏 SUNX 组头看板钮同件)
  terminal: SquareTerminal, // G8b 缓议清偿(G8d U-D21 同步)
  web: Globe, // G8d 内嵌网页标签
  goal: Goal, // /goal 目标页签(旗靶=flag+球,非纯靶心——2026-12-26 用户裁定)
  newtab: SquarePlus, // 新标签页(「+」打开;页内展示各类页签+最近记录)
};

interface TabTypeEntry {
  readonly id: import('./tab-state').TabTypeId;
  readonly group: 'content' | 'session' | 'tools';
  readonly title: (params: import('./tab-state').TabParams) => string;
  readonly resolveKey: (params: import('./tab-state').TabParams) => string;
  readonly singleton: boolean;
  readonly render: (props: TabRenderProps) => JSX.Element;
  /** G8b:新标签页类型卡/「+」开新实例的参数铸造(缺省 undefined = 裸开,按 resolveKey 判重)——terminal
   *  用 nonce 铸唯一 uid,令同型多实例并存(每标签独立 pty);单例/判重类型无需此面 */
  readonly mintParams?: () => import('./tab-state').TabParams;
}

/** G8a 两类 + G8b terminal/directory + G8d diff/agents/web:file(按 path 判重多实例)+ diff(write 调用
 * 按 callId 判重多实例——Chat write 条目 path 钮开档,渲染面 fetchDiff 双列/404 降级)+ 目录(每
 * 会话单例,惰拉树文件行跳 file)+ tasks(每会话单例)+ agents(每会话单例——子智能体活动聚合卡,
 * G8d:payload.subagent 事件流经 App applyAgentEvent 归约,4A-5 起 AgentTabConnected 经
 * AgentActivitiesContext 订阅)+
 * 终端(nonce 多实例)+ web(by url 判重多实例——裸开档 key='' 聚焦既有,标签体内输入开档) */
import { Chat } from '../pages/Chat';

/** onOpenFile 统一走 App openFilePath(尾斜杠/目录回抛→左侧树定位/配置打开方式外开;
 *  此前直开 file 签,目录回抛在 Files 页签内打转=空态卡)——缺省回落 openTab 直开 */
const fileTabOf = (p: TabRenderProps): ((path: string) => void) =>
  p.openFilePath ?? ((path: string) => p.openTab('file', { path }));

/**
 * 'agent' 转录页签接线壳(4A-5):agentActivities 自 TabServices 解耦,改经 AgentActivitiesContext
 * 订阅(useAgentActivities)——子智能体活动桶整替只重渲染本页签,不动其他页签体(TabPaneSlot memo
 * 比较对 services 的相等性不再被子智能体帧打穿)。Props 链与原 render 内联形逐字段一致。
 */
function AgentTabConnected(props: { p: TabRenderProps }): JSX.Element {
  const agentActivities = useAgentActivities();
  const { p } = props;
  // 查卡键=聚卡键(activityKey=subagentTaskId,后台/dispatch 分派级唯一)优先,label 兜底
  // (同步 fork/旧档按标签聚卡;id 档 miss 再回落标签卡——防 id 建档前开档空页)
  const key = p.params.activityKey ?? p.params.label ?? '';
  const acts = agentActivities[key] ?? (p.params.activityKey !== undefined ? agentActivities[p.params.label ?? ''] : undefined);
  return (
    <AgentTranscriptTab
      conn={p.conn}
      sessionId={p.sessionId}
      activities={acts}
      board={p.services.board}
      teams={p.services.teams}
      task={p.params.task}
      focusTaskId={p.params.focusTaskId}
      onInsertMain={(text: string) => window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { text } }))}
      onSideAsk={(text: string) => p.startSideChat?.(text)}
      // G14.2xx b 工具行/正文回调链与主对话同构(App openTabInSession 同一开签口径——
      // read 行点击开文件标签/write ⇄ 开 diff/spawn 名开转录/create_agent_team_task 名定位任务板)
      onOpenFile={fileTabOf(p)}
      onOpenDiff={(callId, path) => p.openTab('diff', { callId, path })}
      onOpenAgent={(label2, agentTitle, task2, activityKey) => p.openTab('agent', { label: label2, agentTitle, task: task2, ...(activityKey !== undefined ? { activityKey } : {}) })}
      onOpenLeader={p.services.onOpenLeader}
      onOpenTask={p.services.onOpenTask}
    />
  );
}

export const TAB_REGISTRY: readonly TabTypeEntry[] = [
  {
    id: 'file',
    group: 'content',
    // G14.114 文件类标签只显文件名(全路径在标签体内已有:file 面包屑/diff 头)——win/posix 双分隔
    title: (params) => (params.path !== undefined ? baseName(params.path) : msg('settings.raw.field.file')),
    // 同文件判同键——路径归一(win 分隔统一/连续分隔收敛/剥 ./ 前缀),
    // 否则工具行相对形态(./gomoku.bat)与树内/链接形态(gomoku.bat)各开一签
    resolveKey: (params) => (params.path ?? '').replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/(?:^|\/)\.\//g, '$1'),
    singleton: false,
    render: (p) => (
      <Files
        conn={p.conn}
        sessionId={p.sessionId}
        initialPath={p.params.path}
        initialLine={p.params.line}
        initialLineEnd={p.params.lineEnd}
        lineNonce={p.params.lineNonce}
        root={p.root}
        onOpenFile={fileTabOf(p)}
        closeSelf={() => p.closeTab(p.uid)}
        onSideAsk={(text: string) => p.startSideChat?.(text)}
      />
    ),
  },
  {
    id: 'diff',
    group: 'content',
    // title:文件名可读优先(callId 兜底;裸开档 'Diff')——标签条/标题行同源
    title: (params) => (params.path !== undefined ? baseName(params.path) : params.callId ?? msg('tabs.registry.review')),
    // by callId 多实例:同 write 调用重开=聚焦,异 callId 并存
    resolveKey: (params) => params.callId ?? '',
    singleton: false,
    render: (p) => <DiffTab conn={p.conn} sessionId={p.sessionId} params={p.params} root={p.root} onOpenFile={fileTabOf(p)} />,
  },
  {
    id: 'turndiff',
    group: 'content',
    // 本轮改动单文件页签(「每轮精确看到自己的改动」):run+path=冻结轮 diff
    // (runmeta.turn 前像/后像 blob,后续轮次不漂移);callId+path=write/edit 工具行跳转同页签复用
    // (/diff 端点)。被动入口(轮尾改动条/工具行,菜单不列)
    title: (params) => (params.path !== undefined ? baseName(params.path) : msg('tabs.registry.thisTurn')),
    resolveKey: (params) => (params.callId !== undefined && params.callId !== '' ? params.callId : `${params.run ?? ''}:${(params.path ?? '').replace(/\\/g, '/')}`),
    singleton: false,
    render: (p) => <TurnDiffTab conn={p.conn} sessionId={p.sessionId} params={p.params} root={p.root} onOpenFile={fileTabOf(p)} />,
  },
  {
    id: 'tasks',
    group: 'session',
    // G14.174 重定位:任务页签 → 待办(会话级当前待办单卡,「一个就是一个」;原看板迁任务板页签)
    title: () => msg('tabs.registry.todos'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <TodoCardsTab
        batches={p.services.todoBatches}
        conn={p.conn}
        sessionId={p.sessionId}
        refreshNonce={p.panelRefreshNonce}
        locateSig={p.services.todoLocateSig}
      />
    ),
  },
  {
    id: 'goal',
    group: 'session',
    title: () => msg('tabs.registry.goal'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => <GoalTab goals={p.services.goals} conn={p.conn} sessionId={p.sessionId} />,
  },
  {
    id: 'plans',
    group: 'session',
    // 计划页签:数据目录计划书清单——每行=计划名+生成时间,点击开侧栏原文
    title: () => msg('tabs.registry.plans'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <PlansTab conn={p.conn} sessionId={p.sessionId} refreshNonce={p.panelRefreshNonce} onOpenFile={fileTabOf(p)} />
    ),
  },
  {
    id: 'agents',
    group: 'session',
    // 智能体团队页签(一队一卡；卡内成员|任务|编排)
    title: () => msg('tabs.registry.agentTeams'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <TaskBoardTab
        board={p.services.board}
        delegations={[...p.services.delegations]}
        teams={p.services.teams}
        members={[...p.services.team]}
        focus={p.services.taskFocus}
        // 板成员=teammate,label 即身份——无 activityKey 位(后台分派 id 键仅 spawn/dispatch 链)
        onOpenAgent={(label, agentTitle, task, focusTaskId) => p.openTab('agent', { label, agentTitle, task, focusTaskId })}
        onStopTask={p.services.onStopTask}
        onRefresh={p.services.refreshBoard === undefined ? undefined : () => p.services.refreshBoard!(p.sessionId)}
        refreshNonce={p.panelRefreshNonce}
      />
    ),
  },
  {
    id: 'agent',
    group: 'session',
    // G14.164 子智能体只读转录页:title=开档时定格的显示名(开档面传入;raw label 不上屏——页头 G14.202 去除)
    title: (params) => params.agentTitle ?? params.label ?? 'agent',
    // by 聚卡键多实例(activityKey=后台分派唯一 id 优先,label 兜底):同分派重开=聚焦,
    // 同 label 异分派(顺序重复派发)各开各档——「不同 id 相同 label 并进同一转录」根修
    resolveKey: (params) => params.activityKey ?? params.label ?? '',
    singleton: false,
    // 4A-5:接线壳订阅 AgentActivitiesContext(activities 不再经 services 下发)
    render: (p) => <AgentTabConnected p={p} />,
  },
  {
    // 「后台任务页签拆成两个」:本页=后台命令(账本 exec 行);
    // 子智能体(账本 spawn 行+同步 spawn)=subagents 页分立
    id: 'bgtasks',
    group: 'session',
    title: () => msg('tabs.registry.bgtasks'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <BgTasksTab
        conn={p.conn}
        sessionId={p.sessionId}
        openTab={p.openTab}
        focus={p.bgFocus}
        onFocusConsumed={() => p.services.onPanelFocusConsumed?.('bg')}
        rows={(p.services.bgTasks ?? []).filter((r) => r.kind === 'exec')}
        onRefresh={p.services.onRefreshBgTasks}
        refreshNonce={p.panelRefreshNonce}
      />
    ),
  },
  {
    id: 'subagents',
    group: 'session',
    title: () => msg('tabs.subagents.title'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <SubagentsTab
        conn={p.conn}
        sessionId={p.sessionId}
        rows={[
          ...(p.subagentRows ?? []),
          ...(p.services.bgTasks ?? [])
            .filter((r) => r.kind === 'subagent')
            .map((r) => ({
              key: r.id,
              name: r.title ?? r.label,
              origin: 'async' as const,
              status: r.status === 'running' ? 'running' : r.status === 'failed' || r.status === 'stopped' ? 'failed' : 'done',
              ts: r.startedAt,
              ...(r.endedAt !== undefined ? { endedAt: r.endedAt } : {}),
              ...(r.externalAgent !== undefined ? { externalAgent: r.externalAgent } : {}),
            })),
        ]}
        focus={p.subagentFocus}
        onFocusConsumed={() => p.services.onPanelFocusConsumed?.('subagent')}
        openSubagent={(label, external, activityKey) => p.openTab('agent', { label, agentTitle: label, ...(activityKey !== undefined ? { activityKey } : {}), ...(external !== undefined ? { extAgent: external } : {}) })}
        onRefresh={p.services.onRefreshBgTasks}
        refreshNonce={p.panelRefreshNonce}
      />
    ),
  },
  {
    id: 'memory',
    group: 'session',
    title: () => msg('settings.nav.memory'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <MemoryTab
        conn={p.conn}
        root={p.root}
        focus={p.memoryFocus}
        onFocusConsumed={() => p.services.onPanelFocusConsumed?.('memory')}
        refreshNonce={p.panelRefreshNonce}
        catalogNonce={(p.catalogTick?.memory ?? 0) > 0 ? p.catalogTick!.memory : undefined}
      />
    ),
  },
  {
    id: 'learned',
    group: 'session',
    title: () => msg('tabs.registry.learned'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <LearnedSkillsTab
        conn={p.conn}
        root={p.root}
        focus={p.learnedFocus}
        onFocusConsumed={() => p.services.onPanelFocusConsumed?.('learned')}
        refreshNonce={p.panelRefreshNonce}
        catalogNonce={(p.catalogTick?.learned ?? 0) > 0 ? p.catalogTick!.learned : undefined}
      />
    ),
  },
  {
    id: 'terminal',
    group: 'tools',
    title: () => msg('tabs.terminal.title'),
    // nonce 即判重键:mintParams 铸唯一 → 多实例并存;无 nonce 开档 key='' 互判重(聚焦既有)
    resolveKey: (params) => params.nonce ?? '',
    singleton: false,
    mintParams: () => ({ nonce: newId('term') }),
    render: (p) => (
      <TerminalTab
        conn={p.conn}
        sessionId={p.sessionId}
        params={p.params}
        uid={p.uid}
        ptyIdFor={p.ptyIdFor}
        onPtyAllocated={(uid, id) => p.onPtyAllocated(uid, id, p.sessionId === '')}
        draft={p.sessionId === ''}
        draftRoot={p.root}
        onSideAsk={(text: string) => p.startSideChat?.(text)}
      />
    ),
  },
  {
    id: 'web',
    group: 'tools',
    // G14.2xx 浏览器原生标签形:title=页名(回写 pageTitle 优先,缺省 host;裸开档 '浏览器'——
    // 新标签页类型卡同源 title({}));判重键归一化 url——页内导航经 onTabMeta 回写 params,标题/键随页
    // 演进(多浏览器标签并存:同 url 重开=聚焦,异 url/裸开=新档)
    title: (params) =>
      params.pageTitle ?? (params.url !== undefined ? webPageName(normalizeWebUrl(params.url)) : msg('tabs.registry.browser')),
    resolveKey: (params) => (params.url !== undefined ? normalizeWebUrl(params.url) : ''),
    singleton: false,
    render: (p) => (
      <WebTab
        conn={p.conn}
        params={p.params}
        uid={p.uid}
        root={p.root}
        onClose={() => p.closeTab(p.uid)}
        onActivate={() => p.services.onActivateTab?.(p.sessionId, p.uid)}
        onMeta={(uid, patch) => p.services.onTabMeta(p.sessionId, uid, patch)}
      />
    ),
  },
  {
    id: 'sidechat',
    group: 'session',
    // G14.29 辅助对话:fork 旁路会话绑定的完整 Chat(sideId 寻址;帧路由经 App chatSinkRef)
    // 题=持久化编号(辅助对话 N,daemon fork 时落 meta;开签经 params.title 注入)
    // 「首条发送才 fork」:无 sideId=草稿页(复用同一页,类似欢迎页临时会话)——
    // SideChatDraft 收首条 → upgradeSideChat fork 主对话整档 → params 落 sideId 挂真 Chat,
    // 首条文本经 sideGoal/pendingGoal 播种落定自动提交
    title: (params) => params.title ?? msg('tabs.registry.sideChat'),
    resolveKey: (params) => params.sideId ?? '',
    singleton: false,
    render: (p) =>
      p.params.sideId !== undefined && p.sideReady?.(p.params.sideId) === false ? (
        <div className="sx-sidechat">
          <div className="sx-tab-loading" role="status">{msg('tabs.registry.restoringSideChat')}</div>
        </div>
      ) : p.chatSinkRef !== undefined && p.params.sideId !== undefined ? (
        // G14.30 贴地壳:窄面板内 flex 列(头部/流区滚动/composer 钉底)
        <div className="sx-sidechat">
          <Chat
            key={p.params.sideId}
            conn={p.conn}
            sessionId={p.params.sideId}
            // journalId=sideJournal(「升级后的辅助会话草稿不持久」根修):
            // archiveKey 落 sideId=daemon 生命周期内 id,重启必换=旧键草稿永不命中。sideJournal
            // 是持久化 journal 身份(页签定址同款),草稿/滚动存档按它跨重启稳定
            journalId={p.params.sideJournal}
            connState="open"
            onBack={() => {}}
            sinkRef={p.chatSinkRef}
            root={p.root}
            fixedTitle=""
            sideChat
            initialInsert={p.params.insert}
            initialInsertContent={p.params.insertContent}
            onInsertConsumed={() => p.services.onTabMeta(p.sessionId, p.uid, { insert: '', insertContent: '' })}
            // 跳转面与主对话完全同构(「辅助会话有主会话所有能力,子智能体/
            // 团队/待办/后台任务/计划等所有链接都可点,挂到主对话下」):sidechat 页签属主会话
            // 页签条,p.services/openTab 即主会话投影——子智能体转录/团队板/待办定位/后台任务/
            // 计划全部按主会话口径开签
            onOpenFile={fileTabOf(p)}
            onOpenDiff={(callId, path) => p.openTab('diff', { callId, path })}
            onOpenWeb={(url) => p.openTab('web', { url })}
        onRunInTerminal={(command) => p.openTab('terminal', { nonce: newId('term'), seedCmd: command })}
            onOpenMemory={p.openMemory}
            onOpenLearned={p.openLearned}
            onOpenAgent={(label, agentTitle, task) => p.openTab('agent', { label, agentTitle, task })}
            onOpenTask={p.services.onOpenTask}
            onOpenTab={(type) => p.openTab(type)}
            board={p.services.board}
            teams={p.services.teams}
            onTodoLocate={() => p.openTab('tasks')}
            onTodoBatches={p.services.onTodoBatches}
            pendingGoal={p.sideGoal}
            onPendingGoalDone={() => p.onSideGoalDone?.(p.uid)}
          />
        </div>
      ) : p.upgradeSideChat !== undefined ? (
        <SideChatDraft uid={p.uid} sessionId={p.sessionId} insert={p.params.insert} insertContent={p.params.insertContent} autoSend={p.params.autoSend} draftText={p.params.draftText} draftRefContents={p.params.draftRefContents} onDraftRefContents={p.onDraftRefContents} onDraftText={p.onDraftText} onUpgrade={p.upgradeSideChat} conn={p.conn} root={p.root} bgTasks={p.services.bgTasks} board={p.services.board} />
      ) : (
        // 防御面:无 upgrade 通道的旧装配/测试桩
        <div className="sx-sidechat">
          <BoardEmptyState
            title={msg('tabs.registry.sideChat')}
            hint={msg('tabs.registry.sideChatHint')}
          />
        </div>
      ),
    },
  {
    id: 'artifacts',
    group: 'content',
    // 产物库页签(spec §6):会话级聚合,跨 run 按 path 去重保留最新(含子 run);
    // 被动入口(轮末卡区节头链接)为主,「+」菜单不刻意推广
    title: () => msg('tabs.registry.artifacts'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <ArtifactsTab
        conn={p.conn}
        sessionId={p.sessionId}
        root={p.root}
        refreshNonce={p.panelRefreshNonce}
        onOpenFile={fileTabOf(p)}
        onOpenWeb={(url) => p.openTab('web', { url })}
        onRunInTerminal={(command) => p.openTab('terminal', { nonce: newId('term'), seedCmd: command })}
      />
    ),
  },
  {
    id: 'sunxboard',
    // SUNX 总览页(spec §17.3):应用级单例(不绑会话——数据自拉
    // 全量 sunx 实例,欢迎页座同渲染),group 归 tools(与终端/浏览器同族=非会话绑定面);
    // 常量键判重+singleton 双保险(重开=聚焦既有)。入口只保留群聊顶栏 Sunx 面板(
    // 「群隔离,去掉其他任何地方入口」):新标签页类型卡与侧栏/菜单/搜索入口全退役;
    // 注册表条目保留=存量页签照常渲染。
    group: 'tools',
    title: () => msg('tabs.registry.sunxBoard'),
    resolveKey: () => '',
    singleton: true,
    render: (p) => (
      <SunxBoardTab
        conn={p.conn}
        refreshNonce={p.panelRefreshNonce}
        onOpenInstance={(target) => p.onOpenSunxInstance?.(target)}
      />
    ),
  },
  {
    id: 'newtab',
    group: 'content',
    // 新标签页(「+」每次铸造独立实例——可连点 + 开多个新标签页并各自变成任意页签,非单例;
    // 空侧栏无页签时自动补开一枚):页内按分组展示各类页签与最近打开剪影卡;
    // 点击由 App 原地把本页签替换成目标页签
    title: () => msg('tabs.registry.newTab'),
    resolveKey: (params) => params.nonce ?? '',
    singleton: false,
    mintParams: () => ({ nonce: newId('newtab') }),
    // 兜底渲染(App 外壳对 newtab 走专属渲染分支传入完整上下文;此面只保注册表 render 契约)
    render: (p) => (
      <NewTabPage
        isWelcome={p.sessionId === ''}
        dev={false}
        tabs={[]}
        recentClosed={[]}
        onOpenType={(type) => p.openTab(type)}
        onOpenWeb={(url) => p.openTab('web', { url })}
        onOpenFile={(filePath) => (p.openFilePath ?? ((x: string) => p.openTab('file', { path: x })))(filePath)}
      />
    ),
  },
  ];

/** 辅助对话草稿页(首条发送才 fork):表层=主对话同款 ComposerCard+原提示语,
   底层=发送时才升级(fork 主对话整档→挂真 Chat→首条自动提交)。busy 防重入;失败落
   composer 行内错误条保草稿 */
function SideChatDraft({ uid, sessionId, insert, insertContent, autoSend, draftText, draftRefContents, onDraftText, onDraftRefContents, onUpgrade, conn, root, bgTasks, board }: { uid: string; sessionId: string; insert?: string; insertContent?: string; autoSend?: string; draftText?: string; draftRefContents?: string; onDraftText?: (uid: string, text: string) => void; onDraftRefContents?: (uid: string, json: string) => void; onUpgrade: (uid: string, text: string, selection?: { model?: string; effort?: string; mode?: 'read-only' | 'acceptEdits' | 'full-access' | 'plan' }) => Promise<void>; conn: Connection; root?: string; bgTasks?: readonly import('../projection').BgTaskRow[]; board?: import('../projection').TaskBoardState }): JSX.Element {
  // 「辅助会话完全复制主对话输入框的能力」:交互面移交 SideChatComposer
  // (芯片高亮/五面守卫/@ / 命令、$# 三面板/insert-ref 片段通道;文本展开在组件内完成后回调);
  // 空态居中「辅助会话」标题+说明行。pills 复用主会话 sessionModel 数据面(模型清单/强度),
  // 草稿态只改本地选择,fork 时随首条落到新 side 会话(升级后真 Chat 自带全量 pills)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const send = (v: string, selection?: { model?: string; effort?: string; mode?: 'read-only' | 'acceptEdits' | 'full-access' | 'plan' }): void => {
    if (busy || v.trim() === '') return;
    setBusy(true);
    setErr('');
    void onUpgrade(uid, v, selection).then(
      () => undefined, // 升级成→真 Chat 挂载,本组件卸载;首条经 pendingGoal 自动提交
      (e: unknown) => {
        setBusy(false);
        setErr(e instanceof Error ? e.message : String(e));
      },
    );
  };
  return (
    <div className="sx-sidechat sx-sidechat-draft">
      <div className="sx-sidechat-draft-head">
        <h2>{msg('tabs.registry.sideChatDraft')}</h2>
        <p role="status">{msg('tabs.registry.sideChatHint')}</p>
      </div>
      <div className="composer sx-sidechat-draft-composer">
        <SideChatComposer conn={conn} sessionId={sessionId} root={root} bgTasks={bgTasks} board={board} insert={insert} insertContent={insertContent} autoSend={autoSend} busy={busy} onSend={send} initialText={draftText} draftRefContents={draftRefContents} onTextChange={onDraftText !== undefined ? (v) => onDraftText(uid, v) : undefined} onRefContentsChange={onDraftRefContents !== undefined ? (json) => onDraftRefContents(uid, json) : undefined} />
        {err !== '' && <div className="sx-img-hint" role="status">{err}</div>}
      </div>
    </div>
  );
}

/** 查表:缺则 throw(开档/渲染面共用;新类型入表前先炸可见,不静默) */
export function tabEntry(id: TabTypeId): TabTypeEntry {
  const entry = TAB_REGISTRY.find((e) => e.id === id);
  if (entry === undefined) throw new Error(`unknown tab type: ${id}`);
  return entry;
}

/** 由 TAB_REGISTRY 装配的判重/单例探针(tab-state 的 SingletonProbe 真实现;未注册类型
 *  缺省非单例、key=''——openTab 仍按 uid 规约落 `type:`,渲染面 tabEntry 自会 throw) */
export function registryProbe(): SingletonProbe {
  return {
    isSingleton: (type) => TAB_REGISTRY.find((e) => e.id === type)?.singleton ?? false,
    resolveKey: (type, params) => TAB_REGISTRY.find((e) => e.id === type)?.resolveKey(params) ?? '',
  };
}
