import type { SessionEvent } from '../../src/types';
import { LruMap } from './lru-map';
import type { ConnectionState, ConfigChangedInfo, WsFrame, GuiApprovalReq, GuiAskReq, GuiPlanApprovalReq, ExposeSnapshotMsg, SurfaceRpcFrameMsg } from './connection-types';

/** WS 传输状态机（D32 批A′ 拆分自 connection.ts）：连接/退避重连/代次失效/单调 seq 过滤/挂起帧
 *  去重分发——RPC 面仅消费 state/generation/lastSeqBySession/currentSocket/close 五面；事件流、挂起
 *  卡、重置与状态变迁经 TransportCallbacks 注入。行为零变化（connection.test 为锚）。
 */

interface TransportCallbacks {
  onEvent(sessionId: string, e: SessionEvent, seq: number): void;
  onApproval?(sessionId: string, pid: string, req: GuiApprovalReq): void;
  onAsk?(sessionId: string, pid: string, req: GuiAskReq): void;
  /** 阶段三 plan-arm(spec §5.1):plan-approval 挂起帧同通道分发(同 pid 去重/重连重发幂等) */
  onPlanApproval?(sessionId: string, pid: string, req: GuiPlanApprovalReq): void;
  onReset(): void;
  onResetSession?(sessionId: string): void;
  /** Task 21 config-changed 下行帧回调（daemon 级无 sessionId——不 seq/不去重，帧帧回调）：
   *  可选注册——未注册即忽略（旧上层零感知），帧主流程零扰动 */
  onConfigChanged?(f: ConfigChangedInfo): void;
  /** expose 状态帧回调（远程暴露 Task 6，daemon 级无 sessionId——不 seq/不去重，帧帧回调）：
   *  可选注册——未注册即忽略（同 config-changed 口径），帧主流程零扰动 */
  onExpose?(snapshot: ExposeSnapshotMsg, phoneConnected?: boolean): void;
  /** 隧道单消费槽踢下线（反馈轮）：服务端以 4001 'superseded' 关闭本连接（新消费端
   *  接管/链接面变更）时回调一次——上层据此显示「链接已在其他设备打开/已失效」；传输面收到 4001
   *  即入 closed 终态（不再退避重连——旧身份重连必 401 循环无意义） */
  onSuperseded?(): void;
  onSurfaceRpc?(frame: SurfaceRpcFrameMsg): void | Promise<void>;
  onStateChange?(next: ConnectionState): void;
}

interface ConnectionTransport {
  state(): ConnectionState;
  generation(): number;
  readonly lastSeqBySession: Map<string, number>;
  currentSocket(): WebSocket | undefined;
  close(): void;
  /** 4B-3 focus 上行单点：声明本连接关注的会话集（主会话+辅助会话）——服务端据此跳过他会话的
   *  token/reasoning 细帧（状态边界帧恒达）;未调用过的连接=旧客户端形态全量广播零破坏。
   *  声明同时记账：之后每次（重）连 URL 直携 `?focus=&sides=`——重连首拍回放即精准。
   *  sessionId 空串（欢迎页无会话）=不声明（no-op,保持全量）。 */
  sendFocus(sessionId: string, sideIds?: string[]): void;
  /** 终态（4001 踢线）后就地重开（「重新连接平滑过渡」）：换票 200 后不必整页重载——
   *  原 closed 态清退避计数、回到 connecting 并立即 connect；非 closed 态幂等无动作 */
  reopen(): void;
}

export function toWsUrl(httpUrl: string): string {
  if (httpUrl.startsWith('https://')) return `wss://${httpUrl.slice('https://'.length)}`;
  if (httpUrl.startsWith('http://')) return `ws://${httpUrl.slice('http://'.length)}`;
  return httpUrl;
}

const BACKOFF_CAP_MS = 30_000;
/** 退避基数缺省 */
export const DEFAULT_BACKOFF_BASE_MS = 1_000;
/** 4C-1 挂起 pid 去重表 FIFO 帽(条):表本体在 createConnectionTransport 内(连接生命周期维) */
export const SEEN_PIDS_MAX = 2000;

/** 4B-3 已声明焦点集（sendFocus 记账;(重)连 URL 与 open 后重申共用） */
interface TransportFocus {
  sessionId: string;
  sideIds: string[];
}

