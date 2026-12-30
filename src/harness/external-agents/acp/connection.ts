// src/harness/external-agents/acp/connection.ts
/** ACP 连接层（官方 SDK @agentclientprotocol/sdk）：sandbox.execInteractive 的 stdout/stderr 混流经
 *  按行过滤后接 ndJsonStream → client({ name:'sunshinex' }).connect 常驻；非 `{` 开头的噪声行进有界
 *  diag 缓冲（不进 SDK 流，避免 SDK 回写 -32700 parse error）。入向 handler 只注册
 *  session/request_permission、elicitation/create、session/update、elicitation/complete；fs/*、terminal/*
 *  不注册 → SDK 自动回 -32601（不再挂到 deadline）。 */
import type {
  ClientCapabilities,
  ClientContext,
  ClientConnection,
  CreateElicitationRequest,
  CreateElicitationResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate,
} from '@agentclientprotocol/sdk';
import { fail, type Result } from '../../../result';
import { shellCommandLine } from '../../../shellquote';
import type { ToolBackend } from '../../../types';

const DIAG_CAP = 2048;

export interface AcpInboundHandlers {
  onUpdate(sessionId: string, update: SessionUpdate): void;
  onPermission(req: RequestPermissionRequest): Promise<RequestPermissionResponse>;
  onElicitation(req: CreateElicitationRequest): Promise<CreateElicitationResponse>;
  onElicitationComplete(elicitationId: string): void;
}

export interface AcpConnectionHandle {
  readonly pid: number;
  readonly agent: ClientContext;
  readonly closed: Promise<void>;
  readonly exited: Promise<number>;
  diag(): string;
  /** 关 SDK 连接 + 关输入流 + 结束 stdin（幂等；不杀进程——killBackground 由会话层按 close 语义执行） */
  shutdown(): Promise<void>;
}

export interface OpenAcpConnectionOptions {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  sandbox: ToolBackend;
  handlers: AcpInboundHandlers;
}

/** 返回类型用 SDK 自有 ClientCapabilities（非手写镜像）：手写索引签名类型会让调用侧
 *  agent.request('initialize', …) 的泛型重载决议落到 unknown 兜底（条件型参数映射下
 *  结构赋值检查不过），SDK 原生类型使重载一次命中；运行时载荷不变（只声明 elicitation）。 */
export function buildClientCapabilities(): ClientCapabilities {
  return { elicitation: { form: {}, url: {} } };
}

