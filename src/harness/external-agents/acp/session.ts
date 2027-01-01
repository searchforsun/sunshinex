/** ExternalSession：一个外部 ACP 进程 + 一个 sessionId 的状态机与生命周期。
 *  start: initialize（能力快照）→ session/new（或 resumeSessionId 时的 load/resume）→ 建 catalog →
 *    档案默认值（spec model/mode/config）configure（失败回 dead 并清理进程）；
 *  prompt: 一次 session/prompt，累计 agent_message_chunk 为 reply，事件经 translateUpdate 转发；
 *    stopReason=cancelled → ABORTED；空 reply → EXTERNAL；deadline 硬杀；abort → cancel() 宽限→close；
 *  cancel: notify session/cancel，等当前 turn 收束（cancelGraceMs 宽限，超时 close/kill）；
 *  close: session/close（能力声明时）→ shutdown 连接 → killBackground，结算 settle 并出 notice；
 *  configure: mode/model/config 目录校验后 set_mode/set_config_option（无 model 类目探测 set_model），响应刷新 catalog；
 *  reopen: dead 会话按 capabilities 走 session/load 或 session/resume 重开新进程。 */
import type {
  AgentCapabilities,
  CreateElicitationRequest,
  CreateElicitationResponse,
  InitializeResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate,
  StopReason,
} from '@agentclientprotocol/sdk';
import { expandExternalAgentEnv, type ExternalAgentSpec } from '../../../config/external-agents';
import { externalCancelGraceMsEnv } from '../../../config/termination-config';
import { fail, ok, type Result } from '../../../result';
import { userNotice } from '../../../i18n';
import type { AskUserSeam, ExternalSessionOptions, SessionEvent, ToolBackend } from '../../../types';
import { handleElicitation, decidePermission, type ApprovalPolicy } from './ask';
import { buildClientCapabilities, openAcpConnection, type AcpConnectionHandle } from './connection';
import { applyCatalogUpdate, catalogFromNewSession, emptyCatalog, normalizeConfigOptions, translateUpdate, type AcpSessionCatalog } from './updates';

export type SessionState = 'starting' | 'ready' | 'turn' | 'cancelling' | 'closing' | 'dead';

export interface ExternalSessionInit {
  key: string;
  spec: ExternalAgentSpec;
  cwd: string;
  sandbox: ToolBackend;
  ask?: AskUserSeam;
  onEvent?: (e: SessionEvent) => void;
  approval?: ApprovalPolicy;
  resumeSessionId?: string;
  settle?: (cwd: string) => string | undefined;
  cancelGraceMs?: number;
}

export interface PromptOptions {
  deadlineAt: number;
  signal?: AbortSignal;
  /** 事件 payload.subagent 标签（缺省=会话 key；显式 resume 到其他 spawn label 时随当前轮标签） */
  label?: string;
}

export interface PromptResult {
  reply: string;
  tokens: number;
  stopReason: StopReason;
}

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

function formatValues(values: string[]): string {
  const shown = values.slice(0, 20).join(', ');
  return values.length > 20 ? `${shown}…` : shown;
}

export class ExternalSession {
  readonly key: string;
  readonly specId: string;
  state: SessionState = 'dead';
  sessionId: string | undefined;
  capabilities: AgentCapabilities | undefined;
  catalog: AcpSessionCatalog = emptyCatalog();
  approval: ApprovalPolicy;
  lastActivityAt: number;
  readonly startedAt: number;
  cwd: string;
  pinned = false;
  worktreeKept: string | undefined;

  private readonly spec: ExternalAgentSpec;
  private readonly sandbox: ToolBackend;
  private readonly ask: AskUserSeam | undefined;
  private onEvent: ((e: SessionEvent) => void) | undefined;
  private readonly settleFn: ((cwd: string) => string | undefined) | undefined;
  private settled = false;
  private readonly cancelGraceMs: number;
  private conn: AcpConnectionHandle | undefined;
  private exitCode: number | undefined;
  private exitedWait: Promise<number> | undefined;
  private resumeId: string | undefined;
  private turnReply = '';
  private turnLabel: string;
  private turnDoneWait: Promise<void> | undefined;
  private cancelRequested = false;
  private pendingAskAborts = new Set<() => void>();
  private closePromise: Promise<void> | undefined;

