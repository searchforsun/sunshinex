# 厂商中立规则层 P1 实施计划（GUI 验证杠杆化：gui-verify CLI + 功能地图 + cdp 清退）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 `scripts/gui-verify.mjs` 验证 CLI（up/doctor/drive/shot/down，自起 headless 浏览器真渲染驱动真 daemon）、三个可执行功能驱动器 + 4 个门控 stub 文档、`docs/VERIFY-GUI.md` 功能地图总纲，端到端跑通一个 feature 后按删除即无痕清退 9 个一次性 `cdp-*.mjs`。

**Architecture:** 纯 HTTP+CDP（复用既有 `ws` 依赖，零新增）：`up` 以隔离数据域（`SUNSHINEX_DATA_DIR` 指向 `.audit/gui-verify/data`）起真 daemon + 自起 headless Edge/Chrome（`--remote-debugging-port=0` → DevToolsActivePort 文件回读端口）→ CDP 驱动 `http://127.0.0.1:<port>` 真渲染页面；功能驱动器 = `scripts/gui-verify/features/<id>.mjs` 模块（导出 meta + drive(ctx)），`docs/verify-gui/features/<id>.md` 是人读镜像；证据（截图/日志）落 `.audit/gui-verify/`（gitignore，down 不删）。手动门（不进 `pnpm test`），但 CLI 行为有薄 wiring 测试在链内。

**Tech Stack:** node 内置 + 既有 `ws`；ESM `.mjs`；`node:test` + `spawnSync` wiring 测试；win32 先行（Edge/Chrome 候选档探测）。

**Spec:** `docs/superpowers/specs/2026-12-14-vendor-neutral-agent-rules-design.md` §3（P1）+ §3.4 验收

## Global Constraints

- 零新增 npm 依赖（`ws` 已在 dependencies）；纯 HTTP+CDP，**不碰 PTY**（win32 conpty 已知约束）
- 隔离铁律：daemon 必须以 `SUNSHINEX_DATA_DIR=<repo>/.audit/gui-verify/data` 起（§7 dev/test 专用槽）——**永不触用户 `~/.sunshinex`**；测试用 provider 数据一律 `TEST_` 前缀显式化（TECH-DEBT D 类）
- 证据存活：`.audit/gui-verify/` 进 `.gitignore`；`down` 清进程与 profile、**永不删证据**
- 手动门定位：gui-verify 不进 `pnpn test` 主链；wiring 测试（CLI 行为）进 `src/gui-verify.test.ts` 在链内
- Selectors 现定原则：驱动器写前必读对应 GUI 源文件取稳定锚（`data-tip` / 语义 class 优先，禁坐标）；文档与驱动器同源镜像
- 与并行 WIP 在途面零触碰；AGENTS.md 只加 §2 一行指针（门 ≤210 行 / ≤33,000B 不受胁）
- 提交前 `pnpm build`；提交信息 conventional + 中文详述

---

### Task 1: gui-verify 核心（up/doctor/shot/down + CDP 原语）+ wiring 测试

**Files:**
- Create: `scripts/gui-verify.mjs`（入口 + 子命令分发）
- Create: `scripts/gui-verify/lib.mjs`（原语库：浏览器探测/自起/CDP 连接/实例登记）
- Modify: `.gitignore`（追加 `.audit/`）
- Test: `src/gui-verify.test.ts`

**Interfaces:**
- Produces（Task 2/3 消费）:
  - CLI：`node scripts/gui-verify.mjs up|doctor|shot <name>|down`（exit 0=过）
  - lib 导出（features 驱动器经 ctx 间接消费，不直 import）：`connectCdp(port)` → `{ send(method, params), evalJs(expr), close() }`；`findBrowserExecutable()` → path；实例登记档 `.audit/gui-verify/instance.json`（`{pid, browserPid, port, dataDir, startedAt}`）
  - ctx 契约（Task 2 定版，Task 3 遵守）：`{ port, send, evalJs, shot(name), log }`

- [ ] **Step 1: 写 wiring 失败测试**

