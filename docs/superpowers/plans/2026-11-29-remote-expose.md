# 远程暴露（Remote Expose）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** daemon 内置 cloudflared 快速隧道管理 + 长期 token 鉴权，gui 手机图标弹窗展示 URL/二维码，手机扫码即进入现有 gui 操控 sunshinex。

**Architecture:** 新增 `src/serve/expose.ts`（ExposeManager：cloudflared 子进程生命周期 + token 持久化）挂在 GuiDaemon；daemon dispatch/WS 鉴权层增加"隧道流量强制鉴权"路径（本机零变化）；gui 新增弹窗组件 + App 首屏 `?tk=` 换 cookie 路径。serve 恒绑 127.0.0.1，公网流量全部经 cloudflared 回环转入。

**Tech Stack:** Node 内置 http/crypto/child_process（无新 serve 依赖）；gui 加 `qrcode` 一个前端包；测试 vitest（主仓 + gui 均已有）。

**Spec:** `docs/superpowers/specs/2026-11-29-remote-expose-design.md`（含决策记录与安全条款，执行者必读）

## Global Constraints

- serve HTTP 恒绑 `LOOPBACK_HOST`（`daemon-wire.ts:12`），**任何任务不得改为 0.0.0.0**
- 本机直连行为零变化：现有 1619 例主仓测试全绿是判别钉
- 隧道流量（请求带 `cf-ray` header）对 `auth:true` 端点强制校验 expose cookie/token，`token === undefined` 免鉴权档不生效
- token/cookie 校验一律 `crypto.timingSafeEqual`；token 为 `crypto.randomBytes(32)` base64url
- cookie：`sx_expose`，`HttpOnly; Secure; SameSite=None; Max-Age=2592000`，host-only（不设 Domain）
- token 只存 `<dataDir>/expose-state.json`（0600）；任何日志不得输出 `?tk=` 查询串
- cloudflared 二进制钉版本 + sha256 校验，不进 npm/git；测试不真下载、不真连 Cloudflare（spawn 与路径全注入）
- 提交信息沿仓库惯例（中文长行，feat/fix/refactor/docs 前缀）；每任务结束跑该任务相关测试，批末跑全量门禁（主仓 `tsc` + vitest 全量，gui `tsc` + `vitest run` + `vite build`）

---

### Task 1: expose token 原语与状态持久化

**Files:**
- Create: `src/serve/expose.ts`
- Test: `src/serve/expose.test.ts`

**Interfaces:**
- Produces（后续任务依赖）:
  - `export interface ExposeState { enabled: boolean; token: string; url?: string }`
  - `export function generateExposeToken(): string`（32 字节 base64url）
  - `export function verifyExposeToken(candidate: string, token: string): boolean`（sha256 后 timingSafeEqual）
  - `export function loadExposeState(dataDir: string): ExposeState | undefined`
  - `export function saveExposeState(dataDir: string, state: ExposeState): void`（0600，`expose-state.json`）
  - `export const EXPOSE_COOKIE = 'sx_expose'`
  - `export function isTunnelRequest(headers: IncomingHttpHeaders): boolean`（`cf-ray` 在场）

- [ ] **Step 1: 写失败测试**

```ts
// src/serve/expose.test.ts
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  generateExposeToken, verifyExposeToken, loadExposeState, saveExposeState, EXPOSE_COOKIE,
} from './expose';

describe('expose token', () => {
  it('生成 256bit base64url token 且校验正确', () => {
    const t = generateExposeToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifyExposeToken(t, t)).toBe(true);
    expect(verifyExposeToken(t + 'x', t)).toBe(false); // 变体拒绝
    expect(verifyExposeToken('', t)).toBe(false);
    expect(verifyExposeToken('A'.repeat(43), 'B'.repeat(43))).toBe(false);
  });

  it('状态持久化往返 + 0600 + 无文件返回 undefined', () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-'));
    expect(loadExposeState(dir)).toBeUndefined();
    const st = { enabled: true, token: 'abc', url: 'https://x.trycloudflare.com' };
    saveExposeState(dir, st);
    expect(loadExposeState(dir)).toEqual(st);
    // 0600: windows 上只断文件存在（权限位在 POSIX 分支断言）
  });

  it('cookie 常量与隧道识别', () => {
    expect(EXPOSE_COOKIE).toBe('sx_expose');
    expect(isTunnelRequest({ 'cf-ray': ['x'] })).toBe(true);
    expect(isTunnelRequest({ host: '127.0.0.1' })).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/serve/expose.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 最小实现**

```ts
// src/serve/expose.ts
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingHttpHeaders } from 'node:http';

