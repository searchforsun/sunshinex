import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { newId } from '../ids';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn as nodeSpawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import type { IncomingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';

/** 远程暴露状态（Task 1 原语层；进程管理/鉴权在后续任务建在此之上）。
 *  custom*（2026-12-02 自定义域名隧道）：非空且 customEnabled=true 走命名隧道（dashboard
 *  remotely-managed）模式——spawn `tunnel --no-autoupdate run --token`（ingress 归 Cloudflare
 *  后台管，公网主机名恒定），否则走快速隧道（trycloudflare 随机域名，stderr 扫 URL）。
 *  配置与开关解耦：保存配置默认 customEnabled=false，修改配置不翻转开关；启停一律由开关发起并
 *  经上层刷新链接（enable respawn）生效 */
export interface ExposeState { enabled: boolean; token: string; url?: string; customHost?: string; customToken?: string; customEnabled?: boolean }
export const EXPOSE_COOKIE = 'sx_expose';
const STATE_FILE = 'expose-state.json';

/** 自定义域名主机名归一：剥 scheme/路径/端口/末斜杠，只留 hostname（小写）；形状非法（空标签/
 *  非法字符/无点不是硬错——localhost 级内网主机名放行）返回 undefined */
export function normalizeExposeHost(raw: string): string | undefined {
  let h = raw.trim().toLowerCase();
  if (h === '') return undefined;
  try {
    if (h.includes('://')) h = new URL(h).hostname;
  } catch { /* 非法 URL：走下方裸 hostname 校验 */ }
  h = h.replace(/\/+.*$/, '').replace(/:\d+$/, '');
  if (h === '' || h.length > 253) return undefined;
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(h)) return undefined;
  return h;
}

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

/** 请求头指定 cookie 值解析单点（两凭证 cookie 共用）：无 cookie 头/未命中/畸形百分号编码一律
 *  undefined（=无效凭证，调用方 401，不当 500）；值经 decodeURIComponent 还原（/auth/exchange
 *  下发时同参编码，两面对齐） */
function cookieValueOf(headers: IncomingHttpHeaders, name: string): string | undefined {
  const m = (headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  if (m === null) return undefined;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return undefined;
  }
}

/** 请求头 sx_expose cookie 值解析（Task 4：daemon HTTP authorizeHttp 与 WS upgrade 鉴权共用） */
export function cookieTokenOf(headers: IncomingHttpHeaders): string | undefined {
  return cookieValueOf(headers, EXPOSE_COOKIE);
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
  return cookieValueOf(headers, EXPOSE_CONSUMER_COOKIE);
}

/** 消费端 id 铸造(2026-12-08 用户裁定「前缀_UUIDv4」):cons_<uuid>——旧 128bit 裸 hex 退役,
 *  122bit 熵不变(不可枚举不可猜——id 本身不经鉴权,只作槽位比对) */
export function mintConsumerId(): string {
  return newId('cons');
}

// ====================================================================
// Task 2: ExposeManager——cloudflared 子进程生命周期（quick tunnel）
// ====================================================================

export type ExposeStatus = 'off' | 'starting' | 'running' | 'failed';
export interface ExposeSnapshot { status: ExposeStatus; url?: string; error?: string; customHost?: string; customEnabled?: boolean }

/** 命名隧道注册就绪横幅（dashboard remotely-managed 模式）：cloudflared 连上 edge 并注册第一条
 *  连接时 stderr/stdout 打 `Registered tunnel connection`——此刻公网主机名已可用（URL=配置的
 *  customHost，不随进程变） */
const NAMED_READY_RE = /Registered tunnel connection/;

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

/** 文件 sha256 与期望值比对（vendor 哈希复验面；测试只走 fixture 单测） */
export function verifySha256(file: string, expected: string): boolean {
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  return actual === expected.toLowerCase();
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
 * vendor 内嵌二进制解析：平台对应文件存在即返回路径；未命中 / hash 不符返回 undefined（调用方按
 * 未命中处理——运行面回落 PATH 字面，测试面据此断言注入路径）。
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
    log?.(`expose: vendored ${name} hash table miss or sha256 mismatch → treat as not found`);
    return undefined;
  }
  log?.(`expose: using vendored cloudflared (${name})`);
  return p;
}

