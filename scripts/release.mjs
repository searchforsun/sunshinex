#!/usr/bin/env node
// SunshineX 发版脚本（跨平台：Windows / macOS / Linux，node scripts/release.mjs）：
// 全量验证 → npm pack → 创建 GitHub Release 并上传 tgz 附件。
// 仅依赖 node 内置模块 + git / npm（pnpm 可选加速）/ gh；不依赖 sh/sed/du/jq/curl。
// 发布后任何机器一条链接直装（npm 原生支持 tarball URL）：
//   npm install -g https://github.com/<owner>/<repo>/releases/download/<tag>/<name>-<version>.tgz
import * as fs from 'node:fs';
import * as https from 'node:https';
import * as os from 'node:os';
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { artifactLabel, listDesktopArtifacts } from './release-artifacts.mjs';

// Windows 下 npm/pnpm 实体是 .cmd 脚本：Node ≥ 18.20（CVE-2024-27980）禁止 spawn 直接执行
// .cmd/.bat（一律 EINVAL），必须经 shell 调用；git/gh/node 为原生可执行，免 shell 免引号语义
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const PNPM = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

const usage = () => {
  console.log(`用法: scripts/release.mjs [--version 0.2.0 | --bump patch|minor|major] [--dry-run] [--skip-verify] [--allow-dirty] [--clobber] [--no-gui]

  --version X.Y.Z  以指定版本号发版：写回 package.json 并随发版提交推送（固定版本，不自动递增）
  --bump patch     发版前自动递增版本号并写回 package.json（随发版提交推送）：patch=0.1.0→0.1.1
  （不带两者）      使用 package.json 当前版本号直接发版（不自动递增；同版本重发加 --clobber）
  --dry-run        只做全量验证 + npm pack，不触网上传（打印将产生的安装链接）
  --skip-verify    跳过全量测试与 selfcheck（不推荐）
  --allow-dirty    允许工作区未提交/未推送时发布（tag 打在远端 HEAD，本地未推送提交不包含在内）
  --clobber        Release 已存在时覆盖同名附件（同版本重发用；缺省拒绝，防误覆盖已发布版本）
  --no-gui         跳过 GUI 安装包（Setup/portable exe）的构建与上传，只发 TUI tgz
                   （非 Windows 主机无 wine 无法出 win 安装包时用；GUI 代码门禁仍照跑）

发版产物（同一 Release、同一版本 tag、不同安装包）：
  TUI：sunshinex-agent-<ver>.tgz（npm 直装链接）
  GUI：sunshinex-<ver>-<os>-<arch>-setup.exe 等（每个系统/架构一个包；命名单点 scripts/release-artifacts.mjs）

版本语义（链接随版本走，一次发布一个永久可回溯的地址）:
  每次发版必须对应新版本号 → 新 tag + 新链接，旧版本 Release 永不覆盖
  同版本号重发需显式 --clobber（覆盖该版本附件，链接不变）

上传通道（自动探测，三选一）:
  1. gh CLI（推荐）          gh auth login 一次即可（多仓库通用）
  2. GITHUB_TOKEN + fetch    GITHUB_TOKEN=<pat> node scripts/release.mjs（内置 fetch，无 jq 无 curl）
  3. git 凭据助手 + fetch    复用 clone/push 已存的凭据（能 git push 通常即可用，无需另装 gh 或配 PAT）
  通道决议在开头完成：缺通道立即报出，不会等跑完全量验证与打包之后才失败。`);
};

const die = (msg) => {
  console.error(`release: ${msg}`);
  process.exit(1);
};
const say = (msg) => console.log(`==> ${msg}`);

// PATH 探测（对标 sh 的 command -v；win32 按 PATHEXT 补全后缀）
function has(cmd) {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      try {
        fs.accessSync(path.join(dir, cmd + ext));
        return true;
      } catch {
        /* 继续探测 */
      }
    }
  }
  return false;
}

function run(cmd, args, opts = {}) {
  // win32 下 .cmd/.bat 只能经 shell 执行（Node ≥ 18.20 免 shell spawn 报 EINVAL）。
  // 启动式取 Node 官方文档给出的显式形态 spawn(cmd.exe, ['/c', cmd, ...args])，**不用** shell:true 与 args 并用：
  // 后者自 Node 22.15 起弃用（DEP0190——args 会被重拼并再转义一遍，多一层引号语义不确定）；
  // 本脚本传的皆为无空格无引号的简单 token（'pack' '--cache' '.npm-cache'），显式 argv 零转义、路径更窄。
  // windowsHide 抑制控制台闪窗（与 ProcessSandbox.exec 同口径）；POSIX 与 .exe 恒免 shell。
  const isWinScript = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
  const file = isWinScript ? process.env.ComSpec ?? 'cmd.exe' : cmd;
  const argv = isWinScript ? ['/c', cmd, ...args] : args;
  const r = spawnSync(file, argv, { encoding: 'utf8', windowsHide: true, ...(opts.stdio ? { stdio: opts.stdio } : {}), ...(opts.cwd ? { cwd: opts.cwd } : {}), ...(opts.env ? { env: opts.env } : {}) });
  if (opts.allowFail) return r;
  if (r.error) die(`${cmd} 执行失败：${r.error.message}`);
  if (r.status !== 0) die(`${cmd} ${args.join(' ')} 失败（exit=${r.status}）${r.stderr ? `：${String(r.stderr).trim()}` : ''}`);
  return r;
}