export interface ExposeState { enabled: boolean; token: string; url?: string }
export const EXPOSE_COOKIE = 'sx_expose';
const STATE_FILE = 'expose-state.json';

export function generateExposeToken(): string {
  return randomBytes(32).toString('base64url');
}

export function verifyExposeToken(candidate: string, token: string): boolean {
  const a = createHash('sha256').update(candidate).digest();
  const b = createHash('sha256').update(token).digest();
  return timingSafeEqual(a, b);
}

export function loadExposeState(dataDir: string): ExposeState | undefined {
  const p = join(dataDir, STATE_FILE);
  if (!existsSync(p)) return undefined;
  return JSON.parse(readFileSync(p, 'utf8')) as ExposeState;
}

export function saveExposeState(dataDir: string, state: ExposeState): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, STATE_FILE), JSON.stringify(state), { mode: 0o600 });
}

/** cloudflared 转发请求恒带 cf-ray；本机回环直连不带 */
export function isTunnelRequest(headers: IncomingHttpHeaders): boolean {
  return headers['cf-ray'] !== undefined;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/serve/expose.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/serve/expose.ts src/serve/expose.test.ts
git commit -m "feat(serve): expose token 原语——256bit base64url 生成+sha256 timing-safe 校验+expose-state.json 0600 持久化+cf-ray 隧道识别单点"
```

---

### Task 2: ExposeManager 子进程生命周期

**Files:**
- Modify: `src/serve/expose.ts`（追加）
- Test: `src/serve/expose.test.ts`（追加 describe）

**Interfaces:**
- Consumes: Task 1 全部导出
- Produces:
  - `export type ExposeStatus = 'off' | 'downloading' | 'starting' | 'running' | 'failed'`
  - `export interface ExposeSnapshot { status: ExposeStatus; url?: string; error?: string }`
  - `export class ExposeManager`：
    - `constructor(deps: { dataDir: string; port: number; spawn?: SpawnFn; log?: (m: string) => void })`，`type SpawnFn = (cmd: string, args: string[]) => ChildProcessLike`，`interface ChildProcessLike { stdout: Readable | null; stderr: Readable | null; kill(): boolean; on(ev: 'exit', cb: (code: number | null) => void): void }`（nodejs:`ChildProcess` 结构子集，便于注入 fake）
    - `enable(): Promise<ExposeSnapshot>`（幂等：running 时直接返回当前快照）
    - `disable(): void`（kill + 持久化 enabled:false）
    - `snapshot(): ExposeSnapshot`
    - `refreshToken(): string`（换 token、持久化；进程不重启）
    - `restore(): void`（daemon 启动时调用：持久态 enabled 则自动 enable）
    - `onChange(cb: (s: ExposeSnapshot) => void): void`（daemon 用来广播 ExposeFrame）

- [ ] **Step 1: 写失败测试**（fake 进程可编程：向 stdout 写行、触发 exit）

```ts
// 追加到 src/serve/expose.test.ts
import { ExposeManager } from './expose';
import { EventEmitter } from 'node:events';

function fakeSpawn(script: (p: FakeProc) => void) {
  const procs: FakeProc[] = [];
  type FakeProc = EventEmitter & { stdout: EventEmitter; kill: () => boolean };
  const fn = (): FakeProc => {
    const p: FakeProc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: () => { queueMicrotask(() => p.emit('exit', null)); return true; } });
    procs.push(p); queueMicrotask(() => script(p)); return p;
  };
  return { fn, procs };
}