function wsUrl(base: string, focus: TransportFocus | null): string {
  let url = base.replace(/\/+$/, '');
  // P1 Task 7:?batch=1 声明合帧能力(daemon 据此分路——事件帧 30ms 窗打包,挂起帧直发;
  // 老客户端不带此参行为逐字节不变)。4B-3:已声明焦点集再携 ?focus=&sides=——重连回放面
  // 首拍即按焦点集精准回放(不等上行消息;URL 与上行消息同一 focusSet 语义)
  const qs = new URLSearchParams({ batch: '1' });
  if (focus !== null) {
    qs.set('focus', focus.sessionId);
    if (focus.sideIds.length > 0) qs.set('sides', focus.sideIds.join(','));
  }
  return `${toWsUrl(url)}/events?${qs.toString()}`;
}

export function createConnectionTransport(base: string, token: string | undefined, backoffBaseMs: number, cb: TransportCallbacks): ConnectionTransport {
let status: ConnectionState = 'connecting';
let ws: WebSocket | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
/** 连续失败计数（成功建立清零）→ 退避指数 n；首个延迟恒 = base×2^0 */
let failures = 0;
/** 每会话 seq 基线：连接建立清零（重连=全量重放），sessionSnapshot 应答抬高（防双应用）；
 *  过滤单点 deliver 只读此表 */
const lastSeqBySession = new Map<string, number>();
/** G4 挂起 pid 去重表(连接生命周期维;4C-1 有界化):同 pid 帧只回调一次。pid 是 daemon 级
 *  铸票,跨会话全局唯一,单表足矣。4C-1 上限 SEEN_PIDS_MAX=2000 的 FIFO 有界集合(只 has/set
 *  不 get ⇒ LruMap 插入序即 FIFO,超帽淘汰最早入表者);值=sessionId 备查(会话归账面)。
 *  **4C-1 契约裁量——reset 路径不清表(有意偏离 brief 字面)**:brief/spec 提「在 WS onReset 时
 *  清空重建」,但两条 reset 路径均被 connection.test 为锚的 G4 幂等契约钉死——①会话 reset 帧
 *  (⑧:reset 后同 pid 重发仍零回调);②连接级 onReset(⑧ 尾:掉线重连后同 pid 重发仍零回调;
 *  daemon 侧 /events 接入即 pendingFrames 重发,daemon-ws.ts「挂起重发」)。daemon 在册挂起帧
 *  每次连接都重发、快照 pending 是 reseed 后卡片唯一来源,清表=重连即重出已显卡(
 *  「双发 ask 只出一张卡」回归)。内存有界目标由 FIFO 帽完整达成(无界 Set→≤2000,最旧出局);
 *  跨 daemon 重启撞号由 daemon 侧 pid 进程盐消解(根修在 mintPid) */
const seenPids = new LruMap<string, string>(SEEN_PIDS_MAX);
/** 连接代次：旧 socket 迟到回调（close 后回放的 onclose、慢到的 snapshot 应答）凭此失效 */
let generation = 0;
/** 4B-3 已声明焦点集（null=从未声明=旧客户端形态:URL 不带 focus,open 不重申） */
let focus: TransportFocus | null = null;

/** focus 帧上行（open 后重申/切换会话即时声明共用单点）：socket 在开态才发——未开态由
 *  下次 connect() 的 URL ?focus= 兜底（重连回放面已准）;已死连接静默弃（close 面自愈） */
function sendFocusFrame(): void {
  const sock = ws;
  if (focus === null || sock === null || sock.readyState !== 1) return; // 1=OPEN（浏览器常量,桩面友好）
  try {
    sock.send(JSON.stringify({ kind: 'focus', sessionId: focus.sessionId, ...(focus.sideIds.length > 0 ? { sideIds: focus.sideIds } : {}) }));
  } catch {
    // 已死连接：close 事件统一收口,重连 URL 已带焦点集
  }
}

function setState(next: ConnectionState): void {
  status = next;
  cb.onStateChange?.(next);
}

/** seq 过滤单点（每会话独立）：≤ 基线丢（补发/乱序旧帧），> 更新基线并按 sessionId 投上层 */
function deliver(sessionId: string, seq: number, e: SessionEvent): void {
  if (seq <= (lastSeqBySession.get(sessionId) ?? 0)) return;
  lastSeqBySession.set(sessionId, seq);
  cb.onEvent(sessionId, e, seq);
}

/** G4 挂起帧单点（无 seq，不入单调序列）：pid 去重后按 kind 回调——同 pid 重复帧（含重连
 *  重发）只回调一次；reset 通知不走此径（帧帧回调，见 onmessage）。阶段三 plan-arm(spec §5.1)
 *  增 plan-approval 分支——三 kind 同表同去重口径 */
function deliverPending(sessionId: string, pid: string, req: unknown, kind: 'approval' | 'ask' | 'plan-approval'): void {
  if (typeof req !== 'object' || req === null) return; // 坏载荷忽略
  if (seenPids.has(pid)) return; // 重连重发/重复帧幂等
  seenPids.set(pid, sessionId); // FIFO 有界(4C-1):超 2000 淘汰最早入表者
  if (kind === 'approval') cb.onApproval?.(sessionId, pid, req as GuiApprovalReq);
  else if (kind === 'ask') cb.onAsk?.(sessionId, pid, req as GuiAskReq);
  else cb.onPlanApproval?.(sessionId, pid, req as GuiPlanApprovalReq);
}

/** 事件/挂起帧处理单点（P1 Task 7 自 onmessage 抽出——batch 解包循环逐帧复用同一条通道）：
 *  挂起帧 pid 去重回调；事件帧过 deliver 单调 seq 过滤；其余形态忽略 */
function handleEventFrame(frame: WsFrame): void {
  if (frame.kind === 'surface-rpc') {
    if (
      typeof frame.requestId === 'string' && frame.requestId !== ''
      && typeof frame.sessionId === 'string' && frame.sessionId !== ''
      && typeof frame.surfaceId === 'string' && frame.surfaceId !== ''
      && typeof frame.callFunction === 'object' && frame.callFunction !== null && !Array.isArray(frame.callFunction)
      && typeof frame.timeoutMs === 'number'
    ) {
      const cf = frame.callFunction as { '@call'?: unknown; catalogId?: unknown; args?: unknown };
      if (typeof cf['@call'] === 'string' && typeof cf.args === 'object' && cf.args !== null && !Array.isArray(cf.args)) {
        void Promise.resolve(cb.onSurfaceRpc?.({
          kind: 'surface-rpc',
          requestId: frame.requestId,
          sessionId: frame.sessionId,
          surfaceId: frame.surfaceId,
          callFunction: {
            '@call': cf['@call'],
            ...(typeof cf.catalogId === 'string' ? { catalogId: cf.catalogId } : {}),
            args: cf.args as Record<string, unknown>,
          },
          timeoutMs: frame.timeoutMs,
        })).catch(() => {});
      }
    }
    return;
  }
  // G4 审批/问询挂起帧 + 阶段三 plan-approval 挂起帧：无 seq——pid 去重后回调（寻址键=帧顶层 pid）
  if (frame.kind === 'approval' || frame.kind === 'ask' || frame.kind === 'plan-approval') {
    if (typeof frame.sessionId !== 'string' || frame.sessionId.length === 0) return;
    if (typeof frame.pid !== 'string' || frame.pid.length === 0) return;
    deliverPending(frame.sessionId, frame.pid, frame.req, frame.kind);
    return;
  }
  if (frame.kind !== 'event' || typeof frame.seq !== 'number' || !frame.e) return;
  if (typeof frame.sessionId !== 'string' || frame.sessionId.length === 0) return;
  deliver(frame.sessionId, frame.seq, frame.e);
}

function detach(sock: WebSocket): void {
  sock.onopen = null;
  sock.onmessage = null;
  sock.onclose = null;
  sock.onerror = null;
}

/** 掉线收口（onclose/onerror 同路径）：非显式 close 且本 socket 仍在代 → 退避重连。
 *  code=4001（服务端单消费槽踢线）→ onSuperseded 回调 + closed 终态不重连（旧身份重连必 401） */
function onLost(sock: WebSocket, gen: number, code = 0): void {
  if (status === 'closed' || gen !== generation) return;
  generation += 1; // 本连接逻辑退场（迟到回调全部失效）
  detach(sock);
  if (ws === sock) ws = null;
  if (code === 4001) {
    cb.onSuperseded?.();
    setState('closed');
    return;
  }
  scheduleRetry();
}

function scheduleRetry(): void {
  if (status === 'closed' || retryTimer !== undefined) return;
  const delay = Math.min(backoffBaseMs * 2 ** failures, BACKOFF_CAP_MS);
  failures += 1;
  setState('reconnecting');
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    if (status !== 'closed') connect();
  }, delay);
}

