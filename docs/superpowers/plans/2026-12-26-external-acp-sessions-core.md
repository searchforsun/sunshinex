# 外置智能体 ACP 会话化（P0–P2 核心）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把外置智能体 ACP 传输从「一次进程一轮 prompt」的手写 JSON-RPC 泵升级为基于官方 `@agentclientprotocol/sdk` 的常驻会话（一个外部进程 + 一个 `sessionId` + catalog/modes + 一能力快照），支持同 label 多轮续轮、ACP resume（ready 续轮 / dead `session/load|resume`）、`configure()` 动态参数、`external_control` 统一控制面、`sessionOptions` 五面透传、`elicitation/create` 双向问询、teammate 长驻会话、TTL/CAP/LRU 与完整收口。

**Architecture:** 新增 `src/harness/external-agents/acp/` 子模块：`connection.ts`（SDK 常驻连接 + 行过滤 + 入向 handler 接线）、`updates.ts`（`SessionUpdate` → `SessionEvent` 与 catalog 归约）、`ask.ts`（`session/request_permission` 与 `elicitation/create` → `AskUserSeam` 桥）、`session.ts`（`ExternalSession` 状态机：`start/prompt/configure/cancel/close/reopen`）。`ExternalAgentRunner` 持有 `sessions` 可用性表与别名表，`run` 的 ACP 分支委派 `ExternalSession`；CLI 传输行为逐字节不变。`SessionEvent` 仍零写链。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.12、node:test、`@agentclientprotocol/sdk@2.16.1`、`zod@^4`。

**Spec:** `docs/superpowers/specs/2026-12-25-external-acp-sessions-design.md`（计划与 spec 冲突时以 spec 为准，发现 spec 缺陷先改 spec）

## Phase 范围说明

这份计划只实现 spec 的 **P0–P2（ACP 会话核心）**，它本身产生可独立验证、行为可测的软件。P3–P5 各自出详细计划，不混入本计划：

| 阶段 | spec 内容 | 与本计划衔接点 |
|---|---|---|
| **P0** 本计划 Task 1–8 | SDK 连接层替换、`acp/connection|updates|ask|session`、`stopReason`/`toolCallId`/`reasoning`、`session/prompt` 的 `prompt` 字段修正、runner 接入 | 后续阶段直接消费 `openAcpConnection` / `ExternalSession` / `translateUpdate` |
| **P1** 本计划 Task 7–12 | `model/mode/config` 档案默认值、`sessionOptions` 五面透传、`configure()` 动态参数、`external_control` 工具、`elicitation/create`、事件面补齐 + TUI notice | 后续 GUI/serve 直接复用 `ExternalAgentRunner.control()` 与 `ExternalSessionView` |
| **P2** 本计划 Task 5–6、9–14 | 常驻会话、隐式续轮、ACP resume、teammate 长驻、`cancel` → 宽限 → `close`、`dispose()`、worktree 随会话、kept TTL/CAP/LRU、adopt taskId 后置别名 | 后续计划无需再动 session 生命周期 |
| **P3** 后续计划 | 13 家 ACP 预置 + `ExternalAgentPreset.env` + probe 注入 env + CLI/文档 | 解析面在 `ExternalAgentSpec` 加字段时按本计划 Task 7 同门；probe 扩展见 spec §4.2 |
| **P4** 后续计划 | serve `/session/:id/external-sessions*` 端点、GUI 子智能体控制条/新建外部会话/设置页字段/预设静态表 | 直接调本计划产出的 `ExternalAgentRunner.control()` / `listSessions()` / `SessionEvent` sink 接线 |
| **P5** 后续计划 | ACP Registry 安装器、`externalAgents[].registry` 字段、GUI 入口 | 同 P3 的配置写面扩展方式 |

## Global Constraints

- **工作树可能有并行会话未提交改动**（当前 `git status` 有 `AGENTS.md` 与 `shell/` 改动）：每任务只 `git add` 本任务 Files 列出的文件，提交前 `git diff --cached --stat` 核对；禁止顺手提交无关文件。
- **TypeScript strict（CommonJS）**：禁止无理由 `any`；新增共享类型登记 `src/types.ts`；测试与被测模块同目录 `*.test.ts`；`noUnusedLocals/noUnusedParameters` 开着，不留未用 import/参数。
- **提示词/链面恒英文单语**（AGENTS §14）：外置过程事件零写链（不改 `ContextManager` 链/提示词）；`ask` 卡片等外观面用 `t(en, zh)`；ACP 事件 payload 的 `subagent`/`externalAgent` 是既有子智能体通道契约。
- **ID 规范**：不新增随机 id；新实体（如 label）保持现有调用方生成。
- **平台**：路径一律 `path.join/resolve`；子进程平台分支只允许 `ProcessSandbox`；ACP 不直接 `child_process`，一律经 `ToolBackend.execInteractive`。
- **错误通道分域**：工具/校验域 `INVALID_ARG`/`INVALID_STATE`；运行域 `EXTERNAL`/`ABORTED`；保持 v1 错误文案口径（`external agent "<id>" ...`）与 `loginHint` 随行。
- **测试命令模板**（仓库根执行；Windows 绝对 preload 防套件外直跑失败）：
  `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/<path>.test.js`
- **收尾门禁**：每个任务跑本任务测试；全计划结束跑 `pnpm build && pnpm test && pnpm selfcheck && pnpm arch-check`（arch-check R1–R5）。
- **提交信息**中文 conventional，每任务收尾提交一次。
- **既有测试翻转**（按新语义预期改写，不算回归）：`runner.test.ts` 的「跨条目 resume 不拦」「acp 条目配 resumeArgs 显式拒」、`acp.test.ts` 旧按序剧本（Task 8 删除并迁移到 `acp/session.test.ts` 等）。

## 文件结构（本计划新增/修改）

```text
src/types.ts                                   # + ExternalSessionOptions；SubagentSpawnInput.sessionOptions
src/config/termination-config.ts               # + externalSessionCapEnv / externalSessionTtlMsEnv / externalCancelGraceMsEnv
src/config/external-agents.ts                  # + ExternalAgentSpec.model/mode/config 解析 + parseSessionOptions
src/catalog/external-agents.ts                 # + patch 校验/落盘 model/mode/config
src/cli/commands/external-agents.ts            # + --model/--mode/spec-file config 三键
src/graph/agents.ts                            # makeExternalAgent 透传 sessionOptions
src/harness/index.ts                           # externalRunner 字段化 + onEvent 注入 + external_control 注册 + dispose 收口
src/harness/subagent.ts                        # sessionOptions/spawn schema/worktree 随会话/adopt taskId 别名
src/harness/tools/schedule-tools.ts            # schedule_task sessionOptions 存档
src/harness/tools/external-control-tool.ts     # 新增 external_control 工具
src/harness/external-agents/acp/acp-test-fixtures.ts   # 测试 fake 交互进程（SDK 帧级）
src/harness/external-agents/acp/connection.ts  # SDK 常驻连接 + 行过滤 + buildClientCapabilities
src/harness/external-agents/acp/updates.ts     # SessionUpdate → SessionEvent / catalog 归约
src/harness/external-agents/acp/ask.ts         # permission/elicitation → AskUserSeam 桥
src/harness/external-agents/acp/session.ts     # ExternalSession 状态机
src/harness/external-agents/runner.ts          # sessions 表/续轮/resume/control/TTL/CAP/LRU/dispose
src/harness/external-agents/transports/acp.ts  # 删除（被 acp/ 子模块取代）
src/harness/external-agents/acp.test.ts        # 删除（覆盖迁入 acp/*.test.ts + runner.acp.test.ts）
src/serve/session-wake.ts                      # arm/log/fire 透传 sessionOptions
src/serve/session.ts                           # armSchedule / schedule seam 类型透传 sessionOptions
src/session/seglog.ts                          # WakeScheduleRecord.sessionOptions 存档/净化
src/taskboard/teammate.ts                      # 长驻会话 pinned + stop 关闭 + 取消映射
src/tui/child-panel.ts                         # notice 分支（plan/脏树提示可读）
src/tui/session.ts                             # dispose 收口 harness
```

---

### Task 1: 依赖与 Node 下限（SDK + zod + engines）

**Files:**
- Modify: `package.json`（`engines.node`、`dependencies`）
- Modify: `docs/DEPS-LEDGER.md`
- Modify: `AGENTS.md`（§1/§13 版本下限三处）、`MANUAL.md:7`、`README.md:13`、`README.en.md:13`、`docs/PLATFORM.md:20`、`docs/Arch-Plan.md:82`、`docs/VERIFY-GUI.md:24`
- Test: `src/harness/external-agents/acp/sdk.test.ts`

**Interfaces:**
- Consumes: 无
- Produces: `@agentclientprotocol/sdk@2.16.1` 可在 CommonJS 产物中 `await import()`；Node 下限 `>=22.12.0`

- [ ] **Step 1: 写失败测试**

```ts
// src/harness/external-agents/acp/sdk.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('ACP SDK 可在 CommonJS 构建产物下加载并暴露连接原语', async () => {
  const sdk = await import('@agentclientprotocol/sdk');
  assert.equal(typeof sdk.client, 'function', 'client() 工厂');
  assert.equal(typeof sdk.ndJsonStream, 'function', 'ndJsonStream()');
  assert.equal(sdk.methods.agent.session.new, 'session/new');
  assert.equal(sdk.methods.agent.session.prompt, 'session/prompt');
  assert.equal(sdk.methods.agent.session.setMode, 'session/set_mode');
  assert.equal(sdk.methods.agent.session.setConfigOption, 'session/set_config_option');
  assert.equal(sdk.methods.client.session.requestPermission, 'session/request_permission');
  assert.equal(sdk.methods.client.elicitation.create, 'elicitation/create');
});
```

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/sdk.test.js`
Expected: FAIL（`Cannot find module '@agentclientprotocol/sdk'`）

- [ ] **Step 3: 安装依赖 + 改引擎下限**

```bash
pnpm add @agentclientprotocol/sdk@2.16.1 zod@^4
```

然后编辑 `package.json`：`"engines": { "node": ">=22.12.0" }`（确认 dependencies 出现 `"@agentclientprotocol/sdk": "2.16.1"` 与 `"zod": "^4.0.0"`）。

`docs/DEPS-LEDGER.md` 表格追加一行：

```markdown
| @agentclientprotocol/sdk + zod（peer） | 外置智能体 ACP 会话连接层（JSON-RPC 校验/流/客户端 handler），收敛于 `harness/external-agents/acp/connection.ts` 动态 import 单点；zod 仅作 SDK peer 依赖，不直接 import | 手写最小 JSON-RPC 泵（v1 `transports/acp.ts` 形态，回退至单轮 prompt） |
```

文档版本下限逐处替换 `22.9` → `22.12`（保持原句式）：

- `AGENTS.md` §1 `Node.js（≥22.9）` → `Node.js（≥22.12）`；§13 `（Node ≥ 22.9）` → `（Node ≥ 22.12）`；`版本下限 Node ≥ 22.9` → `版本下限 Node ≥ 22.12`
- `MANUAL.md:7` `Node.js ≥ 22.9` → `Node.js ≥ 22.12`
- `README.md:13`、`README.en.md:13` badge `%E2%89%A522.9` → `%E2%89%A522.12`
- `docs/PLATFORM.md:20` `Node.js ≥ 22.9` → `Node.js ≥ 22.12`
- `docs/Arch-Plan.md:82` `Node.js ≥ 22.9` → `Node.js ≥ 22.12`
- `docs/VERIFY-GUI.md:24` `Node ≥ 22.9` → `Node ≥ 22.12`

- [ ] **Step 4: 验证通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/sdk.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml docs/DEPS-LEDGER.md AGENTS.md MANUAL.md README.md README.en.md docs/PLATFORM.md docs/Arch-Plan.md docs/VERIFY-GUI.md src/harness/external-agents/acp/sdk.test.ts
git commit -m "chore(deps): 引入 @agentclientprotocol/sdk + zod,Node 下限抬至 22.12(external-acp P0)"
```

---

### Task 2: ACP 连接层（SDK 常驻连接 + 行过滤 + 入向 handler）

**Files:**
- Create: `src/harness/external-agents/acp/connection.ts`
- Create: `src/harness/external-agents/acp/acp-test-fixtures.ts`
- Test: `src/harness/external-agents/acp/connection.test.ts`

**Interfaces:**
- Consumes: `ToolBackend.execInteractive`、`shellQuote`、`Result`
- Produces:
  - `type AcpInboundHandlers = { onUpdate(sessionId: string, update: SessionUpdate): void; onPermission(req: RequestPermissionRequest): Promise<RequestPermissionResponse>; onElicitation(req: CreateElicitationRequest): Promise<CreateElicitationResponse>; onElicitationComplete(elicitationId: string): void }`
  - `interface AcpConnectionHandle { pid: number; agent: ClientContext; closed: Promise<void>; exited: Promise<number>; diag(): string; shutdown(): Promise<void> }`
  - `openAcpConnection(opts: { command; args; cwd?; env?; sandbox; handlers }): Promise<Result<AcpConnectionHandle>>`
  - `buildClientCapabilities(): { elicitation: { form: {}; url: {} } }`
  - 测试夹具：`FakeAcpSandbox`、`flush()`、`waitFor()`

- [ ] **Step 1: 写共享测试夹具**

```ts
// src/harness/external-agents/acp/acp-test-fixtures.ts
import { Writable } from 'stream';
import type { Result } from '../../../result';

/** SDK 帧级 fake 交互进程：execInteractive 返回常开 stdin；写行解析 JSON 帧交 handler；
 *  handler 返回非 undefined 即以同 id 回写一帧；killBackground 置 killed 并默认驱动 onExit(1)（真进程树被杀即退）。 */
export class FakeAcpSandbox {
  readonly name = 'process';
  cmds: string[] = [];
  cwds: Array<string | undefined> = [];
  envs: Array<Record<string, string> | undefined> = [];
  stdinLines: string[] = [];
  killed: number[] = [];
  stdinErrors = 0;
  ended = false;
  autoExitOnKill = true;
  sessionCounter = 0;
  handler: ((frame: Record<string, unknown>, sb: FakeAcpSandbox) => unknown | undefined) | undefined;
  private onData: (chunk: string) => void = () => {};
  private onExit: (code: number) => void = () => {};
  private nextPid = 200;

  async execInteractive(
    cmd: string,
    opts?: { cwd?: string; onData?: (chunk: string) => void; onExit?: (code: number) => void; env?: Record<string, string> },
  ): Promise<Result<{ pid: number; stdin: NodeJS.WritableStream }>> {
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
          let frame: Record<string, unknown>;
          try {
            const parsed: unknown = JSON.parse(t);
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
            frame = parsed as Record<string, unknown>;
          } catch {
            continue;
          }
          const reply = self.handler?.(frame, self);
          if (reply !== undefined) self.send(reply);
        }
        cb();
      },
    });
    stdin.on('error', () => { self.stdinErrors += 1; });
    stdin.on('finish', () => { self.ended = true; });
    return { ok: true, value: { pid, stdin } };
  }

  send(frame: unknown): void {
    this.onData(JSON.stringify(frame) + '\n');
  }

  sendRaw(chunk: string): void {
    this.onData(chunk);
  }

  exit(code: number): void {
    this.onExit(code);
  }

  killBackground(pid: number): void {
    this.killed.push(pid);
    if (this.autoExitOnKill) this.onExit(1);
  }

  requests(method: string): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    for (const l of this.stdinLines) {
      try {
        const f = JSON.parse(l) as Record<string, unknown>;
        if (f['method'] === method) out.push(f);
      } catch { /* ignore */ }
    }
    return out;
  }

  responsesTo(id: unknown): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    for (const l of this.stdinLines) {
      try {
        const f = JSON.parse(l) as Record<string, unknown>;
        if (f['id'] === id && f['method'] === undefined) out.push(f);
      } catch { /* ignore */ }
    }
    return out;
  }
}

export const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

export async function waitFor(cond: () => boolean, label = '等待条件'): Promise<void> {
  for (let i = 0; i < 200 && !cond(); i += 1) await flush();
  if (!cond()) throw new Error(`${label} 未在预期轮内达成`);
}
```

- [ ] **Step 2: 写失败测试**

```ts
// src/harness/external-agents/acp/connection.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CreateElicitationRequest, RequestPermissionRequest, SessionUpdate } from '@agentclientprotocol/sdk';
import type { ToolBackend } from '../../../types';
import { FakeAcpSandbox, flush, waitFor } from './acp-test-fixtures';
import { buildClientCapabilities, openAcpConnection, type AcpInboundHandlers } from './connection';

function makeHandlers(over?: Partial<AcpInboundHandlers>): AcpInboundHandlers {
  return {
    onUpdate: () => {},
    onPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
    onElicitation: async () => ({ action: 'cancel' }),
    onElicitationComplete: () => {},
    ...over,
  };
}

test('connection: initialize 往返、update/elicitation-complete 通知、permission/elicitation 入向请求分派', async () => {
  const sb = new FakeAcpSandbox();
  const updates: Array<{ sessionId: string; update: SessionUpdate }> = [];
  const completed: string[] = [];
  const permissions: RequestPermissionRequest[] = [];
  const elicitations: CreateElicitationRequest[] = [];
  sb.handler = (frame, self) => {
    const method = frame['method'];
    const id = frame['id'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } };
    }
    if (method === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } } });
      self.send({ jsonrpc: '2.0', method: 'elicitation/complete', params: { elicitationId: 'e1' } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    return undefined;
  };
  const opened = await openAcpConnection({
    command: 'dsh',
    args: ['--profile', 'acp'],
    cwd: '/w',
    sandbox: sb as unknown as ToolBackend,
    handlers: makeHandlers({
      onUpdate: (sessionId, update) => updates.push({ sessionId, update }),
      onElicitationComplete: (elicitationId) => completed.push(elicitationId),
      onPermission: async (req) => {
        permissions.push(req);
        return { outcome: { outcome: 'selected', optionId: req.options[0]!.optionId } };
      },
      onElicitation: async (req) => {
        elicitations.push(req);
        return { action: 'decline' };
      },
    }),
  });
  assert.ok(opened.ok, `open 应成功:${opened.ok ? '' : opened.error.message}`);
  const conn = opened.value;
  assert.equal(sb.cmds[0], `'dsh' '--profile' 'acp'`, 'command+args 逐个 shellQuote');
  assert.equal(sb.cwds[0], '/w');
  assert.equal(sb.envs[0], undefined, 'env 缺席零 env 键');

  const init = await conn.agent.request('initialize', { protocolVersion: 1, clientCapabilities: buildClientCapabilities() });
  assert.equal(init.protocolVersion, 1);
  assert.deepEqual(init.agentCapabilities, { loadSession: true });
  const initFrame = sb.requests('initialize')[0]!['params'] as Record<string, unknown>;
  assert.deepEqual(initFrame['clientCapabilities'], { elicitation: { form: {}, url: {} } }, 'initialize 只声明 elicitation（不声明 fs/terminal）');

  sb.send({
    jsonrpc: '2.0',
    id: 101,
    method: 'session/request_permission',
    params: { sessionId: 's1', toolCall: { toolCallId: 'tc1', title: 'Edit file' }, options: [{ optionId: 'allow1', name: 'Allow', kind: 'allow_once' }] },
  });
  await waitFor(() => sb.responsesTo(101).length === 1, 'permission response');
  assert.equal(permissions.length, 1);
  assert.deepEqual(sb.responsesTo(101)[0]!['result'], { outcome: { outcome: 'selected', optionId: 'allow1' } });

  sb.send({
    jsonrpc: '2.0',
    id: 102,
    method: 'elicitation/create',
    params: { sessionId: 's1', mode: 'form', message: 'Your name?', requestedSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name' } } } },
  });
  await waitFor(() => sb.responsesTo(102).length === 1, 'elicitation response');
  assert.equal(elicitations.length, 1);
  assert.deepEqual(sb.responsesTo(102)[0]!['result'], { action: 'decline' });

  const pr = await conn.agent.request('session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'go' }] });
  assert.equal(pr.stopReason, 'end_turn');
  await waitFor(() => updates.length === 1 && completed.length === 1, 'update/complete handlers');
  const first = updates[0]!.update;
  assert.equal(first.sessionUpdate, 'agent_message_chunk');
  if (first.sessionUpdate === 'agent_message_chunk' && first.content.type === 'text') assert.equal(first.content.text, 'hi');
  assert.equal(completed[0], 'e1');
});

test('connection: 行过滤——stderr 噪声与半截/非 JSON 行不进 SDK 流（不产生 -32700 回写）', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = (frame) =>
    frame['method'] === 'initialize' ? { jsonrpc: '2.0', id: frame['id'], result: { protocolVersion: 1 } } : undefined;
  const opened = await openAcpConnection({ command: 'x', args: [], sandbox: sb as unknown as ToolBackend, handlers: makeHandlers() });
  assert.ok(opened.ok);
  const conn = opened.value;
  sb.sendRaw('Warning: stderr noise\nplain text line\n');
  sb.sendRaw('{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"usage_update","used":1,"size":10}}}');
  const init = await conn.agent.request('initialize', { protocolVersion: 1 });
  assert.equal(init.protocolVersion, 1);
  assert.match(conn.diag(), /stderr noise/, '噪声行进 diag 缓冲');
  assert.equal(sb.stdinLines.some((l) => l.includes('-32700')), false, 'SDK 未因噪声行回写 parse error');
});

test('connection: 未注册入向请求（fs/read_text_file）由 SDK 自动回 -32601，连接不挂死', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = (frame) =>
    frame['method'] === 'initialize' ? { jsonrpc: '2.0', id: frame['id'], result: { protocolVersion: 1 } } : undefined;
  const opened = await openAcpConnection({ command: 'x', args: [], sandbox: sb as unknown as ToolBackend, handlers: makeHandlers() });
  assert.ok(opened.ok);
  const conn = opened.value;
  sb.send({ jsonrpc: '2.0', id: 55, method: 'fs/read_text_file', params: { sessionId: 's1', path: '/tmp/a' } });
  await waitFor(() => sb.responsesTo(55).length === 1, '-32601 回包');
  const err = sb.responsesTo(55)[0]!['error'] as Record<string, unknown>;
  assert.equal(err['code'], -32601, '未注册请求回 Method not found');
  const init = await conn.agent.request('initialize', { protocolVersion: 1 });
  assert.equal(init.protocolVersion, 1, '连接仍可用');
});

test('connection: execInteractive 缺席（ssh root）→ NOT_SUPPORTED；env 透传；退出兑现 exited；shutdown 幂等', async () => {
  const ssh = await openAcpConnection({ command: 'x', args: [], sandbox: { name: 'ssh' } as unknown as ToolBackend, handlers: makeHandlers() });
  assert.ok(!ssh.ok);
  assert.equal(ssh.error.code, 'NOT_SUPPORTED');
  assert.equal(ssh.error.message, 'external agents require a local process backend');

  const sb = new FakeAcpSandbox();
  sb.handler = (frame) =>
    frame['method'] === 'initialize' ? { jsonrpc: '2.0', id: frame['id'], result: { protocolVersion: 1 } } : undefined;
  const opened = await openAcpConnection({
    command: 'x',
    args: ['--a'],
    env: { K: 'v' },
    sandbox: sb as unknown as ToolBackend,
    handlers: makeHandlers(),
  });
  assert.ok(opened.ok);
  assert.deepEqual(sb.envs[0], { K: 'v' }, 'env 透传给 execInteractive');
  const conn = opened.value;
  await conn.agent.request('initialize', { protocolVersion: 1 });
  sb.exit(2);
  assert.equal(await conn.exited, 2);
  await conn.shutdown();
  await conn.shutdown();
  await flush();
  assert.equal(sb.stdinErrors, 0, 'shutdown 幂等无 EPIPE');
});
```

- [ ] **Step 3: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/connection.test.js`
Expected: FAIL（`connection.ts` 模块不存在）

- [ ] **Step 4: 实现 connection.ts**

```ts
// src/harness/external-agents/acp/connection.ts
/** ACP 连接层（官方 SDK @agentclientprotocol/sdk）：sandbox.execInteractive 的 stdout/stderr 混流经
 *  按行过滤后接 ndJsonStream → client({ name:'sunshinex' }).connect 常驻；非 `{` 开头的噪声行进有界
 *  diag 缓冲（不进 SDK 流，避免 SDK 回写 -32700 parse error）。入向 handler 只注册
 *  session/request_permission、elicitation/create、session/update、elicitation/complete；fs/*、terminal/*
 *  不注册 → SDK 自动回 -32601（不再挂到 deadline）。 */
import type {
  ClientContext,
  ClientConnection,
  CreateElicitationRequest,
  CreateElicitationResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate,
} from '@agentclientprotocol/sdk';
import { fail, type Result } from '../../../result';
import { shellQuote } from '../../../shellquote';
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