// ---------- 参数解析 ----------
let DRY_RUN = false;
let SKIP_VERIFY = false;
let ALLOW_DIRTY = false;
let CLOBBER = false;
let NO_GUI = false;
let TARGET_VERSION = '';
let BUMP = '';
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--dry-run') DRY_RUN = true;
  else if (a === '--skip-verify') SKIP_VERIFY = true;
  else if (a === '--allow-dirty') ALLOW_DIRTY = true;
  else if (a === '--clobber') CLOBBER = true;
  else if (a === '--no-gui') NO_GUI = true;
  else if (a === '--version') {
    if (i + 1 >= argv.length) die('--version 需要版本号参数，如 --version 0.2.0');
    TARGET_VERSION = argv[++i];
  } else if (a === '--bump') {
    if (i + 1 >= argv.length) die('--bump 需要档位参数：patch | minor | major');
    BUMP = argv[++i];
  } else if (a === '-h' || a === '--help') {
    usage();
    process.exit(0);
  } else {
    die(`未知参数：${a}（--help 看用法）`);
  }
}
if (TARGET_VERSION && BUMP) die('--version 与 --bump 互斥，二选一');

// ---------- 定位仓库根（对标 sh 的 SCRIPT_DIR/ROOT 解析）----------
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(SCRIPT_DIR);
process.chdir(ROOT);

// ---------- 依赖检查 ----------
if (!has('git')) die('需要 git');
if (!has(NPM) && !has('npm')) die('需要 npm');

// ---------- 版本计算 ----------
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
let VERSION = pkg.version;

// 目标版本：--version 显式指定 > --bump 按档位递增 > 缺省用 package.json 当前版本
if (BUMP) {
  if (!['patch', 'minor', 'major'].includes(BUMP)) die('--bump 仅支持 patch | minor | major');
  const [maj, min, pat] = VERSION.split('.').map(Number);
  const out = BUMP === 'major' ? [maj + 1, 0, 0] : BUMP === 'minor' ? [maj, min + 1, 0] : [maj, min, pat + 1];
  TARGET_VERSION = out.join('.');
}
if (TARGET_VERSION) {
  if (!/^\d+\.\d+\.\d+$/.test(TARGET_VERSION)) die(`版本号须为 X.Y.Z 形态：${TARGET_VERSION}`);
  if (TARGET_VERSION === VERSION && !CLOBBER) {
    die(`目标版本与当前版本相同（${VERSION}）：换新版本号发新 Release，同版本重发加 --clobber`);
  }
}

const TAG = `v${TARGET_VERSION || VERSION}`;
let TGZ_NAME = `sunshinex-agent-${TARGET_VERSION || VERSION}.tgz`;

// ---------- origin → owner/repo ----------
const remoteUrl = run('git', ['remote', 'get-url', 'origin'], { allowFail: true }).stdout?.trim() || '';
if (!remoteUrl) die('未找到 origin 远程');
const REPO = remoteUrl.replace(/^git@github\.com:/, '').replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '');
if (!/^[^/]+\/[^/]+$/.test(REPO)) die(`origin 不是 github 仓库：${REPO}`);

// ---------- 上传通道（开始处决议）----------
// 决议必须早于全量验证：缺通道却要跑完 tsc + 全量测试 + 打包几分钟才报错，纯属白等。
// git 协议本身**没有**上传 Release 附件的能力（附件只存在于 REST API），但 git 为 clone/push 存下的凭据可以复用来调 API——
// 这正是「本机已经能用 git 推代码」时该有的默认体验：不必为发版再装 gh 或另配 PAT。
const HOST = 'github.com'; // 两种受支持的 origin 形态（https://github.com/…、git@github.com:…）都指向它

/**
 * 从 git 凭据助手取令牌（git credential fill）。
 * 非交互硬化三件 + 超时：取凭据不该把发版挂住等输入——credential.interactive=false（git ≥2.36 口径）、
 * GIT_TERMINAL_PROMPT=0、GCM_INTERACTIVE=never（兼容老版凭据管理器）。
 * 取不到即诚实返回 null（凭据助手为空 / origin 走 SSH 未存令牌 / helper 拒绝非交互取用），由上层给替代路径。
 */
function tokenFromGitCredential() {
  const r = spawnSync('git', ['-c', 'credential.interactive=false', 'credential', 'fill'], {
    input: `protocol=https\nhost=${HOST}\n\n`,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
  });
  if (r.status !== 0 || !r.stdout) return null;
  const password = /^password=(.*)$/m.exec(r.stdout)?.[1]?.trim() ?? '';
  return password.length > 0 ? password : null;
}

/** 通道决议：gh CLI 优先（一次登录多仓库通用）；否则内置 fetch + 令牌（环境变量 > git 凭据助手）。
 *  gh 在册≠可用：has 只探二进制在 PATH，未登录的 gh 会通过决议、把失败拖到全量验证+打包之后才炸——
 *  与本脚本「通道决议在开头完成」纪律相悖。故以 `gh auth token` 实证登录态，未登录即降级下一通道。 */
