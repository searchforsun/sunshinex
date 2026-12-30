import * as http from 'node:http';
import type { SessionEvent, ExternalSessionOptions } from '../types';
import { unknownExternalAgentMessage, type ExternalAgentRunner } from '../harness/external-agents/runner';
import { parseSessionOptions } from '../config/external-agents';
import { externalRunDeadlineAt } from '../config/termination-config';

/** GET/POST /session/:id/external-sessions* 处理器（external-acp P3–P5 Task 5；external_control 工具
 *  同族——runner 触点收敛 io，daemon 薄委托组装当帧触点）：列表直通 runner.listSessions()；op 端点
 *  开箱（open）/续跑（prompt）/控制（status/set/cancel/close/reopen）。错误映射：未知会话 404；
 *  参数校验与 runner INVALID_* 域归 400（客户端参数错）；EXTERNAL 域归 409（agent 侧失败，冲突语义）；
 *  其余异常上抛由 dispatch 兜 500。run 续跑为 fire-and-forget（void 不 await、Result 丢弃）——轮事件
 *  经 io.pump 进会话泵，本阶段错误不落任何可见面（.catch 仅防 unhandled rejection，非吞错面）。 */

export interface ExternalSessionsHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  readJson(req: http.IncomingMessage, cap?: number): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  /** 会话寻址 + runner 取面：未知会话 undefined（handler 404） */
  sessionExternalRunner(sessionId: string): ExternalAgentRunner | undefined;
  /** 会话事件泵（open/prompt fire-and-forget 轮的 onEvent 出口） */
  pump(sessionId: string, e: SessionEvent): void;
}

/** control 族闭集（runner.control action 联合的端点入口面） */
const CONTROL_ACTIONS = new Set(['status', 'set', 'cancel', 'close', 'reopen']);

interface ExternalOpBody {
  action?: unknown;
  key?: unknown;
  specId?: unknown;
  prompt?: unknown;
  cwd?: unknown;
  sessionOptions?: unknown;
  set?: unknown;
  approval?: unknown;
  timeoutMs?: unknown;
}

/** 可选 timeoutMs 解析（open/prompt 动态轮次墙钟上限）：正数毫秒；缺席=undefined；非法形状失败 */
function optionalTimeoutMs(raw: unknown): { ok: true; value?: number } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return { ok: false };
  return { ok: true, value: Math.floor(raw) };
}

/** runner Result 失败变体的结构面（sendRunnerError 只消费 code/message） */
interface RunnerFailure {
  ok: false;
  error: { code: string; message: string };
}

/** GET /session/:id/external-sessions：runner.listSessions() 直通 */
export async function handleExternalSessionsList(io: ExternalSessionsHandlerIo, res: http.ServerResponse, sessionId: string): Promise<void> {
  const runner = io.sessionExternalRunner(sessionId);
  if (runner === undefined) return io.send(res, 404, { error: 'unknown session' });
  io.send(res, 200, { sessions: await runner.listSessions() });
}

/** POST /session/:id/external-sessions/op：body { action, key?, specId?, prompt?, cwd?, sessionOptions?, set?, approval?, timeoutMs? } */
export async function handleExternalSessionsOp(io: ExternalSessionsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, sessionId: string): Promise<void> {
  const runner = io.sessionExternalRunner(sessionId);
  if (runner === undefined) return io.send(res, 404, { error: 'unknown session' });
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = (parsed.body ?? {}) as ExternalOpBody;
  const action = body.action;
  if (action === 'open') return openExternalSession(io, res, sessionId, runner, body);
  if (action === 'prompt') return promptExternalSession(io, res, sessionId, runner, body);
  if (typeof action === 'string' && CONTROL_ACTIONS.has(action)) return controlExternalSession(io, res, runner, body, action);
  io.send(res, 400, { error: `unknown action: ${String(action)}` });
}

/** open：specId 必填且经 runner.resolve 实时决议（未决议 400，文案单点 unknownExternalAgentMessage）→
 *  label = ext-<specId>-<n>（n=同前缀既有键数+1，listSessions 键扫描）→ openSession（pinned:false，
 *  cwd/sessionOptions 在场才落键）；prompt 非空再 fire-and-forget run（同 label 命中刚开会话续轮）。
 *  200 体=openSession view。 */
