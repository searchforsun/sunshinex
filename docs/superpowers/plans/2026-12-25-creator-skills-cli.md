# Sunshinex 引导创建技能与 Creator CLI 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让所有创建面通过「GUI 按钮预填技能 chip → `sunshinex:*-creator` 四步引导 → `sunshinex` CLI → 校验验收」完成，CLI 在 TUI/CLI/serve/桌面会话内统一可用，且远程会话可用 `write/edit host:'local'` 写 daemon 主机。

**Architecture:** 新增应用托管 `specDir`（`<userConfigDir>/tmp`）与 CLI 公共旗标/spec/JSON 工具；扩展 `src/cli/commands/*` 配置类命令（直接走 `src/catalog/*`）与 daemon HTTP 应用类命令（读 `daemon.json` 发现）；桌面壳打包 headless `cli.cjs` 并在会话 PATH 放启动器；guard 对安全首方 `sunshinex` 命令免审批；`write/edit` 补 `host:'local'` 与 SafetyChain host-local 写策略；新增 13 个内置技能并统一 GUI 「在会话中创建」为技能实体 chip。

**Tech Stack:** TypeScript strict（CommonJS）、Node ≥ 22.9、node:test、React 18 + Vite + vitest、Electron 壳 esbuild + electron-builder；零新依赖。

**Spec:** `docs/superpowers/specs/2026-12-25-creator-skills-cli-design.md`（用户裁定 + §2.4 命令面 + §3.2 参数交互 + §4 host-local + §5 GUI 接入为绑定约束）

## Global Constraints

- **不新增内置工具**；唯一工具面改动是 `write`/`edit` schema 增加 `host` 参数（一次性 tools 前缀断点，用户已确认）。
- **不新增业务 HTTP 创建接口**；只加 `daemon.json` 发现档与 `config-changed` 刷新广播。
- **CLI 单点复用**：配置类走 `src/catalog/*` 既有校验/原子写；应用类走既有 daemon HTTP handler；禁止在 CLI 复制盘上校验逻辑（probe/prompts/channelIdentity/expose token 抽取按 spec §2.5 抽共享函数）。
- **提示词/模型上下文英文单语**：所有 `SKILL.md` frontmatter/正文、工具结果/错误英文；CLI 人类模式文案用 `t(en, zh)`；JSON 字段与错误码英文。
- **零新依赖**；跨平台：`path.join/resolve`、无 shell 语法依赖、子进程用 `spawnSync(process.execPath, ...)`；Node 测试用绝对 preload `--require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs`。
- **测试隔离**：涉及 `userConfigDir()` 的测试必须显式 `SUNSHINEX_USER_CONFIG_DIR`/`HOME` 临时目录并还原；测试后清理（`try/finally`）。
- **凭据纪律**：任何 JSON/表格/日志/报告不输出密钥明文；远程主机输出脱敏；`--consume-spec` 读取后删除 `specDir` 内文件。
- **提交纪律**：工作区可能有并行会话未提交改动（`git status` 非干净）——只 `git add` 本任务文件，commit 前 `git diff --cached --stat` 核对；提交信息中文 conventional；每任务收尾 `pnpm build` + 目标测试绿 + 提交。
- **验证规则**：判断性规则不靠 prose 机检；新增守卫登记 `AGENTS.md` §15 锚点表（由 Task 33 汇总，期间同步加行）。
- **路径**：测试命令在仓库根执行；单测命令模板：`pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/<path>.test.js`（Windows 绝对 preload 防套件外直跑失败）。
- **命令注册**：每个新增/改命令都在 `src/cli/invoke.ts` 的 `COMMANDS` 与 `usageText()` 注册、在 `src/cli/headless.ts` 的 switch 接线；缺任一即视为任务未完成。

## 文件结构（本计划新增/修改）

```text
src/config/spec-dir.ts                         # specDir 路径、文件名规则、resolve/consume
src/config/daemon-discovery.ts                # daemon.json 读写/清理/pid 校验
src/config/cli-shim.ts                        # ~/.sunshinex/bin/{sunshinex,sunshinex.cmd} 生成 + PATH 前置
src/config/expose-input.ts                    # extractTunnelToken（GUI/CLI 共用）
src/config/channels-schema.ts                 # + channelIdentityKey（GUI/CLI 共用）
src/harness/security/cli-allow.ts             # isSafeCreatorCliCommand 白名单判定
src/harness/security/chain.ts                 # host-local 写判定 + tmp/** 白名单 + ask 带 host
src/harness/security/guard.ts                 # acceptEdits CLI 安全放行 + host 维度会话目录放行
src/harness/tools/builtin.ts                  # write/edit host 参数 + localBackend/ReadGuard 命名空间
src/harness/prompts/shared.ts                 # WRITE_BOUNDARY_LINE 更新（含 tmp/**）
src/cli/invoke.ts                             # parseArgs/resolveInvocation/COMMANDS/usageText 抽取
src/cli/headless.ts                           # 无 TUI CLI 入口（npm/桌面共用）
src/cli/version.ts                            # cliVersion（含 esbuild define 回退）
src/cli/daemon-client.ts                      # 读 daemon.json + fetch + JSON 错误归一
src/cli/commands/{json-out,parse-sub-args,spec-file}.ts  # 新命令公共件
src/cli/commands/{paths,teams,voice-models,external-agents,prompts,rules}.ts
src/cli/commands/{channels,expose,sunx,projects,remote-hosts}.ts
src/cli/commands/{agents,mcp,plugins,providers,skills}.ts # 扩展 + remove 分发修复
src/catalog/{prompts,plugins}.ts              # prompt 组装/删除单点；plugins install
src/serve/{config-handlers*.ts,voice-models-probe.ts}   # 共享 probe/model-test 抽取、prompt 单点复用
src/serve/daemon.ts                           # discovery 写/清、刷新广播、导出 shim helper
shell/src/lib/paths.ts                        # DaemonPaths.cliEntry
shell/esbuild.mjs                             # app-dist 增 cli.cjs 束
shell/src/daemon.ts                           # ensureCliShim + prependShimPath
plugins/sunshinex/skills/*-creator/SKILL.md   # 13 新技能 + plugin-creator 重写
plugins/sunshinex/plugin.json                 # 1.1.3 → 1.2.0
gui/src/settings/create-in-chat.ts            # CREATOR_SKILLS 单点
gui/src/use-app-menu.ts + app-shell-panes.tsx + settings/* + welcome/* + project-picker/* + components/*
```

---

## Task 1: `specDir` 路径/校验单点

**Files:**
- Create: `src/config/spec-dir.ts`
- Test: `src/config/spec-dir.test.ts`

**Interfaces:**
- `specDir(): string` — `<userConfigDir>/tmp`
- `specFileNameOk(name: string): boolean` — `^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$`
- `ensureSpecDir(): string` — `mkdirSync(recursive, { mode: 0o700 })` 后返回 `specDir()`
- `resolveSpecFile(raw: string): { ok: true; file: string } | { ok: false; code: 'SPEC_FILE_FORBIDDEN' | 'INVALID_ARG'; error: string }`
- `consumeSpecFile(file: string): void` — best-effort unlink

- [ ] **Step 1: 写失败测试** `src/config/spec-dir.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { consumeSpecFile, ensureSpecDir, resolveSpecFile, specDir, specFileNameOk } from './spec-dir';

function withCfg(fn: (cfg: string) => void): void {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'specdir-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try { fn(cfg); } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
}

test('specDir 指向 userConfigDir/tmp 且 ensure 创建目录', () => {
  withCfg((cfg) => {
    assert.equal(specDir(), path.join(cfg, 'tmp'));
    const dir = ensureSpecDir();
    assert.equal(dir, path.join(cfg, 'tmp'));
    assert.ok(fs.statSync(dir).isDirectory());
  });
});

test('specFileNameOk 只收直接 .json 合法文件名', () => {
  assert.equal(specFileNameOk('agent-spec.json'), true);
  assert.equal(specFileNameOk('a.b-c_1.json'), true);
  assert.equal(specFileNameOk('a.txt'), false);
  assert.equal(specFileNameOk('.hidden.json'), false);
  assert.equal(specFileNameOk('../x.json'), false);
  assert.equal(specFileNameOk('x'.repeat(82) + '.json'), false);
});

test('resolveSpecFile 只允许 specDir 直接子文件，拒绝子目录/外路径/符号链接逃逸', () => {
  withCfg((cfg) => {
    const dir = ensureSpecDir();
    const good = path.join(dir, 'ok.json');
    fs.writeFileSync(good, '{}');
    assert.deepEqual(resolveSpecFile(good), { ok: true, file: path.resolve(good) });

    assert.equal((resolveSpecFile(path.join(dir, 'missing.json')) as { code: string }).code, 'INVALID_ARG');
    assert.equal((resolveSpecFile(path.join(cfg, 'settings.json')) as { code: string }).code, 'SPEC_FILE_FORBIDDEN');
    const sub = path.join(dir, 'sub'); fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'x.json'), '{}');
    assert.equal((resolveSpecFile(path.join(sub, 'x.json')) as { code: string }).code, 'SPEC_FILE_FORBIDDEN');
    const other = path.join(cfg, 'outside.json'); fs.writeFileSync(other, '{}');
    const link = path.join(dir, 'link.json');
    try { fs.symlinkSync(other, link); } catch { return; } // Windows 无权限时跳过符号链接臂
    assert.equal((resolveSpecFile(link) as { code: string }).code, 'SPEC_FILE_FORBIDDEN');
  });
});

test('consumeSpecFile 删除文件且缺档不抛', () => {
  withCfg(() => {
    const file = path.join(ensureSpecDir(), 'gone.json');
    fs.writeFileSync(file, '{}');
    consumeSpecFile(file);
    assert.equal(fs.existsSync(file), false);
    consumeSpecFile(file);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/config/spec-dir.test.js`
Expected: FAIL（TS2305 `./spec-dir` 不存在）

- [ ] **Step 3: 写最小实现** `src/config/spec-dir.ts`

```ts
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isWithin } from '../paths';
import { userConfigDir } from './env';

const SPEC_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$/;

export function specDir(): string { return path.join(userConfigDir(), 'tmp'); }
export function specFileNameOk(name: string): boolean { return SPEC_NAME_RE.test(name); }
export function ensureSpecDir(): string {
  const dir = specDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
function realOrResolved(p: string): string {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}
export function resolveSpecFile(raw: string): { ok: true; file: string } | { ok: false; code: 'SPEC_FILE_FORBIDDEN' | 'INVALID_ARG'; error: string } {
  const dir = specDir();
  const file = path.resolve(raw);
  if (!isWithin(path.resolve(dir), file) || path.dirname(file) !== path.resolve(dir) || !specFileNameOk(path.basename(file))) {
    return { ok: false, code: 'SPEC_FILE_FORBIDDEN', error: `spec file must be a direct .json child of ${dir}` };
  }
  if (!fs.existsSync(file)) return { ok: false, code: 'INVALID_ARG', error: `spec file not found: ${file}` };
  const st = fs.lstatSync(file);
  if (st.isSymbolicLink() || !st.isFile()) return { ok: false, code: 'SPEC_FILE_FORBIDDEN', error: `spec file must be a regular file: ${file}` };
  if (!isWithin(realOrResolved(dir), realOrResolved(file))) return { ok: false, code: 'SPEC_FILE_FORBIDDEN', error: `spec file resolves outside ${dir}` };
  return { ok: true, file };
}
export function consumeSpecFile(file: string): void {
  try { fs.unlinkSync(file); } catch { /* best effort */ }
}
```

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS（4 例；符号链接臂在无权限平台跳过）

- [ ] **Step 5: 提交**

```bash
git add src/config/spec-dir.ts src/config/spec-dir.test.ts
git commit -m "feat(config): specDir 暂存路径与校验单点（creator CLI --spec-file 基座）"
```

---

## Task 2: CLI 公共件（JSON 信封 / 子命令旗标解析 / spec 加载）

**Files:**
- Create: `src/cli/commands/json-out.ts`, `src/cli/commands/parse-sub-args.ts`, `src/cli/commands/spec-file.ts`
- Test: `src/cli/commands/spec-file.test.ts`

**Interfaces:**
- `emitJson(obj: unknown): void`；`emitError(code: string, error: string, json: boolean, warnings?: string[]): number`（json 时 stdout 输出 `{ok:false,code,error,warnings?}` 并返回 1；非 json 写 stderr 返回 1）
- `parseSubArgs(args: string[], schema: { value?: readonly string[]; multi?: readonly string[]; bool?: readonly string[] }): { positional: string[]; flags: Record<string, string | boolean | string[]>; bad: boolean }`
- `loadSpecFile(rawPath: string, consume: boolean, allowedKeys?: readonly string[]): { ok: true; spec: Record<string, unknown> } | { ok: false; code: string; error: string }`（≤1 MiB、JSON 对象、未知键拒绝、`consume` 在读取后立即删除）

- [ ] **Step 1: 写失败测试** `src/cli/commands/spec-file.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadSpecFile } from './spec-file';
import { parseSubArgs } from './parse-sub-args';
import { emitError } from './json-out';

test('parseSubArgs：value/multi/bool 三形 + 位置参数', () => {
  const r = parseSubArgs(['add', 'demo', '--name=n', '--arg', 'a', '--arg=b', '--verbose'], {
    value: ['name'], multi: ['arg'], bool: ['verbose'],
  });
  assert.equal(r.bad, false);
  assert.equal(r.positional[0], 'add');
  assert.equal(r.positional[1], 'demo');
  assert.equal(r.flags.name, 'n');
  assert.deepEqual(r.flags.arg, ['a', 'b']);
  assert.equal(r.flags.verbose, true);
});

test('parseSubArgs：未知旗标/缺值/布尔带值 → bad', () => {
  assert.equal(parseSubArgs(['x', '--nope=1'], {}).bad, true);
  assert.equal(parseSubArgs(['x', '--name'], { value: ['name'] }).bad, true);
  assert.equal(parseSubArgs(['x', '--verbose=false'], { bool: ['verbose'] }).bad, true);
});

test('loadSpecFile：解析对象、未知键拒绝、consume 删除、非法 JSON/超限拒绝', () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'specfile-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    const dir = path.join(cfg, 'tmp'); fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, 'ok.json');
    fs.writeFileSync(p, JSON.stringify({ name: 'demo', count: 2 }));
    assert.deepEqual(loadSpecFile(p, false, ['name', 'count']), { ok: true, spec: { name: 'demo', count: 2 } });
    assert.equal((loadSpecFile(p, false, ['name']) as { code: string }).code, 'SPEC_INVALID');
    const p2 = path.join(dir, 'consume.json'); fs.writeFileSync(p2, '{"name":"x"}');
    assert.equal(loadSpecFile(p2, true, ['name']).ok, true);
    assert.equal(fs.existsSync(p2), false);
    const bad = path.join(dir, 'bad.json'); fs.writeFileSync(bad, '[1]');
    assert.equal((loadSpecFile(bad, false) as { code: string }).code, 'SPEC_INVALID');
    const big = path.join(dir, 'big.json'); fs.writeFileSync(big, '{"x":"' + 'a'.repeat(1024 * 1024) + '"}');
    assert.equal((loadSpecFile(big, false) as { code: string }).code, 'SPEC_INVALID');
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});

test('emitError --json 输出错误信封并返回 1', () => {
  const chunks: string[] = [];
  const orig = console.log; console.log = (s?: unknown) => { chunks.push(String(s)); };
  try { assert.equal(emitError('NOT_FOUND', 'missing', true), 1); } finally { console.log = orig; }
  assert.deepEqual(JSON.parse(chunks.join('')), { ok: false, code: 'NOT_FOUND', error: 'missing' });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/spec-file.test.js`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 写实现**（三个文件）

`src/cli/commands/json-out.ts`:

```ts
export function emitJson(obj: unknown): void {
  console.log(JSON.stringify(obj, null, 2));
}
export function emitError(code: string, error: string, json: boolean, warnings?: string[]): number {
  if (json) emitJson({ ok: false, code, error, ...(warnings !== undefined && warnings.length > 0 ? { warnings } : {}) });
  else console.error(`error: ${error}`);
  return 1;
}
```

`src/cli/commands/parse-sub-args.ts`:

```ts
export interface SubArgSchema { value?: readonly string[]; multi?: readonly string[]; bool?: readonly string[] }
export interface ParsedSubArgs { positional: string[]; flags: Record<string, string | boolean | string[]>; bad: boolean }
export function parseSubArgs(args: string[], schema: SubArgSchema): ParsedSubArgs {
  const value = new Set(schema.value ?? []);
  const multi = new Set(schema.multi ?? []);
  const bool = new Set(schema.bool ?? []);
  const positional: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  let bad = false;
  const takeValue = (key: string, eqVal: string | undefined, i: number): { val?: string; next: number } => {
    if (eqVal !== undefined) return { val: eqVal, next: i };
    const n = args[i + 1];
    if (n === undefined || n.startsWith('--')) { bad = true; return { next: i }; }
    return { val: n, next: i + 1 };
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith('--')) { positional.push(a); continue; }
    const eq = a.indexOf('=');
    const key = eq === -1 ? a.slice(2) : a.slice(2, eq);
    const eqVal = eq === -1 ? undefined : a.slice(eq + 1);
    if (bool.has(key)) {
      if (eqVal !== undefined) { bad = true; continue; }
      flags[key] = true;
      continue;
    }
    if (value.has(key)) {
      const r = takeValue(key, eqVal, i);
      i = r.next;
      if (r.val !== undefined) flags[key] = r.val;
      continue;
    }
    if (multi.has(key)) {
      const r = takeValue(key, eqVal, i);
      i = r.next;
      if (r.val !== undefined) {
        const cur = flags[key];
        flags[key] = [...(Array.isArray(cur) ? cur : []), r.val];
      }
      continue;
    }
    bad = true;
  }
  return { positional, flags, bad };
}
```

`src/cli/commands/spec-file.ts`:

```ts
import * as fs from 'node:fs';
import { consumeSpecFile, resolveSpecFile } from '../../config/spec-dir';

const MAX_SPEC_BYTES = 1024 * 1024;

export function loadSpecFile(
  rawPath: string,
  consume: boolean,
  allowedKeys?: readonly string[],
): { ok: true; spec: Record<string, unknown> } | { ok: false; code: string; error: string } {
  const resolved = resolveSpecFile(rawPath);
  if (!resolved.ok) return resolved;
  let text: string;
  try {
    const size = fs.statSync(resolved.file).size;
    if (size > MAX_SPEC_BYTES) return { ok: false, code: 'SPEC_INVALID', error: `spec file exceeds ${MAX_SPEC_BYTES} bytes` };
    text = fs.readFileSync(resolved.file, 'utf8');
  } catch (e) {
    return { ok: false, code: 'SPEC_INVALID', error: e instanceof Error ? e.message : String(e) };
  }
  if (consume) consumeSpecFile(resolved.file);
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { ok: false, code: 'SPEC_INVALID', error: 'spec file is not valid JSON' }; }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'SPEC_INVALID', error: 'spec must be a JSON object' };
  }
  const spec = parsed as Record<string, unknown>;
  if (allowedKeys !== undefined) {
    const bad = Object.keys(spec).find((k) => !allowedKeys.includes(k));
    if (bad !== undefined) return { ok: false, code: 'SPEC_INVALID', error: `unknown spec field: ${bad}` };
  }
  return { ok: true, spec };
}
```

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS（4 例全绿）

- [ ] **Step 5: 提交**

```bash
git add src/cli/commands/json-out.ts src/cli/commands/parse-sub-args.ts src/cli/commands/spec-file.ts src/cli/commands/spec-file.test.ts
git commit -m "feat(cli): creator CLI 公共件——JSON 信封/子命令旗标解析/--spec-file 加载"
```

---

## Task 3: daemon 发现档 `daemon.json`

**Files:**
- Create: `src/config/daemon-discovery.ts`
- Test: `src/config/daemon-discovery.test.ts`
- Modify: `src/serve/daemon.ts`（`GuiDaemonStartOpts` + `start` 写/`close` 清）、`src/cli/commands/serve.ts`、`shell/src/daemon.ts`

**Interfaces:**
- `DaemonDiscoveryView { port: number; token?: string; pid: number; source: 'desktop'|'serve'; startedAt: number }`
- `daemonDiscoveryFile(): string` — `<userConfigDir>/daemon.json`
- `writeDaemonDiscovery(info: DaemonDiscoveryView): void`（0600 尽力、目录 recursive）
- `readDaemonDiscovery(): DaemonDiscoveryView | undefined`（JSON 校验；损坏返回 undefined）
- `clearDaemonDiscovery(pid: number): void`（仅当文件 pid===pid 时删除）
- `isDaemonPidAlive(pid: number): boolean`

- [ ] **Step 1: 写失败测试** `src/config/daemon-discovery.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { clearDaemonDiscovery, daemonDiscoveryFile, isDaemonPidAlive, readDaemonDiscovery, writeDaemonDiscovery } from './daemon-discovery';

test('写读清理与 pid 守卫', () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'ddaemon-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    writeDaemonDiscovery({ port: 7788, token: 't', pid: process.pid, source: 'serve', startedAt: 123 });
    assert.equal(daemonDiscoveryFile(), path.join(cfg, 'daemon.json'));
    assert.deepEqual(readDaemonDiscovery(), { port: 7788, token: 't', pid: process.pid, source: 'serve', startedAt: 123 });
    clearDaemonDiscovery(process.pid + 1);
    assert.ok(fs.existsSync(daemonDiscoveryFile()), 'pid 不匹配不得删除');
    clearDaemonDiscovery(process.pid);
    assert.equal(fs.existsSync(daemonDiscoveryFile()), false);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});

test('损坏档/非对象/缺字段读为 undefined；pid 存活判定', () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'ddaemon2-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    fs.writeFileSync(path.join(cfg, 'daemon.json'), '{bad');
    assert.equal(readDaemonDiscovery(), undefined);
    fs.writeFileSync(path.join(cfg, 'daemon.json'), JSON.stringify({ port: 'x' }));
    assert.equal(readDaemonDiscovery(), undefined);
    assert.equal(isDaemonPidAlive(process.pid), true);
    assert.equal(isDaemonPidAlive(2147483646), false);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/config/daemon-discovery.test.js`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现模块 + 接线**

`src/config/daemon-discovery.ts`:

```ts
import * as fs from 'node:fs';
import * as path from 'node:path';
import { userConfigDir } from './env';

export interface DaemonDiscoveryView {
  port: number;
  token?: string;
  pid: number;
  source: 'desktop' | 'serve';
  startedAt: number;
}
export function daemonDiscoveryFile(): string { return path.join(userConfigDir(), 'daemon.json'); }
export function writeDaemonDiscovery(info: DaemonDiscoveryView): void {
  const file = daemonDiscoveryFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, ...info }, null, 2) + '\n', { mode: 0o600, encoding: 'utf8' });
  try { fs.chmodSync(file, 0o600); } catch { /* Windows best effort */ }
}
export function readDaemonDiscovery(): DaemonDiscoveryView | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(daemonDiscoveryFile(), 'utf8')) as Record<string, unknown>;
    if (raw['version'] !== 1) return undefined;
    if (typeof raw['port'] !== 'number' || !Number.isInteger(raw['port']) || raw['port'] <= 0) return undefined;
    if (typeof raw['pid'] !== 'number' || !Number.isInteger(raw['pid'])) return undefined;
    if (raw['source'] !== 'desktop' && raw['source'] !== 'serve') return undefined;
    if (typeof raw['startedAt'] !== 'number') return undefined;
    if (raw['token'] !== undefined && typeof raw['token'] !== 'string') return undefined;
    return {
      port: raw['port'], pid: raw['pid'], source: raw['source'], startedAt: raw['startedAt'],
      ...(typeof raw['token'] === 'string' ? { token: raw['token'] } : {}),
    };
  } catch { return undefined; }
}
export function clearDaemonDiscovery(pid: number): void {
  const cur = readDaemonDiscovery();
  if (cur === undefined || cur.pid !== pid) return;
  try { fs.unlinkSync(daemonDiscoveryFile()); } catch { /* ignore */ }
}
export function isDaemonPidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}
```

`src/serve/daemon.ts`:
- `GuiDaemonStartOpts` add `discovery?: { source: 'desktop' | 'serve' }`.
- 在 `start()` 拿到 `addr.port` 后（`return { port: addr.port, token, close: ... }` 前）：

```ts
if (opts?.discovery !== undefined) {
  writeDaemonDiscovery({ port: addr.port, ...(token !== undefined ? { token } : {}), pid: process.pid, source: opts.discovery.source, startedAt: Date.now() });
}
```

- `close()`/handle close：`const clear = () => { if (opts?.discovery !== undefined) clearDaemonDiscovery(process.pid); };` 放在返回 handle 的 `close` 包装：`close: () => { clear(); return this.close(); }`；并在 `close()` 内部也调用一次（幂等，`clearDaemonDiscovery` 只删自己 pid）。
- `src/cli/commands/serve.ts`：`daemon.start({ port, ...(tokenFlag !== undefined ? { token: tokenFlag } : {}), discovery: { source: 'serve' } })`。
- `shell/src/daemon.ts`：`daemon.start({ port: preferredPort, discovery: { source: 'desktop' } })` 与 `daemon.start({ port: 0, discovery: { source: 'desktop' } })` 两处。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/config/daemon-discovery.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/config/daemon-discovery.ts src/config/daemon-discovery.test.ts src/serve/daemon.ts src/cli/commands/serve.ts shell/src/daemon.ts
git commit -m "feat(serve): daemon.json 发现档——serve/桌面启动写入、关闭按 pid 清理"
```

---

## Task 4: CLI 启动器 shim（桌面/CLI 统一会话内可用）

**Files:**
- Create: `src/config/cli-shim.ts`
- Test: `src/config/cli-shim.test.ts`
- Modify: `src/serve/daemon.ts`（export shim helpers）、`src/cli/commands/serve.ts`、`src/cli/index.ts`（TUI 分支）、`shell/src/lib/paths.ts` + `shell/src/lib/paths.test.ts`、`shell/esbuild.mjs`、`shell/src/daemon.ts`

**Interfaces:**
- `shimDir(): string` — `<userConfigDir>/bin`
- `ensureCliShim(opts: { execPath: string; cliScript: string; electron: boolean }): void`
- `prependShimPath(env: NodeJS.ProcessEnv): void`（改 `env.PATH` 前置 shimDir，大小写兼容 Windows `Path`）

- [ ] **Step 1: 写失败测试** `src/config/cli-shim.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ensureCliShim, prependShimPath, shimDir } from './cli-shim';