/**
 * ExposeManager——cloudflared 子进程生命周期（quick tunnel）。
 * 二进制定位：vendor 内嵌是唯一路径（安装包经 extraResources 随包分发，shell:dist 链
 * ensure-vendor.mjs 保障在位）——命中即包内路径零下载；未命中回落 PATH 字面 `cloudflared`（dev 装机兜底）。
 * - enable：off 冷启拉起（档内 token 复用——restore 语义）；running 再入=**重生**（kill 旧隧道
 *   （引用身份识别，不计崩溃）+轮换 token（refreshToken 语义内联：新 token 持久化，旧
 *   cookie 立即失效）+重新 spawn → 新 URL 上线、旧 URL 随旧进程死亡失效；单进程在管=任意时刻至多
 *   一个活链接的结构性保证）；stdout/stderr 双路扫 trycloudflare URL，命中置 running + 持久化 url
 * - in-flight starting 期间重入维持短路（返回当前快照不双 spawn）
 * - 崩溃进 5 分钟滑窗：窗内 < maxFails 指数退避重启（backoffMs*2^n），达上限置 failed 不再重启
 * - 主动 kill（disable/重生/enable 重建）以「进程引用身份」识别，不计崩溃不触发重启
 * - spawn 可注入（测试面）；未注入时 nodeSpawn 真实拉起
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
  /** 自定义域名隧道配置（2026-12-02）：customHost 非空=命名隧道模式（token 模式，ingress 在
   *  Cloudflare 后台）；档内持久化，重启 restore 自动沿用。配置变更走 POST /expose/config */
  private customHost: string | undefined;
  private customToken: string | undefined;
  /** 命名隧道启用开关（2026-12-02）：false=配置保留但停用（走快速隧道），默认关闭——保存配置不
   *  联动开关；切换由 GUI 开关（二次确认）发起并联动刷新链接生效 */
  private customEnabled = false;
  private enabled = false; // 用户期望态（持久化面）；failed 也算期望开
  private enableInFlight = false; // enable 进行中旗（终审 P1 波顺手项 A）：starting 期重入短路防双 spawn
  private proc: ChildProcessLike | null = null; // 只存最新一个进程引用
  private stdoutBuf = '';
  /** stderr 扫描缓冲与错误展示尾窗分立：扫描面用大缓冲（64K），展示面只留尾 200 字符——
   *  建链横幅（框线+URL+提示 ~470 字符）会把 URL 推出小尾窗，扫描窗小即「https://」被截丢 */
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
    const born = loadExposeState(deps.dataDir);
    this.token = born?.token ?? '';
    this.customHost = born?.customHost;
    this.customToken = born?.customToken;
    this.customEnabled = born?.customEnabled === true;
  }

  /** 二进制定位单点：vendor 内嵌命中=包内路径；未命中=PATH 字面 `cloudflared`（dev 装机兜底，不触网）。
   *  enable/respawn 两处共用一行口径 */
  private resolveBin(): string {
    return this.vendorBin() ?? 'cloudflared';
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
   *  仅真实 enable 调用重生）。in-flight starting 重入维持短路——返回当前快照不双 spawn
   *  （终审 P1 波顺手项 A。崩溃退避窗（status=starting 但旗已落）重入仍走完整路径=手动强制
   *  即刻重试，语义保留）。promise 在 running/failed 才 settle */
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

    // 命名隧道模式预检（2026-12-02）：开关启用但 token 缺席（配置面只填了主机名）直接 failed——
    // 不进 starting 循环空转（spawn 必因 token 校验被 cloudflared 拒，退避重试无意义）；
    // 开关停用则走快速隧道，不在此预检
    if (this.namedActive() && (typeof this.customToken !== 'string' || this.customToken === '')) {
      return this.failAs('Custom-domain tunnel is configured without a token — paste the tunnel token from the Cloudflare dashboard');
    }

    // 二进制定位与 respawn 同一行口径（resolveBin 单点）
    const bin = this.resolveBin();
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
    if (this.customHost !== undefined) {
      s.customHost = this.customHost;
      s.customEnabled = this.customEnabled;
    }
    return s;
  }

  /** 换 token 并持久化；进程不重启（运行中隧道的访问面走 cookie，换 token 即旧值失效） */
  refreshToken(): string {
    this.token = generateExposeToken();
    this.persistState();
    return this.token;
  }

  /** 当前自定义域名（config 端点/状态帧消费；undefined=快速隧道模式） */
  getCustomHost(): string | undefined {
    return this.customHost;
  }

  /** 当前已保存的命名隧道 token（config 端点回显面，GUI 眼睛切换显示；仅 auth 端点透出，
   *  不入 WS 帧——帧面广播到手机端不含敏感值） */
  getCustomToken(): string | undefined {
    return this.customToken;
  }

  /** 命名隧道启用开关现值（undefined=未配置） */
  getCustomEnabled(): boolean | undefined {
    return this.customHost !== undefined ? this.customEnabled : undefined;
  }

  /** 命名隧道模式判定（spawn 分支/扫描分支单点）：host 在场且开关启用即命名模式——token 是否
   *  在场不参与本判定（空 token 由 enableRun 预检 failAs 拦截；若在此判空，缺 token 时本判定恒
   *  false=预检永不触发，转而 spawn 快速隧道空转——实测 60s timeout 根因） */
  private namedActive(): boolean {
    return this.customHost !== undefined && this.customEnabled;
  }

  /** 配置/清除自定义域名隧道（2026-12-02）：host 空=清除（回快速隧道并复位开关为关闭）；非空=
   *  归一后连同 tunnel token 持久化，**不改 customEnabled**（配置与开关解耦：首次保存保持默认关闭，
   *  修改配置不翻转当前开关态）。不 kill 在跑进程；快照随 transition 重广播 */
  setCustomDomain(rawHost: string | undefined, rawToken: string | undefined): { ok: true } | { ok: false; error: string } {
    if (rawHost === undefined || rawHost.trim() === '') {
      this.customHost = undefined;
      this.customToken = undefined;
      this.customEnabled = false;
    } else {
      const host = normalizeExposeHost(rawHost);
      if (host === undefined) return { ok: false, error: 'invalid hostname' };
      const tk = typeof rawToken === 'string' ? rawToken.trim() : '';
      if (tk === '') return { ok: false, error: 'tunnel token required' };
      this.customHost = host;
      this.customToken = tk;
    }
    this.persistState();
    this.transition(this.status); // 原状态重广播：帧面带上新 customHost
    return { ok: true };
  }

  /** 命名隧道启用开关（2026-12-02）：仅当配置在座可切换；不 respawn——上层切完 enable/刷新链接
   *  生效；transition 重广播快照（GUI 帧面开关位即时回显） */
  setCustomEnabled(on: boolean): { ok: true } | { ok: false; error: string } {
    if (this.customHost === undefined) return { ok: false, error: 'custom domain not configured' };
    this.customEnabled = on;
    this.persistState();
    this.transition(this.status);
    return { ok: true };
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
    if (this.customHost !== undefined) {
      st.customHost = this.customHost;
      st.customToken = this.customToken;
      st.customEnabled = this.customEnabled;
    }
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

  /** URL 就绪扫描单点（stdout/stderr 两路 data 共用）：快速隧道=扫 trycloudflare 横幅 URL；
   *  命名隧道（token 模式，2026-12-02）=URL 恒为配置的 customHost，扫 `Registered tunnel
   *  connection` 注册就绪横幅——任一命中且未 running 时置 running + 持久化 url */
  private scanReady(buf: string): void {
    if (this.status === 'running') return;
    if (this.namedActive()) {
      if (!NAMED_READY_RE.test(buf)) return;
      this.clearRegistrationTimer();
      this.url = `https://${this.customHost}`;
    } else {
      const hit = URL_RE.exec(buf);
      if (hit === null) return;
      this.clearRegistrationTimer();
      this.url = hit[0];
    }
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
    // error 先于 transition 落值：transition 即 onChange 广播——后置会让 WS 帧的 error 为空，
    // 手机/桌面弹窗只见 failed 不见原因
    this.error = 'Too many create requests — will retry automatically in about 10 minutes';
    this.transition('failed');
    this.flushWaiters();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.respawn();
    }, this.throttleRetryMs);
  }

  private startProc(bin: string): void {
    // 命名隧道（token 模式，2026-12-02）：ingress 归 Cloudflare 后台（dashboard 配服务地址），
    // 命令行不带 --url；--no-autoupdate 是 tunnel 级参数，必须置于 `run` 子命令之前（放 run 后会被
    // urfave/cli 拒为未定义 flag 并在 stdout 打用法后 exit 0）。开关停用即回快速隧道，配置保留随时切回。
    // --protocol http2（2026-12-05 用户实测「手机打不开链接」复盘）：家用/办公网常封出站 UDP 7844
    // （QUIC 传输），auto 档会陷在 quic 重试风暴里分钟级不落网、偶发回退时好时坏——恒走 http2
    // （TCP 7844）在通/不通两网都秒连，稳定性优先于 QUIC 弱网增益
    const args = this.namedActive()
      ? ['tunnel', '--protocol', 'http2', '--no-autoupdate', 'run', '--token', this.customToken ?? '']
      : ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${this.port}`, '--no-autoupdate'];
    const proc: ChildProcessLike = this.spawnFn
      ? this.spawnFn(bin, args)
      : nodeSpawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    this.provisionThrottled = false;
    this.stdoutBuf = '';
    this.stderrBuf = '';
    this.stderrTail = '';
    this.log?.(`expose: spawn cloudflared ${this.namedActive() ? `tunnel run --token … (named, https://${this.customHost})` : `tunnel --url http://127.0.0.1:${this.port}`}`);
    proc.stdout?.on('data', (chunk: Buffer | string) => {
      this.stdoutBuf = (this.stdoutBuf + String(chunk)).slice(-STREAM_BUF_CHARS);
      this.scanReady(this.stdoutBuf);
      this.watchThrottle(this.stdoutBuf);
    });
    proc.stderr?.on('data', (chunk: Buffer | string) => {
      this.stderrBuf = (this.stderrBuf + String(chunk)).slice(-STREAM_BUF_CHARS);
      this.stderrTail = this.stderrBuf.slice(-STDERR_TAIL_CHARS); // 展示面只是尾巴；扫描面用全量缓冲
      this.scanReady(this.stderrBuf); // 真机横幅在 stderr（快速隧道=URL 横幅；命名隧道=注册就绪横幅）
      this.watchThrottle(this.stderrBuf);
    });
    proc.on('exit', (code) => this.onExit(proc, code));
    this.clearRegistrationTimer();
    this.registrationTimer = setTimeout(() => this.onRegistrationTimeout(), this.registrationTimeoutMs);
  }

  /** 失败计窗 + 退避重启/连崩 failed 收口（注册超时与进程退出两路共用）：滑窗过滤+计数；
   *  窗内达 maxFails 置 failed（error=调用方给定文案），否则指数退避（backoffMs*2^(n-1)）定时不息重启 */
  private registerFailAndReschedule(errorForMaxFails: string): void {
    const now = Date.now();
    this.failTimes = this.failTimes.filter((t) => now - t < this.failWindowMs);
    this.failTimes.push(now);
    if (this.failTimes.length >= this.maxFails) {
      this.failAs(errorForMaxFails);
      return;
    }
    this.transition('starting');
    const delay = this.backoffMs * 2 ** (this.failTimes.length - 1);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.respawn();
    }, delay);
  }

  /** 注册超时（反馈轮 2026-11-30）：URL 久候不至=一次失败——杀进程（引用身份，exit 不双计）+
   *  既有退避重启/连崩 failed 循环；错误面明示「注册超时」而非笼统 exit */
  private onRegistrationTimeout(): void {
    this.registrationTimer = null;
    const proc = this.proc;
    if (proc === null || this.status !== 'starting' || !this.enabled) return;
    if (this.provisionThrottled) { this.scheduleThrottleRetry(); return; } // 429 限流:10 分钟慢重试,不计崩溃
    this.killProc(); // 引用身份清空——exit 事件据此忽略，不与超时双计
    this.registerFailAndReschedule('Tunnel registration timed out — the cloud did not respond; try again later');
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
    const detail = this.stderrTail.trim() !== '' ? this.stderrTail : this.stdoutBuf.trim().slice(0, STDERR_TAIL_CHARS);
    this.registerFailAndReschedule(detail !== '' ? detail : `cloudflared exit ${code}`);
  }

  /** 退避/限流到期后的重启；期间被 disable/failed 则放弃（failed 仅限流慢重试放行） */
  private async respawn(): Promise<void> {
    if (this.proc !== null || !this.enabled || this.status === 'off') return;
    if (this.status === 'failed' && !this.autoRetry) return; // failed 默认不自动重试;autoRetry=限流慢重试放行
    this.autoRetry = false;
    this.transition('starting');
    const bin = this.resolveBin();
    if (this.proc !== null || !this.enabled || this.status !== 'starting') return; // 期间被 disable/enable
    this.startProc(bin);
  }
}