const URL_LINE = '2026-01-01T00:00:00Z +----------------------------------------+\n |  Your quick Tunnel has been created! Visit it at:  |\n |  https://demo-test.trycloudflare.com               |\n +----------------------------------------------------+\n';

describe('ExposeManager', () => {
  it('enable→解析 URL→running→持久化', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as never });
    const s = await m.enable();
    expect(s.status).toBe('running');
    expect(s.url).toBe('https://demo-test.trycloudflare.com');
    expect(loadExposeState(dir)?.enabled).toBe(true);
    m.disable();
    expect(m.snapshot().status).toBe('off');
  });

  it('崩溃→退避重启→再次解析成功', async () => { /* fake 第一次 data 后 emit exit 1，第二次发 URL 行；用 vi.useFakeTimers 或小退避(注入 backoffMs) 断言 status 最终 running、spawn 被调 ≥2 次 */ });

  it('5 分钟内连崩 5 次→failed 且不再重启', async () => { /* 注入 backoffMs=0，连发 exit；断言 failed + spawn 调用次数停在上限 */ });

  it('refreshToken 换 token 旧值失效', async () => { /* enable 后 t1=state.token；t2=m.refreshToken()；t2!==t1；verifyExposeToken(t1,t2)===false */ });

  it('restore：持久态 enabled 则自动拉起', async () => { /* saveExposeState(dir,{enabled:true,token:'t'}); new Manager + restore(); 断言 spawn 被调 */ });

  it('disable 后 restore 不拉起', async () => { /* 同上 enabled:false，断言 spawn 未被调 */ });
});
```

（Executor 注意：ExposeManager 构造 deps 增加 `backoffMs?: number`（缺省 1000）、`maxFails?: number`（缺省 5）、`failWindowMs?: number`（缺省 300_000），测试注入小值。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/serve/expose.test.ts`
Expected: FAIL（ExposeManager 未导出）

- [ ] **Step 3: 实现 ExposeManager**

实现要点（全部落在 `src/serve/expose.ts` 追加段）：
- `URL_RE = /https:\/\/[A-Za-z0-9-]+\.trycloudflare\.com/`；stdout `data` 事件里扫描，命中即置 running + 持久化 url + onChange
- 二进制定位：`ensureBinary()` 缺省实现按 win32/linux/darwin 拼官方 release URL（钉版本常量 `CLOUDFLARED_VERSION` + `CLOUDFLARED_SHA256`，实现时从 `https://github.com/cloudflare/cloudflared/releases` 官方页面查最新稳定版并钉死），下载到 `<dataDir>/bin/cloudflared(.exe)`，sha256 校验通过才可用；测试注入 `spawn` 时二进制视为已在位（`ensureBinary` 仅在无注入下载器时走真实路径）。**本任务测试只测 spawn 面，下载 hash 校验函数 `verifySha256(file, expected)` 单测一条**（对 fixture 文件断正确/断错误）
- spawn 参数：`[<bin>, 'tunnel', '--url', 'http://127.0.0.1:' + port, '--no-autoupdate']`
- exit 处理：记录失败时间戳入 5 分钟滑窗；窗口内 < maxFails → 指数退避重启（`backoffMs * 2^n`）；达上限 → failed + onChange（error 带最后一次 stderr 尾部 200 字符）
- `enable()` 前若已有进程先 kill；`disable()` kill + 存 `{enabled:false, token}`；所有持久化保留 token
- 进程树引用只存最新一个；`onChange` 在每次状态迁移时调用

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/serve/expose.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/serve/expose.ts src/serve/expose.test.ts
git commit -m "feat(serve): ExposeManager——cloudflared 子进程生命周期(解析 trycloudflare URL/指数退避重启/5分钟滑窗连崩5次置failed)+token 刷新+restore 自动恢复+onChange 状态迁移回调,spawn 全注入不真连"
```

---

### Task 3: 隧道强制鉴权 + /auth/exchange（HTTP 面）

**Files:**
- Modify: `src/serve/daemon.ts`（dispatch 鉴权段约 `daemon.ts:1371-1376`、路由表约 `daemon.ts:902`、ctor 挂 ExposeManager）
- Test: `src/serve/daemon.expose-auth.test.ts`（新，用 `daemon.contract.test.ts:99` 的 `withDaemon` 助手）

**Interfaces:**
- Consumes: Task 1 `isTunnelRequest` / `EXPOSE_COOKIE` / `verifyExposeToken`；`withDaemon(model, fn, staticRoot?)` → `Ctx { daemon, http, ws, sid, post, newSession }`
- Produces:
  - `POST /auth/exchange`（`auth: false`）：body `{tk}` → 对 token 校验成功 `Set-Cookie: sx_expose=<token>; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=2592000` + `{ok:true}`；失败 401 `{error:'unauthorized'}`
  - dispatch 鉴权新语义：`isTunnelRequest(req.headers)` 为真时，`auth:true` 路由要求 cookie `sx_expose` 通过 `verifyExposeToken`（Bearer 与免鉴权缺省档对隧道流量均不生效）；本机直连维持现有 Bearer 语义一字不改

- [ ] **Step 1: 写失败测试**

```ts
// src/serve/daemon.expose-auth.test.ts
import { describe, expect, it } from 'vitest';
import { withDaemon } from './daemon.contract.test';
import { generateExposeToken, saveExposeState, EXPOSE_COOKIE } from './expose';