test('ensureCliShim 生成 sh 与 cmd 启动器（electron 模式带 ELECTRON_RUN_AS_NODE）', () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'clishim-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    ensureCliShim({ execPath: '/Applications/Sunshinex.app/Contents/MacOS/Sunshinex', cliScript: '/res/app-dist/cli.cjs', electron: true });
    ensureCliShim({ execPath: '/Applications/Sunshinex.app/Contents/MacOS/Sunshinex', cliScript: '/res/app-dist/cli.cjs', electron: true }); // 幂等
    const sh = fs.readFileSync(path.join(shimDir(), 'sunshinex'), 'utf8');
    assert.ok(sh.includes('ELECTRON_RUN_AS_NODE=1'));
    assert.ok(sh.includes('/res/app-dist/cli.cjs'));
    const cmd = fs.readFileSync(path.join(shimDir(), 'sunshinex.cmd'), 'utf8');
    assert.ok(cmd.includes('set ELECTRON_RUN_AS_NODE=1'));
    assert.ok(cmd.includes('cli.cjs'));
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    prependShimPath(env);
    assert.equal(env.PATH, `${shimDir()}${path.delimiter}/usr/bin`);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/config/cli-shim.test.js`
Expected: FAIL

- [ ] **Step 3: 实现模块与接线**

`src/config/cli-shim.ts`:

```ts
import * as fs from 'node:fs';
import * as path from 'node:path';
import { userConfigDir } from './env';

export function shimDir(): string { return path.join(userConfigDir(), 'bin'); }
function shQuote(s: string): string { return `'${s.replace(/'/g, `'\\''`)}'`; }
export function ensureCliShim(opts: { execPath: string; cliScript: string; electron: boolean }): void {
  const dir = shimDir();
  fs.mkdirSync(dir, { recursive: true });
  const shContent = `#!/bin/sh\n${opts.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : ''}exec ${shQuote(opts.execPath)} ${shQuote(opts.cliScript)} "$@"\n`;
  const shFile = path.join(dir, 'sunshinex');
  if (!fs.existsSync(shFile) || fs.readFileSync(shFile, 'utf8') !== shContent) fs.writeFileSync(shFile, shContent, 'utf8');
  if (process.platform !== 'win32') { try { fs.chmodSync(shFile, 0o755); } catch { /* ignore */ } }
  const cmdContent = `@echo off\r\n${opts.electron ? 'set ELECTRON_RUN_AS_NODE=1\r\n' : ''}"${opts.execPath}" "${opts.cliScript}" %*\r\n`;
  const cmdFile = path.join(dir, 'sunshinex.cmd');
  if (!fs.existsSync(cmdFile) || fs.readFileSync(cmdFile, 'utf8') !== cmdContent) fs.writeFileSync(cmdFile, cmdContent, 'utf8');
}
export function prependShimPath(env: NodeJS.ProcessEnv): void {
  const key = process.platform === 'win32' ? Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH' : 'PATH';
  const cur = env[key] ?? '';
  const dir = shimDir();
  if (cur.split(path.delimiter).includes(dir)) return;
  env[key] = cur === '' ? dir : `${dir}${path.delimiter}${cur}`;
}
```

接线：
- `src/serve/daemon.ts` 顶部 re-export：`export { ensureCliShim, prependShimPath } from '../config/cli-shim';`
- `src/cli/commands/serve.ts`：启动 daemon 后 `ensureCliShim({ execPath: process.execPath, cliScript: path.resolve(process.argv[1] ?? __filename), electron: Boolean(process.versions.electron) }); prependShimPath(process.env);`（加 try/catch 静默，不阻塞 serve）。
- `src/cli/index.ts` 的 `tui` case：调用 `runTui` 前做同样 ensure/prepend（try/catch；`process.env.SUNSHINEX_CLI_SHIM !== 'off'` 才执行——测试环境可关闭）。
- `shell/esbuild.mjs` 的 `cli` 入口与 define 在 Task 5 加入；本任务只改 `paths.ts` 与 `daemon.ts`（`cliEntry` 指向 `dist/cli/headless.js` / `resources/app-dist/cli.cjs`，文件在 Task 5 后存在）。
- `shell/src/lib/paths.ts`：`DaemonPaths` 增 `cliEntry: string`；打包臂 `path.join(resourcesPath, 'app-dist', 'cli.cjs')`，dev 臂 `path.join(devRepoRoot, 'dist', 'cli', 'headless.js')`；`paths.test.ts` 期望更新。
- `shell/src/daemon.ts`：`startDaemon` 动态 import `dm` 后：
  ```ts
  if (typeof dm.ensureCliShim === 'function') {
    dm.ensureCliShim({ execPath: process.execPath, cliScript: paths.cliEntry, electron: true });
  }
  if (typeof dm.prependShimPath === 'function') dm.prependShimPath(process.env);
  ```
  放在 `daemon.start(...)` 之前（会话创建前 PATH 就位）。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/config/cli-shim.test.js && pnpm --filter sunshinex-shell test`
Expected: PASS（壳 paths 测试随新增 `cliEntry` 更新通过）

- [ ] **Step 5: 提交**

```bash
git add src/config/cli-shim.ts src/config/cli-shim.test.ts src/serve/daemon.ts src/cli/commands/serve.ts src/cli/index.ts shell/src/lib/paths.ts shell/src/lib/paths.test.ts shell/src/daemon.ts
git commit -m "feat(cli): 会话 PATH 启动器——~/.sunshinex/bin sh/cmd 生成与桌面壳接线"
```

---

## Task 5: headless CLI 入口抽取与桌面束

**Files:**
- Create: `src/cli/invoke.ts`, `src/cli/headless.ts`, `src/cli/version.ts`
- Modify: `src/cli/index.ts`（改为薄入口 + re-export）、`shell/esbuild.mjs`（cli 入口 + define）
- Test: `src/cli/headless.test.ts`（新增）、现有 `selfcheck.test.ts`/usage 测试仍绿

**Interfaces:**
- `parseArgs(argv: string[]): CliArgs`、`resolveInvocation(args: CliArgs): CliArgs`、`usageText(): string`（从 `index.ts` 平迁到 `invoke.ts`，`index.ts` 再导出保持既有测试引用）
- `runCli(argv: string[], opts?: { runTui?: (args: CliArgs) => Promise<void> }): Promise<void>`（`src/cli/headless.ts`）
- `cliVersion(): string`（`src/cli/version.ts`，先读相对 `package.json`，失败回退 `__SUNSHINEX_CLI_VERSION__` define）
- `src/cli/headless.ts` 同时是 node 可执行入口：`if (require.main === module) runCli(process.argv.slice(2)).catch(...)`；`tui` 在 headless 无 `runTui` 时 `console.error('interactive TUI is not available in this CLI bundle')` + usage exit 1。

- [ ] **Step 1: 写失败测试** `src/cli/headless.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', 'headless.js');

test('headless --version 输出版本且不加载 TUI', () => {
  const r = spawnSync(process.execPath, [CLI, '--version'], { encoding: 'utf8', env: { ...process.env, SUNSHINEX_CLI_SHIM: 'off' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match((r.stdout ?? '').trim(), /^\d+\.\d+\.\d+/);
});

test('headless --help 输出用法（SunshineX CLI）', () => {
  const r = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8', env: { ...process.env, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok((r.stdout ?? '').includes('SunshineX CLI'));
});

test('headless 裸命令（tui）明确拒绝并 exit 1', () => {
  const r = spawnSync(process.execPath, [CLI], { encoding: 'utf8', env: { ...process.env, SUNSHINEX_CLI_SHIM: 'off' } });
  assert.equal(r.status, 1);
  assert.ok((r.stderr ?? '').includes('interactive TUI is not available'));
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/headless.test.js`
Expected: FAIL（`dist/cli/headless.js` 不存在）

- [ ] **Step 3: 实现**

1. `src/cli/version.ts`：

```ts
import { readFileSync } from 'node:fs';
import path from 'node:path';

declare const __SUNSHINEX_CLI_VERSION__: string | undefined;

export function cliVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version?: string };
    if (typeof pkg.version === 'string' && pkg.version !== '') return pkg.version;
  } catch { /* packaged bundle: no package.json beside dist */ }
  return typeof __SUNSHINEX_CLI_VERSION__ === 'string' ? __SUNSHINEX_CLI_VERSION__ : 'unknown';
}
```

2. `src/cli/invoke.ts`：从 `src/cli/index.ts` 平迁 `parseArgs`、`resolveInvocation`、`COMMANDS`、`usageText`、`REPEATABLE_FLAGS`、`assertValidFlagValues`（含 `flagList` 导入；`COMMANDS` 增新命令清单——本任务先保留现有命令，后续任务各自追加）。`src/cli/index.ts` 改为：

```ts
import { runCli } from './headless';
import { runTui } from '../tui/entry';
export { parseArgs, resolveInvocation, usageText } from './invoke';
export type { CliArgs } from '../entry-shared';
export { isPathForm, resolveCommandDir, resolveDirArg } from './dir-arg';

if (require.main === module) {
  runCli(process.argv.slice(2), { runTui }).catch((e) => {
    console.error('CLI-ERROR', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
```

3. `src/cli/headless.ts`：搬入原 `main()` 流程（parse/resolve → version 短路 → `loadSettingsChain` → `ensureGlobalBuiltinPlugins` → `assertValidFlagValues` → `setLanguage` → help → unrecognized → command switch），命令 switch 中 `tui` 分支：

```ts
if (args.command === 'tui') {
  if (opts.runTui === undefined) {
    console.error(t('interactive TUI is not available in this CLI bundle', '此 CLI 束不提供交互式 TUI'));
    console.error(usageText());
    process.exitCode = 1;
    return;
  }
  return opts.runTui(args);
}
```

   `paths` 等后续命令的 case 在本任务先不加；`help`/`selfcheck`/`run`/`pipeline`/`serve`/`skills`/`kb-index`/`plugins`/`mcp`/`agents`/`providers`/`settings` 全量平迁（dispatch 与现有 `index.ts` 一致）。
4. `shell/esbuild.mjs`：

```js
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
// buildAppDist 内：
entryPoints: {
  daemon: path.join(repoRoot, 'dist', 'serve', 'daemon.js'),
  runtime: path.join(repoRoot, 'dist', 'runtime.js'),
  cli: path.join(repoRoot, 'dist', 'cli', 'headless.js'),
},
define: { __SUNSHINEX_CLI_VERSION__: JSON.stringify(pkg.version) },
```

（需在文件顶部 `import * as fs from 'node:fs'`。）`buildAppDist` 已 `external: ['node-pty','cpu-features']`。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/headless.test.js && pnpm --filter sunshinex-shell run build:app`
Expected: PASS；`shell/build/app-dist/cli.cjs` 产出

- [ ] **Step 5: 提交**

```bash
git add src/cli/invoke.ts src/cli/headless.ts src/cli/version.ts src/cli/index.ts src/cli/headless.test.ts shell/esbuild.mjs
git commit -m "feat(cli): headless CLI 入口抽取与 app-dist cli.cjs 束（桌面可执行）"
```

---

## Task 6: `sunshinex paths` 命令

**Files:**
- Create: `src/cli/commands/paths.ts`
- Test: `src/cli/commands/paths.test.ts`
- Modify: `src/cli/invoke.ts`（COMMANDS + usage）、`src/cli/headless.ts`（case）

**Interfaces:**
- `runPaths(args: string[]): Promise<number>`；`--json` 输出：
  `{ ok: true, configDir, specDir, skillsDir, pluginsDir, daemon: { port, pid, source, alive } | null }`

- [ ] **Step 1: 写失败测试** `src/cli/commands/paths.test.ts`（spawn `dist/cli/headless.js`）

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

test('paths --json 输出目录且 daemon=null（无发现档）', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pathscli-'));
  try {
    const r = spawnSync(process.execPath, [CLI, 'paths', '--json'], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
    });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout ?? '') as Record<string, unknown>;
    assert.equal(j['ok'], true);
    assert.equal(j['configDir'], path.join(home, '.sunshinex'));
    assert.equal(j['specDir'], path.join(home, '.sunshinex', 'tmp'));
    assert.equal(j['daemon'], null);
    assert.ok(fs.existsSync(path.join(home, '.sunshinex', 'tmp')));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/paths.test.js`
Expected: FAIL（unrecognized command / 缺 paths）

- [ ] **Step 3: 实现**

`src/cli/commands/paths.ts`：

```ts
import * as path from 'node:path';
import { userConfigDir } from '../../config/env';
import { userSkillsDir } from '../../config/data-dir';
import { ensureSpecDir, specDir } from '../../config/spec-dir';
import { isDaemonPidAlive, readDaemonDiscovery } from '../../config/daemon-discovery';
import { emitError, emitJson } from './json-out';
import { t } from '../../i18n';

export async function runPaths(args: string[]): Promise<number> {
  const json = args.includes('--json');
  const bad = args.some((a) => a !== '--json');
  if (bad) return emitError('INVALID_ARG', 'usage: sunshinex paths [--json]', json);
  const configDir = userConfigDir();
  ensureSpecDir();
  const d = readDaemonDiscovery();
  const daemon = d === undefined ? null : { port: d.port, pid: d.pid, source: d.source, alive: isDaemonPidAlive(d.pid) };
  const out = { ok: true, configDir, specDir: specDir(), skillsDir: userSkillsDir(), pluginsDir: path.join(configDir, 'plugins'), daemon };
  if (json) { emitJson(out); return 0; }
  console.log(`${t('config dir', '配置目录')}: ${configDir}\n${t('spec dir', '规格暂存')}: ${out.specDir}\n${t('daemon', 'daemon')}: ${daemon === null ? 'none' : `${daemon.source} pid ${daemon.pid} port ${daemon.port}`}`);
  return 0;
}
```

`invoke.ts`：`COMMANDS` 增 `'paths'`，usage 增一行 `sunshinex paths [--json]`；`headless.ts` switch 增 `case 'paths': return runPaths([...args.positional, ...backfillFlags(args.flags, ['json'])]);`

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/cli/commands/paths.ts src/cli/commands/paths.test.ts src/cli/invoke.ts src/cli/headless.ts
git commit -m "feat(cli): sunshinex paths 命令——配置/暂存目录与 daemon 发现状态"
```

---

## Task 7: guard 首方 CLI 安全放行

**Files:**
- Create: `src/harness/security/cli-allow.ts`
- Test: `src/harness/security/cli-allow.test.ts`、`src/harness/security/guard.cli.test.ts`
- Modify: `src/harness/security/guard.ts`

**Interfaces:**
- `isSafeCreatorCliCommand(specifier: string): boolean`
- `guard.preToolUse('Bash', { command })` 在 acceptEdits 下命中即放行；read-only 仍拒；deny 规则/破坏性底线仍先行。

- [ ] **Step 1: 写失败测试** `src/harness/security/cli-allow.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as os from 'node:os';
import * as path from 'node:path';
import { isSafeCreatorCliCommand } from './cli-allow';

test('允许首方 CLI 白名单子命令与简单参数', () => {
  for (const cmd of [
    'sunshinex paths --json',
    'sunshinex agents add reviewer --name=Reviewer --model=deepseek-chat --effort=high --json',
    "sunshinex channels quick-create begin --spec-file='/tmp/spec.json' --json",
    'sunshinex sunx create --name=Repo --json',
    'sunshinex --version',
  ]) assert.equal(isSafeCreatorCliCommand(cmd), true, cmd);
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = path.join(os.tmpdir(), 'cfg-shim');
  try {
    const shim = path.join(process.env.SUNSHINEX_USER_CONFIG_DIR, 'bin', 'sunshinex.cmd');
    assert.equal(isSafeCreatorCliCommand(`${shim} teams list --json`), true);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
  }
});

test('拒绝 shell 控制/展开、非白名单子命令、非首方可执行名', () => {
  for (const cmd of ['', 'sunshinex', 'sunshinex serve', 'sunshinex run /x']) {
    assert.equal(isSafeCreatorCliCommand(cmd), false, cmd);
  }
  for (const cmd of [
    'sunshinex agents list && rm -rf /',
    'sunshinex agents list | cat',
    'sunshinex agents list > out.txt',
    'sunshinex agents list $(whoami)',
    'sunshinex agents list `whoami`',
    'sunshinex agents list; echo x',
    'sunshinex agents\nlist',
    'curl http://127.0.0.1:7788/settings',
    '/tmp/evil/sunshinex agents list',
    'npx sunshinex agents list',
  ]) assert.equal(isSafeCreatorCliCommand(cmd), false, cmd);
});
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/security/cli-allow.test.js dist/harness/security/guard.cli.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/harness/security/cli-allow.ts src/harness/security/cli-allow.test.ts src/harness/security/guard.cli.test.ts src/harness/security/guard.ts
git commit -m "feat(security): 首方 CLI 安全放行——simple-command+白名单子命令 acceptEdits 免审批"
```

---

## Task 8: prompts 逻辑下沉 + `prompts` CLI + `rules` CLI

**Files:**
- Modify: `src/catalog/prompts.ts`（新增 `composePromptOverride`、`writePromptOverrideLocal`、`deletePromptOverrideLocal`）、`src/serve/config-handlers.ts`（PUT/DELETE 复用 compose 单点，保留 remote writeThrough）
- Create: `src/cli/commands/prompts.ts`, `src/cli/commands/rules.ts`
- Test: `src/cli/commands/prompts.test.ts`, `src/cli/commands/rules.test.ts`
- Modify: `src/cli/invoke.ts`、`src/cli/headless.ts`

**Interfaces:**
- `composePromptOverride(content: string, mode: 'append' | 'replace'): string`（content trim 后以 `---` 开头则原样返回；否则 `---\nmode: ${mode}\n---\n\n${content.trim()}\n`）
- `writePromptOverrideLocal(slot: PromptSlotId, scope: Scope, root: string | null, mode: 'append' | 'replace', content: string): string`（返回写入文件路径；调用 `notifyCatalogWrite('prompts', scope, root)`）
- `deletePromptOverrideLocal(slot, scope, root): boolean`（缺档返回 false）
- CLI: `runPrompts(args: string[]): Promise<number>`、`runRules(args: string[]): Promise<number>`

`prompts` 语法（`--json` 成功 `{ok:true,...}`，`list` 为 `{ok:true,entries,warnings?}`）：

```text
sunshinex prompts list [--scope=all|global|project] [--root <dir>] [--json]
sunshinex prompts get <slot> [--scope=global|project] [--root <dir>] [--json]   → {ok:true,id,exists,path,content,mode}
sunshinex prompts set <slot> --scope=global|project [--root <dir>] [--mode=append|replace] (--content-file=<path> | --spec-file=<abs>) [--json]
sunshinex prompts delete <slot> [--scope=global|project] [--root <dir>] [--json]
```

- [ ] **Step 1: 写失败测试** `src/cli/commands/prompts.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
  });
}

test('prompts set --spec-file --consume-spec 写覆盖档并 get 回读，delete 恢复默认', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'promptscli-'));
  try {
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'p.json');
    fs.writeFileSync(spec, JSON.stringify({ mode: 'replace', content: 'Keep decisions short.\n' }));
    const set = run(home, ['prompts', 'set', 'compaction', '--scope=global', '--spec-file', spec, '--consume-spec', '--json']);
    assert.equal(set.status, 0, set.stderr);
    assert.equal(JSON.parse(set.stdout ?? '').ok, true);
    assert.equal(fs.existsSync(spec), false);
    const outFile = path.join(home, '.sunshinex', 'prompts', 'compaction.md');
    assert.equal(fs.readFileSync(outFile, 'utf8'), '---\nmode: replace\n---\n\nKeep decisions short.\n');
    const get = run(home, ['prompts', 'get', 'compaction', '--scope=global', '--json']);
    assert.equal(JSON.parse(get.stdout ?? '').content, '---\nmode: replace\n---\n\nKeep decisions short.\n');
    const del = run(home, ['prompts', 'delete', 'compaction', '--scope=global', '--json']);
    assert.equal(del.status, 0);
    assert.equal(fs.existsSync(outFile), false);
    const missing = run(home, ['prompts', 'delete', 'compaction', '--scope=global', '--json']);
    assert.equal(missing.status, 1);
    assert.equal(JSON.parse(missing.stdout ?? '').code, 'NOT_FOUND');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

`rules.test.ts`：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

test('rules set/get 全局 AGENTS.md 往返', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rulescli-'));
  try {
    const env = { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: path.join(home, 'cfg'), SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' };
    fs.mkdirSync(path.join(home, 'src'), { recursive: true });
    const src = path.join(home, 'src', 'rules.md'); fs.writeFileSync(src, '# Global\n\n- Prefer small diffs.\n');
    const set = spawnSync(process.execPath, [CLI, 'rules', 'set', '--file', src, '--json'], { encoding: 'utf8', env });
    assert.equal(set.status, 0, set.stderr);
    assert.equal(fs.readFileSync(path.join(home, 'cfg', 'AGENTS.md'), 'utf8'), '# Global\n\n- Prefer small diffs.\n');
    const get = spawnSync(process.execPath, [CLI, 'rules', 'get', '--json'], { encoding: 'utf8', env });
    const j = JSON.parse(get.stdout ?? '');
    assert.equal(j.ok, true); assert.equal(j.content, '# Global\n\n- Prefer small diffs.\n');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/prompts.test.js dist/cli/commands/rules.test.js`
Expected: FAIL（命令未注册/未实现）

- [ ] **Step 3: 实现**

1. `src/catalog/prompts.ts` 增：

```ts
import * as fs from 'node:fs';
import * as path from 'node:path';
import { writeJsonAtomic, notifyCatalogWrite } from './io';
import { PROMPT_SLOTS, promptOverridePath } from '../harness/prompts/registry';
import type { PromptSlotId, PromptSlotMode } from '../harness/prompts/registry';
import type { Scope } from './types';

export function composePromptOverride(content: string, mode: PromptSlotMode): string {
  const trimmed = content.trim();
  if (trimmed.startsWith('---')) return content;
  return `---\nmode: ${mode}\n---\n\n${trimmed}\n`;
}
export function writePromptOverrideLocal(slot: PromptSlotId, scope: Scope, root: string | null, mode: PromptSlotMode, content: string): string {
  if (!PROMPT_SLOTS.some((s) => s.id === slot)) throw new CatalogWriteError('INVALID', `unknown prompt slot: ${slot}`);
  if (scope === 'project' && (root === null || root === '')) throw new CatalogWriteError('INVALID', 'project scope requires root');
  if (content.trim() === '') throw new CatalogWriteError('INVALID', 'prompt content must be non-empty');
  const file = promptOverridePath(slot, scope, scope === 'project' ? root! : undefined);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJsonAtomic(file, composePromptOverride(content, mode));
  notifyCatalogWrite('prompts', scope, root);
  return file;
}
export function deletePromptOverrideLocal(slot: PromptSlotId, scope: Scope, root: string | null): boolean {
  const file = promptOverridePath(slot, scope, scope === 'project' ? (root ?? undefined) : undefined);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  notifyCatalogWrite('prompts', scope, root);
  return true;
}
```

（`promptOverridePath` 的签名以 `src/harness/prompts/registry.ts` 现状为准；若参数形态不同，在 `catalog/prompts.ts` 内适配调用，不改 registry 语义。）`config-handlers.ts` PUT 分支改为调用 `composePromptOverride(content, mode)` 替换原内联 frontmatter 组装（保持 remote writeThrough 不动）。

2. `src/cli/commands/prompts.ts`：按 Interfaces 语法实现 `parseSubArgs` 解析（`value:['scope','root','mode','content-file','spec-file']`, `bool:['json','consume-spec']`）；`list` 用 `listPromptSlots(target.root)`；`get` 用 `promptOverridePath` + `fs.existsSync`（不存在时回读 `resolvePromptSlot`? 按 spec `{ok:true,id,exists:false,content:''}` 或内置默认？实现统一：exists=false 时 content 取 `PROMPT_SLOTS` 的 `defaultBody`，mode='append'；返回 `{ok:true,id,exists,path,content,mode}`）；`set` 读 `--content-file`（`fs.readFileSync`，CLI 本机路径）或 `--spec-file`（`loadSpecFile(path, consumeSpec, ['mode','content'])`，mode 缺省 append），调 `writePromptOverrideLocal`，输出 `{ok:true,id,scope,path}`；错误 `CatalogWriteError` → `emitError(e.type === 'INVALID' ? 'INVALID' : e.type, e.message, json)`；`delete` 调 `deletePromptOverrideLocal`，false → `NOT_FOUND`；`--scope` 缺省 `global`（creator 默认全局，但兼容 `list` 的 `all` 缺省）；`--scope=project` 需 `--root`（缺省 `process.cwd()`）。
3. `src/cli/commands/rules.ts`：`get [--json]` → `readGlobalAgentsText()`（null→''）、`globalAgentsPath()`、`exists`；`set (--file=<path> | --spec-file=<abs>) [--json]` → 读文本（spec 允许键 `['content']`），`writeGlobalAgents(content)`，输出 `{ok:true,path}`；错误 `emitError('INVALID_ARG'|'SPEC_INVALID', ...)`。
4. `invoke.ts` COMMANDS 加 `prompts`/`rules` + usage；`headless.ts` 用 `dispatchCatalogCommand(args, [...], runPrompts)` 形态注册（词汇表见各自 `parseSubArgs` schema：`PROMPTS_FLAG_KEYS`/`RULES_FLAG_KEYS` 导出常量）。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/prompts.test.js dist/cli/commands/rules.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/catalog/prompts.ts src/serve/config-handlers.ts src/cli/commands/prompts.ts src/cli/commands/rules.ts src/cli/commands/prompts.test.ts src/cli/commands/rules.test.ts src/cli/invoke.ts src/cli/headless.ts
git commit -m "feat(cli): prompts/rules 命令——prompt 组装单点下沉与全局规范 CLI"
```

## Task 9: `teams` CLI 命令族

**Files:**
- Create: `src/cli/commands/teams.ts`
- Test: `src/cli/commands/teams.test.ts`
- Modify: `src/cli/invoke.ts`、`src/cli/headless.ts`

**Interfaces:**
- `runTeams(args: string[]): Promise<number>`
- 语法：`teams list [--scope=global|project] [--root <dir>] [--json]`；`teams add <id> --name=<n> [--description=<d>] [--version=<v>] [--members=a,b] [--lead=<id>] [--body-file=<path>] [--scope --root --json]` 或 `--spec-file=<abs>`（键 `id,name,description?,version?,members,lead?,body?,enabled?,scope?,root?`）；`teams remove|enable|disable <id> [--scope --root --json]`
- 单点：`listTeams/upsertTeam/removeTeam/setTeamEnabled`（`src/catalog/teams.ts`）

- [ ] **Step 1: 写失败测试** `src/cli/commands/teams.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, 'teams', ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
  });
}

test('teams add --spec-file 全局落盘、list --json 回读、remove 清理', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamscli-'));
  try {
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'team.json');
    fs.writeFileSync(spec, JSON.stringify({ id: 'core-team', name: 'Core Team', members: ['planner', 'reviewer'], lead: 'planner', body: '# Core\n' }));
    const add = run(home, ['add', 'core-team', '--scope=global', '--spec-file', spec, '--consume-spec', '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.equal(JSON.parse(add.stdout ?? '').ok, true);
    const file = path.join(home, '.sunshinex', 'teams', 'core-team', 'team.md');
    assert.ok(fs.existsSync(file));
    assert.ok(fs.readFileSync(file, 'utf8').includes('members: planner reviewer'));
    const list = run(home, ['list', '--scope=global', '--json']);
    const entries = JSON.parse(list.stdout ?? '').entries as Array<{ id: string }>;
    assert.ok(entries.some((e) => e.id === 'core-team'));
    const rm = run(home, ['remove', 'core-team', '--scope=global', '--json']);
    assert.equal(rm.status, 0);
    assert.equal(fs.existsSync(file), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('teams add 非 kebab id / lead 不在 members → INVALID exit 1', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamscli2-'));
  try {
    const r = run(home, ['add', 'Bad_Id', '--name=Bad', '--members=developer', '--scope=global', '--json']);
    assert.equal(r.status, 1);
    assert.equal(JSON.parse(r.stdout ?? '').code, 'INVALID');
    const r2 = run(home, ['add', 'ok-team', '--name=Ok', '--members=developer', '--lead=reviewer', '--scope=global', '--json']);
    assert.equal(r2.status, 1);
    assert.equal(JSON.parse(r2.stdout ?? '').code, 'INVALID');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/teams.test.js`
Expected: FAIL（未注册 teams）

- [ ] **Step 3: 实现**

`src/cli/commands/teams.ts` 关键实现：

```ts
import { listTeams, upsertTeam, removeTeam, setTeamEnabled } from '../../catalog/teams';
import { CatalogWriteError } from '../../catalog/io';
import { loadSpecFile } from './spec-file';
import { parseSubArgs } from './parse-sub-args';
import { emitError, emitJson } from './json-out';
import { t } from '../../i18n';

const SCHEMA = {
  value: ['scope', 'root', 'name', 'description', 'version', 'members', 'lead', 'body-file', 'spec-file'],
  bool: ['json', 'consume-spec', 'enabled'],
} as const;
const SPEC_KEYS = ['id', 'name', 'description', 'version', 'members', 'lead', 'body', 'enabled', 'scope', 'root'] as const;
const TEAMS_FLAG_KEYS = [...SCHEMA.value, ...SCHEMA.bool];

export async function runTeams(args: string[]): Promise<number> {
  // HEAD（子命令）从 args[0] 取；其余按 schema 解析
  const sub = args[0] ?? '';
  const p = parseSubArgs(args.slice(1), SCHEMA as never);
  const json = p.flags.json === true;
  if (p.bad) return emitError('INVALID_ARG', 'usage: sunshinex teams list|add|remove|enable|disable ...', json);
  const scope = p.flags.scope === 'project' ? 'project' : p.flags.scope === 'global' || p.flags.scope === undefined ? 'global' : null;
  if (scope === null) return emitError('INVALID_ARG', '--scope must be global|project', json);
  const root = scope === 'project' ? path.resolve(typeof p.flags.root === 'string' ? p.flags.root : process.cwd()) : null;
  const specFlag = typeof p.flags['spec-file'] === 'string' ? loadSpecFile(p.flags['spec-file'], p.flags['consume-spec'] === true, SPEC_KEYS) : undefined;
  if (specFlag !== undefined && !specFlag.ok) return emitError(specFlag.code, specFlag.error, json);
  try {
    if (sub === 'list') {
      const view = listTeams(root); // scope=global 时传 null 得全局视图；project 用合并视图再按 scope 过滤
      const entries = scope === 'global' ? view.entries.filter((e) => e.source === 'global') : view.entries;
      if (json) emitJson({ ok: true, entries, warnings: view.warnings }); else console.table(entries.map((e) => ({ id: e.id, name: e.name, scope: e.source, enabled: e.enabled })));
      return 0;
    }
    const id = p.positional[0];
    if (id === undefined || id.startsWith('--')) return emitError('INVALID_ARG', 'team id required', json);
    if (sub === 'add') {
      const spec = specFlag?.ok ? specFlag.spec : {};
      const membersRaw = spec['members'];
      const members = Array.isArray(membersRaw) ? membersRaw.map(String) : typeof p.flags.members === 'string' ? p.flags.members.split(',').map((s) => s.trim()).filter(Boolean) : [];
      const name = String(spec['name'] ?? p.flags.name ?? '').trim();
      const bodyFile = typeof p.flags['body-file'] === 'string' ? p.flags['body-file'] : undefined;
      const body = String(spec['body'] ?? (bodyFile !== undefined ? fs.readFileSync(path.resolve(bodyFile), 'utf8') : ''));
      upsertTeam(root, scope, id, {
        name,
        ...(typeof spec['description'] === 'string' || typeof p.flags.description === 'string' ? { description: String(spec['description'] ?? p.flags.description) } : {}),
        ...(typeof spec['version'] === 'string' || typeof p.flags.version === 'string' ? { version: String(spec['version'] ?? p.flags.version) } : {}),
        members,
        ...(typeof spec['lead'] === 'string' || typeof p.flags.lead === 'string' ? { lead: String(spec['lead'] ?? p.flags.lead) } : {}),
        ...(typeof spec['enabled'] === 'boolean' ? { enabled: spec['enabled'] } : {}),
        body,
      });
      if (json) emitJson({ ok: true, id, scope }); else console.log(t(`ok: team ${id} saved (${scope})`, `ok：团队 ${id} 已保存（${scope}）`));
      return 0;
    }
    if (sub === 'remove') { removeTeam(root, scope, id); return json ? (emitJson({ ok: true, id, scope }), 0) : (console.log(`ok: removed ${id}`), 0); }
    if (sub === 'enable' || sub === 'disable') { setTeamEnabled(root, scope, id, sub === 'enable'); return json ? (emitJson({ ok: true, id, scope, enabled: sub === 'enable' }), 0) : (console.log(`ok: ${sub}d ${id}`), 0); }
    return emitError('INVALID_ARG', 'unknown teams subcommand', json);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.type === 'COMMENTS' ? 'COMMENTS' : 'INVALID', e.message, json);
    throw e;
  }
}
export { TEAMS_FLAG_KEYS };
```

（需在文件顶部补 `import * as fs from 'node:fs'; import * as path from 'node:path';`；`listTeams` 返回字段以 `catalog/teams.ts` 现状为准：`entries[].source` 为 `'global'|'project'`。）`invoke.ts` COMMANDS 加 `teams` + usage；`headless.ts` 加 `case 'teams': return runTeams([...args.positional, ...backfillFlags(args.flags, TEAMS_FLAG_KEYS)]);`

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/teams.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/cli/commands/teams.ts src/cli/commands/teams.test.ts src/cli/invoke.ts src/cli/headless.ts
git commit -m "feat(cli): teams 命令族——列表/新增(spec)/删除/启停，catalog 单点校验"
```

---

## Task 10: `voice-models` CLI 命令族

**Files:**
- Create: `src/cli/commands/voice-models.ts`
- Test: `src/cli/commands/voice-models.test.ts`
- Modify: `src/cli/invoke.ts`、`src/cli/headless.ts`

**Interfaces:**
- `runVoiceModels(args: string[]): Promise<number>`
- 语法：`list [--scope --root --json]`；`add <name> --base-url=<u> --model=<m> [--mode=stream|batch] [--api-key=<k>] [--params-file=<json>] [--enabled] [--scope --root --json]` 或 `--spec-file`（`name,baseUrl,model,mode?,apiKey?,params?,enabled?,scope?,root?`）；`update <name> ...`；`remove|enable|disable <name>`；`test <name> [--json]`
- 单点：`listVoiceModels/upsertVoiceModel/removeVoiceModel/setVoiceModelEnabled`（`src/catalog/voice-models.ts`）；probe 复用既有 `probeVoiceModel`（`src/serve/voice-models-probe.ts`，无需复制）。

- [ ] **Step 1: 写失败测试** `src/cli/commands/voice-models.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, 'voice-models', ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
  });
}