export function buildClientCapabilities(): { elicitation: { form: Record<string, never>; url: Record<string, never> } } {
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
  const onData = (chunk: string): void => {
    lineBuf += chunk;
    let nl = lineBuf.indexOf('\n');
    while (nl >= 0) {
      const line = lineBuf.slice(0, nl);
      lineBuf = lineBuf.slice(nl + 1);
      const trimmed = line.trim();
      if (trimmed !== '') {
        if (trimmed.startsWith('{')) pushLine?.(trimmed);
        else diag = (diag + trimmed + '\n').slice(-DIAG_CAP);
      }
      nl = lineBuf.indexOf('\n');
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
  const cmd = [shellQuote(opts.command), ...opts.args.map(shellQuote)].join(' ');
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
```

- [ ] **Step 5: 跑测确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/connection.test.js`
Expected: PASS（5 例）

- [ ] **Step 6: Commit**

```bash
git add src/harness/external-agents/acp/connection.ts src/harness/external-agents/acp/acp-test-fixtures.ts src/harness/external-agents/acp/connection.test.ts
git commit -m "feat(external-acp): SDK 常驻连接层(行过滤/能力声明/入向 handler/-32601 兜底)"
```

---

### Task 3: ACP 事件与 catalog 归约（updates.ts）

**Files:**
- Create: `src/harness/external-agents/acp/updates.ts`
- Test: `src/harness/external-agents/acp/updates.test.ts`

**Interfaces:**
- Consumes: `SessionUpdate` / `NewSessionResponse` / `SessionConfigOption` / `SessionModeState`（SDK type-only 导入）、`TOOL_RESULT_TEXT_CAP`（`../dialects`）、`SessionEvent`（`../../../types`）
- Produces:
  - `interface AcpConfigOption { id; name; type: 'select' | 'boolean'; category?; currentValue: string | boolean; options?: Array<{ value; name }> }`
  - `interface AcpSessionCatalog { modes?: { currentModeId; availableModes: Array<{ id; name; description? }> }; configOptions: AcpConfigOption[]; commands: string[] }`
  - `emptyCatalog()`、`catalogFromNewSession(res)`、`applyCatalogUpdate(catalog, update)`、`normalizeConfigOptions(options)`
  - `translateUpdate(update, label, ts): { events: SessionEvent[]; replyText?: string }`

- [ ] **Step 1: 写失败测试**

```ts
// src/harness/external-agents/acp/updates.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionUpdate } from '@agentclientprotocol/sdk';
import { applyCatalogUpdate, catalogFromNewSession, emptyCatalog, translateUpdate } from './updates';

test('updates: toolCallId 配对乱序终态（中间态不发），tool-call text=title/name', () => {
  const e1 = translateUpdate({ sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Edit a.ts', kind: 'edit', rawInput: { path: 'a.ts' } } as SessionUpdate, 'L', 1);
  const e2 = translateUpdate({ sessionUpdate: 'tool_call', toolCallId: 'tc2', title: 'Run tests', kind: 'execute' } as SessionUpdate, 'L', 2);
  const mid = translateUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'tc2', status: 'in_progress' } as SessionUpdate, 'L', 3);
  const done2 = translateUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'tc2', status: 'completed' } as SessionUpdate, 'L', 4);
  const fail1 = translateUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'failed' } as SessionUpdate, 'L', 5);
  assert.equal(e1.events[0]!.type, 'tool-call');
  assert.deepEqual(e1.events[0]!.payload, { subagent: 'L', callId: 'tc1', input: { path: 'a.ts' }, kind: 'edit', status: 'pending' });
  assert.equal(e2.events[0]!.payload!.callId, 'tc2');
  assert.deepEqual(mid.events, [], '中间态不发事件');
  assert.deepEqual(done2.events[0]!.payload, { subagent: 'L', callId: 'tc2', ok: true });
  assert.match(done2.events[0]!.text ?? '', /tc2/);
  assert.deepEqual(fail1.events[0]!.payload, { subagent: 'L', callId: 'tc1', ok: false }, 'failed → ok:false，按 toolCallId 而非 FIFO');
});

test('updates: reasoning / plan / plan_update / usage 映射；未知 update 忽略', () => {
  const thought = translateUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } } as SessionUpdate, 'L', 1);
  assert.deepEqual(thought.events[0], { type: 'reasoning', text: 'thinking', payload: { subagent: 'L' }, ts: 1 });
  assert.equal(thought.replyText, undefined);

  const msg = translateUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } as SessionUpdate, 'L', 2);
  assert.deepEqual(msg.events[0], { type: 'token', text: 'hi', payload: { subagent: 'L' }, ts: 2 });
  assert.equal(msg.replyText, 'hi');

  const plan = translateUpdate({ sessionUpdate: 'plan', entries: [{ content: 'A', priority: 'low', status: 'pending' }] } as unknown as SessionUpdate, 'L', 3);
  assert.equal(plan.events[0]!.type, 'notice');
  assert.equal(plan.events[0]!.payload!.kind, 'plan');
  assert.deepEqual(plan.events[0]!.payload!.entries, [{ content: 'A', priority: 'low', status: 'pending' }]);
  assert.match(plan.events[0]!.text ?? '', /Plan:/);

  const planMd = translateUpdate({ sessionUpdate: 'plan_update', plan: { type: 'markdown', planId: 'p1', content: '# Plan\n- do' } } as unknown as SessionUpdate, 'L', 4);
  assert.equal(planMd.events[0]!.text, '# Plan\n- do');
  assert.equal(planMd.events[0]!.payload!.planId, 'p1');

  const usage = translateUpdate({ sessionUpdate: 'usage_update', used: 120, size: 200000, cost: { amount: 0.1, currency: 'USD' } } as SessionUpdate, 'L', 5);
  assert.deepEqual(usage.events[0]!.payload, { subagent: 'L', turnTotal: 120, contextSize: 200000, cost: { amount: 0.1, currency: 'USD' } });

  const unknown = translateUpdate({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'x' } } as SessionUpdate, 'L', 6);
  assert.deepEqual(unknown.events, []);
});

test('updates: catalog 建自 session/new（select 组展开/boolean）并随 mode/config/commands 更新刷新', () => {
  const base = catalogFromNewSession({
    sessionId: 's1',
    modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan', description: 'Plan mode' }] },
    configOptions: [
      { id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] },
      { id: 'thinking', name: 'Thinking', type: 'boolean', category: 'thought_level', currentValue: true },
    ],
  });
  assert.equal(base.modes?.currentModeId, 'default');
  assert.equal(base.modes?.availableModes.length, 2);
  assert.equal(base.configOptions[0]!.type, 'select');
  assert.equal(base.configOptions[0]!.currentValue, 'm1');
  assert.deepEqual(base.configOptions[0]!.options, [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }]);
  assert.equal(base.configOptions[1]!.type, 'boolean');
  assert.equal(base.configOptions[1]!.currentValue, true);

  const grouped = catalogFromNewSession({
    sessionId: 's2',
    configOptions: [
      {
        id: 'model',
        name: 'Model',
        type: 'select',
        currentValue: 'a',
        options: [
          { group: 'fast', name: 'Fast', options: [{ value: 'a', name: 'A' }] },
          { value: 'b', name: 'B' },
        ],
      },
    ],
  });
  assert.deepEqual(grouped.configOptions[0]!.options, [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }], 'select group 展开为扁平选项');

  const withMode = applyCatalogUpdate(base, { sessionUpdate: 'current_mode_update', currentModeId: 'plan' } as SessionUpdate);
  assert.equal(withMode.modes?.currentModeId, 'plan');
  const withConfig = applyCatalogUpdate(withMode, { sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', name: 'Model', type: 'select', currentValue: 'm2', options: [{ value: 'm2', name: 'M2' }] }] } as SessionUpdate);
  assert.equal(withConfig.configOptions[0]!.currentValue, 'm2');
  const withCmd = applyCatalogUpdate(withConfig, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'd' }] } as unknown as SessionUpdate);
  assert.deepEqual(withCmd.commands, ['compact']);
  assert.deepEqual(emptyCatalog(), { configOptions: [], commands: [] });
});
```

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/updates.test.js`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 updates.ts**

```ts
// src/harness/external-agents/acp/updates.ts
/** ACP session/update 与 session/new catalog 的纯归约：不触连接/IO，单测直接喂 SDK schema 形状。
 *  - 流式事件：agent_message_chunk→token、agent_thought_chunk→reasoning、tool_call→tool-call、
 *    tool_call_update（completed/failed）→tool-result（toolCallId 配对，中间态不发）、
 *    plan/plan_update→notice、usage_update→usage；其余忽略。
 *  - catalog：modes/configOptions/commands 随 new/load 响应与 current_mode/config_option/available_commands
 *    update 实时刷新（config select 分组展开为扁平 options）。 */
import type {
  PlanEntry,
  SessionConfigOption,
  SessionConfigSelectOption,
  SessionConfigSelectGroup,
  SessionModeState,
  SessionUpdate,
  UsageUpdate,
} from '@agentclientprotocol/sdk';
import type { SessionEvent } from '../../../types';
import { TOOL_RESULT_TEXT_CAP } from '../dialects';

export interface AcpConfigOptionOption {
  value: string;
  name: string;
}

export interface AcpConfigOption {
  id: string;
  name: string;
  type: 'select' | 'boolean';
  category?: string;
  currentValue: string | boolean;
  options?: AcpConfigOptionOption[];
}

export interface AcpSessionCatalog {
  modes?: { currentModeId: string; availableModes: Array<{ id: string; name: string; description?: string }> };
  configOptions: AcpConfigOption[];
  commands: string[];
}

export function emptyCatalog(): AcpSessionCatalog {
  return { configOptions: [], commands: [] };
}

function normalizeModes(modes: SessionModeState | null | undefined): AcpSessionCatalog['modes'] {
  if (modes === undefined || modes === null) return undefined;
  return {
    currentModeId: modes.currentModeId,
    availableModes: modes.availableModes.map((m) => ({
      id: m.id,
      name: m.name,
      ...(typeof m.description === 'string' && m.description !== '' ? { description: m.description } : {}),
    })),
  };
}

function flattenSelectOptions(options: Array<SessionConfigSelectOption | SessionConfigSelectGroup>): AcpConfigOptionOption[] {
  const out: AcpConfigOptionOption[] = [];
  for (const item of options) {
    if ('group' in item) {
      for (const o of item.options) out.push({ value: o.value, name: o.name });
    } else {
      out.push({ value: item.value, name: item.name });
    }
  }
  return out;
}

export function normalizeConfigOptions(options: Array<SessionConfigOption> | null | undefined): AcpConfigOption[] {
  if (options === undefined || options === null) return [];
  return options.map((o) => {
    const common = {
      id: o.id,
      name: o.name,
      ...(typeof o.category === 'string' && o.category !== '' ? { category: o.category } : {}),
    };
    if (o.type === 'boolean') {
      return { ...common, type: 'boolean' as const, currentValue: o.currentValue };
    }
    return {
      ...common,
      type: 'select' as const,
      currentValue: o.currentValue,
      options: flattenSelectOptions(o.options as Array<SessionConfigSelectOption | SessionConfigSelectGroup>),
    };
  });
}

export function catalogFromNewSession(res: {
  modes?: SessionModeState | null;
  configOptions?: Array<SessionConfigOption> | null;
}): AcpSessionCatalog {
  const modes = normalizeModes(res.modes);
  return {
    ...(modes !== undefined ? { modes } : {}),
    configOptions: normalizeConfigOptions(res.configOptions),
    commands: [],
  };
}

export function applyCatalogUpdate(catalog: AcpSessionCatalog, update: SessionUpdate): AcpSessionCatalog {
  switch (update.sessionUpdate) {
    case 'current_mode_update': {
      if (catalog.modes === undefined) return catalog;
      if (catalog.modes.currentModeId === update.currentModeId) return catalog;
      return { ...catalog, modes: { ...catalog.modes, currentModeId: update.currentModeId } };
    }
    case 'config_option_update':
      return { ...catalog, configOptions: normalizeConfigOptions(update.configOptions) };
    case 'available_commands_update':
      return { ...catalog, commands: update.availableCommands.map((c) => c.name) };
    default:
      return catalog;
  }
}

function planText(entries: ReadonlyArray<Pick<PlanEntry, 'content' | 'status'>>): string {
  return ['Plan:', ...entries.map((e) => `- [${e.status}] ${e.content}`)].join('\n');
}

export interface UpdateEffect {
  events: SessionEvent[];
  replyText?: string;
}

export function translateUpdate(update: SessionUpdate, label: string, ts: number): UpdateEffect {
  const events: SessionEvent[] = [];
  switch (update.sessionUpdate) {
    case 'agent_message_chunk': {
      if (update.content.type !== 'text') return { events };
      const text = update.content.text;
      events.push({ type: 'token', text, payload: { subagent: label }, ts });
      return { events, replyText: text };
    }
    case 'agent_thought_chunk': {
      if (update.content.type !== 'text') return { events };
      events.push({ type: 'reasoning', text: update.content.text, payload: { subagent: label }, ts });
      return { events };
    }
    case 'tool_call': {
      events.push({
        type: 'tool-call',
        text: update.title !== '' ? update.title : 'tool',
        payload: {
          subagent: label,
          callId: update.toolCallId,
          ...(update.rawInput !== undefined ? { input: update.rawInput } : {}),
          ...(update.kind !== undefined && update.kind !== null ? { kind: update.kind } : {}),
          status: 'pending',
        },
        ts,
      });
      return { events };
    }
    case 'tool_call_update': {
      if (update.status !== 'completed' && update.status !== 'failed') return { events };
      events.push({
        type: 'tool-result',
        text: JSON.stringify(update).slice(0, TOOL_RESULT_TEXT_CAP),
        payload: { subagent: label, callId: update.toolCallId, ok: update.status === 'completed' },
        ts,
      });
      return { events };
    }
    case 'plan': {
      events.push({ type: 'notice', text: planText(update.entries), payload: { subagent: label, kind: 'plan', entries: update.entries }, ts });
      return { events };
    }
    case 'plan_update': {
      const plan = update.plan;
      if (plan.type === 'items') {
        events.push({ type: 'notice', text: planText(plan.entries), payload: { subagent: label, kind: 'plan', planId: plan.planId, entries: plan.entries }, ts });
      } else if (plan.type === 'markdown') {
        events.push({ type: 'notice', text: plan.content, payload: { subagent: label, kind: 'plan', planId: plan.planId }, ts });
      }
      return { events };
    }
    case 'usage_update': {
      const u: UsageUpdate = update;
      events.push({
        type: 'usage',
        payload: {
          subagent: label,
          turnTotal: u.used,
          contextSize: u.size,
          ...(u.cost !== undefined && u.cost !== null ? { cost: u.cost } : {}),
        },
        ts,
      });
      return { events };
    }
    default:
      return { events };
  }
}
```

- [ ] **Step 4: 跑测确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/updates.test.js`
Expected: PASS（3 例）

- [ ] **Step 5: Commit**

```bash
git add src/harness/external-agents/acp/updates.ts src/harness/external-agents/acp/updates.test.ts
git commit -m "feat(external-acp): SessionUpdate/catalog 归约(toolCallId 配对/reasoning/plan/usage)"
```

---

### Task 4: 双向 ask 桥（permission 与 elicitation → AskUserSeam）

**Files:**
- Create: `src/harness/external-agents/acp/ask.ts`
- Test: `src/harness/external-agents/acp/ask.test.ts`

**Interfaces:**
- Consumes: `AskUserSeam`/`AskUserRequest`/`AskUserAnswer`（`../../../types`）、`t`（`../../../i18n`）、SDK permission/elicitation types
- Produces:
  - `type ApprovalPolicy = 'ask' | 'deny' | 'allow'`
  - `decidePermission(opts: { options; toolCall?; policy; ask?; agentName; sessionLabel }): Promise<RequestPermissionResponse>`
  - `handleElicitation(req: CreateElicitationRequest, deps: { ask?: AskUserSeam; sessionLabel: string }): Promise<CreateElicitationResponse>`

- [ ] **Step 1: 写失败测试**

```ts
// src/harness/external-agents/acp/ask.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../../i18n';
import type { AskUserAnswer, AskUserRequest, AskUserSeam } from '../../../types';
import { decidePermission, handleElicitation } from './ask';

setLanguage('en'); // 单测直跑不依赖 SUNSHINEX_LANGUAGE；t() 标签按 en 断言

const OPTS = [
  { optionId: 'r-once', name: 'Reject once', kind: 'reject_once' as const },
  { optionId: 'a-always', name: 'Allow always', kind: 'allow_always' as const },
  { optionId: 'a-once', name: 'Allow once', kind: 'allow_once' as const },
];

test('decidePermission: allow 优先 allow_once→allow_always→首个非 reject；deny 优先 reject_once→reject_always→cancelled；headless 按 deny', async () => {
  const allow = await decidePermission({ options: OPTS, policy: 'allow', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(allow, { outcome: { outcome: 'selected', optionId: 'a-once' } });
  const onlyAlways = await decidePermission({ options: [OPTS[1]!, OPTS[0]!], policy: 'allow', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(onlyAlways, { outcome: { outcome: 'selected', optionId: 'a-always' } });
  const fallback = await decidePermission({ options: [{ optionId: 'z', name: 'Z', kind: 'allow_once' }, OPTS[0]!], policy: 'allow', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(fallback, { outcome: { outcome: 'selected', optionId: 'z' } });

  const deny = await decidePermission({ options: OPTS, policy: 'deny', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(deny, { outcome: { outcome: 'selected', optionId: 'r-once' } });
  const onlyRejectAlways = await decidePermission({ options: [{ optionId: 'ra', name: 'RA', kind: 'reject_always' }], policy: 'deny', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(onlyRejectAlways, { outcome: { outcome: 'selected', optionId: 'ra' } });
  const none = await decidePermission({ options: [{ optionId: 'a', name: 'A', kind: 'allow_once' }], policy: 'deny', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(none, { outcome: { outcome: 'cancelled' } });

  const headless = await decidePermission({ options: OPTS, policy: 'ask', agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(headless, { outcome: { outcome: 'selected', optionId: 'r-once' } }, 'seam 缺席按 deny');
});

test('decidePermission: ask 弹卡带 toolCall.title/agentName/askedBy，选中按 label 反查 optionId；dismissed/异常→cancelled', async () => {
  const seen: AskUserRequest[] = [];
  const ask: AskUserSeam = async (req) => {
    seen.push(req);
    return { type: 'selected', labels: ['Allow always'] };
  };
  const res = await decidePermission({
    options: OPTS,
    toolCall: { toolCallId: 'tc1', title: 'Edit a.ts' },
    policy: 'ask',
    ask,
    agentName: 'DeepSeek Harness',
    sessionLabel: 'L',
  });
  assert.deepEqual(res, { outcome: { outcome: 'selected', optionId: 'a-always' } });
  assert.equal(seen[0]!.question, 'External agent "DeepSeek Harness" requests permission: Edit a.ts');
  assert.deepEqual(seen[0]!.options.map((o) => o.label), ['Reject once', 'Allow always', 'Allow once'], '保持 agent 选项顺序');
  assert.deepEqual(seen[0]!.askedBy, { label: 'L' });
  assert.equal(seen[0]!.multiple, false);

  const dismissed: AskUserSeam = async () => ({ type: 'dismissed' });
  const d = await decidePermission({ options: OPTS, policy: 'ask', ask: dismissed, agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(d, { outcome: { outcome: 'cancelled' } }, 'dismissed → cancelled');
  const boom: AskUserSeam = async () => { throw new Error('seam failed'); };
  const b = await decidePermission({ options: OPTS, policy: 'ask', ask: boom, agentName: 'X', sessionLabel: 'L' });
  assert.deepEqual(b, { outcome: { outcome: 'cancelled' } }, 'seam 异常 → cancelled');
});

test('handleElicitation form: enum 单项直取值 / 多项弹卡、string 自定义、boolean Yes/No、array 多选、number 重问一次', async () => {
  const seen: AskUserRequest[] = [];
  const answers: AskUserAnswer[] = [];
  const ask: AskUserSeam = async (req) => {
    seen.push(req);
    const next = answers.shift();
    if (next === undefined) throw new Error('unexpected ask');
    return next;
  };
  const request = {
    sessionId: 's1',
    mode: 'form',
    message: 'Configure deploy',
    requestedSchema: {
      type: 'object',
      properties: {
        env: { type: 'string', title: 'Environment', enum: ['prod'] },
        region: { type: 'string', title: 'Region', oneOf: [{ const: 'us', title: 'US' }, { const: 'eu', title: 'EU' }] },
        note: { type: 'string', title: 'Note', description: 'optional memo' },
        dryRun: { type: 'boolean', title: 'Dry run?' },
        tags: { type: 'array', title: 'Tags', items: { type: 'string', enum: ['a', 'b', 'c'] } },
        retries: { type: 'integer', title: 'Retries' },
      },
    },
  } as unknown as Parameters<typeof handleElicitation>[0];
  answers.push(
    { type: 'selected', labels: ['EU'] },
    { type: 'custom', text: 'ship it' },
    { type: 'selected', labels: ['Yes'] },
    { type: 'selected', labels: ['a', 'c'] },
    { type: 'custom', text: 'abc' },
    { type: 'custom', text: '3' },
  );
  const res = await handleElicitation(request, { ask, sessionLabel: 'L' });
  assert.deepEqual(res, {
    action: 'accept',
    content: { env: 'prod', region: 'eu', note: 'ship it', dryRun: true, tags: ['a', 'c'], retries: 3 },
  });
  assert.equal(seen.length, 6, 'env 单项不弹卡，其余 6 字段逐字段弹卡（number 重试一次计入）');
  assert.match(seen[0]!.question, /Configure deploy/);
  assert.match(seen[0]!.question, /Region/);
  assert.deepEqual(seen[0]!.options, [{ label: 'US' }, { label: 'EU' }]);
  assert.deepEqual(seen[1]!.options, [{ label: 'Enter a value' }, { label: 'Other…' }], '自由文本按 allowCustom 合成');
  assert.equal(seen[1]!.customIndex, 1);
  assert.deepEqual(seen[2]!.options, [{ label: 'Yes' }, { label: 'No' }]);
  assert.equal(seen[3]!.multiple, true);
  assert.deepEqual(seen[3]!.options, [{ label: 'a' }, { label: 'b' }, { label: 'c' }]);
  assert.deepEqual(seen[0]!.askedBy, { label: 'L' });
});

test('handleElicitation: dismissed→cancel；>8 字段/不支持类型/number 两次非数字→decline；url 卡 accept/decline；headless→cancel', async () => {
  const cancelReq = {
    sessionId: 's1',
    mode: 'form',
    message: 'Q',
    requestedSchema: { type: 'object', properties: { a: { type: 'string', title: 'A' }, b: { type: 'string', title: 'B' } } },
  } as unknown as Parameters<typeof handleElicitation>[0];
  const dismissed: AskUserSeam = async () => ({ type: 'dismissed' });
  assert.deepEqual(await handleElicitation(cancelReq, { ask: dismissed, sessionLabel: 'L' }), { action: 'cancel' });

  const tooMany = {
    sessionId: 's1',
    mode: 'form',
    message: 'Q',
    requestedSchema: { type: 'object', properties: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, { type: 'string' }])) },
  } as unknown as Parameters<typeof handleElicitation>[0];
  assert.deepEqual(await handleElicitation(tooMany, { ask: dismissed, sessionLabel: 'L' }), { action: 'decline' });

  const unsupported = {
    sessionId: 's1',
    mode: 'form',
    message: 'Q',
    requestedSchema: { type: 'object', properties: { obj: { type: 'object' } } },
  } as unknown as Parameters<typeof handleElicitation>[0];
  assert.deepEqual(await handleElicitation(unsupported, { ask: dismissed, sessionLabel: 'L' }), { action: 'decline' });

  let calls = 0;
  const badNum: AskUserSeam = async () => {
    calls += 1;
    return calls === 1 ? { type: 'custom', text: 'x' } : { type: 'dismissed' };
  };
  const numReq = {
    sessionId: 's1',
    mode: 'form',
    message: 'Q',
    requestedSchema: { type: 'object', properties: { n: { type: 'number' } } },
  } as unknown as Parameters<typeof handleElicitation>[0];
  assert.deepEqual(await handleElicitation(numReq, { ask: badNum, sessionLabel: 'L' }), { action: 'cancel' }, '第二次 dismissed → cancel');

  const urlReq = { sessionId: 's1', mode: 'url', message: 'Sign in', elicitationId: 'e1', url: 'https://example.com/auth' } as unknown as Parameters<typeof handleElicitation>[0];
  const seen: AskUserRequest[] = [];
  const acceptUrl: AskUserSeam = async (req) => {
    seen.push(req);
    return { type: 'selected', labels: ['Done'] };
  };
  assert.deepEqual(await handleElicitation(urlReq, { ask: acceptUrl, sessionLabel: 'L' }), { action: 'accept' });
  assert.match(seen[0]!.question, /Sign in\nhttps:\/\/example\.com\/auth/);
  const declineUrl: AskUserSeam = async () => ({ type: 'selected', labels: ['Decline'] });
  assert.deepEqual(await handleElicitation(urlReq, { ask: declineUrl, sessionLabel: 'L' }), { action: 'decline' });
  assert.deepEqual(await handleElicitation(urlReq, { sessionLabel: 'L' }), { action: 'cancel' }, 'headless 无 seam → cancel');
});
```

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/ask.test.js`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 ask.ts**

```ts
// src/harness/external-agents/acp/ask.ts
/** ACP 双向 ask 桥：
 *  - session/request_permission：按 approval 策略自动选择或弹 AskUserSeam 卡；选「allow」优先
 *    allow_once→allow_always→首个非 reject；「deny」优先 reject_once→reject_always→cancelled；
 *    seam 缺席按 deny；seam 异常/弃权按 cancelled。
 *  - elicitation/create：form 逐字段弹卡（枚举/自由文本/数字/布尔/多选 array），>8 字段或未支持类型
 *    decline；url 单卡 accept/decline；headless → cancel。 */
import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
  PermissionOption,
  RequestPermissionResponse,
  ToolCallUpdate,
} from '@agentclientprotocol/sdk';
import { t } from '../../../i18n';
import type { AskUserAnswer, AskUserRequest, AskUserSeam } from '../../../types';

export type ApprovalPolicy = 'ask' | 'deny' | 'allow';

export interface PermissionDecisionOpts {
  options: PermissionOption[];
  toolCall?: ToolCallUpdate | null;
  policy: ApprovalPolicy;
  ask?: AskUserSeam;
  agentName: string;
  sessionLabel: string;
}

export async function decidePermission(opts: PermissionDecisionOpts): Promise<RequestPermissionResponse> {
  const cancelled: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } };
  const selected = (optionId: string): RequestPermissionResponse => ({ outcome: { outcome: 'selected', optionId } });
  const byKind = (kind: PermissionOption['kind']): PermissionOption | undefined => opts.options.find((o) => o.kind === kind);
  const autoAllow = (): PermissionOption | undefined => byKind('allow_once') ?? byKind('allow_always') ?? opts.options.find((o) => !o.kind.startsWith('reject'));
  const autoDeny = (): PermissionOption | undefined => byKind('reject_once') ?? byKind('reject_always');
  if (opts.policy === 'allow') {
    const pick = autoAllow();
    return pick !== undefined ? selected(pick.optionId) : cancelled;
  }
  if (opts.policy === 'deny' || opts.ask === undefined) {
    const pick = autoDeny();
    return pick !== undefined ? selected(pick.optionId) : cancelled;
  }
  const title = typeof opts.toolCall?.title === 'string' && opts.toolCall.title !== '' ? `: ${opts.toolCall.title}` : '';
  const req: AskUserRequest = {
    question: `External agent "${opts.agentName}" requests permission${title}`,
    options: opts.options.map((o) => ({ label: o.name })),
    multiple: false,
    askedBy: { label: opts.sessionLabel },
  };
  let answer: AskUserAnswer;
  try {
    answer = await opts.ask(req);
  } catch {
    return cancelled;
  }
  if (answer.type !== 'selected' || answer.labels.length === 0) return cancelled;
  const picked = opts.options.find((o) => o.name === answer.labels[0]);
  return picked !== undefined ? selected(picked.optionId) : cancelled;
}