创建 `src/arch-check.test.ts` 同级的 `src/gui-verify.test.ts`：

```ts
import { spawnSync } from 'node:child_process';
import * as path from 'path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CLI = path.join(__dirname, '..', 'scripts', 'gui-verify.mjs');

function run(args: string[]): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30_000 });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('wiring: --help 列出五子命令并 exit 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  for (const sub of ['up', 'doctor', 'drive', 'shot', 'down']) assert.match(r.out, new RegExp(sub));
});

test('wiring: 未知子命令 exit 1 与用法提示', () => {
  const r = run(['nonsense']);
  assert.equal(r.status, 1);
  assert.match(r.out, /用法|usage/i);
});

test('wiring: 无实例时 doctor 报未起且 exit 1、down 干净退出 0', () => {
  // 独立审计目录注入，防读污染真实 .audit（env 槽为此 CLI 专用约定）
  const r1 = run(['doctor']);
  assert.equal(r1.status, 1);
  assert.match(r1.out, /未|not/i);
  const r2 = run(['down']);
  assert.equal(r2.status, 0);
});
```

注意：测试进程 cwd=repo 根；gui-verify 的审计目录解析相对脚本位置（`<repo>/.audit/gui-verify/`），doctor 无实例场景要求仓库根无 `instance.json` 残留——Task 2 起的实例用后必 down。

- [ ] **Step 2: 跑测试确认失败（脚本未建）**

Run: `pnpm test 2>&1 | grep -E "gui-verify" | head -6`
Expected: FAIL（MODULE_NOT_FOUND）

- [ ] **Step 3: 实现 scripts/gui-verify/lib.mjs + scripts/gui-verify.mjs**

`scripts/gui-verify/lib.mjs`（原语库）：

```js
/**
 * gui-verify 原语库：浏览器探测/自起、CDP 连接、实例登记（AGENTS.md §2 手动门，spec 2026-12-14 P1）。
 * 零新增依赖（ws 已在）；纯 HTTP+CDP 不碰 PTY；数据域恒隔离（SUNSHINEX_DATA_DIR → .audit/gui-verify/data）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

export const REPO = path.resolve(import.meta.dirname, '..', '..');
export const AUDIT = path.join(REPO, '.audit', 'gui-verify');
export const REGISTRY = path.join(AUDIT, 'instance.json');

const BROWSER_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];

export function findBrowserExecutable() {
  return BROWSER_CANDIDATES.find((p) => fs.existsSync(p));
}

export function readRegistry() {
  try {
    return JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
  } catch {
    return null;
  }
}

export function writeRegistry(reg) {
  fs.mkdirSync(AUDIT, { recursive: true });
  fs.writeFileSync(REGISTRY, JSON.stringify(reg, null, 1));
}

export function clearRegistry() {
  try {
    fs.rmSync(REGISTRY, { force: true });
  } catch { /* 不存在即目标态 */ }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 等待 DevToolsActivePort 文件回读调试端口（headless 自起唯一可信端口源） */
async function waitDevtoolsPort(profileDir, timeoutMs = 15_000) {
  const file = path.join(profileDir, 'DevToolsActivePort');
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const [port] = fs.readFileSync(file, 'utf8').split('\n');
      if (port.trim()) return Number(port.trim());
    } catch { /* 未写盘继续等 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`DevToolsActivePort 未出现（${profileDir}）`);
}

export async function launchBrowser() {
  const exe = findBrowserExecutable();
  if (!exe) throw new Error('未找到 Edge/Chrome 可执行档（候选列表见 lib.mjs BROWSER_CANDIDATES）');
  const profileDir = path.join(AUDIT, 'browser-profile');
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(profileDir, { recursive: true });
  const child = spawn(exe, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--disable-gpu',
    'about:blank',
  ], { stdio: 'ignore' });
  const port = await waitDevtoolsPort(profileDir);
  return { child, port, profileDir };
}

/** CDP 会话：ws 长连一个 page target，send/evalJs 双原语（task 池 + 事件忽略） */
export async function connectCdp(debugPort, pageUrl) {
  const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('CDP 无 page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  let seq = 0;
  const pend = new Map();
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((res) => {
    const id = ++seq;
    pend.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(`evalJs 失败：${JSON.stringify(r.result.exceptionDetails).slice(0, 300)}`);
    return r.result?.result?.value;
  };
  if (pageUrl) {
    await send('Page.navigate', { url: pageUrl });
    await waitAppReady(evalJs);
  }
  return { ws, send, evalJs, close: () => ws.close() };
}

/** 应用就绪判定：readyState + GUI 根节点在场（可用≠进程应答） */
export async function waitAppReady(evalJs, timeoutMs = 20_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const ok = await evalJs(`document.readyState === 'complete' && !!document.querySelector('#root')`);
      if (ok) return;
    } catch { /* 导航中暂态 */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('GUI 页面就绪超时（#root 未出现）');
}

/** 起 daemon（隔离数据域）并解析回执端口；返回子进程与端口 */
export function launchDaemon(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const child = spawn(process.execPath, [path.join(REPO, 'dist', 'cli', 'index.js'), 'serve', '--port', '0'], {
    cwd: REPO,
    env: { ...process.env, SUNSHINEX_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { child, portPromise: parsePort(child) };
}

function parsePort(child) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('daemon 回执超时（未出现 listening 行）')), 30_000);
    child.stdout.on('data', (d) => {
      const m = d.toString().match(/listening at http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) { clearTimeout(t); resolve(Number(m[1])); }
    });
    child.on('exit', (code) => { clearTimeout(t); reject(new Error(`daemon 提前退出（exit ${code}）——检查 dist 是否在（pnpm build）`)); });
  });
}
```

