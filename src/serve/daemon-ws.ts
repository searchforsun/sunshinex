import * as http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { isShadowEvent, type EventFrame, type SessionRuntime } from './session';
import type { SessionEvent } from '../types';
import type { DaemonFrame } from './daemon-wire';
import { BATCH_FLUSH_MS, urlOf } from './daemon-wire';
import { safeDecode } from './daemon-static';
import type { PtyManager } from './pty';
import { consumerCookieOf, cookieTokenOf, isTunnelRequest } from './expose';
import { VOICE_STREAM_PATH } from './voice-stream';
import type { SurfaceRpcFrame } from './surface-rpc';

/** WS 保活节拍：30s 一 ping；pong 静默超 60s 即 terminate（close 事件统一清理） */
const PING_INTERVAL_MS = 30_000;
const PONG_TIMEOUT_MS = 60_000;

/* ─── 4B-3 协议瘦身三谓词（单测锚：daemon-ws.focus.test ③④⑤） ───────────────────────────── */

/** focus 过滤谓词（4B-3）：`focusSet=null`（未声明 focus 的旧客户端/测试工具）恒放行=全量广播
 *  零破坏（硬红线 1）；已声明连接**仅**跳过「不在 focusSet 的会话」的 `token`/`reasoning` 细粒度帧
 *  ——状态边界帧（model-start/done/error/tool-call/bg-task/catalog-changed、task- 与 delegation-
 *  事件族、team-created/teammate-created/agent-message、approval 系挂起帧等）恒达（硬红线 2：
 *  侧栏转圈/审批徽标/后台计数 100% 实时）。 */
export function passesFocusFilter(focusSet: ReadonlySet<string> | null, frame: EventFrame): boolean {
  if (focusSet === null) return true;
  if (frame.e.type !== 'token' && frame.e.type !== 'reasoning') return true;
  return focusSet.has(frame.sessionId);
}

/** 连接 URL 查询 → focusSet（4B-3）：`?focus=<sessionId>`（可携 `&sides=<id1,id2>`——GUI 重连
 *  时辅助会话一并入集,首拍回放即精准）。focus 缺席/空串 ⇒ null（旧客户端形态全量）。 */
export function focusSetFromParams(sp: URLSearchParams): Set<string> | null {
  const focus = sp.get('focus');
  if (focus === null || focus === '') return null;
  const set = new Set<string>([focus]);
  const sides = sp.get('sides');
  if (sides !== null) {
    for (const s of sides.split(',')) {
      if (s !== '') set.add(s);
    }
  }
  return set;
}

/** token/reasoning 帧的 subagent 归属（payload.subagent；缺席=主链帧） */
function subagentOf(e: SessionEvent): unknown {
  const p = e.payload;
  return p !== undefined && typeof p === 'object' ? (p as { subagent?: unknown }).subagent : undefined;
}

/** 合帧谓词（4B-3）：仅相邻同 `sessionId`、同 `e.type` ∈ {token,reasoning}、同 `payload.subagent`
 *  （同为缺席=同）的事件帧可合（拼接 text、取末帧 seq/ts）。保守护栏：任一帧 payload 含 subagent
 *  之外的其他键、或随行 images ⇒ 不合（拼接会丢载荷,直通原样）。 */
export function canMergeDeltas(prev: EventFrame, next: EventFrame): boolean {
  const t = prev.e.type;
  if (t !== 'token' && t !== 'reasoning') return false;
  if (prev.e.type !== next.e.type) return false;
  if (prev.sessionId !== next.sessionId) return false;
  if (prev.e.images !== undefined || next.e.images !== undefined) return false;
  for (const e of [prev.e, next.e]) {
    const p = e.payload;
    if (p === undefined) continue;
    for (const k of Object.keys(p)) {
      if (k !== 'subagent') return false; // 其余载荷键在场的帧保守直通
    }
  }
  return subagentOf(prev.e) === subagentOf(next.e);
}

/** pty 帧 S→C 下行单点（G8b T3）：readyState 判存——CLOSED/CLOSING 静默丢帧（断线窗口的输出
 *  靠重连 replay 补，不追赶） */
function sendPtyFrame(ws: WebSocket, frame: { t: 'data' | 'exit'; b?: string; code?: number }): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
}

