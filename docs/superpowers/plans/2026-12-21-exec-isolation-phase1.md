# 执行隔离一期（路线 1/4/5）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地执行隔离分析（`docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md`）路线 1（子进程 env 凭据剥离，full-access 豁免）、路线 4（Windows 隔离口径探测引导）、路线 5（full-access 切档二次确认 + 恢复 notice）。

**Architecture:** env 剥离做成纯函数单点 `childEnvOf`（denylist：剥凭据形态 + `SUNSHINEX_*`），由 SafetyChain 在本地执行出口注入（前台 `run`/`runLocal`、后台经 `RuntimeSafetyGate.execEnv` → `execBackground` 的 `envAll` 整替换通道）；外置 agent 面（runner/acp/probe 直调裸 backend）显式不消费。路线 4 为 selfcheck 观测面探测引导（`detectWindowsContainerHint` 纯函数），不改 `resolveIsolation` 三态。路线 5 双入口确认：daemon `handleSessionMode` 加 confirm 票据门（权威），GUI ComposerPills 弹 ModalShell 确认卡收集 consent 后带 `confirm:true` 重发；TUI 在 plan 卡 `f` 路径武装确认卡（镜像 `pauseConfirm` 两段式先例）；attach 回放进 full-access 发英文 notice（GUI 模式表渲染）。

**Tech Stack:** TypeScript strict（CommonJS）、node:test（`pnpm test`）、React 18（gui/ 工作区包）、零新依赖。

**Spec:** `docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md`（本计划从 §5.1/§5.5/§6 路线 1/4/5 论证；二期 = 路线 2 Seatbelt + 路线 3 网络出口，另立计划）

## Global Constraints

- TS strict 零无理由 any；**新增字段全部可选、缺省不传 = 旧行为逐字节**（ExecOpts.env / execBackground envAll / setSessionMode confirm / RuntimeSafetyGate.execEnv 均如此）
- **full-access 零削弱是验收红线**（spec 路线 5）：本计划内一切剥离/守卫在 `guard.mode === 'full-access'` 时豁免；既有破坏性命令底线（guard.ts:55）不动
- **外置 agent 面不触碰**（spec §2.2 产品自沙箱假定）：`src/harness/external-agents/runner.ts`、`src/harness/external-agents/transports/acp.ts`、`src/serve/config-handlers.external-agents.ts` 的 execBackground(env 合并)/execInteractive 调用保持原契约
- **平台分支只落 `src/harness/security/sandbox.ts`**（AGENTS.md §13）；本计划零新 spawn 点（env 只是 spawn 选项透传）；路径拼接一律 `path.join`
- **提示词面零触碰**（AGENTS.md §10）：本计划不进任何提示词帧，无前缀稳定用例义务；拒绝/notice 英文单语字面量（§14），UI 文案 `t(en, zh)` 调用时求值禁模块级冻结
- 凭据值零上屏零落盘：selfcheck/日志只出剥离变量**名与计数**，永不出值
- 测试与被测同目录 `*.test.ts`（node:test 裸 `test()`，无 describe）；断言以 `node -e` 脚本承载（shell 中立，无 `$var` 展开依赖，镜像 sandbox.test.ts:355 形态）；测试数据落 `SUNSHINEX_DATA_DIR` 钉定域
- 零新工具、零新语义键（SEMANTIC_KEYS 42 键不动；`SUNSHINEX_PASSTHROUGH` 是代码常量非 settings 面）
- 凭据类命令撞墙的一期形态 = 命令自身 auth 报错可见可读（正常入链，模型可转述）+ `SUNSHINEX_PASSTHROUGH` 演进口；「剥 env 检测重跑带审批」自动升级通道**不在一期**（spec §5.1 升级通道完整形态随二期网络面一并评估，需用户裁定）
- 每任务收尾：`pnpm build` 零报错 + 该任务测试绿；最终任务跑全量 `pnpm test` + `pnpm arch-check` + `pnpm selfcheck`
- 提交信息中文 conventional（镜像仓史：`feat(security): ...单点——...`），每任务一提交，只 add 本任务文件

---

### Task 1: env 剥离纯函数单点 `env-strip.ts`

**Files:**
- Create: `src/harness/security/env-strip.ts`
- Test: `src/harness/security/env-strip.test.ts`

**Interfaces:**
- Produces: `childEnvOf(env: NodeJS.ProcessEnv): Record<string, string>`（Task 2/3/4 消费）；`isStrippedEnvName(name: string): boolean`；`strippedEnvKeys(env: NodeJS.ProcessEnv): string[]`（Task 5 selfcheck 消费）；`export const SUNSHINEX_PASSTHROUGH: Set<string>`（首版零条，后续 settings 面的豁免口）

- [ ] **Step 1: 写失败测试**

```ts
// src/harness/security/env-strip.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { childEnvOf, isStrippedEnvName, strippedEnvKeys, SUNSHINEX_PASSTHROUGH } from './env-strip';

test('凭据形态三后缀大小写不敏感剥离', () => {
  assert.equal(isStrippedEnvName('ANTHROPIC_API_KEY'), true);
  assert.equal(isStrippedEnvName('aws_session_token'), true);
  assert.equal(isStrippedEnvName('MY_SERVICE_SECRET'), true);
  assert.equal(isStrippedEnvName('GH_TOKEN'), true);
});

test('非凭据形态不剥（工具链依赖全保）', () => {
  assert.equal(isStrippedEnvName('PATH'), false);
  assert.equal(isStrippedEnvName('JAVA_HOME'), false);
  assert.equal(isStrippedEnvName('MSYSTEM'), false);
  assert.equal(isStrippedEnvName('KEY_PATH'), false); // 后缀不在集内（_PATH ≠ _KEY）
  assert.equal(isStrippedEnvName('TOKEN_FILE'), false);
});

test('SUNSHINEX_* 剥离 + passthrough 白名单豁免', () => {
  assert.equal(isStrippedEnvName('SUNSHINEX_SANDBOX'), true);
  assert.equal(isStrippedEnvName('SUNSHINEX_DATA_DIR'), true);
  SUNSHINEX_PASSTHROUGH.add('SUNSHINEX_DATA_DIR');
  try {
    assert.equal(isStrippedEnvName('SUNSHINEX_DATA_DIR'), false);
    assert.equal(isStrippedEnvName('sunshinex_data_dir'), false); // 大小写不敏感豁免
  } finally {
    SUNSHINEX_PASSTHROUGH.delete('SUNSHINEX_DATA_DIR'); // 恢复首版零条
  }
});

test('childEnvOf 全量形态：剥者不现、余者保值保键', () => {
  const out = childEnvOf({ PATH: '/bin', MY_API_KEY: 'k', SUNSHINEX_MODEL: 'm', HOME: '/h' });
  assert.deepEqual(out, { PATH: '/bin', HOME: '/h' });
});

test('childEnvOf 跳过 undefined 值', () => {
  const out = childEnvOf({ A: undefined, B: '1' } as NodeJS.ProcessEnv);
  assert.deepEqual(out, { B: '1' });
});

test('strippedEnvKeys 只出名不出值、排序稳定', () => {
  const names = strippedEnvKeys({ ZZ_TOKEN: 'v', AA_API_KEY: 'v', PATH: '/bin' });
  assert.deepEqual(names, ['AA_API_KEY', 'ZZ_TOKEN']);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require scripts/test-env.cjs dist/harness/security/env-strip.test.js`
