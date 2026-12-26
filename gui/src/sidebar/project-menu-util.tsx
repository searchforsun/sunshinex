import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { WorkspaceRow } from '../connection';
import { isDefaultWorkspaceRow, loadStoredMap, persistCappedMap, shortLocalTime } from '../ui-util';
import { LiveTime } from '../components/live-time';
import { t } from '../i18n';
import { formatGoalDuration } from '../goal-focus';
import { readUsageStats } from '../usage-stats';
import { useSessionInfoCards } from '../session-info-cards';
import { zoomScale } from '../ui-zoom';
import { isTouchMode } from '../touch-hover';
import { isRemoteRoot, parseRemoteRoot } from '../root-scheme';
import { startTitleMarquee } from './title-marquee';
import { CardCopy, RemoteStatusBadge } from '../components/project-row-ui';
import { BusyContent } from '../components/busy';
import { Archive, Check, CircleHelp, Cloud, Clock, Folder, GitBranch, Layers, ListFilter, MessagesSquare, Pin, Server } from 'lucide-react';
import {
  ENTITY_DRAG_MIME,
  formatEntityMdLink,
  registerSessionMetaHint,
  serializeEntityDrag,
  type EntityRef,
} from '../components/entity-ref';

/** ProjectMenu 纯助手层（D32 中口径件批 PM-1 平移源,行为零变化）:
 *  模糊匹配/添加工作区图标/已读持久化/显示名与统计行/工作区可见性。 */

/** G14.75 模糊匹配:大小写不敏感子序列(字符依次命中即过);空查询恒真 */
export function fuzzyHit(text: string, query: string): boolean {
  if (query.trim() === '') return true;
  let i = 0;
  const t = text.toLowerCase();
  for (const ch of query.trim().toLowerCase()) {
    i = t.indexOf(ch, i);
    if (i < 0) return false;
    i += 1;
  }
  return true;
}

/** 列表浅等:30s 轮询/聚焦刷新的应答对象恒为新引用——setter 直喂
 *  即每 30s 换掉 rows/recents 身份,ProjectMenu 及 memo 分区全量重渲。此比较逐项浅等
 *  (同键集+基本值相等),内容未变则 setter 保旧引用=零重渲。O(n·k) 每 30s 一趟,可忽略 */
export function listShallowEqual<T extends object>(a: readonly T[] | null, b: readonly T[]): boolean {
  if (a === null || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    const xk = Object.keys(x);
    const yk = Object.keys(y);
    if (xk.length !== yk.length) return false;
    for (const k of xk) {
      if (!Object.hasOwn(y, k) || x[k as keyof T] !== y[k as keyof T]) return false;
    }
  }
  return true;
}

/** G14.195 已读会话持久化(localStorage `sunshinex.seen-sessions`):id → 最近已读 updatedAt。
 *  刷新不再全员亮蓝点(原内存 Set「本次运行内」即清空);行 updatedAt 新于已读时刻即重新视为
 *  未读(真·未读)。容量封顶 200(超出丢最旧),存储满/禁用静默。 */
const SEEN_KEY = 'sunshinex.seen-sessions';
export type SeenMap = Record<string, number>;
export function loadSeenMap(): SeenMap {
  return loadStoredMap<number>(SEEN_KEY);
}
export function persistSeenMap(m: SeenMap): void {
  persistCappedMap(SEEN_KEY, m, 200, (v) => v);
}

/** 已成功从服务端读回 /app/seen 的连接集（按 conn 实例隔离，跨测试零串态）：
 *  远程新域名 localStorage 为空且首拉 /app/seen 抢在 exchange cookie 前 401 时，未落此集前绝不
 *  直接 PUT /app/seen 整表覆盖服务端 seen.json，须先 GET 权威基线合并再写 */
const hydratedSeenConns = new WeakSet<object>();
export function markSeenHydrated(conn: object): void {
  hydratedSeenConns.add(conn);
}
export function isSeenHydrated(conn: object): boolean {
  return hydratedSeenConns.has(conn);
}

/** 已读戳单点(落底层):localStorage 即时 + /app/seen 服务端双写(断链/旧 daemon 静默)。
 *  返回落库 promise——联动上抛须待其落定,否则侧栏重拉读到旧档(竞态同 pin)。
 *  conn 取结构性子集(测试桩/旧连接缺 saveAppSeen 即跳过远端,探活口径同 sessionTasks) */
/** 显式标记未读抑制旗(「标记未读蓝点不亮」):顶栏 markUnread 落旗,
 *  压已读三面(打开面 stamp effects/侧栏自动已读)见旗即跳——蓝点亮到用户再次进入该会话
 *  (openSession 清旗)为止;localStorage 直写保证跨组件同拍可见 */