function connect(): void {
  if (status === 'closed') return;
  const gen = ++generation;
  // subprotocol `bearer.<token>` 鉴权（浏览器 WebSocket 不能自定义请求头，T1 裁定的浏览器路径）
  const sock = new WebSocket(wsUrl(base, focus), token ? [`bearer.${token}`] : []);
  ws = sock;

  sock.onopen = () => {
    if (status === 'closed' || gen !== generation) return;
    // 建立=基线清零+投影重置+全量重放：上层先清各会话投影（onReset），随后到达的补发帧
    // （daemon 连接即发全部会话缓冲）各会话依序全过，上层重拉 snapshot 重建权威态
    lastSeqBySession.clear();
    // 挂起 pid 去重表**不随连接清**（G4：重连重发幂等契约）——跨 daemon 重启的撞号风险改由
    // daemon 侧 pid 进程盐消解（「双发 ask 只出一张卡」根修在 mintPid）
    failures = 0; // 完全建立才清退避计数
    cb.onReset();
    setState('open');
    // 4B-3：重连后重申焦点集（URL ?focus= 已让回放面首拍即准,此帧再写服务端连接态作 belt-and-braces;
    // 从未声明过焦点的连接不发——保持旧客户端全量形态）
    sendFocusFrame();
  };
  sock.onmessage = (ev: MessageEvent) => {
    if (status === 'closed' || gen !== generation) return;
    let frame: WsFrame | undefined;
    try {
      frame = JSON.parse(String(ev.data)) as WsFrame;
    } catch {
      return; // 非 JSON 帧忽略
    }
    if (frame === null || typeof frame !== 'object') return;
    // G4 会话 reset 通知帧：无 seq/pid——不入单调序列也不去重，帧帧回调
    if (frame.kind === 'reset') {
      if (typeof frame.sessionId === 'string' && frame.sessionId.length > 0) cb.onResetSession?.(frame.sessionId);
      return;
    }
    // Task 21 config-changed 通知帧：daemon 级无 sessionId——不入 seq 序列也不去重，帧帧回调；
    // 轻归一（resource/scope/root 宽收→窄形）后转可选回调，未注册即忽略（主流程零扰动）
    if (frame.kind === 'config-changed') {
      cb.onConfigChanged?.({
        resource: typeof frame.resource === 'string' ? frame.resource : '',
        scope: frame.scope === 'project' ? 'project' : 'global',
        root: typeof frame.root === 'string' ? frame.root : null,
      });
      return;
    }
    // 远程暴露状态帧（Task 6）：daemon 级无 sessionId——不 seq/不去重，帧帧回调；轻验载荷形
    // （status 非字符串丢）后转可选回调，未注册即忽略（同 config-changed 口径）
    if (frame.kind === 'expose') {
      const snap = frame.snapshot as ExposeSnapshotMsg | null | undefined;
      if (snap !== null && typeof snap === 'object' && typeof snap.status === 'string')
        cb.onExpose?.(snap, frame.phoneConnected === true); // 手机连接态随帧直转(反馈轮)
      return;
    }
    // P1 Task 7 batch 合帧解包：内嵌事件帧逐帧过同一条 deliver 通道（单调 seq 过滤/pid 去重语义
    // 不变），对上层回调面零变化；坏内嵌形态跳过。同步循环多次 setState 由 React 18 自动批处理
    // 合并单次渲染，无需额外微任务缓冲
    if (frame.kind === 'batch' && Array.isArray(frame.frames)) {
      for (const f of frame.frames) handleEventFrame(f);
      return;
    }
    handleEventFrame(frame);
  };
  sock.onclose = (ev) => onLost(sock, gen, ev?.code ?? 0); // 4001=服务端单消费槽踢线（onSuperseded+终态）
  sock.onerror = () => onLost(sock, gen); // error 无 close code——退避重连原语义
}

function close(): void {
  if (status === 'closed') return; // 幂等
  generation += 1; // 在册 socket 与在途 snapshot 应答全部失效
  if (retryTimer !== undefined) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  const sock = ws;
  ws = null;
  if (sock !== null) {
    detach(sock);
    sock.close();
  }
  setState('closed');
}

  setState('connecting'); // 初始态即报（消费者免另查 state()）
  connect();

  return {
    state: () => status,
    generation: () => generation,
    lastSeqBySession,
    currentSocket: () => ws ?? undefined,
    close,
    /** 4B-3 focus 上行：记账（后续每次重连 URL 直携）+ 在开态 socket 上即时声明 */
    sendFocus(sessionId: string, sideIds?: string[]): void {
      if (sessionId === '') return; // 欢迎页无会话：不声明（保持全量,旧客户端形态）
      const sides = sideIds !== undefined && sideIds.length > 0 ? [...new Set(sideIds)] : [];
      focus = { sessionId, sideIds: sides };
      sendFocusFrame();
    },
    reopen(): void {
      if (status !== 'closed') return; // 仅终态重启（在用/退避中由既有连接自愈）
      failures = 0;
      setState('connecting');
      connect();
    },
  };
}
