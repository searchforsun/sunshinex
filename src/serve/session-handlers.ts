import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SessionRuntime } from './session';
import type { Result } from '../result';
import { parseAskAnswer, type DaemonFrame } from './daemon-wire';
import type { AskUserAnswer } from '../types';
import type { ModelAdapter } from '../model/adapter';
import { createKernelRuntime } from '../session/runtime';
import { DEFAULT_ROOT_LITERAL, type CreateSessionOpts } from './session-lifecycle';
import { projectSlug } from '../config/data-dir';
import { readHiddenSlugs } from './workspace-registry';
import { writeJsonAtomic } from '../catalog/io';
import { workspaceHiddenFile } from './workspace-handlers';
import { pullRemoteConfig, remoteMirrorStateOf } from './remote-config';
import { isRemoteRoot } from '../config/root-scheme';
import { userNotice } from '../i18n';
import type { SurfaceRpcBroker } from './surface-rpc';
import type { SurfaceAgentFunctionRegistry } from './surface-agent-functions';

/** sidecar 问询墙钟上限（fork/ask 旁车一次性调用，与主链长任务预算解耦） */
const FORK_ABORT_TIMEOUT_MS = 180_000;

/** POST /session/new 必填 root 的恒定错误文案 */
const ROOT_REQUIRED_HINT = 'root required';
import { branchFrom, copySessionStores, forkIncludeCut, journalDisplayTitle, listAnchors, parseJournalFile, pruneSideForkArchive, readSessionMeta, rewindCutOfTurn, rewindCutOfUser, rewindSessionStores, sessionsDir, writeSessionMeta, type RewindCut } from '../session/journal';
import { repointPin } from './app-state-handlers';
import { applyRestorePlan, collectRestorePlan } from '../tui/session-snapshots'; // arch-check-allow(R1): restoreSession 三位点共用函数现居 tui/session-snapshots（docs/agents/PREFIX-CACHE.md：daemon attach 与 TUI resume+rewind 共用）——落位上迁独立议题
import { commandLineFromProtocol, runCommand } from './session-commands';
import { contextBreakdown } from '../harness/context';
import { resolveRunWindow } from '../config/termination-config';
import { resolveDataDir } from '../config/data-dir';
import { validSessionId } from './session-id';
import { DEFAULT_GROUP_ID, groupById } from './sunx-groups';
import { abortLedger, stopBoardTask } from '../harness/tools/task-stop';
import { buildSuggestionMessages, cleanSuggestionText } from './session-suggest';
import { checkSurfaceActionParam } from '../session/surface-action';

/** 会话控制面 HTTP 处理器（D31 批2 拆分自 daemon.ts 类）：submit/interrupt/steer 族/reset/snapshot/
 *  anchors/tier/effort/model/mode/command/tasks/context/board-stop/rename/title/attach——类状态
 *  触点收敛于 io（send/readJson/sessionFor 会话寻址 + sessions 表 + denyPendingFor/broadcastFrame/
 *  pending 挂起面 + model 标题摘要 + attach 挂载）；路由表零改动，行为零变化（daemon.test 为锚）。
 */

/** 会话 id 安全面:叶子 session-id.ts 单点(serve 域拆分后防 require 环),原路径再导出 */
export { validSessionId } from './session-id';

export interface SessionHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  /** cap=body 字节上限（缺省 1MB）；submit/steer 携图请求传 MAX_IMAGE_BODY_BYTES */
  readJson(req: http.IncomingMessage, cap?: number): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  sessionFor(res: http.ServerResponse, id: string): SessionRuntime | undefined;
  sessions: Map<string, SessionRuntime>;
  denyPendingFor(sessionId: string): void;
  broadcastFrame(frame: DaemonFrame): void;
  model: ModelAdapter;
  attach(id: string, journalId: string): Result<{ sessionId: string; root: string }>;
  createSession(root: string, opts?: CreateSessionOpts): Result<{ sessionId: string }>;
  defaultScratchRoot(): string;
  /** 挂起回执路由（P6 §4：表在会话）——daemon 迭代会话表寻址,命中 false 即 404 */
  resolveApproval(pid: string, decision: 'allow' | 'always' | 'deny'): boolean;
  resolveAsk(pid: string, answer: AskUserAnswer): boolean;
  /** plan 审批回执路由（阶段三 spec §5.1,沿既有审批路由同形）：decision={approved,feedback?} */
  resolvePlanApproval(pid: string, decision: { approved: boolean; feedback?: string }): boolean;
  /** A2UI surface_call RPC 挂起表（daemon 注入；缺席=端点 503） */
  surfaceRpcBroker?: SurfaceRpcBroker;
  /** A2UI renderer→agent 宿主函数注册表（daemon 注入；缺席=INVALID_FUNCTION_CALL） */
  surfaceAgentFunctions?: SurfaceAgentFunctionRegistry;
}

/** 图片附件常量/校验单源在 src/images.ts（serve HTTP 面与 TUI 剪贴板面共用；本件只作消费方） */
import { MAX_IMAGES, parseImagesParam } from '../images';
import { createWorktree, randomWorktreeName } from '../harness/worktree';

/** submit/steer 携图请求的 body 上限：8 张 × 单张上限 × JSON 转义余量 */
const MAX_IMAGE_BODY_BYTES = 32 * 1024 * 1024;

/** submit 处理：goal 非空 string 校验 → 会话 run 锁（409 拒二次提交）→
 *  202 即回（受理面；run 异步收束细节见 SessionRuntime.submit） */
export async function handleSubmit(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req, MAX_IMAGE_BODY_BYTES);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = (parsed.body ?? {}) as { goal?: unknown; images?: unknown; surfaceAction?: unknown };
  const goal = body.goal;
  const imgs = parseImagesParam(body.images);
  if (!imgs.ok) {
    io.send(res, 400, { error: imgs.error });
    return;
  }
  const sa = checkSurfaceActionParam(body.surfaceAction);
  if (!sa.ok) {
    io.send(res, 400, { error: sa.error });
    return;
  }
  if (typeof goal !== 'string' || (goal.length === 0 && imgs.images === undefined)) {
    io.send(res, 400, { error: 'goal must be a non-empty string' });
    return;
  }
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  // 命令协议系统层拦截（「命令显示成同样的 mdlink 协议，解析在系统层拦截」）：
  // 整条消息锚定为 `[名](cmd:<name>) [args]` 时直接走 runCommand，不投递模型（与 /session/:id/command
  // 同链路，转录/回执不变）；非支持命令回落斜杠文本（与旧「不支持的 /cmd 照发模型」一致）。
  // 带图消息不做命令解释（命令不消费图片，避免静默丢图）。
  const cmdLine = imgs.images === undefined ? commandLineFromProtocol(goal) : null;
  if (cmdLine !== null) {
    // displayText=原始 protocol 消息：命令气泡保留 chip 形态（复制/回放同形），执行仍按 line
    const cr = await runCommand(session, cmdLine, undefined, undefined, goal);
    if (cr === 'ok') {
      io.send(res, 202, { ok: true });
      return;
    }
    if (cr === 'busy') {
      io.send(res, 409, { error: 'session is running' });
      return;
    }
    const fr = session.submit(cmdLine);
    if (!fr.ok) {
      io.send(res, fr.status, { error: fr.error });
      return;
    }
    io.send(res, 202, { ok: true, ...(fr.compacting === true ? { compacting: true } : {}) });
    return;
  }
  const r = session.submit(goal, imgs.images, undefined, undefined, sa.value !== undefined ? { surfaceAction: sa.value } : undefined);
  if (!r.ok) {
    io.send(res, r.status, { error: r.error });
    return;
  }
  io.send(res, 202, { ok: true, ...(r.compacting === true ? { compacting: true } : {}) });
}

/** interrupt 处理：无在跑 run 409；中止信号发出即 200（run 以 stopReason=interrupted 收束后清锁）。
 *  G4 裁定 3：中止后该会话全部未决挂起以 deny/dismissed 回填并清表——asker promise 不回填则被中止
 *  run 永不收束（僵尸 run） */
export function handleInterrupt(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const r = session.interrupt();
  if (!r.ok) {
    io.send(res, 409, { error: r.error });
    return;
  }
  io.denyPendingFor(session.id);
  io.send(res, 200, { ok: true });
}

/** steer 处理（G3）：text 非空 string 校验（空白串与 enqueue 的 trim-忽略口径一致前置拒——静默
 *  no-op 的 200 比显式 400 更糟）→ 入该会话 steering → 恒 200 {ok:true}，无 409 分径（裁定：
 *  steering 非独占面，排队语义即承诺） */