export interface ElicitationDeps {
  ask?: AskUserSeam;
  sessionLabel: string;
}

type FieldValue = string | number | boolean | string[];
type FormResult = { action: 'accept'; content: Record<string, FieldValue> } | { action: 'decline' } | { action: 'cancel' };

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function stringChoices(raw: Record<string, unknown>): Array<{ value: string; label: string }> | undefined {
  if (Array.isArray(raw['enum'])) {
    const values = raw['enum'].filter((x): x is string => typeof x === 'string');
    if (values.length > 0) return values.map((value) => ({ value, label: value }));
  }
  for (const key of ['oneOf', 'anyOf'] as const) {
    const list = raw[key];
    if (!Array.isArray(list)) continue;
    const out: Array<{ value: string; label: string }> = [];
    for (const item of list) {
      const rec = asRecord(item);
      if (rec !== undefined && typeof rec['const'] === 'string') {
        out.push({ value: rec['const'], label: typeof rec['title'] === 'string' && rec['title'] !== '' ? rec['title'] : rec['const'] });
      }
    }
    if (out.length > 0) return out;
  }
  return undefined;
}

function fieldQuestion(message: string, raw: Record<string, unknown>, key: string): string {
  const title = typeof raw['title'] === 'string' && raw['title'] !== '' ? raw['title'] : key;
  const desc = typeof raw['description'] === 'string' && raw['description'] !== '' ? raw['description'] : undefined;
  return [message, title, ...(desc !== undefined ? [desc] : [])].join('\n');
}

async function askText(ask: AskUserSeam, question: string, askedBy: { label: string }): Promise<string | undefined> {
  const answer = await ask({
    question,
    options: [{ label: t('Enter a value', '输入内容') }, { label: 'Other…' }],
    customIndex: 1,
    askedBy,
  });
  if (answer.type === 'custom') {
    const text = answer.text.trim();
    return text === '' ? undefined : text;
  }
  return undefined;
}

async function elicitationForm(req: Extract<CreateElicitationRequest, { mode: 'form' }>, ask: AskUserSeam, askedBy: { label: string }): Promise<FormResult> {
  const props = req.requestedSchema.properties ?? {};
  const entries = Object.entries(props);
  if (entries.length > 8) return { action: 'decline' };
  const values: Record<string, FieldValue> = {};
  for (const [key, prop] of entries) {
    const raw = asRecord(prop);
    if (raw === undefined) return { action: 'decline' };
    const question = fieldQuestion(req.message, raw, key);
    const type = raw['type'];
    if (type === 'string') {
      const choices = stringChoices(raw);
      if (choices !== undefined) {
        if (choices.length === 1) {
          values[key] = choices[0]!.value;
          continue;
        }
        const answer = await ask({
          question,
          options: choices.map((c) => ({ label: c.label })),
          ...(choices.length > 8 ? { filterable: true } : {}),
          askedBy,
        });
        if (answer.type !== 'selected' || answer.labels.length === 0) return { action: 'cancel' };
        const picked = choices.find((c) => c.label === answer.labels[0]);
        if (picked === undefined) return { action: 'cancel' };
        values[key] = picked.value;
        continue;
      }
      const text = await askText(ask, question, askedBy);
      if (text === undefined) return { action: 'cancel' };
      values[key] = text;
      continue;
    }
    if (type === 'number' || type === 'integer') {
      let parsed: number | undefined;
      for (let attempt = 0; attempt < 2 && parsed === undefined; attempt += 1) {
        const text = await askText(ask, question, askedBy);
        if (text === undefined) return { action: 'cancel' };
        const n = Number(text);
        if (Number.isFinite(n) && (type !== 'integer' || Number.isInteger(n))) parsed = n;
        else if (attempt === 1) return { action: 'decline' };
      }
      if (parsed === undefined) return { action: 'decline' };
      values[key] = parsed;
      continue;
    }
    if (type === 'boolean') {
      const yes = t('Yes', '是');
      const no = t('No', '否');
      const answer = await ask({ question, options: [{ label: yes }, { label: no }], askedBy });
      if (answer.type !== 'selected' || answer.labels.length === 0) return { action: 'cancel' };
      values[key] = answer.labels[0] === yes;
      continue;
    }
    if (type === 'array') {
      const items = asRecord(raw['items']);
      const choices = items !== undefined ? stringChoices(items) : undefined;
      if (choices === undefined) return { action: 'decline' };
      if (choices.length === 1) {
        values[key] = [choices[0]!.value];
        continue;
      }
      const answer = await ask({
        question,
        options: choices.map((c) => ({ label: c.label })),
        multiple: true,
        ...(choices.length > 8 ? { filterable: true } : {}),
        askedBy,
      });
      if (answer.type !== 'selected' || answer.labels.length === 0) return { action: 'cancel' };
      const picked: string[] = [];
      for (const label of answer.labels) {
        const hit = choices.find((c) => c.label === label);
        if (hit !== undefined) picked.push(hit.value);
      }
      if (picked.length === 0) return { action: 'cancel' };
      values[key] = picked;
      continue;
    }
    return { action: 'decline' };
  }
  return { action: 'accept', content: values };
}

export async function handleElicitation(req: CreateElicitationRequest, deps: ElicitationDeps): Promise<CreateElicitationResponse> {
  if (deps.ask === undefined) return { action: 'cancel' };
  const askedBy = { label: deps.sessionLabel };
  if (req.mode === 'form') {
    const r = await elicitationForm(req as Extract<CreateElicitationRequest, { mode: 'form' }>, deps.ask, askedBy);
    return r;
  }
  if (req.mode === 'url' && 'url' in req && typeof (req as { url?: unknown }).url === 'string') {
    const url = (req as { url: string }).url;
    const done = t('Done', '已完成');
    const decline = t('Decline', '拒绝');
    const answer = await deps.ask({
      question: `${req.message}\n${url}`,
      options: [{ label: done }, { label: decline }],
      askedBy,
    });
    return answer.type === 'selected' && answer.labels[0] === done ? { action: 'accept' } : { action: 'decline' };
  }
  return { action: 'decline' };
}
```

- [ ] **Step 4: 跑测确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/ask.test.js`
Expected: PASS（4 例）

- [ ] **Step 5: Commit**

```bash
git add src/harness/external-agents/acp/ask.ts src/harness/external-agents/acp/ask.test.ts
git commit -m "feat(external-acp): permission/elicitation → AskUserSeam 双向桥"
```

---

### Task 5: `ExternalSession` 核心状态机（start / prompt / cancel / close）

**Files:**
- Modify: `src/types.ts`（加 `ExternalSessionOptions`）
- Modify: `src/config/termination-config.ts`（三个新 env 解析 + 常量）
- Create: `src/harness/external-agents/acp/session.ts`
- Test: `src/harness/external-agents/acp/session.test.ts`
- Test: `src/config/termination-config.test.ts`（扩）

**Interfaces:**
- Consumes: `openAcpConnection` / `buildClientCapabilities`（Task 2）、`translateUpdate` / `applyCatalogUpdate` / `catalogFromNewSession` / `emptyCatalog`（Task 3）、`decidePermission` / `handleElicitation` / `ApprovalPolicy`（Task 4）
- Produces:
  - `type SessionState = 'starting' | 'ready' | 'turn' | 'cancelling' | 'closing' | 'dead'`
  - `interface ExternalSessionInit { key; spec; cwd; sandbox; ask?; onEvent?; approval?; resumeSessionId?; settle?; cancelGraceMs? }`
  - `class ExternalSession { readonly key; readonly specId; state; sessionId?; capabilities?; catalog; approval; lastActivityAt; startedAt; cwd; pinned; worktreeKept?; setApproval(); setOnEvent(); start(); prompt(text, { deadlineAt; signal?; label? }); cancel(); close(); canResume(); }`
  - env: `EXTERNAL_SESSION_CAP_DEFAULT = 12`、`EXTERNAL_SESSION_TTL_MS_DEFAULT = 30*60_000`、`EXTERNAL_CANCEL_GRACE_MS_DEFAULT = 5000` + `externalSessionCapEnv` / `externalSessionTtlMsEnv` / `externalCancelGraceMsEnv`
  - `src/types.ts`：`export interface ExternalSessionOptions { model?: string; mode?: string; config?: Record<string, string | boolean> }`

- [ ] **Step 1: 写失败测试（session.test.ts）**

```ts
// src/harness/external-agents/acp/session.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AskUserRequest, AskUserSeam, SessionEvent, ToolBackend } from '../../../types';
import type { ExternalAgentSpec } from '../../../config/external-agents';
import { FakeAcpSandbox, flush, waitFor } from './acp-test-fixtures';
import { ExternalSession } from './session';

const SPEC: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: ['--profile', 'acp'], dialect: 'acp', enabled: true };

function baseHandler(): (frame: Record<string, unknown>, sb: FakeAcpSandbox) => unknown | undefined {
  return (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } };
    }
    if (method === 'session/new') {
      self.sessionCounter += 1;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          sessionId: `s-${self.sessionCounter}`,
          modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] },
          configOptions: [{ id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] }],
        },
      };
    }
    return undefined;
  };
}

function makeSession(sb: FakeAcpSandbox, over?: Partial<{ spec: ExternalAgentSpec; ask: AskUserSeam; onEvent: (e: SessionEvent) => void; cancelGraceMs: number; settle: (cwd: string) => string | undefined; resumeSessionId: string; approval: 'ask' | 'deny' | 'allow' }>): ExternalSession {
  return new ExternalSession({
    key: 'L',
    spec: over?.spec ?? SPEC,
    cwd: '/w',
    sandbox: sb as unknown as ToolBackend,
    ...(over?.ask !== undefined ? { ask: over.ask } : {}),
    ...(over?.onEvent !== undefined ? { onEvent: over.onEvent } : {}),
    ...(over?.cancelGraceMs !== undefined ? { cancelGraceMs: over.cancelGraceMs } : {}),
    ...(over?.settle !== undefined ? { settle: over.settle } : {}),
    ...(over?.resumeSessionId !== undefined ? { resumeSessionId: over.resumeSessionId } : {}),
    ...(over?.approval !== undefined ? { approval: over.approval } : {}),
  });
}

test('session: start 握手（initialize+clientCapabilities → session/new {cwd,mcpServers:[]}）并建 catalog；prompt 发 prompt 字段、聚合 reply、事件按 toolCallId 配对', async () => {
  const sb = new FakeAcpSandbox();
  const promptIdRef: { id?: unknown } = {};
  sb.handler = (frame, self) => {
    const base = baseHandler();
    const method = frame['method'];
    if (method === 'session/prompt') {
      promptIdRef.id = frame['id'];
      const params = frame['params'] as Record<string, unknown>;
      assert.deepEqual(params['prompt'], [{ type: 'text', text: 'do it' }], 'prompt 字段名（不是 content）');
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ACP ' } } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'plan it' } } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Edit a.ts', kind: 'edit', rawInput: { path: 'a.ts' } } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call', toolCallId: 'tc2', title: 'Run' } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc2', status: 'completed' } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'failed' } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply' } } } });
      return { jsonrpc: '2.0', id: frame['id'], result: { stopReason: 'end_turn' } };
    }
    return base(frame, self);
  };
  const events: SessionEvent[] = [];
  const sess = makeSession(sb, { onEvent: (e) => events.push(e) });
  const started = await sess.start();
  assert.ok(started.ok, `start 应成功:${started.ok ? '' : started.error.message}`);
  assert.equal(sess.state, 'ready');
  assert.equal(sess.sessionId, 's-1');
  assert.equal(sess.catalog.modes?.currentModeId, 'default');
  assert.equal(sb.cmds[0], `'dsh' '--profile' 'acp'`);
  assert.equal(sb.cwds[0], '/w');
  const initReq = sb.requests('initialize')[0]!;
  const initParams = initReq['params'] as Record<string, unknown>;
  assert.equal(initParams['protocolVersion'], 1);
  assert.deepEqual(initParams['clientCapabilities'], { elicitation: { form: {}, url: {} } });
  const newReq = sb.requests('session/new')[0]!;
  assert.deepEqual(newReq['params'], { cwd: '/w', mcpServers: [] });

  const r = await sess.prompt('do it', { deadlineAt: Date.now() + 5000, label: 'L' });
  assert.ok(r.ok, `prompt 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(r.value, { reply: 'ACP reply', tokens: 0, stopReason: 'end_turn' });
  assert.equal(sess.state, 'ready', 'turn 收束回 ready（会话保留）');
  const promptReq = sb.requests('session/prompt')[0]!;
  assert.equal((promptReq['params'] as Record<string, unknown>)['sessionId'], 's-1');
  const types = events.map((e) => e.type);
  assert.deepEqual(types, ['token', 'reasoning', 'tool-call', 'tool-call', 'tool-result', 'tool-result', 'token']);
  assert.equal(events[1]!.text, 'plan it');
  assert.equal(events[2]!.payload!.callId, 'tc1');
  assert.equal(events[2]!.text, 'Edit a.ts');
  assert.equal(events[4]!.payload!.callId, 'tc2');
  assert.equal(events[4]!.payload!.ok, true);
  assert.equal(events[5]!.payload!.callId, 'tc1');
  assert.equal(events[5]!.payload!.ok, false, 'failed 终态 ok:false');
  assert.ok(events.every((e) => e.payload?.subagent === 'L'), 'payload.subagent=事件标签');
});

test('session: stopReason=cancelled 即使有半截 reply 也 ABORTED；空 reply 正常结束 → EXTERNAL finished without a reply', async () => {
  const sb1 = new FakeAcpSandbox();
  sb1.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'half' } } } });
      return { jsonrpc: '2.0', id: frame['id'], result: { stopReason: 'cancelled' } };
    }
    return baseHandler()(frame, self);
  };
  const s1 = makeSession(sb1);
  assert.ok((await s1.start()).ok);
  const r1 = await s1.prompt('p', { deadlineAt: Date.now() + 5000 });
  assert.ok(!r1.ok);
  assert.equal(r1.error.code, 'ABORTED');

  const sb2 = new FakeAcpSandbox();
  sb2.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') return { jsonrpc: '2.0', id: frame['id'], result: { stopReason: 'end_turn' } };
    return baseHandler()(frame, self);
  };
  const s2 = makeSession(sb2);
  assert.ok((await s2.start()).ok);
  const r2 = await s2.prompt('p', { deadlineAt: Date.now() + 5000 });
  assert.ok(!r2.ok);
  assert.equal(r2.error.code, 'EXTERNAL');
  assert.match(r2.error.message, /finished without a reply/);
});

test('session: prompt 错误帧 / 进程退出 / deadline / abort→cancel 宽限 / cancel 超时升级 close', async () => {
  const sbErr = new FakeAcpSandbox();
  sbErr.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') return { jsonrpc: '2.0', id: frame['id'], error: { code: -32000, message: 'agent boom' } };
    return baseHandler()(frame, self);
  };
  const sErr = makeSession(sbErr);
  assert.ok((await sErr.start()).ok);
  const rErr = await sErr.prompt('p', { deadlineAt: Date.now() + 5000 });
  assert.ok(!rErr.ok);
  assert.equal(rErr.error.code, 'EXTERNAL');
  assert.match(rErr.error.message, /session\/prompt failed: agent boom/);

  const sbExit = new FakeAcpSandbox();
  let promptId: unknown;
  sbExit.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') {
      promptId = frame['id'];
      return undefined;
    }
    return baseHandler()(frame, self);
  };
  const sExit = makeSession(sbExit);
  assert.ok((await sExit.start()).ok);
  const pExit = sExit.prompt('p', { deadlineAt: Date.now() + 5000 });
  await waitFor(() => promptId !== undefined, 'prompt sent');
  sbExit.exit(2);
  const rExit = await pExit;
  assert.ok(!rExit.ok);
  assert.equal(rExit.error.code, 'EXTERNAL');
  assert.match(rExit.error.message, /failed \(exit 2\)/);
  assert.equal(sExit.state, 'dead');

  const sbDl = new FakeAcpSandbox();
  let dlPromptId: unknown;
  sbDl.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') { dlPromptId = frame['id']; return undefined; }
    return baseHandler()(frame, self);
  };
  const sDl = makeSession(sbDl);
  assert.ok((await sDl.start()).ok);
  const rDl = await sDl.prompt('p', { deadlineAt: Date.now() - 1 });
  assert.ok(!rDl.ok);
  assert.equal(rDl.error.code, 'EXTERNAL');
  assert.match(rDl.error.message, /timed out/);
  assert.deepEqual(sbDl.killed, [200], 'deadline 杀进程树');

  const sbAbort = new FakeAcpSandbox();
  let abortPromptId: unknown;
  sbAbort.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') { abortPromptId = frame['id']; return undefined; }
    if (frame['method'] === 'session/cancel') {
      self.send({ jsonrpc: '2.0', id: abortPromptId, result: { stopReason: 'cancelled' } });
      return undefined;
    }
    return baseHandler()(frame, self);
  };
  const sAbort = makeSession(sbAbort);
  assert.ok((await sAbort.start()).ok);
  const ac = new AbortController();
  const pAbort = sAbort.prompt('p', { deadlineAt: Date.now() + 5000, signal: ac.signal });
  await waitFor(() => abortPromptId !== undefined, 'prompt sent');
  ac.abort();
  const rAbort = await pAbort;
  assert.ok(!rAbort.ok);
  assert.equal(rAbort.error.code, 'ABORTED');
  assert.equal(sbAbort.requests('session/cancel').length, 1, 'abort 先发 session/cancel');
  assert.equal(sAbort.state, 'ready', '取消后会话保留 ready');
  assert.equal(sbAbort.killed.length, 0, '协作取消未杀进程');

  const sbGrace = new FakeAcpSandbox();
  let gracePromptId: unknown;
  sbGrace.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') { gracePromptId = frame['id']; return undefined; }
    if (frame['method'] === 'session/cancel') return undefined; // 不回响应：宽限超时
    return baseHandler()(frame, self);
  };
  const sGrace = makeSession(sbGrace, { cancelGraceMs: 20 });
  assert.ok((await sGrace.start()).ok);
  const pGrace = sGrace.prompt('p', { deadlineAt: Date.now() + 5000 });
  await waitFor(() => gracePromptId !== undefined, 'prompt sent');
  void sGrace.cancel();
  const rGrace = await pGrace;
  await waitFor(() => sbGrace.killed.length > 0, '宽限后 kill');
  assert.ok(!rGrace.ok);
  assert.equal(rGrace.error.code, 'ABORTED');
  assert.equal(sGrace.state, 'dead');
});

test('session: close 发 session/close（有能力）→ kill、settle 一次并出脏树 notice；无 execInteractive → NOT_SUPPORTED；坏 sessionId 拒收', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = baseHandler();
  const events: SessionEvent[] = [];
  let settleCalls = 0;
  const s = makeSession(sb, {
    onEvent: (e) => events.push(e),
    settle: () => {
      settleCalls += 1;
      return 'worktree kept for inspection: /tree';
    },
  });
  assert.ok((await s.start()).ok);
  await s.close();
  await s.close();
  assert.equal(s.state, 'dead');
  assert.equal(sb.requests('session/close').length, 1, 'close 声明时发一次 session/close');
  assert.equal(sb.killed.length, 1, 'killBackground(pid) 一次');
  assert.equal(settleCalls, 1, 'settle 只调一次');
  assert.equal(s.worktreeKept, 'worktree kept for inspection: /tree');
  assert.ok(events.some((e) => e.type === 'notice' && (e.payload as { kind?: string }).kind === 'worktree-kept'));

  const noBackend = new ExternalSession({ key: 'L', spec: SPEC, cwd: '/w', sandbox: { name: 'ssh' } as unknown as ToolBackend });
  const r = await noBackend.start();
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'NOT_SUPPORTED');

  const sbBad = new FakeAcpSandbox();
  sbBad.handler = (frame, self) => {
    if (frame['method'] === 'session/new') return { jsonrpc: '2.0', id: frame['id'], result: {} };
    return baseHandler()(frame, self);
  };
  const bad = makeSession(sbBad);
  const br = await bad.start();
  assert.ok(!br.ok);
  assert.equal(br.error.code, 'EXTERNAL');
  assert.match(br.error.message, /session\/new returned no sessionId/);
});