const AUTO_SEEN_SUPPRESS_KEY = 'sunshinex.autoseen-suppress';
function suppressMap(): Record<string, true> {
  try {
    return JSON.parse(localStorage.getItem(AUTO_SEEN_SUPPRESS_KEY) ?? '{}') as Record<string, true>;
  } catch {
    return {};
  }
}
export function suppressAutoSeen(journalId: string): void {
  const m = suppressMap();
  m[journalId] = true;
  try {
    localStorage.setItem(AUTO_SEEN_SUPPRESS_KEY, JSON.stringify(m));
  } catch {
    /* 隐私模式静默:蓝点可能被自动压回,尽力而为 */
  }
}
export function autoSeenSuppressed(journalId: string): boolean {
  return suppressMap()[journalId] === true;
}
export function clearAutoSeenSuppressed(journalId: string): void {
  const m = suppressMap();
  delete m[journalId];
  try {
    localStorage.setItem(AUTO_SEEN_SUPPRESS_KEY, JSON.stringify(m));
  } catch {
    /* 静默 */
  }
}

export function stampSeen(
  conn: { appSeen?: () => Promise<{ seen: Record<string, number> }>; saveAppSeen?: (m: Record<string, number>) => Promise<void> },
  journalId: string,
  at: number,
): Promise<void> {
  const seen = loadSeenMap();
  seen[journalId] = Math.max(seen[journalId] ?? -1, at);
  persistSeenMap(seen);
  if (typeof conn.saveAppSeen !== 'function') return Promise.resolve();
  if (typeof conn.appSeen === 'function' && !hydratedSeenConns.has(conn)) {
    return conn.appSeen().then(
      (r) => {
        hydratedSeenConns.add(conn);
        const merged: SeenMap = { ...r.seen };
        for (const [k, v] of Object.entries(loadSeenMap())) {
          merged[k] = Math.max(merged[k] ?? -1, v);
        }
        merged[journalId] = Math.max(merged[journalId] ?? -1, at);
        persistSeenMap(merged);
        return conn.saveAppSeen!(merged).then(() => undefined, () => undefined);
      },
      () => undefined,
    );
  }
  return conn.saveAppSeen(seen).then(() => undefined, () => undefined);
}

/** G14.115 RECENTS 分页显形:默认 10 条(约近 3 天窗),「显示更多」每次 +5、可连续点至全量;折叠复位 */
export const RECENT_VISIBLE_DEFAULT = 10;
export const RECENT_VISIBLE_STEP = 5;

/** 左栏滚动区上下边缘渐隐判定（纯函数，与工具/思考内滚、对话底缘共用 scrollFadeOf 单点） */
export { scrollFadeOf as sideScrollFadeOf } from '../scroll-fade';

/** 会话统计行(G14.17 回溯面):旁车 meta 有几段拼几段——轮/步/建档时刻;RECENTS 与搜索行
 *  tooltip 消费,空 meta 返回 ''(行 tooltip 退化为标题+id)。结构面签名(轮/步/建档时刻,
 *  本地时区单点——项目组行原 UTC 切片分叉已收编) */
export function sessionMetaLine(r: { runs?: number; steps?: number; createdAt?: string }, branch?: string): string {
  // G14.106 会话行 tooltip 收敛两行:会话名称(调用方拼)+「N 轮 M 步 · 创建于 时间」;
  // 前插分支信息(如 dev1,有则显)
  const parts: string[] = [];
  if (branch) parts.push(branch);
  // 用量统计开关:关=tooltip 不带轮次步数段(时刻保留)
  const usageOn = readUsageStats();
  if (usageOn && r.runs !== undefined) parts.push(t(`${r.runs} run${r.runs === 1 ? '' : 's'}`, `${r.runs} 轮`));
  if (usageOn && r.steps !== undefined) parts.push(t(`${r.steps} step${r.steps === 1 ? '' : 's'}`, `${r.steps} 步`));
  if (r.createdAt !== undefined) parts.push(t(`created ${shortLocalTime(r.createdAt)}`, `创建于 ${shortLocalTime(r.createdAt)}`));
  return parts.join(' · ');
}

/** 行内「归档」确认 morph 钮(确认态=红确认钮,常态=归档图标钮;点外取消由宿主
 *  useConfirmOutsideCancel 承载)——项目组行/最近会话行/置顶行三面同款(D41 G6a 收敛;
 *  确认态悬浮提示为三面统一补齐——图标钮场景按 §13.1 规则 4 应有提示) */
