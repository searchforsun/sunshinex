/**
 * gui-verify 原语库：浏览器探测/自起、CDP 连接、实例登记（AGENTS.md §2 手动门，spec 2026-12-14 P1）。
 * 零新增依赖（ws 已在）；纯 HTTP+CDP 不碰 PTY；数据域恒隔离（SUNSHINEX_DATA_DIR → .audit/gui-verify/data，
 * SUNSHINEX_SUNX_DIR 同轨隔离——boot 舰队扫否则触用户 ~/.sunshinex/sunx）；自起进程 detached（up 即退，
 * 控制台组回收不掉 daemon/浏览器——跨调用 up/down 生命周期的 Windows 前提）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

export const REPO = path.resolve(import.meta.dirname, '..', '..');
// 审计目录：GUI_VERIFY_AUDIT_DIR 可注入（wiring 测试隔离专用约定），缺省仓内 .audit/gui-verify/
export const AUDIT = process.env.GUI_VERIFY_AUDIT_DIR ?? path.join(REPO, '.audit', 'gui-verify');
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

export function alive(pid) {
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
    '--disable-sync',
    '--disable-extensions',
    'about:blank',
  ], { stdio: 'ignore', detached: true });
  child.unref();
  try {
    const port = await waitDevtoolsPort(profileDir);
    return { child, port, profileDir };
  } catch (e) {
    // 端口回读失败也须收尸：browser 已 spawn（detached 存活），泄漏则锁死 browser-profile，下次 up 的 rmSync 恒败
    try { child.kill(); } catch { /* 已死即目标态 */ }
    throw e;
  }
}

/** CDP 会话：ws 长连一个 page target，send/evalJs 双原语（task 池 + 事件忽略） */
export async function connectCdp(debugPort, pageUrl) {
  const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
  // 优先 http(s) 页——Edge 自起的 edge://sync-confirmation-dialog 等浏览器内建页会排在 list 头部
  const page = list.find((t) => t.type === 'page' && /^https?:/i.test(t.url)) ?? list.find((t) => t.type === 'page');
  if (!page) throw new Error('CDP 无 page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  let seq = 0;
  const pend = new Map();
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    const t = setTimeout(() => {
      pend.delete(id);
      rej(new Error(`CDP send 超时（30s）：${method}——目标页已死/调试通道断`));
    }, 30_000);
    pend.set(id, (m) => { clearTimeout(t); res(m); });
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

function logTail(logFile) {
  try {
    return fs.readFileSync(logFile, 'utf8').trimEnd().split('\n').slice(-4).join(' | ').slice(0, 240);
  } catch {
    return '（无日志）';
  }
}

/** 回执端口解析：daemon 输出重定向 daemon.log（up 即退，管道会断→运行期 [expose]/[serve] 行会 EPIPE 崩 daemon），轮询日志取 listening 行 */
function parsePort(child, logFile, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      if (child.exitCode !== null || child.signalCode !== null) {
        reject(new Error(`daemon 提前退出（exit ${child.exitCode ?? child.signalCode}）——日志尾：${logTail(logFile)}——检查 dist 是否在（pnpm build）`));
        return;
      }
      try {
        const m = fs.readFileSync(logFile, 'utf8').match(/listening at http:\/\/127\.0\.0\.1:(\d+)/);
        if (m) { resolve(Number(m[1])); return; }
      } catch { /* 未写盘继续等 */ }
      if (Date.now() - t0 > timeoutMs) {
        reject(new Error(`daemon 回执超时（未出现 listening 行）——日志尾：${logTail(logFile)}`));
        return;
      }
      setTimeout(tick, 200);
    };
    tick();
  });
}

/** 起 daemon（全数据面隔离+家目录钉扎+--port 0 直传+输出落 daemon.log+detached 脱离控制台组）；返回子进程与回执端口 promise。
 *  数据面隔离（评审 fix 1/5 裁定全组注入）：DATA_DIR（会话域+daemon 状态档+retention state）+ PROJECTS_DIR +
 *  SUNX_DIR（群组容器随其 -groups 派生）+ CHANNELS_DIR——retention 清扫扫描域（projects 全 slug+sunx+channels
 *  三域并扫）由此全假档化；ARCHIVE_RETENTION_DAYS=0 双保险（resolveRetentionDays('0')=0 在扫描前短路的
 *  软禁闸——真实归档会话 30 天删除风险根除）。
 *  家目录钉扎（评审 fix 2/5 裁定，取代 fix 1/5 对 GUI 态面的「记录式接受」）：HOME/USERPROFILE 恒指
 *  <AUDIT>/home——settingsPathOf('global')=userConfigDir()/settings.json，而 userConfigDir() 读序=
 *  SUNSHINEX_USER_CONFIG_DIR env 缝最前、HOME 派生垫底（config/env.ts，2026-12-17 backlog B1 落地）：
 *  缝存在故 launchDaemon 以下显式 delete 中和继承，runner shell 携该变量时钉扎治理如旧——测试条目/
 *  伪 apiKey 永不触真实 ~/.sunshinex/settings.json；副产=验证会话不装配真实凭据/MCP/插件。先例=产品
 *  自有测试姿态全绿在案：scripts/test-env.cjs（全量门 HOME 钉+同款缝中和）、gui/src/
 *  e2e.test.ts:288-296（双钉 HOME/USERPROFILE，注释即 app-state 理由）、daemon.test.ts:942
 *  （withSettingsDaemon 同口径）。USERPROFILE 同钉：homeDir() 只读 HOME（Windows Node os.homedir() 优先
 *  USERPROFILE），git-for-windows/ssh 等子进程读 USERPROFILE——双钉防半改道。数据面四注入保留（纵深）。
 *  凭据 env 槽剥除（Task3 fix I1+终审 I2）：HOME 钉扎令 settings cfg 恒空后，process.env 直兜底（model/adapter.ts
 *  SUNSHINEX_API_KEY/BASE_URL/MODEL 三槽 + config/env.ts EMBEDDING_* 同族回退 + websearch BING_API_KEY）
 *  成唯一凭据源——有钥 runner 上验证会话发真实 API 调用（花真 token）且 send-error 断言面失形；七槽全剥
 *  后适配器报 not configured=确定可见错误。 */