export async function handleSteer(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req, MAX_IMAGE_BODY_BYTES);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = (parsed.body ?? {}) as { text?: unknown; images?: unknown; surfaceAction?: unknown };
  const text = body.text;
  const imgs = parseImagesParam(body.images);
  if (!imgs.ok) {
    io.send(res, 400, { error: imgs.error });
    return;
  }
  const sa = checkSurfaceActionParam(body.surfaceAction);
  if (!sa.ok) {
    io.send(res, 400, { error: sa.error });
    return;
  }
  if (typeof text !== 'string' || (text.trim().length === 0 && imgs.images === undefined)) {
    io.send(res, 400, { error: 'text must be a non-empty string' });
    return;
  }
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  session.steer(text, imgs.images, undefined, sa.value);
  io.send(res, 200, { ok: true });
}

/** POST /session/:id/surface-rpc/:requestId：GUI renderer 函数回执（未知/过期 404、重复 409、坏形 400）。 */
export async function handleSurfaceRpcReceipt(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string, requestId: string): Promise<void> {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  if (io.surfaceRpcBroker === undefined) {
    io.send(res, 503, { error: 'surface-rpc broker unavailable' });
    return;
  }
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const r = io.surfaceRpcBroker.settle(session.id, requestId, parsed.body);
  io.send(res, r.status, r.body);
}

/** POST /session/:id/surface-agent-call：renderer→agent 宿主函数调用代理（注册表执行/参数与权限校验）。 */
export async function handleSurfaceAgentCall(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    io.send(res, 400, { error: 'INVALID_ARG: body must be a JSON object' });
    return;
  }
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((k) => k !== 'requestId' && k !== 'surfaceId' && k !== 'callFunction' && k !== 'userActivated')) {
    io.send(res, 400, { error: 'INVALID_ARG: unknown field in surface-agent-call body' });
    return;
  }
  const requestId = typeof b.requestId === 'string' && b.requestId !== '' ? b.requestId : null;
  const surfaceId = typeof b.surfaceId === 'string' && b.surfaceId !== '' ? b.surfaceId : null;
  const cf = b.callFunction;
  if (requestId === null || surfaceId === null || typeof cf !== 'object' || cf === null || Array.isArray(cf)) {
    io.send(res, 400, { error: 'INVALID_ARG: requestId, surfaceId and callFunction are required' });
    return;
  }
  const c = cf as Record<string, unknown>;
  if (Object.keys(c).some((k) => k !== '@call' && k !== 'catalogId' && k !== 'args')) {
    io.send(res, 400, { error: 'INVALID_ARG: unknown field in callFunction' });
    return;
  }
  const fnName = typeof c['@call'] === 'string' && c['@call'] !== '' ? c['@call'] : null;
  const catalogId = typeof c.catalogId === 'string' && c.catalogId !== '' ? c.catalogId : null;
  const args = typeof c.args === 'object' && c.args !== null && !Array.isArray(c.args) ? (c.args as Record<string, unknown>) : null;
  if (fnName === null || catalogId === null || args === null) {
    io.send(res, 400, { error: 'INVALID_ARG: callFunction requires @call, catalogId and an args object' });
    return;
  }
  if (b.userActivated !== undefined && typeof b.userActivated !== 'boolean') {
    io.send(res, 400, { error: 'INVALID_ARG: userActivated must be boolean' });
    return;
  }
  const registry = io.surfaceAgentFunctions;
  if (registry === undefined) {
    io.send(res, 200, { ok: false, error: { code: 'INVALID_FUNCTION_CALL', message: `Agent function not available: ${catalogId} / ${fnName}` } });
    return;
  }
  const result = await registry.call(catalogId, fnName, args, {
    sessionId: session.id,
    surfaceId,
    requestId,
    ...(typeof b.userActivated === 'boolean' ? { userActivated: b.userActivated } : {}),
  });
  io.send(res, 200, result);
}

/** reset 处理：中止在跑 run + 换新运行时 + 清投影/转录/缓冲，
 *  200 {ok:true}（语义面见 SessionRuntime.reset）。G4：中止前该会话挂起回填（deny/dismissed——
 *  同 interrupt 裁定 3，防僵尸 asker promise 拖住被中止 run）；收尾广播 `{kind:'reset', sessionId}`
 *  通知帧（裁定 7：GUI 清本地投影重播种；无 seq，不入单调序列） */
export async function handleReset(io: SessionHandlerIo, res: http.ServerResponse, id: string): Promise<void> {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  io.denyPendingFor(session.id);
  await session.reset();
  io.broadcastFrame({ kind: 'reset', sessionId: session.id });
  io.send(res, 200, { ok: true });
}

/** POST /session/:id/title {text}(G10-C7):模型一次性总结会话标题(≤20 字,只回标题本身);
 *  无状态不落盘——标题缓存与编辑态由客户端 localStorage 承载;模型未接线/调用失败 503 降级 */
export async function handleSessionTitle(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, _id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const text = (parsed.body as { text?: unknown }).text;
  if (typeof text !== 'string' || text.trim() === '') return io.send(res, 400, { error: 'invalid text' });
  // 真实模型门禁(J2 能力位):Stub/Scripted 桩不消耗脚本队列(e2e 断言不漂移),503 由客户端静默降级
  if (io.model.capabilities?.chat !== true) {
    return io.send(res, 503, { error: 'model not wired — title summarization unavailable' });
  }
  try {
    const r = await io.model.chat({
      messages: [
        {
          role: 'user',
          content: `Generate a short title for the following conversation content. Keep it at most 20 CJK characters or 8 words. Write the title in the same language as the content. Output only the title itself, with no quotes, periods, or any prefix/suffix:\n${text.slice(0, 600)}`,
        },
      ],
    });
    const cleaned = r.content.trim().replace(/^["'「『]+|["'」』.。!！?？]+$/g, '');
    const title = cleaned === '' ? text.trim().slice(0, 20) : cleaned.slice(0, 24);
    io.send(res, 200, { ok: true, title });
  } catch (err) {
    io.send(res, 503, { error: err instanceof Error ? err.message : String(err) });
  }
}

/** POST /session/:id/suggest：上下文下一句输入建议（Codex Composer predictions 同向）——
 *  隔离一次性模型调用，不写转录/链/队列；NDJSON 流（{delta}* → {done,text} | {error}），
 *  客户端断开即 abort。真实模型门禁同标题面（Stub/Scripted 503，前端静默降级）。 */
export async function handleSessionSuggest(io: SessionHandlerIo, _req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  if (io.model.capabilities?.chat !== true) {
    return io.send(res, 503, { error: 'model not wired — prompt suggestions unavailable' });
  }
  const messages = buildSuggestionMessages(session.snapshotResponse({ tail: 40 }).messages);
  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-cache',
    'x-accel-buffering': 'no',
  });
  res.flushHeaders?.();
  const write = (payload: object): void => {
    if (!res.writableEnded) res.write(`${JSON.stringify(payload)}\n`);
  };
  if (messages === null) {
    write({ done: true, text: '' });
    res.end();
    return;
  }
  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });
  let full = '';
  let emitted = false;
  const onDelta = (delta: string): void => {
    if (ac.signal.aborted || delta === '') return;
    emitted = true;
    full += delta;
    write({ delta });
  };
  try {
    let content: string;
    if (typeof io.model.chatStream === 'function') {
      const r = await io.model.chatStream({ messages, signal: ac.signal }, onDelta);
      content = r.content;
    } else {
      const r = await io.model.chat({ messages, signal: ac.signal });
      content = r.content;
    }
    if (!emitted && content !== '') onDelta(content);
    if (ac.signal.aborted || res.writableEnded) return;
    const text = cleanSuggestionText(emitted ? full : content);
    write({ done: true, text });
    res.end();
  } catch (err) {
    if (ac.signal.aborted || res.writableEnded) return;
    write({ error: err instanceof Error ? err.message : String(err) });
    res.end();
  }
}

/** POST /session/:id/rename {title}(G14.16 标题统一流)：旁车 <journalId>.meta.json 落盘——
 *  键用 attachedJournalId(列表 listSessions 以 journal 档为行,rename 必须同键才可见)；
 *  无档会话 409(空会话零落盘不变式不破——GUI 乐观上屏静默降级,首轮建档后再改即持久)。
 *  title trim 非空、帽 80 字 */
