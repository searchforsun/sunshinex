# 外置智能体（external agents）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** spawn / dispatch_task / schedule_task / graph 节点 / create_agent_teammate 五个子智能体面支持 `external` 参数，经统一 ExternalAgentRunner 以 cli/acp 双传输驱动本机已安装的外部编码智能体（codex、claude code、opencode、dsh、antigravity、grok、glm），设置页可配置与探测。

**Architecture:** harness 内单实例 `ExternalAgentRunner`（并发帽 2、deadline 硬闸、abort 杀进程树），`SubagentRunner.runSubagent` 在 fork 组装之前按 `input.external` 分流，返回 `Result<{reply,tokens}>` 原路回归——后台两段式/插入让路/task_wait/task_stop/worktree 全部免费复用。配置走全局 settings.json 结构化键 `externalAgents`（voiceModels 同款：config 叶解析 + catalog 写面 + voice-models handler 同构端点 + GUI 设置页横卡）。

**Tech Stack:** TypeScript strict（CommonJS）、node:test、React 18；零新第三方依赖（node:child_process 经既有 ProcessSandbox；SVG 资产手落文件）。

**Spec:** `docs/superpowers/specs/2026-12-18-external-agents-design.md`（计划与 spec 冲突时以 spec 为准，发现 spec 缺陷先改 spec）

## Global Constraints

- 提示词/链面文案恒英文单语（写链判据：`appendChain`/observation）；外观面一律 `t(en, zh)`，禁模块级常量冻结
- 一切随机 id 走 `src/ids.ts` `newId(prefix)`；禁散写 `Math.random()`/`Date.now` 拼 id（R2 门禁）
- 平台：路径 `path.join/resolve`；子进程平台分支只允许 `ProcessSandbox` 本文件；命令经 shell 决议链（Git Bash on Windows）
- 前缀缓存：external 过程事件零写链；spawn 工具 description 注入属装配期常量；提示词面禁 `new Date`/`Math.random`（R3 门禁）
- 新共享类型登记 `src/types.ts`；测试与被测同目录 `*.test.ts`；提交前过 `pnpm build`；最后跑全量 `pnpm test` + `pnpm selfcheck` + `pnpm arch-check`
- taskboard `ExternalCliExecutor` 行为不动（仅 Task 1/3 的 import/公共函数改引，`external-cli.test.ts` 断言零变化为回归锚）
- 安全：配置只读全局档；放权 flag 不进预置 args；ACP 审批一律 deny；ssh root → NOT_SUPPORTED

---

### Task 1: shellQuote 中性叶单点

**Files:**
- Create: `src/shellquote.ts`
- Modify: `src/taskboard/executors/external-cli.ts`（删本地 `shellQuote`，改引）
- Test: 既有 `src/taskboard/executors/external-cli.test.ts`（零改动，回归锚）

**Interfaces:**
- Produces: `export function shellQuote(s: string): string`（POSIX 单引号转义 `'…'\''…'` 形态）

- [ ] **Step 1: 建中性叶**（无独立测试——消费面回归锚已覆盖；纯函数 4 行）

```ts
/** POSIX 单引号转义单点（'…'\''…' 形态）：外部 agent 命令拼装与 taskboard 外部执行体共用。
 *  shell 决议本身交 sandbox 既有链，引号形态全仓只此一处。 */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
```

- [ ] **Step 2: taskboard 改引**：`external-cli.ts` 删除本地 `function shellQuote` 定义，文件头加 `import { shellQuote } from '../../shellquote';`——`external-cli.test.ts` 内 `claude -p 'do '\''the'\'' thing' ...` 断言零改动必须继续绿。

- [ ] **Step 3: 验证** `pnpm build && node --test dist/taskboard/executors/external-cli.test.js`（或 `pnpm test` 全量）→ PASS

- [ ] **Step 4: Commit** `refactor(core): shellQuote 抽中性叶单点——external-agents 与 taskboard 外部执行体同引`

---

### Task 2: externalAgents 配置解析 + 七家预设

**Files:**
- Modify: `src/config/settings.ts`（`SettingsDoc.externalAgents?: unknown` + `parseSettingsFile` 识别）
- Create: `src/config/external-agents.ts`
- Test: `src/config/external-agents.test.ts`

**Interfaces:**
- Produces:
  - `type ExternalTransport = 'cli' | 'acp'`；`type ExternalDialect = 'text' | 'claude-stream-json' | 'codex-jsonl' | 'acp'`
  - `interface ExternalAgentSpec { id: string; name: string; description?: string; transport: ExternalTransport; command: string; args: string[]; dialect: ExternalDialect; approval?: 'ask' | 'deny' | 'allow'; env?: Record<string,string>; loginHint?: string; probeArgs?: string[]; enabled: boolean }`（`description` 一句话用途说明供模型选实例；`approval` 缺省 `'ask'`，非法值告警归缺省；仅 acp 传输消费）
  - `const EXTERNAL_AGENT_PRESETS: Readonly<Record<string, { name: string; transport: ExternalTransport; command: string; args: string[]; dialect: ExternalDialect; loginHint: string }>>`
  - `function parseExternalAgentsAll(raw: unknown, origin: string): { entries: ExternalAgentSpec[]; warnings: string[] }`
  - `function loadExternalAgents(): { entries: ExternalAgentSpec[]; warnings: string[] }`（读全局档；含 disabled 条目——启停由消费面 filter）
  - `function externalAgentsSig(): string`（漂移基线 sig：**已启用**条目 `id(name):description` 按 id 排序 join '\n'；DriftDetector 第八基线用——漂移=比对此值，条目决议实时读盘见 Task 5/7）

- [ ] **Step 1: 写失败测试**（覆盖：preset 合并/覆盖、告警跳条目、id 词法、同名保首、`~`/`$ENV:` 展开、enabled 归一、disabled 条目保留）

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExternalAgentsAll } from './external-agents';

const PK = (over: Record<string, unknown>): Record<string, unknown> => ({ id: 'codex', preset: 'codex', ...over });

test('preset 合并:条目只写 id+preset,展开为预置全字段', () => {
  const { entries, warnings } = parseExternalAgentsAll([PK({})], 'test');
  assert.equal(warnings.length, 0);
  const e = entries[0]!;
  assert.equal(e.transport, 'cli');
  assert.equal(e.command, 'codex');
  assert.deepEqual(e.args, ['exec', '--json', '-']);
  assert.equal(e.dialect, 'codex-jsonl');
  assert.equal(e.loginHint, 'codex login');
  assert.equal(e.enabled, true);
});

test('preset 覆盖:显式键逐键压过预置;未知 preset 告警跳条目', () => {
  const a = parseExternalAgentsAll([PK({ command: '/opt/codex' })], 't').entries[0]!;
  assert.equal(a.command, '/opt/codex');
  const b = parseExternalAgentsAll([PK({ preset: 'nope' })], 't');
  assert.equal(b.entries.length, 0);
  assert.match(b.warnings[0]!, /preset.*nope/);
});

test('校验:缺 id/坏词法/同名重复保首/无 preset 无 command 各自告警或跳过', () => {
  const r = parseExternalAgentsAll([
    { preset: 'codex' },                          // 缺 id → 跳
    { id: 'bad id', preset: 'codex' },            // 坏词法 → 跳
    PK({}), PK({}),                               // 同名重复 → 保首
    { id: 'x' },                                  // 无 preset 无 command → 跳
  ], 't');
  assert.deepEqual(r.entries.map((e) => e.id), ['codex']);
  assert.ok(r.warnings.length >= 3);
});