  constructor(init: ExternalSessionInit) {
    this.key = init.key;
    this.specId = init.spec.id;
    this.spec = init.spec;
    this.cwd = init.cwd;
    this.sandbox = init.sandbox;
    this.ask = init.ask;
    this.onEvent = init.onEvent;
    this.approval = init.approval ?? init.spec.approval ?? 'ask';
    this.settleFn = init.settle;
    this.cancelGraceMs = init.cancelGraceMs ?? externalCancelGraceMsEnv();
    this.resumeId = init.resumeSessionId;
    this.startedAt = Date.now();
    this.lastActivityAt = this.startedAt;
    this.turnLabel = this.key;
  }

  setApproval(policy: ApprovalPolicy): void {
    this.approval = policy;
  }

  setOnEvent(sink: ((e: SessionEvent) => void) | undefined): void {
    this.onEvent = sink;
  }

  private emit(e: SessionEvent): void {
    this.onEvent?.(e);
  }

  private unavailable(detail: string): Result<never> {
    return fail('EXTERNAL', `external agent "${this.spec.id}" unavailable: ${detail}${this.spec.loginHint !== undefined ? `; ${this.spec.loginHint}` : ''}`);
  }

  async start(): Promise<Result<void>> {
    if (this.state === 'ready' || this.state === 'turn') return ok(undefined);
    if (this.state === 'starting' || this.state === 'closing') {
      return fail('INVALID_STATE', `session "${this.key}" is ${this.state}`);
    }
    this.state = 'starting';
    this.exitCode = undefined;
    const opened = await openAcpConnection({
      command: this.spec.command,
      args: this.spec.args,
      cwd: this.cwd,
      ...(this.spec.env !== undefined && Object.keys(this.spec.env).length > 0 ? { env: expandExternalAgentEnv(this.spec.env) } : {}),
      sandbox: this.sandbox,
      handlers: {
        onUpdate: (sessionId, update) => this.handleUpdate(sessionId, update),
        onPermission: (req) => this.handlePermission(req),
        onElicitation: (req) => this.handleElicitation(req),
        onElicitationComplete: (id) => {
          const n = userNotice('acp.elicitation.completed', { id });
          this.emit({ type: 'notice', text: n.text, i18n: n.i18n, payload: { subagent: this.key, elicitationId: id }, ts: Date.now() });
        },
      },
    });
    if (!opened.ok) {
      this.state = 'dead';
      if (opened.error.code === 'NOT_SUPPORTED') return opened;
      return this.unavailable(opened.error.message);
    }
    const conn = opened.value;
    this.conn = conn;
    this.exitedWait = conn.exited;
    void conn.exited.then((code) => {
      this.exitCode = code;
      if (this.conn === conn) this.handleProcessExit(code);
    });
    let init: InitializeResponse;
    try {
      init = await conn.agent.request('initialize', { protocolVersion: 1, clientCapabilities: buildClientCapabilities() });
    } catch (e) {
      await this.cleanupFailedStart();
      return fail('EXTERNAL', `external agent "${this.spec.id}" initialize failed: ${errorText(e)}`);
    }
    this.capabilities = init.agentCapabilities;
    const resumeId = this.resumeId;
    try {
      if (resumeId !== undefined) {
        const loaded = await this.reopenExisting(resumeId);
        if (!loaded.ok) {
          await this.cleanupFailedStart();
          return loaded;
        }
        this.sessionId = resumeId;
      } else {
        const created = await conn.agent.request('session/new', { cwd: this.cwd, mcpServers: [] });
        if (typeof created.sessionId !== 'string' || created.sessionId === '') {
          await this.cleanupFailedStart();
          return fail('EXTERNAL', `external agent "${this.spec.id}" session/new returned no sessionId`);
        }
        this.sessionId = created.sessionId;
        this.catalog = catalogFromNewSession(created);
      }
    } catch (e) {
      await this.cleanupFailedStart();
      return fail('EXTERNAL', `external agent "${this.spec.id}" session/new failed: ${errorText(e)}`);
    }
    this.resumeId = undefined;
    this.state = 'ready';
    this.lastActivityAt = Date.now();
    // 档案默认值建会话即 configure（mode 先于 model/config——mode 翻转可能改变可用目录）；
    // 失败（目录校验 INVALID_ARG / agent 报错）按 start 失败收口：回 dead 并清理进程
    const defaults = this.profileDefaults();
    if (defaults !== undefined) {
      const configured = await this.configure(defaults);
      if (!configured.ok) {
        await this.cleanupFailedStart();
        return configured;
      }
    }
    return ok(undefined);
  }

