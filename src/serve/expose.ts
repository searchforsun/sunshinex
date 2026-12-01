import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { join, resolve } from 'node:path';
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
// 反馈轮（2026-11-29）：单消费槽——一个链接同时只允许一个消费端
// ====================================================================

/** 消费端身份 cookie 名：/auth/exchange 成功时随 sx_expose 一并下发（同属性面），值=服务端单槽
 *  当前消费端 id——新消费端 exchange 即接管槽位，旧消费端 REST 立即 401、WS 被服务端 4001 关闭
 *  （「新的上线，旧的下线」在消费端的对应面） */
export const EXPOSE_CONSUMER_COOKIE = 'sx_expose_con';

/** sx_expose_con cookie 值解析（同 cookieTokenOf 口径：畸形=undefined=无效凭证） */
export function consumerCookieOf(headers: IncomingHttpHeaders): string | undefined {
  const m = (headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${EXPOSE_CONSUMER_COOKIE}=([^;]+)`));
  if (m === null) return undefined;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return undefined;
  }
}

/** 消费端 id 铸造：128bit 随机 hex（不可枚举不可猜——id 本身不经鉴权，只作槽位比对） */
export function mintConsumerId(): string {
  return randomBytes(16).toString('hex');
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

/** trycloudflare 配额限流（反馈轮 2026-11-30「直到成功」）：provisioning 429=请求过频被限——
 *  90s 猛冲只会延长限流窗口,改为 10 分钟慢重试直至成功 */
const THROTTLE_RE = /provisioning failed with status 429/;
/** 限流后的自动重试间隔（10 分钟） */
const THROTTLE_RETRY_MS = 600_000;

/** cloudflared quick tunnel 把分配的临时域名打进横幅（真机日志默认走 stderr，stdout 也兼容扫） */
const URL_RE = /https:\/\/[A-Za-z0-9-]+\.trycloudflare\.com/;
/** failed 时 error 只带最后一次 stderr 尾部 200 字符（日志噪声不进快照） */
const STDERR_TAIL_CHARS = 200;
/** stdout/stderr 扫描缓冲上限：URL 横幅只出现在启动初期，超限截尾防长跑膨胀 */
const STREAM_BUF_CHARS = 64 * 1024;

/** 钉死版本（2026-11-29 从 https://github.com/cloudflare/cloudflared/releases 官方最新稳定版查得；升级时同步换 hash） */
export const CLOUDFLARED_VERSION = '2026.11.2';
/** 官方 release asset 的 sha256（来源：GitHub releases API 的 asset digest 字段，2026.11.2）。
 *  导出＝发版脚本 scripts/release.mjs 的 vendor 入包段同源读取（dist/serve/expose.js），钉表只此一处 */
export const CLOUDFLARED_SHA256: Record<string, string> = {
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

/** 当前平台对应的官方 release asset 名（win32 exe / linux 裸二进制 / darwin tgz）——下载回退面用 */
function cloudflaredAsset(): string {
  if (process.platform === 'win32') return 'cloudflared-windows-amd64.exe';
  if (process.platform === 'linux') return 'cloudflared-linux-amd64';
  return process.arch === 'arm64' ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz';
}

/** 包根 vendor/cloudflared 定位（src/serve 与 dist/serve 同深度，编译后即包根下 vendor/cloudflared——
 *  发版脚本把解包后的平台二进制放进此目录随包分发，gitignore 不入库只入 npm 包） */
const PACKAGE_VENDOR_DIR = resolve(__dirname, '..', '..', 'vendor', 'cloudflared');

/** vendor 内平台对应的解包后二进制文件名（darwin 为发版脚本从 tgz 解出的裸件，无 .tgz 后缀） */
function cloudflaredVendorAsset(): string {
  if (process.platform === 'win32') return 'cloudflared-windows-amd64.exe';
  if (process.platform === 'linux') return 'cloudflared-linux-amd64';
  return process.arch === 'arm64' ? 'cloudflared-darwin-arm64' : 'cloudflared-darwin-amd64';
}

/**
 * vendor 内嵌二进制解析：平台对应文件存在即返回路径；未命中 / hash 不符返回 undefined（调用方走现行下载回退）。
 * 校验口径分平台：
 * - win/linux：vendor 文件即官方 release 原件（无后缀差异），按 hash 表复验 sha256 防发版包搬运/解压损坏
 *   （表缺该平台条目同按未命中处理，不给未校验文件放行）；
 * - darwin：只验存在。信任链：官方只发 tgz、hash 表钉的是 tgz 源件，解包后的裸二进制无法对表复验——
 *   由 scripts/release.mjs 在发版期「下载 tgz → 验 sha256 → tar 解出落 vendor」完成校验，运行时信任该产物。
 */
function resolveVendorBinary(vendorDir: string, hashes: Record<string, string>, log?: (m: string) => void): string | undefined {
  const name = cloudflaredVendorAsset();
  const p = join(vendorDir, name);
  if (!existsSync(p)) return undefined;
  if (process.platform === 'darwin') {
    log?.(`expose: using vendored cloudflared (${name})`);
    return p;
  }
  const expected = hashes[name];
  if (expected === undefined || !verifySha256(p, expected)) {
    log?.(`expose: vendored ${name} 缺失 hash 表条目或 sha256 不符 → 回退下载`);
    return undefined;
  }
  log?.(`expose: using vendored cloudflared (${name})`);
  return p;
}

/** 仅算路径不落目录（vendor 未命中回退面的无副作用探测——vendor 命中面不得创建 dataDir/bin） */
function dataDirBinPath(dataDir: string): string {
  return join(dataDir, 'bin', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
}

/** 二进制落位单点：<dataDir>/bin/cloudflared(.exe)，目录不存在就地建（下载写 tmp 的 ENOENT 前置——评审 Critical-1 修复面，单测钉死） */
export function cloudflaredBinPath(dataDir: string): string {
  const binDir = join(dataDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  return dataDirBinPath(dataDir);
}

/**
 * 二进制定位（下载回退面前置 vendor 解析）：
 * ① vendor 命中 → 直接用包内二进制路径——跳过下载、不写 dataDir/bin（零下载分发面：用户不再见「正在下载运行时」）；
 * ② 未命中 → 现行下载回退路径（与 vendor 引入前逐字一致：dataDir/bin 已在位直接用，否则官方 release 下载 + sha256 校验落位）
 */
async function ensureBinary(dataDir: string, log?: (m: string) => void, vendorDir?: string, vendorHashes?: Record<string, string>): Promise<string> {
  const vendor = resolveVendorBinary(vendorDir ?? PACKAGE_VENDOR_DIR, vendorHashes ?? CLOUDFLARED_SHA256, log);
  if (vendor !== undefined) return vendor;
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
 * - enable：off 冷启拉起（档内 token 复用——restore 语义）；running 再入=**重生**（2026-11-29 反馈轮③：
 *   kill 旧隧道（引用身份识别，不计崩溃）+轮换 token（refreshToken 语义内联：新 token 持久化，旧
 *   cookie 立即失效）+重新 spawn → 新 URL 上线、旧 URL 随旧进程死亡失效；单进程在管=任意时刻至多
 *   一个活链接的结构性保证）；stdout/stderr 双路扫 trycloudflare URL，命中置 running + 持久化 url
 * - in-flight downloading/starting 期间重入维持短路（返回当前快照不双下载/双 spawn）
 * - 崩溃进 5 分钟滑窗：窗内 < maxFails 指数退避重启（backoffMs*2^n），达上限置 failed 不再重启
 * - 主动 kill（disable/重生/enable 重建）以「进程引用身份」识别，不计崩溃不触发重启
 * - spawn 可注入（测试面）；未注入时走 ensureBinary 真实路径（vendor 内嵌命中零下载，未命中下载回退）
 */
export class ExposeManager {
  private readonly dataDir: string;
  private port: number;
  private readonly spawnFn?: SpawnFn;
  private readonly log?: (m: string) => void;
  private readonly backoffMs: number;
  private readonly maxFails: number;
  private readonly failWindowMs: number;
  private readonly vendorDir?: string;
  private readonly vendorHashes?: Record<string, string>;
  private status: ExposeStatus = 'off';
  private url: string | undefined;
  private error: string | undefined;
  private token = '';
  private enabled = false; // 用户期望态（持久化面）；failed 也算期望开
  private enableInFlight = false; // enable 进行中旗（终审 P1 波顺手项 A）：downloading/starting 期重入短路防双下载/双 spawn
  private proc: ChildProcessLike | null = null; // 只存最新一个进程引用
  private stdoutBuf = '';
  /** stderr 扫描缓冲（2026-12-01 真机复盘拆分）：扫描面用大缓冲，错误展示面（stderrTail）只留
   *  尾 200 字符——此前两者共用 200 字符尾窗，cloudflared 建链横幅（框线+URL+配置提示连成一块，
   *  ~470 字符）把 URL 挤出尾窗「https://」被截，scanUrl 永不命中 → 进程建链成功却卡 starting
   *  直到 90s 注册超时被杀（假超时） */
  private stderrBuf = '';
  private stderrTail = '';
  private failTimes: number[] = [];
  private restartTimer: NodeJS.Timeout | null = null;
  /** 隧道注册超时（反馈轮 2026-11-30「一直启动不成功」）：spawn 后 URL 久候不至（cloudflared 已连
   *  edge 但注册挂起——真机瞬态实测）则按一次失败计，走既有退避重启/连崩 failed 循环，UI 面从
   *  「正在启动」永悬挂变为可见失败+自动重试 */
  private registrationTimer: NodeJS.Timeout | null = null;
  private readonly registrationTimeoutMs: number;
  /** 429 限流态与自动重试旗（反馈轮 2026-11-30）：限流退出/超时杀均走 10 分钟慢重试,不计崩溃窗口 */
  private provisionThrottled = false;
  private autoRetry = false;
  private readonly throttleRetryMs: number;
  private waiters: ((s: ExposeSnapshot) => void)[] = [];
  private changeCbs: ((s: ExposeSnapshot) => void)[] = [];

  constructor(deps: {
    dataDir: string; port: number; spawn?: SpawnFn; log?: (m: string) => void;
    backoffMs?: number; maxFails?: number; failWindowMs?: number; registrationTimeoutMs?: number;
    throttleRetryMs?: number;
    vendorDir?: string; vendorHashes?: Record<string, string>;
  }) {
    this.dataDir = deps.dataDir;
    this.port = deps.port;
    this.spawnFn = deps.spawn;
    this.log = deps.log;
    this.backoffMs = deps.backoffMs ?? 1000;
    this.maxFails = deps.maxFails ?? 5;
    this.failWindowMs = deps.failWindowMs ?? 300_000;
    this.registrationTimeoutMs = deps.registrationTimeoutMs ?? 90_000;
    this.throttleRetryMs = deps.throttleRetryMs ?? THROTTLE_RETRY_MS;
    this.vendorDir = deps.vendorDir;
    this.vendorHashes = deps.vendorHashes;
    // token 档内初始化（反馈轮 2026-11-29 单消费槽测试抓出的边界）：disable 在从未 enable 过时
    // persistState 会以内存值（''/undefined）落盘——ctor 不读档则档内 token 被擦、下次冷启 token
    // 面全换。读档初始化后 disable 幂等保留档内 token（daemon 鉴权面 readExposeToken 同源读档，
    // 两面不漂移）
    this.token = loadExposeState(deps.dataDir)?.token ?? '';
  }

  /** vendor 内嵌二进制定位（同步零网络）：命中即包内路径；未命中/hash 不符 undefined（测试面经 vendorDir/vendorHashes 注入覆写）。
   *  打包臂候选=app-dist 上跳一级 resources/vendor（extraResources 落位）；缺省单候选=dev 仓根 vendor */
  private vendorBin(): string | undefined {
    if (this.vendorDir !== undefined) {
      return resolveVendorBinary(this.vendorDir, this.vendorHashes ?? CLOUDFLARED_SHA256, this.log);
    }
    const packaged = resolveVendorBinary(join(__dirname, '..', 'vendor', 'cloudflared'), this.vendorHashes ?? CLOUDFLARED_SHA256, this.log);
    if (packaged !== undefined) return packaged;
    return resolveVendorBinary(PACKAGE_VENDOR_DIR, this.vendorHashes ?? CLOUDFLARED_SHA256, this.log);
  }

  /** 开启隧道：off 冷启拉起；running 再入=重生（2026-11-29 反馈轮③——非幂等早退：kill 旧隧道+
   *  轮换 token+重新 spawn，「新的上线，旧的下线」；restore() 走本函数时 status 恒 off 不触发重生，
   *  仅真实 enable 调用重生）。in-flight downloading/starting 重入维持短路——返回当前快照不双下载/
   *  双 spawn（终审 P1 波顺手项 A：真机路径两次 ensureBinary 并发写同一 tmp 互踩、注入路径 kill 后
   *  无谓再 spawn。崩溃退避窗（status=starting 但旗已落）重入仍走完整路径=手动强制即刻重试，语义
   *  保留）。promise 在 running/failed 才 settle */
  async enable(): Promise<ExposeSnapshot> {
    if (this.enableInFlight) return this.snapshot(); // 重入短路：返回当前快照
    const regenerate = this.status === 'running'; // running 再入=重生（反馈轮③）
    this.enableInFlight = true;
    try {
      return await this.enableRun(regenerate);
    } finally {
      this.enableInFlight = false; // enableRun settle（running/failed/被 disable flush off）才落旗
    }
  }

  /** enable 主体（enable 包装以持 in-flight 旗——旗须等 waiter promise settle 才落，不能随同步段走；
   *  regenerate=重生档：token 不复用档内值改轮换） */
  private async enableRun(regenerate: boolean): Promise<ExposeSnapshot> {
    this.killProc(); // 已有进程先 kill（重生=旧隧道下线，引用身份识别不计崩溃；冷启无进程 no-op）
    this.failTimes = [];
    this.error = undefined;
    this.url = undefined;
    this.enabled = true;
    const st = loadExposeState(this.dataDir);
    // token：重生=轮换（refreshToken 语义内联，新值即持久化——旧 URL 旧 cookie 全部失效）；
    // 冷启=复用档内 token（restore/重启语义：链接面不变）；档内 token 缺失/坏型（历史档被外力
    // 擦过）才新生成——`st.token` 非字符串一并以新值兜底，防 undefined token 落盘（persistState
    // 落 undefined 即档面 token 被擦，daemon readExposeToken 读出 undefined → exchange 面 401）
    this.token = regenerate || typeof st?.token !== 'string' || st.token === '' ? generateExposeToken() : st.token;
    this.persistState();

    let bin = 'cloudflared';
    const vendor = this.vendorBin();
    if (this.spawnFn) {
      // 注入 spawn（测试面）：vendor 命中以 vendor 路径 spawn（观察面，不触下载）；未命中保持现行语义——
      // 二进制视为已在位（PATH 字面解析），dataDir/bin 已在位（此前下载产物）同样优先（对齐 ensureBinary 回退序）
      if (vendor !== undefined) bin = vendor;
      else if (existsSync(dataDirBinPath(this.dataDir))) bin = dataDirBinPath(this.dataDir);
    } else if (vendor !== undefined) {
      bin = vendor; // vendor 命中：零下载零弹窗（不进 downloading 态），不写 dataDir/bin
    } else {
      this.transition('downloading');
      try {
        bin = await ensureBinary(this.dataDir, this.log, this.vendorDir, this.vendorHashes);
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

  /** daemon 启动时调用：持久态 enabled 则自动 enable（status 恒 off → 走冷启档不触发重生——
   *  反馈轮③：仅真实 enable 调用重生，链接面跨重启不变） */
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
    this.clearRegistrationTimer();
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
    this.clearRegistrationTimer();
    this.url = hit[0];
    this.persistState(); // running + url 落盘（token 保留）
    this.transition('running');
    this.flushWaiters();
  }

  /** 429 限流监视（stdout/stderr 两路共用）：命中即置旗——退出/超时路径据此改走 10 分钟慢重试 */
  private watchThrottle(buf: string): void {
    if (this.provisionThrottled) return;
    if (THROTTLE_RE.test(buf)) {
      this.provisionThrottled = true;
      this.log?.('expose: trycloudflare throttled (429) — slow retry scheduled');
    }
  }

  /** 限流慢重试收口（退出/注册超时两路共用）：不计崩溃窗口——429 是外部配额,猛冲只会延长限流;
   *  failed 态给出 C 端可读详情,10 分钟后自动 respawn 直至成功（disable/enable 可随时打断） */
  private scheduleThrottleRetry(): void {
    this.killProc(); // 引用身份清空——exit 不双计
    this.clearRegistrationTimer();
    this.url = undefined;
    this.autoRetry = true;
    // error 先于 transition 落值（2026-12-01 真机复盘）：transition 即 onChange 广播——后置会让
    // WS 帧的 error 为空，手机/桌面弹窗只见 failed 不见原因
    this.error = '创建请求过于频繁——约 10 分钟后自动重试';
    this.transition('failed');
    this.flushWaiters();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.respawn();
    }, this.throttleRetryMs);
  }

  private startProc(bin: string): void {
    const args = ['tunnel', '--url', `http://127.0.0.1:${this.port}`, '--no-autoupdate'];
    const proc: ChildProcessLike = this.spawnFn
      ? this.spawnFn(bin, args)
      : nodeSpawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    this.provisionThrottled = false;
    this.stdoutBuf = '';
    this.stderrBuf = '';
    this.stderrTail = '';
    this.log?.(`expose: spawn cloudflared tunnel --url http://127.0.0.1:${this.port}`);
    proc.stdout?.on('data', (chunk: Buffer | string) => {
      this.stdoutBuf = (this.stdoutBuf + String(chunk)).slice(-STREAM_BUF_CHARS);
      this.scanUrl(this.stdoutBuf);
      this.watchThrottle(this.stdoutBuf);
    });
    proc.stderr?.on('data', (chunk: Buffer | string) => {
      this.stderrBuf = (this.stderrBuf + String(chunk)).slice(-STREAM_BUF_CHARS);
      this.stderrTail = this.stderrBuf.slice(-STDERR_TAIL_CHARS); // 展示面只是尾巴；扫描面用全量缓冲
      this.scanUrl(this.stderrBuf); // 真机横幅在 stderr；URL 后随框线/提示会把 URL 推出 200 尾窗（大缓冲扫描）
      this.watchThrottle(this.stderrBuf);
    });
    proc.on('exit', (code) => this.onExit(proc, code));
    this.clearRegistrationTimer();
    this.registrationTimer = setTimeout(() => this.onRegistrationTimeout(), this.registrationTimeoutMs);
  }

  /** 注册超时（反馈轮 2026-11-30）：URL 久候不至=一次失败——杀进程（引用身份，exit 不双计）+
   *  既有退避重启/连崩 failed 循环；错误面明示「注册超时」而非笼统 exit */
  private onRegistrationTimeout(): void {
    this.registrationTimer = null;
    const proc = this.proc;
    if (proc === null || this.status !== 'starting' || !this.enabled) return;
    if (this.provisionThrottled) { this.scheduleThrottleRetry(); return; } // 429 限流:10 分钟慢重试,不计崩溃
    const now = Date.now();
    this.failTimes = this.failTimes.filter((t) => now - t < this.failWindowMs);
    this.failTimes.push(now);
    this.killProc(); // 引用身份清空——exit 事件据此忽略，不与超时双计
    if (this.failTimes.length >= this.maxFails) {
      this.failAs(`连接建立超时——云端未响应，请稍后重试`);
      return;
    }
    this.transition('starting');
    const delay = this.backoffMs * 2 ** (this.failTimes.length - 1);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.respawn();
    }, delay);
  }

  private clearRegistrationTimer(): void {
    if (this.registrationTimer !== null) {
      clearTimeout(this.registrationTimer);
      this.registrationTimer = null;
    }
  }

  /** 非主动退出=崩溃：滑窗计数 <maxFails 退避重启，达上限置 failed（error=stderr 尾 200 字符） */
  private onExit(proc: ChildProcessLike, code: number | null): void {
    if (this.proc !== proc) return; // 引用不匹配：disable/enable 重建的主动 kill，忽略
    this.proc = null;
    this.clearRegistrationTimer(); // 进程已退：注册超时表随之收（防 90s 句柄钉住事件循环/测试进程）
    if (!this.enabled) return; // disable 竞态兜底
    if (this.provisionThrottled) { this.scheduleThrottleRetry(); return; } // 429 限流:10 分钟慢重试,不计崩溃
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

  /** 退避到期后的重启；期间被 disable/failed 则放弃。
   *  二进制定位与 enableRun 同口径（2026-12-01 真机复盘修复）：此前 respawn 无视 vendorBin 直坠
   *  ensureBinary——其缺省 vendor 候选只有包根路径，打包臂（vendor 在 resources/vendor）恒未命中
   *  → 回退 GitHub 下载 → 离线/受限网即「cloudflared 下载/校验失败」假阳性（内置件明明在位） */
  private async respawn(): Promise<void> {
    if (this.proc !== null || !this.enabled || this.status === 'off') return;
    if (this.status === 'failed' && !this.autoRetry) return; // failed 默认不自动重试;autoRetry=限流慢重试放行
    this.autoRetry = false;
    this.transition('starting');
    let bin = 'cloudflared';
    const vendor = this.vendorBin();
    if (this.spawnFn) {
      // 注入面（与 enableRun 同序）：vendor 命中以 vendor 路径重启；未命中 dataDir/bin 已在位同样优先
      if (vendor !== undefined) bin = vendor;
      else if (existsSync(dataDirBinPath(this.dataDir))) bin = dataDirBinPath(this.dataDir);
    } else if (vendor !== undefined) {
      bin = vendor; // vendor 命中：零下载零弹窗（不进 downloading 态），不写 dataDir/bin
    } else {
      try {
        bin = await ensureBinary(this.dataDir, this.log, this.vendorDir, this.vendorHashes);
      } catch (e) {
        this.failAs(`cloudflared 下载/校验失败: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
    }
    if (this.proc !== null || !this.enabled || this.status !== 'starting') return; // 期间被 disable/enable
    this.startProc(bin);
  }
}