export async function handleSessionRename(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  if (!validSessionId(id)) return io.send(res, 400, { error: 'invalid session id' });
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const raw = (parsed.body as { title?: unknown }).title;
  if (typeof raw !== 'string' || raw.trim() === '') return io.send(res, 400, { error: 'invalid title' });
  const title = raw.trim().slice(0, 80);
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  const journalId = session.attachedJournalId;
  if (journalId === undefined && session.sessionKind === 'sunx') {
    session.ensureJournalMinted(); // 未铸档 sunx 改名：mint 即落 birth meta（title 同拍）——改名不被「零实质事件」挡
  }
  const jid = session.attachedJournalId;
  if (jid === undefined) return io.send(res, 409, { error: 'no journaled session' });
  writeSessionMeta(session.dataDir, jid, { title }); // 域绑定寻址（P3 Task 3）：sunx 随域,standard=resolveDataDir 既有推导字节不变
  // sunx 改名同步（「支持改名,按照你的方式」）：尾追一行进链——模型下一轮即知新名
  // （append-only 前缀零破坏;出生名冻结层定版不重写,改名行=唯一同步通道,后到者优先）
  // 通道聊天会话不注入（「飞书发『任务状态』被当成我的改名指令」根修）：
  // 通道 Sunx 的身份=通道配置的应用名（出生品性冻结层），会话名只是显示标签；且通道会话名由
  // GUI 首条消息总结自动派生（use-chat-title 总结→rename 同链）——注入 [rename] 会把一次普通
  // 的标题派生变成模型眼里的「用户把我改名」，模型据此改写记忆/自称
  if (session.sessionKind === 'sunx' && session.channelMeta === undefined) {
    session.runtime.harness.context.appendChain([{ action: 'note', observation: `[rename] The user renamed you to "${title}" — use this name from now on.` }]);
  }
  io.send(res, 200, { ok: true, title });
}

/** PATCH /session/:id/group {groupId}（群组规格 §3.2）：Sunx 换群——写旁车 meta.groupId，
 *  房间历史不迁移；归档/非 sunx/无档/未知群拒绝。群存在性走 groups.json 单点。 */
export async function handleSessionGroup(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  if (!validSessionId(id)) return io.send(res, 400, { error: 'invalid session id' });
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const groupId = (parsed.body as { groupId?: unknown }).groupId;
  if (typeof groupId !== 'string' || groupId.trim() === '') {
    return io.send(res, 400, { error: 'groupId required' });
  }
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  if (session.sessionKind !== 'sunx') return io.send(res, 409, { error: 'not a sunx session' });
  if (groupById(groupId.trim()) === undefined) return io.send(res, 404, { error: 'group not found' });
  const jid = session.attachedJournalId;
  if (jid === undefined) return io.send(res, 409, { error: 'no journaled session' });
  if (readSessionMeta(session.dataDir, jid).archived === true) {
    return io.send(res, 409, { error: 'session is archived' });
  }
  writeSessionMeta(session.dataDir, jid, { groupId: groupId.trim() });
  io.send(res, 200, { ok: true, groupId: groupId.trim() });
}

/** GET /session/:id/title/get(G14.16)：旁车标题回读(重开回显;无档/无旁车 = 无自定义名,
 *  title 缺省回空对象——客户端回落摘要,不当作错误) */
export function handleSessionTitleGet(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  if (!validSessionId(id)) return io.send(res, 400, { error: 'invalid session id' });
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  // 未铸档(出生后零实质事件):meta 缺——sunx 回创建名+kind(「打开就是
  // 新会话」:打开即显姓名,窗口期到首条消息落 birth 为止;零档案语义不变,不提前建档)。
  // kind 随响应透出——GUI 菜单/欢迎语 Sunx 化分支的单点数据通道(useChatTitle 挂载回读)
  const name = session.sunxName;
  const kind = session.sessionKind;
  const journalId = session.attachedJournalId;
  if (journalId === undefined) {
    return io.send(res, 200, { ...(kind === 'sunx' && name !== undefined ? { title: name } : {}), kind });
  }
  const meta = readSessionMeta(session.dataDir, journalId); // 域绑定寻址（P3 Task 3）：sunx 随域,standard 字节不变
  // 出生名回落仅手建 Sunx（「每个会话的名称和普通会话一样显示成第一句
  // 消息的总结」+「内部会话名称没有实时更新」根修）:通道聊天会话(channelMeta 在场)不回落
  // 应用名——顶栏随首条消息总结/重命名走,不再钉应用名
  io.send(res, 200, {
    ...(meta.title !== undefined
      ? { title: meta.title }
      : kind === 'sunx' && name !== undefined && session.channelMeta === undefined
        ? { title: name }
        : {}),
    kind,
  });
}

/** POST /session/:id/charter {text}（sunx P1 Task 4）：品性（charter）编辑——
 *  ①尾追替代行进链（appendChain note——append-only,运行中调用安全,pump 侧链行订阅自动落档+广播,
 *  模型下一轮即见「以本行为准」）②meta.charterRev=旧值+1（?? 0 起步;出生品性=1,首次编辑即 v2）
 *  ③200 {ok,charterRev}。非 sunx 会话 409（kind 判定读 sessionKind 实例字段）;text 空白 400;
 *  未铸档先 ensureJournalMinted 落 birth（meta charterRev:1）再算序次——禁提前建档的幽灵会话
 *  不变式不破（替代链行紧随 mint,零「只 meta 无实质行」窗）。姓名类语义不在此（rename 既有面） */
export async function handleSessionCharter(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  if (!validSessionId(id)) return io.send(res, 400, { error: 'invalid session id' });
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const text = (parsed.body as { text?: unknown } | null)?.text;
  if (typeof text !== 'string' || text.trim() === '') return io.send(res, 400, { error: 'text must be a non-empty string' });
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  if (session.sessionKind !== 'sunx') return io.send(res, 409, { error: 'not a sunx session' });
  // 单点更新（applyCharterUpdate）：未铸档先 birth → rev+1 → 尾追替代行（英文单语）→ meta 双键
  // → 读面/ContextManager 待装层（压缩刷新点重建快照，压缩不丢品性）
  const r = session.applyCharterUpdate(text);
  if (!r.ok) return io.send(res, 409, { error: r.error });
  io.send(res, 200, { ok: true, charterRev: r.charterRev });
}

/** GET /session/:id/charter（sunx P2 Task 7）：品性读面——当前全文+rev（GUI
 *  CharterDialog 预填数据源;append-only 替代行语义=全文替换,预填空会让用户盲改）。合同与
 *  POST 同口径：坏 id 400 / 未知会话 404 / 非 sunx 409。只读无写副作用——未铸档 sunx 不
 *  ensureJournalMinted（rev 回落出生初版 1,text 取会话跟踪面出生原文;幽灵会话不变式不破） */
export function handleSessionCharterGet(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  if (!validSessionId(id)) return io.send(res, 400, { error: 'invalid session id' });
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  if (session.sessionKind !== 'sunx') return io.send(res, 409, { error: 'not a sunx session' });
  const jid = session.attachedJournalId;
  const rev = jid !== undefined ? (readSessionMeta(session.dataDir, jid).charterRev ?? 1) : 1; // 域绑定寻址（P3 Task 2）
  io.send(res, 200, { text: session.charterText(), charterRev: rev });
}


/** POST /session/:id/command {line}(G10-C1c):TUI 斜杠命令 daemon 直跑;输出走既有事件流 */
export async function handleSessionCommand(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const line = (parsed.body as { line?: unknown }).line;
  if (typeof line !== 'string' || !line.startsWith('/')) return io.send(res, 400, { error: 'invalid command line' });
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const r = await runCommand(session, line);
  if (r === 'unsupported') return io.send(res, 400, { error: 'unsupported command' });
  if (r === 'busy') return io.send(res, 409, { error: 'session is running' });
  io.send(res, 200, { ok: true });
}


/** POST /session/:id/goal {action, text?}: 目标模式控制（pause/stop/resume/adjust）——目标页签/顶栏按钮统一入口 */
export async function handleSessionGoal(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  if (!validSessionId(id)) return io.send(res, 400, { error: 'invalid session id' });
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { action?: unknown; text?: unknown };
  const action = body.action;
  if (action !== 'pause' && action !== 'stop' && action !== 'resume' && action !== 'adjust') {
    return io.send(res, 400, { error: 'invalid goal action' });
  }
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const r = await session.controlGoal(action, typeof body.text === 'string' ? body.text : undefined);
  if (!r.ok) return io.send(res, 409, { error: r.error });
  io.send(res, 200, r);
}

/** GET /session/:id/tasks(G10-C6 后台任务面板):账本行(脱敏——stop 句柄/文件路径不出端点) */
/** 任务输出尾读（后台任务面结果区）：末 4KB 有界读，头截断标 outputTruncated——
 *  账本输出流式落 <dataDir>/tasks/<id>.log，结果(如果有)随 /tasks 行内联回（任务量小,逐行
 *  尾读成本可控）;读失败(竞态删除/权限)缺字段,GUI 结果区即不示 */
const TASK_TAIL_BYTES = 4096;
function taskOutputTail(file: string): { outputTail: string; outputTruncated?: boolean } {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size === 0) return { outputTail: '' };
    const start = Math.max(0, st.size - TASK_TAIL_BYTES);
    const buf = Buffer.alloc(st.size - start);
    const fd = fs.openSync(file, 'r');
    try {
      fs.readSync(fd, buf, 0, buf.length, start);
    } finally {
      fs.closeSync(fd);
    }
    return { outputTail: buf.toString('utf8'), ...(start > 0 ? { outputTruncated: true } : {}) };
  } catch {
    // 任务日志缺场（running 早期/已被清理）或读失败：尾读尽力而为，空尾不炸 /tasks 列表
    return { outputTail: '' };
  }
}