export async function openAcpConnection(opts: OpenAcpConnectionOptions): Promise<Result<AcpConnectionHandle>> {
  if (opts.sandbox.execInteractive === undefined) {
    return fail('NOT_SUPPORTED', 'external agents require a local process backend');
  }
  let stdin: NodeJS.WritableStream | undefined;
  let pid = 0;
  let ended = false;
  let inputClosed = false;
  let lineBuf = '';
  let diag = '';
  const encoder = new TextEncoder();
  let pushLine: ((line: string) => void) | undefined;
  let closeInput: (() => void) | undefined;
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      pushLine = (line) => {
        if (inputClosed) return;
        try {
          controller.enqueue(encoder.encode(line + '\n'));
        } catch {
          inputClosed = true;
        }
      };
      closeInput = () => {
        if (inputClosed) return;
        inputClosed = true;
        try {
          controller.close();
        } catch { /* already closed */ }
      };
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      if (ended) return;
      try {
        stdin?.write(Buffer.from(chunk));
      } catch { /* EPIPE: fail-bounded */ }
    },
    close() {
      try { stdin?.end(); } catch { /* already ended */ }
    },
    abort() {
      try { stdin?.end(); } catch { /* already ended */ }
    },
  });
  /** 单行分发：整行可解析为 JSON object 才入 SDK 流；噪声/非 JSON/拼接残渣一律进有界 diag。
   *  只做 `{` 前缀门不够——粘住后续帧的半截行同样以 `{` 开头，放行会触发 SDK 回写
   *  -32700 parse error 且吞掉被粘住的合法帧；parse 门保证 SDK 永远只收到可解析帧。 */
  const emitLine = (trimmed: string): void => {
    if (trimmed === '') return;
    if (trimmed.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          pushLine?.(trimmed);
          return;
        }
      } catch { /* 落 diag */ }
    }
    diag = (diag + trimmed + '\n').slice(-DIAG_CAP);
  };
  const onData = (chunk: string): void => {
    lineBuf += chunk;
    let nl = lineBuf.indexOf('\n');
    while (nl >= 0) {
      const line = lineBuf.slice(0, nl);
      lineBuf = lineBuf.slice(nl + 1);
      emitLine(line.trim());
      nl = lineBuf.indexOf('\n');
    }
    const tail = lineBuf.trim();
    if (tail !== '') {
      if (tail.startsWith('{')) {
        // 半截帧默认继续缓冲等换行补全；已能整帧解析才提前放行——JSON object 前缀只会在
        // 真帧边界处可解析（帧中截断必然留下未闭合串/未闭合括号），真分片帧不受影响
        try {
          const parsed: unknown = JSON.parse(tail);
          if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
            pushLine?.(tail);
            lineBuf = '';
          }
        } catch { /* 未完整：继续缓冲 */ }
      } else {
        // 无换行的噪声尾立即进 diag：噪声不可能被补全成帧，留在缓冲只会粘坏下一帧
        emitLine(tail);
        lineBuf = '';
      }
    } else {
      lineBuf = '';
    }
  };
  let settleExit: (code: number) => void = () => {};
  const exited = new Promise<number>((res) => { settleExit = res; });
  const onExit = (code: number): void => {
    if (ended && inputClosed) {
      settleExit(code);
      return;
    }
    ended = true;
    settleExit(code);
    closeInput?.();
  };
  const cmd = shellCommandLine([opts.command, ...opts.args], opts.sandbox.shellDialect ?? 'posix');
  let spawned: Result<{ pid: number; stdin: NodeJS.WritableStream }>;
  try {
    spawned = await opts.sandbox.execInteractive(cmd, {
      ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
      onData,
      onExit,
      ...(opts.env !== undefined && Object.keys(opts.env).length > 0 ? { env: opts.env } : {}),
    });
  } catch (e) {
    return fail('EXTERNAL', e instanceof Error ? e.message : String(e));
  }
  if (!spawned.ok) return fail('EXTERNAL', spawned.error.message);
  pid = spawned.value.pid;
  stdin = spawned.value.stdin;
  stdin.on('error', () => {});
  let sdk: typeof import('@agentclientprotocol/sdk');
  try {
    sdk = await import('@agentclientprotocol/sdk');
  } catch (e) {
    ended = true;
    try { stdin.end(); } catch { /* already ended */ }
    try { opts.sandbox.killBackground?.(pid); } catch { /* ESRCH */ }
    return fail('EXTERNAL', `cannot load ACP SDK: ${e instanceof Error ? e.message : String(e)}`);
  }
  const app = sdk
    .client({ name: 'sunshinex' })
    .onRequest(sdk.methods.client.session.requestPermission, (ctx) => opts.handlers.onPermission(ctx.params))
    .onRequest(sdk.methods.client.elicitation.create, (ctx) => opts.handlers.onElicitation(ctx.params))
    .onNotification(sdk.methods.client.session.update, (ctx) => {
      opts.handlers.onUpdate(ctx.params.sessionId, ctx.params.update);
    })
    .onNotification(sdk.methods.client.elicitation.complete, (ctx) => {
      opts.handlers.onElicitationComplete(ctx.params.elicitationId);
    });
  const conn: ClientConnection = app.connect(sdk.ndJsonStream(writable, readable));
  let shut = false;
  const shutdown = async (): Promise<void> => {
    if (shut) return;
    shut = true;
    ended = true;
    try { conn.close(); } catch { /* already closed */ }
    closeInput?.();
    try { stdin?.end(); } catch { /* already ended */ }
  };
  return {
    ok: true,
    value: {
      pid,
      agent: conn.agent,
      closed: conn.closed,
      exited,
      diag: () => diag,
      shutdown,
    },
  };
}