test('voice-models add/list/enable/test(未找到)/remove', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-'));
  try {
    const add = run(home, ['add', 'whisper', '--base-url=https://api.example.test/v1', '--model=whisper-1', '--mode=batch', '--scope=global', '--json']);
    assert.equal(add.status, 0, add.stderr);
    const list = run(home, ['list', '--scope=global', '--json']);
    const entries = JSON.parse(list.stdout ?? '').entries as Array<{ name: string; baseUrl: string }>;
    assert.equal(entries.find((e) => e.name === 'whisper')?.baseUrl, 'https://api.example.test/v1');
    const missing = run(home, ['test', 'nope', '--json']);
    assert.equal(missing.status, 1);
    assert.equal(JSON.parse(missing.stdout ?? '').code, 'NOT_FOUND');
    const rm = run(home, ['remove', 'whisper', '--scope=global', '--json']);
    assert.equal(rm.status, 0);
    assert.equal((JSON.parse(run(home, ['list', '--scope=global', '--json']).stdout ?? '').entries as unknown[]).length, 0);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('voice-models add 缺 baseUrl/model → INVALID', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli2-'));
  try {
    const r = run(home, ['add', 'bad', '--base-url=https://x.test', '--scope=global', '--json']);
    assert.equal(r.status, 1);
    assert.equal(JSON.parse(r.stdout ?? '').code, 'INVALID');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL（未注册 voice-models）

- [ ] **Step 3: 实现**

`src/cli/commands/voice-models.ts`：

```ts
import * as fs from 'node:fs';
import * as path from 'node:path';
import { listVoiceModels, upsertVoiceModel, removeVoiceModel, setVoiceModelEnabled } from '../../catalog/voice-models';
import { CatalogWriteError } from '../../catalog/io';
import { probeVoiceModel } from '../../serve/voice-models-probe';
import type { VoiceModelPatch } from '../../catalog/voice-models';
import { loadSpecFile } from './spec-file';
import { parseSubArgs } from './parse-sub-args';
import { emitError, emitJson } from './json-out';
import { t } from '../../i18n';

const SCHEMA = {
  value: ['scope', 'root', 'base-url', 'model', 'mode', 'api-key', 'params-file', 'spec-file'],
  bool: ['json', 'consume-spec', 'enabled'],
} as const;
const SPEC_KEYS = ['name', 'baseUrl', 'model', 'mode', 'apiKey', 'params', 'enabled', 'scope', 'root'] as const;
export const VOICE_FLAG_KEYS = [...SCHEMA.value, ...SCHEMA.bool];

function patchFromFlags(flags: Record<string, string | boolean | string[]>): VoiceModelPatch {
  const p: VoiceModelPatch = {};
  if (typeof flags['base-url'] === 'string') p.baseUrl = flags['base-url'];
  if (typeof flags.model === 'string') p.model = flags.model;
  if (flags.mode === 'stream' || flags.mode === 'batch') p.mode = flags.mode;
  if (typeof flags['api-key'] === 'string') p.apiKey = flags['api-key'];
  if (typeof flags['params-file'] === 'string') p.params = JSON.parse(fs.readFileSync(path.resolve(flags['params-file']), 'utf8')) as Record<string, unknown>;
  if (flags.enabled === true) p.enabled = true;
  return p;
}

export async function runVoiceModels(args: string[]): Promise<number> {
  const sub = args[0] ?? '';
  const p = parseSubArgs(args.slice(1), SCHEMA as never);
  const json = p.flags.json === true;
  if (p.bad) return emitError('INVALID_ARG', 'usage: sunshinex voice-models list|add|update|remove|enable|disable|test ...', json);
  const scope = p.flags.scope === 'project' ? 'project' : p.flags.scope === 'global' || p.flags.scope === undefined ? 'global' : null;
  if (scope === null) return emitError('INVALID_ARG', '--scope must be global|project', json);
  const root = scope === 'project' ? path.resolve(typeof p.flags.root === 'string' ? p.flags.root : process.cwd()) : null;
  const spec = typeof p.flags['spec-file'] === 'string' ? loadSpecFile(p.flags['spec-file'], p.flags['consume-spec'] === true, SPEC_KEYS) : undefined;
  if (spec !== undefined && !spec.ok) return emitError(spec.code, spec.error, json);
  try {
    if (sub === 'list') {
      const view = listVoiceModels(root);
      if (json) emitJson({ ok: true, entries: view.entries.map(({ apiKey: _k, ...rest }) => rest), warnings: view.warnings });
      else console.table(view.entries.map((e) => ({ name: e.name, model: e.model, mode: e.mode, enabled: e.enabled, baseUrl: e.baseUrl })));
      return 0;
    }
    const name = p.positional[0];
    if (name === undefined || name.startsWith('--')) return emitError('INVALID_ARG', 'voice model name required', json);
    if (sub === 'add' || sub === 'update') {
      const specObj = spec?.ok ? spec.spec : {};
      const patch: VoiceModelPatch = {
        ...patchFromFlags(p.flags),
        ...(typeof specObj['baseUrl'] === 'string' ? { baseUrl: specObj['baseUrl'] } : {}),
        ...(typeof specObj['model'] === 'string' ? { model: specObj['model'] } : {}),
        ...(specObj['mode'] === 'stream' || specObj['mode'] === 'batch' ? { mode: specObj['mode'] } : {}),
        ...(typeof specObj['apiKey'] === 'string' ? { apiKey: specObj['apiKey'] } : {}),
        ...(specObj['params'] !== undefined && typeof specObj['params'] === 'object' && specObj['params'] !== null ? { params: specObj['params'] as VoiceModelPatch['params'] } : {}),
        ...(typeof specObj['enabled'] === 'boolean' ? { enabled: specObj['enabled'] } : {}),
      };
      upsertVoiceModel(root, scope, name, patch);
      if (json) emitJson({ ok: true, name, scope }); else console.log(t(`ok: voice model ${name} saved`, `ok：语音模型 ${name} 已保存`));
      return 0;
    }
    if (sub === 'remove') { removeVoiceModel(root, scope, name); return json ? (emitJson({ ok: true, name, scope }), 0) : (console.log(`ok: removed ${name}`), 0); }
    if (sub === 'enable' || sub === 'disable') { setVoiceModelEnabled(root, scope, name, sub === 'enable'); return json ? (emitJson({ ok: true, name, scope, enabled: sub === 'enable' }), 0) : 0; }
    if (sub === 'test') {
      const entry = listVoiceModels(null).entries.find((e) => e.name === name);
      if (entry === undefined) return emitError('NOT_FOUND', `voice model not found: ${name}`, json);
      const r = await probeVoiceModel({ baseUrl: entry.baseUrl, model: entry.model, mode: entry.mode, ...(entry.apiKey !== undefined ? { apiKey: entry.apiKey } : {}), ...(entry.params !== undefined ? { params: entry.params } : {}) });
      if (json) emitJson(r.ok ? { ok: true } : { ok: false, error: r.error ?? 'incompatible' }); else console.log(r.ok ? t('ok', '连接正常') : `failed: ${r.error ?? 'incompatible'}`);
      return 0;
    }
    return emitError('INVALID_ARG', 'unknown voice-models subcommand', json);
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.type === 'COMMENTS' ? 'COMMENTS' : 'INVALID', e.message, json);
    throw e;
  }
}
```

`invoke.ts`/`headless.ts` 注册同 Task 9（`voice-models` 命令名）。

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/cli/commands/voice-models.ts src/cli/commands/voice-models.test.ts src/cli/invoke.ts src/cli/headless.ts
git commit -m "feat(cli): voice-models 命令族——增删改查/启停/兼容探测"
```

---

## Task 11: `external-agents` CLI 命令族 + 探测共享

**Files:**
- Create: `src/config/external-agent-probe.ts`（从 `src/serve/config-handlers.external-agents.ts` 抽 `probeExternalAgent` 及其私有 helper）
- Modify: `src/serve/config-handlers.external-agents.ts`（import 共享 probe，行为不变）
- Create: `src/cli/commands/external-agents.ts`
- Test: `src/cli/commands/external-agents.test.ts`、现有 external-agents handler 测试全绿
- Modify: `src/cli/invoke.ts`、`src/cli/headless.ts`

**Interfaces:**
- `probeExternalAgent(entry: Pick<ExternalAgentSpec,'transport'|'command'|'args'|'probeArgs'>, sandbox: ToolBackend): Promise<ExternalAgentProbeResult>` 迁至 `src/config/external-agent-probe.ts`（原导出名保留）
- `runExternalAgents(args: string[]): Promise<number>`
- 语法：`list [--json]` → `{ok:true, entries, presets}`（`presets` 取 `EXTERNAL_AGENT_PRESETS` 的 `{key,name,command}` 列表）；`add <id> (--preset=<p> | --command=<cmd> [--name --description --arg=<a>... --env=K=V... --dialect --approval --login-hint --probe-arg=<a>...]) [--spec-file] [--json]`；`update <id> ...`；`remove|enable|disable <id>`；`test <id> [--json]`（调用 `probeExternalAgent(entry, new ProcessSandbox())`，输出 `{ok:true, status, detail?, version?}` — 诊断结果 exit 0，未找到 `NOT_FOUND` exit 1）

- [ ] **Step 1: 写失败测试** `src/cli/commands/external-agents.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, 'external-agents', ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
  });
}

test('external-agents list --json 含 7 个预置；add preset / custom + test / remove', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-'));
  try {
    const list0 = run(home, ['list', '--json']);
    assert.equal(list0.status, 0, list0.stderr);
    const j0 = JSON.parse(list0.stdout ?? '');
    assert.equal((j0.presets as unknown[]).length, 7);
    assert.equal(run(home, ['add', 'codex-demo', '--preset=codex', '--json']).status, 0);
    const node = JSON.stringify(process.execPath);
    const add = run(home, ['add', 'node-agent', `--command=${process.execPath}`, '--arg={prompt}', '--approval=deny', '--dialect=text', '--probe-arg=--version', '--json']);
    assert.equal(add.status, 0, add.stderr);
    const list = JSON.parse(run(home, ['list', '--json']).stdout ?? '');
    assert.ok((list.entries as Array<{ id: string }>).some((e) => e.id === 'node-agent'));
    const testRes = run(home, ['test', 'node-agent', '--json']);
    assert.equal(testRes.status, 0, testRes.stderr);
    assert.equal(JSON.parse(testRes.stdout ?? '').ok, true);
    assert.equal(run(home, ['remove', 'codex-demo', '--json']).status, 0);
    assert.equal(run(home, ['test', 'missing', '--json']).status, 1);
    void node;
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL（未注册 external-agents）

- [ ] **Step 3: 实现**

1. 把 `serve/config-handlers.external-agents.ts` 内 `probeExternalAgent`/`probeCliVersion`/`probeAcpHandshake` 及专有类型迁到 `src/config/external-agent-probe.ts`，原文件改 `import { probeExternalAgent } from '../../config/external-agent-probe'; export { probeExternalAgent };`（注意相对路径 `../config/...` 以 `src/serve` 为基准写为 `../config/external-agent-probe`）。
2. `src/cli/commands/external-agents.ts`：形态与 Task 10 相同（全局无 scope/root；`list` 用 `loadExternalAgents()` 返回 `entries` + `EXTERNAL_AGENT_PRESETS` 映射 `Object.entries(EXTERNAL_AGENT_PRESETS).map(([key, p]) => ({ key, name: p.name, command: p.command }))`；`add/update` 构建 `ExternalAgentPatch`，`--arg/--env/--probe-arg` 为 multi；`--env=K=V` 拆首个 `=`；`--preset` 走 `{preset}`；`--spec-file` 键 `id,preset,name,description,command,args,env,dialect,approval,loginHint,probeArgs`；调 `upsertExternalAgent/removeExternalAgent/setExternalAgentEnabled`；`test` 定位 `loadExternalAgents().entries` → `probeExternalAgent(entry, new ProcessSandbox())` → `{ok:true, status: result.status, ...detail/version}`）。
3. `invoke.ts`/`headless.ts` 注册 `external-agents`。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/external-agents.test.js dist/config/external-agents.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/config/external-agent-probe.ts src/serve/config-handlers.external-agents.ts src/cli/commands/external-agents.ts src/cli/commands/external-agents.test.ts src/cli/invoke.ts src/cli/headless.ts
git commit -m "feat(cli): external-agents 命令族——预设/自定义增删改查/启停/安装探测共享"
```

---

## Task 12: 扩展 `agents` / `mcp` 命令族（运行参数 + spec + JSON）

**Files:**
- Modify: `src/cli/commands/agents.ts`、`src/cli/commands/mcp.ts`、`src/cli/commands/catalog-common.ts`（词汇表扩展）
- Test: `src/cli/commands/agents.test.ts`（新增）、`src/cli/commands/mcp.test.ts`（追加用例）

**Interfaces:**
- agents flags 增 `model`、`effort`、`enabled`（bool）、`disabled`（bool）、`spec-file`、`consume-spec`；`add` spec 键 `id,name,description,memory,isolation,executor,model,effort,body,enabled,scope,root`；`add/remove/enable/disable` `--json` 输出 `{ok:true,id,scope}`；模型/effort 校验沿用 `catalog/agents`（upsertAgent 已支持 model/effort）。
- mcp flags 增 `header`（multi）、`disabled-tool`（multi）、`spec-file`、`consume-spec`；`add` spec 键 `name,scope,root,server`（`server={transport?,command?,args?,env?,url?,headers?,enabled?,disabledTools?}`）；`add/remove/enable/disable/test/approve/deny` `--json`。

- [ ] **Step 1: 写失败测试** `src/cli/commands/agents.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, 'agents', ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
  });
}

test('agents add 支持 model/effort + spec-file + json，落盘 agent.md 保留字段', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agentscli-'));
  try {
    const r = run(home, ['add', 'reviewer', '--name=Reviewer', '--description=Reviews code', '--model=deepseek-chat', '--effort=high', '--scope=global', '--json']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout ?? ''), { ok: true, id: 'reviewer', scope: 'global' });
    const md = fs.readFileSync(path.join(home, '.sunshinex', 'agents', 'reviewer', 'agent.md'), 'utf8');
    assert.ok(md.includes('model: deepseek-chat'));
    assert.ok(md.includes('effort: high'));
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'agent.json');
    fs.writeFileSync(spec, JSON.stringify({ id: 'writer', name: 'Writer', body: 'Write concise docs.' }));
    const r2 = run(home, ['add', 'writer', '--scope=global', '--spec-file', spec, '--consume-spec', '--json']);
    assert.equal(r2.status, 0, r2.stderr);
    assert.ok(fs.readFileSync(path.join(home, '.sunshinex', 'agents', 'writer', 'agent.md'), 'utf8').includes('Write concise docs.'));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

`mcp.test.ts` 追加：

```ts
test('mcp add --header/--disabled-tool + --json + spec-file 落盘含 headers/disabledTools', () => {
  const f = makeFixture('ext');
  try {
    const specDir = path.join(f.home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'mcp.json');
    fs.writeFileSync(spec, JSON.stringify({ name: 'remote', scope: 'global', server: { transport: 'http', url: 'https://mcp.example.test/v1', headers: { Authorization: 'Bearer x' }, disabledTools: ['danger'] } }));
    const r = runCli(f, ['add', 'remote', '--scope=global', '--spec-file', spec, '--consume-spec', '--json']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout ?? '').ok, true);
    const doc = JSON.parse(fs.readFileSync(path.join(f.home, '.sunshinex', 'mcp.json'), 'utf8')) as { mcpServers: Record<string, { url?: string; headers?: Record<string, string>; disabledTools?: string[] }> };
    assert.equal(doc.mcpServers['remote']?.url, 'https://mcp.example.test/v1');
    assert.deepEqual(doc.mcpServers['remote']?.headers, { Authorization: 'Bearer x' });
    assert.deepEqual(doc.mcpServers['remote']?.disabledTools, ['danger']);
  } finally { cleanup(f); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/agents.test.js dist/cli/commands/mcp.test.js`
Expected: FAIL（未知旗标/字段忽略）

- [ ] **Step 3: 实现**

- `catalog-common.ts` 词汇表：`AGENTS_FLAG_KEYS` 增 `model,effort,enabled,disabled,spec-file,consume-spec`；`MCP_FLAG_KEYS` 增 `header,disabled-tool,spec-file,consume-spec`。
- `agents.ts`：在 add 解析中：
  - 读 `spec-file` 时先 `loadSpecFile(..., ['id','name','description','memory','isolation','executor','model','effort','body','enabled','scope','root'])`，与旗标合并（旗标优先或互斥：spec 存在时禁止资源旗标，按 spec §2.2；保留公共 `--scope/--root/--json`）；
  - `model` 单行字符串透传 `AgentUpsertSpec.model`；`effort` 传 `AgentUpsertSpec.effort`（catalog 用 `parseEffort` 校验，非法 → `CatalogWriteError('INVALID')` → `--json` 输出 `{ok:false,code:'INVALID',...}` exit 1）；
  - `--enabled/--disabled` 二选一（同时出现 usage 错），写 `enabled`；
  - add/remove/enable/disable 若 `flags.json` 输出 `{ok:true,id,scope}`（错误走 `emitError`）；无 json 维持原人类文案/表格。
- `mcp.ts`：
  - spec-file 键 `['name','scope','root','server']`；`server` 对象直接作为 `McpServerEntry`（`upsertMcpServer` 已有形状）；`--header=K:V` 解析成 `headers[K]=V`；`--disabled-tool` 收集数组；
  - add 逻辑在两种输入后共用同一 `server` 对象；`--json` 成功 `{ok:true,name,scope}`；`test` `--json` 输出探针结果原样（含 `ok`/`tools`/`error`）；`approve/deny` `{ok:true,name,scope:'project',approval}`。
- 测试断言 `mcp.test.ts` 既有表格/人类文案用例保持通过。

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS（agents 新用例 + mcp 新旧全部）

- [ ] **Step 5: 提交**

```bash
git add src/cli/commands/agents.ts src/cli/commands/mcp.ts src/cli/commands/catalog-common.ts src/cli/commands/agents.test.ts src/cli/commands/mcp.test.ts
git commit -m "feat(cli): agents/mcp 扩展——模型/强度参数、headers/disabledTools、spec-file 与 JSON 输出"
```

---

## Task 13: `plugins install` + CLI JSON + `skills remove` 分发修复

**Files:**
- Modify: `src/catalog/plugins.ts`（`installPluginFromDir`）、`src/cli/commands/plugins.ts`、`src/cli/commands/skills.ts`、`src/cli/headless.ts`
- Test: `src/catalog/plugins.install.test.ts`、`src/cli/commands/plugins.test.ts`（追加）、`src/cli/commands/skills-install.test.ts`（追加 remove 用例）

**Interfaces:**
- `installPluginFromDir(sourceDir: string, opts: { asId?: string; force?: boolean }): { id: string; version: string; targetDir: string }`
  - 校验 `parsePluginManifest(abs)`：`manifest===null || errors.length>0` → `CatalogWriteError('INVALID', errors.join('; '))`
  - `id = opts.asId ?? manifest.id`；`asId` 必须等于 `manifest.id`；kebab 校验；拒绝 `sunshinex`/`browser-use`/`computer-use`；目标已存在且非 `--force` → `CatalogWriteError('INVALID', 'plugin already installed: ...')`
  - 拷贝到临时目录再用 `randomUuid()` 后缀重命名（原子替换）；`notifyCatalogWrite('plugins','global',null)`
- CLI `plugins install <local-dir> [--as <id>] [--force] [--json]`；`validate <dir> [--json]` → `{ok:errors.length===0, errors, warnings}`（仍 exit 1 on errors）；`list/enable/disable` 增 `--json`（list `{ok:true,plugins,warnings}`；enable/disable `{ok:true,id,scope,enabled}`）
- `skills` 分发：`headless.ts` 的 `case 'skills'` 改为 `list`/`remove` 均走 `dispatchCatalogCommand(args, SKILLS_FLAG_KEYS, runSkillsCommand)`，`install` 走 `runSkillsInstall(args)`。

- [ ] **Step 1: 写失败测试** `src/cli/commands/plugins.test.ts` 追加 + `src/catalog/plugins.install.test.ts`

