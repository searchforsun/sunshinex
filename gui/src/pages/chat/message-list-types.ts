import type { MouseEvent as ReactMouseEvent, MutableRefObject } from 'react';
import type { ChatEntry, ChatRetryNotice } from '../../chat-reducer';
import type { Connection } from '../../connection';
import type { ComposerEnv } from './edit-composer';
import type { RewindOps } from './chat-types';
import type { UnitSpan } from './transcript-units';

/** MessageList 拆分类型叶（D73 立项批一,零运行时）：宿主再导出 MessageListProps 保消费面
 *  (chat-transcript 等) import 零改动——connection-types 纯类型叶判例同形 */

/** 结构层数据形态(4B-1 两层模型):结构键翻面时全量构建,纯内容帧(流式 token/thinking)时
 *  仅尾槽补丁;dayGroups/units/三表/前缀和全部可跨帧复用引用 */
export interface DayGroup { key: string; label: string; entries: ChatEntry[] }
export interface TranscriptModel {
  entries: ChatEntry[]; // 本次构建/补丁所对齐的 visible 快照
  dayGroups: DayGroup[];
  units: UnitSpan[];
}

/** 会话流列表:空态/按日分组/段折叠聚合
 *  (ToolSegBlock)/run·user·assistant 行派发/运行状态行。滚动容器 ref 与贴底旁路 ref 留宿主
 *  (归底 effects 消费),onScroll 存档逻辑留宿主经 props 注入;tool 行全走 entry
 *  字段(callIdOf 寻址注入保留)。 */