`scripts/gui-verify.mjs`（入口）：

```js
#!/usr/bin/env node
/**
 * gui-verify：GUI 手动验证门（AGENTS.md §2；spec 2026-12-14 P1）——自起隔离 daemon+headless 浏览器，
 * 真渲染驱动真实用户路径，截图证据落 .audit/gui-verify/（down 不删证据）。
 * 用法：node scripts/gui-verify.mjs up|doctor|drive <feature>|shot <name>|down [--help]
 * 功能驱动器：scripts/gui-verify/features/<id>.mjs（导出 { id, description, drive(ctx) }）；人读镜像 docs/verify-gui/features/<id>.md。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUDIT, REPO, readRegistry, writeRegistry, clearRegistry,
  launchBrowser, launchDaemon, connectCdp, alive,
} from './gui-verify/lib.mjs';

const USAGE = `用法：node scripts/gui-verify.mjs <up|doctor|drive <feature>|shot <name>|down> [--help]
  up              起隔离 daemon + headless 浏览器并登记（幂等：健康实例在场则提示已起）
  doctor          只读探活：daemon/端口/浏览器/页面四查
  drive <feature> 执行功能驱动器（scripts/gui-verify/features/<id>.mjs）
  shot <name>     截图证据 → .audit/gui-verify/
  down            停自起实例（证据保留）`;

const [, , cmd, ...rest] = process.argv;
if (cmd === '--help' || cmd === undefined) { console.log(USAGE); process.exit(cmd === undefined ? 1 : 0); }

async function ensureUp() {
  const reg = readRegistry();
  if (reg && alive(reg.pid) && alive(reg.browserPid)) return { reg, existing: true };
  if (reg) clearRegistry();
  if (!fs.existsSync(path.join(REPO, 'dist-gui', 'index.html'))) {
    throw new Error('dist-gui 不在——先跑 pnpm gui:build（daemon 服务静态产物）');
  }
  const dataDir = path.join(AUDIT, 'data');
  const { child: daemon, portPromise } = launchDaemon(dataDir);
  const port = await portPromise;
  const browser = await launchBrowser();
  const cdp = await connectCdp(browser.port, `http://127.0.0.1:${port}/`);
  const reg = {
    pid: daemon.pid, browserPid: browser.child.pid, browserDebugPort: browser.port,
    port, dataDir, startedAt: new Date().toISOString(),
  };
  writeRegistry(reg);
  return { reg, cdp, existing: false };
}