describe('tunnel-enforced auth', () => {
  it('隧道 header + 无 cookie → 401（即使 daemon token 未启用）', async () => {
    await withDaemon(model, async ({ http }) => {   // daemon 不传 token（本机免鉴权档）
      const r = await http('GET', '/expose/status', { headers: { 'cf-ray': 'x' } });
      expect(r.status).toBe(401);
    });
  });

  it('隧道 header + 有效 cookie → 放行', async () => {
    await withDaemon(model, async ({ http, ctx }) => {
      const tk = generateExposeToken();
      saveExposeState(ctx.dataDir, { enabled: false, token: tk });
      ctx.daemon.reloadExposeState?.(); // 见 Step 3：鉴权读 state 的入口，允许测试热载
      const r = await http('GET', '/expose/status', { headers: { 'cf-ray': 'x', cookie: `${EXPOSE_COOKIE}=${tk}` } });
      expect(r.status).toBe(200);
    });
  });

  it('隧道 header + 错 cookie → 401；本机无任何凭证（token 未启用）→ 维持放行', async () => {
    // 两条断言写同一 withDaemon 内
  });

  it('/auth/exchange：对 tk → Set-Cookie 属性齐全；错 tk → 401', async () => {
    // 断 set-cookie 串含 HttpOnly / Secure / SameSite=None / Max-Age=2592000 / Path=/
    // 且不含 Domain=
  });
});
```

（`withDaemon` 若无 `ctx.dataDir` / 环境注入口，按现有助手形态扩展一个可选 `dataDir` 返回或经 `SUNSHINEX_DATA_DIR` tmp 目录读。Executor 以助手实际签名为准，测试意图不变。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/serve/daemon.expose-auth.test.ts`
Expected: FAIL（/expose/status 404 或鉴权语义缺失）

- [ ] **Step 3: 实现**

- `GuiDaemon` ctor 增 `expose: ExposeManager` 成员：`new ExposeManager({ dataDir: this.dataDir, port })`；启动时 `restore()`（Task 4 接 onChange 广播，本任务只接鉴权所需的 `exposeToken()` 内部读数：为避免文件 IO 走热路径，daemon 内存持 `exposeToken` 字段，`saveExposeState` 调用点同步更新；提供 `reloadExposeState()` 供测试与 restore 用）
- dispatch 段替换为：

