import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { join } from 'node:path';
import type { IncomingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';

/** 远程暴露状态（Task 1 原语层；进程管理/鉴权在后续任务建在此之上） */
export interface ExposeState { enabled: boolean; token: string; url?: string }
export const EXPOSE_COOKIE = 'sx_expose';
const STATE_FILE = 'expose-state.json';

/** 32 字节随机 → 256bit base64url token（43 字符，无填充） */
export function generateExposeToken(): string {
  return randomBytes(32).toString('base64url');
}

/** sha256 双侧归一后 timingSafeEqual——长度差异不泄露、逐字节恒时比较 */
export function verifyExposeToken(candidate: string, token: string): boolean {
  const a = createHash('sha256').update(candidate).digest();
  const b = createHash('sha256').update(token).digest();
  return timingSafeEqual(a, b);
}

/** 读 expose-state.json；无文件（未启用过）返回 undefined；损坏 JSON（断电/强杀半写档）**同样**
 *  返回 undefined——坏档语义等同未启用（与 daemon.readExposeToken 同口径），不抛 SyntaxError。
 *  终审 P1 波：此前坏档直接抛——restore()（daemon 启动路径同步）崩启动、enable()（void 异步链）
 *  成 unhandled rejection，用户陷入「启动即崩、须手删档」死循环（回归钉 expose.test.ts +
 *  daemon.expose.test.ts ⑧）。catch 面取宽：SyntaxError 之外含读档竞态（exists 后被删/无权限），
 *  一律按「读不到有效档」降级 */
export function loadExposeState(dataDir: string): ExposeState | undefined {
  const p = join(dataDir, STATE_FILE);
  if (!existsSync(p)) return undefined;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as ExposeState;
  } catch {
    return undefined;
  }
}

/** 落盘 expose-state.json（目录不存在则建），0600——token 属敏感凭据 */
export function saveExposeState(dataDir: string, state: ExposeState): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, STATE_FILE), JSON.stringify(state), { mode: 0o600 });
}

/** cloudflared 转发请求恒带 cf-ray；本机回环直连不带 */
export function isTunnelRequest(headers: IncomingHttpHeaders): boolean {
  return headers['cf-ray'] !== undefined;
}

/** 请求头 sx_expose cookie 值解析单点（Task 4：daemon HTTP authorizeHttp 与 WS upgrade 鉴权共用——
 *  两处手写正则收敛于此）：无 cookie 头/未命中/畸形百分号编码一律 undefined（=无效凭证，调用方 401，
 *  不当 500）；值经 decodeURIComponent 还原（/auth/exchange 下发时同参编码，两面对齐） */
