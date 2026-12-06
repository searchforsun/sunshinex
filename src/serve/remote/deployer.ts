/**
 * server bundle 部署器(spec 2026-11-24 远程工作区 SSH §5):把本地 esbuild 单文件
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
import { PROTOCOL_VERSION } from './protocol';

/** 裸 ssh2 连接级访问器(部署面最小缝;Task 6 池侧从 ssh2 Client 造出,测试注假件)。 */
export interface DeployConn {
  /** 单次 exec(不带 PTY;code=退出码,stdout/stderr 原文) */
  exec(cmd: string): Promise<{ code: number; stdout: string; stderr: string }>;
  sftpRead(p: string): Promise<Buffer>;
  /** 写文件(父目录由访问器实现面负责,见头注) */
  sftpWrite(p: string, content: Buffer): Promise<void>;
  /** 缺档回 null(只答「在不在」;pool sftpStat 同语义) */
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

export interface DeployResult {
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

/** sh 单引号安全引用(pool 同款惯例;' → '\'' 转义)。 */
function shq(v: string): string {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

/** 归一化探测错误:统一中文 + 安装指引(简报 Step 7 锚「缺 bash/node<22 → 归一化错误含指引」)。 */
function probeError(detail: string, seenVersion?: string): Error {
  const ver = seenVersion !== undefined ? `,实探 ${seenVersion}` : '';
  return new Error(`远程 node 环境不可用(${detail}${ver}):sunshinex 远程 server 需要 bash 登录 shell 且 PATH 内 node ≥ ${MIN_NODE_MAJOR}——请在远程机安装 Node.js ${MIN_NODE_MAJOR}+(https://nodejs.org 或系统包管理器)并确认登录 shell 可直接运行 node,然后重试`);
}

/** HOME 提取 marker(行首前缀):bash -lc 是登录 shell,/etc/profile、~/.bash_profile 的任何
 *  stdout 输出(banner/You have new mail/nvm 警告)会排在我们自己的输出之前——home 不能按
 *  「第一非空行」取(审查 I-1:噪音会被当成 HOME,部署静默落垃圾目录),必须按 marker 前缀
 *  行提取;marker 缺失即探测输出异常归一化报错,绝不拿噪音行凑数。 */
const HOME_MARKER = 'SUNX_HOME=';

/** 探测一趟取回 HOME 与 node 版本(登录 shell:继承用户完整 PATH,spec §5「解决非交互 PATH
 *  短板」同口径)。HOME 按 SUNX_HOME= marker 前缀行提取(头注:profile 噪音防线,I-1),
 *  node 版本按 ^v\d+ 行识别(自带噪音免疫)。返回 {home, nodeVersion};node 缺失/过旧/
 *  marker 缺失 → 归一化错误。 */
async function probeRemote(conn: DeployConn): Promise<{ home: string; nodeVersion: string }> {
  const probe = await conn.exec(`bash -lc 'printf "${HOME_MARKER}%s\\n" "$HOME"; node --version'`);
  if (probe.code !== 0) {
    throw probeError(`bash -lc 'node --version' 退出码 ${probe.code},stderr:${probe.stderr.trim().slice(0, 200) || '(空)'}`);
  }
  const lines = probe.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  const homeLine = lines.find((l) => l.startsWith(HOME_MARKER));
  const home = homeLine !== undefined ? homeLine.slice(HOME_MARKER.length).trim() : '';
  const nodeLine = lines.find((l) => /^v\d+/.test(l));
  const major = nodeLine !== undefined ? Number(nodeLine.slice(1).split('.')[0]) : NaN;
  if (home.length === 0 || Number.isNaN(major)) {
    throw probeError(`探测输出异常:${JSON.stringify(probe.stdout.slice(0, 200))}`);
  }
  if (major < MIN_NODE_MAJOR) {
    throw probeError(`远程 node 版本过低,需要 node ≥ ${MIN_NODE_MAJOR}`, nodeLine);
  }
  return { home, nodeVersion: nodeLine! };
}

/** 读远程 version 档:缺档/坏档回 null(跳过口径=三键全对齐,坏档按不符,见头注)。 */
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
      throw new Error(`远程 server 换装失败(mv -f 退出码 ${mv.code},stderr:${mv.stderr.trim().slice(0, 200) || '(空)'}):请检查远程机 ${REMOTE_DIR} 目录权限`);
    }
    const remote = await conn.sftpRead(serverPath);
    lastSha = crypto.createHash('sha256').update(remote).digest('hex');
    if (lastSha === expectedSha) return;
  }
  throw new Error(`server bundle sha256 复核不符(重传一次后仍不一致):期望 ${expectedSha.slice(0, 16)}…,远程实得 ${lastSha.slice(0, 16)}…——请检查远程磁盘/传输面后重试`);
}

/** 部署主流程(幂等;并发单飞由池侧保证,见头注)。 */
export async function ensureDeployed(conn: DeployConn, archive: RemoteServerArchive): Promise<DeployResult> {
  const { home } = await probeRemote(conn);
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
    return { version: archive.version, launched: false }; // 三键全对齐:秒级跳过
  }

  const bundle = fs.readFileSync(archive.bundlePath);
  await uploadSwapAndVerify(conn, bundle, newPath, serverPath, archive.sha256);
  // 复核通过才写 version 档(档=「内容已验证」凭证;复核不过不写,下次重连自然重部署)
  const manifest = { version: archive.version, sha256: archive.sha256, protocol: PROTOCOL_VERSION };
  await conn.sftpWrite(versionPath, Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
  return { version: archive.version, launched: true };
}