  /** 档案会话默认档位取面（spec 三键 → configure 入参；全缺席=undefined 跳过 configure） */
  private profileDefaults(): ExternalSessionOptions | undefined {
    const out: ExternalSessionOptions = {};
    if (this.spec.model !== undefined) out.model = this.spec.model;
    if (this.spec.mode !== undefined) out.mode = this.spec.mode;
    if (this.spec.config !== undefined && Object.keys(this.spec.config).length > 0) out.config = { ...this.spec.config };
    return Object.keys(out).length > 0 ? out : undefined;
  }

  /** resumeSessionId 建连后的 load/resume 分派（capability 判据见 canResume） */
  private async reopenExisting(sessionId: string): Promise<Result<void>> {
    const conn = this.conn;
    if (conn === undefined) return fail('INVALID_STATE', `session "${this.key}" has no connection`);
    const caps = this.capabilities;
    if (caps?.loadSession === true) {
      const res = await conn.agent.request('session/load', { sessionId, cwd: this.cwd, mcpServers: [] });
      this.catalog = catalogFromNewSession(res);
      return ok(undefined);
    }
    const resumeCap = caps?.sessionCapabilities?.resume;
    if (resumeCap !== undefined && resumeCap !== null) {
      const res = await conn.agent.request('session/resume', { sessionId, cwd: this.cwd });
      this.catalog = catalogFromNewSession(res);
      return ok(undefined);
    }
    return fail('INVALID_ARG', 'this external agent does not support resume');
  }

  private async cleanupFailedStart(): Promise<void> {
    const conn = this.conn;
    this.conn = undefined;
    this.state = 'dead';
    this.cancelPendingAsks();
    if (conn !== undefined) {
      await conn.shutdown();
      try {
        this.sandbox.killBackground?.(conn.pid);
      } catch { /* ESRCH */ }
    }
    this.settleOnce();
  }

  private handleProcessExit(code: number): void {
    if (this.state === 'closing' || this.state === 'dead') return;
    this.cancelPendingAsks();
    this.state = 'dead';
    this.lastActivityAt = Date.now();
    const n = userNotice('acp.session.exited', { id: this.spec.id, code });
    this.emit({
      type: 'notice',
      text: n.text,
      i18n: n.i18n,
      payload: { subagent: this.key, kind: 'session-exit' },
      ts: Date.now(),
    });
  }