function ArchiveConfirmButton(props: {
  readonly active: boolean;
  readonly rowId: string;
  readonly onArm: () => void;
  readonly onConfirm: () => void | Promise<unknown>;
}): JSX.Element {
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** 二次确认统一形态:同图标原地红底 18px 盒(白 14px 图形),hover tip=确认归档;
   *  确认后在途原地 loading 并禁连点,宿主重拉落定即还原 */
  const confirm = (): void => {
    if (pending) return;
    const result = props.onConfirm();
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setPending(true);
      void Promise.resolve(result).catch(() => undefined).finally(() => {
        if (mounted.current) setPending(false);
      });
    }
  };
  return props.active || pending ? (
    <button
      type="button"
      className="sx-arm"
      aria-label={`${t('Confirm archive', '确认归档')} ${props.rowId}`}
      data-tip={t('Confirm archive', '确认归档')}
      disabled={pending}
      aria-busy={pending}
      onClick={(e) => {
        e.stopPropagation();
        confirm();
      }}
    >
      <BusyContent busy={pending}>
        <Archive size={14} strokeWidth={2} />
      </BusyContent>
    </button>
  ) : (
    <button
      type="button"
      className="sx-iconbtn"
      data-tip={t('Archive', '归档')}
      aria-label={`${t('Archive', '归档')} ${props.rowId}`}
      onClick={(e) => {
        e.stopPropagation();
        props.onArm();
      }}
    >
      <Archive size={14} strokeWidth={1.75} />
    </button>
  );
}

/** 会话行悬浮卡数据(四段制):完整会话名/分支/轮次步数/建档时刻;
 *  rootPath=所属项目根路径(名下细分割线后换行展示);
 *  chatId=平台聊天会话标识(飞书 oc_ 等)——在场时替代根路径行
 *  (聊天图标+id+复制钮,「hover 显示飞书会话 id,可复制」);
 *  chatTitle=聊天名称(单聊=聊天人名称,群聊=群聊名称);
 *  卡内聊天行退役(「hover 不要显示聊天名」——聊天名已在侧栏通道行副段),
 *  chatTitle 仅随档透传保留(数据面不动),chatId 仍参与根路径复制钮文案分叉 */
interface SessionRowInfo {
  readonly branch?: string;
  readonly runs?: number;
  readonly steps?: number;
  readonly createdAt?: string;
  readonly rootPath?: string;
  readonly chatId?: string;
  readonly chatTitle?: string;
  /** SUNX 所属群组名（「sunx hover 信息增加群组信息,群组图标+名称」） */
  readonly group?: string;
  /** remote 行主机显示名(remote-workspace-ssh Task 14):仅项目组行可携(WorkspaceRow.hostName
   *  透传);Sunx/最近行无主机档案,经 root 谓词给「远程工作区」通用标 */
  readonly hostName?: string;
  /** remote 行设备地址(公共项目组件 C3,「会话 hover 加所属设备信息 ip 用户」;
   *  追加「设备/地址分两行」):档案 host 串(user@hostname/ip),ProjectMenu 按
   *  remoteHosts join 合成透传;缺席=无地址行 */
  readonly deviceAddr?: string;
  /** remote 行连接状态(「hover 信息也显示连接状态」):池观测投影
   *  (ready/idle/connecting/error),ProjectMenu 按 remoteHosts join 合成透传;缺席=无状态标 */
  readonly deviceState?: 'ready' | 'idle' | 'connecting' | 'error';
}

/** 会话行悬浮卡(文本 data-tip 退役):固定宽 280,仅应用宽度不够时收缩
 *  (min 160);四段信息——①会话名占一到多行(换行不省略)②分支图标+分支名③图标+轮次·步数
 *  ④时钟图标+建档时刻,②③④各占一行,宽度不够尾部省略。fixed 定位贴侧栏右缘,行垂直居中;
 *  视觉测量写入本地样式按 D50 契约 /zoomScale() 归一 */