test('env 展开:~ 与 $ENV:VAR;enabled/approval 非法值告警归缺省;disabled 保留', () => {
  process.env.__EXT_TEST_VAR = 'hello';
  const { entries, warnings } = parseExternalAgentsAll([
    PK({ env: { A: '~/sub', B: '$ENV:__EXT_TEST_VAR', C: '$ENV:__EXT_MISSING__' } }),
    PK({ id: 'claude-code', preset: 'claude-code', enabled: false, enabledNote: 1 }),
    PK({ approval: 'sometimes' }),
  ], 't');
  assert.equal(entries[0]!.env!['A'], `${(process.env.HOME ?? process.env.USERPROFILE)}/sub`);
  assert.equal(entries[0]!.env!['B'], 'hello');
  assert.equal(entries[0]!.env!['C'], '');
  assert.ok(warnings.some((w) => w.includes('__EXT_MISSING__')));
  assert.equal(entries[1]!.enabled, false);
  assert.ok(warnings.some((w) => w.includes('enabled')));
  assert.equal(entries[2]!.approval, 'ask');            // 非法值归缺省
  assert.equal(parseExternalAgentsAll([PK({ approval: 'deny' })], 't').entries[0]!.approval, 'deny');
});
```

- [ ] **Step 2: 跑测确认失败** `pnpm build && node --test dist/config/external-agents.test.js` → FAIL（模块不存在）

- [ ] **Step 3: 实现** `src/config/external-agents.ts`。核心结构（完整实现按此骨架展开）：

```ts
/** 外置智能体配置（settings.json 结构化键 externalAgents）：只读全局档（防项目档注入本机命令，
 *  channels 全局豁免同裁定）。条目 = preset 缺省 + 用户逐键覆盖；宽容解析（voiceModels 同律：
 *  形状坏跳条目不炸装载、逐条告警）。prompt 投递约定：args 占位符 {prompt}=argv、{promptFile}=临时
 *  简报文件、皆无（cli）=stdin；acp 无占位符概念。 */
import * as os from 'os';
import { loadGlobalSettings, parseSettingsFile } from './settings';

const AGENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;   // daemon AGENT_ID_RE 同款

export const EXTERNAL_AGENT_PRESETS = {
  codex:         { name: 'Codex',           transport: 'cli', command: 'codex',    args: ['exec', '--json', '-'], dialect: 'codex-jsonl',        loginHint: 'codex login' },
  'claude-code': { name: 'Claude Code',     transport: 'cli', command: 'claude',   args: ['-p', '--output-format', 'stream-json', '--verbose'], dialect: 'claude-stream-json', loginHint: 'claude auth login' },
  opencode:      { name: 'OpenCode',        transport: 'cli', command: 'opencode', args: ['run', '{prompt}'],    dialect: 'text',               loginHint: 'opencode auth login' },
  dsh:           { name: 'DeepSeek Harness',transport: 'acp', command: 'dsh',      args: ['--profile', 'acp'],   dialect: 'acp',                loginHint: 'dsh-acp login (or set DEEPSEEK_API_KEY)' },
  antigravity:   { name: 'Antigravity',     transport: 'acp', command: 'antigravity', args: ['acp', '--process-per-session'], dialect: 'acp', loginHint: 'sign in with Google on first session' },
  grok:          { name: 'Grok Build',      transport: 'acp', command: 'grok',     args: ['acp'],                dialect: 'acp',                loginHint: 'sign in via Grok settings (or env key)' },
  glm:           { name: 'GLM Agent',       transport: 'acp', command: 'glm-acp-agent', args: [],                dialect: 'acp',                loginHint: 'set GLM API key' },
} as const;
```

解析要点（全部实现，逐条对应测试）：id trim 后过 `AGENT_ID_RE` 否则告警跳过；同名重复告警保首条；
`preset` 在表内取缺省再逐键覆盖（`preset` 不在表 → 告警跳条目；**id≠preset id 由 catalog 写面校验，解析面不拦**）；
无 preset 时 `command` 必备否则跳过、`transport`/`dialect` 非法值告警归缺省（cli/text）、`approval` 非法值告警归
`'ask'`；`env` 值展开 `~` → `os.homedir()`、`$ENV:NAME` → `process.env[NAME] ?? ''`（缺失加告警）；`enabled`
非布尔告警归 true。`loadExternalAgents()` 照 `loadVoiceModels` 的 read-try-catch 形态读全局档
（`parseSettingsFile` throw 按 undefined）。

- [ ] **Step 4: settings.ts 挂键**：`SettingsDoc` 加 `externalAgents?: unknown;` 字段、`parseSettingsFile` 加 `if (key === 'externalAgents') { externalAgents = root[key]; continue; }` 同族分支（照 voiceModels 逐字形态）。

- [ ] **Step 5: 跑测通过** + `pnpm build` 零错 → Commit `feat(config): externalAgents 结构化键解析——七家预置 preset 合并/覆盖/宽容告警,全局档单读`

---

### Task 3: dialects 公共纯函数（taskboard 改引）

**Files:**
- Create: `src/harness/external-agents/dialects.ts`
- Modify: `src/taskboard/executors/external-cli.ts`（claude 翻译分支改调公共函数）
- Test: `src/harness/external-agents/dialects.test.ts`；回归锚 `external-cli.test.ts` 零改动

**Interfaces:**
- Produces:
  - `interface DialectState { reply: string; tokens: number; conclusion?: string; toolCallSeq: number; pendingCallIds: string[] }`；`function createDialectState(): DialectState`
  - `function translateClaudeLine(line: string, st: DialectState, subagent: string, ts: number): SessionEvent[]`（副作：更新 st；conclusion 在场即终态）
  - `function translateCodexLine(line: string, st: DialectState, subagent: string, ts: number): SessionEvent[]`（同形态）
  - `function dialectResult(st: DialectState): { reply: string; tokens: number }`（reply=conclusion ?? 累计文本；无 → ''，调用方按无正文 fail）

- [ ] **Step 1: 失败测试**——真录 fixture 驱动（claude 行取自 `external-cli.test.ts` 既有预录行；codex 行按 `codex exec --json` thread/turn/item 事件形态）：

```ts
test('claude-stream-json:文本段/tool_use/tool_result FIFO 配对/result 收结论与 tokens', () => {
  const st = createDialectState();
  const ev: SessionEvent[] = [];
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'system', subtype: 'init' }), st, 's', 1));
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi ' }] } }), st, 's', 2));
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { f: 'x' } }] } }), st, 's', 3));
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }), st, 's', 4));
  ev.push(...translateClaudeLine('not json', st, 's', 5));
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'result', result: 'done', usage: { input_tokens: 3, output_tokens: 4 } }), st, 's', 6));
  assert.deepEqual(ev.map((e) => `${e.type}:${e.text}`), ['token:hi ', 'tool-call:Read', 'tool-result:[{"type":"tool_result","content":"ok"}]']);
  assert.deepEqual(ev.every((e) => e.payload!.subagent === 's'), true);
  assert.deepEqual(dialectResult(st), { reply: 'done', tokens: 7 });
});

test('codex-jsonl:item.completed agent_message 累计正文;command_execution → call/result;turn.completed usage', () => {
  const st = createDialectState();
  const ev = [
    { type: 'thread.started', thread_id: 't1' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'part1 ' } },
    { type: 'item.started', item: { type: 'command_execution', command: 'ls', aggregated_output: '' } },
    { type: 'item.completed', item: { type: 'command_execution', command: 'ls', aggregated_output: 'a\n' } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'part2' } },
    { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } },
  ].map((o, i) => translateCodexLine(JSON.stringify(o), st, 's', i)).flat();
  assert.equal(ev.filter((e) => e.type === 'token').map((e) => e.text).join(''), 'part1 part2');
  assert.equal(ev.filter((e) => e.type === 'tool-call').length, 1);
  assert.equal(ev.filter((e) => e.type === 'tool-result').length, 1);
  assert.equal(st.tokens, 15);
  assert.equal(st.reply, 'part1 part2');   // codex 无 result 行:reply=累计 agent_message
});
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现** `dialects.ts`：