test('session: permission 走 approval 策略；elicitation 经 ask 弹卡并写回响应帧', async () => {
  const sb = new FakeAcpSandbox();
  const base = baseHandler();
  let promptId: unknown;
  sb.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') {
      promptId = frame['id'];
      self.send({ jsonrpc: '2.0', id: 900, method: 'session/request_permission', params: { sessionId: 's-1', toolCall: { toolCallId: 'tc1', title: 'Edit a.ts' }, options: [{ optionId: 'r1', name: 'Reject', kind: 'reject_once' }, { optionId: 'a1', name: 'Allow', kind: 'allow_once' }] } });
      self.send({ jsonrpc: '2.0', id: 901, method: 'elicitation/create', params: { sessionId: 's-1', mode: 'form', message: 'Name?', requestedSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name' } } } } });
      return undefined;
    }
    if (frame['method'] === 'session/cancel') return undefined;
    return base(frame, self);
  };
  const asks: AskUserRequest[] = [];
  const ask: AskUserSeam = async (req) => {
    asks.push(req);
    if (req.question.includes('Name?')) return { type: 'custom', text: 'Ada' };
    return { type: 'selected', labels: ['Allow'] };
  };
  const s = makeSession(sb, { ask, approval: 'ask' });
  assert.ok((await s.start()).ok);
  const p = s.prompt('go', { deadlineAt: Date.now() + 5000 });
  await waitFor(() => sb.responsesTo(900).length === 1 && sb.responsesTo(901).length === 1, 'ask responses');
  const perm = sb.responsesTo(900)[0]!['result'] as { outcome: { outcome: string; optionId?: string } };
  assert.deepEqual(perm, { outcome: { outcome: 'selected', optionId: 'a1' } });
  const elic = sb.responsesTo(901)[0]!['result'] as { action: string; content?: Record<string, unknown> };
  assert.deepEqual(elic, { action: 'accept', content: { name: 'Ada' } });
  assert.ok(asks.some((a) => a.question.includes('requests permission: Edit a.ts')));
  sb.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } } } });
  sb.send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
  const r = await p;
  assert.ok(r.ok, `prompt ok:${r.ok ? '' : r.error.message}`);
});
```

- [ ] **Step 2: 扩 termination-config 测试**

在 `src/config/termination-config.test.ts` 追加（import 三个新函数与常量）：

```ts
test('external 会话环境槽:cap 12 / ttl 30min / cancel grace 5s 缺省与非法归缺省', () => {
  assert.equal(externalSessionCapEnv({}), 12);
  assert.equal(externalSessionCapEnv({ SUNSHINEX_EXTERNAL_SESSION_CAP: '4' }), 4);
  assert.equal(externalSessionCapEnv({ SUNSHINEX_EXTERNAL_SESSION_CAP: 'abc' }), 12);
  assert.equal(externalSessionCapEnv({ SUNSHINEX_EXTERNAL_SESSION_CAP: '0' }), 12);
  assert.equal(externalSessionTtlMsEnv({}), 30 * 60_000);
  assert.equal(externalSessionTtlMsEnv({ SUNSHINEX_EXTERNAL_SESSION_TTL_MS: '1000' }), 1000);
  assert.equal(externalSessionTtlMsEnv({ SUNSHINEX_EXTERNAL_SESSION_TTL_MS: '-1' }), 30 * 60_000);
  assert.equal(externalCancelGraceMsEnv({}), 5000);
  assert.equal(externalCancelGraceMsEnv({ SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS: '250' }), 250);
  assert.equal(externalCancelGraceMsEnv({ SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS: 'x' }), 5000);
});
```

- [ ] **Step 3: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/session.test.js`
Expected: FAIL（`session.ts` 不存在）

- [ ] **Step 4: 实现类型、env 与 session.ts**

`src/types.ts` 在 `SubagentSpawnInput` 上方插入：

```ts
/** 外部会话动态参数（档案默认值 / spawn sessionOptions / external_control.set 共用） */
export interface ExternalSessionOptions {
  model?: string;
  mode?: string;
  config?: Record<string, string | boolean>;
}
```

`src/config/termination-config.ts` 在 `EXTERNAL_AGENT_DEFAULT_DEADLINE_MS` 附近追加：

```ts
/** 外部会话帽/空闲 TTL/取消宽限（external-acp spec §6.5）：正整数生效，非法归缺省（同 externalConcurrentEnv 软旋钮口径） */
export const EXTERNAL_SESSION_CAP_DEFAULT = 12;
export const EXTERNAL_SESSION_TTL_MS_DEFAULT = 30 * 60_000;
export const EXTERNAL_CANCEL_GRACE_MS_DEFAULT = 5000;

function positiveIntFromEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function externalSessionCapEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_SESSION_CAP', EXTERNAL_SESSION_CAP_DEFAULT);
}

export function externalSessionTtlMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_SESSION_TTL_MS', EXTERNAL_SESSION_TTL_MS_DEFAULT);
}

export function externalCancelGraceMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS', EXTERNAL_CANCEL_GRACE_MS_DEFAULT);
}
```

新建 `src/harness/external-agents/acp/session.ts`：

```ts
/** ExternalSession：一个外部 ACP 进程 + 一个 sessionId 的状态机与生命周期。
 *  start: initialize（能力快照）→ session/new（或 resumeSessionId 时的 load/resume）→ 建 catalog；
 *  prompt: 一次 session/prompt，累计 agent_message_chunk 为 reply，事件经 translateUpdate 转发；
 *    stopReason=cancelled → ABORTED；空 reply → EXTERNAL；deadline 硬杀；abort → cancel() 宽限→close；
 *  cancel: notify session/cancel，等当前 turn 收束（cancelGraceMs 宽限，超时 close/kill）；
 *  close: session/close（能力声明时）→ shutdown 连接 → killBackground，结算 settle 并出 notice；
 *  configure/reopen 在 Task 6 加。 */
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
import type { AskUserSeam, SessionEvent, ToolBackend } from '../../../types';
import { handleElicitation, decidePermission, type ApprovalPolicy } from './ask';
import { buildClientCapabilities, openAcpConnection, type AcpConnectionHandle } from './connection';
import { applyCatalogUpdate, catalogFromNewSession, emptyCatalog, translateUpdate, type AcpSessionCatalog } from './updates';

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
        onElicitationComplete: (id) => this.emit({ type: 'notice', text: `Elicitation ${id} completed`, payload: { subagent: this.key, elicitationId: id }, ts: Date.now() }),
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
    return ok(undefined);
  }

  /** resumeSessionId 建连后的 load/resume 分派（Task 6 仍在此补齐错误文案；capability 判据见 canResume） */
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
    this.emit({
      type: 'notice',
      text: `external agent "${this.spec.id}" session process exited (code ${code})`,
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
    this.state = 'turn';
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
      try {
        await agent.request('session/close', { sessionId });
      } catch { /* -32002 / closed 容忍 */ }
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
```

- [ ] **Step 5: 跑测确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/session.test.js`
Expected: PASS（5 例）

- [ ] **Step 6: Commit**

```bash
git add src/types.ts src/config/termination-config.ts src/config/termination-config.test.ts src/harness/external-agents/acp/session.ts src/harness/external-agents/acp/session.test.ts
git commit -m "feat(external-acp): ExternalSession 核心状态机(start/prompt/cancel/close + ask 接线)"
```

---

### Task 6: `ExternalSession.configure()` 与 `reopen()`

**Files:**
- Modify: `src/harness/external-agents/acp/session.ts`
- Modify: `src/harness/external-agents/acp/updates.ts`（导出 `normalizeConfigOptions`，若 Task 3 已保留则只确认）
- Test: `src/harness/external-agents/acp/session-configure.test.ts`

**Interfaces:**
- Consumes: `ExternalSessionOptions`（Task 5）、`normalizeConfigOptions`（Task 3）
- Produces: `ExternalSession.configure(patch: ExternalSessionOptions): Promise<Result<AcpSessionCatalog>>`、`ExternalSession.reopen(): Promise<Result<void>>`

- [ ] **Step 1: 写失败测试**

```ts
// src/harness/external-agents/acp/session-configure.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExternalSessionOptions } from '../../../types';
import type { ExternalAgentSpec } from '../../../config/external-agents';
import type { ToolBackend } from '../../../types';
import { FakeAcpSandbox } from './acp-test-fixtures';
import { ExternalSession } from './session';

const SPEC: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };

function handlerFor(sb: FakeAcpSandbox): void {
  let modelValue = 'm1';
  let thinkingValue = false;
  const configOptions = (): unknown[] => [
    { id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: modelValue, options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] },
    { id: 'thinking', name: 'Thinking', type: 'boolean', category: 'thought_level', currentValue: thinkingValue },
  ];
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } };
    }
    if (method === 'session/new') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          sessionId: 's-1',
          modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] },
          configOptions: configOptions(),
        },
      };
    }
    if (method === 'session/set_config_option') {
      const params = frame['params'] as Record<string, unknown>;
      if (params['configId'] === 'model') modelValue = String(params['value']);
      if (params['configId'] === 'thinking') thinkingValue = params['value'] === true;
      return { jsonrpc: '2.0', id, result: { configOptions: configOptions() } };
    }
    if (method === 'session/set_mode') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/set_model') return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: session/set_model' } };
    if (method === 'session/load') {
      return { jsonrpc: '2.0', id, result: { modes: { currentModeId: 'plan', availableModes: [{ id: 'plan', name: 'Plan' }] }, configOptions: [] } };
    }
    if (method === 'session/resume') {
      return { jsonrpc: '2.0', id, result: { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: [] } };
    }
    if (method === 'session/close') return { jsonrpc: '2.0', id, result: {} };
    return undefined;
  };
}

test('configure: mode 目录校验+set_mode；model 走 model 类 config option；config boolean/select 校验，响应刷新 catalog', async () => {
  const sb = new FakeAcpSandbox();
  handlerFor(sb);
  const s = new ExternalSession({ key: 'L', spec: SPEC, cwd: '/w', sandbox: sb as unknown as ToolBackend });
  assert.ok((await s.start()).ok);

  const okMode = await s.configure({ mode: 'plan', model: 'm2', config: { thinking: true } });
  assert.ok(okMode.ok, `configure 应成功:${okMode.ok ? '' : okMode.error.message}`);
  assert.equal(s.catalog.modes?.currentModeId, 'plan');
  assert.equal(s.catalog.configOptions.find((o) => o.id === 'model')?.currentValue, 'm2');
  assert.equal(s.catalog.configOptions.find((o) => o.id === 'thinking')?.currentValue, true);
  assert.deepEqual(sb.requests('session/set_mode')[0]!['params'], { sessionId: 's-1', modeId: 'plan' });
  const modelReq = sb.requests('session/set_config_option')[0]!['params'] as Record<string, unknown>;
  assert.deepEqual(modelReq, { sessionId: 's-1', configId: 'model', value: 'm2' });
  const boolReq = sb.requests('session/set_config_option')[1]!['params'] as Record<string, unknown>;
  assert.deepEqual(boolReq, { sessionId: 's-1', configId: 'thinking', type: 'boolean', value: true });

  const badMode = await s.configure({ mode: 'nope' });
  assert.ok(!badMode.ok);
  assert.equal(badMode.error.code, 'INVALID_ARG');
  assert.match(badMode.error.message, /mode "nope" is not available; available: default, plan/);
  const badModel = await s.configure({ model: 'm9' });
  assert.ok(!badModel.ok);
  assert.equal(badModel.error.code, 'INVALID_ARG');
  assert.match(badModel.error.message, /model "m9" is not available; available: m1, m2/);
  const badConfig = await s.configure({ config: { thinking: 'yes' } });
  assert.ok(!badConfig.ok);
  assert.equal(badConfig.error.code, 'INVALID_ARG');
  const unknownConfig = await s.configure({ config: { ghost: 'x' } });
  assert.ok(!unknownConfig.ok);
  assert.equal(unknownConfig.error.code, 'INVALID_ARG');
  assert.match(unknownConfig.error.message, /unknown config option "ghost"; available: model, thinking/);
  const badSelect = await s.configure({ config: { model: 'm9' } });
  assert.ok(!badSelect.ok);
  assert.equal(badSelect.error.code, 'INVALID_ARG');
});

test('configure: 无 model 类目时探测 session/set_model 扩展方法，失败归 INVALID_ARG', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = (frame, self) => {
    const id = frame['id'];
    if (frame['method'] === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1 } };
    if (frame['method'] === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', configOptions: [] } };
    if (frame['method'] === 'session/set_model') return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
    return undefined;
  };
  const s = new ExternalSession({ key: 'L', spec: SPEC, cwd: '/w', sandbox: sb as unknown as ToolBackend });
  assert.ok((await s.start()).ok);
  const r = await s.configure({ model: 'm2' });
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'INVALID_ARG');
  assert.match(r.error.message, /model selection is not available/);
  assert.deepEqual(sb.requests('session/set_model')[0]!['params'], { sessionId: 's-1', modelId: 'm2' });
});

test('reopen: dead 会话按 capabilities 走 session/load 或 session/resume；无能力 INVALID_ARG', async () => {
  const sb = new FakeAcpSandbox();
  handlerFor(sb);
  const s = new ExternalSession({ key: 'L', spec: SPEC, cwd: '/w', sandbox: sb as unknown as ToolBackend });
  assert.ok((await s.start()).ok);
  sb.exit(1);
  await new Promise((r) => setImmediate(r));
  assert.equal(s.state, 'dead');
  const re = await s.reopen();
  assert.ok(re.ok, `reopen 应成功:${re.ok ? '' : re.error.message}`);
  assert.equal(s.state, 'ready');
  assert.equal(s.sessionId, 's-1');
  assert.deepEqual(sb.requests('session/load')[0]!['params'], { sessionId: 's-1', cwd: '/w', mcpServers: [] });
  assert.equal(sb.cmds.length, 2, '重开新进程');
  assert.equal(s.catalog.modes?.currentModeId, 'plan');

  const sb2 = new FakeAcpSandbox();
  sb2.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-2' } };
    if (method === 'session/resume') return { jsonrpc: '2.0', id, result: {} };
    return undefined;
  };
  const s2 = new ExternalSession({ key: 'R', spec: SPEC, cwd: '/w', sandbox: sb2 as unknown as ToolBackend });
  assert.ok((await s2.start()).ok);
  sb2.exit(1);
  await new Promise((r) => setImmediate(r));
  assert.ok((await s2.reopen()).ok);
  assert.deepEqual(sb2.requests('session/resume')[0]!['params'], { sessionId: 's-2', cwd: '/w' });

  const sb3 = new FakeAcpSandbox();
  sb3.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: {} } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-3' } };
    return undefined;
  };
  const s3 = new ExternalSession({ key: 'N', spec: SPEC, cwd: '/w', sandbox: sb3 as unknown as ToolBackend });
  assert.ok((await s3.start()).ok);
  sb3.exit(1);
  await new Promise((r) => setImmediate(r));
  const noCap = await s3.reopen();
  assert.ok(!noCap.ok);
  assert.equal(noCap.error.code, 'INVALID_ARG');
  assert.equal(noCap.error.message, 'this external agent does not support resume');
});
```

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/session-configure.test.js`
Expected: FAIL（`configure`/`reopen` 不存在）

- [ ] **Step 3: 实现 configure/reopen**

在 `session.ts` import 行补 `import type { ExternalSessionOptions } from '../../../types';` 与 `normalizeConfigOptions`（`from './updates'`），并追加方法：

```ts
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
```

文件级追加辅助：

```ts
function formatValues(values: string[]): string {
  const shown = values.slice(0, 20).join(', ');
  return values.length > 20 ? `${shown}…` : shown;
}
```

- [ ] **Step 4: 跑测确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/session-configure.test.js`
Expected: PASS（3 例）

- [ ] **Step 5: Commit**

```bash
git add src/harness/external-agents/acp/session.ts src/harness/external-agents/acp/updates.ts src/harness/external-agents/acp/session-configure.test.ts
git commit -m "feat(external-acp): configure(mode/model/config 目录校验+set_model 探测)与 dead reopen"
```

---

### Task 7: 档案默认值三键（`model` / `mode` / `config`）解析、写面、CLI、会话启动应用

**Files:**
- Modify: `src/config/external-agents.ts`（`ExternalAgentSpec` 三键 + `KNOWN_ENTRY_KEYS` + 解析 + `parseSessionOptions`）
- Modify: `src/catalog/external-agents.ts`（`ExternalAgentPatch` + normalize/apply）
- Modify: `src/cli/commands/external-agents.ts`（SPEC_KEYS / 旗标 / 帮助）
- Modify: `src/harness/external-agents/acp/session.ts`（start 后 `profileDefaults()` + `configure`）
- Test: `src/config/external-agents.test.ts`（扩）
- Test: `src/catalog/external-agents.test.ts`（扩；若文件不存在则新建同目录）
- Test: `src/cli/commands/external-agents.test.ts`（扩）
- Test: `src/harness/external-agents/acp/session.test.ts`（追加默认值用例）

**Interfaces:**
- Consumes: `ExternalSessionOptions`（Task 5）、`ExternalSession.configure`（Task 6）
- Produces:
  - `ExternalAgentSpec` 加 `model?: string; mode?: string; config?: Record<string, string | boolean>`
  - `parseSessionOptions(raw: unknown): { ok: true; value?: ExternalSessionOptions } | { ok: false; message: string }`
  - `ExternalAgentPatch` 加三键

- [ ] **Step 1: 写失败测试（config 解析）**

在 `src/config/external-agents.test.ts` 追加：

```ts
import { parseSessionOptions } from './external-agents';

test('externalAgents model/mode/config 三键:合法解析、非法值告警丢弃、preset 合并仍有效', () => {
  const { entries, warnings } = parseExternalAgentsAll(
    [{ id: 'dsh1', preset: 'dsh', model: 'm2', mode: 'plan', config: { thinking: true, model: 'm3', bad: 3 } }],
    'test',
  );
  assert.equal(warnings.length, 1, 'config.bad 非 string|boolean 告警丢弃');
  assert.match(warnings[0]!, /externalAgents\.dsh1 config\.bad 须为 string 或 boolean/);
  const e = entries[0]!;
  assert.equal(e.model, 'm2');
  assert.equal(e.mode, 'plan');
  assert.deepEqual(e.config, { thinking: true, model: 'm3' });

  const bad = parseExternalAgentsAll([{ id: 'dsh2', preset: 'dsh', model: 5, mode: '  ', config: [] }], 'test');
  assert.equal(bad.entries[0]!.model, undefined);
  assert.equal(bad.entries[0]!.mode, undefined);
  assert.equal(bad.entries[0]!.config, undefined);
  assert.ok(bad.warnings.some((w) => /model 须为非空字符串/.test(w)));
  assert.ok(bad.warnings.some((w) => /mode 须为非空字符串/.test(w)));
  assert.ok(bad.warnings.some((w) => /config 须为对象/.test(w)));
});

test('parseSessionOptions:null/缺席合法；对象键与值类型校验；返回净化对象', () => {
  assert.deepEqual(parseSessionOptions(undefined), { ok: true });
  assert.deepEqual(parseSessionOptions(null), { ok: true });
  assert.deepEqual(parseSessionOptions({ model: 'm2', mode: null, config: { a: true, b: 'x', c: null } }), {
    ok: true,
    value: { model: 'm2', config: { a: true, b: 'x' } },
  });
  const bad = parseSessionOptions({ model: '', mode: 3, config: { a: [] } });
  assert.equal(bad.ok, false);
  assert.match(bad.ok ? '' : bad.message, /sessionOptions/);
  assert.equal(parseSessionOptions('x').ok, false);
  assert.equal(parseSessionOptions([]).ok, false);
});
```

- [ ] **Step 2: 写失败测试（catalog 写面，新建 `src/catalog/external-agents.test.ts`）**

```ts
// src/catalog/external-agents.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { upsertExternalAgent } from './external-agents';
import { loadExternalAgents } from '../config/external-agents';

test('catalog externalAgents: upsert 落盘 model/mode/config 三键并在装载面解析回读', () => {
  const home = mkdtempSync(join(tmpdir(), 'sunshinex-cat-ext-'));
  const prevHome = process.env.HOME;
  const prevUserConfig = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.HOME = home;
  delete process.env.SUNSHINEX_USER_CONFIG_DIR;
  try {
    upsertExternalAgent('dsh1', { preset: 'dsh', model: 'm2', mode: 'plan', config: { thinking: true } });
    const file = join(home, '.sunshinex', 'settings.json');
    assert.ok(existsSync(file), '全局 settings.json 已落盘');
    const doc = JSON.parse(readFileSync(file, 'utf8')) as { externalAgents: Array<Record<string, unknown>> };
    const row = doc.externalAgents[0]!;
    assert.equal(row['model'], 'm2');
    assert.equal(row['mode'], 'plan');
    assert.deepEqual(row['config'], { thinking: true });
    const loaded = loadExternalAgents().entries[0]!;
    assert.equal(loaded.model, 'm2');
    assert.equal(loaded.mode, 'plan');
    assert.deepEqual(loaded.config, { thinking: true });
    assert.throws(
      () => upsertExternalAgent('dsh1', { config: { bad: [] as unknown as string } }),
      /config must be an object of string\|boolean/,
    );
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserConfig !== undefined) process.env.SUNSHINEX_USER_CONFIG_DIR = prevUserConfig;
    rmSync(home, { recursive: true, force: true });
  }
});
```

- [ ] **Step 3: 写失败测试（CLI）**

在 `src/cli/commands/external-agents.test.ts` 追加：

```ts
test('CLI external-agents: add/update 支持 --model/--mode 与 --spec-file config 对象', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-3keys-'));
  try {
    const add = run(home, ['add', 'dsh1', '--preset=dsh', '--model=m2', '--mode=plan', '--json']);
    assert.equal(add.status, 0, add.stderr);
    const list = jsonOf(run(home, ['list', '--json']).stdout)['entries'] as Array<Record<string, unknown>>;
    const row = list.find((e) => e['id'] === 'dsh1');
    assert.ok(row !== undefined);
    assert.equal(row['model'], 'm2');
    assert.equal(row['mode'], 'plan');

    const specDir = path.join(home, '.sunshinex', 'tmp');
    fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'dsh1-config.json');
    fs.writeFileSync(spec, JSON.stringify({ config: { thinking: true } }));
    const upd = run(home, ['update', 'dsh1', '--spec-file', spec, '--json']);
    assert.equal(upd.status, 0, upd.stderr);
    const after = jsonOf(run(home, ['list', '--json']).stdout)['entries'] as Array<Record<string, unknown>>;
    assert.deepEqual(after.find((e) => e['id'] === 'dsh1')!['config'], { thinking: true });

    const bad = path.join(specDir, 'bad-config.json');
    fs.writeFileSync(bad, JSON.stringify({ config: { thinking: [1] } }));
    const err = run(home, ['update', 'dsh1', '--spec-file', bad, '--json']);
    assert.equal(err.status, 1);
    assert.equal(jsonOf(err.stdout)['code'], 'INVALID_ARG');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
```

- [ ] **Step 4: 写失败测试（会话默认值应用）**

在 `acp/session.test.ts` 追加：

```ts
test('session: 档案 model/mode/config 默认值在 session/new 后立即 configure；无效默认值 start 失败并回 dead', async () => {
  const sb = new FakeAcpSandbox();
  let modelValue = 'm1';
  let thinkingValue = false;
  const configOptions = (): unknown[] => [
    { id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: modelValue, options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] },
    { id: 'thinking', name: 'Thinking', type: 'boolean', category: 'thought_level', currentValue: thinkingValue },
  ];
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } };
    }
    if (method === 'session/new') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          sessionId: 's-1',
          modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] },
          configOptions: configOptions(),
        },
      };
    }
    if (method === 'session/set_mode') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/set_config_option') {
      const p = frame['params'] as Record<string, unknown>;
      if (p['configId'] === 'model') modelValue = String(p['value']);
      if (p['configId'] === 'thinking') thinkingValue = p['value'] === true;
      return { jsonrpc: '2.0', id, result: { configOptions: configOptions() } };
    }
    return undefined;
  };
  const spec: ExternalAgentSpec = { ...SPEC, model: 'm2', mode: 'plan', config: { thinking: true } };
  const s = makeSession(sb, { spec });
  const started = await s.start();
  assert.ok(started.ok, `默认值 configure 应成功:${started.ok ? '' : started.error.message}`);
  assert.equal(s.catalog.modes?.currentModeId, 'plan');
  assert.equal(sb.requests('session/set_mode')[0]!['params'] ? (sb.requests('session/set_mode')[0]!['params'] as Record<string, unknown>)['modeId'] : undefined, 'plan');
  const cfgReqs = sb.requests('session/set_config_option').map((r) => r['params'] as Record<string, unknown>);
  assert.equal(cfgReqs.length, 2, 'model + thinking 两次 configure');
  assert.deepEqual(cfgReqs[0], { sessionId: 's-1', configId: 'model', value: 'm2' });
  assert.deepEqual(cfgReqs[1], { sessionId: 's-1', configId: 'thinking', type: 'boolean', value: true });

  const sb2 = new FakeAcpSandbox();
  sb2.handler = sb.handler;
  const bad = makeSession(sb2, { spec: { ...SPEC, mode: 'ghost' } });
  const failed = await bad.start();
  assert.ok(!failed.ok);
  assert.equal(failed.error.code, 'INVALID_ARG');
  assert.match(failed.error.message, /mode "ghost" is not available; available: default, plan/);
  assert.equal(bad.state, 'dead', '默认值应用失败回 dead 并清理进程');
});
```

- [ ] **Step 5: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/config/external-agents.test.js`
Expected: FAIL（`parseSessionOptions` 不存在 / 三键未解析）

- [ ] **Step 6: 实现**

`src/config/external-agents.ts`：

1. import 类型：`import type { ExternalSessionOptions } from '../types';`
2. `ExternalAgentSpec` 追加：

```ts
  /** 会话默认档位（仅 acp 传输消费：session/new 后立即 configure；cli 条目无效果） */
  model?: string;
  mode?: string;
  config?: Record<string, string | boolean>;
```

3. `KNOWN_ENTRY_KEYS` 数组追加 `'model', 'mode', 'config'`。
4. 解析函数（`parseExternalAgentsAll` 内 `enabled` 附近）：

