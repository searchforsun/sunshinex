/**
 * server bundle 部署器(远程工作区 SSH 规格 §5):把本地 esbuild 单文件
 * dist-remote/server.cjs(+remote-server.version 档,bundle 脚本产物)部署到远程
 * ~/.sunshinex/remote/。部署发生在协议会话建立前(鸡生蛋解耦,简报 Interfaces 钉死)——
 * conn 只依赖裸 ssh2 连接级访问器 `{exec, sftpRead, sftpWrite, sftpStat}`,不经 RemoteChannel;
 * 池侧(Task 6 接线)负责从 ssh2 Client 造出该访问器,launcher 缝内先 ensureDeployed 再拉起。
 * 流程(简报 Step 7 锚):探测(`bash -lc 'printf "SUNX_HOME=%s\n" "$HOME"; node --version'`,
 * HOME 与 node 版本一趟取回;HOME 按 SUNX_HOME= marker 前缀行提取——bash -lc 登录 shell 的
 * profile stdout 噪音(banner/new mail/nvm 警告)排在前面,首行提取会静默落垃圾目录,审查
 * I-1 防线;缺 bash/node<22/marker 缺失 → 归一化中文错误含安装指引)→ 读远程 version 档与
 * 本地三元组比对 → 缺/不符则 SFTP 写 `server.cjs.new` → exec `mv -f` 原子换装 → sha256
 * 读回复核 → 补写 version 档 → 返回 {version, launched}。
 * 裁定:
 * - 远程布局 ~/.sunshinex/remote/{server.cjs, server.cjs.new, version};HOME 由探测 exec 取
 *   具体路径——SFTP 不展开 ~,须落绝对路径;路径含单引号可能(极端 HOME)经 sh 单引号转义。
 * - v1 探测按 POSIX 远程(bash 登录 shell + PATH 内 node ≥ 22,spec §5 远程前提);Windows
 *   远程(无 bash)落「环境探测失败」归一化错误,登记演进。server 本体(main.ts)平台自洽,
 *   若经其他途径落上 Windows 远程仍可跑。
 * - 跳过口径 = version 档三键(version/sha256/protocol)全对齐 → launched:false「秒级跳过」;
 *   坏档(非 JSON)按不符处理。快路径信任 version 档不读回 server.cjs 内容(真实损坏场景由
 *   上传路径 sha256 复核与 daemon 侧 hello.version 握手兜底)。
 * - 上传换装:写 .new 暂居档 → mv -f 原子换装(同 fs rename(2) 语义,同目录保证原子)→
 *   SFTP 读回复核 sha256(可移植:不依赖远端 sha256sum——macOS 无此命令)→ 不符重传一次,
 *   再不符整体报错(报错含期望/实得 sha 前缀)。简报流程序即「换装后复核」:两传皆坏时正装
 *   暂为坏内容,version 档不写(档=已验证凭证),自愈靠下次重连重部署。
 * - launched 语义裁定:true=本次执行了上传+换装(首装/档不符),false=档一致跳过;server 进程
 *   拉起归池侧 launcher(Task 6),与本字段无关。
 * - sftpWrite 不做父目录 mkdir:目录创建归访问器实现面(pool RawChannel.sftpWrite 逐级 mkdir,
 *   Task 6 适配时自然获得);本函数对路径零加工(spec §3:daemon 不对远程路径跑本地 path API,
 *   仅字符串拼接 HOME + 固定 POSIX 布局)。
 * - chmod +x 不做:拉起命令为 `node ~/.sunshinex/remote/server.cjs`(spec §5),无需可执行位。
 * - 并发单飞由池侧 per-host Promise 复用保证;deployer 自身幂等(同档案重复调用同结果)。
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PROTOCOL_VERSION } from './protocol';
import { shq } from '../remote-route';
import { msg as cmsg, userNotice } from '../../i18n';
import type { I18nSidecar } from '../../types';

/** 裸 ssh2 连接级访问器(部署面最小缝;Task 6 池侧从 ssh2 Client 造出,测试注假件)。 */
export interface DeployConn {
  /** 单次 exec(不带 PTY;code=退出码,stdout/stderr 原文) */
  exec(cmd: string): Promise<{ code: number; stdout: string; stderr: string }>;
  sftpRead(p: string): Promise<Buffer>;
  /** 写文件(父目录由访问器实现面负责,见头注) */
  sftpWrite(p: string, content: Buffer): Promise<void>;
  /** 缺档回 null 单义(「在不在」;pool sftpStatOf 同语义——他错上抛不吞,stat 真错误=部署探针
   *  响亮失败,不静默走重装臂) */
  sftpStat(p: string): Promise<{ isDirectory: boolean } | null>;
}

