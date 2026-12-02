import { spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import { randomBytes } from 'crypto';
import * as path from 'path';
import { parseSettingsFile, loadGlobalSettings } from '../config/settings';
import { userConfigDir } from '../config/env';
import type { McpServerConfig } from '../types';

/** 内置插件单进程宿主(2026-11-03):每个进程(daemon/CLI)每个插件只起一个宿主,全部会话经 HTTP
 *  各连一条 MCP 连接,会话键/项目数据目录随连接 URL 下发,宿主按连接隔离会话态——
 *  - browser-use:server/host.js(每会话专属浏览器上下文,状态按会话持久)
 *  - computer-use:server/index.js --http(桌面共享;每会话「最近截图坐标系」与截图目录隔离)
 *  宿主 stdin 管道由本进程持有,进程退出即宿主收尾退出。浏览器宿主形态(内置侧栏/系统浏览器/
 *  无头)随运行环境定,桌面档可被「使用系统浏览器」开关(全局 settings)改走系统浏览器——形态
 *  漂移即宿主重启,见 browserHostMode/ensureHost。 */
type BrowserHostMode = 'builtin' | 'default' | 'headless';

/** 浏览器插件 server 名(manifest mcpServers 键) */
export const BROWSER_SERVER_NAME = 'browser-use';

/** 系统浏览器档常驻档案路径单点（宿主 --profile 启动参数与 serve 收割判据同源；惰性求值——
 *  测试可运行期重定向 HOME）：`<userConfigDir>/plugins/browser-use/profile` */
export function browserUseProfileDir(): string {
  return path.join(userConfigDir(), 'plugins', 'browser-use', 'profile');
}

/** 单进程宿主化的插件 server(manifest mcpServers 键)→ 宿主启动脚本与参数。
 *  浏览器 --profile=用户级常驻档案(2026-12-01「使用系统浏览器」档共享持久上下文的落盘位,
 *  登录一次永久保留;位在 userConfigDir——系统浏览器=用户一份身份,不随项目分档) */
const HOSTED: Record<string, { script: string; args: () => string[] }> = {
  [BROWSER_SERVER_NAME]: { script: path.join('server', 'host.js'), args: () => ['--mode', browserHostMode(), '--profile', browserUseProfileDir()] },
  'computer-use': { script: path.join('server', 'index.js'), args: () => ['--http'] },
};

export function isHostedServer(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(HOSTED, name);
}

/** 「使用系统浏览器」读取单点(2026-11-30 用户裁定):全局 settings plugins.browser-use.config
 *  .useSystemBrowser=true 时,桌面端浏览器自动化不再驱动内置侧栏浏览器,改起系统默认浏览器。
 *  只读全局档(桌面壳级行为,无项目级语义——设置面开关亦恒写全局);档缺失/形状不符/畸形档
 *  (parseSettingsFile fail-fast 抛错)一律视同未设,回落运行环境缺省形态 */
export function useSystemBrowserPreferred(): boolean {
  try {
    const rec = parseSettingsFile(loadGlobalSettings())?.plugins;
    if (typeof rec !== 'object' || rec === null || Array.isArray(rec)) return false;
    const entry = (rec as Record<string, unknown>)['browser-use'];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return false;
    const config = (entry as { config?: unknown }).config;
    return typeof config === 'object' && config !== null && !Array.isArray(config) && (config as Record<string, unknown>).useSystemBrowser === true;
  } catch {
    return false;
  }
}

/** 运行环境→浏览器形态:桌面壳(daemon 在 Electron 主进程)=内置侧栏;sunshinex serve(网页端)=
 *  系统默认浏览器;其余(TUI/CLI)=无头。桌面档可被「使用系统浏览器」开关改走 default(2026-11-30):
 *  GUI 不再驱动内置侧栏,自动化在系统默认浏览器进行;serve/无头档不受开关影响(形态本就吻合) */
export function browserHostMode(): BrowserHostMode {
  if (process.versions.electron !== undefined) return useSystemBrowserPreferred() ? 'default' : 'builtin';
  if (process.env.SUNSHINEX_HOST === 'serve') return 'default';
  return 'headless';
}

/** 宿主启动上限:超时视为失败(本轮不挂浏览器工具,下轮重试) */
const HOST_START_TIMEOUT_MS = 10_000;

const hosts = new Map<string, Promise<{ port: number; token: string }>>();
/** 宿主启动形态与子进程账(浏览器宿主「形态变更重启」单点消费):browserHostMode 随「使用系统
 *  浏览器」开关翻转,而在跑宿主的 --mode 是启动期定死的——模式漂移即重启:旧宿主 stdin 收尾
 *  (宿主见管道断开→保存态退出),新宿主新端口 → 连接签名变 → 各会话下轮装配重建(「新会话生效」) */
const startedModes = new Map<string, BrowserHostMode>();
const hostChildren = new Map<string, ChildProcess>();

function startHost(name: string, pluginDir: string): Promise<{ port: number; token: string }> {
  const token = randomBytes(16).toString('hex');
  const spec = HOSTED[name]!;
  const promise = new Promise<{ port: number; token: string }>((resolve, reject) => {
    const child = spawn('node', [path.join(pluginDir, spec.script), ...spec.args(), '--token', token], {
      cwd: pluginDir,
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
    });
    hostChildren.set(name, child);
    let settled = false;
    const fail = (msg: string): void => {
      if (settled) return;
      settled = true;
      if (hosts.get(name) === promise) hosts.delete(name); // 身份守卫:防误删形态重启后已换上的新宿主
      child.kill();
      reject(new Error(`${name} host failed to start: ${msg}`));
    };
    const timer = setTimeout(() => fail(`no response within ${HOST_START_TIMEOUT_MS}ms`), HOST_START_TIMEOUT_MS);
    let buf = '';
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl < 0 || settled) return;
      try {
        const port = (JSON.parse(buf.slice(0, nl)) as { port?: unknown }).port;
        if (typeof port !== 'number') throw new Error('bad handshake');
        settled = true;
        clearTimeout(timer);
        resolve({ port, token });
      } catch (e) {
        clearTimeout(timer);
        fail(e instanceof Error ? e.message : String(e));
      }
    });
    child.on('error', (e) => { clearTimeout(timer); fail(e.message); });
    // 宿主退出(崩溃/被杀):清缓存,下次装配重启(端口变→连接签名变→宿主侧会话重连)
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (hostChildren.get(name) === child) hostChildren.delete(name);
      if (!settled) fail(`exited with code ${code}`);
      else if (hosts.get(name) === promise) hosts.delete(name); // 身份守卫:旧宿主迟退场不得删掉新宿主缓存
    });
    child.unref();
    // stdio 流运行时有 unref(Node 计数面)但 @types/node 的流类型未声明——窄断言+可选调用,daemon 不被插件管道钉活
    (child.stdout as unknown as { unref?: () => void }).unref?.();
    (child.stdin as unknown as { unref?: () => void }).unref?.();
  });
  return promise;
}