```ts
    let model: string | undefined;
    if (e['model'] !== undefined) {
      model = trimmedStringField(e['model']);
      if (model === undefined) warnings.push(`settings.json externalAgents.${id} model 须为非空字符串（${origin}），已忽略`);
    }
    let mode: string | undefined;
    if (e['mode'] !== undefined) {
      mode = trimmedStringField(e['mode']);
      if (mode === undefined) warnings.push(`settings.json externalAgents.${id} mode 须为非空字符串（${origin}），已忽略`);
    }
    let config: Record<string, string | boolean> | undefined;
    if (e['config'] !== undefined) {
      const rawConfig = e['config'];
      if (typeof rawConfig !== 'object' || rawConfig === null || Array.isArray(rawConfig)) {
        warnings.push(`settings.json externalAgents.${id} config 须为对象（${origin}），已忽略`);
      } else {
        const kept: Record<string, string | boolean> = {};
        for (const [k, v] of Object.entries(rawConfig)) {
          if (typeof v === 'string' || typeof v === 'boolean') kept[k] = v;
          else warnings.push(`settings.json externalAgents.${id} config.${k} 须为 string 或 boolean（${origin}），已忽略`);
        }
        if (Object.keys(kept).length > 0) config = kept;
      }
    }
```

并在 `entries.push({...})` 补 `...(model !== undefined ? { model } : {})`, `mode`, `config`。

5. 导出 `parseSessionOptions`：

```ts
/** sessionOptions / external_control.set 形状净化：只认 model/mode（非空字符串）与 config（string|boolean 记录）；
 *  非法形状整体拒（工具入参校验面用），合法但空值键剥离；null/undefined 合法（缺席）。 */
export function parseSessionOptions(raw: unknown): { ok: true; value?: ExternalSessionOptions } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'sessionOptions must be an object or null' };
  const rec = raw as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key !== 'model' && key !== 'mode' && key !== 'config') {
      return { ok: false, message: `sessionOptions has unknown key "${key}"` };
    }
  }
  const out: ExternalSessionOptions = {};
  if (rec['model'] !== undefined && rec['model'] !== null) {
    if (typeof rec['model'] !== 'string' || rec['model'].trim() === '') return { ok: false, message: 'sessionOptions.model must be a non-empty string or null' };
    out.model = rec['model'].trim();
  }
  if (rec['mode'] !== undefined && rec['mode'] !== null) {
    if (typeof rec['mode'] !== 'string' || rec['mode'].trim() === '') return { ok: false, message: 'sessionOptions.mode must be a non-empty string or null' };
    out.mode = rec['mode'].trim();
  }
  if (rec['config'] !== undefined && rec['config'] !== null) {
    const c = rec['config'];
    if (typeof c !== 'object' || Array.isArray(c)) return { ok: false, message: 'sessionOptions.config must be an object of string|boolean or null' };
    const kept: Record<string, string | boolean> = {};
    for (const [k, v] of Object.entries(c as Record<string, unknown>)) {
      if (v === null) continue;
      if (typeof v !== 'string' && typeof v !== 'boolean') return { ok: false, message: `sessionOptions.config.${k} must be a string or boolean` };
      kept[k] = v;
    }
    if (Object.keys(kept).length > 0) out.config = kept;
  }
  return Object.keys(out).length > 0 ? { ok: true, value: out } : { ok: true };
}
```

`src/catalog/external-agents.ts`：`ExternalAgentPatch` 加 `model?: string; mode?: string; config?: Record<string, string | boolean>;`；`normalizePatchFields` 增：

```ts
  if (patch.model !== undefined) out.model = requiredString(label, 'model', patch.model);
  if (patch.mode !== undefined) out.mode = requiredString(label, 'mode', patch.mode);
  if (patch.config !== undefined) {
    const rec = asRecord(patch.config);
    if (rec === undefined || !Object.values(rec).every((v) => typeof v === 'string' || typeof v === 'boolean')) {
      throw new CatalogWriteError('INVALID', `externalAgents.${label} config must be an object of string|boolean values`);
    }
    out.config = rec as Record<string, string | boolean>;
  }
```

`applyPatchFields` 增三键赋值（`if (norm.config !== undefined) target['config'] = norm.config;` 等）。

`src/cli/commands/external-agents.ts`：`VALUE_FLAGS` 加 `'model','mode'`；`SPEC_KEYS` 加 `'model','mode','config'`；`WRITE_RESOURCE_FLAGS` 加 `'model','mode'`；`specError` 增加 model/mode 字符串与 config 对象校验（string|boolean）；`patchFromFlags` 与 `patchFromSpec` 加三键映射；`USAGE`/帮助加 `[--model=<m>] [--mode=<mode>]`（config 经 spec-file）。

`src/harness/external-agents/acp/session.ts`：在 `start()` 的 `this.state = 'ready'; this.lastActivityAt = Date.now();` 之前（或紧随其后、返回前）插入：

```ts
    const defaults = this.profileDefaults();
    if (defaults !== undefined) {
      const configured = await this.configure(defaults);
      if (!configured.ok) {
        await this.cleanupFailedStart();
        return configured;
      }
    }
```

并加方法：

```ts
  private profileDefaults(): ExternalSessionOptions | undefined {
    const out: ExternalSessionOptions = {};
    if (this.spec.model !== undefined) out.model = this.spec.model;
    if (this.spec.mode !== undefined) out.mode = this.spec.mode;
    if (this.spec.config !== undefined && Object.keys(this.spec.config).length > 0) out.config = { ...this.spec.config };
    return Object.keys(out).length > 0 ? out : undefined;
  }
```

- [ ] **Step 7: 跑测确认通过**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/config/external-agents.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/catalog/external-agents.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/acp/session.test.js`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add src/config/external-agents.ts src/config/external-agents.test.ts src/catalog/external-agents.ts src/catalog/external-agents.test.ts src/cli/commands/external-agents.ts src/cli/commands/external-agents.test.ts src/harness/external-agents/acp/session.ts src/harness/external-agents/acp/session.test.ts
git commit -m "feat(external-acp): 档案 model/mode/config 默认值(解析/写面/CLI/建会话即 configure)"
```

---

### Task 8: Runner 接入 ExternalSession（同 label 续轮 + 常驻事件出口 + done stopReason）

**Files:**
- Modify: `src/harness/external-agents/runner.ts`
- Delete: `src/harness/external-agents/transports/acp.ts`
- Delete: `src/harness/external-agents/acp.test.ts`
- Create: `src/harness/external-agents/runner.acp.test.ts`

**Interfaces:**
- Consumes: `ExternalSession`（Task 5/6）、`ExternalSessionOptions`（Task 5）、`externalCancelGraceMsEnv`（Task 5）
- Produces:
  - `ExternalAgentRunnerDeps` 加 `onEvent?: (e: SessionEvent) => void`、`cancelGraceMs?: number`
  - `ExternalRunRequest` 加 `sessionOptions?: ExternalSessionOptions | null`、`settle?: (cwd: string) => string | undefined`、`pinned?: boolean`
  - `ExternalRunResult` 加 `stopReason?: string`
  - runner 内部：`sessions`/`aliases`/`turnSinks`、`lookupSession`、`newAcpSession`、`emitFromSession`、`runAcp`
  - `done.payload` 成功时带 `stopReason`

- [ ] **Step 1: 写失败测试**

```ts
// src/harness/external-agents/runner.acp.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Result } from '../../result';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { SessionEvent, ToolBackend } from '../../types';
import { FakeAcpSandbox } from './acp/acp-test-fixtures';
import { ExternalAgentRunner } from './runner';

type RunResult = Result<{ reply: string; tokens: number; stopReason?: string }>;

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: ['--profile', 'acp'], dialect: 'acp', enabled: true };
const OTHER: ExternalAgentSpec = { id: 'other', name: 'Other', transport: 'acp', command: 'other', args: [], dialect: 'acp', enabled: true };

function makeRunner(entries: ExternalAgentSpec[], sb: FakeAcpSandbox, opts?: { onEvent?: (e: SessionEvent) => void; cancelGraceMs?: number }): ExternalAgentRunner {
  return new ExternalAgentRunner({
    sandbox: sb as unknown as ToolBackend,
    load: () => ({ entries }),
    ...(opts?.onEvent !== undefined ? { onEvent: opts.onEvent } : {}),
    ...(opts?.cancelGraceMs !== undefined ? { cancelGraceMs: opts.cancelGraceMs } : {}),
  });
}

/** 标准 ACP fake：初始化/session/new/prompt 回帧；promptCount 记录 prompt 次数（reply=`reply-<n>`） */
function wireAgent(sb: FakeAcpSandbox, prompts: Array<{ sessionId: string; text: string }>): void {
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } };
    if (method === 'session/new') {
      self.sessionCounter += 1;
      return { jsonrpc: '2.0', id, result: { sessionId: `s-${self.sessionCounter}`, modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: [] } };
    }
    if (method === 'session/prompt') {
      const p = frame['params'] as { sessionId: string; prompt: Array<{ text?: string }> };
      prompts.push({ sessionId: p.sessionId, text: p.prompt[0]?.text ?? '' });
      const n = prompts.length;
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `reply-${n}` } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    if (method === 'session/cancel') return undefined;
    return undefined;
  };
}

test('runner ACP: 同 label 第二次 run 隐式续轮（同一进程/同一 sessionId），done 带 stopReason，事件盖 externalAgent/subagent', async () => {
  const sb = new FakeAcpSandbox();
  const prompts: Array<{ sessionId: string; text: string }> = [];
  wireAgent(sb, prompts);
  const events: SessionEvent[] = [];
  const runner = makeRunner([DSH], sb, { onEvent: (e) => events.push(e) });
  const r1 = await runner.run({ id: 'dsh', label: 'L', prompt: 'first', deadlineAt: Date.now() + 5000, onEvent: (e) => events.push(e) });
  assert.ok(r1.ok, `首轮应成功:${r1.ok ? '' : r1.error.message}`);
  assert.equal(r1.ok && r1.value.reply, 'reply-1');
  assert.equal(r1.ok && r1.value.stopReason, 'end_turn');
  const r2 = await runner.run({ id: 'dsh', label: 'L', prompt: 'second', deadlineAt: Date.now() + 5000 });
  assert.ok(r2.ok, `续轮应成功:${r2.ok ? '' : r2.error.message}`);
  assert.equal(r2.ok && r2.value.reply, 'reply-2');
  assert.equal(sb.cmds.length, 1, '同 label 续轮复用同一进程');
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0]!.sessionId, prompts[1]!.sessionId, '同一 sessionId');
  const done = events.filter((e) => e.type === 'done');
  assert.equal(done.length, 2);
  assert.equal(done[0]!.payload!.stopReason, 'end_turn', 'done.payload 成功带 stopReason');
  const token = events.find((e) => e.type === 'token')!;
  assert.equal(token.payload!.subagent, 'L');
  assert.equal(token.payload!.externalAgent, 'dsh', 'runner 盖条目 id');
  const baseSinkNotices = events.filter((e) => e.type === 'token' && e.payload!.externalAgent === 'dsh').length;
  assert.ok(baseSinkNotices >= 2, '持久 sink 收到会话事件');
});

test('runner ACP: 不同 label 新建会话；label 已绑定另一档案 → INVALID_ARG（不混上下文）', async () => {
  const sb = new FakeAcpSandbox();
  const prompts: Array<{ sessionId: string; text: string }> = [];
  wireAgent(sb, prompts);
  const runner = makeRunner([DSH, OTHER], sb);
  assert.ok((await runner.run({ id: 'dsh', label: 'A', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  assert.ok((await runner.run({ id: 'dsh', label: 'B', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  assert.equal(sb.cmds.length, 2, '不同 label 各起一个进程');
  assert.notEqual(prompts[0]!.sessionId, prompts[1]!.sessionId);
  const conflict = await runner.run({ id: 'other', label: 'A', prompt: 'p', deadlineAt: Date.now() + 5000 });
  assert.ok(!conflict.ok);
  assert.equal(conflict.error.code, 'INVALID_ARG');
  assert.match(conflict.error.message, /label "A" is bound to external agent "dsh"/);
  assert.equal(sb.cmds.length, 2, '冲突不新起进程');
});

test('runner ACP: turn 中同 label 再 run → INVALID_STATE；abort → cancel 宽限 → ABORTED', async () => {
  const sb = new FakeAcpSandbox();
  let promptId: unknown;
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', configOptions: [] } };
    if (method === 'session/prompt') { promptId = id; return undefined; }
    if (method === 'session/cancel') {
      self.send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'cancelled' } });
      return undefined;
    }
    return undefined;
  };
  const runner = makeRunner([DSH], sb);
  const ac = new AbortController();
  const p1 = runner.run({ id: 'dsh', label: 'L', prompt: 'hang', deadlineAt: Date.now() + 5000, signal: ac.signal });
  await new Promise((r) => setImmediate(r));
  const busy = await runner.run({ id: 'dsh', label: 'L', prompt: 'again', deadlineAt: Date.now() + 5000 });
  assert.ok(!busy.ok);
  assert.equal(busy.error.code, 'INVALID_STATE');
  ac.abort();
  const r1 = await p1;
  assert.ok(!r1.ok);
  assert.equal(r1.error.code, 'ABORTED');
  assert.equal(sb.requests('session/cancel').length, 1, 'abort 经 session/cancel 协作取消');
});
```

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/runner.acp.test.js`
Expected: FAIL（`runner.run` 仍走 `runAcpSession`，`session/prompt` 发 `content` 被 fake 拒绝回 undefined / 或回帧不匹配）

- [ ] **Step 3: 修改 runner.ts 并删除旧传输**

`src/harness/external-agents/runner.ts`：

1. 删 `import { runAcpSession } from './transports/acp';`；加：

```ts
import { ExternalSession } from './acp/session';
```

2. `ExternalRunRequest` 追加字段：

```ts
  /** 本轮前对 ACP 会话 apply 的动态参数（model/mode/config；null/缺席=保持会话现状） */
  sessionOptions?: ExternalSessionOptions | null;
  /** 会话关闭/淘汰时的资源结算钩子（worktree 随会话：由 subagent 提供，返回非空保留说明） */
  settle?: (cwd: string) => string | undefined;
  /** teammate 持有的长驻会话置 pin（不参与 TTL/CAP 淘汰） */
  pinned?: boolean;
```

并 import 类型：`import type { AskUserSeam, ExternalSessionOptions, SessionEvent, ToolBackend } from '../../types';`

3. `ExternalAgentRunnerDeps` 追加：

```ts
  /** 会话级常驻事件出口（长驻会话/control/GUI 用）：与 run 期 onEvent 合流（externalAgent 统一盖戳） */
  onEvent?: (e: SessionEvent) => void;
  /** 取消宽限（缺省 externalCancelGraceMsEnv()） */
  cancelGraceMs?: number;
```

4. `ExternalRunResult` 改：

```ts
export type ExternalRunResult = { reply: string; tokens: number; stopReason?: string };
```

5. 类字段与构造：

```ts
  /** ACP 常驻会话表（key=label/teammate 名；taskId 别名经 aliases 解析；本阶段无 TTL/CAP 淘汰） */
  private readonly sessions = new Map<string, ExternalSession>();
  private readonly aliases = new Map<string, string>();
  private readonly turnSinks = new Map<string, (e: SessionEvent) => void>();
  private readonly onEvent: ((e: SessionEvent) => void) | undefined;
  private readonly cancelGraceMs: number;
```

构造函数：

```ts
    this.onEvent = deps.onEvent;
    this.cancelGraceMs = deps.cancelGraceMs ?? externalCancelGraceMsEnv();
```

（`import { externalCancelGraceMsEnv } from '../../config/termination-config';` 与既有 `externalConcurrentEnv` 同 import 合并。）

6. 私有辅助：

```ts
  private emitFromSession(sessionKey: string, specId: string, e: SessionEvent): void {
    const stamped: SessionEvent = { ...e, payload: { ...(e.payload ?? {}), externalAgent: specId } };
    this.onEvent?.(stamped);
    this.turnSinks.get(sessionKey)?.(stamped);
  }

  private lookupSession(key: string): { key: string; session: ExternalSession } | undefined {
    const trimmed = key.trim();
    const canonical = this.aliases.get(trimmed) ?? trimmed;
    const session = this.sessions.get(canonical);
    return session !== undefined ? { key: canonical, session } : undefined;
  }

  private newAcpSession(key: string, spec: ExternalAgentSpec, req: ExternalRunRequest, resumeSessionId?: string): ExternalSession {
    return new ExternalSession({
      key,
      spec,
      cwd: req.cwd ?? process.cwd(),
      sandbox: this.sandbox,
      ...(this.ask !== undefined ? { ask: this.ask } : {}),
      approval: spec.approval ?? 'ask',
      onEvent: (e) => this.emitFromSession(key, spec.id, e),
      ...(resumeSessionId !== undefined ? { resumeSessionId } : {}),
      ...(req.settle !== undefined ? { settle: req.settle } : {}),
      cancelGraceMs: this.cancelGraceMs,
    });
  }
```

7. ACP 执行体：

```ts
  private async runAcp(spec: ExternalAgentSpec, req: ExternalRunRequest): Promise<Result<ExternalRunResult>> {
    let session: ExternalSession | undefined;
    let sessionKey = req.label;
    let created = false;
    const found = this.lookupSession(req.label);
    if (found !== undefined) {
      if (found.session.specId !== spec.id) {
        return fail('INVALID_ARG', `label "${req.label}" is bound to external agent "${found.session.specId}"; use another label or close that session first`);
      }
      session = found.session;
      sessionKey = found.key;
    }
    if (session === undefined) {
      session = this.newAcpSession(sessionKey, spec, req);
      created = true;
    }
    if (created) {
      const started = await session.start();
      if (!started.ok) return started;
      this.sessions.set(sessionKey, session);
    } else if (session.state === 'dead') {
      if (session.canResume()) {
        const reopened = await session.reopen();
        if (!reopened.ok) return reopened;
      } else {
        await session.close();
        this.sessions.delete(sessionKey);
        session = this.newAcpSession(sessionKey, spec, req);
        const started = await session.start();
        if (!started.ok) return started;
        this.sessions.set(sessionKey, session);
      }
    } else if (session.state !== 'ready') {
      return fail('INVALID_STATE', `session "${session.key}" is ${session.state} — wait for the current turn to finish`);
    }
    if (req.taskId !== undefined) this.aliases.set(req.taskId, session.key);
    if (req.pinned === true) session.pinned = true;
    if (session.sessionId !== undefined) {
      this.rememberResumeSession(req.label, req.taskId, spec.id, session.sessionId);
      if (session.key !== req.label) this.rememberResumeSession(session.key, undefined, spec.id, session.sessionId);
    }
    if (req.sessionOptions !== undefined && req.sessionOptions !== null) {
      const configured = await session.configure(req.sessionOptions);
      if (!configured.ok) return configured;
    }
    if (req.onEvent !== undefined) this.turnSinks.set(session.key, req.onEvent);
    try {
      const r = await session.prompt(req.prompt, {
        deadlineAt: req.deadlineAt,
        ...(req.signal !== undefined ? { signal: req.signal } : {}),
        label: req.label,
      });
      if (!r.ok) return r;
      return ok({ reply: r.value.reply, tokens: r.value.tokens, stopReason: r.value.stopReason });
    } finally {
      if (req.onEvent !== undefined) this.turnSinks.delete(session.key);
    }
  }
```

8. `runHeld`：在 `const spec = this.resolve(req.id); if (spec === undefined) ...` 之后、resume 解析之前插入：

```ts
    if (spec.transport === 'acp') return this.runAcp(spec, req);
```

删除旧 `if (spec.transport === 'acp') { return runAcpSession(...); }` 分支与 `stamped` 对 ACP 的空转（`stamped` 保留给 CLI；旧分支删掉后 CLI 继续用 `stamped`）。

9. `run` 的 `done` 事件 payload 改：

```ts
          payload: {
            subagent: req.label,
            externalAgent: req.id,
            ...(r.ok
              ? { tokensUsed: r.value.tokens, ...(r.value.stopReason !== undefined ? { stopReason: r.value.stopReason } : {}) }
              : { stopReason: 'error' }),
          },
```

10. 删除旧文件：

```bash
git rm src/harness/external-agents/transports/acp.ts src/harness/external-agents/acp.test.ts
```

- [ ] **Step 4: 跑测确认通过**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/runner.acp.test.js`
Expected: PASS（3 例）

- [ ] **Step 5: Commit**

```bash
git add src/harness/external-agents/runner.ts src/harness/external-agents/runner.acp.test.ts
git rm src/harness/external-agents/transports/acp.ts src/harness/external-agents/acp.test.ts
git commit -m "feat(external-acp): runner ACP 分支接入 ExternalSession(同 label 续轮/常驻事件出口/done stopReason)"
```

---

### Task 9: ACP resume 三态 + 跨档案冲突收严

**Files:**
- Modify: `src/harness/external-agents/runner.ts`（`resolveResumeTarget` 返回类型与 ACP 分支、`runAcp` 显式 resume、`runHeld` CLI 分支适配）
- Modify: `src/harness/external-agents/runner.test.ts`（既有 2 例翻转）
- Modify: `src/harness/external-agents/runner.acp.test.ts`（扩 ACP resume 用例）

**Interfaces:**
- Consumes: `ExternalSession`（Task 5/6）、`runAcp`（Task 8）
- Produces:
  - `type ResumeTarget = { kind: 'cli'; sessionId: string } | { kind: 'acp-session'; session: ExternalSession } | { kind: 'acp-reopen'; key: string; sessionId: string }`（模块内私有类型即可）
  - `run**` 的 `resume` 对 ACP：ready 续轮 / dead `session/load|resume` / 无能力 `INVALID_ARG`；跨档案 `resume` → `INVALID_ARG` 带归属

- [ ] **Step 1: 写失败测试（扩 runner.acp.test.ts）**

```ts
test('runner ACP resume: ready 会话显式 resume 续轮（同进程/sessionId，事件用当前 spawn label）', async () => {
  const sb = new FakeAcpSandbox();
  const prompts: Array<{ sessionId: string; text: string }> = [];
  wireAgent(sb, prompts);
  const events: SessionEvent[] = [];
  const runner = makeRunner([DSH], sb);
  const r1 = await runner.run({ id: 'dsh', label: 'A', prompt: 'one', deadlineAt: Date.now() + 5000 });
  assert.ok(r1.ok);
  const r2 = await runner.run({
    id: 'dsh',
    label: 'B',
    prompt: 'two',
    resume: 'A',
    deadlineAt: Date.now() + 5000,
    onEvent: (e) => events.push(e),
  });
  assert.ok(r2.ok, `ready resume 应成功:${r2.ok ? '' : r2.error.message}`);
  assert.equal(sb.cmds.length, 1, 'ready resume 不新起进程');
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0]!.sessionId, prompts[1]!.sessionId);
  const token = events.find((e) => e.type === 'token')!;
  assert.equal(token.payload!.subagent, 'B', 'resume 轮事件标签取当前 spawn label');
});

test('runner ACP resume: dead 会话按 loadSession 走 session/load 重开；无能力 → INVALID_ARG', async () => {
  const sb = new FakeAcpSandbox();
  const prompts: Array<{ sessionId: string; text: string }> = [];
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', configOptions: [] } };
    if (method === 'session/load') return { jsonrpc: '2.0', id, result: { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: [] } };
    if (method === 'session/prompt') {
      const p = frame['params'] as { sessionId: string; prompt: Array<{ text?: string }> };
      prompts.push({ sessionId: p.sessionId, text: p.prompt[0]?.text ?? '' });
      const n = prompts.length;
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `reply-${n}` } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    return undefined;
  };
  const runner = makeRunner([DSH], sb);
  assert.ok((await runner.run({ id: 'dsh', label: 'A', prompt: 'one', deadlineAt: Date.now() + 5000 })).ok);
  sb.exit(1);
  await new Promise((r) => setImmediate(r));
  const r2 = await runner.run({ id: 'dsh', label: 'B', prompt: 'two', resume: 'A', deadlineAt: Date.now() + 5000 });
  assert.ok(r2.ok, `dead load resume 应成功:${r2.ok ? '' : r2.error.message}`);
  assert.equal(sb.cmds.length, 2, '重开新进程');
  assert.deepEqual(sb.requests('session/load')[0]!['params'], { sessionId: 's-1', cwd: process.cwd(), mcpServers: [] });
  assert.equal(prompts[1]!.sessionId, 's-1');

  const sbNo = new FakeAcpSandbox();
  sbNo.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: {} } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-2', configOptions: [] } };
    if (method === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-2', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    return undefined;
  };
  const runnerNo = makeRunner([DSH], sbNo);
  assert.ok((await runnerNo.run({ id: 'dsh', label: 'A', prompt: 'one', deadlineAt: Date.now() + 5000 })).ok);
  sbNo.exit(1);
  await new Promise((r) => setImmediate(r));
  const noCap = await runnerNo.run({ id: 'dsh', label: 'B', prompt: 'two', resume: 'A', deadlineAt: Date.now() + 5000 });
  assert.ok(!noCap.ok);
  assert.equal(noCap.error.code, 'INVALID_ARG');
  assert.equal(noCap.error.message, 'this external agent does not support resume');
});

test('runner ACP resume: 跨档案归属错配 INVALID_ARG；未知键带可续跑清单', async () => {
  const sb = new FakeAcpSandbox();
  wireAgent(sb, []);
  const runner = makeRunner([DSH, OTHER], sb);
  assert.ok((await runner.run({ id: 'dsh', label: 'A', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  const cross = await runner.run({ id: 'other', label: 'B', prompt: 'p', resume: 'A', deadlineAt: Date.now() + 5000 });
  assert.ok(!cross.ok);
  assert.equal(cross.error.code, 'INVALID_ARG');
  assert.equal(cross.error.message.includes('session "A" belongs to dsh, not other'), true);
  const ghost = await runner.run({ id: 'dsh', label: 'C', prompt: 'p', resume: 'ghost', deadlineAt: Date.now() + 5000 });
  assert.ok(!ghost.ok);
  assert.equal(ghost.error.code, 'INVALID_ARG');
  assert.match(ghost.error.message, /no finished external run matched resume="ghost".*resumable: A \(dsh\)/);
});
```