export function handleSessionTasks(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  // 板任务派发登记(boardDispatch)不进 GUI 后台任务面:团队任务归任务板呈现,
  // 此处只剩 exec / 后台 spawn(subagent);等待面(task_wait/agent_team_task_wait)仍见全量账本。
  // 继承记录(inherited,「复制任务记录,不复制后台任务板」)同样不进本面板——
  // /new 并入的旧座终态记录只作记录面可溯(task_status 可见),后台任务页签只列本会话自己的任务
  const rows = session.runtime.harness.tasks.list()
    .filter((t2) => t2.boardDispatch !== true && t2.inherited !== true)
    .map((t2) => ({
    id: t2.id,
    kind: t2.kind,
    label: t2.label,
    ...(t2.title !== undefined ? { title: t2.title } : {}),
    ...(t2.externalAgent !== undefined ? { externalAgent: t2.externalAgent } : {}),
    status: t2.status,
    ...(t2.stopReason !== undefined ? { stopReason: t2.stopReason } : {}), // 取消类型
    startedAt: t2.startedAt,
    ...(t2.endedAt !== undefined ? { endedAt: t2.endedAt } : {}),
    ...(t2.exitCode !== undefined ? { exitCode: t2.exitCode } : {}),
    ...taskOutputTail(t2.outputFilePath),
  }));
  io.send(res, 200, rows);
}

/** POST /session/:id/tasks/stop（「暂停就是复用 task_stop」）：body {id: taskId}；
 *  经 resolveId 归一（task_wait 同款）。停止语义=abortLedger（exec 杀进程树/subagent 打断线），终态落
 *  'stopped'，task_wait 等待面自然收敛。404=会话/任务未知；已终态幂等回执 200 */
export function handleTaskStop(io: SessionHandlerIo, res: http.ServerResponse, id: string, taskId: string): void {
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  const tid = session.runtime.harness.tasks.resolveId(taskId);
  const t = session.runtime.harness.tasks.get(tid);
  if (t === undefined) return io.send(res, 404, { error: 'unknown task' });
  if (t.status !== 'running') {
    return io.send(res, 200, { id: t.id, status: t.status, receipt: `task ${t.id} already finished with status ${t.status}` });
  }
  abortLedger(session.runtime.harness.tasks, t, 'manual'); // 人为取消(页签停止钮走 HTTP 直停)
  io.send(res, 200, { id: t.id, status: session.runtime.harness.tasks.get(tid)?.status ?? 'stopped' });
}


/** GET /session/:id/context(G10-C6 上下文面板):分段构成结构化面(parts/total/window/free) */
export function handleSessionContext(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  const ctx = session.runtime.harness.context;
  const parts = ctx.snapshotPartsView();
  const b = contextBreakdown({
    stableSegment: session.runtime.harness.stableSegment(),
    instructions: parts.instructions,
    skills: parts.skills,
    agents: parts.agents,
    teams: parts.teams,
    memory: parts.memory,
    compacted: ctx.compactedView(),
    chain: ctx.chainView(),
    window: resolveRunWindow(session.runtime.harness.model, session.runtime.settingsEnv),
    chainFrom: ctx.chainFromView(),
  });
  io.send(res, 200, b);
}

/** GET /session/:id/shadow-events(G14.2xx b 影子投影水合面):journal shadow 行(board/delegation/
 *  subagent)原始事件全量按序 + cut=读档时刻泵水位。GUI 刷新/重连后会话打开时拉取清零重放——
 *  WS 环窗(512)对长会话子智能体流必溢出且连接建立常先于会话 attach,影子投影恢复的唯一可靠入口。
 *  客户端在途缓冲帧按 seq>cut 重放补齐(零丢帧零重复,见 SessionRuntime.shadowJournalEvents)。 */
export function handleShadowEvents(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  io.send(res, 200, session.shadowJournalEvents());
}


/** GET /session/:id/anchors(G10-C1d):任务轮锚点列表(rewind/fork 的 turn 寻址面,1-based) */
export function handleAnchors(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  const srcId = session.attachedJournalId;
  if (srcId === undefined) return io.send(res, 409, { error: 'no journaled session' });
  const parsed = parseJournalFile(path.join(sessionsDir(session.dataDir), srcId + '.jsonl')); // 域绑定寻址（P3 Task 3）
  const anchors = listAnchors(parsed).map((x, i) => ({ turn: i + 1, text: x.text.length > 96 ? x.text.slice(0, 96) + '...' : x.text }));
  io.send(res, 200, { anchors });
}

/** 回退点后仍在运行的执行体停掉(严格回退):其记录已被裁出新档,留着即不可见的
 *  孤儿进程。后台任务(exec/直发 spawn)走 abortLedger;板任务走 stopBoardTask(pending 取消/
 *  running 中止台账);活成员走 team.stop(成员台账行已随 createdAt 裁出)。执行体停止事件落在
 *  旧会话对象投影上(旧档不在列表),新会话零污染 */
function stopAfterCutoff(session: SessionRuntime, cutoff: number | undefined): void {
  if (cutoff === undefined) return;
  const h = session.runtime.harness;
  for (const t of h.tasks.list()) {
    if (t.status !== 'running' || t.startedAt < cutoff || t.boardDispatch === true) continue;
    abortLedger(h.tasks, t);
  }
  const board = h.taskboard;
  for (const task of Object.values(board.snapshot().tasks)) {
    if (task.createdAt < cutoff || (task.status !== 'pending' && task.status !== 'running')) continue;
    const stopped = stopBoardTask(board, h.tasks, task.id);
    if (stopped !== undefined && !stopped.ok) console.warn(`[serve] rewind stop board task ${task.id}: ${stopped.error.message}`);
  }
  for (const name of h.team.aliveNames()) h.team.stop(name); // 名册行已随 createdAt 裁出,成员只停进程
}

/** rewind 寻址两形:userFromEnd=用户消息倒序序号(编辑重发),turn=任务轮锚点(回到此轮菜单) */
export type RewindTarget = { turn: number } | { userFromEnd: number };

function resolveRewindCut(jrnl: ReturnType<typeof parseJournalFile>, target: RewindTarget): RewindCut | undefined {
  return 'turn' in target ? rewindCutOfTurn(jrnl, target.turn) : rewindCutOfUser(jrnl, target.userFromEnd);
}

/** GET /session/:id/restore-plan?turn=N|userFromEnd=N(二次确认弹窗):该点之后的文件回退清单,只读;
 *  实际回退在 rewind 携 restoreFiles 时应用 */
export function handleRestorePlan(io: SessionHandlerIo, res: http.ServerResponse, id: string, target: RewindTarget): void {
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  const srcId = session.attachedJournalId;
  if (srcId === undefined) return io.send(res, 409, { error: 'no journaled session' });
  const srcFile = path.join(sessionsDir(session.dataDir), srcId + '.jsonl'); // 域绑定寻址（P3 Task 3）
  const cut = resolveRewindCut(parseJournalFile(srcFile), target);
  if (cut === undefined) return io.send(res, 400, { error: 'no such turn' });
  const files = collectRestorePlan(srcFile, cut.cut + 1).map((f) => ({ path: f.path, deleted: f.deleted === true }));
  io.send(res, 200, { files });
}


/** POST /session/:id/steer/cancel {seq}(G10-C1d):撤回排队插话;越界 400 */
/** POST /session/:id/steer/move {from,to}(G14.83 拖拽排序) */
export async function handleSteerMove(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const { from, to } = (parsed.body ?? {}) as { from?: unknown; to?: unknown };
  if (typeof from !== 'number' || typeof to !== 'number' || !Number.isInteger(from) || !Number.isInteger(to)) {
    return io.send(res, 400, { error: 'from/to must be integers' });
  }
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  if (!session.steerMove(from, to)) return io.send(res, 400, { error: 'no such queued entry' });
  io.send(res, 200, { ok: true });
}


/** POST /session/:id/steer/front {seq}(G14.83 插入发送=置首) */
export async function handleSteerFront(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const seq = (parsed.body as { seq?: unknown } | null)?.seq;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return io.send(res, 400, { error: 'invalid seq' });
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  if (!session.steerFront(seq)) return io.send(res, 400, { error: 'no such queued entry' });
  io.send(res, 200, { ok: true });
}


export async function handleSteerCancel(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const seq = (parsed.body as { seq?: unknown }).seq;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return io.send(res, 400, { error: 'invalid seq' });
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  if (!session.cancelSteer(seq)) return io.send(res, 400, { error: 'no such queued entry' });
  io.send(res, 200, { ok: true });
}


/** POST /session/:id/steer/edit {seq,text,images?}(P5 spec §12.2):队列条目原地改写;
 *  images 缺省保留原图，传数组则整列替换（空数组清除；新图须 dataURL，已有缓存路径引用可保留；
 *  纯图条目允许空文本）。文本空白且无图 400,越界 400(与 cancel/move 同形) */
