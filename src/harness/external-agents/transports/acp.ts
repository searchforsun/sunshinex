/** 最小 ACP 客户端（spec §5.4：JSON-RPC 2.0 over stdio，换行分帧双向）。时序：initialize({protocolVersion:1}
 *  ——契约钉形，不声明 fs：声明即邀请 agent 发 fs server 请求而端侧无 responder→挂死误导 timed out）
 *  → session/new {cwd} → session/prompt {sessionId, content:[{type:'text',text}]}，
 *  三请求串行 await（上一响应决了才发下一）。入向分帧按行缓冲逐行 JSON.parse（非 JSON 行忽略），按帧形态
 *  分流：method 帧=通知/server 请求（session/update 消费、request_permission 按 spec.approval 处置），
 *  id+result|error 帧=响应决 pending 表（请求 id 单调计数）。update 消费：agent_message_chunk → token 事件
 *  + reply 累计；tool_call → tool-call 事件（自增 callId `acp-<n>` FIFO 入队）；tool_call_update → tool-result
 *  事件（FIFO 出队配对）；其余类型忽略。审批策略（spec §5.4）：ask=经 deps.ask 弹卡（Approve→首个非 reject
 *  选项；Deny/弃权/seam 异常→reject_once）；deny=直接 reject_once；allow=自动首个非 reject；ask 缝缺席
 *  （headless）按 deny 兜底；无 reject_once 选项回 {outcome:'cancelled'}；终态后迟到的审批决议不再回写
 *  （fail-bounded：write-after-end 上抛宿主即崩）。session/prompt 的响应（stopReason）
 *  即终态——reply 空→fail without a reply；exit/deadline 与响应竞速（abort 经 kill 驱动 exit 收口），
 *  deadline→杀进程树；usage 不保证→tokens=0。execInteractive 缺席（ssh root 无本地交互管道形态）→
 *  fail NOT_SUPPORTED。终态一律 stdin.end()（agents 随 stdin 关闭自退）。 */
import { expandExternalAgentEnv, type ExternalAgentSpec } from '../../../config/external-agents';
import { fail, ok, type Result } from '../../../result';
import { shellQuote } from '../../../shellquote';
import type { AskUserSeam, SessionEvent, ToolBackend } from '../../../types';
import { TOOL_RESULT_TEXT_CAP } from '../dialects';
import type { ExternalRunRequest } from '../runner';

/** acp 会话装配依赖（runner 构造 deps.ask 透传；缺席按 deny 兜底） */
export interface AcpSessionDeps {
  ask?: AskUserSeam;
}

type JsonRpcFrame = Record<string, unknown>;

/** 终态三源（响应先决即成功；abort 经 kill 后走 exit 通道收口，终值按 aborted 判） */
type Terminal = { kind: 'exit'; code: number } | { kind: 'timeout' };

type RaceStep = { done: true; frame: JsonRpcFrame } | { done: false; term: Terminal };

/** server 权限选项（宽容解析：字段缺席/形状坏按无选项处理 → cancelled 兜底） */
interface AcpPermissionOption {
  optionId: unknown;
  kind: unknown;
}

function frameOf(v: unknown): JsonRpcFrame | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  return v as JsonRpcFrame;
}

/** reject 族选项判定（reject_once/reject_always 同族） */
function isRejectKind(kind: unknown): boolean {
  return typeof kind === 'string' && kind.startsWith('reject');
}

/** JSON-RPC error 帧的 message 取面：形状坏整帧兜底（黑盒容忍） */
function errorMessageOf(frame: JsonRpcFrame): string {
  const err = frameOf(frame['error']);
  const msg = err?.['message'];
  if (typeof msg === 'string') return msg;
  return JSON.stringify(frame['error'] ?? frame);
}