claude 翻译逐字搬 `external-cli.ts` `handleLine` 的 assistant/user/result 三分支（token/tool-call 自增 callId `ext-<n>`/tool-result FIFO/result→conclusion+tokens），改为纯函数形态（事件数组返回、state 显式传参、`emit` 回调改收集）。codex 翻译：`item.completed && item.type==='agent_message'` → token 事件 + `st.reply` 累计；`command_execution` started → tool-call（input={command}）、completed → tool-result（text=aggregated_output 截 200）；`turn.completed` → usage 入 `st.tokens`；未知行忽略。坏 JSON 行 `try { JSON.parse } catch { return [] }`。

- [ ] **Step 4: taskboard 改引**：`external-cli.ts` `handleLine` 内 assistant/user/result 三分支体改为调 `translateClaudeLine(line, st, subagent, Date.now())`（自持 `st` + 局部 events 收集后逐个 `emit`）；删除原内联逻辑。`external-cli.test.ts` 零改动必须绿（callId 形态 `ext-<n>` 与事件序逐字节不变——公共函数保持原实现语义）。

- [ ] **Step 5: `pnpm build` + 两测试文件 PASS** → Commit `refactor(harness): claude-stream-json 翻译抽公共 dialects 单点,新增 codex-jsonl 解析;taskboard 外部执行体改引,回归锚零变化`

---

### Task 4: ProcessSandbox stdin/交互扩展

**Files:**
- Modify: `src/harness/security/sandbox.ts`（`execBackground` 加 `input`；新增 `execInteractive`）
- Modify: `src/types.ts`（`ToolBackend` 加两可选成员）
- Test: `src/harness/security/sandbox.test.ts` 追加用例

**Interfaces:**
- Produces:
  - `execBackground(cmd, opts?: { ...既有; input?: string })`——spawn 后 `child.stdin.write(input); child.stdin.end()`（stdio 改 `['pipe','pipe','pipe']`，input 缺省时 stdin 行为零变化）
  - `execInteractive(cmd, opts?: { cwd?; onData?; onExit? }): Promise<Result<{ pid: number; stdin: NodeJS.WritableStream }>>`——stdio 三管道常开，供 ACP 双向 JSON-RPC
  - `ToolBackend.execBackground?` 签名加 `input?`；`ToolBackend.execInteractive?` 新可选成员（SshBackend 不实现 → acp 传输在 ssh root 报 NOT_SUPPORTED 的判据）

- [ ] **Step 1: 失败测试**（sandbox.test.ts 追加；对 shell 中立——经 `node -e` 读 stdin）：

```ts
test('execBackground input:stdin 写入后收口;execInteractive:常开 stdin 双向', async () => {
  const sb = new ProcessSandbox(/* 既有构造参数照同文件其他用例 */);
  const r = await sb.execBackground(`node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log('got:'+d.trim()))"`, {
    input: 'hello-prompt\n',
    onExit: () => {},
  });
  assert.equal(r.ok, true);
  // execInteractive:写一行→读回显
  const p = new Promise<string>((res) => {
    void sb.execInteractive!(`node -e "process.stdin.on('data',c=>console.log('echo:'+c.toString().trim()))"`, {
      onData: (d) => { if (d.includes('echo:')) res(d.trim()); },
      onExit: () => {},
    }).then((rr) => { rr.ok && rr.value.stdin.write('ping\n'); });
  });
  assert.match(await p, /^echo:ping$/);
});
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现**——`execBackground` 的 `spawn(..., { stdio: opts?.input !== undefined ? ['pipe','pipe','pipe'] : ['ignore','pipe','pipe'], ... })`，spawn 返回后 `if (opts?.input !== undefined) { child.stdin!.write(opts.input); child.stdin!.end(); }`；`execInteractive` 新方法：`stdio: ['pipe','pipe','pipe']`、返回 `{ pid: child.pid ?? 0, stdin: child.stdin! }`（onData 同时挂 stdout/stderr，onExit 挂 close/error，与 execBackground 同构）。`types.ts` ToolBackend 同步两可选成员（注释注明平台形态收敛 sandbox 单文件）。

- [ ] **Step 4: PASS + `pnpm build`** → Commit `feat(security): ProcessSandbox 后台 stdin 投递(input)与交互双管道(execInteractive)——外部 agent cli/acp 传输的执行底座`

---

### Task 5: ExternalAgentRunner + cli 传输

**Files:**
- Create: `src/harness/external-agents/semaphore.ts`、`src/harness/external-agents/runner.ts`、`src/harness/external-agents/transports/cli.ts`
- Test: `src/harness/external-agents/runner.test.ts`（fake sandbox 照 `external-cli.test.ts` 的 `FakeSandbox` 形态）

**Interfaces:**
- Consumes: Task 2 的 `ExternalAgentSpec`/`loadExternalAgents`；Task 3 `dialects`；Task 4 `execBackground{input}`；Task 1 `shellQuote`
- Produces:
  - `interface ExternalRunRequest { id: string; label: string; prompt: string; cwd?: string; deadlineAt: number; signal?: AbortSignal; onEvent?: (e: SessionEvent) => void }`
  - `class ExternalAgentRunner { constructor(deps: { sandbox: ToolBackend; load?: () => { entries: ExternalAgentSpec[] }; dataDir?: string; ask?: AskUserSeam; maxConcurrent?: number }); resolve(id: string): ExternalAgentSpec | undefined; run(req: ExternalRunRequest): Promise<Result<{ reply: string; tokens: number }>> }`——`load` 缺省 `loadExternalAgents()`；**`resolve` 实时调 `load()` 取已启用条目**（下个轮次生效，§3.5；spawn 非热路径 IO 可忽略；测试注入假 load）；`maxConcurrent` 缺省 `externalConcurrentEnv()`；`ask` 供 ACP 审批 `approval:'ask'` 路由，缺席按 deny 兜底
  - `src/config/termination-config.ts` 新增 `externalConcurrentEnv(): number`——读 `SUNSHINEX_EXTERNAL_CONCURRENT`，缺省 **10**（非数字/≤0 归缺省）

- [ ] **Step 1: 失败测试**——核心分支全铺（fake sandbox 捕获 cmd/input/cwd、手动驱动 onData/onExit）：