async function withCdp(fn) {
  const { reg, cdp, existing } = await ensureUp();
  const session = cdp ?? await connectCdp(reg.browserDebugPort, `http://127.0.0.1:${reg.port}/`);
  try {
    return await fn(reg, session, existing);
  } finally {
    session.close();
  }
}

async function main() {
  if (cmd === 'up') {
    const { reg, existing } = await ensureUp();
    console.log(existing ? `已在（daemon :${reg.port}，pid ${reg.pid}）` : `已起：daemon http://127.0.0.1:${reg.port}/（pid ${reg.pid}）· 浏览器 headless（pid ${reg.browserPid}）· 数据域 ${reg.dataDir}`);
    process.exit(0);
  }
  if (cmd === 'doctor') {
    const reg = readRegistry();
    if (!reg) { console.error('doctor: 无实例登记（先 up）'); process.exit(1); }
    const checks = {
      daemonAlive: alive(reg.pid),
      portResponds: await fetch(`http://127.0.0.1:${reg.port}/`).then((r) => r.ok).catch(() => false),
      browserAlive: alive(reg.browserPid),
      pageReady: false,
    };
    try {
      const cdp = await connectCdp(reg.browserDebugPort);
      checks.pageReady = await cdp.evalJs(`document.readyState === 'complete' && !!document.querySelector('#root')`);
      cdp.close();
    } catch { /* 浏览器死则 false */ }
    console.log(`doctor: daemon=${checks.daemonAlive} port(${reg.port})=${checks.portResponds} browser=${checks.browserAlive} pageReady=${checks.pageReady}`);
    process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
  }
  if (cmd === 'shot') {
    const name = rest[0];
    if (!name) { console.error('shot 需要名称：shot <name>'); process.exit(1); }
    await withCdp(async (reg, session) => {
      const r = await session.send('Page.captureScreenshot', { format: 'png' });
      const file = path.join(AUDIT, `${Date.now()}-${name}.png`);
      fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
      console.log(`shot: ${file}`);
    });
    process.exit(0);
  }
  if (cmd === 'drive') {
    const id = rest[0];
    const featurePath = path.join(import.meta.dirname, 'gui-verify', 'features', `${id}.mjs`);
    if (!id || !fs.existsSync(featurePath)) {
      const have = fs.existsSync(path.join(import.meta.dirname, 'gui-verify', 'features'))
        ? fs.readdirSync(path.join(import.meta.dirname, 'gui-verify', 'features')).map((f) => f.replace(/\.mjs$/, '')).join(', ') : '（无）';
      console.error(`drive: 未知功能 ${id ?? '（缺参）'}——可用：${have}；人读镜像 docs/verify-gui/features/`);
      process.exit(1);
    }
    const mod = await import(fileURLToPath(featurePath));
    await withCdp(async (reg, session) => {
      const ctx = {
        port: reg.port, send: session.send, evalJs: session.evalJs,
        shot: async (name) => {
          const r = await session.send('Page.captureScreenshot', { format: 'png' });
          const file = path.join(AUDIT, `${Date.now()}-${id}-${name}.png`);
          fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
          console.log(`  shot: ${path.basename(file)}`);
        },
        log: (m) => console.log(`  ${m}`),
      };
      console.log(`drive ${id}: ${mod.description ?? ''}`);
      await mod.drive(ctx);
      console.log(`drive ${id}: PASS`);
    });
    process.exit(0);
  }
  if (cmd === 'down') {
    const reg = readRegistry();
    if (!reg) { console.log('down: 无实例在（证据保留于 .audit/gui-verify/）'); process.exit(0); }
    for (const pid of [reg.browserPid, reg.pid]) {
      try { process.kill(pid); } catch { /* 已死即目标态 */ }
    }
    clearRegistry();
    console.log(`down: 已停（daemon pid ${reg.pid} / 浏览器 pid ${reg.browserPid}）——证据保留 .audit/gui-verify/`);
    process.exit(0);
  }
  console.error(`未知子命令 ${cmd}\n${USAGE}`);
  process.exit(1);
}