/**
 * WS 传输域 hub：
 * 事件面连接生命周期 + batch 合帧窗 + 保活心跳 + pty 专用连接 + 泵广播面——传输状态
 * （wss/wsClients/wsLastPong/pingTimer/ptySockets）归本类私有，daemon 编排 teardown 序
 * （drain→stopAll→mcpClose，本类 close 为其步骤 1）。会话注册表与 pty manager 经 deps 注入
 * （补发遍历/pty 帧协议），teardown 启动判据经 isClosing 注入（升级拒绝面同判）。
 */
interface WsHubDeps {
  readonly sessions: Map<string, SessionRuntime>;
  readonly ptyManager: PtyManager;
  /** daemon close 链已落链（upgrade 拒新连接面与鉴权失败同拒） */
  readonly isClosing: () => boolean;
  /** 隧道 WS 升级 sx_expose cookie 校验（Task 4）：daemon 闭包读内存 token——(cookie 值|undefined)→
   *  bool；语义与 authorizeHttp 隧道分支同源（cookieTokenOf 单点解析 + verifyExposeToken 恒时验证），
   *  daemon 无 token 亦 false（免鉴权缺省档对隧道不生效判别钉） */
  readonly exposeVerify: (cookieToken: string | undefined) => boolean;
  /** 隧道单消费槽校验：daemon 闭包读内存当前消费端 id——(consumer|undefined)→
   *  bool（id 在场且与服务端槽位相等；槽位 undefined=尚无消费端接管，一切隧道升级拒）。与
   *  exposeVerify 同为隧道升级硬闸：token 证明「持有效链接」，consumer 证明「是当前消费端」 */
  readonly exposeConsumerOk: (consumer: string | undefined) => boolean;
  /** 消费端 WS 接入回调（D119 批3）：带 consumer 身份的连接建立即触发——daemon 出 phoneConnected
   *  真值帧（槽位+存活 WS 双条件此刻已成立），桌面/手机弹窗「手机已连接」随之回绿 */
  readonly onConsumerConnected?: () => void;
  /** 消费端 WS 退场回调（D119 批3）：带 consumer 身份的连接关闭即触发——daemon 出真值帧
   *  （存活 WS 归零→false），「手机未连接」不再滞留旧值 */
  readonly onConsumerDisconnected?: () => void;
  /** 聚焦会话的最后一条连接断开（surface-rpc 挂起调用随之 SURFACE_RPC_DISCONNECTED） */
  readonly onSurfaceRpcClientLost?: (sessionIds: string[]) => void;
  /** /voice-stream 真流式语音连接面（voice-stream.ts 工厂）：upgrade 按路径委托——
   *  (ws, root 查询参数选带)。协议与事件面/pty 完全不同（二进制音频上行/partial-final 下行），
   *  不分支会串协议（pty 分支同律）；连接不入广播面与心跳簿记（录音会话短生命周期） */
  readonly voiceStream?: (ws: WebSocket, root: string | null) => void;
}

export class WsHub {
  private wss?: WebSocketServer;
  /** batch 客户端每连接合帧态：buf=窗内事件帧缓冲，timer=在途 flush 定时器（挂载即起表,flush 时清）；
   *  4B-3 focusSet=本连接声明的焦点会话集（null=未声明=旧客户端=全量广播），上行 focus 消息/连接
   *  URL ?focus= 两路写入 */
  private readonly wsClients = new Map<WebSocket, { batch: boolean; buf: EventFrame[]; timer: NodeJS.Timeout | null; consumer?: string; focusSet: Set<string> | null }>();
  /** 每 pong 时间戳（WeakMap 旁挂，不入连接对象）：ping 心跳判活依据 */
  private readonly wsLastPong = new WeakMap<WebSocket, number>();
  private pingTimer?: NodeJS.Timeout;
  /** pty 专用 WS 连接面：与事件面 wsClients 独立（不参与事件广播；复用 heartbeat ping + 同一
   *  wsLastPong 计时；daemon close 随 wss.close 一并退场） */
  private readonly ptySockets = new Set<WebSocket>();

  constructor(private readonly deps: WsHubDeps) {}