/** 本地 bundle 描述(bundle 脚本产物 remote-server.version + server.cjs 路径)。 */
export interface RemoteServerArchive {
  /** 本地 server.cjs 单文件路径(SFTP 上传源) */
  bundlePath: string;
  /** 期望版本(=remote-server.version 的 version) */
  version: string;
  /** 期望 sha256 hex(=remote-server.version 的 sha256,对 server.cjs 落盘字节计) */
  sha256: string;
}

interface DeployResult {
  version: string;
  /** true=本次上传+换装(首装/档不符);false=档一致秒级跳过(头注裁定) */
  launched: boolean;
}

/** 远程布局常量(spec §5):~/.sunshinex/remote/ 下 server.cjs + version;更新走 .new 暂居。 */
const REMOTE_DIR = '.sunshinex/remote';
const SERVER_BASENAME = 'server.cjs';
const NEW_BASENAME = 'server.cjs.new';
const VERSION_BASENAME = 'version';

/** 探测要求:远程登录 shell PATH 内 node 主版本 ≥ 22(spec §5 远程前提;package engines 同值)。 */
const MIN_NODE_MAJOR = 22;

/** ---------- 远程 node 自动安装(初次连接提供初始化过程,远程
 *  准备环境」:node 缺失/过旧不再只报错,首次连接自动准备环境) ----------
 *  策略(免 sudo,不碰系统包管理器——不改动用户系统环境):桌面侧下载 nodejs.org/dist 官方
 *  linux tar.gz(钉版 LTS;~/.sunshinex/remote-node-cache 本地缓存,重装主机零重复下载)→
 *  SFTP 上传远程 ~/.sunshinex/node.tar.gz → 远程 tar 解包到 ~/.sunshinex/node(--strip-
 *  components=1,自带目录布局)→ 探测/拉起命令 PATH 前置 $HOME/.sunshinex/node/bin(守卫式:
 *  目录在才前置,远程登录 PATH 本身零改动)。架构 uname -m 映射 x86_64→x64 / aarch64|arm64→
 *  arm64;其余(macOS/Alpine musl/罕见架构)落手动指引错误——装不了就不装,绝不碰系统。 */
const LOCAL_NODE_DIR = '.sunshinex/node';
const NODE_REMOTE_VERSION = 'v22.14.0';

/** 探测/拉起共用的 PATH 前置守卫(自装 node 优先于系统 PATH;目录缺=空操作;launcher 拉起
 *  命令同源消费)。 */
export function nodePathPrepend(): string {
  return `[ -d "$HOME/${LOCAL_NODE_DIR}/bin" ] && export PATH="$HOME/${LOCAL_NODE_DIR}/bin:$PATH";`;
}

/** 探测失败分类(NodeEnvError.installable):true=node 缺失(127/command not found)或版本
 *  过旧——自动安装可治愈;false=bash 缺失/输出异常等环境级问题(装 node 治不了,保留手动
 *  指引)。home=marker 提取的 HOME(可安装臂的解包落点;缺失=''时不可安装)。 */
class NodeEnvError extends Error {
  constructor(message: string, readonly installable: boolean, readonly home: string) {
    super(message);
  }
}

/** uname -m → nodejs.org 发行包架构段(null=不支持自动安装的架构)。 */
function nodeArchOf(unameM: string): 'x64' | 'arm64' | null {
  const m = unameM.trim().toLowerCase();
  if (m === 'x86_64' || m === 'amd64' || m === 'x64') return 'x64';
  if (m === 'aarch64' || m === 'arm64') return 'arm64';
  return null;
}

/** 缺省下载面:官方 dist tar.gz + 本地缓存(~/.sunshinex/remote-node-cache;命中即读零下载)。 */
async function fetchNodeTarball(url: string, cacheFile: string): Promise<Buffer> {
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile);
  const res = await fetch(url);
  if (!res.ok) throw new Error(cmsg('remote.deploy.downloadFailed', { status: res.status, url }));
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(cacheFile, buf);
  return buf;
}