- [ ] **Step 2: 修改 runner.test.ts 两例翻转**

1. `resume 未知名提示带条目归属...跨条目引用不拦` 末尾：

```ts
  // 跨条目引用收严(spec §6.4):归属错配直接 INVALID_ARG 带归属
  const g = runner.validateResume('codex', 'cc-1');
  assert.ok(!g.ok);
  assert.equal(g.error.code, 'INVALID_ARG');
  assert.equal(g.error.message, 'session "cc-1" belongs to claude, not codex');
```

（把原 `assert.ok(runner.validateResume('codex', 'cc-1').ok, ...)` 替换为上面四行，并把测试名改为 `...跨条目引用归属错配 INVALID_ARG`。）

2. `resume 拒绝:text 方言不产出 session id...acp 条目配 resumeArgs → 显式拒` 改写到末尾断言：

```ts
  // acp 条目不再因 transport 拒：跨档案归属错配（替换旧断言）
  const g = runner.validateResume('acp-x', 'cc-1');
  assert.ok(!g.ok);
  assert.equal(g.error.code, 'INVALID_ARG');
  assert.equal(g.error.message, 'session "cc-1" belongs to claude, not acp-x');
```
Update test name accordingly: `resume 拒绝:text 方言不产出 session id;跨档案归属按当前决议条目校验`.

- [ ] **Step 3: 跑测确认失败**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/runner.acp.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/runner.test.js`
Expected: FAIL（ACP resume 尚不可用 / 跨档案仍放行）

- [ ] **Step 4: 实现 runner.ts resume 规则**

1. 定义模块内类型：

```ts
type ResumeTarget =
  | { kind: 'cli'; sessionId: string }
  | { kind: 'acp-session'; session: ExternalSession }
  | { kind: 'acp-reopen'; key: string; sessionId: string };
```

2. 重写 `resolveResumeTarget`：

```ts
  private resolveResumeTarget(id: string, resume: string): Result<ResumeTarget> {
    const key = resume.trim();
    if (this.activeKeys.has(key)) {
      return fail('INVALID_STATE', `"${key}" is still running — wait for it to finish (task_wait) before resuming`);
    }
    const spec = this.resolve(id);
    if (spec !== undefined && spec.transport === 'acp') {
      const found = this.lookupSession(key);
      if (found !== undefined) {
        if (found.session.specId !== id) {
          return fail('INVALID_ARG', `session "${key}" belongs to ${found.session.specId}, not ${id}`);
        }
        if (found.session.state === 'ready') return ok({ kind: 'acp-session', session: found.session });
        if (found.session.state === 'dead') {
          if (found.session.canResume()) return ok({ kind: 'acp-session', session: found.session });
          return fail('INVALID_ARG', 'this external agent does not support resume');
        }
        if (found.session.state === 'turn') {
          return fail('INVALID_STATE', `"${key}" is still running — wait for it to finish (task_wait) before resuming`);
        }
        return fail('INVALID_STATE', `session "${key}" is ${found.session.state}`);
      }
      const hit = this.resumeSessions.get(key);
      if (hit === undefined) {
        return fail('INVALID_ARG', `no finished external run matched resume="${key}"; use a previous external run's label or background task id.${this.resumeHint()}; keys are per external agent — resume must target the entry that ran the task`);
      }
      if (hit.specId !== id) {
        return fail('INVALID_ARG', `session "${key}" belongs to ${hit.specId}, not ${id}`);
      }
      return ok({ kind: 'acp-reopen', key, sessionId: hit.sessionId });
    }
    const hit = this.resumeSessions.get(key);
    if (hit === undefined) {
      return fail('INVALID_ARG', `no finished external run matched resume="${key}"; use a previous external run's label or background task id.${this.resumeHint()}; keys are per external agent — resume must target the entry that ran the task`);
    }
    if (hit.specId !== id) {
      return fail('INVALID_ARG', `session "${key}" belongs to ${hit.specId}, not ${id}`);
    }
    if (spec === undefined || spec.resumeArgs === undefined) {
      return fail('INVALID_ARG', 'this external agent does not support resume (no resumeArgs configured)');
    }
    return ok({ kind: 'cli', sessionId: hit.sessionId });
  }
```

3. `runHeld` 的 CLI resume 分支改取 `target.value.kind === 'cli'`：

```ts
    if (req.resume !== undefined && req.resume.trim() !== '') {
      const target = this.resolveResumeTarget(req.id, req.resume);
      if (!target.ok) return target;
      if (target.value.kind !== 'cli') return fail('INVALID_ARG', 'resume target is not a cli session');
      resumeArgs = spec.resumeArgs;
      resumeSessionId = target.value.sessionId;
    }
```

4. `runAcp` 开头加显式 resume 解析并接入会话选择：

```ts
  private async runAcp(spec: ExternalAgentSpec, req: ExternalRunRequest): Promise<Result<ExternalRunResult>> {
    let explicit: ResumeTarget | undefined;
    if (req.resume !== undefined && req.resume.trim() !== '') {
      const target = this.resolveResumeTarget(spec.id, req.resume);
      if (!target.ok) return target;
      explicit = target.value;
    }
    let session: ExternalSession | undefined;
    let sessionKey = req.label;
    let resumeId: string | undefined;
    if (explicit !== undefined) {
      if (explicit.kind === 'acp-session') {
        session = explicit.session;
        sessionKey = session.key;
      } else if (explicit.kind === 'acp-reopen') {
        sessionKey = explicit.key;
        resumeId = explicit.sessionId;
      } else {
        return fail('INVALID_ARG', `resume target "${req.resume ?? ''}" is not an ACP session of "${spec.id}"`);
      }
    } else {
      const found = this.lookupSession(req.label);
      if (found !== undefined) {
        if (found.session.specId !== spec.id) {
          return fail('INVALID_ARG', `label "${req.label}" is bound to external agent "${found.session.specId}"; use another label or close that session first`);
        }
        session = found.session;
        sessionKey = found.key;
      }
    }
    let created = false;
    if (session === undefined) {
      const duplicate = this.sessions.get(sessionKey);
      if (duplicate !== undefined && duplicate.specId !== spec.id) {
        return fail('INVALID_ARG', `session "${sessionKey}" belongs to ${duplicate.specId}, not ${spec.id}`);
      }
      session = this.newAcpSession(sessionKey, spec, req, resumeId);
      created = true;
    }
    // 以下沿用 Task 8 的 start/reopen/configure/prompt 流程：
    // created 分支 start 成功后 this.sessions.set(sessionKey, session)；
    // session.sessionId 登记 rememberResumeSession(req.label, req.taskId, ...) 与 sessionKey 键；
    // 其余不变。
```

（`created` 分支与 Task 8 `runAcp` 后续代码合并即可；若 `resumeId` 会话启动失败不写入 sessions。）

- [ ] **Step 5: 跑测确认通过**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/runner.acp.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/runner.test.js`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/harness/external-agents/runner.ts src/harness/external-agents/runner.acp.test.ts src/harness/external-agents/runner.test.ts
git commit -m "feat(external-acp): ACP resume(ready/dead load-resume/跨档案归属校验)"
```

---

### Task 10: 会话帽/TTL/LRU、`dispose()`、`control()` 与 taskId 别名

**Files:**
- Modify: `src/harness/external-agents/runner.ts`
- Test: `src/harness/external-agents/runner.sessions.test.ts`

**Interfaces:**
- Consumes: `ExternalSession` 全部方法（Task 5/6）、`externalSessionCapEnv` / `externalSessionTtlMsEnv`（Task 5）、`ApprovalPolicy`（Task 4）、`AcpSessionCatalog`（Task 3）
- Produces:
  - `ExternalAgentRunnerDeps` 加 `maxSessions?: number`、`sessionTtlMs?: number`
  - `export interface ExternalSessionView { key; specId; state; sessionId?; approval; catalog; capabilities: { loadSession: boolean; sessionCapabilities: unknown; promptCapabilities: unknown }; startedAt; lastActivityAt; pinned: boolean; worktreeKept? }`
  - `export interface ExternalControlRequest { target: string; action: 'status' | 'set' | 'cancel' | 'close' | 'reopen'; set?: ExternalSessionOptions | null; approval?: ApprovalPolicy | null }`
  - `runner.control(req): Promise<Result<ExternalSessionView>>`、`listSessions()`、`dispose()`、`closeSession(key)`、`bindTaskAlias(taskId, sessionKey)`、`sessionCwd(key)`、`sweepSessions(now?)`

- [ ] **Step 1: 写失败测试**

```ts
// src/harness/external-agents/runner.sessions.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { SessionEvent, ToolBackend } from '../../types';
import { FakeAcpSandbox, flush, waitFor } from './acp/acp-test-fixtures';
import { ExternalAgentRunner } from './runner';

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };

function wire(sb: FakeAcpSandbox, opts?: { holdPrompt?: boolean; capabilities?: Record<string, unknown> }): { prompts: Array<{ sessionId: string; text: string }>; promptIds: unknown[] } {
  const prompts: Array<{ sessionId: string; text: string }> = [];
  const promptIds: unknown[] = [];
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: opts?.capabilities ?? { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } };
    }
    if (method === 'session/new') {
      self.sessionCounter += 1;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          sessionId: `s-${self.sessionCounter}`,
          modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] },
          configOptions: [{ id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] }],
        },
      };
    }
    if (method === 'session/set_mode') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/set_config_option') return { jsonrpc: '2.0', id, result: { configOptions: [] } };
    if (method === 'session/load' || method === 'session/resume') {
      return { jsonrpc: '2.0', id, result: { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: [] } };
    }
    if (method === 'session/close') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/prompt') {
      const p = frame['params'] as { sessionId: string; prompt: Array<{ text?: string }> };
      prompts.push({ sessionId: p.sessionId, text: p.prompt[0]?.text ?? '' });
      if (opts?.holdPrompt === true) { promptIds.push(id); return undefined; }
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    if (method === 'session/cancel') {
      const pending = promptIds.shift();
      if (pending !== undefined) self.send({ jsonrpc: '2.0', id: pending, result: { stopReason: 'cancelled' } });
      return undefined;
    }
    return undefined;
  };
  return { prompts, promptIds };
}

function makeRunner(sb: FakeAcpSandbox, opts?: { maxSessions?: number; sessionTtlMs?: number; onEvent?: (e: SessionEvent) => void }): ExternalAgentRunner {
  return new ExternalAgentRunner({
    sandbox: sb as unknown as ToolBackend,
    load: () => ({ entries: [DSH] }),
    ...(opts?.maxSessions !== undefined ? { maxSessions: opts.maxSessions } : {}),
    ...(opts?.sessionTtlMs !== undefined ? { sessionTtlMs: opts.sessionTtlMs } : {}),
    ...(opts?.onEvent !== undefined ? { onEvent: opts.onEvent } : {}),
  });
}

test('runner control: status/set/close/approval + 未知 target；alias 后置绑定', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb, { maxSessions: 4, sessionTtlMs: 60_000 });
  assert.ok((await runner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  const status = await runner.control({ target: 'L', action: 'status' });
  assert.ok(status.ok);
  if (status.ok) {
    assert.equal(status.value.key, 'L');
    assert.equal(status.value.specId, 'dsh');
    assert.equal(status.value.state, 'ready');
    assert.equal(status.value.sessionId, 's-1');
    assert.equal(status.value.approval, 'ask');
    assert.equal(status.value.capabilities.loadSession, true);
    assert.equal(status.value.catalog.modes?.currentModeId, 'default');
  }
  runner.bindTaskAlias('task-1', 'L');
  const alias = await runner.control({ target: 'task-1', action: 'status' });
  assert.ok(alias.ok && alias.value.key === 'L', 'taskId 别名解析同会话');
  const set = await runner.control({ target: 'L', action: 'set', set: { mode: 'plan' } });
  assert.ok(set.ok);
  assert.equal(set.ok && set.value.catalog.modes?.currentModeId, 'plan');
  const approval = await runner.control({ target: 'L', action: 'status', approval: 'allow' });
  assert.ok(approval.ok && approval.value.approval === 'allow');
  const closed = await runner.control({ target: 'L', action: 'close' });
  assert.ok(closed.ok && closed.value.state === 'dead');
  assert.equal(sb.requests('session/close').length, 1);
  const gone = await runner.control({ target: 'L', action: 'status' });
  assert.ok(!gone.ok);
  assert.equal(gone.error.code, 'INVALID_ARG');
  assert.match(gone.error.message, /unknown external session "L"; known: \(none\)/);
  const ghost = await runner.control({ target: 'ghost', action: 'status' });
  assert.ok(!ghost.ok);
  assert.equal(ghost.error.code, 'INVALID_ARG');
});

test('runner control: cancel 停当前轮并保留 ready；dead 会话 reopen 走 session/load', async () => {
  const sb = new FakeAcpSandbox();
  const { prompts, promptIds } = wire(sb, { holdPrompt: true });
  const runner = makeRunner(sb, { maxSessions: 4, sessionTtlMs: 60_000 });
  const run = runner.run({ id: 'dsh', label: 'L', prompt: 'hang', deadlineAt: Date.now() + 5000 });
  await waitFor(() => promptIds.length > 0, 'prompt sent');
  const cancelView = await runner.control({ target: 'L', action: 'cancel' });
  const r = await run;
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'ABORTED');
  assert.ok(cancelView.ok && cancelView.value.state === 'ready', 'cancel 后会话 ready 保留');
  assert.equal(prompts.length, 1);

  sb.exit(1);
  await flush();
  const dead = await runner.control({ target: 'L', action: 'status' });
  assert.ok(dead.ok && dead.value.state === 'dead');
  const reopened = await runner.control({ target: 'L', action: 'reopen' });
  assert.ok(reopened.ok, `reopen 应成功:${reopened.ok ? '' : reopened.error.message}`);
  assert.ok(reopened.ok && reopened.value.state === 'ready');
  assert.equal(sb.cmds.length, 2);
  assert.deepEqual(sb.requests('session/load')[0]!['params'], { sessionId: 's-1', cwd: process.cwd(), mcpServers: [] });
});