export interface MessageListProps {
  readonly entries: ChatEntry[];
  /** P1 派生冻结键(chat.structureVersion/seedGen 直穿):日分组骨架 memo 依赖,见组件内 daySkeleton */
  readonly structureVersion: number;
  readonly seedGen: number;
  readonly hiddenKeys: ReadonlySet<string>;
  readonly callIdOf: (entry: ChatEntry) => string | undefined;
  readonly conn: Connection;
  readonly sessionId: string;
  /** 会话 journal 稳定身份（A2UI 会话级 SurfaceManager 与滚动存档同源；缺省回落 sessionId） */
  readonly journalId?: string;
  /** 图片落盘引用解析根(images-cache 裁定;缺省=引用原样不解析) */
  readonly root?: string;
  /** 待办行点击定位:打开待办页签+定位对应卡 */
  readonly onOpenTodos?: (todos: Array<{ text: string; status: string }>, title?: string) => void;
  readonly onOpenFile?: (p: string) => void;
  readonly onOpenDiff?: (callId: string, p: string) => void;
  readonly onOpenAgent?: (label: string, agentTitle: string, task?: string, activityKey?: string) => void;
  readonly onOpenTask?: (ref: string) => void;
  readonly taskNameOf: (id: string) => string;
  /** 后台任务 id → 子智能体(办公模式等待行链接转录页;use-chat-derived taskAgentResolverOf) */
  readonly taskAgentOf?: (id: string) => import('./tool-entry-data').TaskAgentRef | undefined;
  readonly teamNameOf?: (ref: string) => string;
  readonly teams?: readonly { teamId: string; name: string }[];
  readonly collapsedRuns: ReadonlySet<string>;
  readonly toggleRun: (key: string) => void;
  /** 编辑卡重发回调(可选,Sunx 置空收编辑入口:undefined=气泡 Edit 钮不渲染) */
  readonly submitText?: (text: string, images?: string[]) => Promise<void>;
  /** MCP App ui/message 普通用户轮次提交（Chat submitPlainText 同源） */
  readonly onSubmitPlain?: (text: string) => Promise<void>;
  /** 跨 Sunx 来源行跳转:user 气泡来源行点击 → attachSunx 打开该实例并定位发送轮
   *  (runSeq;未配=只读) */
  readonly onOpenSunx?: (journalId: string, runSeq?: number) => void;
  /** 发送方视角目标气泡跳转：send_sunx_messages 行目标名点击 → 目标会话该条气泡 */
  readonly onOpenSunxBubble?: (journalId: string, text: string) => void;
  /** 跨 Sunx 归因定位请求(「和左侧刻度一样,定位到轮次就可以」):key=k<runSeq> 的条目；
   *  落点复用刻度跳转单点(revealEntry 扩窗 + rAFConverge 收敛,无闪光)；消费后 onRevealDone 清信号 */
  readonly revealRequest?: { key: string; nonce: number } | null;
  readonly onRevealDone?: () => void;
  readonly rewindOps?: RewindOps;
  readonly composerEnv?: ComposerEnv;
  readonly runFooterByEntry: ReadonlyMap<string, ChatEntry>;
  /** 会话级操作错误上抛(轮末产物卡 OpenSplit/openInEditor 错误条同通道;可选防测试桩免配) */
  readonly onOpError?: (err: unknown) => void;
  /** 轮末产物卡「产物库」链接通道(spec §4) */
  readonly onOpenArtifacts?: () => void;
  readonly onOpenWeb?: (url: string) => void;
  readonly onRunInTerminal?: (command: string) => void;
  readonly onEntryOpenDiff: (p: string) => void;
  readonly onEntryRestore: (p: string) => void | Promise<unknown>;
  /** 轮次 checkpoint 通道:改动条文件名开本轮 diff 页签 / 前像回写撤销 */
  readonly onOpenTurn?: (run: number, path: string) => void;
  readonly onTurnRestore?: (run: number, paths: string[]) => Promise<Array<{ path: string; ok: boolean; stale?: boolean; noCheckpoint?: boolean }>>;
  readonly onFork?: (runKey: string) => void | Promise<unknown>;
  /** fork 分界横幅回父会话(横幅=合成 notice 条目由 ChatEntryView 专支渲染) */
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onEntryToggleClick: (e: ReactMouseEvent<HTMLDivElement>) => void;
  /** 气泡图片条点击 → lightbox(App 持 src 态) */
  readonly onOpenImage?: (src: string) => void;
  readonly chatScrollRef: MutableRefObject<HTMLElement | null>;
  readonly onScroll: (e: { currentTarget: HTMLElement }) => void;
  readonly onWheel: (e: { deltaY: number }) => void;
  /** G14.2xx 辅助对话空态文案(sidechat 页签) */
  readonly sideChat?: boolean;
  /** sunx 会话显示名:在场=空态欢迎语走 Sunx 分支(编排者口径,无技术细节) */
  readonly sunxName?: string;
  /** 通道域会话(「新会话提示改回欢迎页样式,图标随应用」):true=空态走
   *  通道 hero 分支(平台大图标+「新会话」)——journalId 命中绑定档由 Chat 层钩子判定 */
  readonly channelChat?: boolean;
  /** 通道平台(「不同应用不同图标」):空态大图标随应用;缺席=中性通道形 */
  readonly channelPlatform?: string;
  /** 后台补齐目标(卡顿根修):Chat 自 chatMem 注入上次展开宽度——**不是首帧窗口**
   *  (首帧恒入口窗 80,免同步重建整段历史的长帧),而是空闲 pump 的爬升上限;缺省=600 预暖
   *  (冷会话平滑补齐口径不变)。仅挂载读一次(Memo 比较器不列) */
  readonly initialRenderWindow?: number;
  /** 窗口变更上抛(Chat 收 ref 镜像,卸载随 chatMem 写回缓存):回放/手动步进每拍上报。
   *  Chat 侧 useCallback 恒稳,memo 比较器不列 */
  readonly onRenderWindowChange?: (n: number) => void;
  /** 贴底闩镜像(Chat 持有):false=用户在上方阅读态——窗口顶冻结(见 cut 计算处),流式追加
   *  不再推走正在读的行。缺省=贴底语义(测试桩/降级面) */
  readonly chatStickRef?: MutableRefObject<boolean>;
  /** 前台态(keep-alive):false=隐藏驻留座——空闲补齐 pump 停止(否则后台白挂条目,
   *  与前台滚动抢主线程=「正文滑动卡顿/一会划不动」),切回再续 */
  readonly active?: boolean;
  /** 虚拟窗口锚式恢复位:块 key + 块顶相对视口偏移(负值)。与 Chat 的距底存档互斥
   *  接管(有锚=skipRestore);只读一次,应用后忽略 */
  readonly restoreAnchor?: { key: string; off: number };
  /** 高度表归档作用域(会话档键,同滚动存档):重挂命中上次实测高度,滚动条/恢复一次到位 */
  readonly heightScope?: string;
  readonly running: boolean;
  readonly liveSteps: number;
  readonly liveTokens: number;
  /** 模型请求自动重连指示（model-retry 帧投影；瞬态，恢复后清空） */
  readonly retry?: ChatRetryNotice;
}