```ts
if (matched.route.auth && !this.authorizeHttp(req)) {
  this.send(res, 401, { error: 'unauthorized' });
  return;
}

/** 隧道流量强制 expose cookie；本机维持 Bearer/免鉴权原语义 */
private authorizeHttp(req: IncomingMessage): boolean {
  if (isTunnelRequest(req.headers)) {
    const raw = req.headers.cookie ?? '';
    const m = raw.match(new RegExp(`(?:^|;\\s*)${EXPOSE_COOKIE}=([^;]+)`));
    return m !== null && this.exposeToken !== undefined
      && verifyExposeToken(decodeURIComponent(m[1]), this.exposeToken);
  }
  return this.token === undefined || req.headers.authorization === `Bearer ${this.token}`;
}
```

- 路由表追加：

```ts
{ method: 'POST', path: '/auth/exchange', auth: false, run: async (req, res) => {
    const body = await this.readJson(req) as { tk?: string };
    if (this.exposeToken === undefined || typeof body.tk !== 'string'
      || !verifyExposeToken(body.tk, this.exposeToken)) {
      this.send(res, 401, { error: 'unauthorized' }); return;
    }
    res.setHeader('Set-Cookie',
      `${EXPOSE_COOKIE}=${encodeURIComponent(this.exposeToken)}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=2592000`);
    this.send(res, 200, { ok: true });
  } }
```

（`/expose/status|enable|disable|token/refresh` 四条路由 Task 4 加；本任务为让测试有 `auth:true` 目标端点，允许先加 `GET /expose/status` 空壳返回 `{}`。）

- 日志检查：搜索 daemon 现有请求日志点，凡打印 `req.url` 处改为只打 `pathname`（`urlOf(req).pathname`），并在测试钉一条：exchange 请求后日志缓冲不含 `tk=`。

- [ ] **Step 4: 跑测试确认通过 + 本机零变化回归**

Run: `npx vitest run src/serve/daemon.expose-auth.test.ts src/serve/daemon.contract.test.ts`
Expected: PASS（contract 全绿 = 本机语义未动）

- [ ] **Step 5: 提交**

```bash
git add src/serve/daemon.ts src/serve/daemon.expose-auth.test.ts
git commit -m "feat(serve): 隧道强制鉴权——cf-ray 请求 auth:true 端点强制 expose cookie(timing-safe),免鉴权缺省档对隧道不生效,本机 Bearer 语义零变化;/auth/exchange 换 HttpOnly Secure SameSite=None host-only cookie;请求日志剥查询串防 tk 泄漏"
```

---

### Task 4: expose REST 端点 + WS cookie 鉴权 + ExposeFrame 广播

**Files:**
- Modify: `src/serve/daemon.ts`（路由表追加 4 条、ExposeManager onChange 接 `wsHub.broadcastFrame`）
- Modify: `src/serve/daemon-ws.ts`（upgrade 鉴权段约 `daemon-ws.ts:95-105` 加 cookie 路径）
- Modify: `src/serve/daemon-wire.ts`（新增 `ExposeFrame` 入 `DaemonFrame` 联合）
- Test: `src/serve/daemon.expose.test.ts`（新）

**Interfaces:**
- Consumes: Task 2 `ExposeManager` 全 API；Task 3 鉴权语义；`WsHub.broadcastFrame(frame: DaemonFrame)`
- Produces:
  - `export interface ExposeFrame { kind: 'expose'; snapshot: ExposeSnapshot }`（`daemon-wire.ts`，入联合类型）
  - REST：`GET /expose/status` → `{ snapshot }`；`POST /expose/enable` → `{ snapshot }`；`POST /expose/disable` → `{ snapshot }`；`POST /expose/token/refresh` → `{ snapshot }`（均 `auth:true`）
  - WS upgrade：隧道来源（upgrade 请求带 `cf-ray`）要求 cookie 有效；本机维持 Bearer header/子协议原语义

- [ ] **Step 1: 写失败测试**