  async prompt(text: string, opts: PromptOptions): Promise<Result<PromptResult>> {
    if (this.state !== 'ready' || this.conn === undefined || this.sessionId === undefined) {
      return fail('INVALID_STATE', `session "${this.key}" is ${this.state}, not ready for a prompt`);
    }
    const conn = this.conn;
    const sessionId = this.sessionId;
    const label = opts.label ?? this.key;
    // 赋值断言回 union 全宽：turn 期间 state 可被并发 cancel()/close() 改写为 cancelling/closing，
    // 若按 'turn' 字面量落账，TS 属性收窄会把后续 'closing' 比较误判为不可达（TS2367）
    this.state = 'turn' as SessionState;
    this.cancelRequested = false;
    this.turnReply = '';
    this.turnLabel = label;
    this.lastActivityAt = Date.now();
    let resolveTurn: () => void = () => {};
    this.turnDoneWait = new Promise<void>((res) => { resolveTurn = res; });
    let aborted = false;
    const onAbort = (): void => {
      aborted = true;
      void this.cancel();
    };
    if (opts.signal !== undefined) {
      opts.signal.addEventListener('abort', onAbort, { once: true });
      if (opts.signal.aborted) onAbort();
    }
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    const deadlinePromise = new Promise<'timeout'>((res) => {
      deadlineTimer = setTimeout(() => res('timeout'), Math.max(0, opts.deadlineAt - Date.now()));
      deadlineTimer.unref?.();
    });
    const exited = this.exitedWait ?? Promise.resolve(this.exitCode ?? -1);
    try {
      const request = conn.agent
        .request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
        .then((r) => ({ kind: 'response' as const, r }), (e: unknown) => ({ kind: 'error' as const, e }));
      const raced = await Promise.race([
        request,
        exited.then((code) => ({ kind: 'exit' as const, code })),
        deadlinePromise.then(() => ({ kind: 'timeout' as const })),
      ]);
      if (raced.kind === 'timeout') {
        this.killProcess();
        return fail('EXTERNAL', `external agent "${this.spec.id}" timed out`);
      }
      if (raced.kind === 'exit') {
        if (aborted || this.cancelRequested || this.state === 'closing') {
          return fail('ABORTED', `external agent "${this.spec.id}" aborted`);
        }
        return fail(
          'EXTERNAL',
          raced.code !== 0
            ? `external agent "${this.spec.id}" failed (exit ${raced.code})`
            : `external agent "${this.spec.id}" exited before completion`,
        );
      }
      if (raced.kind === 'error') {
        if (aborted || this.cancelRequested || this.state === 'closing') {
          return fail('ABORTED', `external agent "${this.spec.id}" aborted`);
        }
        if (this.exitCode !== undefined) {
          return fail(
            'EXTERNAL',
            this.exitCode !== 0
              ? `external agent "${this.spec.id}" failed (exit ${this.exitCode})`
              : `external agent "${this.spec.id}" exited before completion`,
          );
        }
        return fail('EXTERNAL', `external agent "${this.spec.id}" session/prompt failed: ${errorText(raced.e)}`);
      }
      const stopReason = raced.r.stopReason;
      if (stopReason === 'cancelled') {
        return fail('ABORTED', `external agent "${this.spec.id}" aborted`);
      }
      if (this.turnReply === '') {
        return fail('EXTERNAL', `external agent "${this.spec.id}" finished without a reply`);
      }
      return ok({ reply: this.turnReply, tokens: 0, stopReason });
    } finally {
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
      if (opts.signal !== undefined) opts.signal.removeEventListener('abort', onAbort);
      this.turnReply = '';
      this.turnLabel = this.key;
      resolveTurn();
      this.turnDoneWait = undefined;
      this.cancelPendingAsks();
      if (this.state === 'turn' || this.state === 'cancelling') {
        this.state = this.conn !== undefined && this.exitCode === undefined ? 'ready' : 'dead';
        this.lastActivityAt = Date.now();
      }
    }
  }

  async cancel(): Promise<void> {
    if (this.state !== 'turn') return;
    this.state = 'cancelling';
    this.cancelRequested = true;
    this.cancelPendingAsks();
    const agent = this.conn?.agent;
    const sessionId = this.sessionId;
    if (agent === undefined || sessionId === undefined) {
      this.state = 'dead';
      return;
    }
    try {
      await agent.notify('session/cancel', { sessionId });
    } catch { /* best effort */ }
    const done = this.turnDoneWait;
    if (done === undefined) {
      this.state = 'ready';
      return;
    }
    const grace = new Promise<'timeout'>((res) => {
      const t = setTimeout(() => res('timeout'), this.cancelGraceMs);
      t.unref?.();
    });
    const winner = await Promise.race([done.then(() => 'done' as const), grace]);
    if (winner === 'timeout' && this.state === 'cancelling') {
      await this.close();
    }
  }

  private killProcess(): void {
    const conn = this.conn;
    if (conn !== undefined) {
      try {
        this.sandbox.killBackground?.(conn.pid);
      } catch { /* ESRCH */ }
    }
    this.state = 'dead';
    this.lastActivityAt = Date.now();
  }