```ts
test('cli text 方言:argv 占位替换+quote,exit0=reply,512KB 截尾', async () => { /* fake 驱动 stdout 'final text' + exit 0 → ok reply='final text' tokens=0; cmds[0] 断言含 'run' 与 quoted prompt */ });
test('cli stdin 方言:无占位符 → input=prompt 传 execBackground', async () => { /* fake.input 断言 === 简报原文;args 不含 prompt */ });
test('claude 方言:行翻译事件转发 onEvent(带 payload.subagent=label),result 行收结论', async () => { /* onData 喂 assistant/result 行 → ok reply='done' tokens=42 */ });
test('命令不存在:execBackground fail → EXTERNAL + loginHint', async () => { /* fake.failOnSpawn → fail('EXTERNAL', /unavailable.*login/) */ });
test('exit0 无正文 → fail EXTERNAL finished without a reply', async () => { /* 空输出 exit 0 */ });
test('deadline 超时 → killBackground 被调 + failed + 已累计 tokens', async () => { /* deadlineAt 已过 → fake.killed 含 pid */ });
test('abort signal → killBackground + failed', async () => { /* run 中途 ac.abort() */ });
test('并发帽:构造传 maxConcurrent:2,第三请求排队,spawned - exited ≤ 2 全程成立', async () => { /* 三并发 run,fake 计数 */ });
test('externalConcurrentEnv:缺省 10;数字串解析;非数字/≤0 归 10', () => { /* env 注入三分支 */ });
test('未知 id → fail EXTERNAL unknown external agent', async () => { /* resolve miss */ });
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现**：

`semaphore.ts`：照 taskboard `acquire/release` 逐字形态（active/waiters/FIFO）。`externalConcurrentEnv()`
落 `src/config/termination-config.ts`（同文件既有 `reactorMaxStepsEnv` 形态）。
`runner.ts`：`resolve` 在 specs 内查 `enabled` 条目（disabled 当未知）；`run` 流程=信号量 → 解析 spec →
占位符替换（`{prompt}`→`shellQuote(prompt)`、`{promptFile}`→写 `<dataDir>/tmp/external-<taskId 或 newId('ext')>.md`
再 `shellQuote(path)`、其余 arg 逐个 `shellQuote`；command 本身也 `shellQuote`）→ 无占位符时
`execBackground(cmd, { input: prompt, cwd, onData, onExit })` → 行缓冲喂 dialect（acp 除外）→
exit/deadline 竞速（照 taskboard 形态：`setTimeout(deadlineAt - now).unref()`）→ abort 监听
`signal.addEventListener('abort', kill, { once: true })` → 收口：`dialectResult` 空 reply 且 exit 0 →
`fail('EXTERNAL', 'external agent "x" finished without a reply')`；exit 非 0 → `fail('EXTERNAL', ...)`
带 stderr 尾部（onData 非 JSON 行缓冲 capped 2KB 作诊断）；text 方言：全量缓冲 cap 512KB 截尾、
exit0=reply、不发 token 事件。`finally` 删 promptFile、release 信号量。
`transports/cli.ts`：上述命令拼装+投递逻辑独立成函数 `buildCliCommand(spec, prompt, promptFile?): { cmd: string; stdin?: string }`（runner 调用，单测直接钉 quote 形态）。

- [ ] **Step 4: PASS + `pnpm build`** → Commit `feat(harness): ExternalAgentRunner——cli 传输(quote/stdin/promptFile)、并发帽2、deadline/abort 竞速、text 兜底方言`

---

### Task 6: ACP 传输（最小客户端）

**Files:**
- Create: `src/harness/external-agents/transports/acp.ts`
- Test: `src/harness/external-agents/acp.test.ts`（fake 交互进程按剧本回帧）

**Interfaces:**
- Consumes: Task 4 `execInteractive`；Task 1 `shellQuote`
- Produces: `function runAcpSession(spec: ExternalAgentSpec, req: ExternalRunRequest, sandbox: ToolBackend): Promise<Result<{ reply: string; tokens: number }>>`

- [ ] **Step 1: 失败测试**——fake 进程剧本（`execInteractive` 假件：stdin 写入被脚本捕获、按行回预录 ACP 帧）：

```ts
test('acp approval=deny:permission 自动回 reject_once', async () => {
  // 剧本含 session/request_permission(options:[{optionId:'ok1',kind:'allow_once'},{optionId:'deny',kind:'reject_once'}])
  const r = await runAcpSession({ ...acpSpec, approval: 'deny' }, req, fakeSandbox);
  assert.ok(fakeStdinLines.some((l) => l.includes('"optionId":"deny"')));
});
test('acp approval=ask:经 deps.ask 弹卡,选批→allow_once;弃权→reject_once', async () => {
  // ask 假件返回 selected ['Approve'] → 回 optionId 'ok1';再跑一次 dismissed → 回 'deny'
});
test('acp approval=allow:自动选首个非 reject 选项', async () => { /* 断言回 'ok1' 无 ask 调用 */ });
test('acp approval 缺省(未配) → 按 ask;ask 缝缺席(headless) → 按 deny 兜底', async () => { /* 两分支 */ });
test('acp:initialize→session/new→session/prompt;agent_message_chunk 聚合 reply;prompt 响应终态', async () => {
  const r = await runAcpSession(acpSpec, { id: 'dsh', label: 'L', prompt: 'do it', deadlineAt: Date.now() + 5000 }, fakeSandbox);
  assert.deepEqual(r, { ok: true, reply: 'ACP reply', tokens: 0 });
  assert.equal(events.filter((e) => e.type === 'token').map((e) => e.text).join(''), 'ACP reply');
});
test('acp:initialize 协议不支持 → fail EXTERNAL;deadline → killBackground;exit 非0 无正文 → failed', async () => { /* 各一分支 */ });
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现**：

```ts
/** 最小 ACP 客户端（JSON-RPC 2.0 over stdio,换行分帧）：
 *  initialize(protocolVersion:1) → session/new {cwd} → session/prompt {sessionId, content:[{type:'text',text}]}
 *  → 消费 session/update：agent_message_chunk → token 事件+reply 累计；tool_call/tool_call_update →
 *  tool-call/tool-result（自增 callId FIFO）；request_permission → 按 spec.approval（缺省 'ask'）处置：
 *  ask=await deps.ask({question:`External agent "<name>" requests permission`, options:[{label:'Approve'},{label:'Deny'}]})
 *  → Approve 选首个非 reject 选项 / Deny·dismissed 选 reject_once；deny=直接 reject_once+注记；
 *  allow=自动首个非 reject；ask 缝缺席按 deny 兜底。session/prompt 的响应（stopReason）即终态。
 *  deadline/abort → 杀进程树。usage 不保证 → tokens=0。
 *  execInteractive 缺席 → fail('NOT_SUPPORTED', 'external agents require a local process backend')。 */
```

实现要点：请求 id 单调计数；pending 响应表 + 方法分发循环（onData 行缓冲逐行 JSON.parse，非 JSON 行忽略）；
三请求串行 await（上一 id 决了才发下一）；update 消费在循环内同步转发 onEvent；终态后 `stdin.end()`。
tool_call → tool-call 事件 input 取 `params.update` 的 raw 字段（`title`/`kind`）。

- [ ] **Step 4: PASS + `pnpm build`** → Commit `feat(harness): 最小 ACP 客户端——initialize/session/prompt/update 消费,审批 deny,stopReason 终态`

---

### Task 7: spawn 契约 + runSubagent 分流 + harness 装配

**Files:**
- Modify: `src/types.ts`（`SubagentSpawnInput.external?: string`）
- Modify: `src/harness/subagent.ts`（normalize/validate、`makeSpawnTool` schema+描述注入、`SubagentRunnerDeps.externalRunner?`、`runSubagent` 分流）
- Modify: `src/harness/index.ts`（装配 `ExternalAgentRunner` 恒构造、`makeSpawnTool` 注入装配期清单、Harness opts `externalAgents?: ExternalAgentSpec[]` 测试注入口）
- Modify: `src/harness/context/drift-detector.ts` + `src/harness/context/index.ts`（第八基线：外部 agent 清单漂移尾追——下个轮次生效的「模型知道」半边）
- Test: `src/harness/subagent.spawn.test.ts` 扩、`src/harness/context/index.drift.test.ts` 扩、`src/harness/reactor.prefix.test.ts` 回归

**Interfaces:**
- Consumes: Task 5 `ExternalAgentRunner`
- Produces: spawn 工具 schema `external` 属性；`SubagentRunnerDeps.externalRunner?: ExternalAgentRunner`；`makeSpawnTool(runner, externals?: ExternalAgentSpec[])`

- [ ] **Step 1: 失败测试**（subagent.spawn.test.ts 追加；runner 与 externalRunner 均 fake，照文件内既有 fake 形态）：