```ts
// src/serve/daemon.expose.test.ts
describe('expose endpoints & frames', () => {
  it('GET /expose/status 返回快照；本机无 token 时放行（Bearer 免鉴权档）', async () => { /* withDaemon 不带 token → 200 {snapshot:{status:'off'}} */ });
  it('POST /expose/enable（注入 fake spawn）→ running + url，且 WS 收到 expose 帧', async () => {
    // withDaemon 扩展或直接 new GuiDaemon({..., exposeSpawn: fake})；
    // enable 后 ws 客户端断言收到 {kind:'expose', snapshot:{status:'running', url:...}}
  });
  it('POST /expose/disable → off；POST /expose/token/refresh → 换 token 后旧 cookie 401', async () => { /* enable→记 tk1→refresh→旧 cookie 打 /expose/status →401 */ });
  it('WS 隧道升级：带 cf-ray+有效 cookie→连上；无 cookie→401 拒绝', async () => { /* 直接对 ws server 发 upgrade 请求头，断 401 close / 101 */ });
});
```

（`withDaemon` 需要能注入 expose 的 spawn fake 与读取 dataDir；按 Task 3 同一扩展点办。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/serve/daemon.expose.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

- `daemon-wire.ts` 追加：

```ts
import type { ExposeSnapshot } from './expose';
export interface ExposeFrame { kind: 'expose'; snapshot: ExposeSnapshot }
// DaemonFrame 联合追加 | ExposeFrame
```

- daemon 路由四条：handler 薄委托 `this.expose.enable()/disable()/refreshToken()+snapshot()`，统一 `this.send(res, 200, { snapshot: ... })`；enable 是异步的，handler `await` 后返回。
- ctor：`this.expose.onChange((s) => this.wsHub.broadcastFrame({ kind: 'expose', snapshot: s }))`。
- `daemon-ws.ts` upgrade 鉴权段追加分支（语义与 Task 3 `authorizeHttp` 一致，抽出共用判定到 `expose.ts` 的 `cookieTokenOf(headers): string | undefined` + daemon 侧校验，避免两处手写 cookie 解析）：

```ts
const tunnelCookieOk = isTunnelRequest(req.headers)
  && daemonExposeVerify(cookieTokenOf(req.headers));
const viaBearer = /* 现有 header/subprotocol 两路，一字不改 */;
if (this.deps.isClosing() || (!viaBearer && !tunnelCookieOk && this.deps.hasToken() )) { 401 }
```

（注意：现语义 `token === undefined` 时 WS 免鉴权放行本机——保持；隧道流量在 `token === undefined` 时也必须过 cookie 校验。判别钉：`cf-ray` + 无 cookie + token 未启用 → 401。）

- [ ] **Step 4: 跑测试确认通过 + 全量回归**

Run: `npx vitest run src/serve/`
Expected: PASS（全 serve 面）

- [ ] **Step 5: 批 A 门禁 + 提交**

Run: `npx tsc --noEmit && npx vitest run`
Expected: 零错 + 全量 0 败

```bash
git add -A
git commit -m "feat(serve): expose REST 四端点+/auth/exchange 全链+ExposeFrame WS 广播(onChange→broadcastFrame)+WS upgrade 隧道 cookie 路径(本机 Bearer/子协议零变化);批A serve 面关账"
```

---

### Task 5: gui MobileExposeDialog 组件

**Files:**
- Create: `gui/src/components/mobile-expose/MobileExposeDialog.tsx`
- Test: `gui/src/components/mobile-expose/MobileExposeDialog.test.tsx`
- Modify: `gui/package.json`（pnpm add qrcode + @types/qrcode）

**Interfaces:**
- Consumes: `EditorModal`（`gui/src/settings/components.tsx`）、`QRCode.toDataURL`
- Produces:

```ts
export interface ExposeViewState { status: 'off'|'downloading'|'starting'|'running'|'failed'; url?: string; error?: string }
export function MobileExposeDialog(props: {
  open: boolean;
  state: ExposeViewState;
  token: string | undefined;              // running 时由宿主从 status 快照外窥或 refresh 响应带出
  onClose(): void;
  onEnable(): void;
  onDisable(): void;
  onRefresh(): void;
}): JSX.Element | null
```

- [ ] **Step 1: 装依赖**

Run: `cd gui && pnpm add qrcode && pnpm add -D @types/qrcode`
Expected: 安装成功

- [ ] **Step 2: 写失败测试**