  async configure(patch: ExternalSessionOptions): Promise<Result<AcpSessionCatalog>> {
    if (this.state !== 'ready' && this.state !== 'turn') {
      return fail('INVALID_STATE', `session "${this.key}" is ${this.state}`);
    }
    const agent = this.conn?.agent;
    const sessionId = this.sessionId;
    if (agent === undefined || sessionId === undefined) {
      return fail('INVALID_STATE', `session "${this.key}" is not connected`);
    }
    try {
      if (patch.mode !== undefined) {
        const modes = this.catalog.modes;
        if (modes === undefined) return fail('INVALID_ARG', 'this external agent does not advertise session modes');
        if (!modes.availableModes.some((m) => m.id === patch.mode)) {
          return fail('INVALID_ARG', `mode "${patch.mode}" is not available; available: ${modes.availableModes.map((m) => m.id).join(', ')}`);
        }
        await agent.request('session/set_mode', { sessionId, modeId: patch.mode });
        this.catalog = { ...this.catalog, modes: { ...modes, currentModeId: patch.mode } };
      }
      if (patch.model !== undefined) {
        const modelOpt = this.catalog.configOptions.find((o) => o.category === 'model');
        if (modelOpt !== undefined) {
          if (modelOpt.type !== 'select' || modelOpt.options === undefined) {
            return fail('INVALID_ARG', 'model configuration is not selectable for this external agent');
          }
          if (!modelOpt.options.some((o) => o.value === patch.model)) {
            return fail('INVALID_ARG', `model "${patch.model}" is not available; available: ${formatValues(modelOpt.options.map((o) => o.value))}`);
          }
          const res = await agent.request('session/set_config_option', { sessionId, configId: modelOpt.id, value: patch.model });
          this.applyConfigOptions(res);
        } else {
          try {
            await agent.request('session/set_model', { sessionId, modelId: patch.model });
          } catch (e) {
            return fail('INVALID_ARG', `model selection is not available for this external agent: ${errorText(e)}`);
          }
        }
      }
      if (patch.config !== undefined) {
        for (const [configId, value] of Object.entries(patch.config)) {
          const option = this.catalog.configOptions.find((o) => o.id === configId);
          if (option === undefined) {
            const known = this.catalog.configOptions.map((o) => o.id).join(', ');
            return fail('INVALID_ARG', `unknown config option "${configId}"${known !== '' ? `; available: ${known}` : ''}`);
          }
          if (option.type === 'boolean') {
            if (typeof value !== 'boolean') return fail('INVALID_ARG', `config option "${configId}" requires a boolean`);
            const res = await agent.request('session/set_config_option', { sessionId, configId, type: 'boolean', value });
            this.applyConfigOptions(res);
          } else {
            if (typeof value !== 'string') return fail('INVALID_ARG', `config option "${configId}" requires a string value`);
            if (option.options !== undefined && !option.options.some((o) => o.value === value)) {
              return fail('INVALID_ARG', `config option "${configId}" value "${value}" is not available; available: ${formatValues(option.options.map((o) => o.value))}`);
            }
            const res = await agent.request('session/set_config_option', { sessionId, configId, value });
            this.applyConfigOptions(res);
          }
        }
      }
    } catch (e) {
      return fail('EXTERNAL', errorText(e));
    }
    this.lastActivityAt = Date.now();
    return ok(this.catalog);
  }

  private applyConfigOptions(res: { configOptions?: Array<import('@agentclientprotocol/sdk').SessionConfigOption> } | void): void {
    if (res !== undefined && Array.isArray(res.configOptions)) {
      this.catalog = { ...this.catalog, configOptions: normalizeConfigOptions(res.configOptions) };
    }
  }

  async reopen(): Promise<Result<void>> {
    if (this.state === 'ready' || this.state === 'turn') return ok(undefined);
    if (this.state !== 'dead') return fail('INVALID_STATE', `session "${this.key}" is ${this.state}`);
    if (this.sessionId === undefined) return fail('INVALID_ARG', 'session has no sessionId to reopen');
    if (!this.canResume()) return fail('INVALID_ARG', 'this external agent does not support resume');
    this.resumeId = this.sessionId;
    const r = await this.start();
    if (!r.ok) this.resumeId = undefined;
    return r;
  }