```ts
test('external 分流:不建种子历史(registry.derive 零调用),回写走外部 runner', async () => {
  const deriveSpy = spy(() => { throw new Error('must not derive child registry'); });
  const extRun = async (req: ExternalRunRequest) => { calls.push(req); return ok({ reply: 'ext-done', tokens: 5 }); };
  // 组装 SubagentRunner:deps.externalRunner = { run: extRun, resolve: (id) => specById(id) }; registry.derive = deriveSpy
  const r = await runner.runSubagent({ external: 'codex', prompt: 'brief text', label: 'L', agent_id: undefined } as SubagentSpawnInput, budgetOpts);
  assert.equal(r.ok, true); assert.deepEqual(r.value, { reply: 'ext-done', tokens: 5 });
  assert.equal(calls[0]!.prompt, 'brief text'); assert.equal(calls[0]!.label, 'L');
  assert.equal(deriveSpy.calls.length, 0);
});

test('external+agent_id:角色框定拼简报首行(prompt=roleLine+空行+taskLine)', async () => {
  // agent_id:'reviewer' (内建预设) → calls[0].prompt 以 'Your role: Reviewer (reviewer); duties:' 开头
});

test('校验:external+resume / 未知 id / 禁用 id 各 INVALID_ARG(未知列可用清单;决议经 runner.resolve 实时读盘)', () => { /* validateSpawnInput 三分支断言 */ });
test('normalize:external null/"null" 字面量归一缺席', () => { /* assert normalizeSpawnInput */ });
test('漂移第八基线:externalAgentsSig 变化 → checkConstantsDrift 尾追一行 [external agents] 说明;基线前进同一变更只告知一次', () => {
  // ContextManager 夹具照 index.drift.test.ts 同款:改全局 settings.json externalAgents(加一条) →
  // appendInstructionLine 前 notices 含 '[external agents]' 行;再查一次 notices 空
});
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现**：

1. `types.ts`：`SubagentSpawnInput` 加注释+字段 `/** 外置智能体 id（settings externalAgents）；缺省=内置 fork */ external?: string;`
2. `normalizeSpawnInput`：`external: input.external !== undefined && jsonAbsent(input.external) ? undefined : input.external`
3. `validateSpawnInput`：external 在场时——`resume` 同传 → `INVALID_ARG 'external subagents do not support resume (stateless per-run processes)'`（`agent_id` 同传**合法**，2026-12-18 放宽裁定：框定拼简报）；`this.deps.externalRunner?.resolve(external)` miss → `INVALID_ARG \`unknown external agent "${external}"; configured: ${list}\``（list=已启用 id join 或 '(none)'）
4. `runSubagent`：`resolveSpawnSpec` 之后、worktree 解析块之后（`iso` 在场时 cwd=iso.tree，否则 `this.forkRoot() ?? this.deps.root ?? process.cwd()`）、种子历史组装之前插入（`spec.roleLine` 在场 = agent_id 框定拼简报首行）：

```ts
if (input.external !== undefined) {
  const ext = this.deps.externalRunner;
  if (ext === undefined) return fail('NOT_SUPPORTED', 'external agents are not wired in this assembly');
  const brief = spec.roleLine !== undefined ? `${spec.roleLine}\n\n${spec.taskLine}` : spec.taskLine;
  return ext.run({ id: input.external, label, prompt: brief, cwd, deadlineAt: budget.deadlineAt ?? Date.now() + 30 * 60_000, ...(opts?.signal !== undefined ? { signal: opts.signal } : {}), ...(this.deps.onEvent !== undefined ? { onEvent: this.deps.onEvent } : {}) });
}
```

5. `makeSpawnTool(runner, externals?)`：schema `required` 数组尾加 `'external'`；properties 加
   `external: { type: ['string','null'], description: 'External CLI agent id from Settings → External agents (e.g. "codex"): runs your prompt in that product outside this harness — it receives ONLY the prompt (no session snapshot, no tools from this session) and returns its final report as the observation; null (default) = built-in fork subagent' }`；
   description 尾部条件拼**装配期常量实例清单**（多实例每实例一行、按 id 字母序、含 description 用途说明——§8）：

```ts
const externalLine = externals !== undefined && externals.length > 0
  ? `\n\nConfigured external agents — pick one per task via the external parameter:\n${
      [...externals].sort((a, b) => a.id.localeCompare(b.id))
        .map((s) => `- ${s.id} (${s.name})${s.description !== undefined ? `: ${s.description}` : ''}`)
        .join('\n')}`
  : '';
// description: `...Spawn one or more subagents...${externalLine}`
```
6. `harness/index.ts` 装配（构造体内，`this.runner = new SubagentRunner(...)` 之前）：

```ts
// 外置 agent:runner 恒构造(resolve 实时读盘,下个轮次生效);描述注入用装配期清单(tools 数组整场冻结)
const externalEntries = opts.externalAgents ?? loadExternalAgents().entries;
const externalEnabled = externalEntries.filter((e) => e.enabled);
const externalRunner = new ExternalAgentRunner({
  sandbox: this.sandbox,
  ...(dataDir !== undefined ? { dataDir } : {}),
  ...(opts.ask !== undefined ? { ask: opts.ask } : {}),   // ACP 审批 ask 路由（§5.4）
});
```

`SubagentRunnerDeps` 加 `externalRunner`（恒传）；`makeSpawnTool(this.runner, externalEnabled)`；`HarnessOpts` 加 `externalAgents?: ExternalAgentSpec[]`（测试注入口）。import：`loadExternalAgents` from `../config/external-agents`、`ExternalAgentRunner` from `./external-agents/runner`。

7. **漂移第八基线**（`drift-detector.ts` + `context/index.ts` 装配——「下个轮次生效」的模型侧半边）：

```ts
// drift-detector.ts:照 readMemoryIndex 注入形态——DriftDetectorDeps 加 readExternalAgents(): string
//   （ContextManager 装配闭包内 = externalAgentsSig()，config 叶单点）；零读盘直连防口径漂移
private externalAgentsBaseline = '';
// captureBaselines(): this.externalAgentsBaseline = this.deps.readExternalAgents();
// detect() 追加（与 skills/agents/teams 同族，sigDiffNotices 既有单点直接复用）:
const ext = this.deps.readExternalAgents();
if (ext !== this.externalAgentsBaseline) {
  out.push(...sigDiffNotices('[external agents]', this.externalAgentsBaseline, ext, 'spawn with the external parameter (the list in the spawn tool description above may be stale; this line is current)'));
  this.externalAgentsBaseline = ext;
}
// context/index.ts:DriftDetectorDeps 装配处加 readExternalAgents: () => externalAgentsSig()
```

（尾试行 append-only 合法、读者后到者优先；基线随比对前进，同一变更只告知一次——drift-detector 既有纪律零新增。）

- [ ] **Step 4: PASS + `pnpm build` + `pnpm test src/harness/reactor.prefix.test.ts` 回归**（工具 schema 变更=装配期常量，会话内冻结断言必须绿；漂移尾试行相邻帧稳定由 index.drift.test.ts 扩展用例钉）→ Commit `feat(harness): spawn external 全链——零 fork 分流、描述装配期注入、条目决议实时读盘+DriftDetector 第八基线尾追(下个轮次生效)`

---

### Task 8: dispatch_task / schedule_task 穿参

**Files:**
- Modify: `src/harness/subagent.ts`（`forkDispatch` 输入+schema）、`src/harness/tools/schedule-tools.ts`（taskSpec）
- Test: `src/harness/subagent.delegation.test.ts` / `src/harness/tools/schedule-tools.test.ts` 扩

**Interfaces:**
- Produces: `forkDispatch(runner, input: { ...既有; external?: string })`；dispatch schema `external` 属性

- [ ] **Step 1: 失败测试**：

```ts
// delegation 测试:forkDispatch({ spec:'brief', label:'L', external:'codex' }) → spawnBackground 收到 spec.external==='codex'
// schedule 测试:schedule_task executor {spec,label,delay_seconds:3600,at_iso:null,external:'codex'} → 存储的 taskSpec.external==='codex';到点 fire 回调收到的 dispatch 输入含 external
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现**：`forkDispatch` 的 `specInput` 加 `...(typeof input.external === 'string' && input.external.length > 0 ? { external: input.external } : {})`；`makeDispatchTool` schema `required` 尾加 `'external'`、properties 加（描述与 spawn 同款、`null = built-in fork dispatch`）；schedule-tools 的 taskSpec 类型与 executor 解析加 `external`（`['string','null']`、required），到点 fire 输入透传（`session-wake.ts` 的 forkDispatch 调用点若为逐字段构造，补 external 字段——锚 `rg -n forkDispatch src/serve/session-wake.ts`）。

- [ ] **Step 4: PASS** → Commit `feat(harness): dispatch_task/schedule_task external 穿参——forkDispatch 单点同源,到点派发回放携带`

---

### Task 9: graph external 节点工厂

**Files:**
- Modify: `src/graph/agents.ts`（新增 `makeExternalAgent`）
- Test: `src/graph/agents.test.ts`（无则新建，照仓内 graph 测试形态）

**Interfaces:**
- Produces: `function makeExternalAgent(externalId: string, label: string, deps: GraphDeps, opts?: { maxSteps?: number; deps?: string[] }): GraphNode`

- [ ] **Step 1: 失败测试**：

```ts
test('graph external 节点:零 fork 直达 runner,结论回 reply,失败转 failed 节点', async () => {
  // deps.runner fake:runSubagent 断言入参 { external:'codex', label:'dev' } + opts.taskLine 含 goal;返回 ok reply
  const node = makeExternalAgent('codex', 'dev', depsFake);
  const out = await node.run(ctxFake);
  assert.equal(out.status, 'pass'); assert.equal(out.reply, 'r');
  // 失败分支:runSubagent fail → status 'failed', tokens 0
});
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现**（照 `makeRoleAgent` 形态，预算/termination 同源）：