  /** 泵广播面（daemon 级单点）：帧序列化逐连接 send——同一连接的帧恒按 pump 调用序到达（ws
   *  内部发送缓冲有序，无需额外队列）；连接层按 sessionId 分发/过滤（T3）。G4：签名放宽至 DaemonFrame
   *  全并集（挂起/reset 帧与事件帧共用本序列化路径）。
   *  P1 Task 6 分路：batch=1 客户端的事件帧进 30ms 合批窗（buf+timer，flush 打包单帧），挂起/reset
   *  帧与老客户端走原路直发——老客户端零行为变化（daemon.ws.test ⑥.1 为锚）。
   *  4B-3：非事件帧（挂起/reset/config-changed/expose）恒全量直发不受 focus 过滤（状态面必达）；
   *  事件帧先过 passesFocusFilter（未声明 focus 的连接恒过=旧客户端全量），事件帧序列化惰性——
   *  全 batch 客户端（或全被滤）时零序列化（合帧窗只省不费的反向红利）。 */
  broadcastFrame(frame: DaemonFrame): void {
    if (this.wsClients.size === 0) return;
    if (frame.kind !== 'event') {
      const json = JSON.stringify(frame);
      for (const [ws] of this.wsClients) ws.send(json);
      return;
    }
    let json: string | null = null;
    for (const [ws, st] of this.wsClients) {
      if (!passesFocusFilter(st.focusSet, frame)) continue;
      if (st.batch) {
        this.enqueueBatch(ws, st, frame);
        continue;
      }
      json ??= JSON.stringify(frame);
      ws.send(json);
    }
  }

  /** 手机端是否活着：存在 consumer 身份且连接开启的
   *  WS=有手机端在消费——daemon status/帧面据此出 phoneConnected */
  hasLiveConsumer(): boolean {
    for (const [ws, st] of this.wsClients) {
      if (st.consumer !== undefined && ws.readyState === 1) return true;
    }
    return false;
  }

  /** 隧道消费端全量踢下线（单消费槽的执行臂）：daemon 在 exchange 接管/enable 重生/
   *  disable/token 轮换时调用——所有带消费端身份的连接（即隧道进入的 WS）以 4001 'superseded' 关闭，
   *  客户端凭 close code 显示「链接已在其他设备打开/已失效」；本机 Bearer 连接（consumer=undefined）
   *  不受牵连。close 走既有 'close' 事件→detach 清表，无额外簿记 */
  closeTunnelClients(): void {
    for (const [ws, st] of this.wsClients) {
      if (st.consumer === undefined) continue;
      try { ws.close(4001, 'superseded'); } catch { /* 已死连接：detach 兜底 */ }
    }
  }

  /** batch 客户端事件帧入窗（4B-3 合帧单点）：首帧入窗即起 flush 表（在途则跳过），窗内连发攒一帧。
   *  入队时检队尾：同会话+同类型(token|reasoning)+同 subagent（canMergeDeltas）⇒ 原地拼接——
   *  **重建队尾对象**（buf 各连接共享泵侧同一帧对象,绝不可原地改写共享引用,他连接 flush 会见到
   *  本连接的拼接）;其余一律原样入队。 */
  private enqueueBatch(ws: WebSocket, st: { batch: boolean; buf: EventFrame[]; timer: NodeJS.Timeout | null }, frame: EventFrame): void {
    const buf = st.buf;
    const tail = buf.length > 0 ? buf[buf.length - 1] : undefined;
    if (tail !== undefined && canMergeDeltas(tail, frame)) {
      buf[buf.length - 1] = {
        kind: 'event',
        sessionId: tail.sessionId,
        seq: frame.seq, // 取末帧 seq（客户端单调序仍递增,窗内帧数缩减）
        e: { ...tail.e, text: (tail.e.text ?? '') + (frame.e.text ?? ''), ts: frame.e.ts },
      };
    } else {
      buf.push(frame);
    }
    if (st.timer === null) {
      st.timer = setTimeout(() => {
        st.timer = null;
        this.flushBatch(ws);
      }, BATCH_FLUSH_MS);
    }
  }

  /** 合批窗收口：缓冲 splice 整帧下发（帧序=pump 序，内嵌数组保持）；连接已退场由 detach 清表兜底 */
  private flushBatch(ws: WebSocket): void {
    const st = this.wsClients.get(ws);
    if (st === undefined || st.buf.length === 0) return;
    ws.send(JSON.stringify({ kind: 'batch', frames: st.buf.splice(0) }));
  }