  async close(): Promise<void> {
    if (this.closePromise !== undefined) return this.closePromise;
    this.closePromise = this.doClose();
    return this.closePromise;
  }

  private async doClose(): Promise<void> {
    this.state = 'closing';
    this.cancelRequested = true;
    this.cancelPendingAsks();
    const conn = this.conn;
    const agent = conn?.agent;
    const sessionId = this.sessionId;
    if (conn !== undefined && agent !== undefined && sessionId !== undefined && this.supportsClose() && this.exitCode === undefined) {
      // 不等 close 回执：无响应 agent（挂死/强杀场景）回执永不到来，会阻塞其后 shutdown/kill 链——
      // 发出即走（回执/-32002/closed 一律容忍），让出一个宏任务保出站帧先落 stdin 再关流
      void agent.request('session/close', { sessionId }).catch(() => { /* -32002 / closed 容忍 */ });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    }
    if (conn !== undefined) {
      await conn.shutdown();
      try {
        this.sandbox.killBackground?.(conn.pid);
      } catch { /* ESRCH */ }
    }
    this.conn = undefined;
    this.state = 'dead';
    this.lastActivityAt = Date.now();
    this.settleOnce();
  }

  supportsClose(): boolean {
    const closeCap = this.capabilities?.sessionCapabilities?.close;
    return closeCap !== undefined && closeCap !== null;
  }

  canResume(): boolean {
    const caps = this.capabilities;
    if (caps === undefined) return false;
    if (caps.loadSession === true) return true;
    const resumeCap = caps.sessionCapabilities?.resume;
    return resumeCap !== undefined && resumeCap !== null;
  }

  private settleOnce(): void {
    if (this.settled) return;
    this.settled = true;
    if (this.settleFn === undefined) return;
    const kept = this.settleFn(this.cwd);
    if (typeof kept === 'string' && kept !== '') {
      this.worktreeKept = kept;
      this.emit({ type: 'notice', text: kept, payload: { subagent: this.key, kind: 'worktree-kept' }, ts: Date.now() });
    }
  }

  private handleUpdate(sessionId: string, update: SessionUpdate): void {
    if (this.sessionId !== undefined && sessionId !== this.sessionId) return;
    const effect = translateUpdate(update, this.turnLabel, Date.now());
    for (const e of effect.events) this.emit(e);
    if (effect.replyText !== undefined) this.turnReply += effect.replyText;
    const next = applyCatalogUpdate(this.catalog, update);
    if (next !== this.catalog) this.catalog = next;
    this.lastActivityAt = Date.now();
  }

  private cancelPendingAsks(): void {
    const pending = [...this.pendingAskAborts];
    this.pendingAskAborts.clear();
    for (const abort of pending) abort();
  }

  private async askGuarded<T>(fallback: T, run: () => Promise<T>): Promise<T> {
    if (this.state === 'closing' || this.state === 'dead') return fallback;
    let abort: () => void = () => {};
    const aborted = new Promise<T>((res) => { abort = () => res(fallback); });
    this.pendingAskAborts.add(abort);
    try {
      return await Promise.race([run(), aborted]);
    } finally {
      this.pendingAskAborts.delete(abort);
    }
  }

  private handlePermission(req: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    return this.askGuarded<RequestPermissionResponse>({ outcome: { outcome: 'cancelled' } }, () =>
      decidePermission({
        options: req.options,
        toolCall: req.toolCall,
        policy: this.approval,
        ...(this.ask !== undefined ? { ask: this.ask } : {}),
        agentName: this.spec.name,
        sessionLabel: this.key,
      }),
    );
  }

  private handleElicitation(req: CreateElicitationRequest): Promise<CreateElicitationResponse> {
    return this.askGuarded<CreateElicitationResponse>({ action: 'cancel' }, () =>
      handleElicitation(req, {
        ...(this.ask !== undefined ? { ask: this.ask } : {}),
        sessionLabel: this.key,
      }),
    );
  }
}