function resolveChannel() {
  if (has('gh')) {
    const auth = run('gh', ['auth', 'token', '-h', HOST], { allowFail: true });
    if (auth.status === 0 && (auth.stdout || '').trim()) return { kind: 'gh', label: 'gh CLI' };
  }
  const envToken = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  if (envToken) return { kind: 'api', token: envToken, label: 'GitHub API', auth: 'GITHUB_TOKEN 环境变量' };
  const gitToken = tokenFromGitCredential();
  if (gitToken) return { kind: 'api', token: gitToken, label: 'GitHub API', auth: 'git 凭据助手（复用 clone/push 已存凭据）' };
  return null;
}

const CHANNEL = resolveChannel();
if (CHANNEL) {
  say(`上传通道：${CHANNEL.label}${CHANNEL.auth ? `（凭据来源：${CHANNEL.auth}）` : ''}`);
} else if (DRY_RUN) {
  say('上传通道：未探测到（--dry-run 不阻断；正式发版见 --help 的三条通道）');
} else {
  die('缺少上传通道，三选一：① 装 gh CLI 并 gh auth login；② 设 GITHUB_TOKEN=<pat> 后重跑；③ 让 git 凭据助手存有本仓库凭据（git 协议不能上传 Release 附件，只能复用凭据走 API）');
}

/**
 * 调 GitHub API 并一次取回「状态码 + 正文」。
 * 走 Node 内置 fetch（不再经 curl）：curl 的失败（证书 / 代理 / 版本差异）只写进子进程 stderr，
 * 上层拿到的是「什么都没有」（状态码 0）——本次用户实跑即此形态；fetch 的失败带 cause.code
 * （ENOTFOUND / ETIMEDOUT / CERT_* 等），能直接说出属于哪一类网络问题，依赖面同时收窄一层。
 */
/** 网络层瞬断重试：本机到 GitHub 的链路呈间歇(GFW 态——curl/fetch 时通时断 ECONNABORTED/ETIMEDOUT)，
 * 构建+上传的长窗口内必遇；仅对传输层失败(status===0 且 cause 命中瞬断族)重试 3 次(5s/15s 退避)，
 * HTTP 4xx/5xx 不重试(服务端语义)。 */
// UND_ERR_* 族（D107②）：undici fetch 的帽/套接字错误码（HEADERS_TIMEOUT/BODY_TIMEOUT/
// CONNECT_TIMEOUT/SOCKET）此前径直 die 不重试——瞬断族与传输层失败同性质
const TRANSIENT = /ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|EPIPE|UND_ERR_(HEADERS_TIMEOUT|BODY_TIMEOUT|CONNECT_TIMEOUT|SOCKET)|socket hang up/i;
async function ghApiWithRetry(method, url, token, opts = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await ghApiOnce(method, url, token, opts);
    if (res.status !== 0 || !TRANSIENT.test(res.cause || '') || attempt >= 3) return res;
    const wait = attempt === 1 ? 5_000 : 15_000;
    console.log(`  (网络瞬断 ${res.cause}，${wait / 1000}s 后重试 ${attempt}/3)`);
    await new Promise((r) => setTimeout(r, wait));
  }
}

async function ghApiOnce(method, url, token, opts = {}) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
  const init = { method, headers };
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = opts.json;
  }
  try {
    const res = await fetch(url, init);
    return { status: res.status, body: await res.text() };
  } catch (e) {
    const cause = e?.cause?.code || e?.cause?.message || e?.message || String(e);
    return { status: 0, body: '', cause: String(cause) };
  }
}

/** 大附件流式直传（D107①）：undici fetch Buffer 整读受 headersTimeout 300s 钳——118MB 级
 *  setup 上传超帽即 UND_ERR_HEADERS_TIMEOUT,而服务端已建资产（客户端超时≠服务端放弃,残缺
 *  可下载残留）。原生 https request+createReadStream 流式直传（v0.7.0 发版直传脚本实证形态），
 *  无 undici 帽;返回与 ghApiOnce 同形（status/body/cause）供重试与 apiFail 共用 */
function uploadAssetOnce(uploadUrl, name, token, file) {
  return new Promise((resolve) => {
    const req = https.request(new URL(`${uploadUrl}?name=${encodeURIComponent(name)}`), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'Content-Length': fs.statSync(file).size,
      },
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode || 0, body }));
    });
    req.on('error', (e) => resolve({ status: 0, body: '', cause: e.code || e.message || String(e) }));
    fs.createReadStream(file)
      .on('error', (e) => {
        req.destroy();
        resolve({ status: 0, body: '', cause: e.code || e.message || String(e) });
      })
      .pipe(req);
  });
}

/** 流式上传瞬断重试（ghApiWithRetry 同款退避 5s/15s×3;TRANSIENT 含 UND_ERR_* 族） */
async function uploadAssetWithRetry(uploadUrl, name, token, file) {
  for (let attempt = 1; ; attempt++) {
    const res = await uploadAssetOnce(uploadUrl, name, token, file);
    if (res.status !== 0 || !TRANSIENT.test(res.cause || '') || attempt >= 3) return res;
    const wait = attempt === 1 ? 5_000 : 15_000;
    console.log(`  (网络瞬断 ${res.cause}，${wait / 1000}s 后重试 ${attempt}/3)`);
    await new Promise((r) => setTimeout(r, wait));
  }
}

/** 官方 release 直下（Node 内置 fetch，无 curl 依赖；TRANSIENT 瞬断族重试 3 次 5s/15s 退避——
 *  下载面与 ghApiWithRetry 同链路同风险，重试口径对齐；HTTP 4xx/5xx 不重试直接 die） */
