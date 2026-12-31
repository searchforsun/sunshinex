import { randomUuid } from '../ids';
import type { SurfaceCallResult, SurfaceCallSeam } from '../types';

export type SurfaceRpcResult = SurfaceCallResult;
export type { SurfaceCallSeam };

export const DEFAULT_SURFACE_RPC_TIMEOUT_MS = 30_000;

export interface SurfaceRpcCallFunction {
  '@call': string;
  catalogId?: string;
  args: Record<string, unknown>;
}

export interface SurfaceRpcFrame {
  kind: 'surface-rpc';
  requestId: string;
  sessionId: string;
  surfaceId: string;
  callFunction: {
    '@call': string;
    catalogId?: string;
    args: Record<string, unknown>;
  };
  timeoutMs: number;
}

/** SURFACE_RPC_TIMEOUT_MS 环境槽：正值毫秒；缺席/非法回落 30s。 */
export function surfaceRpcTimeoutMs(): number {
  const raw = process.env.SURFACE_RPC_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_SURFACE_RPC_TIMEOUT_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_SURFACE_RPC_TIMEOUT_MS;
}

/** 校验 GUI 回执闭集形状：`{ok:true,value}` or `{ok:false,error:{code,message}}`。 */
export function parseSurfaceRpcReceipt(raw: unknown): SurfaceRpcResult | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.ok === true) {
    if (!hasOnlyKeys(obj, new Set(['ok', 'value']))) return null;
    if (!('value' in obj)) return null;
    return { ok: true, value: obj.value };
  }
  if (obj.ok === false) {
    if (!hasOnlyKeys(obj, new Set(['ok', 'error']))) return null;
    if (typeof obj.error !== 'object' || obj.error === null || Array.isArray(obj.error)) return null;
    const err = obj.error as Record<string, unknown>;
    if (!hasOnlyKeys(err, new Set(['code', 'message']))) return null;
    if (typeof err.code !== 'string' || err.code === '' || typeof err.message !== 'string') return null;
    return { ok: false, error: { code: err.code, message: err.message } };
  }
  return null;
}

function hasOnlyKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(record).every((k) => allowed.has(k));
}

interface PendingCall {
  sessionId: string;
  resolve: (result: SurfaceRpcResult) => void;
  timer: NodeJS.Timeout;
}

export interface SurfaceRpcBrokerOptions {
  /** 向 focusSet 含目标会话的 GUI 连接发送 RPC 帧；返回投递连接数（0=无聚焦连接） */
  sendToFocus(sessionId: string, frame: SurfaceRpcFrame): number;
  timeoutMs?: () => number;
  randomId?: () => string;
}

/** daemon 侧 agent→renderer 同步 RPC 代理：分配 requestId、下发 WS 帧、挂起等待 HTTP 回执与超时/断连收口。 */
export class SurfaceRpcBroker {
  private readonly pending = new Map<string, PendingCall>();
  private readonly settled = new Set<string>();
  private readonly timeoutMs: () => number;
  private readonly randomId: () => string;

  constructor(private readonly opts: SurfaceRpcBrokerOptions) {
    this.timeoutMs = opts.timeoutMs ?? surfaceRpcTimeoutMs;
    this.randomId = opts.randomId ?? randomUuid;
  }

  callRendererFunction(
    sessionId: string,
    surfaceId: string,
    callFunction: string,
    catalogId: string | undefined,
    args: Record<string, unknown>,
  ): Promise<SurfaceRpcResult> {
    const timeout = this.timeoutMs();
    const requestId = this.randomId();
    const frame: SurfaceRpcFrame = {
      kind: 'surface-rpc',
      requestId,
      sessionId,
      surfaceId,
      callFunction: { '@call': callFunction, ...(catalogId !== undefined ? { catalogId } : {}), args },
      timeoutMs: timeout,
    };
    return new Promise<SurfaceRpcResult>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(requestId)) return;
        resolve({ ok: false, error: { code: 'SURFACE_RPC_TIMEOUT', message: `Renderer function '${callFunction}' timed out after ${timeout} ms` } });
      }, timeout);
      timer.unref?.();
      this.pending.set(requestId, { sessionId, resolve, timer });
      const sent = this.opts.sendToFocus(sessionId, frame);
      if (sent === 0) {
        this.pending.delete(requestId);
        clearTimeout(timer);
        resolve({ ok: false, error: { code: 'SURFACE_UNAVAILABLE', message: `No GUI surface host is focused on session ${sessionId}` } });
      }
    });
  }

  /** HTTP 回执入口：非法 400；未知/过期 404；重复 409；成功 200 并兑现挂起 promise。 */
  settle(sessionId: string, requestId: string, rawBody: unknown): { status: number; body: object } {
    const receipt = parseSurfaceRpcReceipt(rawBody);
    if (receipt === null) return { status: 400, body: { error: 'INVALID_ARG: malformed surface-rpc receipt' } };
    const pending = this.pending.get(requestId);
    if (pending === undefined) {
      if (this.settled.has(requestId)) return { status: 409, body: { error: 'duplicate surface-rpc receipt' } };
      return { status: 404, body: { error: 'unknown or expired surface-rpc requestId' } };
    }
    if (pending.sessionId !== sessionId) return { status: 404, body: { error: 'unknown surface-rpc requestId for this session' } };
    this.pending.delete(requestId);
    clearTimeout(pending.timer);
    this.rememberSettled(requestId);
    pending.resolve(receipt);
    return { status: 200, body: { ok: true } };
  }

  rejectSession(sessionId: string, code: string, message: string): void {
    for (const [requestId, pending] of [...this.pending.entries()]) {
      if (pending.sessionId !== sessionId) continue;
      this.pending.delete(requestId);
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: { code, message } });
    }
  }

  rejectSessions(sessionIds: Iterable<string>, code: string, message: string): void {
    for (const sessionId of sessionIds) this.rejectSession(sessionId, code, message);
  }

  pendingCount(): number {
    return this.pending.size;
  }

  dispose(): void {
    for (const [, pending] of [...this.pending.entries()]) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: { code: 'SURFACE_RPC_DISCONNECTED', message: 'Daemon is shutting down' } });
    }
    this.pending.clear();
  }

  private rememberSettled(requestId: string): void {
    this.settled.add(requestId);
    if (this.settled.size > 2000) {
      const oldest = this.settled.values().next().value;
      if (oldest !== undefined) this.settled.delete(oldest);
    }
  }
}