  /** 单连接帧投递（连接生命周期补发面）：事件帧先过本连接 focus 过滤（4B-3——挂起重发恒达:
   *  approval/ask/plan-approval 非 event 帧,谓词天然放行）,batch 客户端事件帧走合帧窗,其余直发
   *  ——挂起重发（无 seq 幂等帧）不经窗，审批即时性优先 */
  private deliverTo(ws: WebSocket, frame: DaemonFrame): void {
    const st = this.wsClients.get(ws);
    if (st !== undefined && frame.kind === 'event' && !passesFocusFilter(st.focusSet, frame)) return;
    if (st !== undefined && st.batch && frame.kind === 'event') this.enqueueBatch(ws, st, frame);
    else ws.send(JSON.stringify(frame));
  }

  /** surface-rpc 帧定向投递：只发 focusSet 显式含目标会话的存活连接（多连接广播，先答者胜）。 */
  sendSurfaceRpc(sessionId: string, frame: SurfaceRpcFrame): number {
    const json = JSON.stringify(frame);
    let sent = 0;
    for (const [ws, st] of this.wsClients) {
      if (ws.readyState !== 1) continue;
      if (st.focusSet === null || !st.focusSet.has(sessionId)) continue;
      try {
        ws.send(json);
        sent += 1;
      } catch {
        /* 死连接由 close 清理 */
      }
    }
    return sent;
  }

  private hasFocused(sessionId: string): boolean {
    for (const [ws, st] of this.wsClients) {
      if (ws.readyState === 1 && st.focusSet !== null && st.focusSet.has(sessionId)) return true;
    }
    return false;
  }

