import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'stream';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { Result } from '../../result';
import type { AskUserAnswer, AskUserRequest, AskUserSeam, SessionEvent, ToolBackend } from '../../types';
import type { ExternalRunRequest } from './runner';
import { runAcpSession } from './transports/acp';

type AcpResult = Result<{ reply: string; tokens: number }>;

/** fake 交互进程（照 runner.test.ts FakeSandbox 形态）：execInteractive 捕获 cmd/cwd，stdin 写入按行
 *  捕获并按剧本回帧（剧本条目=回写帧串，可 '\n' 连多帧；null=不回帧挂起等外部驱动）；
 *  killBackground 记录被杀 pid；ended 标记 stdin.end() 收口 */
class FakeAcpSandbox {
  readonly name = 'process';
  cmds: string[] = [];
  cwds: Array<string | undefined> = [];
  envs: Array<Record<string, string> | undefined> = [];
  killed: number[] = [];
  stdinLines: string[] = [];
  ended = false;
  /** 流面 error 事件计数（write-after-end/EPIPE 捕获面：迟到的审批决议不得在此留痕） */
  stdinErrors = 0;
  /** 剧本：每收到一行 stdin 帧 shift 一条回写 */
  script: Array<string | null> = [];
  private onData: (chunk: string) => void = () => {};
  private onExit: (code: number) => void = () => {};
  private nextPid = 200;
  async execInteractive(cmd: string, opts?: { cwd?: string; onData?: (chunk: string) => void; onExit?: (code: number) => void; env?: Record<string, string> }): Promise<Result<{ pid: number; stdin: NodeJS.WritableStream }>> {
    this.cmds.push(cmd);
    this.cwds.push(opts?.cwd);
    this.envs.push(opts?.env);
    this.onData = opts?.onData ?? (() => {});
    this.onExit = opts?.onExit ?? (() => {});
    const pid = this.nextPid++;
    const self = this;
    const stdin = new Writable({
      write(chunk: unknown, _enc: BufferEncoding, cb: (err?: Error | null) => void): void {
        for (const line of String(chunk).split('\n')) {
          const t = line.trim();
          if (t === '') continue;
          self.stdinLines.push(t);
          const reply = self.script.shift();
          if (typeof reply === 'string') self.onData(reply.endsWith('\n') ? reply : `${reply}\n`);
        }
        cb();
      },
    });
    stdin.on('finish', () => { self.ended = true; });
    stdin.on('error', () => { self.stdinErrors += 1; });
    return { ok: true, value: { pid, stdin } };
  }
  exit(code: number): void {
    this.onExit(code);
  }
  killBackground(pid: number): void {
    this.killed.push(pid);
  }
}

const ACPSPEC: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: ['--profile', 'acp'], dialect: 'acp', enabled: true };

// 预录 ACP 帧（id 钉客户端请求序 1/2/3：请求 id 单调计数从 1 起）
const INIT_OK = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1, agentCapabilities: { loadSession: false } } });
const NEW_OK = JSON.stringify({ jsonrpc: '2.0', id: 2, result: { sessionId: 's1' } });
const PROMPT_OK = JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn' } });
const chunkFrame = (text: string): string =>
  JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
const PERM_REQ = JSON.stringify({
  jsonrpc: '2.0',
  id: 100,
  method: 'session/request_permission',
  params: { options: [{ optionId: 'ok1', kind: 'allow_once', name: 'Allow' }, { optionId: 'deny', kind: 'reject_once', name: 'Deny' }] },
});

const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

/** 条件驱动轮转（零 sleep）：flush 至条件达成，超轮断言失败（剧本机卡死即测试失败） */
async function waitFor(cond: () => boolean, label = '等待条件'): Promise<void> {
  for (let i = 0; i < 200 && !cond(); i++) await flush();
  assert.ok(cond(), `${label}未在预期轮内达成（协议剧本机卡死）`);
}

/** fail 终值收口（assert.fail 永不返回 → TS 收口 fail 分支） */
async function failOf(p: Promise<AcpResult>): Promise<{ code: string; message: string }> {
  const r = await p;
  if (r.ok) assert.fail(`expect fail, got ${JSON.stringify(r.value)}`);
  return r.error;
}

function makeReq(extra?: Partial<ExternalRunRequest>): ExternalRunRequest {
  return { id: 'dsh', label: 'L', prompt: 'do it', deadlineAt: Date.now() + 5_000, ...extra };
}