```ts
export function makeExternalAgent(externalId: string, label: string, deps: GraphDeps, opts: RoleAgentOpts = {}): GraphNode {
  const runner = ensureRunner(deps);
  const tokenCap = subagentTokenCapEnv();
  return {
    id: label, kind: 'agent', deps: opts.deps ?? [],
    run: async (ctx): Promise<GraphNodeOutput> => {
      const goalLabel = String(ctx.state.goal ?? '');
      const r = await runner.runSubagent(
        { external: externalId, label } as SubagentSpawnInput,
        { taskLine: `Current instruction: ${goalLabel}`, budget: { maxSteps: opts.maxSteps ?? reactorMaxStepsEnv() ?? 400, ...(tokenCap !== undefined ? { tokenCap } : {}), deadlineAt: ctx.startedAt + ctx.termination.timeoutMs, ...(deps.tier ? { tier: deps.tier } : {}) } },
      );
      return r.ok ? { nodeId: label, status: 'pass', reply: r.value.reply, tokens: r.value.tokens } : { nodeId: label, status: 'failed', tokens: 0 };
    },
  };
}
```

（模板 v1 不改默认五节点链——`makeExternalAgent` 供模板组合面显式声明，spec §4.3 口径。）

- [ ] **Step 4: PASS** → Commit `feat(graph): makeExternalAgent 节点工厂——零 fork 简报直达外部 runner,结论回节点 reply`

---

### Task 10: 外部 teammate（create_agent_teammate 收窄形态）

**Files:**
- Modify: `src/taskboard/teammate.ts`（Deps `externalRunner?`、opts `externalId?`、`execute` 分支、`isExternal()`）
- Modify: `src/harness/index.ts`（mountTeammate 第5参 externalId、create_agent_teammate executor 解析 external、外部成员零 inbox 注入）
- Modify: `src/taskboard/message-tools.ts`（外部成员定向消息 INVALID_ARG）
- Test: `src/taskboard/teammate-spawn.test.ts` / `src/taskboard/message-tools.test.ts` 扩

**Interfaces:**
- Consumes: Task 5 runner；`TeammateDeps.externalRunner?: ExternalAgentRunner`
- Produces: `Teammate` 构造 opts 加 `externalId?: string`；`isExternal(): boolean`

- [ ] **Step 1: 失败测试**：