function SessionHoverCard(props: {
  readonly label: string;
  readonly info: SessionRowInfo;
  /** 锚点视觉坐标(summary 中心)与侧栏右缘(视觉 px) */
  readonly anchor: { top: number; height: number; menuRight: number };
  /** 卡上悬停桥(「鼠标无法停留」):行 span leave 只延时收卡,卡内 enter
   *  取消收卡、卡 leave 即收——行与卡之间 4px 缝隙不再打断悬停 */
  readonly onCardEnter: () => void;
  readonly onCardLeave: () => void;
}): JSX.Element {
  const z = zoomScale();
  // 低应用宽度不越视口:余量不足时收缩,下限 120(「不要超出视口」)
  const avail = (window.innerWidth - props.anchor.menuRight - 12) / z;
  const width = Math.max(120, Math.min(280, avail));
  const { branch, runs, steps, createdAt, rootPath, chatId, chatTitle, group, hostName, deviceAddr, deviceState } = props.info;
  // 远程 root 面(Task 14;云图标):root 谓词判定(禁手拼 startsWith)——远程行卡=Cloud 图标+主机行
  // (主机名缺=「远程工作区」通用标,Sunx/最近行同权);路径剥壳显示远端绝对路径,复制仍 URI 原样
  const remote = rootPath !== undefined && rootPath !== '' && isRemoteRoot(rootPath);
  let remotePath = rootPath;
  if (remote && rootPath !== undefined) {
    try {
      remotePath = parseRemoteRoot(rootPath).path;
    } catch {
      remotePath = rootPath; // 谓词过而解析炸=配置畸变,原样兜底不渲染空行
    }
  }
  const hostLabel = hostName !== undefined && hostName !== '' ? hostName : t('Remote workspace', '远程工作区');
  // 设备归属行(C3,「会话 hover 加所属设备信息 ip 用户」;云图标):Cloud+主机名·用户@IP
  // (地址=档案 host 串,缺席只显主机名);路径行回归纯路径(主机归属不再拼进路径行,免重复)
  // 聊天名行(「群组名称应该是群组的图标加上名称,单独一行,不是后面副标题
  // 显示」:头行副段混排退役,聊天/群名=MessagesSquare 图标+名称独立行,旧形态回归;侧栏行副段
  // 不受影响);chatId 仍参与根路径复制钮文案分叉
  const chatName = chatTitle !== undefined && chatTitle !== '' ? chatTitle : chatId;
  // 用量统计开关:关=悬停卡隐轮次步数行
  const usageOn = readUsageStats();
  const stats: string[] = [];
  if (usageOn && runs !== undefined) stats.push(t(`${runs} run${runs === 1 ? '' : 's'}`, `${runs} 轮`));
  if (usageOn && steps !== undefined) stats.push(t(`${steps} step${steps === 1 ? '' : 's'}`, `${steps} 步`));
  const card = (
    <div
      className="sx-sess-card"
      style={{ left: (props.anchor.menuRight + 4) / z, top: (props.anchor.top + props.anchor.height / 2) / z, width }}
      onMouseEnter={props.onCardEnter}
      onMouseLeave={props.onCardLeave}
    >
      <div className="sx-sess-card-name">
        {props.label}
        <CardCopy text={props.label} label={t('Copy session name', '复制会话名')} />
      </div>
      {/* SUNX 所属群组行（「hover 信息增加群组信息,群组图标+名称」）：
          群组图标+群名,紧随会话名,通道行/普通行不传不显 */}
      {group !== undefined && group !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path">
            <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{group}</span>
          </div>
        </>
      )}
      {/* 聊天/群名行(独立行:群组图标+名称;chatTitle 缺席回落 chatId+复制钮,旧会话兜底) */}
      {chatName !== undefined && chatName !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path" data-tip={chatName}>
            <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{chatName}</span>
            {(chatTitle === undefined || chatTitle === '') && chatId !== undefined && chatId !== '' && (
              <CardCopy text={chatId} label={t('Copy chat ID', '复制聊天 ID')} />
            )}
          </div>
        </>
      )}
      {/* 远程两行+状态标:①设备行=Cloud+设备名,右贴统一状态标
          (RemoteStatusBadge:状态图标+文字,与设置卡/设备下拉同款);②地址行=Server 图标+
          档案地址串(user@ip)——「三个同样图标换一下:文件行文件图标,设备行云,地址行 Server」。
          路径行回 Folder(文件还是文件图标) */}
      {remote && (
        <>
          {/* 分割线(「第一个也加上一个分割线」:头行下首行(设备行)与其余
              行同形,群组/聊天/路径行都带分隔,设备行不例外) */}
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-row">
            <Cloud size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{hostLabel}</span>
            {deviceState !== undefined && <RemoteStatusBadge state={deviceState} title={props.info.deviceAddr} />}
          </div>
          {deviceAddr !== undefined && deviceAddr !== '' && (
            <div className="sx-sess-card-row">
              <Server size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{deviceAddr}</span>
            </div>
          )}
        </>
      )}
      {rootPath !== undefined && rootPath !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path">
            <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{remote ? (remotePath ?? rootPath) : rootPath}</span>
            <CardCopy text={rootPath} label={chatId !== undefined && chatId !== '' ? t('Copy workspace path', '复制工作区路径') : t('Copy project path', '复制项目地址')} />
          </div>
        </>
      )}
      {branch !== undefined && branch !== '' && (
        <div className="sx-sess-card-row">
          <GitBranch size={14} strokeWidth={1.75} />
          <span>{branch}</span>
          <CardCopy text={branch} label={t('Copy branch name', '复制分支名')} />
        </div>
      )}
      {stats.length > 0 && (
        <div className="sx-sess-card-row">
          <Layers size={14} strokeWidth={1.75} />
          <span>{stats.join(' · ')}</span>
        </div>
      )}
      {createdAt !== undefined && (
        <div className="sx-sess-card-row">
          <Clock size={14} strokeWidth={1.75} />
          <span>{t(`created ${shortLocalTime(createdAt)}`, `创建于 ${shortLocalTime(createdAt)}`)}</span>
        </div>
      )}
    </div>
  );
  // 卡挂 body 层(「hover 信息应该在最上面」——卡被 composer 盖住):
  // fixed z150 只在根层叠上下文里恒顶;挂行 li 内时被菜单链层叠上下文压进主区之下
  // (ref-chip-preview「挂 body 层避 chat-dock transform 包含块劫持」同族先例)
  return createPortal(card, document.body);
}