export async function launchDaemon(dataDir) {
  // 项目层 settings 预检（final review I1）：daemon 以 cwd=仓库根起，CLI 装载链 loadSettingsChain(process.cwd())
  // 读 <REPO>/.sunshinex/settings.json（项目层，gitignored、可含真实 providers/apiKey），其值按
  // 「已导出环境变量 > 项目 settings > 全局 settings」在父 env 剥除之后重新武装槽位——HOME 钉扎与凭据
  // 剥离双双被绕。在场即拒起（fail-fast 于任何 spawn 之前），移走或临时改名后重试。
  const repoSettings = path.join(REPO, '.sunshinex', 'settings.json');
  if (fs.existsSync(repoSettings)) {
    throw new Error(`仓库项目层 settings.json 在场（可含真实 providers）——gui-verify 拒绝在该仓起验证会话；移走或临时改名后重试（${repoSettings}）`);
  }
  fs.mkdirSync(AUDIT, { recursive: true });
  const home = path.join(AUDIT, 'home');
  fs.mkdirSync(home, { recursive: true });
  const logFile = path.join(AUDIT, 'daemon.log');
  const logFd = fs.openSync(logFile, 'w');
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    SUNSHINEX_DATA_DIR: dataDir,
    SUNSHINEX_PROJECTS_DIR: path.join(AUDIT, 'projects'),
    SUNSHINEX_SUNX_DIR: path.join(AUDIT, 'sunx'),
    SUNSHINEX_CHANNELS_DIR: path.join(AUDIT, 'channels'),
    SUNSHINEX_ARCHIVE_RETENTION_DAYS: '0',
  };
  // 凭据槽剥除（七槽）：模型三槽（API_KEY/BASE_URL/MODEL）+ embedding 同族三槽（EMBEDDING_API_KEY/
  // EMBEDDING_BASE_URL/EMBEDDING_MODEL，config/env.ts 回退同名主键故一并剥）+ SUNSHINEX_BING_API_KEY
  // （harness/tools/websearch.ts 直读，休眠至模型轮触发 websearch）——全仓 env 直读凭据面仅此七槽
  // （channels secret 已退役改 cfg 承载），验证会话不装配真实凭据
  for (const k of ['SUNSHINEX_API_KEY', 'SUNSHINEX_BASE_URL', 'SUNSHINEX_MODEL', 'SUNSHINEX_EMBEDDING_API_KEY', 'SUNSHINEX_EMBEDDING_BASE_URL', 'SUNSHINEX_EMBEDDING_MODEL', 'SUNSHINEX_BING_API_KEY']) delete env[k];
  // userConfigDir 覆盖槽中和（遗留终审 I1）：config/env.ts userConfigDir() 读序=本缝最前、HOME 派生
  // 垫底——runner shell 携 SUNSHINEX_USER_CONFIG_DIR 时整个配置面（settings.json/mcp.json/plugins/
  // 全局 skills/teams/agents/prompts 根）静默绕过钉扎 home，banner 所证隔离失效；删槽即钉扎重归治理
  delete env.SUNSHINEX_USER_CONFIG_DIR;
  // websearch 两槽注入记录（B7）：SUNSHINEX_WEBSEARCH_ENDPOINT / SUNSHINEX_BING_API_KEY 是 runner
  // 主动注入面（非意外继承），进不进验证会话均系此处显式裁定——前者不在剥除名单（非凭据，仅重定向
  // 搜索流量且 network guard 判界随之，runner 可注入本地 mock）；后者在七槽剥除名单内（凭据，休眠至
  // websearch 工具被真回合触发，防有钥 runner 烧真实搜索配额）
  // 隔离横幅（父进程侧落日志）：daemon.log 即审计面可回查的注入证据（retention days=0 与 HOME 钉证明法）
  fs.writeSync(logFd, `[gui-verify] isolation env: HOME=${env.HOME} USERPROFILE=${env.USERPROFILE} SUNSHINEX_DATA_DIR=${env.SUNSHINEX_DATA_DIR} SUNSHINEX_PROJECTS_DIR=${env.SUNSHINEX_PROJECTS_DIR} SUNSHINEX_SUNX_DIR=${env.SUNSHINEX_SUNX_DIR} SUNSHINEX_CHANNELS_DIR=${env.SUNSHINEX_CHANNELS_DIR} SUNSHINEX_ARCHIVE_RETENTION_DAYS=${env.SUNSHINEX_ARCHIVE_RETENTION_DAYS} credentialEnvSlots=stripped(7) userConfigDirOverride=neutralized\n`);
  // --port 0 直传（serve CLI 恢复临时端口形态后规避层退场）：listen(0) 内核派位，回执恒报实际
  // 监听端口——parsePort 照旧从 daemon.log listening 行解析真实值
  const child = spawn(process.execPath, [path.join(REPO, 'dist', 'cli', 'index.js'), 'serve', '--port', '0'], {
    cwd: REPO,
    env,
    stdio: ['ignore', logFd, logFd],
    detached: true,
  });
  child.unref();
  return { child, portPromise: parsePort(child, logFile) };
}