Expected: FAIL（模块不存在，编译报错）

- [ ] **Step 3: 最小实现**

```ts
// src/harness/security/env-strip.ts
/**
 * 子进程 env 凭据剥离（spec docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md 路线 1）：
 * denylist 单点——剥凭据形态（*_API_KEY/*_TOKEN/*_SECRET，大小写不敏感后缀）+ SUNSHINEX_*
 * （语义键运行时槽，AGENTS.md §7）。allowlist 形态（PATH/HOME 白名单）弃用：工具链依赖
 * （JAVA_HOME/MSYSTEM/APPDATA/…）不在白名单即静默断链=假失败。形态匹配漏网接受不追值
 * （SSH_AUTH_SOCK agent 转发、*_CREDENTIALS 文件路径——观测面 selfcheck 上屏条数）。
 * 消费面：SafetyChain 本地执行出口（前台 run/runLocal、后台经 RuntimeSafetyGate.execEnv）；
 * 外置 agent 面（execBackground env 合并/execInteractive）显式不消费（spec §2.2 产品自沙箱假定）。
 */

/** 凭据形态后缀（大小写不敏感尾匹配） */
const CREDENTIAL_SUFFIXES = ['_API_KEY', '_TOKEN', '_SECRET'] as const;

/** SUNSHINEX_* 语义槽 passthrough 白名单（首版零条）：用户显式 env 覆盖需被命令链二次消费时
 *  登记（实测补），登记按大写名——isStrippedEnvName 同口径大小写不敏感 */
export const SUNSHINEX_PASSTHROUGH = new Set<string>([]);

/** 凭据形态判定（名字维度，与值无关——不追值扫描） */
export function isCredentialNamed(name: string): boolean {
  const upper = name.toUpperCase();
  return CREDENTIAL_SUFFIXES.some((s) => upper.endsWith(s));
}

/** 剥离判定单点：SUNSHINEX_*（白名单豁免）∪ 凭据形态 */
export function isStrippedEnvName(name: string): boolean {
  const upper = name.toUpperCase();
  if (upper.startsWith('SUNSHINEX_') && !SUNSHINEX_PASSTHROUGH.has(upper)) return true;
  return isCredentialNamed(name);
}

/** 剥离名单（selfcheck 观测面）：只出名不出值，按名排序保观测稳定 */
export function strippedEnvKeys(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).filter((k) => isStrippedEnvName(k)).sort();
}

/** 子进程 env（denylist 全量替换形态）：返回剥离后完整 env——调用方（SafetyChain）整体传给
 *  spawn 的 env 选项，非合并式 */
export function childEnvOf(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (isStrippedEnvName(k)) continue;
    out[k] = v;
  }
  return out;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test --require scripts/test-env.cjs dist/harness/security/env-strip.test.js`
Expected: PASS（6 用例全绿）

- [ ] **Step 5: 提交**

```bash
git add src/harness/security/env-strip.ts src/harness/security/env-strip.test.ts
git commit -m "feat(security): 子进程 env 凭据剥离单点——childEnvOf denylist 形态（隔离路线 1）"
```

---

### Task 2: `ExecOpts.env` 字段 + ProcessSandbox 两 spawn 点透传

**Files:**
- Modify: `src/types.ts:542-551`（ExecOpts）
- Modify: `src/harness/security/sandbox.ts:75`（转后台分支 spawn）、`src/harness/security/sandbox.ts:140`（普通路径 execFile）
- Test: `src/harness/security/sandbox.test.ts`（追加用例）

**Interfaces:**
- Consumes: 无（本任务独立）
- Produces: `ExecOpts.env?: Record<string, string>`——**整体替换语义**（undefined = 继承宿主，旧行为）；Task 3 链注入消费

- [ ] **Step 1: 写失败测试（追加到 sandbox.test.ts 末尾）**

```ts
test('exec env 整体替换：传 env 即替换子进程环境，缺省继承宿主（env 剥离通道）', async () => {
  process.env.__SX_ENVSTRIP_SECRET = 'hostval';
  const sb = new ProcessSandbox();
  try {
    // 传 env（只带 KEEP）→ 整体替换：宿主的 SECRET 不可见（缺省继承路径下它本可见）
    const r = await sb.exec(`node -e "console.log('K='+(process.env.__SX_ENVSTRIP_KEEP??'')+'|S='+(process.env.__SX_ENVSTRIP_SECRET??''))"`, { env: { __SX_ENVSTRIP_KEEP: '1' } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.match(r.value.stdout, /K=1\|S=/);
    assert.doesNotMatch(r.value.stdout, /S=hostval/);
  } finally {
    delete process.env.__SX_ENVSTRIP_SECRET;
  }
});
```