async function downloadReleaseAsset(url, file) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) die(`下载 ${url}：HTTP ${res.status}`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return;
    } catch (e) {
      const cause = e?.cause?.code || e?.cause?.message || e?.message || String(e);
      if (attempt >= 3 || !TRANSIENT.test(cause)) die(`下载 ${url} 失败：${cause}`);
      const wait = attempt === 1 ? 5_000 : 15_000;
      console.log(`  (网络瞬断 ${cause}，${wait / 1000}s 后重试 ${attempt}/3)`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

const sha256Of = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/**
 * 当前 Node 是否支持 NODE_USE_SYSTEM_CA（官方门槛：v24.6.0 / v22.19.0）。
 * 版本感知的理由：v22.18.0 这类「差一点」的版本设了该变量毫无作用，用户会以为方案本身无效。
 */
const SYSTEM_CA_SUPPORTED = (() => {
  const [major, minor] = process.versions.node.split('.').map((n) => Number(n));
  if (major >= 24) return minor >= 6;
  return major === 22 && minor >= 19;
})();

/** 把一次 API 失败讲清楚：传输层没出去（cause）/ HTTP 状态 + GitHub 原文 + 按状态给的可操作处置 */
function apiFail(what, res) {
  if (res.cause) {
    // TLS 类：Node 自带 Mozilla 根库不认企业根证书——公司网络做 TLS 拦截时的典型形态
    if (/CERT|SSL|TLS|LEAF_SIGNATURE|SELF_SIGNED|ISSUER|VERIFY/i.test(res.cause)) {
      die(
        `${what}失败：TLS 证书校验没过（${res.cause}）—— 企业网络做 TLS 拦截时，Node 的根证书库不认公司根证书。三选一：` +
          (SYSTEM_CA_SUPPORTED
            ? '① 让 Node 读系统信任库：设 NODE_USE_SYSTEM_CA=1 后重跑；'
            : `① 你的 Node v${process.versions.node} 不支持 NODE_USE_SYSTEM_CA（官方门槛 v22.19.0 / v24.6.0）：升级 Node 后可走这一步，或直接走 ②；`) +
          '② 导出公司根证书给 Node：NODE_EXTRA_CA_CERTS=<公司根证书.pem> 后重跑（任意版本可用）；' +
          '③ 装 gh CLI 走 gh 通道（gh 读系统信任库）。' +
          '应急但会关掉证书校验（有中间人风险）：NODE_TLS_REJECT_UNAUTHORIZED=0',
      );
    }
    const hint = /ENOTFOUND|EAI_AGAIN/i.test(res.cause)
      ? '域名解析失败：检查网络与 DNS'
      : '请求没能到达 GitHub：检查网络 / 代理 / 防火墙（本机 git 能通不等于 fetch 能通；走代理需 NODE_USE_ENV_PROXY=1，需 Node ≥ 22.21 或 ≥ 24.0）';
    die(`${what}失败：请求未发出（${res.cause}）—— ${hint}`);
  }
  let msg = '';
  try {
    msg = JSON.parse(res.body)?.message || '';
  } catch {
    msg = String(res.body || '').trim().slice(0, 200);
  }
  const hint =
    res.status === 401 ? '凭据无效或已过期：重新登录，或换一个 PAT' :
    res.status === 403 ? '凭据权限不足（创建 Release 需要 contents:write），或组织仓库未在该令牌上完成 SSO 授权' :
    res.status === 404 ? '这份凭据看不到该仓库：多半是别的账号或只读令牌' :
    res.status === 422 ? '参数被拒：常见为 tag 已存在或 target 提交不可用' :
    '见上方 GitHub 原文';
  die(`${what}失败：HTTP ${res.status}${msg ? ` · ${msg}` : ''}（${hint}）`);
}

/**
 * 凭据预检（真实发版、且走 API 通道时）：在跑全量验证之前先问清「这份凭据是谁、能不能写这个仓库」。
 * 两问合一——GET /repos 取该仓库的 push 权限（创建 Release 需要 contents:write），GET /user 取身份
 * （暴露「凭据助手存的是另一个账号」这类错配）。存在的理由：权限不足原本要到验证 + 打包几分钟之后、
 * 以一句无信息的失败暴露；预检把同一判断提前到约一秒。--dry-run 恒不联网，故预检只在真实发版跑。
 */
async function preflight(token) {
  const repo = await ghApiWithRetry('GET', `https://api.github.com/repos/${REPO}`, token);
  if (repo.status !== 200) apiFail('仓库访问预检', repo);
  const who = await ghApiWithRetry('GET', 'https://api.github.com/user', token);
  let login = '';
  try {
    login = JSON.parse(who.body)?.login || '';
  } catch {
    /* 正文非 JSON：身份降级为未知，不阻断发版 */
  }
  const identity = who.status === 200 && login ? login : `未知（HTTP ${who.status}）`;
  let push = null;
  try {
    push = JSON.parse(repo.body)?.permissions?.push ?? null;
  } catch {
    /* 无 permissions 字段则不下结论 */
  }
  if (push === false) {
    die(
      `凭据预检：身份 ${identity} 对 ${REPO} 只有读权限（push=false），无法创建 Release。补写权限三选一：` +
        '① 把带写权限的 PAT 交回 git 凭据助手（写法见 README 发版段）；② GITHUB_TOKEN=<PAT> 重跑本脚本；③ 装 gh CLI 并 gh auth login',
    );
  }
  say(`凭据预检：身份 ${identity}；${REPO} push=${push === true ? 'yes' : 'unknown'}`);
}

if (!DRY_RUN && CHANNEL.kind === 'api') await preflight(CHANNEL.token);

// ---------- 工作区与上游一致性 ----------
if (!DRY_RUN && !ALLOW_DIRTY) {
  const dirty = run('git', ['status', '--porcelain'], { allowFail: true }).stdout || '';
  if (dirty.trim()) die('工作区有未提交改动：先提交推送，或加 --allow-dirty');
  const upstream = run('git', ['rev-parse', '@{u}'], { allowFail: true }).stdout?.trim() || '';
  const head = run('git', ['rev-parse', 'HEAD']).stdout.trim();
  if (upstream && upstream !== head) die('本地 HEAD 与上游不一致：先 git push，或加 --allow-dirty');
}

// ---------- 全量验证 ----------
// 发版产物含 GUI 安装包 → 验证面对齐门禁口径：主仓全量+selfcheck 之外，GUI 全量（含 typecheck/e2e）、
// 壳单测与开发态冒烟一并进门（--skip-verify 整体跳过，不拆单放水）。
if (!SKIP_VERIFY) {
  say('全量验证（tsc + node --test 全量 + selfcheck + GUI/e2e + 壳冒烟）');
  if (has(PNPM) || has('pnpm')) run(PNPM, ['run', 'test'], { stdio: 'inherit' });
  else run(NPM, ['run', 'test'], { stdio: 'inherit' });
  run(process.execPath, ['dist/cli/index.js', 'selfcheck'], { stdio: 'inherit' });
  run(PNPM, ['--dir', 'gui', 'run', 'test'], { stdio: 'inherit' });
  // e2e 关阶段级 retry(2026-11-29):真 daemon+jsdom 重链用例对机器负载时序敏感——全量门禁
  // 同文件刚绿、单跑重跑即抖(实测败者轮转 G3 冒烟/T4δ),用例级 retry:2 同思路的阶段级兜底,
  // 3 试仍红才判败
  let e2eOk = false;
  for (let e2eAttempt = 1; e2eAttempt <= 3 && !e2eOk; e2eAttempt += 1) {
    if (e2eAttempt > 1) say(`GUI e2e 门禁第 ${e2eAttempt}/3 次尝试(负载时序抖动兜底)`);
    e2eOk = run(PNPM, ['--dir', 'gui', 'run', 'test:e2e'], { stdio: 'inherit', allowFail: true }).status === 0;
  }
  if (!e2eOk) die('GUI e2e 门禁 3 次尝试仍失败');
  run(PNPM, ['--filter', 'sunshinex-shell', 'run', 'test'], { stdio: 'inherit' });
  run(process.execPath, ['scripts/shell-smoke.mjs'], { stdio: 'inherit' });
}

// ---------- 版本落库 ----------
if (TARGET_VERSION && TARGET_VERSION !== VERSION) {
  if (DRY_RUN) {
    say(`--dry-run：版本号将 ${VERSION} → ${TARGET_VERSION}（未落库；正式运行将提交 v${TARGET_VERSION} 并上传新 Release）`);
    console.log(`  安装链接：npm install -g https://github.com/${REPO}/releases/download/v${TARGET_VERSION}/sunshinex-agent-${TARGET_VERSION}.tgz`);
    process.exit(0);
  }
  say(`版本号 ${VERSION} → ${TARGET_VERSION}（写回 package.json + 子包同步，随发版提交推送）`);
  run(NPM, ['version', TARGET_VERSION, '--no-git-tag-version', '--cache', '.npm-cache'], { stdio: 'ignore' });
  // 子包（gui/shell）版本随根单源同步——发版提交携带齐整版本面，GUI 安装包名与本 tag 一致
  run(process.execPath, ['scripts/sync-versions.mjs'], { stdio: 'inherit' });
  // bump 提交显式路径（D107③：add -A 会把工作区一切未提交文件扫入发布提交——tmp-release-notes
  // 残渣实证 adb67641）;版本面=根+子包三件（npm version+sync-versions.mjs 的唯一写面）
  run('git', ['add', 'package.json', 'gui/package.json', 'shell/package.json'], { stdio: 'inherit' });
  run('git', ['commit', '-m', `chore(release): v${TARGET_VERSION}`], { stdio: 'inherit' });
  if (run('git', ['push'], { stdio: 'inherit', allowFail: true }).status !== 0) die('版本提交推送失败：处理后重发');
  VERSION = TARGET_VERSION;
  TGZ_NAME = `sunshinex-agent-${VERSION}.tgz`;
}

// ---------- npm pack 前置：GUI 静态产物入包 ----------
// 安装形态开箱即用（2026-10-08 用户实测定案）：tgz 恒带 web GUI——build gui 后拷 dist-gui → 包根 gui-dist/
// （package.json files 已列；.gitignore 已忽略）。--no-gui 只关桌面安装包，不关此面。
say('GUI 产物入包（gui build → gui-dist/）');
run(PNPM, ['--dir', 'gui', 'run', 'build'], { stdio: 'inherit' });
fs.rmSync(path.join(ROOT, 'gui-dist'), { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'dist-gui'), path.join(ROOT, 'gui-dist'), { recursive: true });
if (!fs.existsSync(path.join(ROOT, 'gui-dist', 'index.html'))) die('gui-dist/index.html 缺失——gui build 未产出');

// npm pack 前置 2：插件 server 单文件束（2026-10-27）——依赖图内联,装机形态零子包依赖
// （产物 gitignore 不入库,发版时点现构建;各插件 build.mjs esbuild 束;browser-use 只出宿主束 host.js——
// 旧裸 CLI 束 index.js 2026-11-21 拆除,零启动方,build.mjs 就地清历史束）
say('browser-use server 宿主束（plugins/browser-use build.mjs）');
run(process.execPath, ['build.mjs'], { cwd: path.join(ROOT, 'plugins', 'browser-use'), stdio: 'inherit' });
if (!fs.existsSync(path.join(ROOT, 'plugins', 'browser-use', 'server', 'host.js'))) die('plugins/browser-use/server/host.js 缺失——宿主束未产出（manifest 启动入口）');
say('computer-use server 单文件束（plugins/computer-use build.mjs）');
run(process.execPath, ['build.mjs'], { cwd: path.join(ROOT, 'plugins', 'computer-use'), stdio: 'inherit' });
if (!fs.existsSync(path.join(ROOT, 'plugins', 'computer-use', 'server', 'index.js'))) die('plugins/computer-use/server/index.js 缺失——bundle 未产出');

// ---------- npm pack 前置 3：cloudflared vendor 二进制入包（2026-11-29 远程暴露零下载分发） ----------
// 运行时 ExposeManager.ensureBinary 先探包根 vendor/cloudflared：命中（win/linux 复验 sha256、darwin 验存在）
// 即直接用、跳过下载——用户不再见「正在下载运行时」。此段保证发版包内四件平台二进制在位：
// 已在位（此前发版/手动放置）则跳过下载；缺失才从官方 release 拉。钉版本与 hash 表单源于
// src/serve/expose.ts（经编译产物 dist/serve/expose.js 读取——发版链全量验证已先行产出 dist）。
// darwin 官方只发 tgz：下载 → sha256 验 → tar 解出裸二进制落 vendor（命名去 .tgz 后缀）。
// 收尾逐件 hash 复验：win/linux 验 vendor 内原件；darwin 验本次下载的 tgz 源件（vendor 内裸二进制
// 无法对表——表钉的是 tgz；已在位而跳过下载的 darwin 件，信任链在其首次入包时已闭合）。任一失败 fail 发版。
say('cloudflared vendor 二进制入包（vendor/cloudflared/ 四件，缺失才下载）');
const exposeMod = await import(pathToFileURL(path.join(ROOT, 'dist', 'serve', 'expose.js')).href);
const exposeCjs = exposeMod.default ?? exposeMod;
const CF_VERSION = exposeCjs.CLOUDFLARED_VERSION;
const CF_SHA256 = exposeCjs.CLOUDFLARED_SHA256;
if (!CF_VERSION || !CF_SHA256) die('dist/serve/expose.js 缺 CLOUDFLARED_VERSION/CLOUDFLARED_SHA256——先构建（pnpm build）再发版');
const VENDOR_DIR = path.join(ROOT, 'vendor', 'cloudflared');
const VENDOR_ASSETS = [
  { name: 'cloudflared-windows-amd64.exe', tgz: '' },
  { name: 'cloudflared-linux-amd64', tgz: '' },
  { name: 'cloudflared-darwin-amd64', tgz: 'cloudflared-darwin-amd64.tgz' },
  { name: 'cloudflared-darwin-arm64', tgz: 'cloudflared-darwin-arm64.tgz' },
];
fs.mkdirSync(VENDOR_DIR, { recursive: true });
const vendorDlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-vendor-'));
for (const a of VENDOR_ASSETS) {
  const dest = path.join(VENDOR_DIR, a.name);
  if (fs.existsSync(dest)) {
    say(`vendor 已在位，跳过下载：${a.name}`);
    continue;
  }
  const asset = a.tgz || a.name;
  const src = path.join(vendorDlDir, asset);
  say(`vendor 缺失，下载官方 release：${asset}@${CF_VERSION}`);
  await downloadReleaseAsset(`https://github.com/cloudflare/cloudflared/releases/download/${CF_VERSION}/${asset}`, src);
  if (!CF_SHA256[asset]) die(`钉表缺 ${asset} 的 sha256 条目（src/serve/expose.ts CLOUDFLARED_SHA256）——拒绝放行未校验件`);
  if (sha256Of(src) !== CF_SHA256[asset].toLowerCase()) die(`vendor 下载件 sha256 不符：${asset}（期望 ${CF_SHA256[asset]}，实际 ${sha256Of(src)}）`);
  if (a.tgz) {
    const ex = path.join(vendorDlDir, `extract-${a.name}`);
    fs.mkdirSync(ex, { recursive: true });
    run('tar', ['-xzf', src, '-C', ex]);
    const bin = path.join(ex, 'cloudflared');
    if (!fs.existsSync(bin)) die(`tgz 解压后缺 cloudflared 二进制：${asset}`);
    fs.copyFileSync(bin, dest);
  } else {
    fs.copyFileSync(src, dest);
  }
  say(`vendor 就位：${a.name}`);
}
for (const a of VENDOR_ASSETS) {
  if (a.tgz) {
    const src = path.join(vendorDlDir, a.tgz);
    if (!fs.existsSync(src)) continue; // 已在位跳过下载的 darwin 件：无 tgz 源件可验，信任链在首次入包时闭合
    if (sha256Of(src) !== CF_SHA256[a.tgz].toLowerCase()) die(`vendor 复验 sha256 不符（tgz 源件）：${a.tgz}`);
  } else if (sha256Of(path.join(VENDOR_DIR, a.name)) !== CF_SHA256[a.name].toLowerCase()) {
    die(`vendor 复验 sha256 不符：${a.name}（发版包搬运/解压损坏）`);
  }
}
say(`vendor/cloudflared 四件就绪（${CF_VERSION}）`);

// ---------- npm pack ----------
say(`npm pack → ${TGZ_NAME}`);
const packOut = run(NPM, ['pack', '--cache', '.npm-cache']).stdout || '';
const TGZ = packOut.trim().split('\n').filter(Boolean).pop() || '';
if (!TGZ || !fs.existsSync(TGZ)) die(`npm pack 未产出 ${TGZ_NAME}（实际输出：${TGZ || packOut.trim()}）`);
const bytes = fs.statSync(TGZ).size;
const humanSize = bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
say(`包体：${humanSize} ${TGZ}`);

// ---------- 附件清单（同 Release 多安装包）----------
// 与 TUI 同一 Release 同一 tag：版本随根单源（shell:dist 链首自动 sync-versions），产物名即版本凭证。
const ASSETS = [{ file: TGZ, name: TGZ_NAME, label: 'TUI tgz' }];
const assetSize = (f) => {
  const b = fs.statSync(f).size;
  return b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`;
};
const assetUrl = (name) => `https://github.com/${REPO}/releases/download/${TAG}/${encodeURIComponent(name)}`;
const DOWNLOAD_URL = assetUrl(TGZ_NAME);
const NOTES_HEAD = `SunshineX ${TAG}. TUI: npm install -g ${DOWNLOAD_URL}`;
// GUI 段在安装包收集后补（多系统/架构逐个列出）
let NOTES = NO_GUI ? `SunshineX TUI ${TAG}. Install: npm install -g ${DOWNLOAD_URL}` : NOTES_HEAD;
const HEAD = run('git', ['rev-parse', 'HEAD']).stdout.trim();

if (DRY_RUN) {
  // dry-run 保持轻量（沿「只验证 + 打包」口径）：GUI 安装包不构建，只预览将产出的附件名与链接。
  say(`--dry-run 结束：未构建 GUI 安装包（正式发布将经 shell:dist 产出并冒烟）、未创建 Release、未上传附件。上传通道：${CHANNEL ? CHANNEL.label : '（当前无可用通道，需先补通道）'}`);
  console.log(`  附件：${TGZ_NAME}`);
  if (!NO_GUI) console.log(`  附件（构建后加入）：sunshinex-${VERSION}-<os>-<arch>-setup.exe 等（以 shell/release 实际产物为准）`);
  console.log(`  安装链接：npm install -g ${DOWNLOAD_URL}`);
  process.exit(0);
}

// ---------- GUI 安装包构建（Setup + portable；--no-gui 跳过；dry-run 已在上一步退出）----------
if (!NO_GUI) {
  say('构建 GUI 安装包（shell:dist 全链：版本同步→引擎→GUI→壳→NSIS 单安装包）');
  // 弱网兜底（D107④）：electron-builder 二进制下载走 got 流超时——失败自动带 npmmirror 镜像
  // 环境重试一次（ELECTRON_MIRROR + ELECTRON_BUILDER_BINARIES_MIRROR,此前须手工设环境变量重跑）
  if (run(PNPM, ['run', 'shell:dist'], { stdio: 'inherit', allowFail: true }).status !== 0) {
    say('shell:dist 失败——带 npmmirror 镜像环境重试一次（electron-builder 二进制下载弱网兜底）');
    run(PNPM, ['run', 'shell:dist'], {
      stdio: 'inherit',
      env: {
        ...process.env,
        ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/',
        ELECTRON_BUILDER_BINARIES_MIRROR: 'https://npmmirror.com/mirrors/electron-builder-binaries/',
      },
    });
  }
  const desktop = listDesktopArtifacts(path.join(ROOT, 'shell', 'release'), VERSION);
  if (desktop.length === 0) die(`GUI 安装包缺失：shell/release 下无 sunshinex-${VERSION}-<os>-<arch> 产物（electron-builder 产物名不符或构建失败）`);
  // 产物级冒烟门禁（本机系统/架构的安装包：静默装→启动→就绪→有序退；跨架构包无法本机冒烟）
  say('GUI 安装包冒烟（shell-dist-smoke）');
  run(process.execPath, ['scripts/shell-dist-smoke.mjs'], { stdio: 'inherit' });
  for (const a of desktop) ASSETS.push({ file: a.file, name: a.name, label: artifactLabel(a) });
  NOTES = `${NOTES_HEAD} · GUI desktop: ${desktop.map((a) => `${artifactLabel(a)} ${assetUrl(a.name)}`).join(' · ')}`;
  say(`GUI 安装包就绪：${desktop.map((a) => a.name).join(' / ')}`);
}

// ---------- 上传（同 Release 多附件）----------
// CHANNEL 非空由开头的早决保证（真实发版缺通道已在验证前 die；dry-run 已在 pack 后 exit）。
if (CHANNEL.kind === 'gh') {
  say(`创建 Release ${TAG}（gh CLI，${ASSETS.length} 个附件）`);
  if (run('gh', ['release', 'view', TAG, '-R', REPO], { allowFail: true }).status === 0) {
    if (!CLOBBER) die(`Release ${TAG} 已存在：发新版本用 --version/--bump，覆盖该版本附件加 --clobber`);
    run('gh', ['release', 'upload', TAG, ...ASSETS.map((a) => a.file), '-R', REPO, '--clobber'], { stdio: 'inherit' });
    say(`Release ${TAG} 附件覆盖上传完成（${ASSETS.map((a) => a.name).join(' + ')}）`);
  } else {
    run('gh', ['release', 'create', TAG, ...ASSETS.map((a) => a.file), '-R', REPO, '--target', HEAD, '--title', TAG, '--notes', NOTES], { stdio: 'inherit' });
  }
} else {
  const API = `https://api.github.com/repos/${REPO}/releases`;
  say(`发布 ${TAG}（GitHub API，${ASSETS.length} 个附件）`);
  // 存在性用 GET 直接问：一次调用同时拿到状态与已有 Release 正文，不去猜 HEAD 的行为
  const probe = await ghApiWithRetry('GET', `${API}/tags/${TAG}`, CHANNEL.token);
  let release;
  if (probe.status === 200) {
    release = JSON.parse(probe.body);
    if (!CLOBBER) die(`Release ${TAG} 已存在：发新版本用 --version/--bump，覆盖该版本附件加 --clobber`);
    say(`Release ${TAG} 已存在（id=${release.id}），--clobber 覆盖同名附件`);
  } else if (probe.status === 404) {
    const created = await ghApiWithRetry('POST', API, CHANNEL.token, {
      json: JSON.stringify({ tag_name: TAG, name: TAG, body: NOTES, target_commitish: HEAD }),
    });
    if (created.status !== 201) apiFail('创建 Release', created);
    release = JSON.parse(created.body);
  } else {
    apiFail('查询已有 Release', probe);
  }
  const uploadUrl = String(release.upload_url || '').split('{')[0];
  if (!uploadUrl || uploadUrl === 'null') die('未取得 upload_url');
  // --clobber 的真语义：REST 上传同名附件一律 422 already_exists，必须先删旧附件再传。
  // gh 的 --clobber 是它自己封装了这一步；API 通道此前只认了参数没做这件事，故「已存在 + --clobber」必然 422。
  if (CLOBBER) {
    for (const a of ASSETS) {
      const dup = (Array.isArray(release.assets) ? release.assets : []).find((x) => x.name === a.name);
      if (dup) {
        const del = await ghApiWithRetry('DELETE', `https://api.github.com/repos/${REPO}/releases/assets/${dup.id}`, CHANNEL.token);
        if (del.status !== 204 && del.status !== 200) apiFail(`删除同名旧附件 ${dup.name}`, del);
        say(`已删除同名旧附件 ${dup.name}（${Math.max(1, Math.round((dup.size || 0) / 1024))}KB）`);
      }
    }
  }
  // 逐附件流式上传（D107①）。幂等：REST 上传同名一律 422 already_exists——服务端残缺资产
  // （客户端超时残留/重名）GET 重取资产清单后删旧重传（v0.7.0 发版三跑两阻实证形态,创建时
  // 快照可能不含超时残留,以 fresh GET 为准）
  for (const a of ASSETS) {
    let up = await uploadAssetWithRetry(uploadUrl, a.name, CHANNEL.token, a.file);
    if (up.status === 422 && /already_exists/i.test(up.body)) {
      const fresh = await ghApiWithRetry('GET', `${API}/releases/${release.id}`, CHANNEL.token);
      if (fresh.status === 200) release.assets = JSON.parse(fresh.body).assets;
      const dup = (Array.isArray(release.assets) ? release.assets : []).find((x) => x.name === a.name);
      if (dup !== undefined) {
        const del = await ghApiWithRetry('DELETE', `https://api.github.com/repos/${REPO}/releases/assets/${dup.id}`, CHANNEL.token);
        if (del.status !== 204 && del.status !== 200) apiFail(`删除同名旧附件 ${a.name}`, del);
        say(`已删除同名旧附件 ${a.name}（${Math.max(1, Math.round((dup.size || 0) / 1024))}KB,残缺重传）`);
      }
      up = await uploadAssetWithRetry(uploadUrl, a.name, CHANNEL.token, a.file);
    }
    if (up.status !== 201) apiFail(`附件上传 ${a.name}`, up);
    say(`附件已上传：${a.name}（${assetSize(a.file)}，${a.label}）`);
  }
}

say('发布完成');
console.log(`  Release 页：https://github.com/${REPO}/releases/tag/${TAG}`);
console.log(`  TUI 安装命令：npm install -g ${DOWNLOAD_URL}`);
for (const a of ASSETS.filter((x) => x.name !== TGZ_NAME)) console.log(`  GUI 安装包（${a.label}）：${assetUrl(a.name)}`);