main().catch((e) => { console.error(`gui-verify: ${e.message}`); process.exit(1); });
```

`.gitignore` 追加一行：

```gitignore
.audit/
```

- [ ] **Step 4: 跑测试与实跑验证**

```bash
pnpm test 2>&1 | grep -E "gui-verify" | head -6   # 期望 3 例全绿
pnpm build
node scripts/gui-verify.mjs up        # 期望：daemon+浏览器起、登记出档（需 dist 与 dist-gui 在）
node scripts/gui-verify.mjs doctor    # 期望：四查全 true，exit 0
node scripts/gui-verify.mjs shot smoke
node scripts/gui-verify.mjs down      # 期望：两进程停、截图仍在
ls .audit/gui-verify/                 # 期望：instance.json 已清、smoke 截图在
```

若 `up` 卡在 daemon 回执：确认 `pnpm build` 产物 dist/cli/index.js 在；若页面就绪超时：检查 dist-gui/index.html 在（`pnpm gui:build`）。

- [ ] **Step 5: 提交**

```bash
git add scripts/gui-verify.mjs scripts/gui-verify/lib.mjs src/gui-verify.test.ts .gitignore
git commit -m "feat(scripts): gui-verify.mjs GUI 手动验证门核心——up(隔离数据域起真 daemon+SUNSHINEX_DATA_DIR 恒指 .audit+headless Edge/Chrome 自起 remote-debugging-port=0 经 DevToolsActivePort 回读)/doctor 四查(daemon/端口/浏览器/页面就绪≠进程应答)/shot 截图证据/down 停进程不删证据+instance.json 登记幂等；CDP 原语库 lib.mjs(连接/evalJs/waitAppReady #root 就绪判定)零新增依赖复用 ws；wiring 测试 3 例挂 pnpm test 链（spec 2026-12-14-vendor-neutral-agent-rules P1 Task1；纯 HTTP+CDP 不碰 PTY）"
```

---

### Task 2: 驱动器框架 + settings-providers 驱动器 + P1 验收证据链

**Files:**
- Modify: `scripts/gui-verify.mjs`（drive 路由已含；本任务只补 features 目录首件）
- Create: `scripts/gui-verify/features/settings-providers.mjs`
- Create: `.audit/gui-verify/`（证据，不入库）

**Interfaces:**
- Consumes: Task 1 的 ctx 契约 `{ port, send, evalJs, shot, log }`
- Produces: 驱动器模块形态约定 `{ id, description, async drive(ctx) }`（Task 3 全体驱动器遵守）

- [ ] **Step 1: 读源定 selectors**

读 `gui/src/settings/ProvidersPane.tsx`（及其容器 SettingsShell.tsx 的页签定位），登记稳定锚：设置入口钮（`data-tip`）、Providers 页签、新增供应商钮、表单字段（name/baseUrl/apiKey）、保存与删除钮。全部走 `data-tip`/语义 class，禁坐标。

- [ ] **Step 2: 写驱动器**

`scripts/gui-verify/features/settings-providers.mjs`——驱动真实用户路径（表单 CRUD 四态：新建→保存→行在→编辑→删除→行灭），全部 evalJs DOM 断言 + 每态 shot；测试数据 `TEST_` 前缀显式化（如 name=`TEST-provider-1`、baseUrl=`https://TEST.example.invalid`、apiKey=`TEST-key`）。骨架（selectors 由 Step 1 实测填充）：

```js
/** 设置·供应商面板 CRUD 驱动器（隔离数据域内 TEST_ 数据；人读镜像 docs/verify-gui/features/settings-providers.md） */
export const id = 'settings-providers';
export const description = '设置→供应商：新增/保存/编辑/删除四态与表单校验';

export async function drive(ctx) {
  const { evalJs, shot, log } = ctx;
  // 1. 打开设置（selector 来自 ProvidersPane/SettingsShell 实测）
  // 2. 切到供应商页签，shot('pane')
  // 3. 新增：点新建钮→填 TEST_ 三字段→保存→断言行在（读 DOM 文本）→shot('added')
  // 4. 编辑：改 name→保存→断言行文本更新→shot('edited')
  // 5. 删除：确认流（若有二级确认按实况走）→断言行灭→shot('deleted')
  // 每步断言失败即 throw（drive 路由 catch 后非零退出）
}
```