```ts
test('外部成员 execute:认领→runner.run(简报=title+spec)→终态回板;无 Reactor/无工具面', async () => {
  // fake externalRunner.run 记录 req 返回 ok({reply:'board-done',tokens:3})
  // fake board:markClaimed true;finishExecution 断言 { ok:true, by: name, reply:'board-done', tokens:3 }
  // 断言 runner.req.prompt === `Task ${taskId}: ${title}\n${spec}`;signal 在场
});
test('外部成员:inbox 缺席(drainInbox 零调用);send_message 对外部成员 INVALID_ARG 引导板任务', async () => { /* message tool 断言 /does not take messages|board task/ */ });
test('外部成员 abort:agent_team_task_stop → runner 收 abort → finishExecution cancelled/failed;成员存活继续 claim', async () => { /* 手动 taskAbort.abort() */ });
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现**：

1. `TeammateDeps` 加 `externalRunner?: ExternalAgentRunner`；opts 加 `externalId?: string`；`isExternal()` = `this.externalId !== undefined`。
2. `execute(task)` 开头（`markClaimed`/台账登记/delegation started 事件之后、own chain 预置之前）分支：

```ts
if (this.externalId !== undefined && this.deps.externalRunner !== undefined) {
  const r = await this.deps.externalRunner.run({
    id: this.externalId, label: this.name,
    prompt: `Task ${task.id}: ${task.title}\n${task.spec}`,
    cwd: this.deps.root,
    deadlineAt: startedAt + (this.deps.taskTimeoutMs ?? 30 * 60_000),
    signal: taskAbort.signal,
    onEvent: tagger,
  });
  // 终态回写:照 Reactor 路径既有 finish/emitDelegation 收口形态(ok→done/其余→failed;cancelled 由 abort 判定同既有)
  return;
}
```

（`startedAt`/`tagger`/delegation 事件在分支前已就绪——把既有 `const startedAt = Date.now()` 与 `tagger` 定义上移到分支之前；executor 照 teammate.ts 内 Reactor 收口块的同款 finishExecution 调用形态回写。）

3. `harness/index.ts`：`mountTeammate(name, framing, teamId, createdAt?, externalId?: string)`——外部成员 deps 零 `inbox/inboxCursors` 注入（三元展开排除）、`registryFactory` 保留但 execute 分支不触；restore 记录 `TeammateRosterRecord` 加 `externalId?`、`persistRoster`/`restoreTeammate` 透传；`create_agent_teammate` executor：解析 `input.external`（`['string','null']` schema 属性 + required 尾加 `'external'`），external 在场时 `prompt`/`agent_id` 均可省（校验改为「prompt/agent_id/external 三缺一不可免」→ external 在场即放行），`teamAdapter.spawn` 输入加 `external`，spawn 内 `external` 在场 → 校验 `externalRunner.resolve` 存在 → `mountTeammate(name, '', teamId, undefined, external)`。
4. `message-tools.ts`：收件人解析后 `if (tm.isExternal()) throw new CodedToolError('INVALID_ARG', `"${name}" is an external teammate — it does not take messages; assign work with create_agent_team_task`)`（teammate 实例经 team registry 获取，锚既有收件人解析块）。

- [ ] **Step 4: PASS + `pnpm build`** → Commit `feat(taskboard): 外部 teammate——execute 缝分支直达外部 runner,无收件箱/禁互发,abort 与 restore 全套复用`

---

### Task 11: serve HTTP 面（读块 + op + probe + catalog 写面）

**Files:**
- Create: `src/catalog/external-agents.ts`（写面：upsert/remove/setEnabled，照 `catalog/voice-models.ts` 形态）
- Create: `src/serve/config-handlers.external-agents.ts`（op + probe，照 `config-handlers.voice-models.ts` 形态）
- Modify: `src/serve/config-handlers.ts`（GET /settings 加 `externalAgents` 块）
- Modify: `src/serve/daemon.ts`（两路由注册，照 voice-models 路由形态）
- Test: `src/serve/daemon.external-agents.test.ts`（照 `daemon.*.test.ts` 既有 daemon 测试夹具形态）

**Interfaces:**
- Produces:
  - `GET /settings` 回执增 `externalAgents: { entries: ExternalAgentSpec[]; presets: ExternalAgentPreset[]; warnings: string[] }`
  - `PUT /settings/external-agents/op {op:'add'|'update'|'remove'|'setEnabled', id, entry?, enabled?}`——恒写全局档（scope 恒 global，无 root 参数）；400=形状错、409=COMMENTS/INVALID（`sendCatalogWriteError` 单点映射）；成功 `{ok:true}` + `reloadSettingsChain`
  - `POST /settings/external-agents/probe {id}` → 200 `{ status: 'ok'|'not_installed'|'handshake_failed'|'auth_required'|'error', detail?, version? }`；404=未知 id
  - catalog：`upsertExternalAgent(id, patch: ExternalAgentPatch)` / `removeExternalAgent(id)` / `setExternalAgentEnabled(id, enabled)`（全局档 settings.json `externalAgents` 键；注释 409/原子写/notify 沿 catalog 既有管线）

- [ ] **Step 1: 失败测试**：

```ts
test('GET /settings externalAgents 块:entries+presets+warnings 回显', async () => { /* daemon 夹具 GET /settings 断言块形状与 codex preset 在场 */ });
test('op:add→update→setEnabled→remove 全链;注释文件 409;坏 op 400', async () => { /* PUT /settings/external-agents/op 序列;写后读盘断言 externalAgents 键 */ });
test('probe:cli 条目 command 指向 fake 脚本(echo 1.2.3) → status ok+version;不存在命令 → not_installed', async () => { /* probe 端点;fake 可执行文件钉 tmp */ });
```

- [ ] **Step 2: 确认失败** → **Step 3: 实现**：

1. `catalog/external-agents.ts`：照 `catalog/voice-models.ts` 读写管线逐形态（`CatalogWriteError('COMMENTS'|'INVALID')`、原子写、写后 notify 触发 config-changed）；patch 键 `{ preset?, name?, description?, command?, args?, env?, dialect?, approval?, loginHint?, probeArgs? }`；**同 preset 多条目合法（§3.3 多实例裁定）**，写面校验仅：同 id 重复 → `INVALID`（'duplicate external agent id'）；upsert 时 `parseExternalAgentsAll` 预检（新数组任一告警即 INVALID 报首条）。
2. `config-handlers.external-agents.ts`：op handler 照 voice-models op 形态（恒全局：`upsertExternalAgent(id, entry)` 等直调 catalog；成功后 `io.reloadSettingsChain(undefined)`）。
3. probe：cli = `new ProcessSandbox()` `exec(\`${shellQuote(command)} ${probeArgs.map(shellQuote).join(' ')}\`, { timeout: 5000 })` 解析 stdout 首行版本；acp = `execInteractive` + initialize 握手（复用 Task 6 的帧循环、只发 initialize 读 protocolVersion，随即杀进程）；exit code 非 0 且 stderr 含 'not found'/'ENOENT' → `not_installed`；握手失败 → `handshake_failed`；其余 → `error`。登录态不预判（§7 spec 口径）。
4. daemon.ts 路由注册照 voice-models 两行形态（`{ method: 'PUT', path: '/settings/external-agents/op', auth: true, run: ... }` / POST probe）。
5. `config-handlers.ts` `handleSettingsGet` 回执对象加 `externalAgents` 块（`loadExternalAgents()` + `EXTERNAL_AGENT_PRESETS` 值数组 + warnings）。

- [ ] **Step 4: PASS + `pnpm build`** → Commit `feat(serve): external-agents 配置面——GET settings 块/op 写端点(catalog 单点)/probe 状态闭集(cli 版本+acp 握手)`

---

### Task 12: GUI 设置页（横卡 + 原厂 logo + 挂载链）

**Files:**
- Create: `gui/src/assets/agents/{codex,claude-code,opencode,dsh,antigravity,grok,glm}.svg`（原厂标；来源：simple-icons CDN `https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/{slug}.svg`——`openai`、`anthropic`、`google`、`xai`、`deepseek`；`opencode`/`glm` 若 CDN 无则官方品牌页 SVG，取不到则字标 monogram SVG 兜底）
- Create: `gui/src/settings/ExternalAgentsPane.tsx`
- Modify: `gui/src/connection.ts`（SettingsView 类型 + 三方法）、`gui/src/settings/settings-groups.ts`（Agents 组追加项）、`gui/src/settings/SettingsShell.tsx`（conn 接口 + case 路由）、`gui/src/app.css`（pane 样式）
- Test: `gui/src/settings/__tests__/ExternalAgentsPane.test.tsx`（照 `__tests__/` 既有 pane 测试形态）

**Interfaces:**
- Consumes: Task 11 三端点；`ResourceCard`/`Switch`/`EditorModal`/`EmptyState`/`use-resource-pane`
- Produces: `ExternalAgentsPaneConn { settingsView; putExternalAgentsOp(input): Promise<void>; probeExternalAgent(id): Promise<{status: string; detail?: string; version?: string}> }`

- [ ] **Step 1: 资产落地**：下载七张 SVG 落 `gui/src/assets/agents/`（curl 逐张；`deepseek` slug 不存在时用官方 press 页，仍无则手写字标 SVG：`<svg viewBox="0 0 24 24"><text x="12" y="17" text-anchor="middle" font-size="14" font-family="monospace">DS</text></svg>` 形态）。资产文件不受 R5 约束（品牌色在文件内）。

- [ ] **Step 2: 失败测试**：

```tsx
it('渲染卡片列表:logo/名/状态点/命令行/开关;probe 失败态该行换 loginHint', async () => { /* mock conn:两条目(codex ok / claude-code handshake_failed) → 断言行内容 */ });
it('快速添加行:七家 logo 一字排开,点一下建 {id:presetId,preset};id 已存在自动后缀(-2 递进);Custom 入口开全字段弹窗', async () => { /* 已有 'codex' 条目时点 codex logo → op:'add' id:'codex-2' */ });
it('编辑弹窗:preset 下拉预填(command/args 随 preset 带出);id 可改(同 preset 多实例);description 一行用途;approval 下拉 ask|deny|allow', async () => { /* 选 claude-code → command=claude;保存 op:'update' */ });
it('探测钮:点击调 probeExternalAgent,结果刷新状态点;enabled 开关翻面调 op;保存回执一句「下个轮次生效」', async () => { /* act + 断言 */ });
it('空态:EmptyState 一句话 + 快速添加行', async () => { /* 空列表断言 */ });
```

- [ ] **Step 3: 实现**——组件结构（ResourceCard 复用，横排由 pane 级 class 调）：

```tsx
export function ExternalAgentsPane({ conn, refreshTick }: ExternalAgentsPaneProps): JSX.Element {
  // use-resourcePane 形态照 AgentsPane:cache resource 'external-agents'、fetch=conn.settings 取 externalAgents 块
  // 快速添加行(空态与列表顶部同位):presets.map → logo 钮,点一下建 {id: nextId(presetId), preset};
  //   nextId=id 已存在则 -2 递进(codex→codex-2);Custom → 全字段弹窗
  // 列表项:
  //   <ResourceCard icon={<img src={logoOf(e)} width={40} height={40} alt="" aria-hidden />}
  //     title={e.name} subtitle={`· ${e.id}`} enabled={e.enabled} onToggle={...op setEnabled}
  //     chips={<> 状态点(sx-ext-dot,据最近 probe 结果缓存,默认未知态) <code className="sx-ext-cmd">{e.command} {e.args.join(' ')}</code></>}
  //     actions={<><button Test/> <button Edit/> <ConfirmDeleteButton/></>} />
  //   probe 失败态: chips 行替换为 <span className="sx-error-banner">{e.loginHint ?? detail}</span>
  // EditorModal 字段:preset Select(选后预填 command/args/dialect) / id(新增可改,默认 nextId;编辑锁定) /
  //   name / description(一行用途,模型选实例说明) / command / args(textarea 每行一个) / env(键值行) /
  //   approval Select(ask|deny|allow,缺省 ask) / 高级折叠(probeArgs)
  // 保存成功回执:t('Takes effect next turn', '下个轮次生效') 一句,零多余描述
  // 工具栏:SearchBar(无作用域下拉——页面即全局)
}
```

`connection.ts`：SettingsView 类型加 `externalAgents?: { entries: ExternalAgentEntryView[]; presets: ExternalAgentPresetView[]; warnings: string[] }`（照 voiceModels 字段形态）；三方法照 `putVoiceModelsOp`/`probeVoiceModel` 的 PUT/POST 形态逐字写（路径换 `/settings/external-agents/op|probe`）。
`settings-groups.ts`：Agents 组 items 在 `agents` 后插入 `{ id: 'external-agents', title: { en: 'External agents', zh: '外置智能体' } }`。
`SettingsShell.tsx`：`SettingsShellConn` 加 `ExternalAgentsPaneConn`；`case 'external-agents': return <ExternalAgentsPane key="external-agents" conn={conn} refreshTick={refreshTick.settings} />`（锚 `case 'agents'` 相邻）。
`app.css` 追加（令牌全沿用，零新色值——R5）：

```css
/* 外置智能体横卡:logo 列固定宽 + 双行内容 + 右侧操作 */
.sx-ext .sx-rc { flex-direction: row; align-items: center; gap: 12px; }
.sx-ext .sx-rc-icon { width: 40px; height: 40px; flex: none; display: grid; place-items: center; }
.sx-ext .sx-rc-icon img { width: 40px; height: 40px; }
.sx-ext .sx-rc-head { flex: 1; min-width: 0; }
.sx-ext .sx-ext-cmd { font-family: var(--font-mono); color: var(--fg-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sx-ext .sx-card-actions { margin-left: auto; flex: none; }
```

- [ ] **Step 4: GUI typecheck + 单测 PASS**（`gui` 包 `vitest run` 该文件 + `tsc`）→ Commit `feat(gui): 外置智能体设置页——横卡/原厂logo/快速添加行/approval下拉/下个轮次生效回执,Agents组挂载`

---

### Task 14: 外部会话续跑（resume）+ steer 组合语义（2026-12-19 用户裁定新增；Task 13 在其后执行）

**Files:**
- Modify: `src/harness/external-agents/dialects.ts`（`DialectState.sessionId`：claude result 行 `session_id`、codex `thread.started` `thread_id`）
- Modify: `src/config/external-agents.ts`（`ExternalAgentSpec.resumeArgs?`；预置 claude-code `['-p','--resume','{session}','--output-format','stream-json','--verbose']`、codex `['exec','resume','{session}','--json','-']`；其余缺省不给）
- Modify: `src/harness/external-agents/runner.ts`（`resumeSessions` 双键 Map、`ExternalRunRequest.resume?`、续跑路径：查登记→resumeArgs `{session}` 替换→既有投递；ACP/text 无 sessionId → fail 明示）、`transports/cli.ts`（buildCliCommand 接受 resumeArgs）
- Modify: `src/harness/subagent.ts`（validate：external+resume 放行 + 三态校验随 runner；runSubagent 分流透传 `resume`；spawn 工具 description 补续跑一句——装配期常量）
- Test: `dialects.test.ts` / `runner.test.ts` / `subagent.spawn.test.ts` 扩

**Interfaces:**
- Produces: `DialectState.sessionId?: string`；`ExternalRunRequest.resume?: string`；runner `run()` resume 语义（§5.7）：ok 终态双键登记（label+taskId→{specId,sessionId}）、帽 32 FIFO、在飞 INVALID_STATE、未知名/无 resumeArgs INVALID_ARG

- [ ] **Step 1: 失败测试**——dialects 两用例（claude result 行带 session_id / codex thread.started thread_id → st.sessionId）；runner 用例组（首次 run 后 resume 同 label → 命令含 `--resume <sid>` 且走 resumeArgs；在飞 INVALID_STATE；未知名 INVALID_ARG 带清单；命中但无 resumeArgs INVALID_ARG 明示；32 FIFO 淘汰最旧；text/acp 拒绝）；spawn 契约（external+resume 放行透传）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（§5.7 机制逐条）→ **Step 4: 验证**（聚焦测试+build+arch-check+subagent 家族回归）
- [ ] **Step 5: Commit** `feat(harness): 外部会话续跑——sessionId 捕获/双键登记/32 FIFO/resumeArgs 模板,external+resume 五面放行;steer=让路+续跑组合语义`

（steer 真流式仅登记 v2，本轮零实现——spec §5.8。）

### Task 13: 文档登记 + 全量门禁 + 真机 smoke（在 Task 14 之后执行）

**Files:**
- Modify: `docs/REPO-MAP.md`（`src/harness/external-agents/`、`src/config/external-agents.ts`、`src/catalog/external-agents.ts`、`src/shellquote.ts` 行登记）
- Modify: `MANUAL.md`（设置页·外置智能体段：七家预设表精简版 + settings.json `externalAgents` 示例 + loginHint 表）
- Modify: `docs/RELEASE-DEPLOY.md` 仅在涉及（无构建链变化则不动）

- [ ] **Step 1: 文档落笔**（REPO-MAP 逐目录一行职责注记，MANUAL 照语音输入段的组织形态：页面行为 + 配置示例 + 探测/登录提示 + `approval` 键与 `SUNSHINEX_EXTERNAL_CONCURRENT` 各一行）

- [ ] **Step 2: 全量门禁**：

```bash
pnpm build && pnpm test && pnpm selfcheck && pnpm arch-check
# GUI:
cd gui && pnpm typecheck && pnpm vitest run --minWorkers=1 --maxWorkers=2 && cd ..
```

全部零红（既有偶发计时用例孤跑复核口径照 RELEASE-DEPLOY）。

- [ ] **Step 3: 真机 smoke（实证验收）**：本机已装任一外部 CLI（优先 codex 或 claude）；全局 settings.json 配条目 → 启动 GUI → 设置页探测 ok → 会话内 spawn external 前台一轮（观察卡片 token 流）+ 后台一轮（`task_wait` 收结论）→ 截图/日志归档到 smoke 记录。验收判据：GUI 卡片实时事件、主链观察 = 外部最终正文、`arch-check` R1–R5 零违规。

- [ ] **Step 4: Commit** `docs: external-agents 登记收口——REPO-MAP/MANUAL 配置示例;全量门禁+真机 smoke 记录`

---

## 后续批次（2026-12-19 用户验收后待办登记，下一会话按序施工）

1. **团队外派执行器收编（用户实测失败归档）**：团队板 `external-cli` 任务走旧 `taskboard/executors/external-cli.ts`（硬编码 `claude -p <spec> --output-format stream-json`，缺 `--verbose`）→ 实测 `EXTERNAL: (no conclusion)`（直派同条目正常=统一 runner 预置 args 全集所致差异）。修法：`TaskBoardDeps.externalExecutor` 换薄适配器→统一 `ExternalAgentRunner.run`（板任务携外置条目 id，deadline/label 直映）；顺带修 codex `command not found` 的报错透传（探测已有 not_installed 语义）。
2. **effort 链**：预设行/编辑器思考强度（SubagentModelControl 自带 effort 滑杆+ EFFORT_ORDER/parseEffort 于 src/config/effort.ts）——agent-defs/catalog/subagent 四文件按 model 键同形加 `effort`；预设行模型下拉换 SubagentModelControl（用户裁定「下拉框也不是已有的」）。
3. **会话内图标铺满**：`connection.settings()` 咽喉点补 `setExtAgentEntries`（现仅设置页+Chat 挂载两点）；子智能体清单页行图标（`SubagentListRow.external` ← spawn `input.external`，InsightTabs `todo-cards` 行渲染）；团队卡成员行/sunx 看板节点卡（`TaskDag.tsx:197` Bot 位，`data.agent` → teammate 外置映射）需 `teammate-created` payload 盖戳 `externalAgent`（src/harness/index.ts:881）。
4. **编辑器小项**：标题显名称非 id（drawer 加 name）；标识编辑态禁用样式；`外置:codex` chip 移除（logo 已表意）；预设行开关与下拉黏连间距（`.sx-agent-builtin-acts .sx-switch { margin-left: 10px }`）。
5. **已知并行失败（非本特性）**：`chat-reducer.test` 思考链聚合 HEAD 可复现失败——归因 `efa8bc44` streamTs 前移未持久化，owner triage。