function ensureHost(name: string, pluginDir: string): Promise<{ port: number; token: string }> {
  // 浏览器宿主形态变更重启(2026-11-30「使用系统浏览器」开关):在跑宿主按旧 --mode 起的,
  // stdin 收尾(保存态退出)+清缓存,本次装配按新形态重启
  if (name === BROWSER_SERVER_NAME) {
    const want = browserHostMode();
    if (startedModes.get(name) !== undefined && startedModes.get(name) !== want) {
      startedModes.delete(name);
      hosts.delete(name);
      hostChildren.get(name)?.stdin?.end();
    }
  }
  let h = hosts.get(name);
  if (h === undefined) {
    h = startHost(name, pluginDir);
    hosts.set(name, h);
    if (name === BROWSER_SERVER_NAME) startedModes.set(name, browserHostMode());
  }
  return h;
}

/** 把单进程宿主化插件的 manifest server(stdio 占位)改写为宿主 HTTP 连接:URL 携带本会话键/座位/
 *  项目数据目录(浏览器另带桌面 facade 端点),宿主据此给出该会话的隔离态与输出目录 */
export async function hostedPluginServer(
  cfg: McpServerConfig,
  session: { key: string; seat: string },
  dataDir: string,
): Promise<McpServerConfig> {
  if (cfg.cwd === undefined) throw new Error(`${cfg.name} plugin directory unknown`);
  const h = await ensureHost(cfg.name, cfg.cwd);
  const q = new URLSearchParams({ key: session.key, seat: session.seat, dataDir });
  const cdp = process.env.SUNSHINEX_BUILTIN_CDP;
  if (cfg.name === BROWSER_SERVER_NAME && browserHostMode() === 'builtin' && cdp !== undefined && cdp !== '') q.set('cdp', cdp);
  return {
    name: cfg.name,
    transport: 'http',
    url: `http://127.0.0.1:${h.port}/mcp?${q.toString()}`,
    headers: { Authorization: `Bearer ${h.token}` },
    ...(cfg.disabledTools !== undefined ? { disabledTools: cfg.disabledTools } : {}),
  };
}