- [ ] **Step 3: P1 验收证据链实跑**

```bash
pnpm build && pnpm gui:build   # daemon 与静态产物新鲜
node scripts/gui-verify.mjs up
node scripts/gui-verify.mjs doctor
node scripts/gui-verify.mjs drive settings-providers
node scripts/gui-verify.mjs down
ls .audit/gui-verify/          # 期望：本功能 3+ 张截图在档
```

Expected: `drive settings-providers: PASS`，证据链完整（这是 spec §3.4 验收 1 的实体）。中途失败：修驱动器（selectors 实测偏差）而非改产品代码——发现产品真 bug 则停下报告。

- [ ] **Step 4: 提交**

```bash
git add scripts/gui-verify/features/settings-providers.mjs
git commit -m "feat(scripts): gui-verify 首个功能驱动器 settings-providers——设置→供应商 CRUD 四态真实用户路径（TEST_ 数据隔离数据域/每态 DOM 断言+截图证据）+驱动器模块形态定版（{id,description,drive(ctx)}，ctx=port/send/evalJs/shot/log）——P1 验收证据链跑通（spec P1 Task2）"
```

---

### Task 3: 三个功能驱动器（sidebar-collapse 迁移件 / welcome-composer / 其余门控判定）

**Files:**
- Create: `scripts/gui-verify/features/settings-sidebar-collapse.mjs`（9 个 cdp 脚本视口阶跃扫描的迁移落点）
- Create: `scripts/gui-verify/features/welcome-composer.mjs`
- Create: `scripts/gui-verify/features/` 其余 stub 判定（见 Step 3——可驱动的落驱动器，不可驱动的落门控说明）

**Interfaces:**
- Consumes: Task 2 的驱动器形态与 ctx 契约
- Produces: 可执行驱动器共 3 个（Task 4 文档镜像它们）

- [ ] **Step 1: settings-sidebar-collapse（cdp-scan 迁移件）**

把 `scripts/cdp-scan.mjs` 的视口阶跃扫描逻辑迁为驱动器：`Emulation.setDeviceMetricsOverride` 宽度序列扫一遍，读 `.sx-settings-menu` 的 collapsed 类与宽度，断言断点带行为（≥1122 展开 / <1002 收起 / 中间带宽容忍），收起/展开各 shot。迁移时以 lib 原语重写（cdp-scan 的 20 行样板收进 lib.mjs 已有 send/evalJs）。断言失败阈值沿用原脚本 expect 逻辑。

- [ ] **Step 2: welcome-composer**

读 `gui/src/pages/`（WelcomeComposer/use-welcome-persisted 相关）取 selectors。驱动：输入 goal 草稿 → 刷新页面 → 断言草稿经持久化回灌 → shot；点发送 → 无 provider 场景断言错误可见态（错误气泡/toast，读实际实现）→ shot。不依赖真模型回复——发送错误路径本身是真实 UI 行为。

- [ ] **Step 3: 其余 spec 功能逐个判定落位**

spec 列的其余四件逐个判定（判定写进各文档 Gotchas）：
- `chat-entity-chips`：需要既有会话数据（隔离域空数据）→ 若欢迎页即可建会话产生实体则落驱动器，否则 stub 文档（门控=需会话数据，说明如何手动准备）
- `task-dag`：需要 agentTeams 板数据 → stub 文档（门控=需团队数据；jsdom e2e 已覆盖其交互面）
- `sunx-fleet-groups`：需要 sunx 会话与群数据 → stub 文档
- `remote-ssh` / `browser-tabs`：remote-ssh 需真 SSH 主机（手动门中门）；browser-tabs 是 Electron `<webview>` 面——**纯浏览器 CDP 不可达**（架构性门控，写明归桌面壳冒烟 shell:smoke 覆盖）