/** 侧栏会话双击编辑目标(journal 寻址;普通会话→改名弹窗,Sunx→编辑 Sunx 弹窗) */
export interface SessionEditTarget {
  readonly id: string;
  readonly label: string;
  readonly root?: string;
  readonly kind?: string;
  readonly groupId?: string;
  readonly liveSessionId?: string;
}

/** 双击判定窗(单击延迟打开会话;在此期间收到 dblclick 则取消打开改为编辑) */
export const SESSION_DOUBLE_CLICK_DELAY_MS = 220;

/** 会话行（项目组行/最近会话行两组共用，D41 G6b 收敛；DOM 以 RECENTS 形为准）：置顶钮（pin 未传
 *  =不渲染）+运行/未读状态点+标题（悬浮卡贴标题）+相对时间+归档确认 morph。open 已在
 *  调用方闭包好各自寻址形（组行 3 参/recents 2 参）与 root 缺省守卫。
 *  行布局与最近会话完全同款；双击行打开编辑弹窗(普通会话改名 / Sunx 编辑 Sunx) */
export function SessionRow(props: {
  readonly rowId: string;
  readonly label: string;
  /** 行副段(「全局 · 分隔改一主一副」:通道行=会话名主+聊天名副;缺省=单段)。
   *  只上行显形——悬浮卡头行只显主段(label),聊天名不再重复入卡(同日「hover 不要显示聊天名」) */
  readonly labelSub?: string;
  readonly info: SessionRowInfo;
  readonly updatedAt: number;
  /** 运行中本轮开始时刻（daemon 行 runStartedAt）：运行态计时锚点；缺席回落 updatedAt */
  readonly runStartedAt?: number;
  readonly active: boolean;
  readonly running: boolean;
  /** 会话待确认(主菜单「?」图标):运行中遇 ask/approval 挂起,转圈换 ? 图标 */
  readonly awaiting?: boolean;
  /** 定时任务执行会话:相对时间左侧挂钟面图标,与定时任务入口同件 */
  readonly scheduled?: boolean;
  /** 目标摘要（/goal 目标模式；列表行只带紧凑摘要） */
  readonly goal?: { text: string; status: string; startedAt: number; endedAt?: number; rounds: number };
  readonly unseen: boolean;
  readonly busy: boolean;
  readonly onOpen: () => void;
  /** 双击行:打开编辑弹窗(普通会话改名 / Sunx 编辑 Sunx;缺省=无编辑态,点击即时打开) */
  readonly onEdit?: () => void;
  readonly pin?: { onPin: () => void };
  readonly confirmId: string;
  readonly onArm: () => void;
  readonly onConfirm: () => void;
  /** 左侧菜单拖拽入输入框载荷（传值即 draggable，携带 text/sunshinex-entity） */
  readonly dragEntity?: EntityRef;
  /** 信息卡分支懒加载：未缓存的 root 首次悬停才请求（避免启动时按工作区清单批量拉 git） */
  readonly onNeedBranch?: (root: string) => void;
}): JSX.Element {
  const dot =
    props.awaiting === true ? (
      // 待确认优先于一切态(用户裁定「转圈图标显示成 ? 问题确认图标」):需要用户输入是当前
      // 最该被看见的状态,转圈/未读都让位;accent 色呼应可点链接语言
      <span className="sx-session-dot asking">
        <CircleHelp size={16} strokeWidth={1.75} />
      </span>
    ) : props.running ? (
      <span className="sx-session-dot running" />
    ) : props.unseen && !props.active ? (
      // 当前打开的会话恒已读(「处于当前会话,到自动已读」):active 行不亮
      // 蓝点——后台 markSeen effect 异步补戳,渲染层此守卫兜即时态(新活动帧落到补戳间隙不闪点)
      <span className="sx-session-dot unseen" />
    ) : null;
  // 悬浮卡显隐(四段卡替代文本 tip):enter 锚 summary 量位,leave/行点击即收;
  // 「鼠标无法停留」:行 leave 改 140ms 延时收,卡 enter 取消、卡 leave 即收
  /** 会话信息卡显隐(普通态不显示,开发者模式缺省开) */
  const infoCards = useSessionInfoCards();
  const [hover, setHover] = useState<{ top: number; height: number; menuRight: number } | null>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  const hoverDelayClose = (): void => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setHover(null), 140);
  };
  const hoverCancelClose = (): void => window.clearTimeout(hoverTimer.current);
  /** 截断标题 hover 跑马灯(固定速度循环,title-marquee 控制器):移开/点击/拖拽/卸载即停并归位 */
  const summaryInnerRef = useRef<HTMLSpanElement | null>(null);
  const marqueeStopRef = useRef<(() => void) | null>(null);
  const stopMarquee = (): void => {
    marqueeStopRef.current?.();
    marqueeStopRef.current = null;
  };
  /** 单击延迟(有双击编辑面时生效):等待双击窗结束再打开会话,双击则取消打开改走编辑 */
  const clickTimerRef = useRef<number | undefined>(undefined);
  const clearClickTimer = (): void => {
    if (clickTimerRef.current !== undefined) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = undefined;
    }
  };
  useEffect(
    () => () => {
      marqueeStopRef.current?.();
      marqueeStopRef.current = null;
      if (clickTimerRef.current !== undefined) window.clearTimeout(clickTimerRef.current);
    },
    [],
  );
  // 侧栏加载到真实会话元数据时同步写入轻缓存（补齐自定义目录/协议兜底的精确类型与平台图标）
  const dragEntity = props.dragEntity;
  useEffect(() => {
    if (dragEntity === undefined) return;
    registerSessionMetaHint(dragEntity.id, {
      kind: dragEntity.kind,
      ...(dragEntity.platform !== undefined ? { platform: dragEntity.platform } : {}),
      title: dragEntity.label,
      ...(dragEntity.file !== undefined ? { file: dragEntity.file } : {}),
    });
  }, [dragEntity]);
  return (
    <li
      data-row-id={props.rowId}
      className={`session-row sx-session-row${props.active ? ' active' : ''}`}
      data-session-row="1"
      draggable={dragEntity !== undefined}
      onDragStart={
        dragEntity !== undefined
          ? (e) => {
              hoverCancelClose();
              stopMarquee();
              clearClickTimer();
              setHover(null);
              e.dataTransfer.setData(ENTITY_DRAG_MIME, serializeEntityDrag(dragEntity));
              e.dataTransfer.setData('text/plain', formatEntityMdLink(dragEntity));
              e.dataTransfer.effectAllowed = 'copy';
            }
          : undefined
      }
      onClick={() => {
        hoverCancelClose();
        stopMarquee();
        setHover(null);
        if (props.busy) return;
        if (props.onEdit === undefined) {
          props.onOpen();
          return;
        }
        clearClickTimer();
        clickTimerRef.current = window.setTimeout(() => {
          clickTimerRef.current = undefined;
          props.onOpen();
        }, SESSION_DOUBLE_CLICK_DELAY_MS);
      }}
      onDoubleClick={(e) => {
        if (props.onEdit === undefined) return;
        if ((e.target as HTMLElement | null)?.closest('button') != null) return;
        e.preventDefault();
        clearClickTimer();
        hoverCancelClose();
        stopMarquee();
        setHover(null);
        props.onEdit();
      }}
    >
      {props.pin !== undefined && (
        <button type="button" className="sx-pin-btn" data-tip={t('Pin', '置顶')}
          aria-label={`${t('Pin', '置顶')} ${props.rowId}`}
          onClick={(e) => {
            e.stopPropagation();
            props.pin?.onPin();
          }}
        >
          <Pin size={16} strokeWidth={1.75} />
        </button>
      )}
      {dot}
      <span className="session-summary" data-id={props.rowId}
        onMouseEnter={(e) => {
          if (isTouchMode()) return; // 触摸模式点击会话行即打开会话，不再弹悬浮卡避免与跳转/收抽屉冲突
          const inner = summaryInnerRef.current;
          if (inner !== null) {
            stopMarquee();
            marqueeStopRef.current = startTitleMarquee(e.currentTarget, inner);
          }
          // 浮窗抽屉在座不弹信息卡（「抽屉浮窗下,不再展示侧栏 hover 信息」）：
          // 抽屉是临时悬浮层,卡(fixed z150)会越出抽屉右缘压住主区
          if (e.currentTarget.closest('.sx-shell.sx-menu-float') !== null) return;
          if (infoCards && props.info.branch === undefined && props.info.rootPath !== undefined && props.info.rootPath !== '') {
            props.onNeedBranch?.(props.info.rootPath);
          }
          const r = e.currentTarget.getBoundingClientRect();
          const menu = e.currentTarget.closest('.sx-menu');
          setHover({ top: r.top, height: r.height, menuRight: menu !== null ? menu.getBoundingClientRect().right : r.right });
        }}
        onMouseLeave={() => {
          stopMarquee();
          hoverDelayClose();
        }}
      >
        {/* 悬停跑马灯走内层 transform(2026-12-18 用户实测「hover 左右抖动、变卡」):text-indent 是布局属性
            每帧触发行内重排,列表长时卡顿抖帧;内层块位移走合成器,父层 overflow 裁剪不变 */}
        <span className="session-summary-inner" ref={summaryInnerRef}>
          {props.label}
          {/* 行副段(一主一副;two-part-sub=12px 暗色,与 pill 副段/项目行 proj-own 同语言) */}
          {props.labelSub !== undefined && props.labelSub !== '' && <span className="two-part-sub">{props.labelSub}</span>}
          {props.goal !== undefined && (
            <span className={`two-part-sub session-goal-sub goal-${props.goal.status}`}>
              {props.goal.status === 'running'
                ? t('Goal running', '目标执行中')
                : props.goal.status === 'done'
                  ? t('Goal done', '目标已完成')
                  : props.goal.status === 'paused'
                    ? t('Goal paused', '目标已暂停')
                    : props.goal.status === 'failed'
                      ? t('Goal failed', '目标未完成')
                      : t('Goal ended', '目标已结束')}
              {' · '}
              {formatGoalDuration((props.goal.endedAt ?? (props.goal.status === 'running' ? Date.now() : props.goal.startedAt)) - props.goal.startedAt)}
            </span>
          )}
        </span>
      </span>
      {infoCards && hover !== null && (
        <SessionHoverCard
          label={props.label}
          info={props.info}
          anchor={hover}
          onCardEnter={hoverCancelClose}
          onCardLeave={hoverDelayClose}
        />
      )}
      <span className="session-meta">
        {props.scheduled === true && (
          <span className="session-sched-icon" data-tip={t('Scheduled task', '定时任务')}>
            <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
          </span>
        )}
        <LiveTime ts={props.running && props.runStartedAt !== undefined ? props.runStartedAt : props.updatedAt} />
      </span>
      <span className="session-row-actions">
        <ArchiveConfirmButton
          active={props.confirmId === props.rowId}
          rowId={props.rowId}
          onArm={props.onArm}
          onConfirm={props.onConfirm}
        />
      </span>
    </li>
  );
}