（形态镜像 sandbox.test.ts:355 既有 env 用例：`node -e` 载体 + 字符串拼接，零 `$` 展开——shell 中立。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require scripts/test-env.cjs dist/harness/security/sandbox.test.ts 2>/dev/null || node --test --require scripts/test-env.cjs dist/harness/security/sandbox.test.js`
Expected: 新用例 FAIL（env 选项不存在/未透传——宿主 SECRET 泄进子进程 stdout，`S=hostval` 命中）；既有用例全绿

- [ ] **Step 3: 最小实现**

types.ts ExecOpts（:542-551）在 `wrap?` 字段前插入：

```ts
  /** 子进程 env 整体替换（spec 2026-12-21-exec-isolation-analysis 路线 1）：由安全链注入（denylist
   *  剥凭据+SUNSHINEX_*，full-access 豁免——链侧 execEnvLocal 单点）；undefined=继承宿主环境（旧行为）。
   *  远程 backend 不消费本字段（跨机 env 无意义）；外置 agent 面走 execBackground 的条目合并 env，不经此处 */
  env?: Record<string, string>;
```

sandbox.ts :75（转后台分支 spawn）：

```ts
        const child = spawn(file, args, { cwd: opts?.cwd, ...(opts?.env !== undefined ? { env: opts.env } : {}), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
```

sandbox.ts :140（普通路径 execFile）：

```ts
        const child = execFile(file, args, { cwd: opts?.cwd, ...(opts?.env !== undefined ? { env: opts.env } : {}), timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test --require scripts/test-env.cjs dist/harness/security/sandbox.test.js`
Expected: PASS（新用例 + 既有全绿）

- [ ] **Step 5: 提交**

```bash
git add src/types.ts src/harness/security/sandbox.ts src/harness/security/sandbox.test.ts
git commit -m "feat(security): ExecOpts.env 整替换通道——exec 两 spawn 点透传（隔离路线 1）"
```

---

### Task 3: SafetyChain 注入——`execEnvLocal` 单点 + full-access 豁免

**Files:**
- Modify: `src/harness/security/chain.ts`（import 区、`run`:620-625、`runLocal`:481-486、`execWrap`:488-491 邻位新增方法）
- Test: `src/harness/security/chain.test.ts`（追加用例，import 镜像该文件既有形态）

**Interfaces:**
- Consumes: Task 1 `childEnvOf`；`guard.mode` getter（guard.ts:179，`setBaseMode`:176）；`isRemote` 公开读面（builtin.ts:250 同款消费）
- Produces: `execEnvLocal(): Record<string, string> | undefined`——**公开方法**（Task 4 gate 视图消费）；full-access 返 undefined（豁免）

- [ ] **Step 1: 写失败测试（追加到 chain.test.ts，import 镜像该文件既有形态）**

```ts
test('chain.run env 剥离：acceptEdits 剥凭据形态进子进程，full-access 豁免继承宿主', async () => {
  process.env.__SX_TEST_TOKEN = 'sekret';
  process.env.__SX_TEST_KEEP = '1';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-chain-envstrip-'));
  const guard = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
  const chain = new SafetyChain(guard, new ProcessSandbox(), root);
  const probe = `node -e "console.log('T='+(process.env.__SX_TEST_TOKEN??'')+'|K='+(process.env.__SX_TEST_KEEP??''))"`;
  try {
    const r1 = await chain.run(probe);
    assert.ok(r1.ok, JSON.stringify(r1));
    assert.match(r1.value.stdout, /T=\|K=1/, 'acceptEdits：凭据形态被剥，普通变量保留');
    guard.setBaseMode('full-access');
    const r2 = await chain.run(probe);
    assert.ok(r2.ok, JSON.stringify(r2));
    assert.match(r2.value.stdout, /T=sekret\|K=1/, 'full-access 豁免：宿主 env 全量继承（零削弱红线）');
  } finally {
    delete process.env.__SX_TEST_TOKEN;
    delete process.env.__SX_TEST_KEEP;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require scripts/test-env.cjs dist/harness/security/chain.test.js`
Expected: FAIL（`execEnvLocal` 不存在——r1 断言 `T=sekret` 命中即红）

- [ ] **Step 3: 最小实现**

chain.ts import 区加 `import { childEnvOf } from './env-strip';`。`execWrap`（:488-491）前新增公开方法：

```ts
  /** env 凭据剥离出口（spec 2026-12-21-exec-isolation-analysis 路线 1）：denylist 剥凭据形态
   *  +SUNSHINEX_*（childEnvOf 单点）；full-access 档豁免（该档无 ask 通道，剥离=凭据类命令
   *  以裸报错失败的静默假失败——spec 路线 5 语义钉死）。本地执行面出口：远程 backend 不消费
   *  （跨机 env 无意义，run 内分流），外置 agent 面不经本出口（产品自沙箱假定）。
   *  消费面：前台 run/runLocal 内联注入 + 后台分支经 RuntimeSafetyGate.execEnv（tools.ts 视图） */
  execEnvLocal(): Record<string, string> | undefined {
    if (this.guard.mode === 'full-access') return undefined;
    return childEnvOf(process.env);
  }
```

`run`（:620-625）改为：

```ts
  async run(cmd: string, opts?: ExecOpts): Promise<Result<ExecResult>> {
    const gate = this.execCommandAllowed(cmd);
    if (!gate.allowed) return Promise.resolve(fail('EXEC_OUT_OF_TREE', gate.reason));
    const wrap = await this.execWrap(cmd);
    const env = this.isRemote === true ? undefined : this.execEnvLocal();
    return this.backend.exec(cmd, { ...opts, ...(wrap !== null ? { wrap } : {}), ...(env !== undefined ? { env } : {}) });
  }
```

`runLocal`（:481-486）改为（host:'local' 显式宿主机替跑——本机执行面同样剥离）：

```ts
  async runLocal(cmd: string, opts?: ExecOpts): Promise<Result<ExecResult>> {
    const gate = this.execCommandAllowed(cmd);
    if (!gate.allowed) return Promise.resolve(fail('EXEC_OUT_OF_TREE', gate.reason));
    const cwd = opts?.cwd ?? this.execCwdLocal();
    const env = this.execEnvLocal();
    return this.localBackend.exec(cmd, { ...opts, cwd, ...(env !== undefined ? { env } : {}) });
  }
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test --require scripts/test-env.cjs dist/harness/security/chain.test.js`
Expected: PASS（新用例 + 既有全绿）

- [ ] **Step 5: 提交**

```bash
git add src/harness/security/chain.ts src/harness/security/chain.test.ts
git commit -m "feat(security): SafetyChain execEnvLocal 注入——前台 run/runLocal 剥离 + full-access 豁免（隔离路线 1）"
```

---

### Task 4: 后台分支接线——`execBackground.envAll` + `RuntimeSafetyGate.execEnv`

**Files:**
- Modify: `src/types.ts:647-657`（RuntimeSafetyGate 加 `execEnv?`）
- Modify: `src/harness/tools.ts:176-182`（runtimeSafety 视图加 `execEnv` 转发）
- Modify: `src/harness/tools/builtin.ts:262-269`（后台分支透传 envAll）
- Modify: `src/harness/security/sandbox.ts:183-195`（execBackground 签名加 `envAll`，spawn :189-195 消费）
- Test: `src/harness/security/sandbox.test.ts`（追加 envAll 用例）

**Interfaces:**
- Consumes: Task 3 `execEnvLocal()`（公开）；`safety.isRemote`
- Produces: `RuntimeSafetyGate.execEnv?(): Record<string, string> | undefined`；`execBackground` opts 新字段 `envAll?: Record<string, string>`（整替换，与条目合并 `env` 互斥单出，外置 agent 契约不变）

- [ ] **Step 1: 写失败测试（追加到 sandbox.test.ts）**

```ts
test('execBackground envAll 整替换：条目合并 env 契约不变，envAll 在场即替换', async () => {
  process.env.__SX_ENVSTRIP_SECRET = 'hostval';
  const sb = new ProcessSandbox();
  const collect = (): { chunks: string[]; done: Promise<void> } => {
    const chunks: string[] = [];
    let done!: () => void;
    const p = new Promise<void>((r) => { done = r; });
    return { chunks, done: p, finish: done };
  };
  // envAll：整替换——宿主 SECRET 不可见
  const a = collect();
  const ra = await sb.execBackground(`node -e "console.log('K='+(process.env.__SX_A??'')+'|S='+(process.env.__SX_ENVSTRIP_SECRET??''))"`, {
    envAll: { __SX_A: 'all' }, onData: (c) => a.chunks.push(c), onExit: () => a.finish(),
  });
  assert.ok(ra.ok, JSON.stringify(ra));
  await a.done;
  assert.match(a.chunks.join(''), /K=all\|S=/);
  assert.doesNotMatch(a.chunks.join(''), /S=hostval/);
  // env（条目合并，外置 agent 契约）：宿主 SECRET 仍可见 + 条目注入可见
  const b = collect();
  const rb = await sb.execBackground(`node -e "console.log('K='+(process.env.__SX_B??'')+'|S='+(process.env.__SX_ENVSTRIP_SECRET??''))"`, {
    env: { __SX_B: 'merged' }, onData: (c) => b.chunks.push(c), onExit: () => b.finish(),
  });
  assert.ok(rb.ok, JSON.stringify(rb));
  await b.done;
  assert.match(b.chunks.join(''), /K=merged\|S=hostval/);
  delete process.env.__SX_ENVSTRIP_SECRET;
});
```

（`collect` 内 `finish` 挂在返回对象上——按仓内测试风格可平铺改写；语义不变：两条 spawn 各自等 onExit 后断言。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require scripts/test-env.cjs dist/harness/security/sandbox.test.js`
Expected: FAIL（envAll 字段不存在——编译错或 `S=hostval` 泄入断言红）

- [ ] **Step 3: 最小实现**

types.ts RuntimeSafetyGate（:647-657）`execWrap?` 之后加：

```ts
  /** 后台 exec 分支的 env 剥离出口（spec 2026-12-21 路线 1）：本地执行面返回剥凭据 env
   *  （整替换语义，经 execBackground envAll）；full-access 豁免/远程会话返 undefined；缺省无剥离 */
  execEnv?(): Record<string, string> | undefined;
```

tools.ts 视图（:176-182）`execWrap` 行后加：

```ts
        execEnv: () => (hostLocal || !safety.isRemote ? safety.execEnvLocal() : undefined),
```

builtin.ts 后台分支（:262-269）——`wrap` 行后加取值、execBackground 调用加透传：

```ts
          const wrap = gateView.execWrap !== undefined ? await gateView.execWrap(cmd) : null;
          const execEnv = gateView.execEnv !== undefined ? gateView.execEnv() : undefined;
          const task = tasks.submit({ kind: 'exec', label: execLabel(cmd), title, ownerRun: tasks.currentOwner() });
          const started = await runBackend.execBackground(cmd, {
            cwd: gateView.execCwd(),
            ...(wrap !== null ? { wrap } : {}),
            ...(execEnv !== undefined ? { envAll: execEnv } : {}),
            onData: (chunk) => tasks.append(task.id, chunk),
            onExit: (code) => tasks.finish(task.id, code === 0 ? 'done' : 'failed', { exitCode: code }),
          });
```

sandbox.ts execBackground 签名（:183）opts 类型加 `envAll?: Record<string, string>`（写在 `env?` 前，注释）：

```ts
  async execBackground(cmd: string, opts?: { cwd?: string; wrap?: { file: string; args: string[] }; /** 整环境替换（spec 隔离路线 1：后台任务剥离通道，链侧注入）——在场即整体替换，与条目合并 env 互斥单出 */ envAll?: Record<string, string>; onData?: (chunk: string) => void; onExit?: (exitCode: number) => void; input?: string; env?: Record<string, string> }): Promise<Result<{ pid: number }>> {
```

spawn env 行（:192）改：

```ts
      // envAll 整替换（后台任务剥离通道）＞ env 条目合并注入（外置 agent 面契约，不吞宿主环境）＞ 继承宿主
      env: opts?.envAll !== undefined ? opts.envAll : opts?.env !== undefined ? { ...process.env, ...opts.env } : process.env,
```

（execInteractive :224 不动——外置 agent acp 面。）

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test --require scripts/test-env.cjs dist/harness/security/sandbox.test.js`
Expected: PASS（新用例 + 既有全绿）

- [ ] **Step 5: 提交**

```bash
git add src/types.ts src/harness/tools.ts src/harness/tools/builtin.ts src/harness/security/sandbox.ts src/harness/security/sandbox.test.ts
git commit -m "feat(security): 后台 exec 剥离接线——execBackground.envAll + RuntimeSafetyGate.execEnv（隔离路线 1）"
```

---

### Task 5: 路线 4——Windows 容器引导探测 + selfcheck 观测两行

**Files:**
- Modify: `src/harness/security/sandbox.ts`（文件尾新增 `detectWindowsContainerHint`，resolveShellFor 邻位）
- Modify: `src/cli/commands/selfcheck.ts:62-64`（isolation 行后追加两行）
- Test: `src/harness/security/sandbox.test.ts`（探测纯函数用例）+ `src/cli/commands/selfcheck.test.ts`（回归）

**Interfaces:**
- Consumes: Task 1 `strippedEnvKeys`；`h.security.mode`（selfcheck harness :50 同款消费）
- Produces: `detectWindowsContainerHint(platform?, env?, exists?): 'wsl2' | 'docker' | null`（纯函数，缺省参读 process.*——跨平台可断言，镜像 resolveShellFor 形态）

- [ ] **Step 1: 写失败测试（追加到 sandbox.test.ts）**

```ts
test('detectWindowsContainerHint：wsl2 优先、docker 次之、非 win32 恒 null（纯函数注入）', () => {
  const winRoot = path.join(path.sep, 'win');
  const wslExe = path.join(winRoot, 'System32', 'wsl.exe');
  // wsl2 优先
  assert.equal(detectWindowsContainerHint('win32', { SystemRoot: winRoot, PATH: '' }, (p) => p === wslExe), 'wsl2');
  // wsl 缺、docker 在 PATH
  const dockerDir = path.join(path.sep, 'docker');
  assert.equal(detectWindowsContainerHint('win32', { SystemRoot: winRoot, PATH: dockerDir }, (p) => p === path.join(dockerDir, 'docker.exe')), 'docker');
  // 都缺 → null；非 win32 恒 null（即使文件在位）
  assert.equal(detectWindowsContainerHint('win32', { SystemRoot: winRoot, PATH: '' }, () => false), null);
  assert.equal(detectWindowsContainerHint('linux', { SystemRoot: winRoot, PATH: '' }, () => true), null);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require scripts/test-env.cjs dist/harness/security/sandbox.test.js`
Expected: FAIL（函数不存在）

- [ ] **Step 3: 最小实现**

sandbox.ts 文件尾新增：

```ts
/**
 * Windows 容器引导探测（spec 2026-12-21-exec-isolation-analysis 路线 4，纯逻辑可注入——平台分支
 * 收敛本文件 §13）：wsl2 = wsl.exe 在位（SystemRoot 锚定，镜像 isWslBashLauncherDir 的
 * 「主判据锚定 SystemRoot 不靠名字猜」口径）、docker = docker.exe 在 PATH。只报可用性供
 * selfcheck 引导上屏——执行面不切换（诚实降级：host 口径与 ask 兜底不变，容器后端同接口预留）。
 * 非 win32 恒 null。
 */
export function detectWindowsContainerHint(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = fs.existsSync): 'wsl2' | 'docker' | null {
  if (platform !== 'win32') return null;
  const systemRoot = env.SystemRoot ?? env.windir;
  if (systemRoot !== undefined && systemRoot.length > 0 && exists(path.join(systemRoot, 'System32', 'wsl.exe'))) return 'wsl2';
  const pathEnv = env.PATH ?? env.Path ?? '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (dir.length === 0) continue;
    if (exists(path.join(dir, 'docker.exe'))) return 'docker';
  }
  return null;
}
```

selfcheck.ts isolation 行（:62-64）后追加（import 区补 `detectWindowsContainerHint`, `strippedEnvKeys`——自 sandbox/security 模块，镜像既有 import 形态）：

```ts
  // Windows 容器引导（spec 2026-12-21 路线 4 诚实降级）：探测命中才上屏——执行面恒 host 口径，引导非切换；
  // 独立条件行不动既有 isolation 行格式（selfcheck.test.ts 锚零变化）
  const containerHint = detectWindowsContainerHint();
  if (containerHint !== null) console.log(`isolation hint: ${containerHint} available — exec stays on host; see docs/PLATFORM.md for the container guide`);
  // env 剥离口径上屏（spec 2026-12-21 路线 1 观测面）：只出名计数不出值——凭据值零落盘零上屏
  const strippedCount = strippedEnvKeys(process.env).length;
  console.log(`env-strip : ${h.security.mode === 'full-access' ? `off (full-access exempt)` : `on (${strippedCount} var${strippedCount === 1 ? '' : 's'} stripped)`}`);
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test --require scripts/test-env.cjs dist/harness/security/sandbox.test.js && node --test --require scripts/test-env.cjs dist/cli/commands/selfcheck.test.js`
Expected: PASS（探测用例绿；selfcheck.test.ts 既有断言零破坏——isolation 行格式未动、新行为条件/追加行）

- [ ] **Step 5: 提交**

```bash
git add src/harness/security/sandbox.ts src/cli/commands/selfcheck.ts src/harness/security/sandbox.test.ts src/cli/commands/selfcheck.test.ts
git commit -m "feat(security): Windows 容器引导探测 + selfcheck env 剥离口径上屏（隔离路线 4/1 观测面）"
```

---

### Task 6: 路线 5（daemon 权威面）——`handleSessionMode` confirm 票据门

**Files:**
- Modify: `src/serve/session-handlers.ts:632-645`（handleSessionMode）
- Test: `src/serve/session-handlers.test.ts`（追加用例，镜像该文件既有 handler 用例的 io 桩形态）

**Interfaces:**
- Consumes: `session.currentMode`（session.ts:446 公开字段）
- Produces: `POST /session/:id/mode` 请求体新可选字段 `confirm?: boolean`——**运行期切进 full-access**（`currentMode !== 'full-access'`）必须 `confirm === true`，否则 `409 { error, needsConfirm: true }`；出生档（创建参数/meta 回放）不经本端点，不受影响
- 备注（范围裁定）：TUI 落档（landModeOn）、plan 批准落档（session-approval.ts:105）、群发（groups-fanout.ts:30）、会话创建（session.ts:505 / WelcomeComposer / ScheduleConfig）**不在本门内**——前两者是既有显式选择 UI，创建类属产品缺省策略（spec 路线 5「只在切档动作弹一次」口径；创建期 full-access 缺省是否收紧留用户裁定，不在本计划）

- [ ] **Step 1: 写失败测试（追加到 session-handlers.test.ts，io 桩镜像同文件既有形态）**

```ts
test('handleSessionMode：运行期切进 full-access 无 confirm 票据 → 409 needsConfirm；带票据 → 200 且档位落定', async () => {
  // 桩：session currentMode='acceptEdits'、setMode 记录调用（形态镜像同文件既有 handler 用例）
  // 无 confirm：
  //   POST body { mode: 'full-access' } → 断言 status 409、body.needsConfirm === true、setMode 未被调
  // 带 confirm：
  //   POST body { mode: 'full-access', confirm: true } → 断言 status 200、setMode 以 'full-access' 调用
  // 无关档不受门影响：
  //   POST body { mode: 'read-only' }（无 confirm）→ 200
});
```

（实现时展开为同文件既有桩形态的真实用例——断言内容以上述注释为准，逐条落 assert。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require scripts/test-env.cjs dist/serve/session-handlers.test.js`
Expected: FAIL（409 分支不存在——无 confirm 也 200）

- [ ] **Step 3: 最小实现**

handleSessionMode（:632-645）`const mode = ...` 行改为并插门（校验行之后、setMode 之前）：

```ts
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
```

（:640 的 sunx plan 校验行、:643 的 setMode busy 行原样保留在后。）

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test --require scripts/test-env.cjs dist/serve/session-handlers.test.js`
Expected: PASS（新用例 + 既有全绿）

- [ ] **Step 5: 提交**

```bash
git add src/serve/session-handlers.ts src/serve/session-handlers.test.ts
git commit -m "feat(serve): full-access 切档 confirm 票据门——daemon 命令通道权威面（隔离路线 5）"
```

---

### Task 7: 路线 5（恢复面）——attach 回放 restore notice + GUI 模式表

**Files:**
- Modify: `src/serve/session.ts`（SessionRuntime 新增公开方法 `noticeRestoredFullAccess`，pump 消费点 :525/:1134 邻位风格）
- Modify: `src/serve/session-lifecycle.ts:427-436`（回放块挂 notice）
- Modify: `gui/src/i18n-notice.ts`（PATTERNS 表加条目）
- Test: `gui/src/i18n-notice.test.ts`（防脱节锚加用例）

**Interfaces:**
- Consumes: `SessionRuntime.pump({ type: 'notice', text, ts })` 帧形（session.ts:525-529/:1134-1139 先例）
- Produces: daemon notice 字面量 `session restored in full-access mode: commands run without confirmation`（§14 英文单语）；GUI 模式表条目

- [ ] **Step 1: 写失败测试（i18n-notice.test.ts 追加，镜像既有 zh 断言组形态）**

```ts
test('restore notice：full-access 恢复提示进模式表（防脱节锚）', () => {
  expect(localizeNotice('session restored in full-access mode: commands run without confirmation')).toBe('会话以完全访问档恢复：命令将不再逐条确认');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd gui && npx vitest run src/i18n-notice.test.ts`（或镜像该仓 GUI 测试既有运行口）
Expected: FAIL（表无条目，en 原文透传）

- [ ] **Step 3: 最小实现**

SessionRuntime（session.ts，pump 直发点 :1134 邻位）新增公开方法：

```ts
  /** attach 回放进 full-access 档的 restore notice（spec 2026-12-21-exec-isolation-analysis 路线 5）：
   *  切档确认只在切档动作弹一次，恢复静默回放 + 一行 notice 告知档位（不重复弹卡，不卡无人值守）。
   *  §14：daemon notice 英文单语字面量，渲染归前端（GUI 模式表 i18n-notice.ts / TUI 展示层 t()） */
  noticeRestoredFullAccess(): void {
    this.pump({ type: 'notice', text: 'session restored in full-access mode: commands run without confirmation', ts: Date.now() });
  }
```

session-lifecycle.ts（:433-435）回放块改：

```ts
    const mode = meta.mode;
    if (mode === 'read-only' || mode === 'acceptEdits' || mode === 'full-access') {
      void session.setMode(mode);
      if (mode === 'full-access') session.noticeRestoredFullAccess();
    } else if (mode !== 'plan') console.warn(`[serve] session mode in meta not restorable: ${String(mode)} — falling back to default`);
```

gui/src/i18n-notice.ts PATTERNS 数组追加（英文正则与 daemon 字面量人工同源——文件头防脱节锚纪律）：

```ts
  { re: /^session restored in full-access mode:/, zh: '会话以完全访问档恢复：命令将不再逐条确认' },
```

- [ ] **Step 4: 跑测试确认通过**

Run: GUI 测试口重跑 + `pnpm build`（daemon 侧编译零报错）
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/serve/session.ts src/serve/session-lifecycle.ts gui/src/i18n-notice.ts gui/src/i18n-notice.test.ts
git commit -m "feat(serve): full-access 恢复 notice——attach 回放静默回放+一行告知（隔离路线 5）"
```

---

### Task 8: 路线 5（GUI 面）——setSessionMode confirm 参数 + ComposerPills 确认弹窗

**Files:**
- Modify: `gui/src/connection.ts:366-368`（setSessionMode 加 confirm 参）
- Modify: `gui/src/pages/chat/ComposerPills.tsx`（:40-88 ComposerPillsLeft 内加确认弹窗态）
- Test: 无新文件——GUI 侧此改动为纯交互收集（权威门在 Task 6 daemon 面）；`pnpm gui:build` 编译门 + 现有 GUI 全量回归

**Interfaces:**
- Consumes: Task 6 daemon 409/needsConfirm 契约；`ModalShell`（gui/src/components/modal-shell.tsx:42-58，props `{ title, onClose, children }`）；ComposerPills 既有 `t` import（:3）
- Produces: `setSessionMode(id, mode, confirm?)`；ComposerPills 内 full-access 切档弹窗（文案 = spec 路线 5 钉死两句话，双语）

- [ ] **Step 1: 实现 connection.ts（:366-368 改）**

```ts
    async setSessionMode(id: string, mode: 'read-only' | 'acceptEdits' | 'full-access' | 'plan', confirm?: boolean): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/mode', { mode, ...(confirm === true ? { confirm: true } : {}) });
    },
```

- [ ] **Step 2: 实现 ComposerPills 确认弹窗**

import 区加 `import { useState } from 'react';` 与 `import { ModalShell } from '../../components/modal-shell';`。ComposerPillsLeft 函数体头部加态与回调：

```tsx
  const [faConfirmOpen, setFaConfirmOpen] = useState(false);
  const confirmFullAccess = (): void => {
    setFaConfirmOpen(false);
    setSessMode('full-access');
    conn.setSessionMode(sessionId, 'full-access', true).catch(() => {});
  };
```

:80-85 的 `onPick` 改（full-access 且当前非 full-access → 先弹卡不发送，其余路径逐字节不变）：

```tsx
                  onPick={(m) => {
                    setPillOpen(null);
                    if (m === 'full-access' && sessMode !== 'full-access') { setFaConfirmOpen(true); return; }
                    setSessMode(m);
                    // 乐观置选;失败不回滚——模式属会话级低危偏好,权威态经下次会话快照/事件回填自纠
                    conn.setSessionMode(sessionId, m).catch(() => {});
                  }}
```

组件 return 的最外层 `<div className="composer-pills">` 内末尾追加弹窗（按钮 className 与布局**镜像 rewind-confirm.tsx:74-76 既有确认钮/取消钮形态**——读该文件取类名，确认钮反色实心、取消 ghost）：

```tsx
      {faConfirmOpen && (
        <ModalShell title={t('Enable full access?', '开启完全访问？')} onClose={() => setFaConfirmOpen(false)}>
          <p>{t("The agent will run any command with your account's permissions, without asking.", 'AI 将以你的账户权限执行任意命令，不再逐条确认。')}</p>
          <p>{t('Local files and credentials can be read and sent out; some actions cannot be undone.', '本机文件与凭据可被读取并外发，部分操作无法撤销。')}</p>
          <div>
            <button type="button" onClick={confirmFullAccess}>{t('Enable full access', '开启完全访问')}</button>
            <button type="button" onClick={() => setFaConfirmOpen(false)}>{t('Cancel', '取消')}</button>
          </div>
        </ModalShell>
      )}
```

- [ ] **Step 3: 验证**

Run: `pnpm gui:build`
Expected: 编译零报错；GUI 全量测试（`docs/RELEASE-DEPLOY.md` 登记口）回归绿
手动门（spec §9 实证）：`docs/VERIFY-GUI.md` gui-verify 流程切档一次——弹卡出现、取消不切、确认后 pill 变警示色

- [ ] **Step 4: 提交**

```bash
git add gui/src/connection.ts gui/src/pages/chat/ComposerPills.tsx
git commit -m "feat(gui): full-access 切档确认弹窗——setSessionMode confirm 票据收集（隔离路线 5）"
```

---

### Task 9: 路线 5（TUI 面）——plan 卡 f 路径武装确认卡

**Files:**
- Modify: `src/tui/session.ts`（SessionController 加 `fullAccessConfirm` 字段 + `armFullAccessConfirm`/`fullAccessPick`，pauseConfirm 字段邻位）
- Modify: `src/tui/commands-plan.ts`（confirmPlanOn 入口清武装位——任意裁决即拆卡）
- Modify: `src/tui/components/use-approval-keys.ts:74-98`（awaiting-plan 分支头加武装态分发；:79/:88/:94 三处 `confirmPlan(true, undefined, 'full-access')` 改武装）
- Modify: `src/tui/components/App.tsx:635-644`（plan 卡条件改三态：武装卡在场→确认卡，否则计划卡）
- Test: `src/tui/commands-plan.test.ts`（或镜像该目录既有 plan 测试落点）——武装/裁决/取消三态断言

**Interfaces:**
- Consumes: `confirmPlanOn`（commands-plan.ts）；`OptionSelector`；`pauseConfirm` 两段式先例（approval.ts:63-75 + App.tsx:457 + KeyHints.tsx:56-61——**投影挂点 grep `pauseConfirm` 全触点逐一镜像**：controller 字段 → TuiState 快照 → App stateRef 消费）
- Produces: `armFullAccessConfirm(): void`；`fullAccessPick(confirm: boolean): Promise<void>`；TuiState 新字段 `fullAccessConfirm: boolean`

- [ ] **Step 1: 写失败测试**

```ts
test('f 路径武装确认卡：arm 不落档，pick(true) 才落 full-access，pick(false) 回计划卡', async () => {
  // 镜像该测试文件既有 controller 构造桩：
  // ① controller.armFullAccessConfirm() → fullAccessConfirm === true 且 security.mode 未变
  // ② await controller.fullAccessPick(true) → fullAccessConfirm === false 且 security.mode === 'full-access'
  // ③ 重新 arm 后 fullAccessPick(false) → fullAccessConfirm === false 且 mode 维持 arm 前档
});
```

（实现时展开为真实用例，断言内容以注释为准。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require scripts/test-env.cjs dist/tui/commands-plan.test.js`
Expected: FAIL（字段/方法不存在）

- [ ] **Step 3: 最小实现**

SessionController（tui/session.ts，pauseConfirm 字段邻位）：

```ts
  /** full-access 切档确认卡武装位（spec 2026-12-21-exec-isolation-analysis 路线 5）：plan 卡 f 路径
   *  先武装确认卡不直接落档——确认语义与 GUI 弹窗同源（切档动作弹一次），两段式先例 = pauseConfirm */
  fullAccessConfirm = false;
  /** 武装（use-approval-keys f 路径调用）：不落档，App 投影确认卡替换计划卡 */
  armFullAccessConfirm(): void { this.fullAccessConfirm = true; }
  /** 确认卡裁决：true 才走 confirmPlan 落 full-access；false 拆卡回计划卡（不落档不丢弃计划） */
  async fullAccessPick(confirm: boolean): Promise<void> {
    this.fullAccessConfirm = false;
    if (confirm) await this.confirmPlan(true, undefined, 'full-access');
  }
```

commands-plan.ts `confirmPlanOn` 函数体入口加一行（任意裁决即拆武装位，防 Esc 中断路径残留卡态）：

```ts
  ctrl.fullAccessConfirm = false;
```

TuiState：加 `fullAccessConfirm: boolean`（初值 false），投影同步点镜像 pauseConfirm（grep `pauseConfirm` 的 state 快照写入点同位补一行）。

App.tsx :635 计划卡条件改三态，:644 后追加确认卡块：

```tsx
      {state.fullAccessConfirm === true ? (
        <OptionSelector
          title={t('Full access', '完全访问')}
          question={t("The agent will run any command with your account's permissions, without asking. Local files and credentials can be read and sent out; some actions cannot be undone.", 'AI 将以你的账户权限执行任意命令，不再逐条确认。本机文件与凭据可被读取并外发，部分操作无法撤销。')}
          options={[
            { label: t('Enable full access', '开启完全访问') },
            { label: t('Cancel', '取消') },
          ]}
          cursor={faCursor}
          picked={[]}
          hint={t('y enable · n cancel', 'y 开启 · n 取消')}
        />
      ) : state.status === 'awaiting-plan' ? (
        /* 原 :635-644 计划卡整块原样内移为此分支体，逐字节不变 */
      ) : null}
```

（`options` 条目形态镜像 `planSelectorOptions()` 的构造——读其实现取 SelectorOption 字段名；`faCursor` 由 use-approval-keys 返回，App 解构挂接与 aCursor/pCursor 同式。）

use-approval-keys.ts——hook 返回类型加 `faCursor: number`；光标态镜像 pCursor 三件套（useState+useRef+转入归位：`status !== statusRef.current && status === 'awaiting-plan' && controller.fullAccessConfirm` 时归位——与 :46-52 effect 合并处补）；handleKey awaiting-plan 分支头（:74-75 之后）加武装态分发：

```ts
      if (controller.fullAccessConfirm === true) {
        if (input === 'y') { void controller.fullAccessPick(true); return true; }
        if (input === 'n') { void controller.fullAccessPick(false); return true; }
        if (key.upArrow) { setFACursor(moveCursor(faCursorRef.current, 2, -1)); return true; }
        if (key.downArrow) { setFACursor(moveCursor(faCursorRef.current, 2, 1)); return true; }
        if (key.return || input === ' ') { void controller.fullAccessPick(faCursorRef.current === 0); return true; }
        const fn = Number.parseInt(input, 10);
        if (fn === 1 || fn === 2) { void controller.fullAccessPick(fn === 1); return true; }
        return true; // 武装态吞键（模态口径同审批/计划卡）
      }
```

三处 f 落档调用点改武装（:79/:88/:94）：

```ts
      if (input === 'f' && !writable) { controller.armFullAccessConfirm(); return true; }
      // :88/:94 的三目分支同理——落 'full-access' 的分支改 controller.armFullAccessConfirm(); return true;
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test --require scripts/test-env.cjs dist/tui/commands-plan.test.js && pnpm build`
Expected: PASS + 编译零报错

- [ ] **Step 5: 提交**

```bash
git add src/tui/session.ts src/tui/commands-plan.ts src/tui/components/use-approval-keys.ts src/tui/components/App.tsx
git commit -m "feat(tui): full-access 切档确认卡——plan 卡 f 路径武装两段式（隔离路线 5）"
```

---

### Task 10: 文档簿记 + 全量门

**Files:**
- Modify: `AGENTS.md`（§15 锚点表加行；§13 平台行为登记）
- Modify: `docs/PLATFORM.md`（Windows 引导探测一行）
- Modify: `docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md`（状态行加计划指针）

- [ ] **Step 1: AGENTS.md §15 表加两行**

```markdown
| 子进程 env 凭据剥离 / full-access 豁免（spec 2026-12-21 路线 1） | `src/harness/security/env-strip.test.ts` + `chain.test.ts` env 用例 | 观测面 = selfcheck `env-strip :` 行；外置 agent 面不消费 |
| full-access 切档 confirm 门 / 恢复 notice（spec 2026-12-21 路线 5） | `src/serve/session-handlers.test.ts` + `gui/src/i18n-notice.test.ts` | TUI 确认卡随 commands-plan 测试锚 |
```

- [ ] **Step 2: AGENTS.md §13 加一条（平台行为登记）**

```markdown
- Windows WSL2/Docker 可用性探测仅作 selfcheck 引导上屏（`isolation hint:` 行，`detectWindowsContainerHint` 单点 sandbox.ts）；执行面恒 host 口径 + ask 兜底（诚实降级，spec 2026-12-21 路线 4），容器后端同接口预留
```

- [ ] **Step 3: docs/PLATFORM.md 复核**——在隔离三态/selfcheck 上屏小节补一行：Windows 上 `isolation hint:` 行为引导探测（wsl2/docker 可用性），不改执行口径。

- [ ] **Step 4: spec 状态行改**

```markdown
- 状态：分析文档（四轮收敛：现状盘点 → 行业对标 → 能力影响评估 → 强制力分级与能力保全修订）；路线 1/4/5 已立项一期 `docs/superpowers/plans/2026-12-21-exec-isolation-phase1.md`，路线 2/3（Seatbelt + 网络出口）二期另立
```

- [ ] **Step 5: 全量门**

Run: `pnpm build && pnpm test && pnpm arch-check && pnpm selfcheck`
Expected: 全绿；selfcheck 上屏含 `env-strip :` 行（Windows 实机另有 `isolation hint: wsl2 available — ...`）；arch-check R1-R5 零新增违规

- [ ] **Step 6: 提交**

```bash
git add AGENTS.md docs/PLATFORM.md docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md
git commit -m "docs(security): 执行隔离一期簿记——§15 锚点/§13 平台登记/PLATFORM/spec 状态回写"
```

---

## 验收口径（spec §6 一期切片）

- full-access 零削弱：Task 3 用例 ②（`T=sekret|K=1` 宿主全量继承）即红线锚
- acceptEdits 剥离生效：Task 3 用例 ①（`T=|K=1`）+ Task 2/4 整替换语义锚（宿主注入不可见）
- 外置 agent 契约不变：Task 4 用例 b 段（env 合并式宿主可见）+ 既有 runner/acp 测试全绿
- 弹卡一次口径：daemon 409 票据门（Task 6）+ 恢复静默回放只 notice（Task 7）
- 观测面：selfcheck `env-strip :` 计数行 + `isolation hint:` 条件行（Task 5）