export async function runAcpSession(
  spec: ExternalAgentSpec,
  req: ExternalRunRequest,
  sandbox: ToolBackend,
  deps?: AcpSessionDeps,
): Promise<Result<{ reply: string; tokens: number }>> {
  // ssh root 无本地交互管道形态（ToolBackend.execInteractive 可选成员）——acp 传输在此判死
  if (sandbox.execInteractive === undefined) {
    return fail('NOT_SUPPORTED', 'external agents require a local process backend');
  }
  const emit = (e: SessionEvent): void => { req.onEvent?.(e); };
  const unavailable = (detail: string): Result<{ reply: string; tokens: number }> =>
    fail('EXTERNAL', `external agent "${spec.id}" unavailable: ${detail}${spec.loginHint !== undefined ? `; ${spec.loginHint}` : ''}`);

  // —— 协议泵状态（onData 接线先于 spawn 装配，stdin 在 spawn 决议后落位） ——
  let stdin: NodeJS.WritableStream | undefined;
  let pid = 0;
  // 收口闸（fail-bounded）：终态 finally 先置闸再 end——迟到的审批决议（deadline/abort/agent 抢跑后
  // 用户才点卡）不再回写，write-after-end 对无监听流是宿主崩，一律 no-op 吞
  let ended = false;
  const write = (frame: JsonRpcFrame): void => {
    if (ended) return;
    stdin?.write(JSON.stringify(frame) + '\n');
  };
  let nextId = 0;
  const pending = new Map<number, (frame: JsonRpcFrame) => void>();
  const send = (method: string, params: JsonRpcFrame): Promise<JsonRpcFrame> => {
    const id = ++nextId;
    const response = new Promise<JsonRpcFrame>((resolve) => { pending.set(id, resolve); });
    write({ jsonrpc: '2.0', id, method, params });
    return response;
  };
  let reply = '';
  let toolCallSeq = 0;
  const pendingCallIds: string[] = [];
  let buffer = '';

  // —— session/update 消费（spec §5.4）：事件即转发，坏形状忽略 ——
  const consumeUpdate = (update: JsonRpcFrame): void => {
    const kind = update['sessionUpdate'];
    if (kind === 'agent_message_chunk') {
      const content = frameOf(update['content']);
      const text = content?.['text'];
      if (content?.['type'] !== 'text' || typeof text !== 'string') return;
      reply += text;
      emit({ type: 'token', text, payload: { subagent: req.label }, ts: Date.now() });
      return;
    }
    if (kind === 'tool_call') {
      const callId = `acp-${++toolCallSeq}`;
      pendingCallIds.push(callId);
      const title = update['title'];
      emit({
        type: 'tool-call',
        text: typeof title === 'string' && title !== '' ? title : 'tool',
        payload: { input: update, callId, subagent: req.label },
        ts: Date.now(),
      });
      return;
    }
    if (kind === 'tool_call_update') {
      const callId = pendingCallIds.shift();
      if (callId === undefined) return; // 无配对 tool_call 的更新丢弃（FIFO 尽力配对，黑盒降级容忍）
      emit({
        type: 'tool-result',
        text: JSON.stringify(update).slice(0, TOOL_RESULT_TEXT_CAP),
        payload: { ok: true, callId, subagent: req.label },
        ts: Date.now(),
      });
    }
  };

  // —— 审批策略（spec §5.4）：approval 缺省 'ask'；deny/弃权/seam 异常/缺缝均归 reject_once，无可选项 cancelled ——
  const permissionChoice = (): Promise<'allow' | 'deny'> => {
    const policy = spec.approval ?? 'ask';
    if (policy === 'allow') return Promise.resolve('allow');
    if (policy === 'deny' || deps?.ask === undefined) return Promise.resolve('deny');
    return deps.ask({
      question: `External agent "${spec.name}" requests permission`,
      options: [{ label: 'Approve' }, { label: 'Deny' }],
    }).then((a) => (a.type === 'selected' && a.labels.includes('Approve') ? 'allow' : 'deny'))
      .catch((): 'deny' => 'deny'); // seam 异常按 deny 兜底（审批面异常不炸协议泵）
  };
  const handlePermission = (frame: JsonRpcFrame): void => {
    const rawOptions = frameOf(frame['params'])?.['options'];
    const options: AcpPermissionOption[] = Array.isArray(rawOptions)
      ? rawOptions
        .filter((o): o is JsonRpcFrame => typeof o === 'object' && o !== null)
        .map((o) => ({ optionId: o['optionId'], kind: o['kind'] }))
      : [];
    void permissionChoice().then((choice) => {
      const pick = choice === 'allow'
        ? options.find((o) => !isRejectKind(o.kind))
        : options.find((o) => o.kind === 'reject_once');
      if (pick !== undefined && pick.optionId !== undefined) {
        write({ jsonrpc: '2.0', id: frame['id'], result: { outcome: { outcome: 'selected', optionId: pick.optionId } } });
      } else {
        write({ jsonrpc: '2.0', id: frame['id'], result: { outcome: { outcome: 'cancelled' } } });
      }
    });
  };

  // —— 入向分帧：method 帧=通知/server 请求；id+result|error 帧=响应决 pending 表（未知 id 丢弃） ——
  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (trimmed === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return; // 非 JSON 行忽略（stderr 混流噪声等）
    }
    const frame = frameOf(parsed);
    if (frame === undefined) return;
    if (frame['method'] !== undefined) {
      if (frame['method'] === 'session/request_permission') handlePermission(frame);
      else if (frame['method'] === 'session/update') {
        const update = frameOf(frameOf(frame['params'])?.['update']);
        if (update !== undefined) consumeUpdate(update);
      }
      return;
    }
    const id = frame['id'];
    if (typeof id !== 'number') return;
    const resolve = pending.get(id);
    if (resolve === undefined) return;
    pending.delete(id);
    resolve(frame);
  };
  const onData = (chunk: string): void => {
    buffer += chunk;
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      handleLine(line);
      nl = buffer.indexOf('\n');
    }
    // 尾半行留存，待下一 chunk 拼接（跨 chunk 撕裂行缓冲）
  };

  // —— 终态三源：exit 经 onEntry 决 terminal；deadline 定时器独立决；abort 杀树后走 exit 收口 ——
  let terminalSeen: Terminal | undefined;
  let resolveTerminal: (t: Terminal) => void = () => {};
  const terminal = new Promise<Terminal>((res) => { resolveTerminal = res; });
  const onExit = (code: number): void => {
    if (terminalSeen === undefined) {
      terminalSeen = { kind: 'exit', code };
      resolveTerminal(terminalSeen);
    }
  };
  const kill = (): void => {
    if (pid > 0) {
      try {
        sandbox.killBackground?.(pid);
      } catch {
        // kill 失败吞（进程已死 ESRCH 等）：收口走 exit 通道，不向上炸
      }
    }
  };
  let aborted = false;
  let onAbort: (() => void) | undefined;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    // 拉起（acp 无 prompt 占位符概念：command+args 逐个 shellQuote）；throw 与 Result fail 均降级 unavailable
    let spawned: Result<{ pid: number; stdin: NodeJS.WritableStream }>;
    try {
      spawned = await sandbox.execInteractive(
        [shellQuote(spec.command), ...spec.args.map(shellQuote)].join(' '),
        {
          cwd: req.cwd,
          onData,
          onExit,
          // 条目 env 透传（多账号/多端点隔离）：值保持盘上原样（~/$ENV: 此处展开注入——配置面不实化密钥）
          ...(spec.env !== undefined && Object.keys(spec.env).length > 0 ? { env: expandExternalAgentEnv(spec.env) } : {}),
        },
      );
    } catch (e) {
      return unavailable(e instanceof Error ? e.message : String(e));
    }
    if (!spawned.ok) return unavailable(spawned.error.message);
    pid = spawned.value.pid;
    stdin = spawned.value.stdin;
    // belt（fail-bounded）：stream 'error'（迟到审批决议漏网/子进程侧 EPIPE）无监听即宿主崩——
    // 一次性挂吞错监听，错误就地降级为收口通道，不上抛宿主
    stdin.on('error', () => {});

    const abortNow = (): void => { aborted = true; kill(); };
    onAbort = abortNow;
    if (req.signal !== undefined) {
      req.signal.addEventListener('abort', abortNow, { once: true });
      // spawn await 窗口内已触发：addEventListener 不补发已过事件，显式对齐一次
      if (req.signal.aborted) abortNow();
    }
    // deadline 竞速定时器：deadline 已过 → 0ms，仍让出事件循环（abort 后期到触发幂等无害）
    timeoutId = setTimeout((): void => {
      if (terminalSeen === undefined) {
        terminalSeen = { kind: 'timeout' };
        resolveTerminal(terminalSeen);
      }
    }, Math.max(0, req.deadlineAt - Date.now()));
    timeoutId.unref?.();

    // 响应 vs 终态竞速：终态先决则放弃在途响应（pending 表条目随运行收口一并废弃）
    const raceStep = async (p: Promise<JsonRpcFrame>): Promise<RaceStep> =>
      Promise.race([
        p.then((frame): RaceStep => ({ done: true, frame })),
        terminal.then((term): RaceStep => ({ done: false, term })),
      ]);
    const terminalFail = (t: Terminal): Result<{ reply: string; tokens: number }> => {
      if (t.kind === 'timeout') {
        kill(); // 进程树收割；迟到的 onExit 幂等无害
        return fail('EXTERNAL', `external agent "${req.id}" timed out`);
      }
      if (aborted) return fail('EXTERNAL', `external agent "${req.id}" aborted`);
      if (t.code !== 0) return fail('EXTERNAL', `external agent "${req.id}" failed (exit ${t.code})`);
      return fail('EXTERNAL', `external agent "${req.id}" exited before completion`);
    };

    // spec §5.4 时序：三请求串行 await（上一响应决了才发下一）；initialize 契约钉形仅 protocolVersion
    // （fs 声明即邀请 agent 发 fs server 请求而端侧无 responder→挂死误导 timed out）
    const init = await raceStep(send('initialize', { protocolVersion: 1 }));
    if (!init.done) return terminalFail(init.term);
    if (init.frame['error'] !== undefined) {
      return fail('EXTERNAL', `external agent "${req.id}" initialize failed: ${errorMessageOf(init.frame)}`);
    }
    const created = await raceStep(send('session/new', { cwd: req.cwd ?? process.cwd() }));
    if (!created.done) return terminalFail(created.term);
    if (created.frame['error'] !== undefined) {
      return fail('EXTERNAL', `external agent "${req.id}" session/new failed: ${errorMessageOf(created.frame)}`);
    }
    const sessionId = frameOf(created.frame['result'])?.['sessionId'];
    if (typeof sessionId !== 'string' || sessionId === '') {
      return fail('EXTERNAL', `external agent "${req.id}" session/new returned no sessionId`);
    }
    const prompted = await raceStep(send('session/prompt', { sessionId, content: [{ type: 'text', text: req.prompt }] }));
    if (!prompted.done) return terminalFail(prompted.term);
    if (prompted.frame['error'] !== undefined) {
      return fail('EXTERNAL', `external agent "${req.id}" session/prompt failed: ${errorMessageOf(prompted.frame)}`);
    }
    // session/prompt 响应（stopReason）即终态（spec §5.4）；usage 不保证 → tokens=0
    if (reply === '') {
      return fail('EXTERNAL', `external agent "${req.id}" finished without a reply`);
    }
    return ok({ reply, tokens: 0 });
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (onAbort !== undefined && req.signal !== undefined) req.signal.removeEventListener('abort', onAbort);
    ended = true; // 先置闸再收口：此后迟到 write（审批决议等）一律 no-op
    stdin?.end(); // 终态一律收 stdin（agents 随 stdin 关闭自退；kill 路径幂等无害）
  }
}