interface NodeInstallOpts {
  /** 远程 HOME(探测臂 marker 提取;解包落点与 tarball 暂存都拼在这下面) */
  home: string;
  /** tarball 下载注入缝(测试桩;缺省 https 下载+本地缓存) */
  fetchTarball?: (url: string) => Promise<Buffer>;
  /** 阶段回调(池侧推入 stages 台账+广播,GUI 卡片逐行可见) */
  onStage?: DeployStageHook;
}

/** 阶段回调统一形(level=ok 完成/run 进行中/err 失败;msg 面向用户直显;
 *  i18n=userNotice 铸的旁车,固定阶段文案随行推入池侧 stages 台账,err/动态文本零旁车)。 */
type DeployStageHook = (level: 'ok' | 'run' | 'err', msg: string, i18n?: I18nSidecar) => void;

/** 远程安装 node(免 sudo;头注策略):下载/缓存→上传→解包→自装目录探测复核。 */
async function installRemoteNode(conn: DeployConn, opts: NodeInstallOpts): Promise<{ home: string; nodeVersion: string }> {
  // 固定阶段文案经 userNotice 铸旁车随行;进行中 run 行组合串=词库 en 通道串+进度省略号后缀
  // (省略号属进行态呈现不入键模板——池侧推进原地收口剥尾后同一旁车两态共用)
  const stage = (level: 'ok' | 'run' | 'err', msg: string, i18n?: I18nSidecar): void => opts.onStage?.(level, msg, i18n);
  const checking = userNotice('notice.remote.checking');
  stage('run', `${checking.text}...`, checking.i18n);
  const [kernel, machine] = [await conn.exec('uname -s'), await conn.exec('uname -m')];
  if (kernel.stdout.trim() !== 'Linux') {
    throw new Error(cmsg('remote.deploy.kernelUnsupported', { kernel: kernel.stdout.trim() || cmsg('common.value.unknown'), minMajor: MIN_NODE_MAJOR }));
  }
  const arch = nodeArchOf(machine.stdout);
  if (arch === null) {
    throw new Error(cmsg('remote.deploy.archUnsupported', { machine: machine.stdout.trim() || cmsg('common.value.unknown'), minMajor: MIN_NODE_MAJOR }));
  }
  const downloading = userNotice('notice.remote.downloading', { version: NODE_REMOTE_VERSION, asset: arch });
  stage('run', `${downloading.text}...`, downloading.i18n);
  const url = `https://nodejs.org/dist/${NODE_REMOTE_VERSION}/node-${NODE_REMOTE_VERSION}-linux-${arch}.tar.gz`;
  const cacheFile = path.join(os.homedir(), '.sunshinex', 'remote-node-cache', `node-${NODE_REMOTE_VERSION}-linux-${arch}.tar.gz`);
  const tarball = opts.fetchTarball !== undefined ? await opts.fetchTarball(url) : await fetchNodeTarball(url, cacheFile);
  const uploading = userNotice('notice.remote.uploading');
  stage('run', `${uploading.text}...`, uploading.i18n);
  const home = opts.home.replace(/\/+$/, '');
  const tgz = `${home}/.sunshinex/node.tar.gz`;
  const nodeDir = `${home}/${LOCAL_NODE_DIR}`;
  await conn.sftpWrite(tgz, tarball);

  const untar = await conn.exec(`mkdir -p ${shq(nodeDir)} && tar -xzf ${shq(tgz)} -C ${shq(nodeDir)} --strip-components=1 && rm -f ${shq(tgz)}`);
  if (untar.code !== 0) {
    throw new Error(cmsg('remote.deploy.untarFailed', { code: untar.code, stderr: untar.stderr.trim().slice(0, 200) || cmsg('common.value.empty') }));
  }

  const verify = await conn.exec(`bash -lc '${nodePathPrepend()} node --version'`);
  const vLine = verify.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => /^v\d+/.test(l));
  const major = vLine !== undefined ? parseNodeMajor(vLine) : NaN;
  if (verify.code !== 0 || Number.isNaN(major) || major < MIN_NODE_MAJOR) {
    throw new Error(cmsg('remote.deploy.verifyFailed', { detail: verify.stderr.trim().slice(0, 120) || vLine || cmsg('common.value.noOutput'), minMajor: MIN_NODE_MAJOR }));
  }
  const installed = userNotice('notice.remote.nodeInstalled', { version: vLine! });
  stage('ok', installed.text, installed.i18n);
  return { home: opts.home, nodeVersion: vLine! };
}