  /** WS 面装配：http server 'upgrade' → 鉴权双形态（§4.3 Bearer 头，G2 增补浏览器路径
   *  `Sec-WebSocket-Protocol: bearer.<token>`——浏览器 WebSocket API 不能自定义请求头，token 只能
   *  借 subprotocol 名携带）→ wss.handleUpgrade 接管；noServer 形态复用同一 http server（端口不另开）。
   *  G8b T3：`^/session/:sid/pty/:ptyId` 路径分支到 pty 专用连接（帧协议 replay/data/exit/error 与
   *  事件面完全不同，不分支会串协议）；鉴权同双形态先行。
   *  升级响应回显由 ws 库默认行为承担：completeUpgrade 未设 handleProtocols 时取请求协议列表首个
   *  （websocket-server.js `protocols.values().next().value`）写回 Sec-WebSocket-Protocol——客户端
   *  恰好只带一个协议（bearer.<token>），回显即原值，客户端 ws.protocol 可直接校验。30s ping 保活
   *  计时器在此启动，close 时清 */
  attach(server: http.Server, token: string | undefined): void {
    const wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
      const viaHeader = token !== undefined && req.headers.authorization === `Bearer ${token}`;
      const viaSubprotocol = token !== undefined && req.headers['sec-websocket-protocol'] === `bearer.${token}`;
      // Task 4 隧道 cookie 路径：cf-ray 在场的升级必须过 sx_expose cookie（语义与 authorizeHttp 同源
      // ——cookieTokenOf 单点解析 + daemon 注入的 verifyExposeToken 闭包；daemon 无 token 亦拒——
      // 免鉴权缺省档对隧道不生效判别钉：cf-ray + 无 cookie + token 未启用 → 401；Bearer 头/子协议对
      // 隧道不生效）。本机升级两路 Bearer 一字不动；token undefined 本机免鉴权档放行保持；
      // teardown 已启动即不再收新连接（isClosing 先判，与鉴权失败同拒升级）
      const isTunnel = isTunnelRequest(req.headers);
      // 单消费槽：token cookie 之外还须 sx_expose_con 与服务端槽位相等——
      // token 证明「持有效链接」，consumer 证明「是当前消费端」（新消费端 exchange 接管槽位后，
      // 旧消费端即使 token 仍有效也被此闸拒在升级面）
      const tunnelCookieOk = isTunnel && this.deps.exposeVerify(cookieTokenOf(req.headers))
        && this.deps.exposeConsumerOk(consumerCookieOf(req.headers));
      if (this.deps.isClosing()
        || (isTunnel && !tunnelCookieOk)
        || (!isTunnel && token !== undefined && !viaHeader && !viaSubprotocol)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      const pathname = urlOf(req).pathname;
      const m = /^\/session\/([^/]+)\/pty\/([^/]+)$/.exec(pathname);
      if (m) {
        // 段解码失败按字面处理（get 未命中 → error 帧，fail-closed 不放行错位寻址）
        wss.handleUpgrade(req, socket, head, (ws) => this.onPtyConnection(ws, safeDecode(m[1]), safeDecode(m[2])));
        return;
      }
      if (pathname === VOICE_STREAM_PATH) {
        // 真流式语音连接面（voice-stream.ts 工厂，G8b T3 pty 分支同律——协议异面不串流）；
        // root 查询参数选带（项目级 voiceModels 生效面，缺省 null=仅全局档）
        const root = urlOf(req).searchParams.get('root');
        wss.handleUpgrade(req, socket, head, (ws) => this.deps.voiceStream?.(ws, root !== null && root !== '' ? root : null));
        return;
      }
      const sp = urlOf(req).searchParams;
      // 4B-3：`?focus=<sid>`（可携 &sides=a,b）首连即带 focusSet——首拍回放即精准（GUI 重连把
      // 当前会话+辅助会话一并写进 URL,回放面无需等上行消息）
      const focusSet = focusSetFromParams(sp);
      wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, sp.get('batch') === '1', isTunnel ? consumerCookieOf(req.headers) : undefined, focusSet));
    });
    this.pingTimer = setInterval(() => this.heartbeat(), PING_INTERVAL_MS);
    this.wss = wss;
  }

  /** 连接生命周期：入 Set（广播面）→ 补发全部会话缓冲 + 重发全部未决挂起帧（G4 裁定 4）→ pong 记时/
   *  close 清理。补发在 upgrade 回调内同步完成，与后续实时帧（pump 单点）天然无交错——逐会话帧序=缓冲
   *  序接事件序；T1 裁定：全部会话（s1..sN 会话序，各内缓冲序），客户端按帧面 sessionId 过滤（T3
   *  onSessionEvent）——不收 `{"kind":"listen"}` 订阅消息（帧全带 sessionId 客户端自滤）。
   *  挂起重发无 seq：同 pid 帧可能重复到达（首播+重连），客户端以 pid 去重幂等（G4）。
   *  G14.2xx b shadow 帧不走红窗：板面/委派/子智能体帧（512 环窗对长会话子智能体流必溢出,且 GUI 刷新
   *  时本连接建立常先于会话 attach——回放面够不着）改由 HTTP /session/:id/shadow-events 水合恢复
   *  （会话打开/重连时 GUI 拉取 journal 全量）,本面只放实时与主链补发窗。
   *  4B-3 focus：`focusSet` 来自连接 URL ?focus=（首拍即准）或连接后上行 `{kind:'focus'}` 消息——
   *  回放面同过滤谓词：focus 会话全量（含 token/reasoning）,非 focus 会话仅状态边界帧;挂起帧
   *  （approval/ask/plan-approval）不受过滤恒重发。focusSet=null（未声明）=旧客户端现状全量零破坏。
   *  上行消息面：未知 kind/坏帧/非法载荷一律静默忽略（硬红线 6——永不抛）。 */
  private onConnection(ws: WebSocket, batch = false, consumer?: string, focusSet: Set<string> | null = null): void {
    this.wsClients.set(ws, { batch, buf: [], timer: null, consumer, focusSet });
    this.wsLastPong.set(ws, Date.now());
    ws.on('pong', () => this.wsLastPong.set(ws, Date.now()));
    // error 必须挂 listener（EventEmitter 契约）：socket 错误细节不倒面，close 统一走清理
    ws.on('error', () => {});
    ws.on('message', (data) => {
      const st = this.wsClients.get(ws);
      if (st === undefined) return;
      let v: unknown;
      try {
        v = JSON.parse(data.toString());
      } catch {
        return; // 坏帧忽略：非 JSON/半截帧静默丢弃
      }
      if (typeof v !== 'object' || v === null) return;
      const f = v as { kind?: unknown; sessionId?: unknown; sideIds?: unknown };
      if (f.kind !== 'focus') return; // 未知 kind 静默忽略（协议只认 focus,其余形态不抛）
      if (typeof f.sessionId !== 'string' || f.sessionId === '') return;
      const set = new Set<string>([f.sessionId]);
      if (Array.isArray(f.sideIds)) {
        for (const s of f.sideIds) {
          if (typeof s === 'string' && s !== '') set.add(s);
        }
      }
      st.focusSet = set;
    });
    ws.on('close', () => this.detach(ws));
    if (consumer !== undefined) this.deps.onConsumerConnected?.();
    for (const session of this.deps.sessions.values()) {
      // G14.2xx b shadow 帧不走红窗补发(512 环窗对长会话子智能体流必溢出,且 GUI 刷新时本连接
      // 建立常先于会话 attach——回放面够不着):恢复唯一入口=HTTP /session/:id/shadow-events
      // 水合(会话打开/重连时 GUI 拉取),本面只放实时与主链补发窗
      for (const f of session.bufferedFrames()) {
        if (isShadowEvent(f.e)) continue;
        this.deliverTo(ws, f); // focus 过滤+batch 合帧窗(重连补发即成批)在 deliverTo 单点;老客户端逐帧
      }
      for (const frame of session.pendingFrames()) this.deliverTo(ws, frame); // 挂起重发(P6 §4:表在会话;不受 focus 过滤)
    }
    // batch 客户端连接期补发即时收口：补发帧与老客户端同拍抵达(先于/同拍 open)——若留在 30ms 窗,
    // 补发将晚于上层 snapshot 水合(基线已抬高)到达,被客户端单调 seq 过滤丢弃(重连丢帧——e2e T4δ
    // 实证)。成批语义保持(整段补发单 batch 帧),30ms 窗只作用于实时泵帧
    this.flushBatch(ws);
  }

  /** 连接退场清理：合帧窗在途定时器先收（防 flush 触已死连接），再摘 Map 项（close 面单点）；
   *  消费端连接退场先出回调（D119 批3：摘表前出,daemon 真值帧据此照实翻灰） */
  private detach(ws: WebSocket): void {
    const st = this.wsClients.get(ws);
    if (st !== undefined && st.timer !== null) clearTimeout(st.timer);
    this.wsClients.delete(ws);
    if (st !== undefined && st.consumer !== undefined) this.deps.onConsumerDisconnected?.();
    if (st !== undefined && st.focusSet !== null) {
      const lost = [...st.focusSet].filter((sid) => !this.hasFocused(sid));
      if (lost.length > 0) this.deps.onSurfaceRpcClientLost?.(lost);
    }
  }

  /** pty 专用 WS 连接生命周期（G8b T3，帧协议逐字 spec §终端目录）：
   *  - 未知 ptyId：升级后即发 `{"t":"error","message":"pty not found"}` 后 close(1008)
   *  - ptyId 存在但不属本会话（G8e-T4 ownerOf 校验）：同 error 帧 `pty not found for session` 后
   *    close(1008)——错位寻址（会话 B 连会话 A 的终端）fail-closed，不串读他人终端
   *  - attach 即重放：首帧 `{"t":"replay","b":base64(环形缓冲)}`（断线重连重放，U-D5）
   *  - 下行：onData → `{"t":"data","b"}` / onExit → `{"t":"exit","code"}` + ws.close(1000)
   *  - 上行：`{"t":"in","b"}` → write（base64 解 UTF-8）/ `{"t":"resize","cols","rows"}` → resize
   *    （正整数校验，坏帧/非法形态静默忽略）
   *  - ws close ≠ kill：断线保活（kill 只走 DELETE / 两处 teardown 插杀），重连靠 replay 补窗；
   *    T2 回调不可注销——close 置 attached=false 门 + sendPtyFrame readyState 判存双保险
   *  - resize/write 对已退出会话是 no-op（T2 内建防崩，daemon 侧不 try/catch） */
  private onPtyConnection(ws: WebSocket, sessionId: string, ptyId: string): void {
    const pty = this.deps.ptyManager.get(ptyId);
    ws.on('error', () => {}); // EventEmitter 契约：挂空 listener，socket 错误细节不倒面（同 onConnection）
    if (pty === undefined) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'error', message: 'pty not found' }));
      ws.close(1008);
      return;
    }
    // G8e-T4 归属校验：条目在但 owner ≠ 本会话 → 同 error 帧语义（'pty not found for session'）后
    // close(1008)——错位寻址 fail-closed 不串读；与 get() 同拍同步查，条目在场性一致。
    // 欢迎页终端曾卡「pty not found for session」:草稿座(FD964FF)终端走
    // /app/pty 无会话分配(owner='@app')而 ws 挂 /session/@welcome/——别名放行这一对
    // owner=journalId(稳定锚),寻址会话的运行时 id 经 sessions 解析同键;
    // 运行时 id 与 journalId 双认(旧档 '@app'/'@welcome' 别名对保持)
    const owner = this.deps.ptyManager.ownerOf(ptyId);
    const stableKey = this.deps.sessions.get(sessionId)?.attachedJournalId ?? sessionId;
    if (owner !== sessionId && owner !== stableKey && !(sessionId === '@welcome' && owner === '@app')) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'error', message: 'pty not found for session' }));
      ws.close(1008);
      return;
    }
    this.ptySockets.add(ws);
    this.wsLastPong.set(ws, Date.now());
    ws.on('pong', () => this.wsLastPong.set(ws, Date.now()));
    ws.send(JSON.stringify({ t: 'replay', b: Buffer.from(pty.replay(), 'utf8').toString('base64') }));
    let attached = true;
    pty.onData((d) => {
      if (attached) sendPtyFrame(ws, { t: 'data', b: Buffer.from(d, 'utf8').toString('base64') });
    });
    pty.onExit((code) => {
      if (!attached) return;
      sendPtyFrame(ws, { t: 'exit', code });
      ws.close(1000);
    });
    ws.on('message', (data) => {
      let frame: unknown;
      try {
        frame = JSON.parse(data.toString());
      } catch {
        return; // 坏帧忽略：非 JSON/半截帧静默丢弃
      }
      const f = frame as { t?: unknown; b?: unknown; cols?: unknown; rows?: unknown } | null;
      if (f === null || typeof f !== 'object') return;
      if (f.t === 'in' && typeof f.b === 'string') {
        pty.write(Buffer.from(f.b, 'base64').toString('utf8'));
        return;
      }
      if (f.t === 'resize' && Number.isInteger(f.cols) && (f.cols as number) > 0 && Number.isInteger(f.rows) && (f.rows as number) > 0) {
        pty.resize(f.cols as number, f.rows as number);
      }
    });
    ws.on('close', () => {
      attached = false;
      this.ptySockets.delete(ws);
    });
  }

  /** 保活心跳：逐连接判活——pong 静默超 60s 即 terminate（close 事件统一清理 Set），否则发 ping；
   *  G8b T3：pty 专用 WS 共用本面（ptySockets 独立 Set + 同一 wsLastPong 计时） */
  private heartbeat(): void {
    const now = Date.now();
    for (const ws of this.wsClients.keys()) this.beat(ws, now);
    for (const ws of this.ptySockets) this.beat(ws, now);
  }

  /** 单连接保活判定（heartbeat 内联步）：超时 terminate / 存活 ping */
  private beat(ws: WebSocket, now: number): void {
    if (now - (this.wsLastPong.get(ws) ?? now) > PONG_TIMEOUT_MS) {
      ws.terminate();
      return;
    }
    ws.ping();
  }

  /** teardown 步骤 1（daemon 收口序内，序由 daemon 编排）：WS 面先收——停 ping 计时器，逐连接
   *  1001 Going Away 后 wss.close——先于 HTTP server close，升级连接与请求连接同序退场，server
   *  close 时无存活的升级套接字拖尾；pty 专用 WS（ptySockets）同拍退场（wss.close 统一收口两面的
   *  连接） */
  async close(): Promise<void> {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = undefined;
    }
    const wss = this.wss;
    if (wss) {
      for (const ws of this.wsClients.keys()) {
        const st = this.wsClients.get(ws);
        if (st !== undefined && st.timer !== null) clearTimeout(st.timer);
        ws.close(1001);
      }
      for (const ws of this.ptySockets) ws.close(1001);
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      this.wsClients.clear();
      this.ptySockets.clear();
    }
  }
}