```ts
// plugins.test.ts 追加（沿用文件内 runPlugins/子进程夹具风格；若该文件无 spawn 夹具，用如下独立 spawn）
test('plugins install 本地目录校验安装 + enable --json；validate --json', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'plugcli-'));
  try {
    const src = path.join(home, 'src-plugin'); fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'plugin.json'), JSON.stringify({ manifestVersion: 1, id: 'echo-tool', name: 'Echo', version: '0.1.0', description: 'Echo', defaultEnabled: false }));
    fs.writeFileSync(path.join(src, 'server.js'), '// noop\n');
    const env = { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' };
    const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
    const val = spawnSync(process.execPath, [CLI, 'plugins', 'validate', src, '--json'], { encoding: 'utf8', env });
    assert.equal(val.status, 0, val.stderr);
    assert.equal(JSON.parse(val.stdout ?? '').ok, true);
    const ins = spawnSync(process.execPath, [CLI, 'plugins', 'install', src, '--json'], { encoding: 'utf8', env });
    assert.equal(ins.status, 0, ins.stderr);
    assert.equal(fs.existsSync(path.join(home, '.sunshinex', 'plugins', 'echo-tool', 'plugin.json')), true);
    const en = spawnSync(process.execPath, [CLI, 'plugins', 'enable', 'echo-tool', '--scope=global', '--json'], { encoding: 'utf8', env });
    assert.equal(en.status, 0, en.stderr);
    assert.equal(JSON.parse(en.stdout ?? '').ok, true);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

`src/cli/commands/skills-install.test.ts` 追加（若该文件为函数级测试，可加端到端 spawn 用例）：

```ts
test('skills remove <plugin-id> 经 CLI 分发可删用户插件', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skillsrm-'));
  try {
    const dir = path.join(home, '.sunshinex', 'plugins', 'demo-pack');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ manifestVersion: 1, id: 'demo-pack', name: 'Demo', version: '0.0.1', description: 'Demo' }));
    const env = { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' };
    const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
    const r = spawnSync(process.execPath, [CLI, 'skills', 'remove', 'demo-pack'], { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(dir), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/plugins.test.js dist/cli/commands/skills-install.test.js`
Expected: FAIL（install 未实现；remove 被分流到 install usage）

- [ ] **Step 3: 实现**

`src/catalog/plugins.ts` 增：

```ts
import * as fs from 'node:fs';
import * as path from 'node:path';
import { userConfigDir } from '../config/env';
import { parsePluginManifest } from '../config/plugins';
import { randomUuid } from '../ids';

const RESERVED_PLUGIN_IDS = new Set(['sunshinex', 'browser-use', 'computer-use']);
export function installPluginFromDir(sourceDir: string, opts: { asId?: string; force?: boolean } = {}): { id: string; version: string; targetDir: string } {
  const abs = path.resolve(sourceDir);
  const parsed = parsePluginManifest(abs);
  if (parsed.manifest === null || parsed.errors.length > 0) {
    throw new CatalogWriteError('INVALID', parsed.errors.join('; ') || `invalid plugin: ${abs}`);
  }
  const manifest = parsed.manifest;
  const id = (opts.asId ?? manifest.id).trim();
  if (id !== manifest.id) throw new CatalogWriteError('INVALID', `--as ${id} does not match manifest id ${manifest.id}`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new CatalogWriteError('INVALID', `invalid plugin id: ${id}`);
  if (RESERVED_PLUGIN_IDS.has(id)) throw new CatalogWriteError('INVALID', `reserved built-in plugin id: ${id}`);
  const target = path.join(userConfigDir(), 'plugins', id);
  if (fs.existsSync(target) && opts.force !== true) throw new CatalogWriteError('INVALID', `plugin already installed: ${id} (use --force)`);
  const tmp = `${target}.installing-${randomUuid()}`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    fs.cpSync(abs, tmp, { recursive: true });
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(tmp, target);
  } catch (e) {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  notifyCatalogWrite('plugins', 'global', null);
  return { id, version: manifest.version, targetDir: target };
}
```

（`catalog/plugins.ts` 文件头已有 import 合并；`parsePluginManifest` 导出于 `config/plugins.ts`；`CatalogWriteError` 已从 `./io` 引入。）

`plugins.ts` CLI：`install` 子命令解析 `--as`/`--force`/`--json`/`--consume-spec` 不适用；`validate --json` 输出 `{ok: errors.length===0, errors, warnings}`；`list/enable/disable --json` 按 Interfaces；`runPlugins` 返回值仍是 exit code。
`src/cli/headless.ts` `skills` case：

```ts
case 'skills': {
  const sub = args.positional[0];
  if (sub === 'list' || sub === 'remove') return dispatchCatalogCommand(args, SKILLS_FLAG_KEYS, runSkillsCommand);
  return runSkillsInstall(args);
}
```

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS（插件 CLI 全量 + skills remove）

- [ ] **Step 5: 提交**

```bash
git add src/catalog/plugins.ts src/cli/commands/plugins.ts src/cli/commands/plugins.test.ts src/cli/commands/skills-install.test.ts src/cli/headless.ts
git commit -m "feat(cli): plugins install 本地包安装与 JSON 输出；修复 skills remove 命令分发"
```

---

## Task 14: 扩展 `providers` 命令族 + model-test 共享

**Files:**
- Create: `src/config/provider-model-test.ts`（从 `src/serve/config-handlers.providers.ts` 抽 `testProviderModel` 核心逻辑）
- Modify: `src/serve/config-handlers.providers.ts`（handler 调共享函数）
- Modify: `src/cli/commands/providers.ts`、`src/cli/commands/catalog-common.ts`
- Test: `src/cli/commands/providers.test.ts`（追加）、现有 `config-handlers.model-test.test.ts` 全绿

**Interfaces:**
- `testProviderModel(opts: { name: string; model: string; provider: ParsedProviderEntry; fetchImpl?: typeof fetch }): Promise<ProviderModelTestResult>`（沿用 handler 现有结果形状 `{ok:true,contextWindow?,image}|{{ok:false,stage,error}}`；签名可按现有内部函数微调，但 serve handler 与 CLI 必须共用同一函数）
- providers CLI 扩展：`add/set` 增 `--api-key=<key>`、`--spec-file`（`name,scope,root,baseUrl,enabled,contextWindow,reasoningEffort,supportsImages,models,apiKey`）；`model add <provider> <model>` 增 `--display-name --context-window --max-output-tokens --supports-images --supports-video --reasoning-effort --tier --params-file`；新增 `model test <provider> <model> [--json]`；`add/set/remove/key/test/model ...` 成功 `--json` 输出 `{ok:true,...}`（`key` 交互模式不变；skills 用 `--api-key` 或 spec-file）。
- 所有 `--json` 成功/失败信封与退出码沿用 Task 2；`providers test` 诊断型 `{ok:false}` HTTP/探针失败仍 exit 0（现有行为保持）。

- [ ] **Step 1: 写失败测试** `src/cli/commands/providers.test.ts` 追加

```ts
test('providers add --api-key --spec-file + model add 完整字段 + model test 未知模型/未知源', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'provcli-'));
  try {
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'provider.json');
    fs.writeFileSync(spec, JSON.stringify({
      name: 'demo', baseUrl: 'https://api.example.test/v1', apiKey: 'sk-secret',
      models: [{ model: 'demo-mini', displayName: 'Demo Mini', contextWindow: 128000, maxOutputTokens: 8192, supportsImages: true, tier: 'small', reasoningEffort: 'high' }],
    }));
    const env = { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' };
    const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
    const add = spawnSync(process.execPath, [CLI, 'providers', 'add', 'demo', '--scope=global', '--spec-file', spec, '--consume-spec', '--json'], { encoding: 'utf8', env });
    assert.equal(add.status, 0, add.stderr);
    assert.equal(JSON.parse(add.stdout ?? '').ok, true);
    const doc = JSON.parse(fs.readFileSync(path.join(home, '.sunshinex', 'settings.json'), 'utf8')) as { providers: Array<{ name: string; apiKey?: string; models: Array<Record<string, unknown>> }> };
    assert.equal(doc.providers[0]?.apiKey, 'sk-secret');
    assert.deepEqual(doc.providers[0]?.models[0], { model: 'demo-mini', displayName: 'Demo Mini', contextWindow: 128000, maxOutputTokens: 8192, supportsImages: true, reasoningEffort: 'high', tier: 'small' });
    const mt = spawnSync(process.execPath, [CLI, 'providers', 'model', 'test', 'demo', 'missing-model', '--json'], { encoding: 'utf8', env });
    assert.equal(mt.status, 1);
    const j = JSON.parse(mt.stdout ?? '');
    assert.equal(j.ok, false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/providers.test.js`
Expected: FAIL（spec-file/字段未实现）

- [ ] **Step 3: 实现**

1. 抽取 `testProviderModel`：把 `src/serve/config-handlers.providers.ts` 中 `handleProvidersModelTest` 的配置校验、最小 chat 请求与可选图片测试主体迁入 `src/config/provider-model-test.ts`；handler 改为读 body→定位 provider/model→调用共享函数→`io.send(200, result)`；结果形状与现有 `config-handlers.model-test.test.ts` 完全一致（该测试不改只转绿）。
2. `catalog-common.ts` `PROVIDERS_FLAG_KEYS` 增 `api-key,spec-file,consume-spec,display-name,max-output-tokens,supports-video,params-file`。
3. `providers.ts`：
   - add/set 解析 `--api-key`（add 时直接插 `models` 模型? `upsertProvider` patch 后调 `setProviderApiKey(root, scope, name, key)`）；spec-file 键 `['name','scope','root','baseUrl','enabled','contextWindow','reasoningEffort','supportsImages','models','apiKey']`；把 `models` 数组按 `ProviderModelInput` 校验透传（`upsertProvider` 会严格校验）；
   - `model add` 增加新旗标装配 `ProviderModelInput`（`--params-file` 读 JSON）；`model test <provider> <model>` 定位 `listProviders(root).providers.find(name)`，若源/模型不存在 → `emitError('NOT_FOUND', ...)` exit 1（JSON 错误信封）；否则调用 `testProviderModel` 输出其结果（`{ok:false}` 时 exit 0 诊断语义，`{ok:true}` 时 `{ok:true, contextWindow?, image?}`）；
   - 所有变更命令 `--json` 成功输出 `{ok:true,...}`；错误 `CatalogWriteError` 映射 `COMMENTS`/`INVALID`。
   - 不改变 `key` 交互命令与既有 `list --json` 形状 `{providers,choices}`。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/providers.test.js dist/serve/config-handlers.model-test.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/config/provider-model-test.ts src/serve/config-handlers.providers.ts src/cli/commands/providers.ts src/cli/commands/catalog-common.ts src/cli/commands/providers.test.ts
git commit -m "feat(cli): providers 扩展——api-key/model 完整字段/spec-file/model test；共享 model-test 逻辑"
```

## Task 15: daemon HTTP 客户端

**Files:**
- Create: `src/cli/daemon-client.ts`
- Test: `src/cli/daemon-client.test.ts`

**Interfaces:**
- `class DaemonClientError extends Error { constructor(readonly code: string, message: string) }`
- `daemonRequest(method: string, path: string, body?: unknown, opts?: { timeoutMs?: number }): Promise<{ status: number; body: unknown }>`
  - 读 `readDaemonDiscovery()`；缺席或 `!isDaemonPidAlive(pid)` → 抛 `NO_DAEMON`（消息 `No running Sunshinex app daemon found. Open the desktop app or run "sunshinex serve".`）
  - `fetch('http://127.0.0.1:<port>' + path, { method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs ?? 30_000) })`
  - 网络错误/超时 → `DAEMON_UNREACHABLE`；HTTP 响应包裹返回 `{status, body: parsedJsonOrText}`
- `expectOk(res: {status:number; body:unknown}): unknown` — 非 2xx 抛 `DaemonClientError('HTTP_ERROR', errorMessage(res.body))`（优先 body.error，其次 `HTTP <status>`）

- [ ] **Step 1: 写失败测试** `src/cli/daemon-client.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { DaemonClientError, daemonRequest, expectOk } from './daemon-client';
import { writeDaemonDiscovery } from '../config/daemon-discovery';

async function withDiscovery(port: number | undefined, fn: (cfg: string) => Promise<void>): Promise<void> {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'dclient-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    if (port !== undefined) writeDaemonDiscovery({ port, token: 'tok', pid: process.pid, source: 'serve', startedAt: 1 });
    await fn(cfg);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
}

test('daemonRequest 带 Bearer、序列化 JSON，expectOk 解析/错误', async () => {
  const seen: { method?: string; url?: string; auth?: string; body?: string } = {};
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      seen.method = req.method; seen.url = req.url; seen.auth = req.headers.authorization; seen.body = raw;
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    await withDiscovery(port, async () => {
      const r = await daemonRequest('POST', '/settings/channels', { channels: [] });
      expectOk(r);
      assert.equal(seen.method, 'POST');
      assert.equal(seen.url, '/settings/channels');
      assert.equal(seen.auth, 'Bearer tok');
      assert.equal(seen.body, '{"channels":[]}');
    });
  } finally { await new Promise<void>((r) => server.close(() => r())); }
});

test('无发现档 → NO_DAEMON；端口不可达 → DAEMON_UNREACHABLE；非 2xx → HTTP_ERROR', async () => {
  await withDiscovery(undefined, async () => {
    await assert.rejects(() => daemonRequest('GET', '/models'), (e: unknown) => e instanceof DaemonClientError && e.code === 'NO_DAEMON');
  });
  const server = http.createServer((_req, res) => { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"nope"}'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    await withDiscovery(port, async () => {
      const r = await daemonRequest('GET', '/x');
      assert.throws(() => expectOk(r), (e: unknown) => e instanceof DaemonClientError && e.code === 'HTTP_ERROR' && e.message.includes('nope'));
    });
  } finally { await new Promise<void>((r) => server.close(() => r())); }
  await withDiscovery(1, async () => {
    await assert.rejects(() => daemonRequest('GET', '/healthz', undefined, { timeoutMs: 500 }), (e: unknown) => e instanceof DaemonClientError && e.code === 'DAEMON_UNREACHABLE');
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/daemon-client.test.js`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `src/cli/daemon-client.ts`

```ts
import { isDaemonPidAlive, readDaemonDiscovery } from '../config/daemon-discovery';

export class DaemonClientError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'DaemonClientError'; }
}
export interface DaemonResponse { status: number; body: unknown }
export async function daemonRequest(method: string, path: string, body?: unknown, opts: { timeoutMs?: number } = {}): Promise<DaemonResponse> {
  const d = readDaemonDiscovery();
  if (d === undefined || !isDaemonPidAlive(d.pid)) throw new DaemonClientError('NO_DAEMON', 'No running Sunshinex app daemon found. Open the desktop app or run "sunshinex serve".');
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${d.port}${path}`, {
      method,
      headers: {
        ...(d.token !== undefined ? { authorization: `Bearer ${d.token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  } catch (e) {
    throw new DaemonClientError('DAEMON_UNREACHABLE', `Sunshinex daemon unreachable at 127.0.0.1:${d.port}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const text = await res.text();
  let parsed: unknown;
  try { parsed = text === '' ? {} : JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
export function expectOk(res: DaemonResponse): unknown {
  if (res.status >= 200 && res.status < 300) return res.body;
  const obj = res.body;
  const msg = obj !== null && typeof obj === 'object' && typeof (obj as { error?: unknown }).error === 'string'
    ? (obj as { error: string }).error
    : `HTTP ${res.status}`;
  throw new DaemonClientError('HTTP_ERROR', msg);
}
```

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS（3 例）

- [ ] **Step 5: 提交**

```bash
git add src/cli/daemon-client.ts src/cli/daemon-client.test.ts
git commit -m "feat(cli): daemon HTTP 客户端——发现档读取/Bearer/错误码归一"
```

---

## Task 16: 共享通道校验 + `channels` CLI（含飞书 quick-create 两段式）

**Files:**
- Modify: `src/config/channels-schema.ts`（`channelIdentityKey`）
- Create: `src/cli/commands/channels.ts`
- Test: `src/config/channels-schema.identity.test.ts`、`src/cli/commands/channels.test.ts`
- Modify: `src/cli/invoke.ts`、`src/cli/headless.ts`、`gui/src/settings/ChannelsPane.tsx`（改用共享身份函数，若现有实现为内联）

**Interfaces:**
- `channelIdentityKey(c: Pick<ChannelConfig, 'platform' | 'secret' | 'ident'>): string`
  - feishu → `feishu:${ident?.appId ?? ''}`；telegram → `telegram:${secret ?? ''}`；其余 → `${platform}:${secret ?? ''}:${JSON.stringify(ident ?? {})}`
- `runChannels(args: string[]): Promise<number>`
- 语法照 spec §2.4.3 + `quick-create begin [--spec-file] / finish <deviceCode> [--spec-file | flags] [--timeout=<sec>] [--interval=<sec>]`。
- 所有命令经 `daemonRequest`；`DaemonClientError` → `emitError(e.code, e.message, json)`；诊断型 `test`/`permissions` 响应 `{ok:false}` 时仍 exit 0（原样输出 JSON）。

- [ ] **Step 1: 写失败测试** `src/cli/commands/channels.test.ts`（假 daemon HTTP + 临时 discovery 文件）

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function env(home: string) {
  return { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' };
}
```

测试用 `http.createServer` 假 daemon（监听 `127.0.0.1:0`），写 `daemon.json`（`writeDaemonDiscovery` 的等价 JSON 或直接 `fs.writeFileSync(path.join(home,'.sunshinex','daemon.json'), JSON.stringify({version:1,port,pid:process.pid,source:'serve',startedAt:1}))`），记录请求路由与 body，按测试分支响应；用 `spawnSync(process.execPath,[CLI,'channels',...args],{encoding:'utf8',env:env(home)})` 驱动（假 server 在父进程，`spawnSync` 阻塞但 server 在另一线程事件循环？**注意**：`spawnSync` 会阻塞 Node 事件循环导致同进程假 server 无法响应！→ 必须用 `child_process.spawn` 异步收集 + `await` 或假 server 放独立子进程；本测试用 `spawn` + Promise 封装 `runAsync`。）测试实现固定用如下 helper：

```ts
import { spawn } from 'node:child_process';
function runAsync(home: string, args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: env(home) });
    let stdout = '', stderr = '';
    p.stdout.on('data', (c) => { stdout += c; });
    p.stderr.on('data', (c) => { stderr += c; });
    p.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}
```

用例：
1. `channels add --platform=telegram --secret=tok --name=TG --root=auto --json`：假 server 处理 `GET /settings/channels` 返回 `{channels:[]}`、`PUT /settings/channels` 断言 body 含新条目并返回 `{ok:true}`；断言 exit 0、JSON `{ok:true,id:telegram_*,platform:'telegram'}`、条目缺省 `mode:'read-only', allow.kind:'first-user'`。
2. 重复身份：假 server GET 返回已有 telegram `secret:'tok'`；add 同 secret → exit 1、`CONFLICT`。
3. `channels quick-create begin --spec-file <spec>`：假 server `POST /channels/quick-create/begin` 返回 `{deviceCode:'dc', userCode:'UC', verifyUrl:'https://open.feishu.cn/x', expiresInSeconds:300, intervalSeconds:1}`；断言 stdout JSON 含 verifyUrl/deviceCode，且未 PUT。
4. `channels quick-create finish dc --spec-file <spec> --timeout=10 --interval=1 --json`：假 server poll 第一次 `{state:'pending'}` 第二次 `{state:'success',appId:'cli_x',appSecret:'sec'}`，PUT 断言 `ident.appId==='cli_x'`/`secret==='sec'`，`POST /channels/:id/test` 返回 `{ok:true,botId:'Demo Bot'}`（name 留空时触发第二次 PUT 回填 name）；断言最终 JSON 不含 `appSecret`、`name==='Demo Bot'`、exit 0。
5. `finish` denied → exit 1、`QUICK_CREATE_DENIED`。

（断言按上述五点逐一写入：`add` 请求体/缺省值、重复身份 `CONFLICT`、`begin` 透传链接与不落表、`finish` 轮询+凭证落表+`botId` 回填+stdout 不含 `appSecret`、`denied` 错误码；子进程统一使用 `spawn` 异步收集 stdout/stderr。）

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL（未注册 channels）

- [ ] **Step 3: 实现**

1. `src/config/channels-schema.ts` 增：

```ts
export function channelIdentityKey(c: Pick<ChannelConfig, 'platform' | 'secret' | 'ident'>): string {
  if (c.platform === 'feishu') return `feishu:${c.ident?.['appId'] ?? ''}`;
  if (c.platform === 'telegram') return `telegram:${c.secret ?? ''}`;
  return `${c.platform}:${c.secret ?? ''}:${JSON.stringify(c.ident ?? {})}`;
}
```

   并把 `ChannelsPane.tsx`/`channel-drafts.ts` 中重复身份查重改为调用该函数（若已是独立函数则改为导出后复用，行为不变，GUI 测试保持绿）。
2. `src/cli/commands/channels.ts` 关键结构（完整实现按此骨架补齐各分支）：

```ts
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { channelIdentityKey, parseChannelsKey } from '../../config/channels-schema';
import type { ChannelConfig } from '../../config/channels-schema';
import { newId } from '../../ids';
import { daemonRequest, expectOk } from '../daemon-client';
import { loadSpecFile } from './spec-file';
import { parseSubArgs } from './parse-sub-args';
import { emitError, emitJson } from './json-out';

const SCHEMA = {
  value: ['platform', 'name', 'secret', 'app-id', 'root', 'mode', 'model', 'effort', 'allow', 'session-kind', 'charter-file', 'commands', 'timeout', 'interval', 'spec-file'],
  multi: ['allow-user-id', 'allow-chat-id'],
  bool: ['json', 'consume-spec'],
} as const;
const SPEC_KEYS = ['id', 'name', 'secret', 'appId', 'root', 'mode', 'model', 'effort', 'allow', 'sessionKind', 'charter', 'commands', 'platform'] as const;
export const CHANNELS_FLAG_KEYS = [...SCHEMA.value, ...SCHEMA.multi, ...SCHEMA.bool];

async function readChannels(): Promise<ChannelConfig[]> {
  const body = expectOk(await daemonRequest('GET', '/settings/channels')) as { channels?: ChannelConfig[] };
  return body.channels ?? [];
}
async function writeChannels(channels: ChannelConfig[]): Promise<void> {
  expectOk(await daemonRequest('PUT', '/settings/channels', { channels }));
}
function candidateFrom(flags: Record<string, unknown>, specObj: Record<string, unknown>, platformDefault: string): ChannelConfig {
  const platform = String(specObj['platform'] ?? flags['platform'] ?? platformDefault) as ChannelConfig['platform'];
  const allowKind = (specObj['allow'] ?? flags.allow ?? 'first-user') as 'first-user' | 'list' | 'all';
  const userIds = Array.isArray(flags['allow-user-id']) ? flags['allow-user-id'] as string[] : [];
  const chatIds = Array.isArray(flags['allow-chat-id']) ? flags['allow-chat-id'] as string[] : [];
  const mode = (specObj['mode'] ?? flags.mode ?? 'read-only') as ChannelConfig['mode'];
  const commands = typeof specObj['commands'] === 'string' ? String(specObj['commands']).split(',') : Array.isArray(specObj['commands']) ? specObj['commands'] as string[] : typeof flags.commands === 'string' ? flags.commands.split(',') : undefined;
  return {
    id: typeof specObj['id'] === 'string' ? specObj['id'] : newId(platform),
    platform,
    enabled: true,
    ...(typeof specObj['name'] === 'string' || typeof flags.name === 'string' ? { name: String(specObj['name'] ?? flags.name) } : {}),
    ...(typeof specObj['secret'] === 'string' || typeof flags.secret === 'string' ? { secret: String(specObj['secret'] ?? flags.secret) } : {}),
    root: String(specObj['root'] ?? flags.root ?? 'auto'),
    mode,
    ...(typeof specObj['model'] === 'string' || typeof flags.model === 'string' ? { model: String(specObj['model'] ?? flags.model) } : {}),
    ...(typeof specObj['effort'] === 'string' || typeof flags.effort === 'string' ? { effort: String(specObj['effort'] ?? flags.effort) } : {}),
    ...(platform === 'feishu' && (specObj['appId'] !== undefined || flags['app-id'] !== undefined) ? { ident: { appId: String(specObj['appId'] ?? flags['app-id']) } } : {}),
    ...(specObj['sessionKind'] === 'sunx' || flags['session-kind'] === 'sunx' ? { sessionKind: 'sunx' as const } : {}),
    ...(typeof specObj['charter'] === 'string' ? { charter: specObj['charter'] } : {}),
    ...(commands !== undefined ? { commands } : {}),
    allow: { kind: allowKind, ...(userIds.length > 0 ? { userIds } : {}), ...(chatIds.length > 0 ? { chatIds } : {}) },
  };
}
function validateChannels(channels: ChannelConfig[]): string | undefined {
  const { warnings } = parseChannelsKey(channels);
  return warnings.length > 0 ? warnings.join('; ') : undefined;
}
```

   `runChannels` 按子命令：
   - `list` → GET channels → `--json` `{ok:true,entries}`，否则表格。
   - `add` → 读 spec/旗标构造 candidate（`--charter-file` 读本机文件填 `charter`）；`validateChannels([...existing, candidate])` 有 warnings → `INVALID`；查 `existing.some(c => channelIdentityKey(c) === channelIdentityKey(candidate))` → `CONFLICT`；`writeChannels([...existing, candidate])`；`--json` `{ok:true,id,platform,name?}`。
   - `update <id>` → 读 channels，定位 id（缺 → `NOT_FOUND`）；用 candidate 的字段覆盖（不动 id/身份；若 change secret/platform 走查重排除自身）；validate→write→`{ok:true,id}`。
   - `remove <id>` → `expectOk(await daemonRequest('DELETE', `/channels/${encodeURIComponent(id)}`))` → `{ok:true,id}`。
   - `test <id>` → `POST /channels/:id/test`（`expectOk` 只在 HTTP 非 2xx 抛，200 `{ok:false}` 原样输出、exit 0）→ `--json` 输出结果。
   - `permissions <id>` → `GET /channels/:id/permissions` → JSON 原样。
   - `quick-create begin`：如带 spec-file 先 `candidateFrom(flags, spec, 'feishu')` 用 `parseChannelsKey` 校验（缺凭证可补 `secret:'x', ident:{appId:'x'}` 占位校验其余字段），不 consume；`expectOk(await daemonRequest('POST', '/channels/quick-create/begin'))` → `{ok:true, ...resp}`（原样含 verifyUrl/deviceCode/userCode/expiresInSeconds/intervalSeconds）。
   - `quick-create finish <deviceCode>`：先 validate 无凭证 candidate（同上）并与 existing 做非凭证字段不查身份（appId 未知）；`poll` 循环（`--interval` 缺省 2s，`--timeout` 缺省 300s 钳制 30–600）：`daemonRequest('POST','/channels/quick-create/poll',{deviceCode})`；`pending` 继续；`success` → 取 appId/appSecret 填 `ident.appId`/`secret`，再查重（同 identity → `CONFLICT`），`writeChannels`，再 `POST /channels/:id/test`（best effort：失败不撤销，返回 `{test}`）；若 `name` 为空且 test `{ok:true,botId}` → 重新 GET+PUT 写入 name（与 GUI 同款）；返回 `{ok:true,id,name,platform:'feishu',appId,test}`（不包含 appSecret）；`denied`/`expired`/`error`/超时分别 `QUICK_CREATE_DENIED|QUICK_CREATE_EXPIRED|QUICK_CREATE_ERROR|QUICK_CREATE_TIMEOUT` exit 1。
   - 所有 `--json` 错误统一 `emitError`；捕获 `DaemonClientError`。

3. `invoke.ts`/`headless.ts` 注册 `channels`。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/channels.test.js dist/config/channels-schema.identity.test.js`
Expected: PASS（新增用例全绿；GUI ChannelsPane 测试后续任务/本任务后 `pnpm --dir gui test` 抽查 ChannelsPane 仍绿）

- [ ] **Step 5: 提交**

```bash
git add src/config/channels-schema.ts src/cli/commands/channels.ts src/cli/commands/channels.test.ts src/config/channels-schema.identity.test.ts src/cli/invoke.ts src/cli/headless.ts gui/src/settings/ChannelsPane.tsx
git commit -m "feat(cli): channels 命令族——手动增改删/测试/权限与飞书 quick-create begin/finish"
```

---

## Task 17: `expose` CLI + token 提取共享

**Files:**
- Create: `src/config/expose-input.ts`
- Test: `src/config/expose-input.test.ts`
- Create: `src/cli/commands/expose.ts`
- Test: `src/cli/commands/expose.test.ts`
- Modify: `gui/src/components/mobile-expose/MobileExposeDialog.tsx`（改用 `extractTunnelToken`）、`src/cli/invoke.ts`、`src/cli/headless.ts`

**Interfaces:**
- `extractTunnelToken(raw: string): string` — trim 后用 `/eyJ[A-Za-z0-9_-]{20,}/` 提取首个匹配，否则返回 trim 后原串
- `runExpose(args: string[]): Promise<number>`
- 语法：`status`；`config --host=<domain> --token=<token|整条安装命令>` / `config --clear`；`enable [--start]`；`disable`；`start`；`stop`；`refresh`（全部 `--json`）。

- [ ] **Step 1: 写失败测试**

`src/config/expose-input.test.ts`：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractTunnelToken } from './expose-input';

test('extractTunnelToken 提取整条安装命令中的 eyJ token / 原样保留裸 token', () => {
  const raw = 'cloudflared-windows-amd64.exe service install eyJhIjoiNDE3In0_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  assert.equal(extractTunnelToken(raw), 'eyJhIjoiNDE3In0_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  assert.equal(extractTunnelToken('  shorttoken  '), 'shorttoken');
});
```

`src/cli/commands/expose.test.ts`：假 daemon HTTP（按 Task 16 的 `spawn` 异步模式）覆盖：`config --host ... --token <整条命令>` → 断言 POST `/expose/config` body `{host:'agent.example.com', token:'eyJ...'}`；`enable --start` → 断言按序 POST `/expose/config {enabled:true}` + `/expose/enable`；`status --json` 输出不含任何 token 字段（即使 daemon 返回 token）。

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL

- [ ] **Step 3: 实现**

`src/config/expose-input.ts`：

```ts
export function extractTunnelToken(raw: string): string {
  const trimmed = raw.trim();
  const m = /eyJ[A-Za-z0-9_-]{20,}/.exec(trimmed);
  return m !== null ? m[0] : trimmed;
}
```

`gui/src/components/mobile-expose/MobileExposeDialog.tsx`：`import { extractTunnelToken } from '../../../../src/config/expose-input';`，`saveCustom` 内删掉本地正则改用 `const token = extractTunnelToken(rawToken);`。

`src/cli/commands/expose.ts`：
- `status` → `GET /expose/status` → 构造安全输出：`{ok:true, status: body.snapshot?.status, url: body.snapshot?.url, customHost: body.customHost, customEnabled: body.snapshot?.customEnabled, phoneConnected: body.phoneConnected}`（**显式剔除 `token`/`customToken`**）。
- `config`：`--clear` → `POST /expose/config {host:''}`；否则要求 `--host` 与 `--token`（缺 → `INVALID_ARG`），`const token = extractTunnelToken(raw)`；`POST /expose/config {host, token}`；输出脱敏 status 摘要。
- `enable`：`POST /expose/config {enabled:true}`；读取当前状态（`GET /expose/status`）或按 `--start`：若 `--start` 或 `snapshot.status !== 'off'` → `POST /expose/enable`；返回摘要。
- `disable`：`POST /expose/config {enabled:false}`；若当前 `snapshot.status !== 'off'` → `POST /expose/enable`（回落快速隧道，镜像 GUI）；返回摘要。
- `start`/`stop`/`refresh` → 直接 `POST /expose/enable` / `/expose/disable` / `/expose/token/refresh`；输出摘要。
- 所有响应脱敏；`DaemonClientError` → `emitError`。
- 注册 `expose` 到 invoke/headless。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/config/expose-input.test.js dist/cli/commands/expose.test.js`
Expected: PASS；GUI `MobileExposeDialog` 相关测试后续 GUI 全量回归

- [ ] **Step 5: 提交**

```bash
git add src/config/expose-input.ts src/config/expose-input.test.ts src/cli/commands/expose.ts src/cli/commands/expose.test.ts src/cli/invoke.ts src/cli/headless.ts gui/src/components/mobile-expose/MobileExposeDialog.tsx
git commit -m "feat(cli): expose 命令族与共享 token 提取（GUI/CLI 同源）"
```

---

## Task 18: `sunx` CLI（含模板列表与运行参数覆盖）+ daemon 刷新广播

**Files:**
- Create: `src/cli/commands/sunx.ts`
- Test: `src/cli/commands/sunx.test.ts`
- Modify: `src/serve/session-handlers.ts`（sunx 创建后广播 config-changed sessions）、`src/serve/daemon.ts`（群组 create/rename 后广播；历史 `sunx groups` handlers 在 daemon.ts）
- Modify: `src/cli/invoke.ts`、`src/cli/headless.ts`

**Interfaces:**
- `runSunx(args: string[]): Promise<number>`
- 语法：`list [--json]`；`create --name=<n> [--root=default|<abs>|ssh://...] [--group=<id|name>] [--charter-file=<path>] [--model=<id>] [--effort=<e>] [--mode=read-only|acceptEdits|full-access] [--json]`（spec-file 键 `name,root,group,charter,model,effort,mode`）；`groups list|create <name>|rename <id> <name> [--json]`；`templates list [--json]`
- 创建后可选覆盖顺序：`POST /session/:id/model` → `/effort` → `/mode`（`mode` body `{mode, confirm:true}`），任一步失败返回 `RUNTIME_OVERRIDE_FAILED`（含 sessionId/step/error）exit 1。

- [ ] **Step 1: 写失败测试** `src/cli/commands/sunx.test.ts`（假 daemon HTTP + `spawn` 异步）

用例：
1. `sunx create --name=Repo --group=default --json`：假 server `GET /sunx/groups` 返回 `{groups:[{id:'grp_default',name:'默认群组'}]}`、`POST /session/new` 断言 body `{root:'default',kind:'sunx',name:'Repo',groupId:'grp_default'}`，返回 `{ok:true,sessionId:'sess_1'}`；断言 stdout `{ok:true,sessionId:'sess_1'}`。
2. `sunx create --name=Repo --model=deepseek-chat --effort=high --mode=read-only --json`：断言依次 POST `/session/sess_1/model {model:'deepseek-chat'}`、`/session/sess_1/effort {effort:'high'}`、`/session/sess_1/mode {mode:'read-only',confirm:true}`；返回 `{ok:true,sessionId:'sess_1',model:'deepseek-chat',effort:'high',mode:'read-only'}`。
3. `sunx groups create Team --json` 断言 `POST /sunx/groups {name:'Team'}` 输出 group；`sunx templates list --json` 断言 `GET /settings/sunx-templates` 输出 `{ok:true,entries}`。
4. `mode=plan` → `INVALID_ARG` exit 1（本地前置校验）。

测试文件按 Task 16 的 `spawn` 异步 helper 编写，并断言请求顺序（数组记录）。

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL（未注册 sunx）

- [ ] **Step 3: 实现**

`src/cli/commands/sunx.ts`：
- `list` → GET `/sunx/sessions` → `{ok:true, entries: body.sessions ?? body}`（按实际响应形状包装：若 body 已是 `{sessions:[...]}` 则原样输出整包加 `ok:true`）。
- `groups list` → GET `/sunx/groups` → `{ok:true,groups}`；`groups create` → POST `/sunx/groups {name}` → `{ok:true,group}`；`groups rename` → PATCH `/sunx/groups/:id {name}` → `{ok:true,group}`。
- `templates list` → GET `/settings/sunx-templates` → `{ok:true, entries: body.entries ?? []}`。
- `create`：
  - 解析 spec/旗标；`root = String(root ?? 'default')`；`name` 必填；`mode` 若传仅允许 `read-only|acceptEdits|full-access`（`plan` → `INVALID_ARG`）；`effort` 非空需在七档（可用 `parseEffort` 校验，非法 → `INVALID_ARG`）。
  - 若 `group` 提供：先 `GET /sunx/groups`；按 id 精确命中，否则按名称大小写不敏感匹配（`g.name === group` 或 `toLowerCase`）；未命中 → `NOT_FOUND`（提示 `sunx groups create`）；解析为 groupId。未提供则省略 `groupId`（daemon 默认组）。
  - `POST /session/new {root, kind:'sunx', name, ...(charter? {charter}: {}), ...(groupId?{groupId}: {})}` → sessionId。
  - 覆盖：依次 `POST /session/${sessionId}/model {model}`、`/effort {effort}`、`/mode {mode, confirm:true}`；捕获 `DaemonClientError` 或非 2xx（用 `daemonRequest` 检查 status）→ 返回 `{ok:false, code:'RUNTIME_OVERRIDE_FAILED', sessionId, step, error}` exit 1（用 `emitJson` + return 1）。
  - 成功 `{ok:true, sessionId, ...(model?{model}:{}), ...(effort?{effort}:{}), ...(mode?{mode}:{})}`。
- `charter-file` 读本机文件（远程会话用 spec-file 的 `charter` 字段，按 spec 约定）。
- 注册 `sunx` 到 invoke/headless。

daemon 广播：
- `src/serve/session-handlers.ts` `handleSessionNew` 成功 `io.send(200, ...)` 前：`if (isSunx) io.broadcastFrame({ kind: 'config-changed', resource: 'sessions', scope: 'global', root: null });`（`SessionHandlerIo` 已有 `broadcastFrame`）。
- `src/serve/daemon.ts` `handleSunxGroupCreate` 与 `handleSunxGroupPatch` 成功 `this.send` 前加 `this.broadcastFrame({ kind: 'config-changed', resource: 'sunx-groups', scope: 'global', root: null });`

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/sunx.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/cli/commands/sunx.ts src/cli/commands/sunx.test.ts src/serve/session-handlers.ts src/serve/daemon.ts src/cli/invoke.ts src/cli/headless.ts
git commit -m "feat(cli): sunx 命令族——会话/群组/模板与创建后运行参数覆盖；补 sunx 刷新广播"
```

---

## Task 19: `projects` 与 `remote-hosts` CLI

**Files:**
- Create: `src/cli/commands/projects.ts`, `src/cli/commands/remote-hosts.ts`
- Test: `src/cli/commands/projects.test.ts`, `src/cli/commands/remote-hosts.test.ts`
- Modify: `src/cli/invoke.ts`、`src/cli/headless.ts`

**Interfaces:**
- `runProjects(args: string[]): Promise<number>`：`list [--json]` → GET `/workspaces`；`add (--path=<abs> | --remote-host=<host-id> --path=<abs>) [--name=<display>] [--json]`：POST `/workspace/create`（本地 `{path}` / 远程 `{remote:{hostId,path}}`）；若 `--name` 提供且不等于 basename（本机可 `path.basename(path.resolve(root))`；远程 `root` 为 `ssh://<hostId>/<encoded path>`，basename 取 `path` 段末段解码）→ POST `/workspaces/rename {slug,name}`；rename 失败返回 `{ok:false,code:'HTTP_ERROR',root,slug,error}` exit 1；成功 `{ok:true,root,slug,name}`。
- `runRemoteHosts(args: string[]): Promise<number>`：`list`；`add --host=<host> [--username=<u>] [--name=<n>] [--port=<n>] --auth=agent|key|password [--key-path --key-passphrase --password] [--test] [--json]`；`update <id>`（同 add 旗标，部分更新）；`remove <id>`；`test <id>`。
  - add：`host` 无 `@` 且给 `username` → `${username}@${host}`；name 缺省取 host 去 user@ 后的主机段；`auth` 必填；`password` 创建必填（否则 `INVALID_ARG`）；POST `/remote/hosts`；`--test` 再 POST `/remote/hosts/:id/test`。
  - 所有输出宿主机对象经 `sanitizeHost` 删除 `password`/`keyPassphrase`（保留 `hasPassword`/`hasPassphrase`）。
  - `test`：POST `/remote/hosts/:id/test`；返回原样结果（HTTP 200 `{ok:false}` 时 exit 0）。

- [ ] **Step 1: 写失败测试**（假 daemon HTTP + `spawn` 异步；断言 payload）

`projects.test.ts` 用例：
1. `projects add --path=<tempdir> --name=Alias --json`：假 server POST `/workspace/create` 断言 `{path: tempdir}` 返回 `{ok:true,root:tempdir,slug:'s1'}`；POST `/workspaces/rename` 断言 `{slug:'s1',name:'Alias'}` 返回 `{ok:true}`；stdout `{ok:true,root:tempdir,slug:'s1',name:'Alias'}`。
2. 远程：`projects add --remote-host=host_1 --path=/srv/app --name=RemoteApp --json` 断言 create body `{remote:{hostId:'host_1',path:'/srv/app'}}`；rename 仍发生。
3. `projects list --json` 输出 `{ok:true, entries: ...}`（按实际 `/workspaces` 响应）。

`remote-hosts.test.ts` 用例：
1. `remote-hosts add --host=example.com --username=alice --name=Box --port=2222 --auth=password --password=secret --json`：假 server 断言 body `{name:'Box',host:'alice@example.com',port:2222,auth:'password',password:'secret',enabled:true}`；返回含 `password:'secret'` 的 host 视图；断言 stdout 中不含 `"secret"` 且含 `"hasPassword":true`。
2. `--auth=password` 缺 `--password` → exit 1 `INVALID_ARG` 且无 HTTP 请求。
3. `remote-hosts test <id> --json` 假 server 返回 `{ok:false,state:'error',error:'auth failed'}` → exit 0 且 JSON `ok:false`。

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL

- [ ] **Step 3: 实现**

`projects.ts`：
```ts
import * as path from 'node:path';
import { daemonRequest, expectOk, DaemonClientError } from '../daemon-client';
import { parseSubArgs } from './parse-sub-args';
import { emitError, emitJson } from './json-out';

const SCHEMA = { value: ['path', 'remote-host', 'name'], bool: ['json'] } as const;
export const PROJECTS_FLAG_KEYS = [...SCHEMA.value, ...SCHEMA.bool];
export async function runProjects(args: string[]): Promise<number> {
  const sub = args[0] ?? '';
  const p = parseSubArgs(args.slice(1), SCHEMA as never);
  const json = p.flags.json === true;
  if (p.bad) return emitError('INVALID_ARG', 'usage: sunshinex projects list|add ...', json);
  try {
    if (sub === 'list') {
      const body = expectOk(await daemonRequest('GET', '/workspaces')) as { workspaces?: unknown[]; entries?: unknown[] };
      const entries = body.workspaces ?? body.entries ?? body;
      if (json) emitJson({ ok: true, entries }); else console.table(entries);
      return 0;
    }
    if (sub !== 'add') return emitError('INVALID_ARG', 'unknown projects subcommand', json);
    const localPath = typeof p.flags.path === 'string' ? p.flags.path : undefined;
    const remoteHost = typeof p.flags['remote-host'] === 'string' ? p.flags['remote-host'] : undefined;
    if (localPath === undefined || localPath === '') return emitError('INVALID_ARG', '--path is required', json);
    const createBody = remoteHost !== undefined ? { remote: { hostId: remoteHost, path: localPath } } : { path: localPath };
    const created = expectOk(await daemonRequest('POST', '/workspace/create', createBody)) as { ok?: boolean; root?: string; slug?: string; error?: string };
    if (created.ok !== true || typeof created.slug !== 'string') return emitError('HTTP_ERROR', String(created.error ?? 'workspace create failed'), json);
    const root = String(created.root ?? '');
    let name = '';
    const wanted = typeof p.flags.name === 'string' ? p.flags.name.trim() : '';
    const base = remoteHost !== undefined ? decodeURIComponent(localPath.replace(/\/+$/, '').split('/').pop() ?? '') : path.basename(path.resolve(root !== '' ? root : localPath));
    name = wanted === '' ? base : wanted;
    if (wanted !== '' && wanted !== base) {
      try { expectOk(await daemonRequest('POST', '/workspaces/rename', { slug: created.slug, name: wanted })); }
      catch (e) {
        if (e instanceof DaemonClientError) { if (json) emitJson({ ok: false, code: e.code, error: e.message, root, slug: created.slug }); else console.error(`error: ${e.message}`); return 1; }
        throw e;
      }
    }
    if (json) emitJson({ ok: true, root, slug: created.slug, name }); else console.log(`ok: project ${name} (${root})`);
    return 0;
  } catch (e) {
    if (e instanceof DaemonClientError) return emitError(e.code, e.message, json);
    throw e;
  }
}
```
（`/workspaces` 实际响应形状按 `handleWorkspaces` 现状适配：读 `body.workspaces`/`body` 数组。）

`remote-hosts.ts` 同构：schema 含 `host,username,name,port,auth,key-path,key-passphrase,password,test,json`；`sanitizeHost`：

```ts
function sanitizeHost(view: Record<string, unknown>): Record<string, unknown> {
  const { password: _p, keyPassphrase: _k, ...rest } = view;
  return rest;
}
```

按 Interfaces 实现 add/update/remove/test；add 校验 auth/password；`port` 需 `Number.isInteger` 1..65535；`name` 缺省 `host.includes('@') ? host.split('@').slice(1).join('@') : host`。所有 HTTP 错误 `DaemonClientError` → `emitError`。注册两族到 invoke/headless，usage 增行。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/cli/commands/projects.test.js dist/cli/commands/remote-hosts.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/cli/commands/projects.ts src/cli/commands/remote-hosts.ts src/cli/commands/projects.test.ts src/cli/commands/remote-hosts.test.ts src/cli/invoke.ts src/cli/headless.ts
git commit -m "feat(cli): projects 与 remote-hosts 命令族——创建+别名补链、主机增改删/探测与凭据脱敏"
```

---

## Task 20: SafetyChain host-local 写策略 + `tmp/**` 白名单 + 写边界提示词

**Files:**
- Modify: `src/harness/security/chain.ts`、`src/harness/security/guard.ts`（先加 host 可选参数的会话目录放行方法）
- Modify: `src/harness/prompts/shared.ts`（`WRITE_BOUNDARY_LINE`）
- Test: `src/harness/security/chain.host-local.test.ts`（新增）、`src/harness/prompts/write-boundary-line.test.ts`（若该文件存在则同步断言；否则更新引用 `WRITE_BOUNDARY_LINE` 的 `data-dir-line.test.ts`/`shared` golden 测试）

**Interfaces:**
- `private resolveSafeHostLocal(raw: unknown, tool: string): GuardDecision`
- `userConfigWhitelistAllowed` 第 7 面：`isWithin(path.join(cfgReal, 'tmp'), real)` → true
- `WRITE_BOUNDARY_LINE` 文案：`'Write-protected for file tools: settings.json and .git/** (use exec git for git state changes); ~/.sunshinex is writable only under skills/**, agents/**, teams/**, prompts/**, sunx/<id>/sunx.md, tmp/**, and AGENTS.md.'`

- [ ] **Step 1: 写失败测试** `src/harness/security/chain.host-local.test.ts`

按 `chain.settings-protect.test.ts` 的 HOME 重定向夹具形态（`HOME` + `SUNSHINEX_USER_CONFIG_DIR` 清空 + `SUNSHINEX_DATA_DIR`；`root = remoteRootOf('host_1','/remote/proj')` 需从 `config/root-scheme` 构一个 `ssh://host_1/remote/proj` 串或直接 `'ssh://host_1/remote/proj'`——`isRemoteRoot` 判据为 `ssh://` 前缀）。构造：

```ts
const chain = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'acceptEdits'), new ProcessSandbox(), 'ssh://host_1/remote/proj', undefined, undefined, new ProcessSandbox());
```

用 `chain.evaluateAsync('Write', { path, content: 'x', host: 'local' })` 断言：
1. 白名单面：`<cfg>/skills/x/SKILL.md`、`<cfg>/tmp/spec.json`、`<cfg>/tmp/plugin-draft-1/server.js` 放行；
2. 硬边界拒：`<cfg>/settings.json`、`<cfg>/mcp.json`、`<cfg>/plugins/x/plugin.json`、`<cfg>/serve-token`、任意 `<proj>/.sunshinex/settings.json`、`<proj>/.git/config`、`<dataDir>/sessions/x.jsonl`（数据域）；
3. 非白名单域外路径（如 `<tmpOutside>/a.txt`）：acceptEdits 返回 `allowed:false, ask:true, askDir:<dir>, safePath`；full-access 放行；read-only 拒；
4. 相对路径：拒绝（reason 含 absolute）；
5. `permissions.allow` 规则 `Write(<tmpOutside>/**)` 放宽域外（非硬边界）；`deny` 规则优先拒绝；
6. `tmp` 目录外文件不被放行（如 `<cfg>/other.json`）。

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL（当前 host-local 写全拒 `v1: read/exec only`）

- [ ] **Step 3: 实现**

先实现 Task 21 接口中的 `SecurityGuard.allowSessionDir(dir, host?)` / `sessionDirAllowed(real, host?)` / `sessionDirList()` 双集合方法（本任务调用 `sessionDirAllowed(real, 'local')` 需要它；Task 21 只负责链侧 ask 传 host 与测试，不再重复改 guard 方法）。

`src/harness/security/chain.ts`：
- 修改 `evaluateAsync` 顶部 host-local 分支：

```ts
if (this.isRemote && PATH_TOOLS.has(tool) && typeof input === 'object' && input !== null && (input as { host?: unknown }).host === 'local') {
  const raw = this.rawPath(input);
  if (!WRITE_TOOL_NAMES.has(tool)) return { allowed: true, safePath: typeof raw === 'string' ? raw : '' };
  return this.resolveSafeHostLocal(raw, tool);
}
```

- 新增 helper：

```ts
/** host-local 写判定（远程会话写 daemon 主机）：本地真实文件系统判界；不继承远程信任根 */
private resolveSafeHostLocal(raw: unknown, tool: string): GuardDecision {
  const p = String(raw ?? '');
  if (p.trim() === '' || !path.isAbsolute(p)) {
    return { allowed: false, reason: `COMMAND_DENIED: host='local' writes require an absolute path on the daemon host; got: ${p}` };
  }
  const abs = path.resolve(p);
  let anchor = abs;
  while (!fs.existsSync(anchor)) anchor = path.dirname(anchor);
  const real = fs.realpathSync(anchor) + abs.slice(anchor.length);
  const cfgReal = this.userConfigReal();
  // 硬边界 1: settings.json（全局 + 任意本机 .sunshinex/settings.json）
  if (
    real === path.join(cfgReal, 'settings.json') ||
    (path.basename(real) === 'settings.json' && path.basename(path.dirname(real)) === '.sunshinex')
  ) return { allowed: false, reason: `COMMAND_DENIED: settings.json is protected (edit it manually): ${real}` };
  // 硬边界 2: .git/**
  if (isGitInternalPath(real)) return { allowed: false, reason: `COMMAND_DENIED: .git is protected (git state changes go through exec git): ${real}` };
  // 硬边界 3: ~/.sunshinex 白名单（与本地同一判定，含新 tmp/**）
  const inCfg = real === cfgReal || isWithin(cfgReal, real);
  if (inCfg) {
    if (this.userConfigWhitelistAllowed(real)) return { allowed: true, safePath: real };
    return { allowed: false, reason: `COMMAND_DENIED: ~/.sunshinex is write-fenced (application profile and data directories are read-only; writable whitelist: skills/**, agents/**, teams/**, prompts/**, sunx/<id>/sunx.md, tmp/**, AGENTS.md): ${real}` };
  }
  // 硬边界 4: 会话本地数据域只读（projects/<slug>/data 等）
  const localData = resolveDataDir(this.root);
  const localDataReal = dirReal(localData);
  if ((real === localDataReal || isWithin(localDataReal, real)) || (abs === localData || isWithin(localData, abs))) {
    return { allowed: false, reason: `COMMAND_DENIED: session data directory is read-only: ${real}` };
  }
  // 用户规则（按本地路径 specifiers）
  const specifiers = [...new Set([real, path.basename(real)])];
  if (this.permissions !== undefined && matchAnyRule(this.permissions.deny, tool, specifiers)) {
    return { allowed: false, reason: `COMMAND_DENIED: denied by user permissions rule: ${real}` };
  }
  if (this.guard.sessionDirAllowed(real, 'local')) return { allowed: true, safePath: real };
  if (this.permissions !== undefined && matchAnyRule(this.permissions.allow, tool, specifiers)) {
    return { allowed: true, safePath: real };
  }
  const trustedLocal = this.additionalDirs.some((d) => path.isAbsolute(d) && (real === path.resolve(d) || isWithin(path.resolve(d), real)));
  if (trustedLocal) return { allowed: true, safePath: real };
  const mode = this.guard.mode;
  if (mode === 'read-only') return { allowed: false, reason: READONLY_DENY };
  if (mode === 'full-access') return { allowed: true, safePath: real };
  return {
    allowed: false,
    ask: true,
    askDir: path.dirname(real),
    safePath: real,
    reason: `COMMAND_DENIED: write outside trusted roots requires approval: ${real}`,
  };
}
```

  （`additionalDirs`/`permissions` 字段名以 `chain.ts` 现状为准；guard 的 `sessionDirAllowed(real, host?)` 双集合方法已在本任务 Step 3 开头实现，Task 21 只补链侧 ask 传 host 与测试。）
- `userConfigWhitelistAllowed` 增：
  ```ts
  if (isWithin(path.join(cfgReal, 'tmp'), real)) return true;
  ```
- `src/harness/prompts/shared.ts` 更新 `WRITE_BOUNDARY_LINE` 文案（Interfaces 给定）；更新相关测试字面量（`write-boundary-line.test.ts` / `data-dir-line.test.ts` 若有断言）。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/security/chain.host-local.test.js dist/harness/security/chain.test.js dist/harness/security/chain.settings-protect.test.js`
Expected: PASS（原有链路测试同步通过；`tmp/**` 新增面与原六面不冲突）

- [ ] **Step 5: 提交**

```bash
git add src/harness/security/chain.ts src/harness/security/chain.host-local.test.ts src/harness/prompts/shared.ts src/harness/prompts/write-boundary-line.test.ts
git commit -m "feat(security): host-local 写判定与 tmp/** 白名单——远程会话写 daemon 主机边界"
```

---

## Task 21: 写审批 host 维度与 host-aware 会话目录放行

**Files:**
- Modify: `src/harness/security/guard.ts`、`src/harness/security/chain.ts`
- Test: `src/harness/security/chain.host-local.test.ts`（追加）、`src/harness/security/guard.host.test.ts`（追加）

**Interfaces:**
- `SecurityGuard.allowSessionDir(dir: string, host?: string): void`
- `SecurityGuard.sessionDirAllowed(real: string, host?: string): boolean`（host 缺省=非本机会话目录；`'local'` 只听本机集合）
- `SecurityGuard.sessionDirList(): string[]`（仅返回非 host 集合，供 landlock 根，行为不变）
- `SecurityGuard.clearSessionAllows()` 同时清两集合
- `chain.evaluateAsync` 对 host-local ask：
  - `resolveAsk({ id, kind:'write', subject: rawPath, reason: resolved.reason, host:'local' })`
  - `'always'` → `this.guard.allowSessionDir(resolved.askDir, host)`（普通本地/远程写 `host` 缺省）

- [ ] **Step 1: 追加失败测试**

`chain.host-local.test.ts` 追加：

```ts
test('host-local 写审批 ask 带 host=local；always 仅登记本机目录不跨 host', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hlask-'));
  const prevHome = process.env.HOME; const prevCfg = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.HOME = home;
  delete process.env.SUNSHINEX_USER_CONFIG_DIR;
  try {
    const guard = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
    const seen: Array<{ kind: string; subject: string; host?: string }> = [];
    guard.setAsker(async (req) => { seen.push({ kind: req.kind, subject: req.subject, host: req.host }); return 'always'; });
    const chain = new SafetyChain(guard, new ProcessSandbox(), 'ssh://host_1/remote/proj', undefined, undefined, new ProcessSandbox());
    const outside = path.join(home, 'outside', 'a.txt');
    const d1 = await chain.evaluateAsync('Write', { path: outside, content: 'x', host: 'local' });
    assert.equal(d1.allowed, true);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.host, 'local');
    assert.equal(seen[0]?.kind, 'write');
    const d2 = await chain.evaluateAsync('Write', { path: outside, content: 'y', host: 'local' });
    assert.equal(d2.allowed, true);
    assert.equal(seen.length, 1, '同目录本机 always 后再写不应再问');
    const before = seen.length;
    await chain.evaluateAsync('Write', { path: '/etc/probe.txt', content: 'x' });
    assert.equal(seen.length, before + 1, '非 host 写走远端判定，不被本机 always 豁免');
    assert.equal(seen[before]?.host, undefined);
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevCfg === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prevCfg;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
```
`guard.host.test.ts` 追加：
```ts
test('会话目录放行按 host 分离', () => {
  const g = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
  g.allowSessionDir('/tmp/x', 'local');
  assert.equal(g.sessionDirAllowed('/tmp/x/a', 'local'), true);
  assert.equal(g.sessionDirAllowed('/tmp/x/a'), false);
  g.allowSessionDir('/tmp/y');
  assert.equal(g.sessionDirAllowed('/tmp/y/b'), true);
  assert.equal(g.sessionDirAllowed('/tmp/y/b', 'local'), false);
  assert.deepEqual(g.sessionDirList(), ['/tmp/y']);
  g.clearSessionAllows();
  assert.equal(g.sessionDirAllowed('/tmp/x/a', 'local'), false);
});
```

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL（方法无 host 参数/链未传 host）

- [ ] **Step 3: 实现**

`guard.ts`（若 Task 20 已加入双集合方法则跳过此代码段，仅核对签名一致）：
```ts
private sessionDirAllows = new Set<string>();
private sessionDirAllowsLocal = new Set<string>();
private dirSet(host?: string): Set<string> { return host === 'local' ? this.sessionDirAllowsLocal : this.sessionDirAllows; }
allowSessionDir(dir: string, host?: string): void { this.dirSet(host).add(dir); }
sessionDirAllowed(real: string, host?: string): boolean {
  for (const dir of this.dirSet(host)) if (real === dir || isWithin(dir, real)) return true;
  return false;
}
sessionDirList(): string[] { return [...this.sessionDirAllows]; }
// clearSessionAllows 清两集合
```

`chain.ts` `evaluateAsync`：把 Task 20 的 host-local 早退分支替换为带 ask 路由的形态：

```ts
if (this.isRemote && PATH_TOOLS.has(tool) && typeof input === 'object' && input !== null && (input as { host?: unknown }).host === 'local') {
  const raw = this.rawPath(input);
  const decision: GuardDecision = WRITE_TOOL_NAMES.has(tool)
    ? this.resolveSafeHostLocal(raw, tool)
    : { allowed: true, safePath: typeof raw === 'string' ? raw : '' };
  if (decision.allowed || decision.ask !== true) return decision;
  const askDecision = await this.guard.resolveAsk({
    id: this.guard.nextApprovalId(),
    kind: 'write',
    subject: typeof raw === 'string' ? raw : '',
    reason: decision.reason,
    host: 'local',
  });
  if (askDecision === null) return decision;
  if (askDecision === 'deny') return { allowed: false, reason: 'COMMAND_DENIED: rejected by user' };
  if (askDecision === 'always' && decision.askDir !== undefined) this.guard.allowSessionDir(decision.askDir, 'local');
  return { allowed: true, safePath: decision.safePath };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/security/chain.host-local.test.js dist/harness/security/guard.host.test.js dist/harness/security/guard.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/harness/security/guard.ts src/harness/security/chain.ts src/harness/security/chain.host-local.test.ts src/harness/security/guard.host.test.ts
git commit -m "feat(security): 写审批 host 维度——本机 always 不跨机器复用"
```

---

## Task 22: `write`/`edit` 工具 `host:'local'` 执行面

**Files:**
- Modify: `src/harness/tools/builtin.ts`
- Test: `src/harness/tools/builtin.host-local.test.ts`（新增）、既有 tools/write/edit 测试同步 `host` 参数

**Interfaces:**
- `write` 参数 `required:['path','content','host']`；`edit` `required:['path','oldString','newString','replaceAll','host']`；合法值 `null|'session'|'local'`，其他 → `INVALID_ARG`。
- `read host:'local'` ReadGuard 记录 key = `local:${abs}`；`edit host:'local'` 用同 key 校验/前进。
- host-local 写：`localAbsInputWrite` 绝对路径校验（错误文案含 `host='local' writes require an absolute path on the daemon host`），用 `safety.localBackend` 读写；不调 `memory` 接缝、不调 `writeSnapshot?.capture/captureAfter`、不触发 `AGENTS_STALE_NOTICE`；回执 `written|edited +A -D`（基于 localBackend pre-image 计算 `writeDiffStat`）。

- [ ] **Step 1: 写失败测试** `src/harness/tools/builtin.host-local.test.ts`

用 fake localBackend（内存 Map 实现 `readFile/writeFile`）与远程 root 的 `SafetyChain`（让 host-local 判定放行到白名单外？在测试里把目标设为 `tmp` 白名单面或使用 `guard` acceptEdits + asker allow，具体：创建 mock `localBackend` 并 stub `chain.localBackend`? 构造 SafetyChain 时第 6 参传 fake，路径指向测试临时 `HOME/.sunshinex/tmp/...` 白名单）：
```ts
// 构造 tools = builtinTools({ readGuard: createReadGuard(), safety: chain, root: 'ssh://host_1/remote/proj', ... })
// 1) write { path: tmpSpecJson, content: '{}', host: 'local' } → result ok，fake backend map 有值，writeSnapshot.capture 调用次数 0
// 2) edit { path: tmpSpecJson, oldString:'{}', newString:'{"a":1}', replaceAll:false, host:'local' } → STALE/NOT_READ 若未 read → 先 read {path, host:'local'} 后 edit 成功
// 3) 同一绝对路径 read host:'local' 与本地 read（无 host）ReadGuard 键不互相污染：远程 read（stub backend 返回同路径内容）后 edit host local 仍报 NOT_READ
// 4) 非绝对路径 → INVALID_ARG；非法 host:'other' → INVALID_ARG
```
（测试中 `tools` 执行需最小 `Harness`/直接调用 executor：`const t = toolRegistry.get('write')!; await t.executor(input, fakeRuntimeSafety)`；同时单测 `hostLocalRequested` 走 chain evaluate 的 host 判定用真实 `SafetyChain.evaluateAsync` 覆盖。）

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL（schema 无 host/未改 executor）

- [ ] **Step 3: 实现**

`builtin.ts`：
1. 顶部新增：
```ts
function allowedHost(v: unknown): 'session' | 'local' {
  if (v === undefined || v === null || v === 'session') return 'session';
  if (v === 'local') return 'local';
  throw new CodedToolError('INVALID_ARG', `host must be 'session', 'local', or null; got ${JSON.stringify(v)}`);
}
function localAbsInputWrite(raw: string): string {
  const p = raw.trim();
  if (!path.isAbsolute(p)) {
    throw new CodedToolError('INVALID_ARG', `host='local' writes require an absolute path on the daemon host (e.g. D:/sunshinex/... on Windows or /home/... on POSIX); got a relative path: ${raw}`);
  }
  return p;
}
const hostReadKey = (hostLocal: boolean, abs: string): string => (hostLocal ? `local:${abs}` : abs);
```
2. `write` schema 增加 `host` 字段（文案照 spec §4.1），`required` 增 `'host'`；executor：
```ts
executor: async (input) => {
  const host = allowedHost(input.host);
  const hostLocal = hostLocalRequested({ ...input, host }, safety.isRemote);
  const p = String(input.path);
  const content = String(input.content ?? '');
  if (hostLocal) {
    const abs = localAbsInputWrite(p);
    let pre: string | undefined;
    try { pre = await safety.localBackend.readFile(abs); } catch { pre = undefined; }
    await safety.localBackend.writeFile(abs, content);
    const stat = writeDiffStat(pre, content);
    return execOut(stat !== undefined ? `written ${stat}` : 'written');
  }
  return commitFileWrite(p, content, undefined, 'written');
}
```
3. `edit` schema 增加同一 `host` 字段并入 `required`；executor：
```ts
const host = allowedHost(input.host);
const hostLocal = hostLocalRequested({ ...input, host }, safety.isRemote);
const p = String(input.path);
if (hostLocal) {
  const abs = localAbsInputWrite(p);
  let content: string;
  try { content = await safety.localBackend.readFile(abs); } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err;
    throw new CodedToolError('INVALID_ARG', `file not found: ${abs} — edit modifies an existing file; use write to create one`);
  }
  readGuard?.ensureRead(hostReadKey(true, abs), content);
  // 复用现有 edit 匹配/行尾逻辑：将其提取为 applyEdit(content, oldString, newString, replaceAll, abs) 纯函数
  const newContent = applyEdit(content, String(input.oldString ?? ''), String(input.newString ?? ''), input.replaceAll === true, abs);
  await safety.localBackend.writeFile(abs, newContent);
  readGuard?.record(hostReadKey(true, abs), newContent);
  const stat = writeDiffStat(content, newContent);
  return execOut(stat !== undefined ? `edited ${stat}` : 'edited');
}
// 原逻辑：resolveProjectPath(root, p)... readGuard?.ensureRead(target, content)... target hostReadKey(false,target)
```
  - 将原 edit 匹配/行尾替换块原地提炼为 `applyEdit(...)`（纯函数，返回 newContent；错误文案保留原样），本地与 host-local 共用。
  - `write`/`edit` 描述补 host 说明（英文单语；更新工具描述稳定性/golden 测试）。
4. `read` executor：`readGuard?.record(hostReadKey(hostLocal, abs), content);`。
5. 更新既有测试/fixture 中 `write`/`edit` 调用加 `host: null`；`grep -rn "toolName: 'write'\|name: 'write'"` 类测试按报错改；全部现有 tool tests 应绿。
6. `WRITE_BOUNDARY_LINE` 已在 Task 20 改；本任务只需确认引用该常量的测试（`src/harness/prompts/write-boundary-line.test.ts`）已随 Task 20 通过。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/tools/builtin.host-local.test.js dist/harness/tools/builtin.schema.test.js dist/harness/tools/edit.test.js dist/harness/tools/tools.test.js`
Expected: PASS；随后 `pnpm test` 全量确认无工具 schema/描述测试残留失败（本任务收尾跑全量）

- [ ] **Step 5: 提交**

```bash
git add src/harness/tools/builtin.ts src/harness/tools/builtin.host-local.test.ts
git commit -m "feat(tools): write/edit 支持 host:'local'——localBackend 落盘、ReadGuard 命名空间、无会话快照副作用"
```

## Task 23: 重写内置技能 `plugin-creator`

**Files:**
- Modify: `plugins/sunshinex/skills/plugin-creator/SKILL.md`
- Test: `src/harness/creator-skills.test.ts`（本任务先建文件并加入 `plugin-creator` 用例，后续任务追加断言）

**Interfaces:**
- 英文单语；frontmatter `name: plugin-creator`/`description`（≤110 字符）/`version: 1.0.0`；正文按 spec §3.5 四步 + CLI 命令。

- [ ] **Step 1: 写失败测试** `src/harness/creator-skills.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO = path.resolve(__dirname, '..', '..');
const SKILLS = path.join(REPO, 'plugins', 'sunshinex', 'skills');

function read(id: string): string { return fs.readFileSync(path.join(SKILLS, id, 'SKILL.md'), 'utf8'); }

test('plugin-creator: four steps, CLI workflow, no hand-edited settings', () => {
  const s = read('plugin-creator');
  for (const needle of ['sunshinex paths --json', 'plugins validate', 'plugins install', 'plugins enable', 'specDir', 'confirmation']) {
    assert.ok(s.includes(needle), `plugin-creator should mention ${needle}`);
  }
  assert.ok(!/[\u4e00-\u9fff]/.test(s), 'plugin-creator must be English-only');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/creator-skills.test.js`
Expected: FAIL（缺少 `plugins install`/specDir 等新流程）

- [ ] **Step 3: 写技能正文**

`plugins/sunshinex/skills/plugin-creator/SKILL.md`：

```markdown
---
name: plugin-creator
description: >-
  Create, validate, install, and enable a Sunshinex plugin (plugin.json, stdio MCP server, optional skills) after confirming the design and risks with the user.
version: 1.0.0
---

# Plugin Creator

Build a Sunshinex plugin as a directory package, validate it, install it into `~/.sunshinex/plugins/<id>/`, and enable it. Plugins run arbitrary code: explain the manifest, tools, safety classes (`act` / `confirm` / `observe`), and risks during confirmation.

## 1. Collect requirements (discover, validate ideas, recommend)

- Discover first (read-only):
  - `sunshinex plugins list --json` — existing plugins and id conflicts.
  - `sunshinex skills list --json` — existing skills.
  - `sunshinex paths --json` — get `specDir` (plugin drafts and spec files live there).
  - `sunshinex teams list --json`/`sunshinex mcp list --json` only if the user asks to reuse those resources.
- If the user already gave an idea (plugin id, tools, bundled skills, config fields, safety expectations), map it to manifest fields and validate: id must be lowercase kebab-case and not a built-in (`sunshinex`, `browser-use`, `computer-use`); stdio MCP servers require `command`; `transport` supports only `stdio` in manifest v1.
- If the user gave no idea, present available preset defaults with recommendations: unique kebab id, `manifestVersion: 1`, `defaultEnabled: false`, one stdio server, conservative safety declarations, optional `configSchema`, optional `skills/` directory. Let the user choose, adjust, or say "use recommendations". Ask only for missing required fields (id, name, description, server command/tool names).
- Ask for local vs remote workspace only if the session root is `ssh://`; in remote sessions run CLI commands with `exec host:'local'` and write drafts with `write host:'local'`.

## 2. Confirm before writing

Show a summary table: id, name, version, server command/args/env, tools, safety classes, config schema, skills, current conflicts, and the risk that enabled plugins execute code. Mark each value as user-specified, validated idea, or recommended. Wait for explicit confirmation.

## 3. Execute

1. Create the draft at `<specDir>/plugin-draft-<id>/` using `write` (local session: absolute path from `sunshinex paths --json`; remote session: `write host:'local'`): `plugin.json`, the stdio MCP server file, optional `skills/<sid>/SKILL.md`, optional `README.md`.
2. `sunshinex plugins validate <specDir>/plugin-draft-<id> --json` (fix all errors before continuing).
3. `sunshinex plugins install <specDir>/plugin-draft-<id> --as <id> --json` (use `--force` only after user confirmation when replacing an existing plugin).
4. `sunshinex plugins enable <id> --scope=global --json`.
Never edit `settings.json` directly and never write into `~/.sunshinex/plugins/**` with `write`/`edit`.

## 4. Verify and hand over

Run `sunshinex plugins list --json` and confirm the plugin is enabled with no warnings; report the installed path, tool ids (`mcp__<server>__<tool>`), skill ids, and that a NEW session is required before the tools/skills load. Ask the user to accept or request changes.
```

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add plugins/sunshinex/skills/plugin-creator/SKILL.md src/harness/creator-skills.test.ts
git commit -m "feat(skills): plugin-creator 重写——CLI validate/install/enable 四步流程"
```

---

## Task 24: 新增 4 个设置类 creator 技能（agent / team / mcp / external-agent）

**Files:**
- Create: `plugins/sunshinex/skills/agent-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/team-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/mcp-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/external-agent-creator/SKILL.md`
- Test: `src/harness/creator-skills.test.ts`（追加断言）

- [ ] **Step 1: 追加失败测试**

```ts
test('settings creators (batch 1): required CLI commands and English-only', () => {
  const expectations: Record<string, string[]> = {
    'agent-creator': ['sunshinex agents list', 'providers list', 'sunshinex agents add', '--model', '--effort', 'body'],
    'team-creator': ['sunshinex agents list', 'sunshinex teams add', '--members', '--lead', 'missing'],
    'mcp-creator': ['sunshinex mcp list', 'mcp add', 'mcp approve', 'mcp test'],
    'external-agent-creator': ['external-agents list', 'preset', 'external-agents add', 'external-agents test', 'args', 'env'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});
```

- [ ] **Step 2: 跑测试确认失败**（文件不存在）

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/creator-skills.test.js`
Expected: FAIL（ENOENT）

- [ ] **Step 3: 创建 4 个 SKILL.md**

`plugins/sunshinex/skills/agent-creator/SKILL.md`：

```markdown
---
name: agent-creator
description: >-
  Create or update a Sunshinex subagent definition through guided questions, option discovery, validation, CLI creation, and verification.
version: 1.0.0
---

# Agent Creator

Use the CLI (`sunshinex agents`) — never edit `settings.json` by hand. Default to `--scope=global`; project scope requires a local project root (remote roots are unsupported by CLI in v1).

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex agents list --json` (existing ids/conflicts/builtins), `sunshinex providers list --json` (available model `choices`), `sunshinex external-agents list --json` (executor candidates). For remote workspace sessions run these with `exec host:'local'`.
- If the user gave an idea (role, model, thinking effort, tool permissions/memory/isolation), map it to `id`, `name`, `description`, `body`, and runtime fields `model`, `effort`, `memory`, `isolation`, `executor`, `enabled`. Validate: id matches `^[A-Za-z0-9][A-Za-z0-9_-]*$` and does not collide (ask before overwriting); model must be one of the provider choices (otherwise list available models or suggest `provider-creator`); effort must be a valid level (none/minimal/low/medium/high/xhigh/max); executor `external:<id>` must exist in `external-agents list`.
- If the user gave no idea, present available choices with recommended defaults: scope global, model/effort inherit from the main conversation (leave unset), memory off, no isolation, builtin executor. Let the user pick or say "use defaults". Ask only for missing required fields (`id`, `name`, role instructions).

## 2. Confirm

Show a table of resolved fields with source labels (user-specified / validated idea / recommended / inherited), the target file (`~/.sunshinex/agents/<id>/agent.md` or project `.sunshinex/agents/...`), and that a NEW session is needed. Mask nothing secret because there are no secrets; wait for explicit confirmation.

## 3. Execute

Run with `--json`:
- Simple: `sunshinex agents add <id> --name=<n> [--description=<d>] --model=<m> --effort=<e> [--memory] [--isolation=worktree] [--executor=external:<id>] --body-file=<path> --scope=global --json`
- Or write a spec JSON to `<specDir>/<file>.json` (`sunshinex paths --json` gives `specDir`) and run `sunshinex agents add <id> --scope=global --spec-file=<abs> --consume-spec --json`. Remote workspace: `write host:'local'` + `exec host:'local'`.
- On `{ok:false}` read `code`/`error` and correct arguments; do not bypass the CLI.

## 4. Verify and hand over

Run `sunshinex agents list --scope=<scope> --json` and confirm the entry exists with expected fields; report id, scope, path, field summary, and "new session required"; ask the user to accept.
```

`team-creator/SKILL.md`：

```markdown
---
name: team-creator
description: >-
  Create or update a Sunshinex agent team charter by discovering existing agents, validating members, writing via CLI, and verifying the result.
version: 1.0.0
---

# Team Creator

Use `sunshinex teams`; never hand-edit team files unless CLI fails. Default scope `global`.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex agents list --json` (available agent ids; built-in roles `planner`, `developer`, `tester`, `reviewer` are also valid members), `sunshinex teams list --json` (existing teams and id conflicts).
- If the user gave an idea (team purpose, members, lead, charter), map to `id` (strict lowercase kebab), `name`, `description`, `version`, `members[]`, `lead`, `body`. Validate: members must be existing agent ids or built-in roles (list any missing; offer to create them via `agent-creator`); `lead` must be in `members`; id must be unused unless the user confirms overwrite.
- If no idea was given, recommend: scope global, version `0.1.0`, members/lead chosen from available agents, concise charter; let the user choose or say "use defaults". This object has no model/effort/permission fields — tell the user that runtime controls belong to each member agent and the creating session.

## 2. Confirm

Show a table of id/name/members/lead/charter with source labels, target path (`~/.sunshinex/teams/<id>/team.md`), and "new session required". Wait for explicit confirmation.

## 3. Execute

- Simple: `sunshinex teams add <id> --name=<n> --members=a,b [--lead=<id>] [--description=<d>] --body-file=<path> --scope=global --json`
- Or spec: write JSON `{id,name,description?,version?,members,lead?,body}` to `<specDir>/<file>.json` and run `sunshinex teams add <id> --scope=global --spec-file=<abs> --consume-spec --json`. Remote workspace: `write host:'local'` + `exec host:'local'`.

## 4. Verify and hand over

Run `sunshinex teams list --scope=<scope> --json`; check the entry and its `missing` array is empty; report id/members/lead/path and "new session required"; ask for acceptance.
```

`mcp-creator/SKILL.md`：

```markdown
---
name: mcp-creator
description: >-
  Add or update an MCP server (stdio command or http/sse url) via CLI, approve project entries, and verify connectivity with a probe.
version: 1.0.0
---

# MCP Creator

Use `sunshinex mcp`; never edit `mcp.json` by hand for global entries. Default scope `global`.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex mcp list --json` (existing names, scope, approval state, conflicts).
- Map user ideas to `name`, `transport` (`stdio` default, `http`, `sse`), stdio `command` + optional `args`/`env`, or http/sse `url` + optional `headers`, plus optional `enabled`/`disabledTools`. Validate: name non-empty and unique (ask before replacing); stdio needs `command`, http/sse needs `url`; for project scope explain that the first load requires approval.
- No idea given: recommend scope global, transport stdio with a concrete example (`npx` + args) or http url, enabled=true; let the user choose or say "use defaults". There are no model/effort/permission fields.

## 2. Confirm

Show name, transport, command/url, args/env keys (mask secret values), scope, approval requirement, and "new session required". Wait for explicit confirmation.

## 3. Execute

- Simple: `sunshinex mcp add <name> --command=<cmd> --arg=<a> --env=K=V --scope=global --json` or `--url=<u> --transport=http --header=Authorization:Bearer\ <token> --json`.
- Complex/spec: write `{name,scope?,root?,server:{transport?,command?,args?,env?,url?,headers?,enabled?,disabledTools?}}` to `<specDir>/<file>.json`; run `sunshinex mcp add <name> --scope=global --spec-file=<abs> --consume-spec --json`. Remote workspace: `write host:'local'` + `exec host:'local'`.
- Project scope: after add run `sunshinex mcp approve <name> --scope=project --root <root> --json` (only after user confirmation).

## 4. Verify and hand over

Run `sunshinex mcp test <name> --json`; report tools/probe result, approval state, and "new session required"; ask for acceptance.
```

`external-agent-creator/SKILL.md`：

```markdown
---
name: external-agent-creator
description: >-
  Configure an external coding-agent CLI (preset or custom command/args/env/dialect/approval), probe it, and verify the entry.
version: 1.0.0
---

# External Agent Creator

Use `sunshinex external-agents` (global only). The schema has no first-class model, reasoning-effort, or session permission fields: if the user asks for those, map them to the external CLI's own documented flags/env (`args`/`env`, e.g. `--model`, `--config`) and verify the exact flags exist (run `--help` via `exec` or ask the user); never invent flags. `approval` is only the external CLI approval routing (`ask`/`deny`/`allow`), not the session permission mode.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex external-agents list --json` → `entries` and `presets` (7 presets: codex, claude-code, opencode, dsh, antigravity, grok, glm).
- Map ideas to `id`, `preset` or custom `command`/`args`/`env`/`dialect`/`approval`/`loginHint`/`probeArgs`. Validate: id unique; preset in the 7 presets; custom requires `command`; dialect in `text|claude-stream-json|codex-jsonl|acp`; approval in `ask|deny|allow`; env values with secrets should use `$ENV:NAME` where possible.
- No idea given: present presets with the recommended default (matching the user's tool, else custom), approval=ask, dialect from preset (custom defaults to text); let the user choose or say "use defaults".

## 2. Confirm

Show id, type (preset/custom), command/args/env keys (mask secrets), dialect, approval routing, and "new session can dispatch it". Wait for explicit confirmation.

## 3. Execute

- Preset: `sunshinex external-agents add <id> --preset=<preset> --json`
- Custom: `sunshinex external-agents add <id> --command=<cmd> --arg=<a> --env=K=V --approval=ask --dialect=text --probe-arg=--version --json`
- Spec: write `{id,preset?,name?,description?,command?,args?,env?,dialect?,approval?,loginHint?,probeArgs?}` to `<specDir>/<file>.json`; run `sunshinex external-agents add <id> --spec-file=<abs> --consume-spec --json`. Remote workspace: `write host:'local'` + `exec host:'local'`.

## 4. Verify and hand over

Run `sunshinex external-agents test <id> --json` (and `list --json`). Report `status`/`detail`/`version`, the login hint when `not_installed`, and that a new session can dispatch it; ask for acceptance.
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/creator-skills.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add plugins/sunshinex/skills/agent-creator/SKILL.md plugins/sunshinex/skills/team-creator/SKILL.md plugins/sunshinex/skills/mcp-creator/SKILL.md plugins/sunshinex/skills/external-agent-creator/SKILL.md src/harness/creator-skills.test.ts
git commit -m "feat(skills): 新增 agent/team/mcp/external-agent creator 四技能"
```

---

## Task 25: 新增 4 个设置类 creator 技能（provider / voice / prompt / rules）

**Files:**
- Create: `plugins/sunshinex/skills/provider-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/voice-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/prompt-strategy-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/global-rules-creator/SKILL.md`
- Test: `src/harness/creator-skills.test.ts`（追加）

- [ ] **Step 1: 追加失败测试**

```ts
test('settings creators (batch 2): required CLI commands and English-only', () => {
  const expectations: Record<string, string[]> = {
    'provider-creator': ['sunshinex providers list', 'providers add', 'model add', 'model test', 'providers test', '--api-key'],
    'voice-creator': ['sunshinex voice-models list', 'voice-models add', 'voice-models test', 'voiceInput'],
    'prompt-strategy-creator': ['sunshinex prompts list', 'prompts get', 'prompts set', 'append', 'replace'],
    'global-rules-creator': ['sunshinex rules get', 'rules set', 'AGENTS.md'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});
```

- [ ] **Step 2: 跑测试确认失败**（ENOENT）

Expected: FAIL

- [ ] **Step 3: 创建 4 个 SKILL.md**

`provider-creator/SKILL.md`：

```markdown
---
name: provider-creator
description: >-
  Add a model provider and its models (base URL, API key, context/output limits, modalities, tier, effort, params) with discovery, validation, and probe verification.
version: 1.0.0
---

# Provider Creator

Use `sunshinex providers` (default `--scope=global`; warn that a project-level `providers` key shadows the global list entirely). Never echo the API key.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex providers list --json` (`providers` existing, `choices` active models; detect name/model conflicts).
- If the user gave an idea (provider name, base URL, models, context window, max output, image/video support, effort, tier, extra request params), map to provider fields and model entries; validate: name/baseUrl non-empty, model names unique per provider, `contextWindow`/`maxOutputTokens` positive, `tier` in `small|medium|large`, `reasoningEffort` in the seven levels, `params` has no reserved keys (`model,messages,tools,tool_choice,stream,stream_options`). Do not invent context/output limits or capabilities — leave unknown fields unset.
- If no idea was given, present the model entry fields with recommended defaults (enabled on, tier/effort left unset unless known, params `{}`). Let the user choose or say "use defaults". Never suggest a model ID unless the user names it or it is a common documented ID; mark examples as examples.

## 2. Confirm

Show provider name/baseUrl, key as masked, each model row and source labels, global vs project shadowing note, and that writes hot-reload the model layer. Ask before running any model test because it sends a paid request. Wait for explicit confirmation.

## 3. Execute

- Simple: `sunshinex providers add <name> --base-url=<url> --api-key=<key> --models=<m1,m2> --scope=global --json`
- Full/spec: write `{name,scope,baseUrl,apiKey?,enabled?,contextWindow?,reasoningEffort?,supportsImages?,models:[{model,displayName?,contextWindow?,maxOutputTokens?,supportsImages?,supportsVideo?,reasoningEffort?,tier?,params?}]}` to `<specDir>/<file>.json`; run `sunshinex providers add <name> --scope=global --spec-file=<abs> --consume-spec --json`. Add more models with `sunshinex providers model add <provider> <model> [--tier=...] --json`.

## 4. Verify and hand over

Run `sunshinex providers list --json` (confirm entry/models, key present) and `sunshinex providers test <name> --json` (model-list probe; `{ok:false}` exit 0 is diagnostic). Optionally run `sunshinex providers model test <name> <model> --json` only if the user agreed to a paid test. Report result and ask for acceptance.
```

`voice-creator/SKILL.md`：

```markdown
---
name: voice-creator
description: >-
  Configure a speech-to-text voice model endpoint (base URL, model, stream/batch mode, key, params), probe it, and optionally enable voice input.
version: 1.0.0
---

# Voice Creator

Use `sunshinex voice-models` (default `--scope=global`); master switch is the semantic key `voiceInput`. Never echo the API key.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex voice-models list --json` (existing names/conflicts) and `sunshinex settings get voiceInput` (current master switch).
- Map user ideas to `name`, `baseUrl`, `model`, `mode` (`stream` default or `batch`), `apiKey`, `params`, `enabled`. Validate: name unique unless overwrite confirmed; baseUrl/model non-empty; mode in `stream|batch`; params has no reserved `file` key.
- No idea given: present fields and recommend global scope, mode `stream`, enabled=true after a successful probe; ask for name/baseUrl/model/key. Explain stream vs batch (platform/endpoint support).

## 2. Confirm

Show name/baseUrl/model/mode, key masked, scope, and whether `voiceInput` will be turned on. Wait for explicit confirmation.

## 3. Execute

- Simple: `sunshinex voice-models add <name> --base-url=<url> --model=<m> [--mode=stream|batch] --api-key=<key> --scope=global --json`
- Spec: write `{name,baseUrl,model,mode?,apiKey?,params?,enabled?,scope?}` to `<specDir>/<file>.json`; run `sunshinex voice-models add <name> --scope=global --spec-file=<abs> --consume-spec --json`.
- If the user wants voice input on: `sunshinex settings set voiceInput on --scope=global`.

## 4. Verify and hand over

Run `sunshinex voice-models test <name> --json` (probe handshake or transcriptions); if probe fails, explain and do not claim it works (optionally `voice-models disable <name>`). Verify the master switch with `sunshinex settings get voiceInput`. Report result and ask for acceptance.
```

`prompt-strategy-creator/SKILL.md`：

```markdown
---
name: prompt-strategy-creator
description: >-
  Customize one of the seven internal prompt policy slots by reading the current override, confirming append/replace changes, and writing it via CLI.
version: 1.0.0
---

# Prompt Strategy Creator

Slots are fixed: `memory-extraction`, `memory-consolidation`, `learned-distill`, `compaction`, `init-guide`, `plan-doc`, `sunx-strategy`. Default scope `global` (project scope requires a local root). Body language is the user's choice.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex prompts list --scope=global --json` and `sunshinex prompts get <slot> --scope=global --json` to see whether an override already exists and its verbatim content.
- Map user ideas to the slot and new policy text. Validate: slot must be one of the seven; mode is `append` (recommended: keeps built-in updates) or `replace` (fully replaces built-in text); never overwrite existing user content silently — show how it will be combined.
- No idea given: present the seven slot titles/ids with recommended `append`, and ask what behavior to tune; offer examples of concrete rules.

## 2. Confirm

Show slot, scope, mode, existing override summary (or "none"), and the exact new body diff with source labels. Explain that prompt files take effect on the next model call (no restart). Wait for explicit confirmation.

## 3. Execute

Write a JSON spec `{content, mode}` to `<specDir>/<file>.json` (or a plain text file) and run:
`sunshinex prompts set <slot> --scope=global [--mode=append|replace] --spec-file=<abs> --consume-spec --json`
For project scope add `--scope=project --root <project-root>` (local project only). Remote workspace: `write host:'local'` + `exec host:'local'`.

## 4. Verify and hand over

Run `sunshinex prompts get <slot> --scope=<scope> --json`, confirm the content matches, and report slot/scope/path and that it applies immediately on the next call; ask for acceptance.
```

`global-rules-creator/SKILL.md`：

```markdown
---
name: global-rules-creator
description: >-
  Add or refine global AGENTS.md rules by reading the current file, proposing a safe merge, writing via CLI, and verifying the result.
version: 1.0.0
---

# Global Rules Creator

Global `AGENTS.md` lives under the `globalAgents` directory (default `~/.sunshinex/AGENTS.md`). Prefer additive merges; never blindly overwrite existing rules.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex rules get --json` to read the existing path, exists flag, and full content.
- If the user gave an idea, draft the exact new/changed lines, preserve unrelated content, and validate that no existing rule is contradicted/removed silently (show a diff).
- If no idea was given, suggest a short section (e.g. `## Preferences`) and ask what conventions to codify; recommend concise, testable rules over long essays. There are no model/permission fields.

## 2. Confirm

Show the target path, diff, and source labels, and that changes apply on the next context snapshot / new session. Wait for explicit confirmation.

## 3. Execute

Write the full resulting text to `<specDir>/<file>.json` as `{content: "..."}` (or a plain text file) and run:
`sunshinex rules set --spec-file=<abs> --consume-spec --json` (or `--file <path> --json`). Remote workspace: `write host:'local'` + `exec host:'local'`.

## 4. Verify and hand over

Run `sunshinex rules get --json` and confirm the content matches; report path and effect timing; ask for acceptance.
```

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add plugins/sunshinex/skills/provider-creator/SKILL.md plugins/sunshinex/skills/voice-creator/SKILL.md plugins/sunshinex/skills/prompt-strategy-creator/SKILL.md plugins/sunshinex/skills/global-rules-creator/SKILL.md src/harness/creator-skills.test.ts
git commit -m "feat(skills): 新增 provider/voice/prompt-strategy/global-rules creator 四技能"
```

---

## Task 26: 新增 5 个前端/应用类 creator 技能

**Files:**
- Create: `plugins/sunshinex/skills/sunx-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/project-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/remote-host-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/channel-creator/SKILL.md`
- Create: `plugins/sunshinex/skills/custom-domain-creator/SKILL.md`
- Test: `src/harness/creator-skills.test.ts`（追加）

- [ ] **Step 1: 追加失败测试**

```ts
test('app creators: required CLI commands, option discovery, quick-create link flow, English-only', () => {
  const expectations: Record<string, string[]> = {
    'sunx-creator': ['sunshinex sunx groups list', 'projects list', 'sunx templates list', 'providers list', 'sunx create', '--model', '--effort', '--mode'],
    'project-creator': ['sunshinex projects list', 'remote-hosts list', 'sunshinex projects add', '--name'],
    'remote-host-creator': ['sunshinex remote-hosts list', 'remote-hosts add', 'remote-hosts test', 'auth'],
    'channel-creator': ['channels list', 'projects list', 'providers list', 'quick-create begin', 'quick-create finish', 'verifyUrl', 'channels test', 'channels permissions'],
    'custom-domain-creator': ['sunshinex paths', 'expose status', 'expose config', 'expose enable', 'Cloudflare'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});
```

- [ ] **Step 2: 跑测试确认失败**

Expected: FAIL

- [ ] **Step 3: 创建 5 个 SKILL.md**

`sunx-creator/SKILL.md`：

```markdown
---
name: sunx-creator
description: >-
  Create a Sunx orchestration session or a Sunx group chat: discover groups/projects/templates/models, confirm runtime settings, create via CLI, and verify.
version: 1.0.0
---

# Sunx Creator

Use `sunshinex sunx` (requires a running app daemon; if `NO_DAEMON`, tell the user to open the app or run `sunshinex serve`). For remote workspace sessions run CLI via `exec host:'local'`.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex sunx groups list --json`, `sunshinex projects list --json`, `sunshinex sunx templates list --json`, `sunshinex providers list --json` (model `choices`).
- Map user ideas to: `name` (required, 1..80), `group` (default group / existing group / new group create), `root` (`default`, local project path, or `ssh://` remote project), optional `charter` (can start from a template), and optional runtime overrides `model`, `effort` (seven levels), `mode` (`read-only|acceptEdits|full-access`; plan is not supported for Sunx). Validate: group exists or create it after confirmation; root exists/is a registered project (server validates); model in provider choices (else list available models or suggest `provider-creator`); effort valid; `full-access` needs an explicit second risk confirmation.
- No idea given: recommend default group, default workspace, empty charter (system charter only), model/effort inherit global, mode inherit (acceptEdits); let the user choose or say "use defaults". If creating a group, name must be 1..60 and unique case-insensitively.

## 2. Confirm

Show name, group, workspace, charter summary, runtime overrides (model/effort/mode) with source labels, and that a new session is created. Wait for explicit confirmation.

## 3. Execute

- New group if needed: `sunshinex sunx groups create "<name>" --json`
- Create: `sunshinex sunx create --name="<name>" [--root=<root>] [--group=<id-or-name>] [--model=<id>] [--effort=<e>] [--mode=<mode>] --json`
  or write `{name,root?,group?,charter?,model?,effort?,mode?}` to `<specDir>/<file>.json` and pass `--spec-file=<abs> --consume-spec` (remote workspace: `write host:'local'` + `exec host:'local'`).
- On `RUNTIME_OVERRIDE_FAILED`, report the created sessionId and failing step so the user can retry.

## 4. Verify and hand over

Run `sunshinex sunx list --json` (and `sunx groups list --json` if a group was created); confirm the session exists. Report sessionId, name, group, applied runtime overrides; note the CLI does not auto-open the session. Ask for acceptance.
```

`project-creator/SKILL.md`：

```markdown
---
name: project-creator
description: >-
  Register a local or remote project workspace: discover devices/hosts, validate the folder path and display name, create via CLI, and verify.
version: 1.0.0
---

# Project Creator

Use `sunshinex projects` (requires a running app daemon).

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex projects list --json` (existing projects), `sunshinex remote-hosts list --json` (available remote hosts), `sunshinex paths --json` (daemon info).
- Ask for the device (this PC or an existing remote host id) and the source folder absolute path. If the user names a remote host that does not exist, confirm and hand off to `remote-host-creator` first. Validate: local path should exist as a directory (the server checks); remote path must be absolute starting `/` without `~`; optional display name ≤60 chars.
- No idea given: recommend this PC, leave display name blank (defaults to folder basename). Let the user choose or say "use defaults". There are no model/permission fields.

## 2. Confirm

Show device, path, display name, and that a new project stays hidden from the sidebar until its first session exists. Wait for explicit confirmation.

## 3. Execute

`sunshinex projects add --path=<abs> [--name=<display>] --json`
or remote: `sunshinex projects add --remote-host=<host-id> --path=<abs> [--name=<display>] --json`

## 4. Verify and hand over

Run `sunshinex projects list --json` and confirm root/slug/name; report the result and the sidebar visibility note; ask for acceptance.
```

`remote-host-creator/SKILL.md`：

```markdown
---
name: remote-host-creator
description: >-
  Add an SSH remote host profile with discovery, credential validation, connection test, and masked reporting.
version: 1.0.0
---

# Remote Host Creator

Use `sunshinex remote-hosts` (requires a running app daemon). Credentials are stored in plaintext in `~/.sunshinex/remote-hosts.json`; warn the user that secrets typed in chat enter the session transcript, and never echo them in summaries or reports.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex remote-hosts list --json` (names/hosts conflicts).
- Fields: `name` (optional, defaults to the host part after `@`), `host` (hostname/IP/SSH alias; optional `username` combines as `user@host`), `port` (optional 1..65535, default SSH port), `auth` (`agent|key|password` — always ask, do not guess), credentials for the chosen auth (`key-passphrase`/`password`). Validate: host non-empty; password auth requires a password on create; port integer range.
- No idea given: recommend leaving port default and name derived; ask for host/username/auth/credential. Show available auth choices with what each needs.

## 2. Confirm

Show name/host/port/auth/credential status (masked), the plaintext storage and transcript caveat, and that a connection test will run. Wait for explicit confirmation.

## 3. Execute

`sunshinex remote-hosts add --host=<host> [--username=<user>] [--name=<n>] [--port=<n>] --auth=<agent|key|password> [--key-path=<p>] [--key-passphrase=<s>] [--password=<s>] --test --json`
(remote workspace: `exec host:'local'`).

## 4. Verify and hand over

`--test` already runs the connection test; if it failed or was not run, call `sunshinex remote-hosts test <id> --json`. Report id, name, host, port, auth type, and test result (no secrets); ask for acceptance.
```

`channel-creator/SKILL.md`：

```markdown
---
name: channel-creator
description: >-
  Add an IM channel (Feishu quick-create with an authorization link, or Telegram/manual credentials), configure runtime options, test it, and check permissions.
version: 1.0.0
---

# Channel Creator

Use `sunshinex channels` (requires a running app daemon; global-only). Never fabricate a Feishu authorization URL — always use `verifyUrl` returned by the daemon.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex channels list --json` (existing channels/identity conflicts), `sunshinex projects list --json` (workspace choices), `sunshinex providers list --json` (model `choices`).
- Fields: `platform` (ask `feishu` or `telegram`; recommend Feishu quick-create), `name` (≤80, optional), credentials (Feishu quick-create obtains them automatically; manual Feishu needs appId+secret; Telegram needs bot token), `root` (`auto` chat-dedicated workspace or a registered project root), runtime controls `mode` (`read-only|acceptEdits|full-access`, default read-only; `full-access` needs a second explicit risk confirmation), `model`/`effort` (leave blank to follow global; validate model against provider choices and effort against seven levels), `allow` (`first-user|list|all`, default first-user; list needs ≥1 userId), `sessionKind` (`standard|sunx`; sunx can include a charter), `commands` (default all).
- User ideas (e.g. "use model X with high effort and read-only") must be kept and validated against the discovered lists; if impossible, explain and show available choices. If unspecified, present options with recommended defaults and let the user choose or say "use defaults".

## 2. Confirm

Show platform, name, credential source, root, mode (warn full-access), model/effort, admission, session kind, and commands with source labels. For Feishu quick-create explain the next step is clicking an authorization link. Wait for explicit confirmation.

## 3. Execute

- Feishu quick-create (preferred):
  1. Write the channel config (without credentials) to `<specDir>/<file>.json` (remote: `write host:'local'` + `exec host:'local'`).
  2. `sunshinex channels quick-create begin --spec-file=<abs> --json` → get `deviceCode`, `verifyUrl`, `userCode`, `expiresInSeconds`.
  3. **Send the user a message with the clickable Markdown link `[Authorize Feishu app](<verifyUrl>)` and the `userCode`/expiry.**
  4. `sunshinex channels quick-create finish <deviceCode> --spec-file=<abs> --consume-spec --json` (polls and creates the channel automatically; do not print/store appSecret). On `QUICK_CREATE_DENIED/EXPIRED/TIMEOUT`, explain and offer a retry.
- Telegram or manual Feishu fallback (user declines quick-create or it is unavailable):
  `sunshinex channels add --platform=<p> --name=<n> --secret=<s> [--app-id=<id>] --root=<auto|root> --mode=<mode> --model=<m> --effort=<e> --allow=<kind> [--allow-user-id=<u>] [--session-kind=sunx] --json` (or `--spec-file`).

## 4. Verify and hand over

Run `sunshinex channels test <id> --json` and `sunshinex channels permissions <id> --json`; report id/platform/name/mode/model/effort and test/permission results (no secrets); ask for acceptance.
```

`custom-domain-creator/SKILL.md`：

```markdown
---
name: custom-domain-creator
description: >-
  Configure and enable a Cloudflare custom-domain tunnel after a prerequisite check, using the daemon port for the service URL and verifying tunnel status.
version: 1.0.0
---

# Custom Domain Creator

Use `sunshinex expose` (requires a running app daemon). The app configures the tunnel only; Cloudflare account/domain/NS/tunnel/published route setup is manual.

## 1. Collect (discover → validate ideas → recommend)

- Read-only discovery: `sunshinex paths --json` (daemon port → `http://localhost:<port>` service URL) and `sunshinex expose status --json` (existing custom host/enabled/tunnel status).
- Ask for the custom domain `host` and Cloudflare tunnel token (the full `cloudflared … service install …` command is accepted; CLI extracts the `eyJ…` token). Validate: host normalizes via the daemon; token non-empty.
- Check prerequisites with the user: domain hosted on Cloudflare, a tunnel created, and a published application route pointing to the daemon service URL. If prerequisites are missing, present the concise setup steps and pause — do not pretend the tunnel works. Never echo the token.

## 2. Confirm

Show host, token masked, whether remote access/tunnel is running, and the public exposure risk; wait for explicit confirmation.

## 3. Execute

1. `sunshinex expose config --host=<domain> --token=<token-or-install-command> --json`
2. `sunshinex expose enable --start --json` (sets customEnabled and starts/restarts the tunnel).

## 4. Verify and hand over

Run `sunshinex expose status --json` and confirm customHost/customEnabled and tunnel status/url; report the public URL and that the configuration is stored on this machine only; ask for acceptance.
```

- [ ] **Step 4: 跑测试确认通过**

Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add plugins/sunshinex/skills/sunx-creator/SKILL.md plugins/sunshinex/skills/project-creator/SKILL.md plugins/sunshinex/skills/remote-host-creator/SKILL.md plugins/sunshinex/skills/channel-creator/SKILL.md plugins/sunshinex/skills/custom-domain-creator/SKILL.md src/harness/creator-skills.test.ts
git commit -m "feat(skills): 新增 sunx/project/remote-host/channel/custom-domain creator 五技能"
```

---

## Task 27: 种子版本 bump、内置技能名单测试、插件技能语言守卫与文档计数

**Files:**
- Modify: `plugins/sunshinex/plugin.json`（`version`: `1.1.3` → `1.2.0`；description 可补 creator skills）
- Modify: `src/tui/session.skill.test.ts`（`BUILTIN_SKILL_NAMES` 22 项码点序 + `/skill` 选项标签断言）
- Modify: `src/harness/skills.disabled.test.ts`、`skills.merge.test.ts`、`reactor.test.ts`、`context/assemble.test.ts`（九路径 disabled CSV → 22 路径，含 13 新技能）
- Create: `src/harness/prompt-language.plugins.test.ts`
- Modify: `AGENTS.md` §6 技能计数、`docs/PLUGIN-DEV.md`、`docs/REPO-MAP.md`（九 → 二十二）

**Interfaces:**
- 22 个内置技能全名清单（码点序排序由测试 `sort()`，但硬编码数组按码点序写）：
  `agent-creator, bro, channel-creator, custom-domain-creator, external-agent-creator, global-rules-creator, interrogate, ketchup, mcp-creator, plugin-creator, project-creator, prompt-strategy-creator, provider-creator, reflect, reframe, remote-host-creator, sharpen, skill-creator, skill-installer, sunx-creator, team-creator, voice-creator`
  实际码点序以 `arr.sort()` 输出为准；实现时在测试里用 `[...BUILTIN_SKILL_NAMES].sort()` 核对或直接把数组改为 `['agent-creator','bro','channel-creator','custom-domain-creator','external-agent-creator','global-rules-creator','interrogate','ketchup','mcp-creator','plugin-creator','project-creator','provider-creator','prompt-strategy-creator','reflect','reframe','remote-host-creator','sharpen','skill-creator','skill-installer','sunx-creator','team-creator','voice-creator']`（执行前 `node -e` 排序校验并以此为准）。

- [ ] **Step 1: 写失败测试** `src/harness/prompt-language.plugins.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO = path.resolve(__dirname, '..', '..');
const CJK = /[\u4e00-\u9fff]/;

test('plugin skills are English-only (SKILL.md + frontmatter)', () => {
  const roots = ['sunshinex', 'browser-use', 'computer-use'];
  const hits: string[] = [];
  for (const plugin of roots) {
    const dir = path.join(REPO, 'plugins', plugin, 'skills');
    if (!fs.existsSync(dir)) continue;
    for (const id of fs.readdirSync(dir)) {
      const file = path.join(dir, id, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      if (CJK.test(text)) hits.push(`${plugin}/${id}`);
    }
  }
  assert.deepEqual(hits, [], `CJK found in plugin skills: ${hits.join(', ')}`);
});
```

`tui/session.skill.test.ts` 等名单更新后，先在 Step 2 观察到旧名单失败/新技能缺失（若顺序先改测试再改实现，列表断言会失败）。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/prompt-language.plugins.test.js dist/tui/session.skill.test.js`
Expected: FAIL（TUI 名单少 13 项；旧测试 disabled 路径未隔离新技能可能扰动其他测试，先更新名单测试）

- [ ] **Step 3: 实现**

- `plugin.json` version = `1.2.0`；`description` 增 creator 表述。
- 更新 `src/tui/session.skill.test.ts` 的 `BUILTIN_SKILL_NAMES` 与 `/skill` 选项断言（按码点序；`assert.deepEqual` 失败输出给出实际排序，据此写死；测试运行前用 `node -e "console.log([...].sort().join(','))"` 生成确定顺序）。
- 四个 disabled 测试文件把 9 路径数组替换为 22 路径生成（`['agent-creator', ..., 'voice-creator'].map(id => path.resolve('plugins/sunshinex/skills', id)).join(',')`）；执行后跑对应四个测试确认绿。
- `prompt-language.plugins.test.ts` 加入；`AGENTS.md` §6「九种子技能」→「二十二种子技能」；`docs/PLUGIN-DEV.md` 229 行、`docs/REPO-MAP.md` 68 行计数同步；`plugins/sunshinex` 描述同步。
- 跑内置播种测试确认版本替换：`pnpm build && node --test --require ... dist/config/builtin-plugin-install.test.js`（既有用例不依赖真实版本；可追加临时断言但保持绿）。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm build && node --test --require D:/MyWorkStation/Java/program/sunshinex/scripts/test-env.cjs dist/harness/prompt-language.plugins.test.js dist/tui/session.skill.test.js dist/harness/skills.disabled.test.js dist/harness/skills.merge.test.js dist/harness/reactor.test.js dist/harness/context/assemble.test.js dist/harness/creator-skills.test.js`
Expected: PASS（全绿）

- [ ] **Step 5: 提交**

```bash
git add plugins/sunshinex/plugin.json src/tui/session.skill.test.ts src/harness/skills.disabled.test.ts src/harness/skills.merge.test.ts src/harness/reactor.test.ts src/harness/context/assemble.test.ts src/harness/prompt-language.plugins.test.ts AGENTS.md docs/PLUGIN-DEV.md docs/REPO-MAP.md
git commit -m "feat(skills): 内置插件升级 1.2.0——二十二技能名单/种子与英文守卫同步"
```

## Task 28: GUI `create-in-chat` 单点重写（技能实体 chip 映射）

**Files:**
- Modify: `gui/src/settings/create-in-chat.ts`
- Modify: `gui/src/settings/__tests__/CreateInChat.test.tsx`
- Modify: `gui/src/App.test.tsx`（旧 `SKILL_CREATOR_TOKEN` 断言改为新导出/新行为）

**Interfaces:**
- `type CreatorTarget = 'skills' | 'agents' | 'teams' | 'mcp' | 'plugins' | 'external-agents' | 'providers' | 'voice-models' | 'prompts' | 'global-rules' | 'remote-hosts' | 'sunx' | 'sunx-group' | 'project' | 'channel' | 'custom-domain'`
- `CREATOR_SKILLS: Record<CreatorTarget, { id: string; label: string }>`（`id = 'sunshinex:<label>'`；`sunx` 与 `sunx-group` 均为 `sunx-creator`）
- `creatorEntity(target): EntityRef`（`{ kind:'skill', id, label }`）
- `creatorToken(target): string`（`` `⟦${ENTITY_TOKEN_PAD}${label}⟧` ``）
- `settingsCreateExample(target): string` = `creatorToken(target)`（保留函数名避免大范围改名）
- 删除旧 `SKILL_CREATOR_ENTITY` / `SKILL_CREATOR_TOKEN` 导出（测试同步迁移到 `creatorEntity('skills')` / `creatorToken('skills')`）。

- [ ] **Step 1: 写失败测试** 重写 `gui/src/settings/__tests__/CreateInChat.test.tsx`

```tsx
import { describe, it, expect } from 'vitest';
import { CREATOR_SKILLS, creatorEntity, creatorToken, settingsCreateExample, type CreatorTarget } from '../create-in-chat';
import { ENTITY_TOKEN_PAD } from '../../components/entity-ref';

const targets: CreatorTarget[] = ['skills','agents','teams','mcp','plugins','external-agents','providers','voice-models','prompts','global-rules','remote-hosts','sunx','sunx-group','project','channel','custom-domain'];

describe('create-in-chat creator mapping', () => {
  it('每个目标映射到 sunshinex:<leaf> 且 token 为实体 chip', () => {
    for (const t of targets) {
      const def = CREATOR_SKILLS[t];
      expect(def.id).toBe(`sunshinex:${def.label}`);
      expect(creatorToken(t)).toBe(`⟦${ENTITY_TOKEN_PAD}${def.label}⟧`);
      expect(settingsCreateExample(t)).toBe(creatorToken(t));
      expect(creatorEntity(t)).toEqual({ kind: 'skill', id: def.id, label: def.label });
    }
    expect(CREATOR_SKILLS['sunx'].label).toBe('sunx-creator');
    expect(CREATOR_SKILLS['sunx-group'].label).toBe('sunx-creator');
    expect(CREATOR_SKILLS['prompts'].label).toBe('prompt-strategy-creator');
  });
});
```

`App.test.tsx` 中旧 import `SKILL_CREATOR_TOKEN` 替换为 `creatorToken`，`expect(ta.value).toBe(SKILL_CREATOR_TOKEN)` 改为 `expect(ta.value).toBe(creatorToken('skills'))`。

- [ ] **Step 2: 跑测试确认失败** `pnpm --dir gui exec vitest run src/settings/__tests__/CreateInChat.test.tsx`
Expected: FAIL（旧导出/旧映射）

- [ ] **Step 3: 实现** `gui/src/settings/create-in-chat.ts`

```ts
import { ENTITY_TOKEN_PAD } from '../components/entity-ref';
import type { EntityRef } from '../components/entity-ref';

export type CreatorTarget =
  | 'skills' | 'agents' | 'teams' | 'mcp' | 'plugins' | 'external-agents'
  | 'providers' | 'voice-models' | 'prompts' | 'global-rules' | 'remote-hosts'
  | 'sunx' | 'sunx-group' | 'project' | 'channel' | 'custom-domain';

const CREATOR_SKILLS: Record<CreatorTarget, { id: string; label: string }> = {
  skills: { id: 'sunshinex:skill-creator', label: 'skill-creator' },
  agents: { id: 'sunshinex:agent-creator', label: 'agent-creator' },
  teams: { id: 'sunshinex:team-creator', label: 'team-creator' },
  mcp: { id: 'sunshinex:mcp-creator', label: 'mcp-creator' },
  plugins: { id: 'sunshinex:plugin-creator', label: 'plugin-creator' },
  'external-agents': { id: 'sunshinex:external-agent-creator', label: 'external-agent-creator' },
  providers: { id: 'sunshinex:provider-creator', label: 'provider-creator' },
  'voice-models': { id: 'sunshinex:voice-creator', label: 'voice-creator' },
  prompts: { id: 'sunshinex:prompt-strategy-creator', label: 'prompt-strategy-creator' },
  'global-rules': { id: 'sunshinex:global-rules-creator', label: 'global-rules-creator' },
  'remote-hosts': { id: 'sunshinex:remote-host-creator', label: 'remote-host-creator' },
  sunx: { id: 'sunshinex:sunx-creator', label: 'sunx-creator' },
  'sunx-group': { id: 'sunshinex:sunx-creator', label: 'sunx-creator' },
  project: { id: 'sunshinex:project-creator', label: 'project-creator' },
  channel: { id: 'sunshinex:channel-creator', label: 'channel-creator' },
  'custom-domain': { id: 'sunshinex:custom-domain-creator', label: 'custom-domain-creator' },
};
export { CREATOR_SKILLS };
export function creatorEntity(target: CreatorTarget): EntityRef {
  const { id, label } = CREATOR_SKILLS[target];
  return { kind: 'skill', id, label };
}
export function creatorToken(target: CreatorTarget): string {
  return `⟦${ENTITY_TOKEN_PAD}${CREATOR_SKILLS[target].label}⟧`;
}
export function settingsCreateExample(target: CreatorTarget): string {
  return creatorToken(target);
}
```

- [ ] **Step 4: 跑测试确认通过** `pnpm --dir gui exec vitest run src/settings/__tests__/CreateInChat.test.tsx`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add gui/src/settings/create-in-chat.ts gui/src/settings/__tests__/CreateInChat.test.tsx gui/src/App.test.tsx
git commit -m "feat(gui): create-in-chat 单点——16 个创作者目标映射为技能实体 chip"
```

---

## Task 29: 设置页统一接入新目标（含 6 个新增面板）

**Files:**
- Create: `gui/src/settings/create-in-chat-bus.ts`（全局回调注册/触发，避免跨层 prop drilling）
- Modify: `gui/src/use-app-menu.ts`、`gui/src/App.tsx`（注册 bus 处理器）、`gui/src/settings/SettingsShell.tsx`
- Modify: `gui/src/settings/PluginsPane.tsx`、`ExternalAgentsPane.tsx`、`ProvidersPane.tsx`、`VoicePane.tsx`、`GlobalRulesPane.tsx`、`RemoteHostsPane.tsx`
- Test: `gui/src/settings/__tests__/SettingsCreateButtons.test.tsx`（新增）、`gui/src/use-app-menu.test.tsx`、`gui/src/App.test.tsx`、`gui/src/settings/__tests__/CreateInChat.test.tsx`（更新旧 pane 断言）

**Interfaces:**
- `create-in-chat-bus.ts`：

```ts
import type { CreatorTarget } from './create-in-chat';
let handler: ((target: CreatorTarget) => void) | null = null;
export function setCreateInChatHandler(fn: ((target: CreatorTarget) => void) | null): void { handler = fn; }
export function openCreateInChat(target: CreatorTarget): void { handler?.(target); }
```

- `use-app-menu.ts`：`createSettingsInChatStable(pane: SettingsCreatePane)` 改为 `createInChatStable(target: CreatorTarget)`：
  - `revealMain(); closeGroupChat(); if (settingsOpen) closeSettings();`
  - `const entity = creatorEntity(target); entityRefRegister(creatorToken(target), entity);`
  - `presetCompose(null, creatorToken(target)); setPage('welcome'); recordNav({ k: 'welcome' });`
  - 返回对象继续导出 `createSettingsInChatStable: createInChatStable`（SettingsShell prop 类型改为 `CreatorTarget`）。
- `App.tsx`：`useEffect(() => { setCreateInChatHandler(createSettingsInChatStable); return () => setCreateInChatHandler(null); }, [createSettingsInChatStable]);`（`createSettingsInChatStable` 已从 useAppMenu 解构；若该 hook 返回恒稳回调，effect 稳定）。
- 设置面板按钮：新增 props `onCreateInChat?: () => void`，渲染 `<button type="button" className="sx-add-button sx-create-in-chat" aria-label={t('Create in chat', '在会话中创建')} onClick={onCreateInChat}>`（沿用 ResourceToolbar 现有按钮形态；PluginsPane/ExternalAgentsPane/ProvidersPane/VoicePane/GlobalRulesPane/RemoteHostsPane 各在其工具栏/页头位置加一枚；GlobalRulesPane 现有 Reload 钮保留并排；PluginsPane 无新增表单，只在工具栏加 create-in-chat 钮）。
- `SettingsShell.tsx`：
  - case `'plugins'` → `<PluginsPane ... refreshTick={refreshTick.plugins} onCreateInChat={onCreateInChat !== undefined ? () => onCreateInChat('plugins') : undefined} />`
  - case `'external-agents'` → 传 `onCreateInChat={() => ...('external-agents')}`
  - case `'providers'` → `'providers'`；case `'voice'` → `'voice-models'`；case `'global-rules'` → `'global-rules'`；case `'remote'`（RemoteHostsPane）→ `'remote-hosts'`；已有 mcp/agents/prompts/teams/skills 目标名与 `CreatorTarget` 对齐（`prompts` 保持 `'prompts'`；skills `'skills'`）。
  - 注意 `SettingsShell` 中 `requestedPane`/pane id 为 `voice`/`providers`/`plugins`/`external-agents`/`global-rules`/`remote`，不要与 `CreatorTarget` 混用。

- [ ] **Step 1: 写失败测试** `gui/src/settings/__tests__/SettingsCreateButtons.test.tsx`

（每个 pane 的 `it` 独立构造最小 `conn` 桩、渲染并点击、断言回调一次；不传 `onCreateInChat` 再渲染断言按钮不存在。）

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PluginsPane } from '../PluginsPane';
import { ExternalAgentsPane } from '../ExternalAgentsPane';
import { ProvidersPane } from '../ProvidersPane';
import { VoicePane } from '../VoicePane';
import { GlobalRulesPane } from '../GlobalRulesPane';
import { RemoteHostsPane } from '../RemoteHostsPane';

describe('新设置面板在会话中创建按钮', () => {
  it('提供 onCreateInChat 时渲染并上抛（缺省不渲染）', () => {
    const on = vi.fn();
    // 各 pane 用最小桩 conn（复用各 Pane 既有 __tests__ 的最小 conn 形状/空数据 Promise）
    const { unmount: u1 } = render(<PluginsPane conn={pluginConn()} root="" refreshTick={0} onCreateInChat={on} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create in chat' }));
    expect(on).toHaveBeenCalledTimes(1); u1();
    // 其余五个 pane 同法：ExternalAgentsPane/ProvidersPane/VoicePane/GlobalRulesPane/RemoteHostsPane
    // 各断言按钮存在 + 点击回调一次；再各渲染一次不传 prop 断言 queryByRole 为 null
  });
});
```

（测试文件内补齐 `pluginConn/externalConn/providersConn/voiceConn/globalRulesConn/remoteHostsConn` 最小桩，返回空列表/有效 `settingsView`；每个 pane 单独一个 `it`，避免共享 `screen` 残留。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --dir gui exec vitest run src/settings/__tests__/SettingsCreateButtons.test.tsx src/settings/__tests__/CreateInChat.test.tsx src/use-app-menu.test.tsx`
Expected: FAIL（新 props 不存在/旧提示词断言）

- [ ] **Step 3: 实现**（按 Interfaces；并更新旧测试断言）

- `CreateInChat.test.tsx`：旧「四面板纯文本预填」断言改为断言 `createSettingsInChatStable('agents'|'teams'|'mcp'|'prompts')` 后欢迎页 prefill 值为 `creatorToken(target)`（与 `App.test.tsx` 中“在会话中创建”用例同步）。
- `use-app-menu.test.tsx`：断言调用 `createSettingsInChatStable('prompts')` 后 `presetCompose` 收到 `⟦   prompt-strategy-creator⟧` 且实体已注册（`lookupEntityRef(token)?.id === 'sunshinex:prompt-strategy-creator'`）。
- 每个新面板按钮位置（保持既有布局）：
  - `PluginsPane.tsx`：页头工具栏（`sx-res-toolbar` 所在行）加按钮；
  - `ExternalAgentsPane.tsx`：标题行/快速添加行右侧；
  - `ProvidersPane.tsx`：标题 + `+ Add provider` 同行；
  - `VoicePane.tsx`：标题 + `+ Add voice model` 同行；
  - `GlobalRulesPane.tsx`：`sx-raw-controls`（Reload 同行）；
  - `RemoteHostsPane.tsx`：页头标题行。
- 所有新增按钮 `aria-label` 用 `t('Create in chat', '在会话中创建')`；缺省 prop 不渲染（保持旧桩测试）。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --dir gui exec vitest run src/settings/__tests__/SettingsCreateButtons.test.tsx src/settings/__tests__/CreateInChat.test.tsx src/use-app-menu.test.tsx src/App.test.tsx`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add gui/src/settings/create-in-chat-bus.ts gui/src/use-app-menu.ts gui/src/App.tsx gui/src/settings/SettingsShell.tsx gui/src/settings/PluginsPane.tsx gui/src/settings/ExternalAgentsPane.tsx gui/src/settings/ProvidersPane.tsx gui/src/settings/VoicePane.tsx gui/src/settings/GlobalRulesPane.tsx gui/src/settings/RemoteHostsPane.tsx gui/src/settings/__tests__/SettingsCreateButtons.test.tsx gui/src/settings/__tests__/CreateInChat.test.tsx gui/src/use-app-menu.test.tsx gui/src/App.test.tsx
git commit -m "feat(gui): 设置页统一在会话中创建入口——新增六面板按钮并接入技能 chip bus"
```

---

## Task 30: 前端弹窗「在会话中创建」入口

**Files:**
- Modify: `gui/src/welcome/NewSunxDialog.tsx`（`onCreateInChat?: () => void`，按钮 `openCreateInChat('sunx')`）
- Modify: `gui/src/welcome/NewGroupDialog.tsx`（`onCreateInChat?: () => void`，`openCreateInChat('sunx-group')`）
- Modify: `gui/src/project-picker/ProjectCreateDialog.tsx`（`onCreateInChat?: () => void`，`openCreateInChat('project')`）
- Modify: `gui/src/components/remote-host-form.tsx`（`onCreateInChat?: () => void`，`openCreateInChat('remote-host')`）
- Modify: `gui/src/settings/ChannelsPane.tsx`（工具栏按钮 `openCreateInChat('channel')`；已有 widget 被 MobileExposeDialog 内嵌渲染）
- Modify: `gui/src/components/mobile-expose/MobileExposeDialog.tsx`（自定义域名弹层加 `onCreateInChatCustomDomain?: () => void` → `openCreateInChat('custom-domain')`）
- Modify: `gui/src/App.tsx`（向 `MobileExposeDialog` 传 `onCreateInChatCustomDomain={() => openCreateInChat('custom-domain')}`）
- Test: `gui/src/components/remote-host-form.test.tsx`（或既有测试）新增、`gui/src/welcome/NewSunxDialog.test.tsx`、`NewGroupDialog.test.tsx`、`ProjectCreateDialog.test.tsx`、`ChannelsPane.test.tsx`、`MobileExposeDialog.test.tsx` 各追加一条按钮用例

**Interfaces:**
- 所有入口点击时先调用组件自身的关闭函数（`onClose()`/`onCancel()`），再调用 `openCreateInChat(target)`；缺省不渲染按钮（保持旧测试）。
- 按钮文案统一 `t('Create in chat', '在会话中创建')`（NewGroupDialog 可 `t('Create in chat', '在会话中创建')`）；样式沿用 `sx-add-button sx-create-in-chat`（或弹窗文本按钮，保持既有布局不挤压）。

- [ ] **Step 1: 写失败测试**（每组在 `beforeEach` 注册 `setCreateInChatHandler(spy)`，渲染组件，点击按钮断言：

```tsx
// 示例：NewSunxDialog.test.tsx 追加
import { setCreateInChatHandler } from '../../settings/create-in-chat-bus';
it('onCreateInChat 按钮：关闭弹窗并触发 sunx-creator 目标', () => {
  const spy = vi.fn(); setCreateInChatHandler(spy);
  const onClose = vi.fn();
  render(<NewSunxDialog ...requiredProps onClose={onClose} onCreateInChat={() => { onClose(); openCreateInChat('sunx'); }} />);
  fireEvent.click(screen.getByRole('button', { name: /create in chat|在会话中创建/i }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(spy).toHaveBeenCalledWith('sunx');
});
```

各弹窗测试用现有最小 props 夹具（NewSunxDialog 需 `conn`/groups/模板桩；NewGroupDialog 需 `onClose`/`onCreated`；ProjectCreateDialog 需 `conn` 最小桩；RemoteHostForm 需 `onCreate/onTest` 桩；ChannelsPane 复用既有测试夹具；MobileExposeDialog 需现有 props 桩）。断言目标分别为 `sunx-group`/`project`/`remote-host`/`channel`/`custom-domain`。同时各渲染一次不传按钮相关 prop 断言按钮不存在。

- [ ] **Step 2: 跑测试确认失败** `pnpm --dir gui exec vitest run src/welcome/NewSunxDialog.test.tsx src/welcome/NewGroupDialog.test.tsx src/project-picker/ProjectCreateDialog.test.tsx src/settings/ChannelsPane.test.tsx src/components/mobile-expose/MobileExposeDialog.test.tsx`
Expected: FAIL（按钮不存在）

- [ ] **Step 3: 实现**

- `NewSunxDialog.tsx`：props 增 `onCreateInChat?: () => void`；在弹窗底部按钮行（Cancel/Create 附近）或标题行加按钮：

```tsx
{onCreateInChat !== undefined && (
  <button type="button" className="sx-add-button sx-create-in-chat" onClick={() => { onClose(); onCreateInChat(); }}>
    {t('Create in chat', '在会话中创建')}
  </button>
)}
```

  （若按钮文字重复 `Create` 语义导致布局拥挤，放在 footer 左侧 `Cancel` 前；`onClose()` 先关闭弹窗，App 的 bus 处理器再执行 `revealMain`/欢迎页导航。其它弹窗同形态；`onCreateInChat` 由 render site 直接传 `() => openCreateInChat(target)` 或组件内部直接调用 `openCreateInChat`——**统一约定**：组件只接可选 `onCreateInChat?: () => void`，调用前先执行自身关闭（`onClose`），测试用 handler spy 断言 bus 目标；render site 传入 `() => openCreateInChat(target)` 的薄回调。）
- 各 render site 接线：
  - `NewSunxDialog`：`ChatTopbar.tsx:770`、`group-page-parts.tsx:670`、`ProjectMenu.tsx:1087/1109`、`SunxBoardTab.tsx:222` 均传 `onCreateInChat={() => openCreateInChat('sunx')}`（组件内调用前已 `onClose`；`onCreateInChat` 也可不传 → 旧测试不渲染按钮）。
  - `NewGroupDialog`：`ProjectMenu.tsx:1130`、`NewSunxDialog.tsx:572` 传 `() => openCreateInChat('sunx-group')`。
  - `ProjectCreateDialog`：`WelcomeComposer.tsx:402`、`ProjectMenu.tsx:1076`、`settings/components.tsx:179`、`ChannelModalForm.tsx:352`、`ScheduleConfig.tsx:475`、`NewSunxDialog.tsx:503` 传 `() => openCreateInChat('project')`。
  - `RemoteHostForm`：`RemoteHostsPane.tsx:273/286`、`ProjectCreateDialog.tsx:423/445`、`DirPicker.tsx:248` 传 `() => openCreateInChat('remote-host')`。
  - `ChannelsPane`：`MobileExposeDialog` 内嵌渲染处（`App.tsx:1140` 内 `channelsSlot`）传 `onCreateInChat={() => openCreateInChat('channel')}`。
  - `MobileExposeDialog`：`App.tsx:1134` 传 `onCreateInChatCustomDomain={() => openCreateInChat('custom-domain')}`。
- 所有按钮沿用 `sx-add-button sx-create-in-chat` 与 `aria-label` 可达名；不引入 `title=`（铁律 2）。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --dir gui exec vitest run src/welcome/NewSunxDialog.test.tsx src/welcome/NewGroupDialog.test.tsx src/project-picker/ProjectCreateDialog.test.tsx src/settings/ChannelsPane.test.tsx src/components/mobile-expose/MobileExposeDialog.test.tsx`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add gui/src/welcome/NewSunxDialog.tsx gui/src/welcome/NewGroupDialog.tsx gui/src/project-picker/ProjectCreateDialog.tsx gui/src/components/remote-host-form.tsx gui/src/settings/ChannelsPane.tsx gui/src/components/mobile-expose/MobileExposeDialog.tsx gui/src/App.tsx gui/src/pages/chat/ChatTopbar.tsx gui/src/pages/group/group-page-parts.tsx gui/src/sidebar/ProjectMenu.tsx gui/src/tabs/SunxBoardTab.tsx gui/src/welcome/WelcomeComposer.tsx gui/src/settings/components.tsx gui/src/settings/ChannelModalForm.tsx gui/src/schedules/ScheduleConfig.tsx gui/src/settings/RemoteHostsPane.tsx gui/src/settings/DirPicker.tsx gui/src/welcome/NewSunxDialog.test.tsx gui/src/welcome/NewGroupDialog.test.tsx gui/src/project-picker/ProjectCreateDialog.test.tsx gui/src/settings/ChannelsPane.test.tsx gui/src/components/mobile-expose/MobileExposeDialog.test.tsx
git commit -m "feat(gui): 前端弹窗在会话中创建入口——Sunx/群组/项目/远程主机/通道/自定义域名"
```

---

## Task 31: 侧栏刷新订阅（CLI/daemon 创建的 Sunx 与群组即时可见）

**Files:**
- Modify: `gui/src/sidebar/use-menu-data.ts`
- Test: `gui/src/sidebar/use-menu-data.sunx-refresh.test.tsx`（新增；复用现有 use-menu-data 测试夹具）

**Interfaces:**
- `use-menu-data` 的 `conn.onConfigChanged((f) => ...)` 订阅：`f.resource === 'sessions'` 时 bump `sunxReload`/`sunxGroupsReload`；`f.resource === 'sunx-groups'` 时 bump `sunxGroupsReload`；既有任意帧 `loadWorkspaces` 防抖保持。

- [ ] **Step 1: 写失败测试**（复用现有 use-menu-data 测试的 renderHook + fake `conn.onConfigChanged` 捕获回调）

```tsx
// 断言：捕获 config-changed 回调后：
// 1) 初次挂载 sunxGroups() 调用一次；
// 2) 调 cb({resource:'sessions'}) → 等待 300ms 后 sunxGroups 调用次数 +1；
// 3) 调 cb({resource:'sunx-groups'}) → sunxGroups 调用次数再 +1；
// 4) 调 cb({resource:'settings'}) → sunxGroups 不额外重拉（只 loadWorkspaces）。
```

（现有 `gui/src/sidebar/use-menu-data.*.test.tsx` 有 hook 夹具；若无，用 `renderHook` + `vi.useFakeTimers()` + 假 conn 提供 `workspaces/recent/sunxGroups/sessions` 等最小 Promise。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --dir gui exec vitest run src/sidebar/use-menu-data.sunx-refresh.test.tsx`
Expected: FAIL（回调未 bump sunx reload）

- [ ] **Step 3: 实现** `use-menu-data.ts` 的 config-changed effect 改为：

```ts
useEffect(() => {
  if (typeof conn.onConfigChanged !== 'function') return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let sunxTimer: ReturnType<typeof setTimeout> | null = null;
  const off = conn.onConfigChanged((f) => {
    if (timer === null) {
      timer = setTimeout(() => { timer = null; loadWorkspaces(); }, 300);
    }
    if (f.resource === 'sessions' || f.resource === 'sunx-groups') {
      if (sunxTimer === null) {
        sunxTimer = setTimeout(() => {
          sunxTimer = null;
          setSunxReload((v) => v + 1);
          setSunxGroupsReload((v) => v + 1);
        }, 300);
      }
    }
  });
  return () => {
    off();
    if (timer !== null) clearTimeout(timer);
    if (sunxTimer !== null) clearTimeout(sunxTimer);
  };
}, [conn, loadWorkspaces]);
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --dir gui exec vitest run src/sidebar/use-menu-data.sunx-refresh.test.tsx src/sidebar/project-menu-sunx.test.tsx`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add gui/src/sidebar/use-menu-data.ts gui/src/sidebar/use-menu-data.sunx-refresh.test.tsx
git commit -m "feat(gui): 侧栏订阅 config-changed sessions/sunx-groups 即时重拉 Sunx 与群组"
```

---

## Task 32: 文档、锚点表与最终门禁

**Files:**
- Modify: `AGENTS.md`（§6 技能计数已由 Task 27 更新；§15 锚点表新增行）、`MANUAL.md`、`MANUAL-GUI.md`
- 无新增代码（仅文档/锚点）+ 全量验证

**Interfaces / 锚点（AGENTS.md §15 新增行，按现有表格格式）：**

```markdown
| 首方 CLI 安全放行（guard acceptEdits） | `src/harness/security/cli-allow.test.ts` + `src/harness/security/guard.cli.test.ts` | 仅单条简单命令 + 白名单子命令；read-only 保持拒绝 |
| host-local 写入（远程会话 `write/edit host:'local'`） | `src/harness/security/chain.host-local.test.ts` + `src/harness/tools/builtin.host-local.test.ts` | 白名单含 `tmp/**`；审批 host 维度；无会话快照副作用 |
| Creator 技能/按钮映射（16 目标 → `sunshinex:*-creator` 实体 chip） | `src/harness/creator-skills.test.ts` + `gui/src/settings/__tests__/CreateInChat.test.tsx` | 四步协议 + 选项发现/用户想法校验；插件技能英文守卫 `prompt-language.plugins.test.ts` |
```

- [ ] **Step 1: 文档更新**

- `MANUAL.md`：新增 CLI 命令族概览（配置类/应用类）、会话内 CLI 可用性（桌面 shim、daemon.json、guard 免审批、`write/edit host:'local'`）、技能四步与 `--spec-file` 约定；同步 `WRITE_BOUNDARY_LINE` 的 `tmp/**` 说明。
- `MANUAL-GUI.md`：在对应设置页/弹窗表行补「在会话中创建」入口；提示词策略按钮改技能 chip 说明；说明 CLI 创建后侧栏刷新。
- `AGENTS.md` §15 递增锚点行；`docs/PLUGIN-DEV.md`/`docs/REPO-MAP.md` 计数已在 Task 27 更新，复核无遗漏。

- [ ] **Step 2: 全量门禁**

Run:
```bash
pnpm build
pnpm test
pnpm selfcheck
pnpm --dir gui test
pnpm --filter sunshinex-shell test
pnpm --filter sunshinex-shell run build:app
```
Expected: 全部零失败；`shell/build/app-dist/{daemon,runtime,cli}.cjs` 在场；`pnpm exec git status --short` 仅含本计划预期文件（并行会话改动不得混入本次提交）。

- [ ] **Step 3: 提交**

```bash
git add AGENTS.md MANUAL.md MANUAL-GUI.md
git commit -m "docs: creator CLI/skills 手册与 AGENTS 锚点同步"
```

---

## 执行顺序与依赖小结

1. Task 1–7 为基础设施（可顺序执行；Task 5 依赖 Task 4 的 `headless` 入口规划、Task 6 依赖 3/5，按任务编号执行即可）。
2. Task 8–14 为配置类 CLI（依赖 Task 1/2/5；Task 10 复用 `serve/voice-models-probe`；Task 11 抽 probe；Task 14 抽 model-test）。
3. Task 15–19 为应用类 CLI（依赖 Task 3/5/15；Task 16 依赖 15；Task 18 同时加 daemon 广播）。
4. Task 20–22 为 host-local（20 与 21 共享 guard `sessionDirAllowed` 签名，按 20→21→22 顺序执行；21 完成前 20 编译需同时加 guard 参数签名，已在 Task 20 注明）。
5. Task 23–27 为技能与种子（依赖 CLI 命令面已并入 `headless`/`invoke` 且 `creator-skills.test.ts` 断言全部通过）。
6. Task 28–31 为 GUI（Task 28 先落映射；29/30 依赖 28 与 bus；31 依赖 Task 18 的广播）。
7. Task 32 收口文档与全量门禁。

**关键验收（执行完所有任务后手工实证）**：
- 桌面端 acceptEdits 会话点击任一「在会话中创建」→ 出现对应 `⟦   <skill>⟧` chip → 发送后无审批卡执行 `sunshinex ... --json`。
- 用户提出想法（如「用 deepseek 模型、高强度、只读」）→ agent 先预扫描并校验，可行则确认应用、不可行给替代；未提想法则列可用选项+推荐默认。
- 飞书通道 creator 输出可点击授权链接，用户点击授权后 `finish` 完成创建且报告无 appSecret。
- 远程 `ssh://` 会话：`exec host:'local'` 跑 `sunshinex paths --json` 成功；`write host:'local'` 写 `specDir` 并被 CLI `--consume-spec` 消费；越白名单路径按档位 ask/拒。