可驱动的照 Task 2 形态落 `.mjs`；不可驱动的本任务只留判定记录（文档在 Task 4 写）。

- [ ] **Step 4: 实跑 + 提交**

```bash
node scripts/gui-verify.mjs up && node scripts/gui-verify.mjs drive settings-sidebar-collapse && node scripts/gui-verify.mjs drive welcome-composer && node scripts/gui-verify.mjs down
git add scripts/gui-verify/features/
git commit -m "feat(scripts): gui-verify 驱动器三件——settings-sidebar-collapse（9 个 cdp 脚本视口阶跃扫描迁移落点：Emulation sweep+断点带断言+双态截图）/welcome-composer（草稿持久化回灌+无 provider 发送错误路径，不依赖真模型）/其余四件门控判定落定（实体芯片·任务图·Sunx 群=需数据门控；remote-ssh=真主机门控；browser-tabs=Electron webview 架构性门控归 shell:smoke）（spec P1 Task3）"
```

---

### Task 4: docs/VERIFY-GUI.md 总纲 + 8 份功能文档 + 登记

**Files:**
- Create: `docs/VERIFY-GUI.md`
- Create: `docs/verify-gui/features/{settings-providers,settings-sidebar-collapse,welcome-composer,chat-entity-chips,task-dag,sunx-fleet-groups,remote-ssh,browser-tabs}.md`（3 实驱镜像 + 5 门控；spec 列 7 + cdp 迁移新增 1 = 8）
- Modify: `AGENTS.md`（§2 指针行）、`README.md`（导航行）

**Interfaces:**
- Consumes: 三个实驱驱动器的实际步骤（文档与代码同源镜像）
- Produces: 冷启动 agent 可独立执行的验证手册（spec §3.4 验收 3）

- [ ] **Step 1: 总纲 docs/VERIFY-GUI.md**

五节：是什么（GUI 手动验证门定位与手动门口径）/ 启动方式（五子命令用法，链 `pnpm gui:build` + `pnpm build` 前置）/ 证据规范（`.audit/gui-verify/`、截图命名、down 不删证据）/ 功能地图索引（8 件表格：id、驱动状态=可执行|门控、门控条件）/ 驱动器约定（`features/<id>.mjs` 形态、ctx 契约、新增驱动器流程：读源取锚→写驱动→镜像文档→实跑三证）。

- [ ] **Step 2: 8 份功能文档（每份四节）**

四节固定：**是什么**（用户视角一句话）/ **如何到达**（用户 POV 操作路径）/ **怎么驱动**（`node scripts/gui-verify.mjs drive <id>` + 驱动步骤镜像 + 证据产物清单）/ **陷阱（Gotchas）**。可执行三份的步骤从驱动器代码逐段镜像；门控五份的 Gotchas 写明门控条件与人工准备路径（数据准备/SSH 主机/shell:smoke 归属）。

- [ ] **Step 3: AGENTS.md §2 指针行 + README 导航行**

AGENTS.md §2 的单行指针段落追加一句：`GUI 验证手动门（gui-verify：up/doctor/drive/shot/down）唯一登记 docs/VERIFY-GUI.md`。README 导航表加 `| docs/VERIFY-GUI.md | GUI 验证手册（gui-verify CLI + 功能地图） |`。门核对：`wc -l AGENTS.md` ≤210、`wc -c` ≤33,000。

- [ ] **Step 4: 冷启动可读性自查 + 提交**

自查口径：只拿着 docs/VERIFY-GUI.md（不看本计划）能否走通 `pnpm gui:build → pnpm build → up → doctor → drive settings-providers → down`？补齐任何缺失的前置说明。

```bash
pnpm build
git add docs/VERIFY-GUI.md docs/verify-gui/ AGENTS.md README.md
git commit -m "docs(verify): gui-verify 功能地图总纲+八份功能文档（三实驱镜像/五门控 Gotchas 写明条件与归属）——冷启动 agent 可独立执行的 GUI 验证手册；AGENTS.md §2 单行指针+README 导航登记（spec P1 Task4）"
```