/** node 版本行 → major 数字(v24.x → 24;install verify 与 probe 两处同消费)。 */
function parseNodeMajor(line: string): number {
  return /^v\d+/.test(line) ? Number(line.slice(1).split('.')[0]) : NaN;
}

/** HOME 提取 marker(行首前缀):bash -lc 是登录 shell,/etc/profile、~/.bash_profile 的任何
 *  stdout 输出(banner/You have new mail/nvm 警告)会排在我们自己的输出之前——home 不能按
 *  「第一非空行」取(审查 I-1:噪音会被当成 HOME,部署静默落垃圾目录),必须按 marker 前缀
 *  行提取;marker 缺失即探测输出异常归一化报错,绝不拿噪音行凑数。 */
const HOME_MARKER = 'SUNX_HOME=';

/** 归一化错误文案尾缀(手动安装指引;自动安装臂仅在安装也失败时才把底层错误透给用户)。 */
function probeGuidance(): string {
  return cmsg('remote.deploy.probeGuidance', { minMajor: MIN_NODE_MAJOR });
}

/** 探测一趟取回 HOME 与 node 版本(登录 shell:继承用户完整 PATH,spec §5「解决非交互 PATH
 *  短板」同口径;PATH 前置守卫=自装 node 目录优先,node 缺失/过旧抛 NodeEnvError(installable
 *  标注能否自动安装治愈)。HOME 按 SUNX_HOME= marker 前缀行提取(头注 I-1),node 版本按
 *  ^v\d+ 行识别(自带噪音免疫);返回 {home, nodeVersion}。 */
async function probeRemote(conn: DeployConn): Promise<{ home: string; nodeVersion: string }> {
  const probe = await conn.exec(`bash -lc '${nodePathPrepend()} printf "${HOME_MARKER}%s\\n" "$HOME"; node --version'`);
  // HOME 解析在退出码判定之前:node 缺失(非 0 退出)时 printf 已吐 marker——可安装臂需要 home
  const lines = probe.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  const homeLine = lines.find((l) => l.startsWith(HOME_MARKER));
  const home = homeLine !== undefined ? homeLine.slice(HOME_MARKER.length).trim() : '';
  if (probe.code !== 0) {
    const nodeMissing = probe.code === 127 || /command not found/i.test(probe.stderr);
    throw new NodeEnvError(cmsg('remote.deploy.probeFailed', { code: probe.code, stderr: probe.stderr.trim().slice(0, 200) || cmsg('common.value.empty'), guidance: probeGuidance() }), nodeMissing, home);
  }
  const nodeLine = lines.find((l) => /^v\d+/.test(l));
  const major = nodeLine !== undefined ? parseNodeMajor(nodeLine) : NaN;
  if (nodeLine === undefined || home.length === 0 || Number.isNaN(major)) {
    throw new NodeEnvError(cmsg('remote.deploy.probeOutputInvalid', { detail: JSON.stringify(probe.stdout.slice(0, 200)), guidance: probeGuidance() }), false, home);
  }
  if (major < MIN_NODE_MAJOR) {
    throw new NodeEnvError(cmsg('remote.deploy.nodeTooOld', { nodeLine, minMajor: MIN_NODE_MAJOR, guidance: probeGuidance() }), true, home);
  }
  return { home, nodeVersion: nodeLine! };
}

/** 读远程 version 档:缺档(null 单义)/坏档回 null(跳过口径=三键全对齐,坏档按不符,见头注);
 *  stat 真错误上抛中止(非缺席不吞——权限拒绝按错报,不静默走重部署)。 */
async function readRemoteVersion(conn: DeployConn, versionPath: string): Promise<{ version: string; sha256: string; protocol: number } | null> {
  const stat = await conn.sftpStat(versionPath);
  if (stat === null || stat.isDirectory) return null;
  let raw: Buffer;
  try {
    raw = await conn.sftpRead(versionPath);
  } catch {
    return null; // stat 到但读不到(权限/抖动):按缺档处理走重部署
  }
  try {
    const v = JSON.parse(raw.toString('utf8')) as { version?: unknown; sha256?: unknown; protocol?: unknown };
    if (typeof v.version !== 'string' || typeof v.sha256 !== 'string' || typeof v.protocol !== 'number') return null;
    return { version: v.version, sha256: v.sha256, protocol: v.protocol };
  } catch {
    return null;
  }
}