/** 工作区显示名:别名(Task A 透出 WorkspaceRow.name;公共项目组件 C2 侧栏组头「重命名」的
 *  上屏面——改名落档后组头即时同名)优先,无别名回真实项目目录名(basename),路径 slug 仅兜底
   *  (可读性:路径 slug「D-project-bi-mammoth-internal-410e80d4」换行破碎不可读
 *  ——目录名才是用户心智的项目名) */
/** default 锚点唯一化(G14.10):临时锚 <tmp>/sunshinex-default 在场时,旧仓库内 default
 *  工作区行隐藏(目录与历史会话保留,RECENTS/搜索仍可达)——两个「default」行只示其一 */
export function visibleWorkspaces(rows: WorkspaceRow[]): WorkspaceRow[] {
  // G14.34:默认锚点工作区(sunshinex-default,非项目会话的落点)不再入 PROJECTS 列表——
  // 其会话仍经 RECENTS 可达(attach 只需 root/slug,与工作区行在场与否无关)
  // 「创建项目不要自动在项目分组下创建,只有真正发送第一个会话时才创建」:新建注册=hidden,
  // 首会话落座摘除隐藏档才入组；「清理归档/删除会话不摘项目夹与左侧菜单项」：已登记项目
  // 会话清空后仍保留在 PROJECTS（显式「删除工作区项目」才移除）。
  return rows.filter((r) => {
    if (r.hidden === true) return false;
    if (r.root === undefined) return r.sessionCount > 0; // 历史无档行不可 attach：有会话才占位，空壳不列
    if (isDefaultWorkspaceRow(r)) return false; // G14.34:默认锚点不入 PROJECTS(会话走 RECENTS);2026-12-18 单点 isDefaultWorkspaceRow(daemon isDefault 字段优先)
    return true;
  });
}