---

### Task 5: cdp-*.mjs 清退 + P1 全量验收

**Files:**
- Delete: `scripts/cdp-collapse-geom.mjs` `scripts/cdp-divider.mjs` `scripts/cdp-flap.mjs` `scripts/cdp-gear.mjs` `scripts/cdp-probe.mjs` `scripts/cdp-scan.mjs` `scripts/cdp-trace.mjs` `scripts/cdp-trace2.mjs` `scripts/cdp-trace3.mjs`（9 件）

**Interfaces:**
- Consumes: Task 3 的 settings-sidebar-collapse 驱动器（迁移落点）
- Produces: 零一次性脚本残留；spec §3.4 全项证据

- [ ] **Step 1: 迁移对账（删除前最后一读）**

逐个重读 9 件，产出对账清单（写进提交信息或临时对账表）：每件的「有价值逻辑」及其迁移落点——预期形态：WS 样板 → lib.mjs；视口阶跃扫描+断点断言 → settings-sidebar-collapse 驱动器；RO/MutationObserver 监视器配方（trace 家族）→ settings-sidebar-collapse 文档 Gotchas（「深度时序诊断配方」段落，供未来复发时复制）。若发现未迁移的有价值逻辑：先补进驱动器/文档再删。

- [ ] **Step 2: 删除 + 引用归零**

```bash
git rm scripts/cdp-collapse-geom.mjs scripts/cdp-divider.mjs scripts/cdp-flap.mjs scripts/cdp-gear.mjs scripts/cdp-probe.mjs scripts/cdp-scan.mjs scripts/cdp-trace.mjs scripts/cdp-trace2.mjs scripts/cdp-trace3.mjs
grep -rn "cdp-collapse\|cdp-divider\|cdp-flap\|cdp-gear\|cdp-probe\|cdp-scan\|cdp-trace" scripts/ docs/ src/ gui/src AGENTS.md README.md 2>/dev/null   # 期望：零命中（src/serve/cdp-facade.ts 是产品代码不涉）
pnpm build && pnpm test && pnpm selfcheck   # 全绿
```

- [ ] **Step 3: spec §3.4 验收逐条对账 + 提交**

```bash
# 验收 1：任一 feature 端到端证据（Task 2 已产；此处复核证据文件在档）
ls .audit/gui-verify/*settings-providers* | wc -l   # 期望 ≥3
# 验收 3：冷启动可读（Task 4 自查记录引用）
git add -A
git commit -m "chore(scripts): 9 个一次性 cdp 探针脚本清退——同一调试事件（侧栏收起几何）的一次性探针族，有价值逻辑迁移对账：WS 样板→gui-verify/lib.mjs、视口阶跃扫描+断点断言→settings-sidebar-collapse 驱动器、RO/类名监视配方→该功能文档 Gotchas 深诊段；引用 grep 归零（src/serve/cdp-facade.ts 为产品代码不涉）；删除即无痕 git 历史留证（spec P1 Task5；验收后 P1 闭环）"
```

- [ ] **Step 4: P1 验收对账（spec §3.4）**

1. 任一 feature 端到端证据在档（命令序列 + 截图 + 退出码）→ Task 2 证据 + 本任务复核
2. 9 个旧脚本删除引用归零；build+test+selfcheck 绿 → Step 2
3. 冷启动 agent 可按文档独立验证 → Task 4 Step 4 自查记录

---

## 验收对照（spec §3.4 → 任务）

| spec 验收项 | 任务 |
|---|---|
| 1. 任一 feature 端到端证据（命令序列+截图+退出码） | Task 2 Step 3 / Task 5 Step 3 |
| 2. 9 旧脚本删除引用归零；build+test+selfcheck 绿 | Task 5 Step 2 |
| 3. 冷启动 agent 按 AGENTS.md 指针+VERIFY-GUI 独立验证 | Task 4 Step 3–4 |