export async function handleSteerEdit(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req, MAX_IMAGE_BODY_BYTES);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = (parsed.body ?? {}) as { seq?: unknown; text?: unknown; images?: unknown };
  if (typeof body.seq !== 'number' || !Number.isInteger(body.seq) || body.seq < 0) return io.send(res, 400, { error: 'invalid seq' });
  if (typeof body.text !== 'string') return io.send(res, 400, { error: 'text must be a non-empty string' });
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  let images: string[] | undefined;
  if (body.images !== undefined) {
    if (!Array.isArray(body.images)) return io.send(res, 400, { error: 'images must be an array' });
    if (body.images.length > MAX_IMAGES) return io.send(res, 400, { error: `too many images (max ${MAX_IMAGES})` });
    const existing = new Set(session.snapshotResponse().queued.find((q) => q.seq === body.seq)?.images ?? []);
    const dataUrls: string[] = [];
    for (const img of body.images) {
      if (typeof img !== 'string' || img === '') return io.send(res, 400, { error: 'images must be non-empty strings' });
      if (img.startsWith('data:')) dataUrls.push(img);
      else if (!existing.has(img)) return io.send(res, 400, { error: 'images must be data URLs or existing queued image refs' });
    }
    const dataParsed = parseImagesParam(dataUrls);
    if (!dataParsed.ok) return io.send(res, 400, { error: dataParsed.error });
    images = body.images as string[];
  }
  if (body.text.trim() === '' && (images === undefined || images.length === 0)) return io.send(res, 400, { error: 'text must be a non-empty string' });
  if (!session.steerEdit(body.seq, body.text, images)) return io.send(res, 400, { error: 'no such queued entry' });
  io.send(res, 200, { ok: true });
}

/** POST /session/:id/tier {tier} / …/effort {effort}(G10-C2b):per-run 覆盖,下一轮生效;
 *  'default'/缺省字段=清除覆盖回缺省;非法值 400 */
export async function handleSessionTierEffort(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string, kind: 'tier' | 'effort'): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const raw = (parsed.body as Record<string, unknown>)[kind];
  if (raw !== undefined && raw !== 'default' && typeof raw !== 'string') return io.send(res, 400, { error: `invalid ${kind}` });
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const value = raw === undefined || raw === 'default' ? undefined : (raw as string);
  const ok = kind === 'tier' ? (value === undefined ? (session.clearTier(), true) : session.setTier(value))
                             : (value === undefined ? (session.clearEffort(), true) : session.setEffort(value));
  if (!ok) return io.send(res, 400, { error: `invalid ${kind}` });
  const snap = session.snapshotResponse();
  io.send(res, 200, { ok: true, [kind]: kind === 'tier' ? snap.tier : snap.effort });
}


/** GET /session/:id/model(G10-C4 模型 pill 数据源):当前选择 + 可选清单(choices 空=不可切) */
/** 应用级指针档/置顶档/GUI 面私有态三族:D42 端点族拆分至 app-state-handlers.ts(行搬运零变化)——
 *  原路径再导出,daemon 路由与消费面零迁移 */
export { handleAppPinsGet, handleAppPinsPut, handleAppSeenGet, handleAppSeenPut, handleAppGuiStateGet, handleAppGuiStatePut, handleGuiStateGet, handleGuiStatePut } from './app-state-handlers';

/** 会话列表面+归档族（sessions-list-handlers.ts 单点,本路径再导出供 daemon 路由/测试消费）;
 *  sunx 域枚举面（sunx P3 Task 3 GET /sunx/sessions）同族随拆挂载 */
export { handleSessionsRecent, handleSessions, handleSunxSessions, liveSessionByJournal, findJournalOwner, findSunxJournalOwner, findChannelsJournalOwner, handleSessionArchive, handleSessionsArchived } from './sessions-list-handlers';
export function handleSessionModelGet(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  const sw = session.modelSwitcher;
  if (sw === null) return io.send(res, 200, { current: undefined, choices: [] });
  // current 回退(SUNSHINEX_MODEL env 直导出档):切换器未选时 default 内芯即 env 模型——回其名供 GUI
  // pill 显示具体模型(Codex 同形),而非「默认模型」占位
  // (spec §15:providers 唯一事实源,装配方恒切 choices[0],响应不携带缺省标记位)
  const envDefault = (process.env.SUNSHINEX_MODEL ?? '').trim();
  io.send(res, 200, {
    current: sw.currentId() ?? (envDefault !== '' ? envDefault : undefined),
    choices: sw.choices().map((c) => ({ id: c.id, model: c.model, ...(c.displayName !== undefined ? { displayName: c.displayName } : {}), baseUrl: c.baseUrl, effort: c.reasoningEffort, contextWindow: c.contextWindow, supportsImages: c.supportsImages })),
    ...(session.effort !== undefined ? { effort: session.effort } : {}),
  });
}

/** 队列暂停/恢复（「中断同时暂停队列,横幅继续钮解除」）：置/清运行时暂停态——
 *  暂停态轮收束不自动发出（待发条目留存,快照 queuePaused 面板横幅）;恢复 idle 即按序续发。
 *  与 interrupt 分立端点：composer 停止钮= interrupt + queue/pause 两连;「暂停并立即发送」仅 interrupt
 *  （恢复既有自动流）。无排队条目同样受理（状态先行,后入队条目同受暂停管辖） */
export function handleQueuePause(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  session.queuePause();
  io.send(res, 200, { ok: true, queuePaused: true });
}

export function handleQueueResume(io: SessionHandlerIo, res: http.ServerResponse, id: string): void {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  session.queueResume();
  io.send(res, 200, { ok: true, queuePaused: false });
}

export async function handleSessionModel(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { model?: unknown };
  if (body.model !== undefined && typeof body.model !== 'string') return io.send(res, 400, { error: 'invalid model' });
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  if (session.modelSwitcher === null) return io.send(res, 409, { error: 'model not switchable' });
  if (!session.setModel(body.model === undefined ? undefined : (body.model === '' ? undefined : body.model))) {
    return io.send(res, 400, { error: 'unknown model' });
  }
  io.send(res, 200, { ok: true, model: session.snapshotResponse().model });
}


/** POST /session/:id/mode {mode}(G10-C1b,spec §3.2):read-only/acceptEdits/full-access 三权限档+plan 流程标记(阶段三 plan-arm);运行中 409 busy */
export async function handleSessionMode(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { mode?: unknown; confirm?: unknown };
  const mode = body.mode;
  if (mode !== 'read-only' && mode !== 'acceptEdits' && mode !== 'full-access' && mode !== 'plan') return io.send(res, 400, { error: 'invalid mode' });
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  // full-access 切档二次确认（spec 2026-12-21-exec-isolation-analysis 路线 5）：运行期切进
  // full-access 须 confirm 票据——确认语义落命令通道层（AGENTS.md §9），GUI/TUI 只收集 consent；
  // 出生即 full-access（创建参数/meta 回放）不经本端点确认面（回放面发 restore notice）
  if (mode === 'full-access' && session.currentMode !== 'full-access' && body.confirm !== true) {
    return io.send(res, 409, { error: 'switching to full-access requires confirmation', needsConfirm: true });
  }
  // Sunx 不支持计划模式：权限面三档；plan 仅在普通会话开放。
  if (session.sessionKind === 'sunx' && mode === 'plan') return io.send(res, 400, { error: 'plan mode is not supported for Sunx' });
  // setMode 异步化(终审修复:disarm 收口——切离 plan 先中止在途流程再实切)后本端点 await 等其落定,
  // 409 busy 面语义不变;disarm 收束窗口内被并发 run 抢跑同样归 busy
  if ((await session.setMode(mode)) === 'busy') return io.send(res, 409, { error: 'session is running' });
  io.send(res, 200, { ok: true, mode });
}


/** POST /session/:id/board/stop {taskId}：与 agent_team_task_stop 板分支同语义——pending|running → cancelled，running 再 abort 台账。 */
export async function handleBoardStop(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const taskId = (parsed.body as { taskId?: unknown } | null)?.taskId;
  if (typeof taskId !== 'string' || taskId.trim().length === 0) {
    io.send(res, 400, { error: 'taskId must be a non-empty string' });
    return;
  }
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const raw = taskId.trim();
  const stopped = stopBoardTask(session.runtime.harness.taskboard, session.runtime.harness.tasks, raw, 'manual'); // 人为取消(GUI 板停止钮)
  if (stopped === undefined) {
    io.send(res, 400, { error: `unknown task: ${raw}` });
    return;
  }
  if (!stopped.ok) {
    io.send(res, 400, { error: stopped.error.message });
    return;
  }
  // 物理板终态幂等时无事件——影子板可能仍是打开态(重启孤儿);强制同步 cancelled
  session.syncBoardStopToShadow(stopped.value.taskId);
  io.send(res, 200, { ok: true });
}