async function openExternalSession(io: ExternalSessionsHandlerIo, res: http.ServerResponse, sessionId: string, runner: ExternalAgentRunner, body: ExternalOpBody): Promise<void> {
  const specId = typeof body.specId === 'string' ? body.specId : '';
  if (specId.length === 0) return io.send(res, 400, { error: 'specId must be a non-empty string' });
  if (body.cwd !== undefined && body.cwd !== null && typeof body.cwd !== 'string') {
    return io.send(res, 400, { error: 'cwd must be a string' });
  }
  const parsedOpts = parseSessionOptions(body.sessionOptions);
  if (!parsedOpts.ok) return io.send(res, 400, { error: parsedOpts.message });
  const timeout = optionalTimeoutMs(body.timeoutMs);
  if (!timeout.ok) return io.send(res, 400, { error: 'timeoutMs must be a positive number (milliseconds)' });
  if (runner.resolve(specId) === undefined) {
    return io.send(res, 400, { error: unknownExternalAgentMessage(specId, runner.enabledIds()) });
  }
  const cwd = typeof body.cwd === 'string' && body.cwd.length > 0 ? body.cwd : undefined;
  const prompt = typeof body.prompt === 'string' && body.prompt.length > 0 ? body.prompt : undefined;
  const views = await runner.listSessions();
  const n = views.filter((v) => v.key.startsWith(`ext-${specId}-`)).length + 1;
  const label = `ext-${specId}-${n}`;
  const r = await runner.openSession({
    id: specId,
    label,
    ...(cwd !== undefined ? { cwd } : {}),
    ...(parsedOpts.value !== undefined ? { sessionOptions: parsedOpts.value } : {}),
    pinned: false,
  });
  if (!r.ok) return sendRunnerError(io, res, r);
  if (prompt !== undefined) startExternalRun(io, sessionId, runner, { id: specId, label, prompt, ...(timeout.value !== undefined ? { timeoutMs: timeout.value } : {}) });
  io.send(res, 200, r.value);
}

/** prompt：{key, prompt} 均必填 → listSessions 键扫描取 specId（未命中 404——键即会话存在性判据）→
 *  fire-and-forget run（label=key 命中既有会话续轮）。200 体={started, key}。 */
async function promptExternalSession(io: ExternalSessionsHandlerIo, res: http.ServerResponse, sessionId: string, runner: ExternalAgentRunner, body: ExternalOpBody): Promise<void> {
  const key = typeof body.key === 'string' ? body.key : '';
  if (key.length === 0) return io.send(res, 400, { error: 'key must be a non-empty string' });
  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  if (prompt.length === 0) return io.send(res, 400, { error: 'prompt must be a non-empty string' });
  const timeout = optionalTimeoutMs(body.timeoutMs);
  if (!timeout.ok) return io.send(res, 400, { error: 'timeoutMs must be a positive number (milliseconds)' });
  const found = (await runner.listSessions()).find((v) => v.key === key);
  if (found === undefined) return io.send(res, 404, { error: `unknown external session "${key}"` });
  startExternalRun(io, sessionId, runner, { id: found.specId, label: key, prompt, ...(timeout.value !== undefined ? { timeoutMs: timeout.value } : {}) });
  io.send(res, 200, { started: true, key });
}

/** control 族：key 必填 → approval 闭集校验 → set 走 parseSessionOptions 同源解析（open 同一单点）→
 *  runner.control 直通。200 体=view。 */
async function controlExternalSession(io: ExternalSessionsHandlerIo, res: http.ServerResponse, runner: ExternalAgentRunner, body: ExternalOpBody, action: string): Promise<void> {
  const key = typeof body.key === 'string' ? body.key : '';
  if (key.length === 0) return io.send(res, 400, { error: 'key must be a non-empty string' });
  let approval: 'ask' | 'deny' | 'allow' | undefined;
  if (body.approval !== undefined && body.approval !== null) {
    if (body.approval !== 'ask' && body.approval !== 'deny' && body.approval !== 'allow') {
      return io.send(res, 400, { error: 'approval must be "ask" | "deny" | "allow"' });
    }
    approval = body.approval;
  }
  let set: ExternalSessionOptions | undefined;
  if (action === 'set') {
    const parsed = parseSessionOptions(body.set);
    if (!parsed.ok) return io.send(res, 400, { error: parsed.message });
    set = parsed.value;
  }
  const r = await runner.control({
    target: key,
    action: action as 'status' | 'set' | 'cancel' | 'close' | 'reopen',
    ...(set !== undefined ? { set } : {}),
    ...(approval !== undefined ? { approval } : {}),
  });
  if (!r.ok) return sendRunnerError(io, res, r);
  io.send(res, 200, r.value);
}

/** fire-and-forget 续跑轮（open/prompt 共用）：deadline 由显式 timeoutMs（动态入参）或
 *  SUNSHINEX_EXTERNAL_DEADLINE_MS / 30min 缺省给出，轮事件经 io.pump 进会话泵；不 await、Result
 *  丢弃——本阶段错误不落可见面（spec P4 边界），.catch 防 unhandled rejection（runner.run 契约走
 *  Result 域，此闸只兜内部意外）。 */
function startExternalRun(io: ExternalSessionsHandlerIo, sessionId: string, runner: ExternalAgentRunner, req: { id: string; label: string; prompt: string; timeoutMs?: number }): void {
  void runner.run({
    id: req.id,
    label: req.label,
    prompt: req.prompt,
    deadlineAt: externalRunDeadlineAt(req.timeoutMs, undefined),
    onEvent: (e) => io.pump(sessionId, e),
  }).catch(() => undefined);
}

/** runner 失败映射：EXTERNAL 域=agent 侧失败 409；INVALID_* 校验域=客户端参数错 400 */
function sendRunnerError(io: ExternalSessionsHandlerIo, res: http.ServerResponse, r: RunnerFailure): void {
  if (r.error.code === 'EXTERNAL') io.send(res, 409, { error: r.error.message });
  else io.send(res, 400, { error: r.error.message });
}