/** 默认工作区锚(welcome use-welcome-workspaces 同规则收敛单点):sunshinex-default 锚行 root
 *  优先,default/sunshinex-default*(带尾哈希变体)同义坍缩次之,全无回落字面 'default'
 *  (daemon createSession 同规则解析)。新建 Sunx 弹窗缺省工作目录锚消费(sunx P1 Task 6) */
export function defaultWorkspaceAnchor(rows: WorkspaceRow[] | null): string {
  const usable = (rows ?? []).filter((r) => r.root !== undefined && r.root !== '');
  const anchor = usable.find(isDefaultWorkspaceRow);
  return anchor?.root ?? 'default';
}

/** 行内「确认」morph 点外部取消(归档/删除二次确认,点击其他地方即取消):
 *  confirmId 非空时挂 document mousedown——点击落在确认行(data-row-id=confirmId)外即清;
   mousedown 先于 click,点他行「归档/删除」时先取消旧再入列新,时序自洽。三面共用
   (归档层删除/项目组行归档/最近会话行归档) */
export function useConfirmOutsideCancel(confirmId: string, cancel: () => void): void {
  useEffect(() => {
    if (confirmId === '') return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target instanceof Element ? e.target.closest(`[data-row-id="${confirmId}"]`) : null;
      if (target !== null) return; // 确认行内点击(含「确认」钮本体)不取消
      cancel();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [confirmId, cancel]);
}

/** 会话行运行态单点(最近/项目组/置顶/归档四处同口径):本会话以 GUI 本地运行集为准(帧驱动即时),
 *  他会话看 daemon 行标注 liveSessionId(仅 running 运行时才带) */
export function rowRunning(active: boolean, activeSessionId: string, runningIds: ReadonlySet<string>, liveSessionId: string | undefined): boolean {
  return active ? runningIds.has(activeSessionId) : liveSessionId !== undefined && liveSessionId !== activeSessionId;
}

/** 组头排序弹层 zIndex 单点（D75 收敛：两处直写魔数退役）——遮罩在下、弹层在上 */
const SORT_OVERLAY_Z = 44;
const SORT_POP_Z = 45;

/** 组头排序钮+radio 弹层共用件（D75 收敛：sunx 二选与 projects 三选近逐字双写
 *  收编单点）——遮罩点击即收（不挡弹层自身,z 序在弹层之下）、选中项 Check 徽标、选项面经
 *  items 注入（label 为已 t() 化文案）。buttonMouseDown=sunx 组头同款 mousedown 截断（projects
 *  头无此语义不传） */
export function SortPop<M extends string>({ open, ariaLabel, buttonLabel, items, mode, onPick, onClose, onToggle, buttonMouseDown }: {
  open: boolean;
  ariaLabel: string;
  buttonLabel: string;
  items: ReadonlyArray<{ mode: M; label: string }>;
  mode: M;
  onPick: (m: M) => void;
  onClose: () => void;
  onToggle: () => void;
  buttonMouseDown?: (e: React.MouseEvent) => void;
}): JSX.Element {
  return (
    <>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: SORT_OVERLAY_Z, background: 'transparent' }} onClick={onClose} />
          <div className="sx-menu-pop sx-ws-sort-pop" role="menu" aria-label={ariaLabel} style={{ zIndex: SORT_POP_Z }}>
            {items.map(({ mode: m, label }) => (
              <button key={m} type="button" role="menuitemradio" aria-checked={mode === m} className={`sx-menuitem${mode === m ? ' sx-ws-sort-active' : ''}`} onClick={() => onPick(m)}>
                <span className="sx-ws-sort-name">{label}</span>
                {mode === m && <Check size={14} strokeWidth={2} aria-hidden="true" />}
              </button>
            ))}
          </div>
        </>
      )}
      <button
        type="button"
        className="sx-iconbtn"
        aria-label={buttonLabel}
        // 「排序不是 i18n」:buttonLabel 是英文测试钩子(aria 定位用),
        // 人类可见提示取 ariaLabel(调用点传 t('Sort Sunx','Sunx 排序') 之类)——两者职责分离
        data-tip={ariaLabel}
        onMouseDown={buttonMouseDown}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        <ListFilter size={14} strokeWidth={1.75} />
      </button>
    </>
  );
}