/** snapshot 处理：会话快照单点（载荷形态见 SessionRuntime.snapshotResponse）。G5 增挂起段——
 *  daemon 侧合并（snapshotResponse 保持 session 内聚不持挂起表）：本会话过滤（entry.sessionId）
 *  → [{pid, kind, req}]（G7 增 req=挂起表 entry.req 直序列化——连接层 pid 去重拦了重连重发帧，
 *  snapshot.pending 是 GUI 刷新/reseed 后卡内容的唯一来源），跨会话卡恢复（GUI 刷新/重连后重放
 *  挂起面）的基座 */
export function handleSnapshot(io: SessionHandlerIo, res: http.ServerResponse, id: string, page?: import('../serve/session').SessionSnapshotPage): void {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  // P6 §4:挂起段由会话自产（表下沉后快照合并零过滤）;三期:page 透传分页(缺省尾窗 200)
  io.send(res, 200, { ...session.snapshotResponse(page), pending: session.pendingSnapshot() });
}

/** POST /session/:id/attach {journalId}（T2）：journalId 非空 string 校验 → 未知 :id 404 →
 *  attach 单点（INVALID_ARG→400 / INVALID_STATE→409）→ 200 {ok,sessionId}（并置激活） */
export async function handleAttach(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const journalId = (parsed.body as { journalId?: unknown } | null)?.journalId;
  if (typeof journalId !== 'string' || journalId.length === 0) {
    io.send(res, 400, { error: 'journalId must be a non-empty string' });
    return;
  }
  if (io.sessions.get(id) === undefined) {
    io.send(res, 404, { error: 'unknown session' });
    return;
  }
  const r = io.attach(id, journalId);
  if (!r.ok) {
    io.send(res, r.error.code === 'INVALID_STATE' ? 409 : 400, { error: r.error.message });
    return;
  }
  // kind 随 attach 应答透出(「Sunx 会话打开先显示普通欢迎页」根因:
  //   GUI 只能靠后续 title GET 拿 kind,首帧/失败即落普通欢迎——attach 就地带回消除竞态)
  const attached = io.sessions.get(r.value.sessionId);
  io.send(res, 200, { ok: true, sessionId: r.value.sessionId, root: r.value.root, ...(attached?.sessionKind !== undefined ? { kind: attached.sessionKind } : {}) });
}

/** POST /session/new {root, mode?}（spec §4.1）：root 必填（缺 400）；可选 mode:'acceptEdits'
 *  透传 createSession（G4 补面：HTTP 建 acceptEdits 会话——CLI
 *  --manual 只作用预选会话,无此面 e2e/客户端无法经 HTTP 装配 acceptEdits;其余值含缺省 = full-access 零变化）；
 *  createSession 单点（存在性/目录校验 INVALID_ARG → 400）→ 200 {ok,sessionId} */
export async function handleSessionNew(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const rootRaw = (parsed.body as { root?: unknown } | null)?.root;
  if (typeof rootRaw !== 'string' || rootRaw.length === 0) {
    io.send(res, 400, { error: ROOT_REQUIRED_HINT });
    return;
  }
  let root: string = rootRaw;
  // default 工作区语义(G10 用户裁定 + G14.10 B 方案):root='default' = 非文件类任务与对话的
  // 缺省落点——锚定专用临时目录 <tmp>/sunshinex-default(用户裁定:临时任务的文件不再落仓库);
  // 目录缺场即建,注册表扫描自然纳入
  if (root === DEFAULT_ROOT_LITERAL) {
    root = io.defaultScratchRoot();
    const agentsDoc = path.join(root, 'AGENTS.md');
    if (!fs.existsSync(agentsDoc)) {
      fs.writeFileSync(agentsDoc, '# default\n\nDefault workspace for non-file tasks and conversations.\n', 'utf8');
    }
  }
  const mode = (parsed.body as { mode?: unknown } | null)?.mode;
  // G5 白名单：undefined|'full-access'|'acceptEdits' 之外一律 400 恒定文案（静默放行会让客户端
  //  拿到与预期审批行为不符且无提示的会话）
  if (mode !== undefined && mode !== 'acceptEdits' && mode !== 'full-access') {
    io.send(res, 400, { error: 'invalid mode' });
    return;
  }
  // 工作区隔离(「新会话可选 git worktree 隔离」):worktree=true(自动名 wt-xxxx)
  // 或名字串——建树后以树路径为 root 走既有装配链(CLI --worktree 同一条路径);非 git 目录 400。
  // 树根 <dataDir>/worktrees/<name>,分支 wt-<name>,登记 registry.json(删档连带清理,见 DELETE)
  const wtRaw = (parsed.body as { worktree?: unknown } | null)?.worktree;
  if (wtRaw !== undefined && wtRaw !== true && typeof wtRaw !== 'string') {
    io.send(res, 400, { error: 'worktree must be true or a name' });
    return;
  }
  // 隔离会话签出分支:branch=既有分支直签/不存在按名新建;被其他 worktree
  // 签出 → 409 BRANCH_HELD(GUI 弹「已被签出」引导重选/改名)
  const wtBranchRaw = (parsed.body as { branch?: unknown } | null)?.branch;
  if (wtBranchRaw !== undefined && typeof wtBranchRaw !== 'string') {
    io.send(res, 400, { error: 'branch must be a string' });
    return;
  }
  // sunx 会话三参（sunx P1 Task 4）：kind 仅认 'sunx' 字面（其余值 400——不静默收留,
  // mode 白名单同纪律）;name=自定义会话名（trim 非空,帽 80 与 rename 同口径）;charter=品性原文
  // （原样直存,不 trim——用户自撰物料逐字进冻结层）。name/charter 仅 kind='sunx' 时透传——
  // kind 缺席=standard 路径。
  // 校验置于 worktree 创建之前（mode 白名单同位）——非法入参零副作用（不遗孤儿树）
  const kindRaw = (parsed.body as { kind?: unknown } | null)?.kind;
  if (kindRaw !== undefined && kindRaw !== 'sunx') {
    io.send(res, 400, { error: 'invalid kind' });
    return;
  }
  const nameRaw = (parsed.body as { name?: unknown } | null)?.name;
  if (nameRaw !== undefined && (typeof nameRaw !== 'string' || nameRaw.trim() === '')) {
    io.send(res, 400, { error: 'name must be a non-empty string' });
    return;
  }
  const charterRaw = (parsed.body as { charter?: unknown } | null)?.charter;
  if (charterRaw !== undefined && (typeof charterRaw !== 'string' || charterRaw.trim() === '')) {
    io.send(res, 400, { error: 'charter must be a non-empty string' });
    return;
  }
  // 群组归属（群组规格 §3.2）：只对 sunx 生效；缺省=默认群；未知群 400。校验放在
  // worktree 创建之前（与 mode/kind 同位）——非法入参零副作用，不遗孤儿树。
  const groupIdRaw = (parsed.body as { groupId?: unknown } | null)?.groupId;
  if (groupIdRaw !== undefined && typeof groupIdRaw !== 'string') {
    io.send(res, 400, { error: 'groupId must be a string' });
    return;
  }
  if (groupIdRaw !== undefined && kindRaw !== 'sunx') {
    io.send(res, 400, { error: 'groupId is only valid for sunx' });
    return;
  }
  const groupId = typeof groupIdRaw === 'string' && groupIdRaw.trim() !== '' ? groupIdRaw.trim() : DEFAULT_GROUP_ID;
  if (kindRaw === 'sunx' && groupById(groupId) === undefined) {
    io.send(res, 400, { error: 'group not found' });
    return;
  }
  let wtInfo: { name: string; path: string; branch: string } | undefined;
  if (wtRaw !== undefined) {
    const wt = createWorktree(root, resolveDataDir(root), wtRaw === true ? randomWorktreeName() : (wtRaw as string), {
      ...(typeof wtBranchRaw === 'string' && wtBranchRaw.trim() !== '' ? { branch: wtBranchRaw.trim() } : {}),
    });
    if (!wt.ok) {
      io.send(res, wt.error.code === 'BRANCH_HELD' ? 409 : 400, { error: wt.error.message, code: wt.error.code });
      return;
    }
    root = wt.value.path;
    wtInfo = { name: wt.value.name, path: wt.value.path, branch: wt.value.branch };
  }
  const isSunx = kindRaw === 'sunx';
  const createOpts: CreateSessionOpts = {
    ...(mode === 'acceptEdits' ? { mode: 'acceptEdits' as const } : {}),
    ...(isSunx ? { kind: 'sunx' as const } : {}),
    ...(isSunx && typeof nameRaw === 'string' ? { name: nameRaw.trim().slice(0, 80) } : {}),
    ...(isSunx && typeof charterRaw === 'string' ? { charter: charterRaw } : {}),
    ...(isSunx ? { groupId } : {}),
  };
  // 远程配置面（remote-config-plane 规格 R1）：ssh root 会话创建前预拉配置镜像
  // （configRoot 装配读面）；拉取失败不拦建席（工具面不经镜像,既有镜像原样=已存在内容语义）,
  // staleness 经 pullRemoteConfig 收尾记账 + 建席后一次性 notice 上屏（下方）
  if (isRemoteRoot(root)) {
    await pullRemoteConfig(root).catch(() => undefined);
  }
  const hasOpts = Object.keys(createOpts).length > 0;
  const r = io.createSession(root, hasOpts ? createOpts : undefined);
  if (!r.ok) {
    io.send(res, 400, { error: r.error.message });
    return;
  }
  // 远程配置面 staleness 上屏（R2 新鲜度线检出端,推荐案=会话信息卡徽标+检出一次性 notice,D135⑥）：
  // 末次拉取不完整/失败 → 新会话一次性 notice（检出即报一次,不随会话期重复;持久态徽标走
  // GET /config-mirror-state——数据源 pullRemoteConfig 收尾记账）
  if (isRemoteRoot(root)) {
    const st = remoteMirrorStateOf(root);
    if (st !== undefined && st.state !== 'ok') {
      const session = io.sessions.get(r.value.sessionId);
      if (session !== undefined) {
        const n = st.state === 'unavailable'
          ? userNotice('notice.remote.mirror.unavailable', { reason: st.error })
          : userNotice('notice.remote.mirror.incomplete', { detail: st.warnings.join('; ') });
        session.pump({ type: 'notice', text: n.text, i18n: n.i18n, ts: Date.now() });
      }
    }
  }
  // 首会话落座=项目分组「创建」时机(「创建项目不要自动在项目分组下创建,
  // 只有真正发送第一个会话时才创建」:创建注册面已自动隐藏,此处从隐藏档摘除让侧栏组出现;
  // 摘除幂等——default 草稿锚/worktree 派生 slug 不在隐藏档时零副作用)
  try {
    const slugs = readHiddenSlugs();
    if (slugs.delete(projectSlug(root))) {
      writeJsonAtomic(workspaceHiddenFile(), JSON.stringify([...slugs]));
    }
  } catch {
    // 隐藏档不可读/不可写:分组显隐降级为上次状态,不挡会话创建
  }
  // Sunx 会话创建后即时刷新广播（spec §6.4）：侧栏订阅 config-changed sessions 重拉 Sunx 列表
  if (isSunx) io.broadcastFrame({ kind: 'config-changed', resource: 'sessions', scope: 'global', root: null });
  io.send(res, 200, { ok: true, sessionId: r.value.sessionId, ...(wtInfo !== undefined ? { worktree: wtInfo } : {}) });
}