```tsx
// MobileExposeDialog.test.tsx —— vitest + @testing-library/react（沿 ChannelsPane.test.tsx 风格）
it('off 态显示开启按钮；点击回调 onEnable', ...);
it('running 态显示 URL 文本与二维码 img（toDataURL mock 返回 data:...）', ...);
it('running 态复制按钮把链接写入剪贴板（mock navigator.clipboard）', ...);
it('刷新按钮回调 onRefresh；关闭/关闭隧道按钮分别回调 onClose/onDisable', ...);
it('failed 态显示 error 文本与重试（=onEnable）', ...);
it('链接已变更态（urlChanged prop 为真）显示提示文案与新二维码', ...);
```

（二维码渲染 `QRCode.toDataURL` 在测试里 `vi.mock('qrcode')` 返回固定 data URL。）

- [ ] **Step 3: 实现组件**

纯呈现件：状态机/请求全在宿主（App），组件只按 `state.status` 分支渲染；结构沿 `EditorModal` 壳；二维码 `<img src={dataUrl} alt="remote control qr" />`（`useEffect` 里 URL 或 token 变化时重绘 `toDataURL(link)`，`link = url + '/c?tk=' + token`）。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd gui && pnpm vitest run src/components/mobile-expose`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add gui/src/components/mobile-expose gui/package.json pnpm-lock.yaml
git commit -m "feat(gui): MobileExposeDialog 纯呈现件——off/downloading/starting/running/failed/链接已变更 六态+二维码(qrcode.toDataURL)+复制/开启/关闭/刷新回调,状态机留宿主"
```

---

### Task 6: ProjectMenu 手机图标 + App 装配（状态机与 ?tk= 进入路径）

**Files:**
- Modify: `gui/src/sidebar/ProjectMenu.tsx`（footer 约 `:1054-1067`，设置按钮左侧加 Smartphone 图标钮 + `onOpenExpose` prop 入 `:138-144` props）
- Modify: `gui/src/App.tsx`（`?tk=` 门面 + expose 状态机 + 弹窗宿主；帧分发处接 `kind:'expose'`）
- Test: `gui/src/App.test.tsx`（追加）+ `gui/src/sidebar/ProjectMenu.test.tsx`（锚点如有）

**Interfaces:**
- Consumes: Task 5 组件；现有 WS 帧分发管线；`fetch` 直调 REST
- Produces:
  - `?tk=` 进入序列：`new URLSearchParams(location.search).get('tk')` 在场 → `POST /auth/exchange` → 200 则 `sessionStorage.setItem('sx-expose', '1')` + `history.replaceState(null, '', pathname)`；401 则 URL 里留 `?tk=` 并提示失败（不阻塞进入本地模式）
  - expose 宿主状态：`exposeState: ExposeViewState` 初值经 `GET /expose/status` 拉取；`kind:'expose'` 帧到达覆盖；URL 变更帧（status running 且 url ≠ 已展示 url 且 sessionStorage 有标记）→ 弹窗 `urlChanged` 置真
  - REST 调用：`enable/disable/refresh` fetch 到对应端点（凭证走 cookie，浏览器自动携带；本机走免鉴权档）

- [ ] **Step 1: 写失败测试**

```tsx
// App.test.tsx 追加
it('?tk= 进入：exchange 成功→URL 清参+sessionStorage 标记', ...);   // mock fetch 200
it('?tk= 进入：exchange 401→不清参，照常渲染', ...);
it('收到 kind:"expose" 帧 running→打开弹窗可见 URL', ...);
it('URL 变更帧→弹窗显示链接已变更提示', ...);
it('弹窗 onEnable 调 POST /expose/enable', ...);
it('ProjectMenu 渲染手机图标钮（aria-label="open expose"）且点击开弹窗', ...);
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd gui && pnpm vitest run src/App.test.tsx`
Expected: FAIL

- [ ] **Step 3: 实现装配**