/** 权限往返全剧本：prompt 发出后回 request_permission，客户端答复后回 chunk+promptOk */
function permScript(): Array<string | null> {
  return [INIT_OK, NEW_OK, PERM_REQ, `${chunkFrame('done')}\n${PROMPT_OK}`];
}

function permRespOf(sb: FakeAcpSandbox): string | undefined {
  return sb.stdinLines.find((l) => l.includes('"id":100'));
}

test('acp happy path:三请求串行;chunk 聚合 reply+token 事件;tool_call/update FIFO 配对;坏行与未知 update 忽略;终态 stdin.end', async () => {
  const sb = new FakeAcpSandbox();
  const events: SessionEvent[] = [];
  sb.script = [
    INIT_OK,
    NEW_OK,
    [
      chunkFrame('ACP '),
      JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'tool_call', title: 'Edit file', kind: 'edit', rawInput: { path: 'a.ts' } } } }),
      chunkFrame('reply'),
      JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update', status: 'completed', title: 'Edit file' } } }),
      'this line is not json',
      JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'plan', entries: [] } } }),
      PROMPT_OK,
    ].join('\n'),
  ];
  const r = await runAcpSession(ACPSPEC, makeReq({ cwd: '/w', onEvent: (e) => events.push(e) }), sb as unknown as ToolBackend);
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(r.value, { reply: 'ACP reply', tokens: 0 }, 'chunk 累计=reply,usage 不保证 → tokens=0');
  assert.equal(sb.cmds[0], `'dsh' '--profile' 'acp'`, 'command+args 逐个 shellQuote(acp 无 prompt 占位符)');
  assert.equal(sb.cwds[0], '/w', 'req.cwd 透传 execInteractive');
  assert.equal(sb.envs[0], undefined, 'env 缺席零 env 键');
  assert.equal(sb.stdinLines.length, 3, '三请求串行:上一响应决了才发下一');
  const f0 = JSON.parse(sb.stdinLines[0]!) as Record<string, unknown>;
  assert.equal(f0['method'], 'initialize');
  assert.deepEqual(f0['params'], { protocolVersion: 1 }, 'initialize 契约钉形:仅 protocolVersion(不声明 fs——无 responder 的声明即邀请 server 请求挂死)');
  const f1 = JSON.parse(sb.stdinLines[1]!) as Record<string, unknown>;
  assert.equal(f1['method'], 'session/new');
  assert.deepEqual(f1['params'], { cwd: '/w' });
  const f2 = JSON.parse(sb.stdinLines[2]!) as Record<string, unknown>;
  assert.equal(f2['method'], 'session/prompt');
  assert.deepEqual(f2['params'], { sessionId: 's1', content: [{ type: 'text', text: 'do it' }] }, 'prompt 正文投递');
  assert.equal(events.map((e) => e.type).join(','), 'token,tool-call,token,tool-result', '坏行与未知 update 零事件');
  assert.equal(events.filter((e) => e.type === 'token').map((e) => e.text).join(''), 'ACP reply');
  const call = events.find((e) => e.type === 'tool-call')!;
  assert.equal(call.text, 'Edit file', 'tool-call text=title');
  assert.equal(call.payload!.callId, 'acp-1', 'callId 自增 acp-<n>');
  assert.equal(call.payload!.subagent, 'L', 'payload.subagent=req.label');
  assert.equal((call.payload!.input as Record<string, unknown>)['sessionUpdate'], 'tool_call', 'input=raw update');
  const res = events.find((e) => e.type === 'tool-result')!;
  assert.deepEqual(res.payload, { ok: true, callId: 'acp-1', subagent: 'L' }, 'tool-result FIFO 配对 acp-1');
  await waitFor(() => sb.ended, 'stdin end');
  assert.ok(sb.ended, '终态后 stdin.end()');
});

test('acp initialize 协议不支持:error 响应 → fail EXTERNAL,后续请求零发出', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = [JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'protocol version 99 unsupported' } })];
  const e = await failOf(runAcpSession(ACPSPEC, makeReq(), sb as unknown as ToolBackend));
  assert.equal(e.code, 'EXTERNAL');
  assert.match(e.message, /initialize failed: protocol version 99 unsupported/, 'agent 侧错误消息随行');
  assert.equal(sb.stdinLines.length, 1, 'initialize 失败即收口,session/new 零发出');
  await waitFor(() => sb.ended, 'stdin end');
});