/** POST /approval/:pid {decision}（G4）：挂起表命中且 kind 对 → resolve + notice 事件帧（经该会话
 *  pump，转录可见）+ 200 {ok:true}；未知 pid / 已决（重复回执）/ kind 不符（ask 挂起错打 approval
 *  端点）统一 404；decision 非法字面 400（ApprovalDecision = 'allow'|'always'|'deny'） */
export async function handleApprovalReply(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, pid: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const decision = (parsed.body as { decision?: unknown } | null)?.decision;
  if (decision !== 'allow' && decision !== 'always' && decision !== 'deny') {
    io.send(res, 400, { error: 'decision must be one of: allow, always, deny' });
    return;
  }
  // P6 §4:回执路由到会话表(命中 false=未知 pid/kind 错配/已回执删除 → 404);notice 入转录在会话面
  if (!io.resolveApproval(pid, decision)) {
    io.send(res, 404, { error: 'unknown pending approval' });
    return;
  }
  io.send(res, 200, { ok: true });
}

/** POST /ask/:pid/reply {answer}（G4）：同构 approval 回执——AskUserAnswer 三态载荷校验（400）→
 *  命中且 kind 对 resolve + notice（`ask <pid> answered`）+ 200；未知/已决/kind 不符 404 */
export async function handleAskReply(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, pid: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const answer = parseAskAnswer((parsed.body as { answer?: unknown } | null)?.answer);
  if (answer === null) {
    io.send(res, 400, { error: 'invalid answer: expected {type:"selected",labels} | {type:"custom",text} | {type:"dismissed"}' });
    return;
  }
  if (!io.resolveAsk(pid, answer)) {
    io.send(res, 404, { error: 'unknown pending ask' });
    return;
  }
  io.send(res, 200, { ok: true });
}

/** POST /plan-approval/:pid {approved,mode?,feedback?}（阶段三 plan-arm,spec §5.1;修订
 *  批准卡三选）：planFlow 裁决回执——沿既有审批路由同形：approved 必布尔（400）、mode 可选且仅
 *  acceptEdits|full-access（400,缺省 acceptEdits 由 plan-flow 兜底）、feedback 可选非空字符串（400;
 *  无 feedback 的 approved:false=放弃本轮,空反馈不 400——GUI 重新计划空框即此形态）;命中且 kind 对
 *  resolve+notice（会话面）+200;未知 pid/已决（重复回执）/kind 错配（plan 卡错打 approval 端点等）
 *  统一 404 */
export async function handlePlanApprovalReply(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, pid: string): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = (parsed.body ?? {}) as { approved?: unknown; mode?: unknown; feedback?: unknown };
  if (typeof body.approved !== 'boolean') {
    io.send(res, 400, { error: 'approved must be a boolean' });
    return;
  }
  if (body.mode !== undefined && body.mode !== 'acceptEdits' && body.mode !== 'full-access') {
    io.send(res, 400, { error: "mode must be 'acceptEdits' or 'full-access' when present" });
    return;
  }
  if (body.feedback !== undefined && (typeof body.feedback !== 'string' || body.feedback.trim().length === 0)) {
    io.send(res, 400, { error: 'feedback must be a non-empty string when present' });
    return;
  }
  const decision = {
    approved: body.approved,
    ...(body.mode === 'acceptEdits' || body.mode === 'full-access' ? { mode: body.mode as 'acceptEdits' | 'full-access' } : {}),
    ...(typeof body.feedback === 'string' ? { feedback: body.feedback } : {}),
  };
  // P6 §4:回执路由到会话表(命中 false=未知 pid/kind 错配/已回执删除 → 404);notice 入转录在会话面
  if (!io.resolvePlanApproval(pid, decision)) {
    io.send(res, 404, { error: 'unknown pending plan approval' });
    return;
  }
  io.send(res, 200, { ok: true });
}

/** POST /session/:id/btw {question}(G14.29 辅助问答,对标 Codex /side /btw):fork 整档旁路
 *  (side 标记,列表滤除)+ 一次性隔离 runtime 跑一轮问答,reply 直接回执——主会话上下文零污染。
 *  超时 180s 兜底;runtime 用完即弃(mcpClose 收口) */
export async function handleSessionBtw(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  if (!validSessionId(id)) return io.send(res, 400, { error: 'invalid session id' });
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const question = (parsed.body as { question?: unknown }).question;
  if (typeof question !== 'string' || question.trim() === '') return io.send(res, 400, { error: 'invalid question' });
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  const srcId = session.attachedJournalId;
  if (srcId === undefined) return io.send(res, 409, { error: 'no journaled session' });
  const dataDir = session.dataDir; // 域绑定寻址（P3 Task 3）：sunx 随域,standard=resolveDataDir 既有推导字节不变
  let forkId: string;
  try {
    const journal = parseJournalFile(path.join(sessionsDir(dataDir), srcId + '.jsonl'));
    forkId = branchFrom(dataDir, srcId, journal.lines.length, 'fork');
  } catch (err) {
    return io.send(res, 500, { error: 'fork failed: ' + String((err as Error).message) });
  }
  writeSessionMeta(dataDir, forkId, { side: true });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FORK_ABORT_TIMEOUT_MS);
  const rt = createKernelRuntime({ root: session.root, model: io.model, onEvent: () => {} });
  try {
    rt.harness.context.appendInstructionLine(question);
    const outcome = await rt.runTask(question, { signal: abort.signal });
    io.send(res, 200, { ok: true, reply: outcome?.reply ?? '', sessionId: forkId });
  } catch (err) {
    io.send(res, 503, { error: err instanceof Error ? err.message : String(err), sessionId: forkId });
  } finally {
    clearTimeout(timer);
    void rt.harness.mcpClose?.().catch(() => undefined);
  }
}

/** 辅助对话下一编号:扫父档名下 side 档取最大 N+1。根修——原为父档 meta sideCount
 *  计数,该键随父会话换档(rewind/fork 产新 journal)丢失=序号重置重名(实测「辅助对话 4/5」与盘上
 *  「辅助对话 1」并存);盘面派生对换档与计数丢失免疫(sideCount 停写,存量档不再读)。
 *  序号落辅助档自身 meta 的显式 sideSeq 数字键(建档时随批写)——标题改文案/多语言不再静默重号 */