/** 上传 + 原子换装 + sha256 读回复核(简报流程序:换装后复核;不符重传一次,再不符整体报错)。 */
async function uploadSwapAndVerify(conn: DeployConn, bundle: Buffer, newPath: string, serverPath: string, expectedSha: string): Promise<void> {
  let lastSha = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    await conn.sftpWrite(newPath, bundle);
    const mv = await conn.exec(`mv -f ${shq(newPath)} ${shq(serverPath)}`);
    if (mv.code !== 0) {
      throw new Error(cmsg('remote.deploy.swapFailed', { code: mv.code, stderr: mv.stderr.trim().slice(0, 200) || cmsg('common.value.empty'), dir: REMOTE_DIR }));
    }
    const remote = await conn.sftpRead(serverPath);
    lastSha = crypto.createHash('sha256').update(remote).digest('hex');
    if (lastSha === expectedSha) return;
  }
  throw new Error(cmsg('remote.deploy.shaMismatch', { expected: expectedSha.slice(0, 16), actual: lastSha.slice(0, 16) }));
}

interface DeployOpts {
  /** node 探测失败时自动安装(缺省 true——初次连接自动准备远程环境;
   *  测试可显式 false 钉死报错臂/免下载面) */
  autoNode?: boolean;
  /** 阶段回调(环境探测/自动安装/server 部署各步骤,池侧推 stages 台账+广播) */
  onStage?: DeployStageHook;
  /** tarball 下载注入缝(测试桩;缺省 https 下载+本地缓存) */
  fetchTarball?: (url: string) => Promise<Buffer>;
}

/** 部署主流程(幂等;并发单飞由池侧保证,见头注)。node 缺失/过旧 + autoNode → 先自动安装
 *  再重探(初始化过程;installable=false 的环境级问题不装,原样报手动指引)。 */
export async function ensureDeployed(conn: DeployConn, archive: RemoteServerArchive, opts: DeployOpts = {}): Promise<DeployResult> {
  let probe: { home: string; nodeVersion: string };
  try {
    probe = await probeRemote(conn);
    const probeDone = userNotice('notice.remote.probeComplete', { version: probe.nodeVersion });
    opts.onStage?.('ok', probeDone.text, probeDone.i18n);
  } catch (e) {
    if (opts.autoNode !== false && e instanceof NodeEnvError && e.installable && e.home !== '') {
      const auto = userNotice('notice.remote.autoInstalling', { version: NODE_REMOTE_VERSION });
      opts.onStage?.('run', `${auto.text}...`, auto.i18n);
      probe = await installRemoteNode(conn, {
        home: e.home,
        onStage: opts.onStage,
        ...(opts.fetchTarball !== undefined ? { fetchTarball: opts.fetchTarball } : {}),
      });
    } else {
      throw e;
    }
  }
  const { home } = probe;
  // 远程路径按 §3 裁定不经本地 path API:HOME 字符串拼接固定 POSIX 布局(尾斜杠归一)
  const dir = `${home.replace(/\/+$/, '')}/${REMOTE_DIR}`;
  const serverPath = `${dir}/${SERVER_BASENAME}`;
  const newPath = `${dir}/${NEW_BASENAME}`;
  const versionPath = `${dir}/${VERSION_BASENAME}`;

  const remoteVersion = await readRemoteVersion(conn, versionPath);
  if (remoteVersion !== null
    && remoteVersion.version === archive.version
    && remoteVersion.sha256 === archive.sha256
    && remoteVersion.protocol === PROTOCOL_VERSION) {
    const skip = userNotice('notice.remote.serverReady');
    opts.onStage?.('ok', skip.text, skip.i18n);
    return { version: archive.version, launched: false }; // 三键全对齐:秒级跳过
  }

  const deploying = userNotice('notice.remote.deploying');
  opts.onStage?.('run', `${deploying.text}...`, deploying.i18n);
  const bundle = fs.readFileSync(archive.bundlePath);
  await uploadSwapAndVerify(conn, bundle, newPath, serverPath, archive.sha256);
  // 复核通过才写 version 档(档=「内容已验证」凭证;复核不过不写,下次重连自然重部署)
  const manifest = { version: archive.version, sha256: archive.sha256, protocol: PROTOCOL_VERSION };
  await conn.sftpWrite(versionPath, Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
  // 完成收口交池侧终行推进(run 行原地转 ok——「部署远程 server」一行即结,不另起重复行)
  return { version: archive.version, launched: true };
}