test('acp deadline 已过 → killBackground + timed out', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = [null]; // initialize 不回帧:进程挂起,deadline 独自收口
  const e = await failOf(runAcpSession(ACPSPEC, makeReq({ deadlineAt: Date.now() - 1 }), sb as unknown as ToolBackend));
  assert.equal(e.code, 'EXTERNAL');
  assert.equal(e.message, 'external agent "dsh" timed out');
  assert.deepEqual(sb.killed, [200], 'killBackground(pid) 已调');
  await waitFor(() => sb.ended, 'stdin end');
});

test('acp exit 非0(prompt 响应前进程死) → failed (exit 2)', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = [INIT_OK, null]; // session/new 不回帧:进程中途死
  const p = runAcpSession(ACPSPEC, makeReq(), sb as unknown as ToolBackend);
  await waitFor(() => sb.stdinLines.length >= 2, 'session/new 发出');
  sb.exit(2);
  const e = await failOf(p);
  assert.equal(e.code, 'EXTERNAL');
  assert.equal(e.message, 'external agent "dsh" failed (exit 2)');
  await waitFor(() => sb.ended, 'stdin end');
});

test('acp abort → killBackground + aborted', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = [INIT_OK, NEW_OK, null]; // session/prompt 不回帧:挂起等外部驱动
  const ac = new AbortController();
  const p = runAcpSession(ACPSPEC, makeReq({ signal: ac.signal }), sb as unknown as ToolBackend);
  await waitFor(() => sb.stdinLines.length >= 3, 'session/prompt 发出');
  ac.abort();
  assert.deepEqual(sb.killed, [200], 'abort → killBackground(pid)');
  sb.exit(0); // fake kill 不自动收口:手动驱动退出(run 收口走 exit 通道,终值按 aborted 判)
  const e = await failOf(p);
  assert.equal(e.code, 'EXTERNAL');
  assert.equal(e.message, 'external agent "dsh" aborted');
});

test('acp approval=deny:request_permission 自动回 reject_once,零 ask 调用', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = permScript();
  let askCount = 0;
  const ask: AskUserSeam = async () => { askCount += 1; return { type: 'selected', labels: ['Approve'] }; };
  const r = await runAcpSession({ ...ACPSPEC, approval: 'deny' }, makeReq(), sb as unknown as ToolBackend, { ask });
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.equal(askCount, 0, 'deny 策略零 ask 调用');
  const resp = permRespOf(sb);
  assert.ok(resp !== undefined && resp.includes('"optionId":"deny"'), `应回 reject_once 选项,实际:${resp}`);
  assert.ok(resp !== undefined && resp.includes('"outcome":"selected"'), '回执形态 outcome.selected+optionId');
});

test('acp approval=ask:经 deps.ask 弹卡,Approve → 首个非 reject 选项', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = permScript();
  const seen: AskUserRequest[] = [];
  const ask: AskUserSeam = async (q) => { seen.push(q); return { type: 'selected', labels: ['Approve'] }; };
  const r = await runAcpSession({ ...ACPSPEC, approval: 'ask' }, makeReq(), sb as unknown as ToolBackend, { ask });
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(seen.map((q) => q.question), ['External agent "DeepSeek Harness" requests permission'], '问句带条目 name');
  assert.deepEqual(seen[0]!.options.map((o) => o.label), ['Approve', 'Deny'], '两选项卡');
  const resp = permRespOf(sb);
  assert.ok(resp !== undefined && resp.includes('"optionId":"ok1"'), `批准→allow_once 选项,实际:${resp}`);
  assert.ok(resp !== undefined && !resp.includes('"optionId":"deny"'), '未回 reject 选项');
});

test('acp approval=ask:弃权(dismissed) → reject_once', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = permScript();
  const ask: AskUserSeam = async () => ({ type: 'dismissed' });
  const r = await runAcpSession({ ...ACPSPEC, approval: 'ask' }, makeReq(), sb as unknown as ToolBackend, { ask });
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  const resp = permRespOf(sb);
  assert.ok(resp !== undefined && resp.includes('"optionId":"deny"'), `弃权→reject_once,实际:${resp}`);
});

test('acp approval=allow:自动首个非 reject 选项,零 ask 调用', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = permScript();
  let askCount = 0;
  const ask: AskUserSeam = async () => { askCount += 1; return { type: 'dismissed' }; };
  const r = await runAcpSession({ ...ACPSPEC, approval: 'allow' }, makeReq(), sb as unknown as ToolBackend, { ask });
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.equal(askCount, 0, 'allow 策略零 ask 调用');
  const resp = permRespOf(sb);
  assert.ok(resp !== undefined && resp.includes('"optionId":"ok1"'), `自动选首个非 reject 选项,实际:${resp}`);
});