export function cookieTokenOf(headers: IncomingHttpHeaders): string | undefined {
  const m = (headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${EXPOSE_COOKIE}=([^;]+)`));
  if (m === null) return undefined;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return undefined;
  }
}

// ====================================================================
// Task 2: ExposeManager——cloudflared 子进程生命周期（quick tunnel）
// ====================================================================

export type ExposeStatus = 'off' | 'downloading' | 'starting' | 'running' | 'failed';
export interface ExposeSnapshot { status: ExposeStatus; url?: string; error?: string }

/** node ChildProcess 的结构子集——便于测试注入 fake（EventEmitter 形态即可） */
export interface ChildProcessLike {
  stdout: Readable | null;
  stderr: Readable | null;
  kill(): boolean;
  on(ev: 'exit', cb: (code: number | null) => void): void;
}
export type SpawnFn = (cmd: string, args: string[]) => ChildProcessLike;

/** cloudflared quick tunnel 把分配的临时域名打进横幅（真机日志默认走 stderr，stdout 也兼容扫） */
const URL_RE = /https:\/\/[A-Za-z0-9-]+\.trycloudflare\.com/;
/** failed 时 error 只带最后一次 stderr 尾部 200 字符（日志噪声不进快照） */
const STDERR_TAIL_CHARS = 200;
/** stdout 扫描缓冲上限：URL 横幅只出现在启动初期，超限截尾防长跑膨胀 */
const STDOUT_BUF_CHARS = 64 * 1024;

/** 钉死版本（2026-11-29 从 https://github.com/cloudflare/cloudflared/releases 官方最新稳定版查得；升级时同步换 hash） */
export const CLOUDFLARED_VERSION = '2026.11.2';
/** 官方 release asset 的 sha256（来源：GitHub releases API 的 asset digest 字段，2026.11.2） */
const CLOUDFLARED_SHA256: Record<string, string> = {
  'cloudflared-windows-amd64.exe': '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113',
  'cloudflared-linux-amd64': '56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf',
  'cloudflared-darwin-amd64.tgz': '6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311',
  'cloudflared-darwin-arm64.tgz': 'f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55',
};

/** 文件 sha256 与期望值比对（下载校验面；测试只走 fixture 单测，不真下二进制） */
export function verifySha256(file: string, expected: string): boolean {
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  return actual === expected.toLowerCase();
}

/** 当前平台对应的官方 release asset 名（win32 exe / linux 裸二进制 / darwin tgz） */
function cloudflaredAsset(): string {
  if (process.platform === 'win32') return 'cloudflared-windows-amd64.exe';
  if (process.platform === 'linux') return 'cloudflared-linux-amd64';
  return process.arch === 'arm64' ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz';
}

/** 二进制落位单点：<dataDir>/bin/cloudflared(.exe)，目录不存在就地建（下载写 tmp 的 ENOENT 前置——评审 Critical-1 修复面，单测钉死） */
export function cloudflaredBinPath(dataDir: string): string {
  const binDir = join(dataDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  return join(binDir, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
}

/** 二进制定位：已在位直接用；否则下载官方 release + sha256 校验后才落位 */
async function ensureBinary(dataDir: string, log?: (m: string) => void): Promise<string> {
  const binPath = cloudflaredBinPath(dataDir); // 目录已就位，写 tmp/解压不再 ENOENT
  const binDir = join(dataDir, 'bin');
  if (existsSync(binPath)) return binPath;
  const asset = cloudflaredAsset();
  const url = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/${asset}`;
  log?.(`expose: downloading ${asset}@${CLOUDFLARED_VERSION}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${asset}`);
  const tmp = `${binPath}.download`;
  writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  if (!verifySha256(tmp, CLOUDFLARED_SHA256[asset])) {
    unlinkSync(tmp);
    throw new Error(`sha256 mismatch for ${asset}`);
  }
  if (asset.endsWith('.tgz')) {
    execFileSync('tar', ['-xzf', tmp, '-C', binDir]); // darwin 官方只发 tgz，解出 cloudflared
    unlinkSync(tmp);
    if (!existsSync(binPath)) throw new Error('cloudflared tgz 解压后缺二进制');
  } else {
    renameSync(tmp, binPath);
  }
  if (process.platform !== 'win32') chmodSync(binPath, 0o755);
  return binPath;
}

/**
 * cloudflared 子进程生命周期：
 * - enable 幂等（running 直接返回快照）；stdout/stderr 双路扫 trycloudflare URL，命中置 running + 持久化 url
 * - 崩溃进 5 分钟滑窗：窗内 < maxFails 指数退避重启（backoffMs*2^n），达上限置 failed 不再重启
 * - 主动 kill（disable/enable 重建）以「进程引用身份」识别，不计崩溃不触发重启
 * - spawn 可注入（测试面）；未注入时走 ensureBinary 真实下载路径
 */
export class ExposeManager {
  private readonly dataDir: string;
  private port: number;
  private readonly spawnFn?: SpawnFn;
  private readonly log?: (m: string) => void;
  private readonly backoffMs: number;
  private readonly maxFails: number;
  private readonly failWindowMs: number;
  private status: ExposeStatus = 'off';
  private url: string | undefined;
  private error: string | undefined;
  private token = '';
  private enabled = false; // 用户期望态（持久化面）；failed 也算期望开
  private enableInFlight = false; // enable 进行中旗（终审 P1 波顺手项 A）：downloading/starting 期重入短路防双下载/双 spawn
  private proc: ChildProcessLike | null = null; // 只存最新一个进程引用
  private stdoutBuf = '';
  private stderrTail = '';
  private failTimes: number[] = [];
  private restartTimer: NodeJS.Timeout | null = null;
  private waiters: ((s: ExposeSnapshot) => void)[] = [];
  private changeCbs: ((s: ExposeSnapshot) => void)[] = [];

  constructor(deps: {
    dataDir: string; port: number; spawn?: SpawnFn; log?: (m: string) => void;
    backoffMs?: number; maxFails?: number; failWindowMs?: number;
  }) {
    this.dataDir = deps.dataDir;
    this.port = deps.port;
    this.spawnFn = deps.spawn;
    this.log = deps.log;
    this.backoffMs = deps.backoffMs ?? 1000;
    this.maxFails = deps.maxFails ?? 5;
    this.failWindowMs = deps.failWindowMs ?? 300_000;
  }

  /** 开启隧道（幂等：running 直接返回快照；in-flight downloading/starting 重入同样短路——返回当前
   *  快照不双下载/双 spawn，终审 P1 波顺手项 A：真机路径两次 ensureBinary 并发写同一 tmp 互踩、
   *  注入路径 kill 后无谓再 spawn。崩溃退避窗（status=starting 但旗已落）重入仍走完整路径=手动
   *  强制即刻重试，语义保留）。promise 在 running/failed 才 settle */
  async enable(): Promise<ExposeSnapshot> {
    if (this.status === 'running') return this.snapshot();
    if (this.enableInFlight) return this.snapshot(); // 重入短路：返回当前快照
    this.enableInFlight = true;
    try {
      return await this.enableRun();
    } finally {
      this.enableInFlight = false; // enableRun settle（running/failed/被 disable flush off）才落旗
    }
  }

  /** enable 主体（enable 包装以持 in-flight 旗——旗须等 waiter promise settle 才落，不能随同步段走） */
  private async enableRun(): Promise<ExposeSnapshot> {
    this.killProc(); // 已有进程先 kill
    this.failTimes = [];
    this.error = undefined;
    this.url = undefined;
    this.enabled = true;
    this.token = loadExposeState(this.dataDir)?.token ?? generateExposeToken();
    this.persistState();

    let bin = 'cloudflared';
    if (this.spawnFn) {
      // 注入 spawn（测试面）：二进制视为已在位
    } else {
      this.transition('downloading');
      try {
        bin = await ensureBinary(this.dataDir, this.log);
      } catch (e) {
        return this.failAs(`cloudflared 下载/校验失败: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!this.enabled) return this.snapshot(); // 下载期间被 disable
    }
    this.transition('starting');
    this.startProc(bin);
    return new Promise<ExposeSnapshot>((resolve) => this.waiters.push(resolve));
  }

  /** 关闭隧道：kill + 持久化 enabled:false（token 保留） */
  disable(): void {
    this.enabled = false;
    this.url = undefined;
    this.error = undefined;
    this.killProc();
    this.persistState();
    this.transition('off');
    this.flushWaiters(); // 等待中的 enable 以 off 快照返回，不悬挂
  }

  /** daemon 收口/进程退出兜底收割：kill 当前隧道进程但**不改持久期望态**——enabled 翻转与
   *  persistState 都不做（区别于 disable() 的落盘 enabled:false；disable 语义不动）。档内
   *  enabled 原样，下次启动 restore() 按档重拉。幂等：killProc 对无进程/重复调用 no-op。
   *  内存面同 disable 摘 url/error 回 off（不落盘）：同 manager 再 enable() 不被 stale
   *  running 早退短路；等待中的 enable 以 off 快照返回不悬挂 */
  shutdown(): void {
    this.url = undefined;
    this.error = undefined;
    this.killProc();
    this.transition('off');
    this.flushWaiters();
  }

  snapshot(): ExposeSnapshot {
    const s: ExposeSnapshot = { status: this.status };
    if (this.url !== undefined) s.url = this.url;
    if (this.error !== undefined) s.error = this.error;
    return s;
  }

  /** 换 token 并持久化；进程不重启（运行中隧道的访问面走 cookie，换 token 即旧值失效） */
  refreshToken(): string {
    this.token = generateExposeToken();
    this.persistState();
    return this.token;
  }

  /** daemon 启动时调用：持久态 enabled 则自动 enable */
  restore(): void {
    if (loadExposeState(this.dataDir)?.enabled === true) void this.enable();
  }

  /** 实际监听端口回填（Task 4 daemon 挂接）：GuiDaemon ctor 先建 manager（临时端口未定，占位 0），
   *  start() listen 成功后以 address().port 回填——restore()/enable() 只在回填后才可达，隧道
   *  --url 恒指向真实 daemon 端口 */
  setPort(port: number): void {
    this.port = port;
  }

  /** 状态迁移回调（daemon 用来广播 ExposeFrame） */
  onChange(cb: (s: ExposeSnapshot) => void): void {
    this.changeCbs.push(cb);
  }

  // ---- 内部 ----

  private persistState(): void {
    const st: ExposeState = { enabled: this.enabled, token: this.token };
    if (this.url !== undefined) st.url = this.url;
    saveExposeState(this.dataDir, st);
  }

  /** 主动 kill：先摘引用再 kill——旧进程的 exit 以引用身份识别为非崩溃 */
  private killProc(): void {
    if (this.restartTimer !== null) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    const p = this.proc;
    this.proc = null;
    p?.kill();
  }

  private transition(status: ExposeStatus): void {
    this.status = status;
    const snap = this.snapshot();
    for (const cb of this.changeCbs) {
      try { cb(snap); } catch { /* 监听器异常不阻断状态机 */ }
    }
  }

  private flushWaiters(): void {
    const ws = this.waiters;
    this.waiters = [];
    for (const resolve of ws) resolve(this.snapshot());
  }

  private failAs(error: string): ExposeSnapshot {
    this.error = error.length > STDERR_TAIL_CHARS ? error.slice(-STDERR_TAIL_CHARS) : error;
    this.transition('failed');
    this.flushWaiters();
    return this.snapshot();
  }

  /** URL_RE 命中统一入口（stdout/stderr 两路 data 共用）：命中且未 running 时置 running + 持久化 url */
  private scanUrl(buf: string): void {
    if (this.status === 'running') return;
    const hit = URL_RE.exec(buf);
    if (hit === null) return;
    this.url = hit[0];
    this.persistState(); // running + url 落盘（token 保留）
    this.transition('running');
    this.flushWaiters();
  }

  private startProc(bin: string): void {
    const args = ['tunnel', '--url', `http://127.0.0.1:${this.port}`, '--no-autoupdate'];
    const proc: ChildProcessLike = this.spawnFn
      ? this.spawnFn(bin, args)
      : nodeSpawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    this.stdoutBuf = '';
    this.stderrTail = '';
    this.log?.(`expose: spawn cloudflared tunnel --url http://127.0.0.1:${this.port}`);
    proc.stdout?.on('data', (chunk: Buffer | string) => {
      this.stdoutBuf = (this.stdoutBuf + String(chunk)).slice(-STDOUT_BUF_CHARS);
      this.scanUrl(this.stdoutBuf);
    });
    proc.stderr?.on('data', (chunk: Buffer | string) => {
      this.stderrTail = (this.stderrTail + String(chunk)).slice(-STDERR_TAIL_CHARS);
      this.scanUrl(this.stderrTail); // 真机 cloudflared 横幅在 stderr（日志默认 stderr），两路同扫
    });
    proc.on('exit', (code) => this.onExit(proc, code));
  }

  /** 非主动退出=崩溃：滑窗计数 <maxFails 退避重启，达上限置 failed（error=stderr 尾 200 字符） */
  private onExit(proc: ChildProcessLike, code: number | null): void {
    if (this.proc !== proc) return; // 引用不匹配：disable/enable 重建的主动 kill，忽略
    this.proc = null;
    if (!this.enabled) return; // disable 竞态兜底
    const now = Date.now();
    this.failTimes = this.failTimes.filter((t) => now - t < this.failWindowMs);
    this.failTimes.push(now);
    if (this.failTimes.length >= this.maxFails) {
      this.failAs(this.stderrTail !== '' ? this.stderrTail : `cloudflared exit ${code}`);
      return;
    }
    this.transition('starting');
    const delay = this.backoffMs * 2 ** (this.failTimes.length - 1);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.respawn();
    }, delay);
  }

  /** 退避到期后的重启；期间被 disable/failed 则放弃 */
  private async respawn(): Promise<void> {
    if (this.proc !== null || !this.enabled || this.status === 'off' || this.status === 'failed') return;
    this.transition('starting');
    let bin = 'cloudflared';
    if (!this.spawnFn) {
      try {
        bin = await ensureBinary(this.dataDir, this.log);
      } catch (e) {
        this.failAs(`cloudflared 下载/校验失败: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
    }
    if (this.proc !== null || !this.enabled || this.status !== 'starting') return; // 期间被 disable/enable
    this.startProc(bin);
  }
}