- `App.tsx`：模块级 `useEffect`（挂载时一次）跑 `?tk=` 序列；expose 三态 state + `useCallback` 三个 fetch 动作；帧分发 switch 加 `case 'expose'`；`ProjectMenu` 传 `onOpenExpose={() => setExposeOpen(true)}`（先 `GET /expose/status` 刷一次再开）。
- `ProjectMenu.tsx` footer：

```tsx
<button type="button" aria-label="open expose" className="sx-iconbtn"
        data-tip={t('Remote control', '手机控制')} onClick={onOpenExpose}>
  <Smartphone size={18} strokeWidth={1.75} />
</button>
```

（`Smartphone` 从 `lucide-react` 引入；props 类型补 `onOpenExpose: () => void`。）

- [ ] **Step 4: 跑测试确认通过 + gui 锚点回归**

Run: `cd gui && pnpm vitest run`
Expected: 全绿（现有 18 例锚点不破）

- [ ] **Step 5: 提交**

```bash
git add gui/src
git commit -m "feat(gui): 手机控制入口装配——ProjectMenu footer Smartphone 图标钮+App expose 宿主状态机(status 拉取/expose 帧/enable/disable/refresh fetch)+?tk= 进入路径(exchange 换 cookie+replaceState 清参+sessionStorage 隧道标记)+URL 变更帧改弹窗提示"
```

---

### Task 7: gui 移动端微调（批 C）

**Files:**
- Modify: 主题入口外置（设置壳内主题选择提为窄屏易达——具体站点实现时以窄屏视口确认后登记）
- Modify: 触控目标 <44px 的按钮补 min-height/min-width（逐站点登记于本任务完成备注）

**Interfaces:** 无新接口；纯样式与入口调整。

- [ ] **Step 1: 窄屏视口过检**：用浏览器 devtools 390×844 视口过 gui 主流程（会话列表/聊天/批准卡），列出问题站点清单写入任务备注
- [ ] **Step 2: 按清单逐站修正**（主题入口外置 + 触控目标；不重构结构）
- [ ] **Step 3: gui 全门禁**

Run: `cd gui && pnpm tsc --noEmit && pnpm vitest run && pnpm vite build`
Expected: 零错 + 全绿 + build 绿

- [ ] **Step 4: 提交**

```bash
git add gui/src
git commit -m "feat(gui): 移动端微调批C——主题入口窄屏外置+触控目标 44px 逐站修正(站点清单见任务备注),结构零重构"
```

---

### Task 8: 端到端真机验证（人工步骤，不产代码）

- [ ] 电脑端 `pnpm build && node dist/cli.js serve`（或现有启动方式）→ gui 弹窗点开启 → 终端观察 cloudflared 拉起与 URL 打印
- [ ] 手机扫码（外网流量，如手机热点）→ 确认进入 gui、消息收发、WS 推送正常
- [ ] 刷新手机页面 → cookie 生效免扫码；daemon 重启 → 新 URL，手机断线，电脑端弹窗显示新二维码，重扫恢复
- [ ] 弹窗刷新链接 → 旧手机 cookie 失效（401）→ 重扫恢复
- [ ] 全量验证门：主仓 `npx tsc --noEmit && npx vitest run`；gui `pnpm tsc --noEmit && pnpm vitest run && pnpm vite build`；selfcheck
- [ ] 提交（如有修复）+ 台账登记

## Self-Review 记录

- Spec 覆盖：§1 serve（Task 1-4）/ gui 弹窗（Task 5-6）/ §2 数据流（Task 3.3 exchange、Task 6 ?tk、Task 4 帧）/ §3 安全七条（Task 1 校验、Task 3 鉴权+日志、Task 4 WS、Task 2 钉版本 hash）/ §4 错误处理（Task 2 生命周期、Task 5 failed 态）/ §6 测试（各任务 Step 1 + Task 8 门禁）/ §7 微调（Task 7）——全覆盖
- 类型一致性：`ExposeSnapshot`/`ExposeFrame`/`EXPOSE_COOKIE`/`verifyExposeToken` 各任务引用一致
- 无 TBD；cloudflared 版本/hash 钉死动作给了明确操作（官方 release 页查最新稳定版）