test('acp approval 缺省 → 按 ask(seam 弹卡批准)', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = permScript();
  let askCount = 0;
  const ask: AskUserSeam = async () => { askCount += 1; return { type: 'selected', labels: ['Approve'] }; };
  const r = await runAcpSession(ACPSPEC, makeReq(), sb as unknown as ToolBackend, { ask }); // ACPSPEC 无 approval 字段
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.equal(askCount, 1, '缺省 approval 按 ask:seam 被调一次');
  const resp = permRespOf(sb);
  assert.ok(resp !== undefined && resp.includes('"optionId":"ok1"'), `批准→allow_once 选项,实际:${resp}`);
});

test('acp ask 缝缺席(headless) → 按 deny 兜底', async () => {
  const sb = new FakeAcpSandbox();
  sb.script = permScript();
  const r = await runAcpSession({ ...ACPSPEC, approval: 'ask' }, makeReq(), sb as unknown as ToolBackend); // 无 deps.ask
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  const resp = permRespOf(sb);
  assert.ok(resp !== undefined && resp.includes('"optionId":"deny"'), `headless 按 deny 兜底,实际:${resp}`);
});

test('acp 迟到审批决议:run 终态收口先于 ask 决议,迟到 write 被吞(零 write-after-end)', async () => {
  const sb = new FakeAcpSandbox();
  // 剧本:prompt 发出即回 权限请求+chunk+终态(不等审批答复)——ask 卡仍挂着 run 已收口(deadline/abort/agent 抢跑同构)
  sb.script = [INIT_OK, NEW_OK, `${PERM_REQ}\n${chunkFrame('done')}\n${PROMPT_OK}`];
  let releaseAsk: (() => void) | undefined;
  const ask: AskUserSeam = (): Promise<AskUserAnswer> => new Promise<AskUserAnswer>((res) => {
    releaseAsk = (): void => res({ type: 'selected', labels: ['Approve'] });
  });
  const r = await runAcpSession({ ...ACPSPEC, approval: 'ask' }, makeReq(), sb as unknown as ToolBackend, { ask });
  assert.ok(r.ok, `run 应正常终值:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(r.value, { reply: 'done', tokens: 0 }, '终态不依赖审批决议(prompt 响应即终)');
  assert.ok(releaseAsk !== undefined, 'ask 卡已挂起(审批缝已调)');
  releaseAsk!(); // 迟到决议:此刻 stdin 已 end
  await flush();
  await flush(); // 让审批 then 链与迟到 write 走完
  assert.equal(sb.stdinErrors, 0, '迟到 write 零 write-after-end(fail-bounded 不上抛宿主)');
});

test('acp 无 reject_once 选项 → cancelled 收口', async () => {
  const sb = new FakeAcpSandbox();
  const permNoReject = JSON.stringify({ jsonrpc: '2.0', id: 100, method: 'session/request_permission', params: { options: [{ optionId: 'ok1', kind: 'allow_once' }] } });
  sb.script = [INIT_OK, NEW_OK, permNoReject, `${chunkFrame('done')}\n${PROMPT_OK}`];
  const r = await runAcpSession({ ...ACPSPEC, approval: 'deny' }, makeReq(), sb as unknown as ToolBackend);
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  const resp = permRespOf(sb);
  assert.ok(resp !== undefined && resp.includes('"outcome":"cancelled"'), `无 reject_once → cancelled,实际:${resp}`);
});

test('acp:execInteractive 缺席(ssh root) → NOT_SUPPORTED', async () => {
  const e = await failOf(runAcpSession(ACPSPEC, makeReq(), { name: 'ssh' } as unknown as ToolBackend));
  assert.equal(e.code, 'NOT_SUPPORTED');
  assert.equal(e.message, 'external agents require a local process backend');
});

test('spec.env 透传:execInteractive env=条目 env(多账号隔离)', async () => {
  const sb = new FakeAcpSandbox();
  const envSpec: ExternalAgentSpec = { ...ACPSPEC, env: { DEEPSEEK_API_KEY: 'k2', DSH_HOME: '/cfg/dsh' } };
  sb.script = [INIT_OK, NEW_OK, `${chunkFrame('ok')}\n${PROMPT_OK}`];
  const r = await runAcpSession(envSpec, makeReq(), sb as unknown as ToolBackend);
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(sb.envs[0], { DEEPSEEK_API_KEY: 'k2', DSH_HOME: '/cfg/dsh' }, 'env 原样透传(~/$ENV: 展开归 Task 2 解析面,此处不重复)');
});