test('runner sessions: CAP 满淘汰最旧 ready（LRU）；pinned 不淘汰；无空闲可淘汰 → EXTERNAL 带数量；TTL 惰性清扫', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb, { maxSessions: 2, sessionTtlMs: 60_000 });
  assert.ok((await runner.run({ id: 'dsh', label: 'A', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok((await runner.run({ id: 'dsh', label: 'B', prompt: 'p', deadlineAt: Date.now() + 5000, pinned: true })).ok);
  await new Promise((r) => setTimeout(r, 5));
  const c = await runner.run({ id: 'dsh', label: 'C', prompt: 'p', deadlineAt: Date.now() + 5000 });
  assert.ok(c.ok, `新会话应淘汰最旧 ready A:${c.ok ? '' : c.error.message}`);
  assert.ok(!(await runner.control({ target: 'A', action: 'status' })).ok, 'A 被淘汰');
  assert.ok((await runner.control({ target: 'B', action: 'status' })).ok, 'B pinned 保留');
  assert.ok((await runner.control({ target: 'C', action: 'status' })).ok);
  assert.ok(sb.killed.length >= 1, '被淘汰进程已杀');

  const sb2 = new FakeAcpSandbox();
  wire(sb2);
  const runner2 = makeRunner(sb2, { maxSessions: 1, sessionTtlMs: 60_000 });
  assert.ok((await runner2.run({ id: 'dsh', label: 'P', prompt: 'p', deadlineAt: Date.now() + 5000, pinned: true })).ok);
  const blocked = await runner2.run({ id: 'dsh', label: 'Q', prompt: 'p', deadlineAt: Date.now() + 5000 });
  assert.ok(!blocked.ok);
  assert.equal(blocked.error.code, 'EXTERNAL');
  assert.match(blocked.error.message, /external session limit reached \(1 active sessions, cap 1\)/);

  const sb3 = new FakeAcpSandbox();
  wire(sb3);
  const runner3 = makeRunner(sb3, { maxSessions: 4, sessionTtlMs: 5 });
  assert.ok((await runner3.run({ id: 'dsh', label: 'old', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok((await runner3.run({ id: 'dsh', label: 'new', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  const old = await runner3.control({ target: 'old', action: 'status' });
  assert.ok(!old.ok, 'TTL 过期旧会话被清扫');
  assert.ok(sb3.killed.length >= 1);
});

test('runner dispose: 会话全 close、在飞 turn 收口不悬挂；关闭期 notice 走持久 onEvent 并盖 externalAgent', async () => {
  const sb = new FakeAcpSandbox();
  const { promptIds } = wire(sb, { holdPrompt: true });
  const events: SessionEvent[] = [];
  const runner = makeRunner(sb, { maxSessions: 4, sessionTtlMs: 60_000, onEvent: (e) => events.push(e) });
  const p = runner.run({
    id: 'dsh',
    label: 'L',
    prompt: 'hang',
    deadlineAt: Date.now() + 5000,
    settle: () => 'worktree kept for inspection: /t',
  });
  await waitFor(() => promptIds.length > 0, 'prompt sent');
  await runner.dispose();
  const r = await p;
  assert.ok(!r.ok, '在飞 turn 随 dispose 失败收口');
  assert.ok(sb.killed.length >= 1, '进程被杀');
  assert.ok(!(await runner.control({ target: 'L', action: 'status' })).ok, '会话表已清空');
  assert.ok(
    events.some((e) => e.type === 'notice' && e.payload?.kind === 'worktree-kept' && e.payload?.externalAgent === 'dsh'),
    '关闭期 notice 经持久 sink 并盖 externalAgent',
  );
});
```

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/runner.sessions.test.js`
Expected: FAIL（`control`/`dispose`/`maxSessions` 不存在）

- [ ] **Step 3: 实现 runner.ts 会话管理**

1. 在 `runner.ts` 补 import：

```ts
import { externalCancelGraceMsEnv, externalConcurrentEnv, externalSessionCapEnv, externalSessionTtlMsEnv } from '../../config/termination-config';
import type { ApprovalPolicy } from './acp/ask';
import type { AcpSessionCatalog } from './acp/updates';
import type { SessionState } from './acp/session';
```

2. `ExternalAgentRunnerDeps` 追加：

```ts
  /** 会话帽（活会话 ready+turn 计数；缺省 externalSessionCapEnv()=12） */
  maxSessions?: number;
  /** 空闲会话 TTL（缺省 externalSessionTtlMsEnv()=30min；惰性清扫） */
  sessionTtlMs?: number;
```

3. 导出视图/控制请求类型（文件顶部）：

```ts
export interface ExternalSessionView {
  key: string;
  specId: string;
  state: SessionState;
  sessionId?: string;
  approval: ApprovalPolicy;
  catalog: AcpSessionCatalog;
  capabilities: { loadSession: boolean; sessionCapabilities: unknown; promptCapabilities: unknown };
  startedAt: number;
  lastActivityAt: number;
  pinned: boolean;
  worktreeKept?: string;
}

export interface ExternalControlRequest {
  target: string;
  action: 'status' | 'set' | 'cancel' | 'close' | 'reopen';
  set?: ExternalSessionOptions | null;
  approval?: ApprovalPolicy | null;
}
```

4. 字段/构造：

```ts
  private readonly maxSessions: number;
  private readonly sessionTtlMs: number;
```

```ts
    this.maxSessions = deps.maxSessions ?? externalSessionCapEnv();
    this.sessionTtlMs = deps.sessionTtlMs ?? externalSessionTtlMsEnv();
```

5. 追加方法（与既有方法并列）：

```ts
  /** 会话新建准入：TTL 清扫 → 满帽淘汰最旧 ready（pinned/在飞不淘汰）→ 无可淘汰拒 EXTERNAL */
  private async admitNewSession(): Promise<Result<void>> {
    await this.sweepSessions();
    const live = (): number => [...this.sessions.values()].filter((s) => s.state === 'ready' || s.state === 'turn').length;
    if (live() < this.maxSessions) return ok(undefined);
    const evictable = [...this.sessions.values()]
      .filter((s) => s.state === 'ready' && !s.pinned)
      .sort((a, b) => a.lastActivityAt - b.lastActivityAt)[0];
    if (evictable === undefined) {
      return fail('EXTERNAL', `external session limit reached (${live()} active sessions, cap ${this.maxSessions}); close one or wait for idle sessions to expire`);
    }
    await evictable.close();
    this.removeSession(evictable.key);
    return ok(undefined);
  }

  private removeSession(key: string): void {
    this.sessions.delete(key);
    for (const [alias, canonical] of [...this.aliases.entries()]) {
      if (canonical === key) this.aliases.delete(alias);
    }
  }

  /** 惰性清扫：空闲 ready 超 TTL → close+移除；dead 记录超 TTL → 移除（resumeSessions 仍留 32 FIFO 写痕） */
  async sweepSessions(now: number = Date.now()): Promise<void> {
    for (const session of [...this.sessions.values()]) {
      if (session.pinned) continue;
      if (session.state === 'ready' && now - session.lastActivityAt > this.sessionTtlMs) {
        await session.close();
        this.removeSession(session.key);
      } else if (session.state === 'dead' && now - session.lastActivityAt > this.sessionTtlMs) {
        this.removeSession(session.key);
      }
    }
  }

  /** 会话探测（subagent 续轮/worktree 复用）：返回 canonical key/cwd/state/specId；无则 undefined */
  sessionCwd(key: string): { key: string; specId: string; cwd: string; state: SessionState } | undefined {
    const found = this.lookupSession(key);
    if (found === undefined) return undefined;
    const s = found.session;
    return { key: found.key, specId: s.specId, cwd: s.cwd, state: s.state };
  }

  /** adopt 路径后置绑定：前台转后台的 run 启动时没有 taskId，台账提交后把 taskId 别名绑到已存会话 */
  bindTaskAlias(taskId: string, sessionKey: string): void {
    const found = this.lookupSession(sessionKey);
    if (found === undefined) return;
    this.aliases.set(taskId, found.key);
    if (found.session.sessionId !== undefined) {
      this.resumeSessions.set(taskId, { specId: found.session.specId, sessionId: found.session.sessionId });
    }
  }

  async closeSession(key: string): Promise<void> {
    const found = this.lookupSession(key);
    if (found === undefined) return;
    await found.session.close();
    this.removeSession(found.key);
  }

  private viewOf(session: ExternalSession): ExternalSessionView {
    const caps = session.capabilities;
    return {
      key: session.key,
      specId: session.specId,
      state: session.state,
      ...(session.sessionId !== undefined ? { sessionId: session.sessionId } : {}),
      approval: session.approval,
      catalog: session.catalog,
      capabilities: {
        loadSession: caps?.loadSession === true,
        sessionCapabilities: caps?.sessionCapabilities ?? null,
        promptCapabilities: caps?.promptCapabilities ?? null,
      },
      startedAt: session.startedAt,
      lastActivityAt: session.lastActivityAt,
      pinned: session.pinned,
      ...(session.worktreeKept !== undefined ? { worktreeKept: session.worktreeKept } : {}),
    };
  }

  private knownSessionKeys(): string {
    const keys = [...new Set([...this.sessions.keys(), ...this.aliases.keys()])];
    return keys.length > 0 ? keys.join(', ') : '(none)';
  }

  async listSessions(): Promise<ExternalSessionView[]> {
    await this.sweepSessions();
    return [...this.sessions.values()].map((s) => this.viewOf(s));
  }

  async control(req: ExternalControlRequest): Promise<Result<ExternalSessionView>> {
    await this.sweepSessions();
    const target = req.target.trim();
    if (target === '') return fail('INVALID_ARG', 'target is required (session key: label, background task id or teammate name)');
    const found = this.lookupSession(target);
    if (found === undefined) return fail('INVALID_ARG', `unknown external session "${target}"; known: ${this.knownSessionKeys()}`);
    const session = found.session;
    if (req.approval !== undefined && req.approval !== null) session.setApproval(req.approval);
    switch (req.action) {
      case 'status':
        return ok(this.viewOf(session));
      case 'set': {
        if (req.set === undefined || req.set === null) return fail('INVALID_ARG', 'set payload is required for action "set"');
        const r = await session.configure(req.set);
        if (!r.ok) return r;
        return ok(this.viewOf(session));
      }
      case 'cancel': {
        if (session.state === 'turn') await session.cancel();
        return ok(this.viewOf(session));
      }
      case 'close': {
        await session.close();
        const view = this.viewOf(session);
        this.removeSession(session.key);
        return ok(view);
      }
      case 'reopen': {
        if (session.state === 'ready' || session.state === 'turn') return ok(this.viewOf(session));
        const r = await session.reopen();
        if (!r.ok) return r;
        return ok(this.viewOf(session));
      }
      default:
        return fail('INVALID_ARG', `unknown action: ${String((req as { action?: unknown }).action)}`);
    }
  }

  /** 运行时收口：全部存活会话 close（在飞 turn 由 session.close 以 ABORTED 收口，不悬挂） */
  async dispose(): Promise<void> {
    const all = [...this.sessions.values()];
    this.sessions.clear();
    this.aliases.clear();
    this.turnSinks.clear();
    await Promise.all(all.map((s) => s.close()));
  }
```

6. `runAcp` 合入准入/清扫（Task 8/9 代码基础上）：

- 方法开头 `await this.sweepSessions();`
- 在创建新会话前（`session === undefined` 分支）：

```ts
      const admitted = await this.admitNewSession();
      if (!admitted.ok) return admitted;
```

- 失败/替换分支用 `this.removeSession(sessionKey)` 替换 `this.sessions.delete(sessionKey)`。

- [ ] **Step 4: 跑测确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-agents/runner.sessions.test.js`
Expected: PASS（4 例）

- [ ] **Step 5: Commit**

```bash
git add src/harness/external-agents/runner.ts src/harness/external-agents/runner.sessions.test.ts
git commit -m "feat(external-acp): runner 会话帽/TTL/LRU、control 单点、dispose 与 taskId 别名"
```

---

### Task 11: `sessionOptions` 五面透传（spawn / dispatch / schedule / graph / runner）

**Files:**
- Modify: `src/types.ts`（`SubagentSpawnInput.sessionOptions`）
- Modify: `src/harness/subagent.ts`（schema 常量、normalize/validate、external run 透传、`forkDispatch`、`makeDispatchTool` 与 `makeSpawnTool`）
- Modify: `src/serve/session-wake.ts`、`src/serve/session.ts`、`src/harness/index.ts`（schedule seam 类型透传）
- Modify: `src/session/seglog.ts`（`WakeScheduleRecord.sessionOptions` 存档/净化）
- Modify: `src/harness/tools/schedule-tools.ts`（schema + arm 落缝）
- Modify: `src/graph/agents.ts`（`makeExternalAgent` opts.sessionOptions）
- Test: `src/harness/subagent.spawn.test.ts`、`src/harness/subagent.delegation.test.ts`、`src/harness/tools/schedule-tools.test.ts`、`src/session/seglog.test.ts`、`src/serve/session.wake.test.ts`、`src/graph/agents.test.ts`

**Interfaces:**
- Consumes: `parseSessionOptions`（Task 7）、`ExternalRunRequest.sessionOptions`（Task 8）、`ExternalSessionOptions`（Task 5）
- Produces:
  - `SubagentSpawnInput.sessionOptions?: ExternalSessionOptions`
  - `forkDispatch(..., input.sessionOptions)`
  - `SCHEDULE arm rec.sessionOptions` / `WakeScheduleRecord.sessionOptions`
  - `makeExternalAgent(..., opts.sessionOptions)`
  - `SESSION_OPTIONS_PARAM_SCHEMA`（导出常量，三工具同形 schema）

- [ ] **Step 1: 写失败测试（subagent 校验/透传与 schema 尾断言更新）**

在 `src/harness/subagent.spawn.test.ts`：

1）把既有 `spawn schema:external 属性 + required 数组尾...` 里的尾断言改为：

```ts
  assert.ok(p.required!.includes('external'), 'external 进 required（strict 口径可选项 null 联合）');
  assert.ok(p.required!.includes('sessionOptions'), 'sessionOptions 进 required（null 联合）');
  assert.equal(p.required![p.required!.length - 1], 'sessionOptions', 'sessionOptions 追加在 required 数组尾');
```

2）追加用例：

```ts
test('external+sessionOptions:规范化/透传进 runner 请求；坏形状 INVALID_ARG；null 归一缺席', async () => {
  const runner = makeRunner({ resolve: () => EXT_CODEX, enabledIds: () => ['codex'], run: async (req) => {
    assert.deepEqual(req.sessionOptions, { model: 'm2', mode: 'plan', config: { thinking: true } });
    return ok({ reply: 'done', tokens: 1 });
  } });
  const r = await runner.runSubagent(
    { external: 'codex', prompt: 'p', label: 'L', sessionOptions: { model: 'm2', mode: 'plan', config: { thinking: true } } } as SubagentSpawnInput,
    { budget: { maxSteps: 10 } },
  );
  assert.ok(r.ok, `sessionOptions 应透传:${r.ok ? '' : r.error.message}`);
  assert.equal(normalizeSpawnInput({ label: 'x', sessionOptions: null } as unknown as SubagentSpawnInput).sessionOptions, undefined, 'null 归一缺席');
  assert.throws(
    () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex', sessionOptions: { model: 3 } } as unknown as SubagentSpawnInput),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /sessionOptions\.model/.test(e.message),
  );
});
```

在 `src/harness/subagent.delegation.test.ts` 更新 `dispatch_task schema` 尾断言：

```ts
  assert.ok(params.required!.includes('sessionOptions'));
  assert.equal(params.required![params.required!.length - 1], 'sessionOptions', 'sessionOptions 追加在 required 数组尾');
```

- [ ] **Step 2: 写失败测试（schedule 工具 + seglog + wake 透传）**

`src/harness/tools/schedule-tools.test.ts`：

1）更新既有 `schedule_task` required 尾断言（`external` → `sessionOptions`）：

```ts
    assert.ok(params.required!.includes('sessionOptions'), 'sessionOptions 进 required（null 联合）');
    assert.equal(params.required![params.required!.length - 1], 'sessionOptions', 'sessionOptions 追加在 required 数组尾');
```

2）追加用例并把 `armStub` 的 calls 类型加 `sessionOptions?: unknown`：

```ts
  test('sessionOptions 随调度位落缝；坏形状 INVALID_ARG；null=缺席', async () => {
    const { seam, calls } = armStub();
    const exec = executorOf(makeScheduleTaskTool(seam));
    await exec({ spec: 's', label: 'x', delay_seconds: 3600, at_iso: null, external: 'dsh', sessionOptions: { model: 'm2', config: { thinking: true } } });
    assert.deepEqual(calls[0]!.sessionOptions, { model: 'm2', config: { thinking: true } });
    await exec({ spec: 's', label: 'y', delay_seconds: 3600, at_iso: null, sessionOptions: null });
    assert.equal(calls[1]!.sessionOptions, undefined, 'null 缺席');
    await assert.rejects(
      exec({ spec: 's', label: 'z', delay_seconds: 3600, at_iso: null, sessionOptions: { model: '' } }),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG',
    );
  });
```

`src/session/seglog.test.ts` 追加：

```ts
test('wake-schedule sessionOptions 往返：净化保留合法键、坏形状丢弃不炸读面', () => {
  const rows: SegRowLike[] = [
    { t: 'wake-schedule', id: 'sched-1', fireAt: 100, note: 'n', taskSpec: 'brief', sessionOptions: { model: 'm2', mode: 'plan', config: { thinking: true } } },
    { t: 'wake-schedule', id: 'sched-2', fireAt: 101, note: 'n2', taskSpec: 'brief', sessionOptions: { model: 5 } },
  ];
  const got = reduceWakeScheduleRows(rows);
  assert.deepEqual(got[0]!.sessionOptions, { model: 'm2', mode: 'plan', config: { thinking: true } });
  assert.equal('sessionOptions' in got[1]!, false, '坏形状整体丢弃');
});
```

`src/serve/session.wake.test.ts` 既有「存档→fire 全链回放」用例扩展（同一 test 内改 3 处）：

```ts
  armScheduleOn(rt, { fireAt: Date.now(), note: 'nightly', taskSpec: 'brief', external: 'codex', sessionOptions: { model: 'm2' } });
  ...
  assert.deepEqual(replayed[0]!.sessionOptions, { model: 'm2' }, '存档行携带 sessionOptions');
  ...
  assert.deepEqual(spawned[0]!.sessionOptions, { model: 'm2' }, '到点派发透传 sessionOptions');
```

`src/graph/agents.test.ts` 追加（沿用同文件既有 external 节点夹具形态；既有无 opts 用例断言 `{ external:'codex', label:'dev' }` 不变）：

```ts
test('graph external 节点：opts.sessionOptions 透传进 runSubagent 入参', async () => {
  const calls: SubagentSpawnInput[] = [];
  const fakeRunner = {
    runSubagent: async (input: SubagentSpawnInput) => {
      calls.push(input);
      return ok({ reply: 'r', tokens: 1 });
    },
  };
  const deps = { runner: fakeRunner } as unknown as GraphDeps;
  const node = makeExternalAgent('codex', 'dev', deps, { sessionOptions: { model: 'm2', mode: 'plan' } });
  const ctx = {
    iteration: 0,
    state: { goal: 'g' },
    tokensUsed: 0,
    startedAt: Date.now(),
    termination: graphTerm(),
    results: {},
  } as GraphContext;
  const out = await node.run(ctx, deps, {});
  assert.equal(out.status, 'pass');
  assert.deepEqual(calls[0], { external: 'codex', label: 'dev', sessionOptions: { model: 'm2', mode: 'plan' } });
});
```

- [ ] **Step 3: 跑测确认失败**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/subagent.spawn.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/tools/schedule-tools.test.js`
Expected: FAIL（schema 无 sessionOptions / 类型缺失）

- [ ] **Step 4: 实现**

1. `src/types.ts` `SubagentSpawnInput` 追加：

```ts
  /** 外置 ACP 会话本轮前的动态参数（仅 external 有效；内置 fork 忽略） */
  sessionOptions?: ExternalSessionOptions;
```

2. `src/harness/subagent.ts`：

- import 改为 `import { parseSessionOptions, type ExternalAgentSpec } from '../config/external-agents';`（原已有 `ExternalAgentSpec` 导入）。
- 导出 schema 常量（放在 `makeSpawnTool` 之前）：

```ts
/** sessionOptions 参数 schema（spawn / dispatch_task / schedule_task 三面同形；strict 可空联合，值域由会话目录校验） */
export const SESSION_OPTIONS_PARAM_SCHEMA: Record<string, unknown> = {
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['model', 'mode', 'config'],
  properties: {
    model: { type: ['string', 'null'], description: 'Model id to apply to the external ACP session before this turn (must be offered by the session catalog); null keeps the current value' },
    mode: { type: ['string', 'null'], description: 'Session mode id to apply before this turn (agent-advertised modes); null keeps the current mode' },
    config: { type: ['object', 'null'], additionalProperties: { type: ['string', 'boolean'] }, description: 'ACP config option id → string/boolean value applied before this turn; null applies none' },
  },
  description: 'External ACP session options applied via configure() before this turn: model/mode/config; null (default) = keep the session defaults (ignored for built-in fork subagents)',
};
```

- `normalizeSpawnInput` 追加：

```ts
    sessionOptions: input.sessionOptions !== undefined && jsonAbsent(input.sessionOptions) ? undefined : input.sessionOptions,
```

- `validateSpawnInput` 在 resume 类型守卫后追加：

```ts
    if (input.sessionOptions !== undefined) {
      const parsed = parseSessionOptions(input.sessionOptions);
      if (!parsed.ok) throw new CodedToolError('INVALID_ARG', parsed.message);
    }
```

- `runSubagent` external 分支 `ext.run({...})` 入参补：

```ts
            ...(normalized.sessionOptions !== undefined ? { sessionOptions: normalized.sessionOptions } : {}),
```

- `makeSpawnTool` schema：`required` 末尾追加 `'sessionOptions'`；`properties` 追加 `sessionOptions: SESSION_OPTIONS_PARAM_SCHEMA`。
- `forkDispatch` 入参类型追加 `sessionOptions?: ExternalSessionOptions`；`specInput` 构造追加：

```ts
    ...(input.sessionOptions !== undefined ? { sessionOptions: input.sessionOptions } : {}),
```

- `makeDispatchTool`：`required` 末尾追加 `'sessionOptions'`；`properties` 追加 `sessionOptions: SESSION_OPTIONS_PARAM_SCHEMA`；executor 中 `raw` 类型加 `sessionOptions?: unknown`；归一：

```ts
      const sessionOptions = raw.sessionOptions !== undefined && !jsonAbsent(raw.sessionOptions)
        ? (() => {
            const parsed = parseSessionOptions(raw.sessionOptions);
            if (!parsed.ok) throw new CodedToolError('INVALID_ARG', parsed.message);
            return parsed.value;
          })()
        : undefined;
```

并传入 `forkDispatch(runner, { ..., ...(sessionOptions !== undefined ? { sessionOptions } : {}) })`。

3. `src/harness/tools/schedule-tools.ts`：

- import `parseSessionOptions` from `../../config/external-agents`? path from `harness/tools` to `config`: `../../config/external-agents`; import type `ExternalSessionOptions` from `../../types`；import `SESSION_OPTIONS_PARAM_SCHEMA` from `../subagent`（现有 `requireSpawnLabel` 同 import 合并）。
- `ScheduleArmSeam.arm` 入参加 `sessionOptions?: ExternalSessionOptions`。
- `makeScheduleTaskTool` `required` 末尾加 `'sessionOptions'`，`properties` 加 `sessionOptions: SESSION_OPTIONS_PARAM_SCHEMA`。
- executor `raw` 类型加 `sessionOptions?: unknown`；归一校验（同 dispatch，抛 `CodedToolError('INVALID_ARG', parsed.message)`）；`arm.arm({ fireAt, note, taskSpec: spec, ...(external !== undefined ? { external } : {}), ...(sessionOptions !== undefined ? { sessionOptions } : {}) })`。

4. `src/session/seglog.ts`：

- import `parseSessionOptions` from `../config/external-agents`; import type `ExternalSessionOptions` from `../types`（若已有 types import 合并）。
- `SegRowLike` 的 wake-schedule 载荷类型（`fireAt/note/taskSpec/external/firedAt` 所在 interface，约 L141）加 `sessionOptions?: unknown;`
- `WakeScheduleRecord` 加：

```ts
  /** schedule_task 到点派发的 ACP 会话动态参数（external-acp spec §7.2）；缺席=保持档案默认 */
  sessionOptions?: ExternalSessionOptions;
```

- `reduceWakeScheduleRows` 解码：

```ts
    const parsedOptions = parseSessionOptions(row.sessionOptions);
    const sessionOptions = parsedOptions.ok ? parsedOptions.value : undefined;
    ...
      ...(sessionOptions !== undefined ? { sessionOptions } : {}),
```

5. `src/serve/session-wake.ts`：

- `armScheduleOn(rt, input)` 的 input 类型加 `sessionOptions?: ExternalSessionOptions`（import type）；`logScheduleRowOn` 的 `rt.journal?.log` 载荷加 `...(rec.sessionOptions !== undefined ? { sessionOptions: rec.sessionOptions } : {})`；`fireScheduledOn` 的 `forkDispatch(runner, { spec, label, ...(rec.external…), ...(rec.sessionOptions !== undefined ? { sessionOptions: rec.sessionOptions } : {}) })`。
- 注意 `armScheduleOn` 的 `logScheduleRowOn(rt, { ...input, id })` 自动携带新字段（`WakeScheduleRecord` 已加）。

6. `src/serve/session.ts`：`private armSchedule(input)` 与 assemble 处 schedule seam 类型（约 L331/L730）都加 `sessionOptions?: ExternalSessionOptions`；`src/harness/index.ts` 的 `scheduleArmOpt` 类型（L124/L228）同加。

7. `src/graph/agents.ts`：`RoleAgentOpts` 加 `sessionOptions?: ExternalSessionOptions`（或函数第 4 参 opts 上）；`makeExternalAgent` 的 `runner.runSubagent` 入参改为：

```ts
        {
          external: externalId,
          label,
          ...(opts.sessionOptions !== undefined ? { sessionOptions: opts.sessionOptions } : {}),
        },
```

- [ ] **Step 5: 跑测确认通过**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/subagent.spawn.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/subagent.delegation.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/tools/schedule-tools.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/session/seglog.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/serve/session.wake.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/graph/agents.test.js`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/types.ts src/harness/subagent.ts src/harness/tools/schedule-tools.ts src/session/seglog.ts src/serve/session-wake.ts src/serve/session.ts src/harness/index.ts src/graph/agents.ts src/harness/subagent.spawn.test.ts src/harness/subagent.delegation.test.ts src/harness/tools/schedule-tools.test.ts src/session/seglog.test.ts src/serve/session.wake.test.ts src/graph/agents.test.ts
git commit -m "feat(external-acp): sessionOptions 五面透传(spawn/dispatch/schedule 存档/graph/runner)"
```

---

### Task 12: `external_control` 工具（主链 only + fork 剔除）

**Files:**
- Create: `src/harness/tools/external-control-tool.ts`
- Modify: `src/harness/index.ts`（注册条件 + import）
- Modify: `src/harness/subagent.ts`（deriveChildRegistry exclude）
- Modify: `src/loop/nodes.ts`、`src/graph/nodes.ts`、`src/taskboard/teammate-tools.ts`（fork 派生剔除）
- Test: `src/harness/tools/external-control-tool.test.ts`

**Interfaces:**
- Consumes: `ExternalAgentRunner.control()`（Task 10）、`ExternalSessionView`（Task 10）
- Produces:
  - `export const EXTERNAL_CONTROL_TOOL_NAME = 'external_control'`
  - `makeExternalControlTool(runner: ExternalAgentRunner): RegisteredTool`

- [ ] **Step 1: 写失败测试**

```ts
// src/harness/tools/external-control-tool.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from '../index';
import { ScriptedAdapter } from '../../model/adapter';
import { CodedToolError, type ToolRegistry } from './tools';
import { EXTERNAL_CONTROL_TOOL_NAME, makeExternalControlTool } from './external-control-tool';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { ToolBackend } from '../../types';
import { FakeAcpSandbox } from '../external-agents/acp/acp-test-fixtures';
import { ExternalAgentRunner } from '../external-agents/runner';

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };

function wire(sb: FakeAcpSandbox): void {
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] }, configOptions: [] } };
    if (method === 'session/set_mode') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    if (method === 'session/close') return { jsonrpc: '2.0', id, result: {} };
    return undefined;
  };
}

test('external_control 工具：status/set/cancel/close/reopen 文本 JSON 回执 + 错误分支', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = new ExternalAgentRunner({ sandbox: sb as unknown as ToolBackend, load: () => ({ entries: [DSH] }), maxSessions: 4, sessionTtlMs: 60_000 });
  assert.ok((await runner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  const tool = makeExternalControlTool(runner);
  const out = async (input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const r = await tool.executor(input, undefined as never);
    return JSON.parse((r as { stdout: string }).stdout) as Record<string, unknown>;
  };
  const status = await out({ target: 'L', action: 'status', set: null, approval: null });
  assert.equal(status['key'], 'L');
  assert.equal(status['state'], 'ready');
  assert.equal(status['specId'], 'dsh');
  const set = await out({ target: 'L', action: 'set', set: { model: null, mode: 'plan', config: null }, approval: null });
  assert.equal((set['modes'] as { currentModeId: string }).currentModeId, 'plan', 'set 回刷后的 catalog');
  const approval = await out({ target: 'L', action: 'status', set: null, approval: 'allow' });
  assert.equal(approval['approval'], 'allow');
  const closed = await out({ target: 'L', action: 'close', set: null, approval: null });
  assert.equal(closed['state'], 'dead');
  await assert.rejects(
    tool.executor({ target: 'L', action: 'status', set: null, approval: null }, undefined as never),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG',
  );
});

test('external_control: 注册条件（externalAgents 非空）与 fork 派生面剔除', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-ctl-h-'));
  try {
    const h = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false, externalAgents: [DSH] });
    assert.ok(h.tools.get(EXTERNAL_CONTROL_TOOL_NAME) !== undefined, '外部条目非空时注册');
    assert.equal(h.runner.deriveChildRegistry().get(EXTERNAL_CONTROL_TOOL_NAME), undefined, 'fork 子面剔除');
    const h2 = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false });
    assert.equal(h2.tools.get(EXTERNAL_CONTROL_TOOL_NAME), undefined, '无外部条目不注册');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/tools/external-control-tool.test.js`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现工具与注册/剔除**

新建 `src/harness/tools/external-control-tool.ts`：

```ts
/** external_control 工具：主链 only 的外部 ACP 会话控制面——status/set/cancel/close/reopen。
 *  单点实现归 ExternalAgentRunner.control()；本工厂只做参数归一与回执文本 JSON 成形（serve/GUI 后续复用 control）。 */
import { CodedToolError, type RegisteredTool } from '../tools';
import type { ExternalAgentRunner } from '../external-agents/runner';
import { parseSessionOptions } from '../../config/external-agents';

export const EXTERNAL_CONTROL_TOOL_NAME = 'external_control';

type Action = 'status' | 'set' | 'cancel' | 'close' | 'reopen';

export function makeExternalControlTool(runner: ExternalAgentRunner): RegisteredTool {
  return {
    name: EXTERNAL_CONTROL_TOOL_NAME,
    description:
      'Control a live external ACP subagent session (keyed by the spawn label, background task id or teammate name): status returns state/sessionId/catalog/capabilities; set applies model/mode/config via configure() and returns the refreshed catalog; cancel stops the current turn (session stays ready); close ends the session process and releases the key; reopen reopens a dead session via session/load or session/resume. External sessions keep context across spawn calls with the same label.',
    category: 'subagent',
    fullObservation: true,
    display: { verb: 'EXT_CTL', targetFields: ['target', 'action'] },
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['target', 'action', 'set', 'approval'],
      properties: {
        target: { type: 'string', description: 'Session key: the spawn label, background task id or teammate name' },
        action: { type: 'string', enum: ['status', 'set', 'cancel', 'close', 'reopen'], description: 'Control action' },
        set: {
          type: ['object', 'null'],
          additionalProperties: false,
          required: ['model', 'mode', 'config'],
          properties: {
            model: { type: ['string', 'null'], description: 'Model id from the session catalog; null keeps current' },
            mode: { type: ['string', 'null'], description: 'Mode id from the session catalog; null keeps current' },
            config: { type: ['object', 'null'], additionalProperties: { type: ['string', 'boolean'] }, description: 'Config option id → string/boolean; null applies none' },
          },
          description: 'Required for action=set; pass null for other actions',
        },
        approval: { type: ['string', 'null'], enum: ['ask', 'deny', 'allow', null], description: 'Override the sunshinex-side permission policy for this session; null leaves it unchanged' },
      },
    },
    executor: async (input) => {
      const raw = input as { target?: unknown; action?: unknown; set?: unknown; approval?: unknown };
      const target = typeof raw.target === 'string' ? raw.target.trim() : '';
      if (target === '') throw new CodedToolError('INVALID_ARG', 'target is required');
      const action = raw.action;
      if (action !== 'status' && action !== 'set' && action !== 'cancel' && action !== 'close' && action !== 'reopen') {
        throw new CodedToolError('INVALID_ARG', `unknown action: ${String(action)}`);
      }
      let set: import('../../types').ExternalSessionOptions | null = null;
      if (action === 'set') {
        const parsed = parseSessionOptions(raw.set);
        if (!parsed.ok) throw new CodedToolError('INVALID_ARG', parsed.message);
        if (parsed.value === undefined) throw new CodedToolError('INVALID_ARG', 'set payload is required for action "set"');
        set = parsed.value;
      }
      let approval: 'ask' | 'deny' | 'allow' | null = null;
      if (raw.approval !== undefined && raw.approval !== null) {
        if (raw.approval !== 'ask' && raw.approval !== 'deny' && raw.approval !== 'allow') {
          throw new CodedToolError('INVALID_ARG', `approval must be "ask" | "deny" | "allow"`);
        }
        approval = raw.approval;
      }
      const r = await runner.control({
        target,
        action: action as Action,
        ...(set !== null ? { set } : {}),
        ...(approval !== null ? { approval } : {}),
      });
      if (!r.ok) throw new CodedToolError(r.error.code, r.error.message);
      const view = r.value;
      let out: unknown;
      if (action === 'status') out = view;
      else if (action === 'set') out = view.catalog;
      else out = { state: view.state };
      return { exitCode: 0, stdout: JSON.stringify(out), stderr: '', timedOut: false };
    },
  };
}
```

注册与剔除：

- `src/harness/index.ts`：import `makeExternalControlTool`；在 `this.tools.register({ ...makeSpawnTool(...) })` 之后：

```ts
    if (externalEnabled.length > 0) {
      this.tools.register({ ...makeExternalControlTool(externalRunner), display: { verb: 'EXT_CTL' } });
    }
```

- fork 派生剔除点四处都追加 `EXTERNAL_CONTROL_TOOL_NAME`（import 自 `./tools/external-control-tool` 或 `../tools/external-control-tool` 对应相对路径）：
  - `src/harness/subagent.ts:522` deriveChildRegistry exclude 数组尾部加 `EXTERNAL_CONTROL_TOOL_NAME`
  - `src/loop/nodes.ts:211` exclude 数组尾部加
  - `src/graph/nodes.ts:51` exclude 数组尾部加
  - `src/taskboard/teammate-tools.ts:89` exclude 数组尾部加
  （不要把 `external_control` 加入 `FORK_EXCLUDED_TOOLS` 常量——该常量是板面族契约。）

- [ ] **Step 4: 跑测确认通过**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/tools/external-control-tool.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/fork-face.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/harness/tools/external-control-tool.ts src/harness/tools/external-control-tool.test.ts src/harness/index.ts src/harness/subagent.ts src/loop/nodes.ts src/graph/nodes.ts src/taskboard/teammate-tools.ts
git commit -m "feat(external-acp): external_control 主链工具(status/set/cancel/close/reopen) + fork 面剔除"
```

---

### Task 13: subagent 多轮与 worktree 随会话 + adopt taskId 后置绑定

**Files:**
- Modify: `src/harness/subagent.ts`（external 分支、adoptForegroundRun）
- Test: `src/harness/subagent.spawn.test.ts`（扩 + D140 用例扩展）

**Interfaces:**
- Consumes: `ExternalAgentRunner.sessionCwd` / `bindTaskAlias`（Task 10）、`ExternalSessionOptions`（Task 5）、`ExternalRunRequest.sessionOptions` / `settle`（Task 8）
- Produces: subagent external 分支按 `sessionCwd(finalLabel)` 复用会话 cwd/跳过建树；新会话挂 `settle` 回调；`run` 入参透传 `sessionOptions`；adopt 提交台账后 `bindTaskAlias(taskId, label)`

- [ ] **Step 1: 写失败测试（扩 subagent.spawn.test.ts）**

```ts
test('external 分流:已存活会话续轮复用会话 cwd（不建 worktree/不挂 settle）；跨档案 label 冲突 INVALID_ARG', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-reuse-'));
  try {
    const h = makeExtHarness(tmp);
    const calls: ExternalRunRequest[] = [];
    const runner = h.makeRunner({
      resolve: () => EXT_CODEX,
      sessionCwd: () => ({ key: 'extw', specId: 'codex', cwd: '/reused-tree', state: 'ready' }),
      run: async (req: ExternalRunRequest) => {
        calls.push(req);
        return ok({ reply: 'continued', tokens: 1 });
      },
    });
    const r = await runner.runSubagent(
      { external: 'codex', prompt: 'next', label: 'extw', isolation: 'worktree' } as SubagentSpawnInput,
      { budget: { maxSteps: 10 } },
    );
    assert.ok(r.ok, `续轮应成功:${r.ok ? '' : r.error.message}`);
    assert.equal(calls[0]!.cwd, '/reused-tree', '复用已存活会话 cwd（不再新建树）');
    assert.equal(calls[0]!.settle, undefined, '续轮不挂新 settle');

    const conflictRunner = h.makeRunner({
      resolve: () => EXT_CODEX,
      sessionCwd: () => ({ key: 'extw', specId: 'other-agent', cwd: '/x', state: 'ready' }),
      run: async () => ok({ reply: 'x', tokens: 0 }),
    });
    const conflict = await conflictRunner.runSubagent(
      { external: 'codex', prompt: 'p', label: 'extw' } as SubagentSpawnInput,
      { budget: { maxSteps: 10 } },
    );
    assert.ok(!conflict.ok, 'label 绑定另一档案拒绝（不走建树/不混上下文）');
    assert.equal(conflict.error.code, 'INVALID_ARG');
    assert.match(conflict.error.message, /label "extw" is bound to external agent "other-agent"/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('external 分流:新会话挂 settle 闭包（会话关闭结算）；isolated 新会话保留树由 settle 控制', () =>
  withIso(async (tmp) => {
    const repo = makeRepo();
    try {
      const h = makeExtHarness(tmp);
      const calls: ExternalRunRequest[] = [];
      let created: ExternalRunRequest | undefined;
      const runner = h.makeRunner(
        {
          resolve: () => EXT_CODEX,
          sessionCwd: () => (created !== undefined ? { key: 'neww', specId: 'codex', cwd: created.cwd!, state: 'ready' } : undefined),
          run: async (req: ExternalRunRequest) => {
            created = req;
            calls.push(req);
            return ok({ reply: 'done', tokens: 0 });
          },
        },
        { root: repo },
      );
      const r = await runner.runSubagent({ external: 'codex', prompt: 'p', label: 'neww', isolation: 'worktree' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
      assert.equal(r.ok, true);
      assert.equal(typeof calls[0]!.settle, 'function', '新会话挂 settle 回调');
      assert.ok(fs.existsSync(calls[0]!.cwd!), '会话存活期树保留（未 finally 删）');
      assert.equal(calls[0]!.settle!(calls[0]!.cwd!), undefined, 'session 关闭调用 settle 后干净树删除');
      assert.equal(fs.existsSync(calls[0]!.cwd!), false);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }));
```

并修改 `src/harness/subagent.spawn.test.ts`：

1. `FakeExternalRunner` 类型加可选 `sessionCwd?: (key: string) => { key: string; specId: string; cwd: string; state: string } | undefined;`（既有 fake 无此方法时 subagent 按「无会话」处理）。
2. D140④「在跑期插入 → adoptForegroundRun 转后台」用例的 fake 对象加：

```ts
    const bound: Array<[string, string]> = [];
    // fake 对象内：
    bindTaskAlias: (taskId: string, key: string) => { bound.push([taskId, key]); },
```

在取到 `taskId` 后断言：

```ts
    assert.deepEqual(bound, [[taskId, 'ext fg']], 'adopt 提交台账后后置绑定 taskId→会话 label');
```

3. 既有 D140④ promote-b 用例的 fake 类型里同样允许 `bindTaskAlias?`（只影响类型；代码已用可选调用）。

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/subagent.spawn.test.js`
Expected: FAIL（sessionCwd/settle/adopt 别名未接线）

- [ ] **Step 3: 实现 subagent.ts**

1. external 分支调整（替换原 `if (wantsIsolation...)`/`ext.run`/`finally settle` 段）：

```ts
      let iso: { name: string; tree: string } | undefined;
      let runResult: Result<{ reply: string; tokens: number }> | undefined;
      let keptNote: string | undefined;
      try {
        type SessionCwdLookup = { sessionCwd?: (key: string) => { key: string; specId: string; cwd: string; state: string } | undefined };
        const lookupCwd = (ext as SessionCwdLookup).sessionCwd;
        const existing = lookupCwd !== undefined ? lookupCwd.call(ext, finalLabel) : undefined;
        if (existing !== undefined && existing.specId !== externalId) {
          return fail('INVALID_ARG', `label "${finalLabel}" is bound to external agent "${existing.specId}"; use another label or close that session first`);
        }
        if (existing === undefined && this.wantsIsolation(normalized) && this.deps.root !== undefined && isRepo(this.deps.root)) {
          const created = createWorktree(this.deps.root, dataDirReal(this.deps.root), subagentTreeName(finalLabel));
          if (created.ok) iso = { name: created.value.name, tree: created.value.path };
          else if (created.error.code !== 'WORKTREE_NOT_A_REPO') {
            return fail('INCOMPLETE', `[${finalLabel}] isolation failed (${created.error.code})`);
          }
        }
        const resumeKey = normalized.resume !== undefined && normalized.resume.trim() !== '' ? normalized.resume.trim() : undefined;
        const cwd = existing?.cwd ?? iso?.tree ?? rootCwd;
        try {
          runResult = await ext.run({
            id: externalId,
            label: finalLabel,
            prompt: brief,
            ...(resumeKey !== undefined ? { resume: resumeKey } : {}),
            ...(opts?.taskId !== undefined ? { taskId: opts.taskId } : {}),
            ...(normalized.sessionOptions !== undefined ? { sessionOptions: normalized.sessionOptions } : {}),
            cwd,
            ...(iso !== undefined ? { settle: () => this.settleSubagentTree(iso) } : {}),
            deadlineAt: budget.deadlineAt ?? Date.now() + EXTERNAL_AGENT_DEFAULT_DEADLINE_MS,
            ...(opts?.signal !== undefined ? { signal: opts.signal } : {}),
            ...(this.deps.onEvent !== undefined ? { onEvent: this.deps.onEvent } : {}),
          });
        } finally {
          if (iso !== undefined) {
            // 会话已建（真 runner 已登记）则随会话 close/TTL 结算；ext.run 早退失败未建会话时就地结算
            const live = lookupCwd !== undefined ? lookupCwd.call(ext, finalLabel) : undefined;
            if (live === undefined) keptNote = this.settleSubagentTree(iso);
          }
        }
      } finally {
        const left = (this.inFlightLabels.get(label) ?? 1) - 1;
        if (left <= 0) this.inFlightLabels.delete(label);
        else this.inFlightLabels.set(label, left);
      }
```

2. `adoptForegroundRun` 在 `const task = ledger.submit(...)` 之后追加：

```ts
    if (input.external !== undefined) {
      type AliasBinder = { bindTaskAlias?: (taskId: string, key: string) => void };
      const binder = (this.deps.externalRunner as AliasBinder | undefined)?.bindTaskAlias;
      if (binder !== undefined) binder.call(this.deps.externalRunner, task.id, label);
    }
```

（`label` 取 `requireSpawnLabel(input.label)` 的结果；同函数已有 `const label = requireSpawnLabel(input.label);` 可直接用。）

- [ ] **Step 4: 跑测确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/subagent.spawn.test.js`
Expected: PASS（含既有 external/worktree/promote 用例）

- [ ] **Step 5: Commit**

```bash
git add src/harness/subagent.ts src/harness/subagent.spawn.test.ts
git commit -m "feat(external-acp): subagent 续轮复用会话 cwd/worktree 随会话结算/sessionOptions 透传/adopt taskId 别名"
```

---

### Task 14: teammate 长驻会话 + Harness 字段化 dispose + TUI 收口

**Files:**
- Modify: `src/taskboard/teammate.ts`（external run `pinned: true`；`stop()` close 会话）
- Modify: `src/harness/index.ts`（`readonly externalRunner` 字段 + 构造赋值 + `onEvent` 注入 + `dispose` 调用）
- Modify: `src/tui/session.ts`（`dispose()` 调 `harness.dispose()`）
- Test: `src/harness/teammate-spawn.test.ts`（fake 加 closeSession/pinned 断言 + stop 关闭断言）
- Test: `src/harness/external-dispose.test.ts`（新）
- Test: `src/tui/session.dispose.test.ts`（新）

**Interfaces:**
- Consumes: `ExternalAgentRunner.dispose` / `closeSession`（Task 10）、`ExternalRunRequest.pinned`（Task 8）、`Harness.dispose`（现只关 netProxy）
- Produces:
  - `Harness.readonly externalRunner: ExternalAgentRunner`（构造期创建，`Harness.dispose()` 内 `await this.externalRunner.dispose()`）
  - `ExternalAgentRunner` 构造注入 `deps.onEvent`（harness 的 `opts.onEvent`）
  - teammate 外部成员 `stop()` 关闭其会话；长驻会话 `pinned=true` 不参与 TTL/CAP 淘汰

- [ ] **Step 1: 写失败测试**

1. `src/harness/teammate-spawn.test.ts`：`externalRunnerFake` 返回对象加 `closed: string[]` 与 `closeSession`：

```ts
function externalRunnerFake(
  configuredIds: string[],
  run: (req: ExternalRunRequest, calls: number) => Promise<Result<ExternalRunResult>>,
): ExternalAgentRunner & { reqs: ExternalRunRequest[]; closed: string[] } {
  const fake = {
    reqs: [] as ExternalRunRequest[],
    closed: [] as string[],
    resolve: (id: string) =>
      configuredIds.includes(id)
        ? ({ id, name: id, transport: 'cli', command: 'ext', args: ['{prompt}'], dialect: 'text', enabled: true } as never)
        : undefined,
    enabledIds: () => configuredIds,
    run: async (req: ExternalRunRequest) => {
      fake.reqs.push(req);
      return run(req, fake.reqs.length);
    },
    closeSession: async (key: string) => {
      fake.closed.push(key);
    },
  };
  return fake as unknown as ExternalAgentRunner & { reqs: ExternalRunRequest[]; closed: string[] };
}
```

并在既有「外部成员 execute」用例末尾/返回 reqs 断言处加 `assert.equal(reqs[0]!.pinned, true, '外部成员会话 pin 住（不参与 TTL/CAP）');`；新增用例：

```ts
test('外部 teammate stop():关闭其长驻会话（按成员名 closeSession）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-close-'));
  try {
    const rig = makeExternalRig(tmp);
    const { tm } = rig.makeExternal('w1', 'codex', async () => ok({ reply: 'r', tokens: 1 }));
    const runner = (tm as unknown as { deps: { externalRunner: { closed: string[] } } }).deps.externalRunner;
    tm.stop();
    assert.deepEqual(runner.closed, ['w1'], 'stop 关闭外部会话');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
```

2. 新建 `src/harness/external-dispose.test.ts`：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from './index';
import { ScriptedAdapter } from '../model/adapter';
import type { ExternalAgentSpec } from '../config/external-agents';
import type { ToolBackend } from '../types';
import { FakeAcpSandbox } from './external-agents/acp/acp-test-fixtures';

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };

test('Harness.dispose: externalRunner 字段持有且 dispose 关闭全部 ACP 会话', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-h-ext-dispose-'));
  const sb = new FakeAcpSandbox();
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', configOptions: [] } };
    if (method === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    if (method === 'session/close') return { jsonrpc: '2.0', id, result: {} };
    return undefined;
  };
  try {
    const h = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false, externalAgents: [DSH], backend: sb as unknown as ToolBackend });
    const r = await h.externalRunner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 5000 });
    assert.ok(r.ok, `首轮 ok:${r.ok ? '' : r.error.message}`);
    await h.dispose();
    assert.ok(sb.killed.length >= 1, 'dispose 关闭并杀掉 ACP 会话进程');
    assert.ok(!(await h.externalRunner.control({ target: 'L', action: 'status' })).ok, 'dispose 后会话表清空');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
```

3. 新建 `src/tui/session.dispose.test.ts`：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SessionController } from './session';
import { ScriptedAdapter } from '../model/adapter';

test('TUI SessionController.dispose(): 关闭 harness（external 会话随 Harness.dispose 收口）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tui-dispose-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter([]) });
    let disposed = false;
    (ctrl.runtime.harness as unknown as { dispose: () => Promise<void> }).dispose = async () => {
      disposed = true;
    };
    ctrl.dispose();
    assert.equal(disposed, true, 'TUI dispose 调 harness.dispose（不再只调 mcpClose）');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑测确认失败**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-dispose.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/tui/session.dispose.test.js`
Expected: FAIL（`externalRunner` 字段不存在 / TUI dispose 未调 harness.dispose）

- [ ] **Step 3: 实现**

1. `src/harness/index.ts`：

- 字段区（`readonly runner: SubagentRunner;` 附近）加：

```ts
  /** 外置智能体执行单元（Runner 同款：会话 control/status 与 dispose 的宿主持有面） */
  readonly externalRunner: ExternalAgentRunner;
```

- 构造函数原：

```ts
    const externalRunner = new ExternalAgentRunner({
      sandbox: this.sandbox,
      ...(dataDir !== undefined ? { dataDir } : {}),
      ...(opts.ask !== undefined ? { ask: opts.ask } : {}),
      ...(opts.externalAgents !== undefined ? { load: () => ({ entries: opts.externalAgents!, warnings: [] }) } : {}),
    });
```

改成：

```ts
    this.externalRunner = new ExternalAgentRunner({
      sandbox: this.sandbox,
      ...(dataDir !== undefined ? { dataDir } : {}),
      ...(opts.ask !== undefined ? { ask: opts.ask } : {}),
      ...(opts.externalAgents !== undefined ? { load: () => ({ entries: opts.externalAgents!, warnings: [] }) } : {}),
      ...(opts.onEvent !== undefined ? { onEvent: opts.onEvent } : {}),
    });
    const externalRunner = this.externalRunner;
```

- `dispose()`：

```ts
  async dispose(): Promise<void> {
    this.disposed = true;
    await this.externalRunner.dispose();
    const proxy = this.netProxy;
    this.netProxy = null;
    this.safety.setNetworkProxyPort(null);
    if (proxy !== null) await proxy.close();
  }
```

2. `src/tui/session.ts` `dispose()`：

```ts
  dispose(): void {
    if (this.kickTimer !== undefined) clearInterval(this.kickTimer);
    this.kickTimer = undefined;
    void this.runtime.harness.mcpClose();
    void this.runtime.harness.dispose();
  }
```

3. `src/taskboard/teammate.ts`：

- external run 入参加 `pinned: true`：

```ts
        r = await this.deps.externalRunner.run({
          id: this.externalId,
          label: this.name,
          prompt: `Task ${task.id}: ${task.title}\n${task.spec}`,
          cwd: this.deps.root,
          deadlineAt: startedAt + this.taskTimeoutMs,
          signal: taskAbort.signal,
          pinned: true,
          onEvent: tagger,
        });
```

- `stop()`：

```ts
  stop(): void {
    this.stoppedFlag = true;
    this.abort.abort();
    this.currentTaskAbort?.abort();
    if (this.externalId !== undefined) void this.deps.externalRunner?.closeSession(this.name);
  }
```

- [ ] **Step 4: 跑测确认通过**

Run:
`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/external-dispose.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/tui/session.dispose.test.js && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/teammate-spawn.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/harness/index.ts src/tui/session.ts src/taskboard/teammate.ts src/harness/external-dispose.test.ts src/tui/session.dispose.test.ts src/harness/teammate-spawn.test.ts
git commit -m "feat(external-acp): Harness 字段化 externalRunner + dispose 收口；teammate 长驻会话 pinned/stop 关闭；TUI dispose 补口"
```

---

### Task 15: TUI ChildPanel `notice` 分支（plan / 脏树提示可读）

**Files:**
- Modify: `src/tui/child-panel.ts`
- Test: `src/tui/child-panel.callup.test.ts`（扩）

**Interfaces:**
- Consumes: `SessionEvent` `notice`（Task 3 `plan`/`plan_update` → notice；Task 5 `worktree-kept`/`session-exit` notice）
- Produces: `onChildEvent` 对 `notice` 落一条文本转录行（不触主链）

- [ ] **Step 1: 写失败测试**

在 `src/tui/child-panel.callup.test.ts` 追加：

```ts
test('onChildEvent: notice 事件（plan/脏树提示）落文本转录行，不触主链', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-child-notice-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const ev = (text: string, payload: Record<string, unknown>): SessionEvent =>
      ({ type: 'notice', text, payload: { subagent: 'w1', ...payload }, ts: Date.now() }) as never;
    onChildEvent(ctrl, ev('Plan:\n- [pending] A', { kind: 'plan', entries: [{ content: 'A', status: 'pending' }] }), 'w1');
    onChildEvent(ctrl, ev('worktree kept for inspection: /tree', { kind: 'worktree-kept' }), 'w1');
    const child = ctrl.state.children.find((c) => c.label === 'w1');
    assert.ok(child, '子智能体面板态已建');
    const texts = child.transcript.filter((l) => l.kind === 'text').map((l) => l.text);
    assert.ok(texts.some((t) => t.includes('Plan:') && t.includes('[pending] A')), 'plan notice 落转录');
    assert.ok(texts.some((t) => t.includes('worktree kept for inspection')), '脏树保留 notice 落转录');
    assert.equal(ctrl.state.board.tasks !== undefined, true, '主链板态正常');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑测确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/tui/child-panel.callup.test.js`
Expected: FAIL（`notice` 走 default return，子面板无转录行）

- [ ] **Step 3: 实现 child-panel notice 分支**

在 `src/tui/child-panel.ts` 的 `switch (e.type)` 中、`case 'usage'` 之前插入：

```ts
    case 'notice': {
      // 外置 ACP plan/脏树保留等会话级提示：落文本行（保持顺序：先收束半行与思考段）
      flushBuf();
      closeThink();
      const text = e.text ?? '';
      if (text !== '') transcript = [...transcript, { kind: 'text' as const, text }];
      break;
    }
```

- [ ] **Step 4: 跑测确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/tui/child-panel.callup.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/tui/child-panel.ts src/tui/child-panel.callup.test.ts
git commit -m "feat(external-acp): TUI ChildPanel 消费 notice(plan/脏树提示落转录行)"
```

---

### Task 16: 文档同步与全量门禁

**Files:**
- Modify: `docs/REPO-MAP.md`（`harness/external-agents/` 行：acp/ 子模块 + runner 会话会话帽/TTL/LRU/control/dispose；`serve/session-wake.ts` 行若有逐目录注记视情况；`config/external-agents` 行补三键）
- Modify: `MANUAL.md`（外置智能体专节：多轮/ACP 会话、`model`/`mode`/`config` 默认值、`sessionOptions`、`external_control`、`session/cancel`/`resume` 语义、新 env 槽 `SUNSHINEX_EXTERNAL_SESSION_CAP` / `SUNSHINEX_EXTERNAL_SESSION_TTL_MS` / `SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS`）
- Modify: `docs/superpowers/specs/2026-12-25-external-acp-sessions-design.md`（头部状态行追加「P0–P2 计划已产出：docs/superpowers/plans/2026-12-26-external-acp-sessions-core.md」）
- Test: 无新测试（文档改动）

**Interfaces:**
- Consumes: 全部前序任务
- Produces: 文档与实现一致；全量门禁通过

- [ ] **Step 1: 文档同步**

`docs/REPO-MAP.md` 的 external-agents 目录行更新为（保留原句式简洁风格）：

```text
external-agents/  # 外置智能体执行（runner：并发信号量护在飞 turn + ACP 常驻会话表/帽/TTL/LRU/control/别名/dispose + cli/acp 传输分派 + 续跑登记册；acp/：SDK 连接/行过滤/update 归约/ask 桥/ExternalSession 状态机；transports/ cli 子进程 headless；dialects claude/codex 事件翻译；semaphore）
```

`MANUAL.md` 外置智能体专节补充（按原小节层级追加，示意内容；措辞随原文风格）：

- 能力：同 label 多次 `spawn` 续轮（同一 ACP 会话）；`resume` 支持 ACP（ready 续轮 / dead `session/load|resume`）；`external_control` 工具（status/set/cancel/close/reopen）与 ACP `configure()`（model/mode/config）。
- 配置：`externalAgents` 条目新增 `model`/`mode`/`config` 默认值（仅 acp 传输；建会话时应用）。
- 工具：`spawn`/`dispatch_task`/`schedule_task` 支持 `sessionOptions`；`external_control` 只在配置了启用外置条目时注册，且不在 fork 子智能体工具面。
- 环境槽：`SUNSHINEX_EXTERNAL_SESSION_CAP`（缺省 12）、`SUNSHINEX_EXTERNAL_SESSION_TTL_MS`（缺省 30 分钟）、`SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS`（缺省 5000ms）。
- `resume` 跨档案归属错配报 `INVALID_ARG`（`session "X" belongs to <specId>, not <id>`）。

spec 头部状态行追加计划指针。

- [ ] **Step 2: 全量门禁**

Run:

```bash
pnpm build
pnpm test
pnpm selfcheck
pnpm arch-check
```

Expected: 全部 EXIT=0（tsc strict 零错；全量测试绿；selfcheck 工具清单含 `external_control` 仅当 external 装配；arch-check R1–R5 0 违规）

- [ ] **Step 3: Commit**

```bash
git add docs/REPO-MAP.md MANUAL.md docs/superpowers/specs/2026-12-25-external-acp-sessions-design.md
git commit -m "docs(external-acp): REPO-MAP/MANUAL/spec 同步 P0–P2 会话化实现"
```

---

## 后续计划衔接（不在本计划执行）

| 计划 | 范围 | 依赖本计划产出 |
|---|---|---|
| P3+ 预置 | 13 家 ACP 预置表、`ExternalAgentPreset.env` 合并、`probeExternalAgent` env 注入、`KNOWN_ENTRY_KEYS` 扩展 | `ExternalAgentSpec.model/mode/config`、`parseExternalAgentsAll`、`probeAcpHandshake`（新增 env 参数） |
| P4 GUI/serve | `GET /session/:id/external-sessions` + `POST /session/:id/external-sessions/op`（open/prompt/set/cancel/close/reopen）、`gui` 控制条/新建会话/设置页三键/预设静态表 | `ExternalAgentRunner.control()` / `listSessions()` / `ExternalSessionView` / 持久 `onEvent` sink / `Harness.externalRunner` 字段 |
| P5 Registry | `AcpRegistrySource` 安装器、`externalAgents[].registry` 字段、GUI「从 ACP Registry 添加」 | `KNOWN_ENTRY_KEYS` / catalog patch / CLI spec-file 三键扩展模式 |