export function nextSideSeq(dataDir: string, srcId: string): number {
  let seq = 0;
  try {
    for (const name of fs.readdirSync(sessionsDir(dataDir))) {
      if (!name.endsWith('.meta.json')) continue;
      const m = readSessionMeta(dataDir, name.slice(0, -'.meta.json'.length));
      if (m.side !== true || m.sideOf !== srcId) continue;
      if (typeof m.sideSeq === 'number' && Number.isInteger(m.sideSeq)) {
        seq = Math.max(seq, m.sideSeq);
      }
    }
  } catch {
    /* 目录缺席=首个辅助对话 */
  }
  return seq + 1;
}

/** POST /session/:id/rewind|fork {turn}(G10-C1d):1-based 轮锚点;不可变分档(branchFrom,源档零改动)。
 *  rewind=本会话切到新档(attach 重播种,原时间线保留可 /resume);fork=新会话分叉,源会话不动 */
export async function handleBranch(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string, kind: 'rewind' | 'fork'): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { turn?: unknown; userFromEnd?: unknown; side?: unknown; restoreFiles?: unknown };
  const turn = body.turn;
  const userFromEnd = kind === 'rewind' && typeof body.userFromEnd === 'number' && Number.isInteger(body.userFromEnd) && body.userFromEnd >= 0 ? body.userFromEnd : undefined;
  if (userFromEnd === undefined && (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 1)) return io.send(res, 400, { error: 'invalid turn' });
  const side = body.side === true; // G14.29:辅助会话标记(列表滤除)
  // 同时回退文件(被丢弃段的写改动按 snapshots 行 pre-image 回退);fork 是平行新会话,不动工作区
  const restoreFiles = body.restoreFiles === true && kind === 'rewind';
  const session = io.sessions.get(id);
  if (session === undefined) return io.send(res, 404, { error: 'unknown session' });
  // 「辅助会话=观察主对话当前状态,运行中也能 fork」:side fork 放行——
  // journal 追加写、fork 只读复制已落盘行,与运行中的源会话互不干扰;普通 rewind/fork 仍拦
  if (session.status() === 'running' && !side) return io.send(res, 409, { error: 'session is running' });
  const srcId = session.attachedJournalId;
  if (srcId === undefined) return io.send(res, 409, { error: 'no journaled session' });
  const dataDir = session.dataDir; // 域绑定寻址（P3 Task 3）：sunx 随域,standard=resolveDataDir 既有推导字节不变
  const srcFile = path.join(sessionsDir(dataDir), srcId + '.jsonl');
  const jrnl = parseJournalFile(srcFile);
  let cutLine: number;
  let rewind: RewindCut | undefined;
  if (side) {
    // G14.29 辅助 fork:整档继承(上下文完整),turn 不参与寻址
    cutLine = jrnl.lines.length;
  } else if (kind === 'rewind') {
    rewind = resolveRewindCut(jrnl, userFromEnd !== undefined ? { userFromEnd } : { turn: turn as number });
    if (rewind === undefined) return io.send(res, 400, { error: 'no such turn' });
    cutLine = rewind.cut;
  } else {
    const anchors = listAnchors(jrnl);
    if (anchors[(turn as number) - 1] === undefined) return io.send(res, 400, { error: 'no such turn' });
    // fork=含点击轮整轮(「点哪轮 fork 其上全部」实测修订:旧切点在点击轮
    // 锚点前=点击轮内容不进子档+下轮 user 段行悬挂)
    cutLine = forkIncludeCut(jrnl, anchors, turn as number);
  }
  // 文件回退计划以分支前源档收集(规格 §6.2 同 TUI;切点之后=被丢弃段的写改动)
  const restorePlan = restoreFiles ? collectRestorePlan(srcFile, cutLine + 1) : undefined;
  let newId: string;
  try {
    newId = branchFrom(dataDir, srcId, cutLine, kind, kind === 'rewind' ? { inheritLineage: true } : undefined);
  } catch (err) {
    return io.send(res, 500, { error: 'branch failed: ' + String((err as Error).message) });
  }
  if (kind === 'fork') {
    copySessionStores(dataDir, srcId, newId); // 会话级静态存储随 fork 克隆(账本/团队面/辅助档;attach 收养前落位)
    if (side) {
      // 「辅助对话持久化可见+编号」:辅助档题=辅助对话 N、sideOf 回指父档
      // (重进主会话可列其辅助对话)
      const seq = nextSideSeq(dataDir, srcId);
      writeSessionMeta(dataDir, newId, { side: true, title: `辅助对话 ${seq}`, sideSeq: seq, sideOf: srcId });
      pruneSideForkArchive(dataDir, newId);
    } else {
      // fork 子档题=`Fork of 父显示题`(前缀显性化,递归 fork 自然链名——
      // 父档已带前缀即 Fork of Fork of …)。父显示题经 journalDisplayTitle 单点(meta 题/首条
      // 输入摘要/源 root 名兜底),落 meta 后 /sessions 列表与标题面即显
      writeSessionMeta(dataDir, newId, { title: `Fork of ${journalDisplayTitle(dataDir, srcId, path.basename(session.root))}` });
    }
  } else {
    rewindSessionStores(dataDir, srcId, newId, rewind?.ts); // 静态存储随档迁移+严格裁到回退点(attach 收养前落位)
    // 未题名会话的列表名取自首条输入,回退后沿用;回退到首条之前则无可沿用,留待新输入
    const keptUser = jrnl.events.slice(0, cutLine).some((e) => e.t === 'seg' && e.kind === 'user');
    if (keptUser && readSessionMeta(dataDir, newId).title === undefined) {
      writeSessionMeta(dataDir, newId, { title: journalDisplayTitle(dataDir, srcId, path.basename(session.root)) });
    }
  }
  // rewind 同样挂新会话对象而非原地换档:attach 只支持 idle 新会话(双挂守卫拒绝已有实质档的会话),
  // 板/委派/待办等内存投影按增量折叠,同对象重挂会叠旧态;GUI 按返回的 sessionId 换座,等同 fork。
  // 换座壳域领养（P3 Task 3）：sunx 源会话的分支手术已落域（上方 dataDir=session.dataDir 域外窥）——
  // 新壳传 dataDir=域 领养（不铸新档不注册工作区）+kind='sunx'（fork kind 继承,创建期定形态,
  // attach reCast 守卫对已 sunx 壳天然跳过）+品性原文随 meta.charterText（编辑文跨 fork 存续——
  // 与 attachSunxIn 壳 charter 源同口径）。standard=undefined 既有路径字节不变
  const adoptOpts =
    session.sessionKind === 'sunx'
      ? ((): CreateSessionOpts => {
          const srcCharter = readSessionMeta(dataDir, srcId).charterText;
          // 子档出生 meta 补全：root/kind 随档落 meta——重启 attachSunxIn
          // 重开链读 meta.root 铸壳根（缺席=400 'root missing' 死态）、/sunx/sessions 行 root 非空
          // （GUI 分组键）；kind='sunx' 形态标注。charterText 源档有则随迁（编辑文跨 fork 存续——
          // 与换座壳 charter 同源）。writeSessionMeta 合并语义:fork 题名/side 标记照旧叠加
          writeSessionMeta(dataDir, newId, {
            root: session.root,
            kind: 'sunx',
            ...(srcCharter !== undefined ? { charterText: srcCharter } : {}),
          });
          return { kind: 'sunx', dataDir, ...(srcCharter !== undefined ? { charter: srcCharter } : {}) };
        })()
      : undefined;
  const created = io.createSession(session.root, adoptOpts);
  if (!created.ok) return io.send(res, 500, { error: created.error.message });
  const ar = io.attach(created.value.sessionId, newId);
  if (!ar.ok) return io.send(res, 500, { error: ar.error.message });
  if (rewind === undefined) return io.send(res, 200, { ok: true, sessionId: created.value.sessionId, turn });
  stopAfterCutoff(session, rewind.ts); // 回退点后启动的运行中进程属旧会话对象(裁掉记录即不可见),一并停掉
  writeSessionMeta(dataDir, srcId, { rewoundTo: newId });
  repointPin(srcId, newId);
  let restore: { restored: string[]; removed: string[]; skipped: string[] } | undefined;
  if (restorePlan !== undefined) {
    restore = applyRestorePlan(session.root, restorePlan, path.join(sessionsDir(dataDir), '_blobs'));
    const { restored, removed, skipped } = restore;
    // §14 daemon 回执恒英文单语（入档写链）：结构化 sidecar 随行（P2 BatchA）,中文面由显示层按词库渲染
    const n = userNotice('notice.rewind.files', { restored: restored.length, removed: removed.length, skipped: skipped.length });
    io.sessions.get(created.value.sessionId)?.pump({ type: 'notice', text: n.text, i18n: n.i18n, ts: Date.now() });
  }
  io.send(res, 200, {
    ok: true,
    sessionId: created.value.sessionId,
    journalId: newId,
    text: rewind.text,
    ...(rewind.ts !== undefined ? { atTs: rewind.ts } : {}),
    ...(restore !== undefined ? { restore } : {}),
  });
}
