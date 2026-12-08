/**
 * 远程 server 拉起器(Task 6,spec 2026-11-24 远程工作区 SSH §5「拉起与生命周期」):连接池
 * launcher 注入缝(PoolOptions.launcher:`(conn) => Promise<RemoteChannel>`)的生产实现——
 * 拿裸 ssh2 Client 走全链:
 *   (a) 部署器 ensureDeployed(T4,吃裸访问器 {exec,sftpRead,sftpWrite,sftpStat},鸡生蛋解耦:
 *       部署发生在协议会话建立前)——探测/版本档比对/缺不符才上传换装;
 *   (b) 经 ssh2 exec 裸通道拉起 server:`env SUNSHINEX_REMOTE_VERSION=<manifest.version>
 *       bash -lc 'exec node ~/.sunshinex/remote/server.cjs'`(禁 PTY,裁定:PTY 会把 LF→CRLF
 *       混进协议行;版本经命令前缀 env 注入,与部署 manifest 同源,hello.version 校验锚);
 *   (c) 协议会话握手(ProtocolSession,hello 10s/校验不符明确报错;登录 shell profile 噪音
 *       在 hello 前被容忍——部署器 I-1 同型防线);
 *   (d) 产出 RemoteChannel:exec 三方法走协议帧;sftp 面/openPty 复用池 RawChannel 基类
 *       (同一 ssh2 Client 开 SFTP 子系统/pty 通道,在协议 exec 通道之外独立——server 退出
 *       不影响 SFTP 会话,但它依赖连接存活)。close() = 协议会话收口 + exec 通道 end
 *       (SFTP 随连接生命周期,不单独收)。
 * 裁定:
 * - 本地 bundle 定位:构造注入 bundleDir(缺省 `path.resolve('dist-remote')`,daemon staticRoot
 *   cwd 相对先例);manifest(bundle 同目录 remote-server.version,`pnpm bundle:remote` 产物)与
 *   server.cjs 任一缺失 → 中文明确报错(「先构建再连接」指引),不静默跳部署。
 * - manifest 每次拉起现读:开发期重跑 bundle 后重连即拿新版本,无进程内缓存陈旧档问题。
 * - 裸访问器的 sftpWrite 做父目录逐级 mkdir(部署器头注:目录创建归访问器实现面)——首装时
 *   ~/.sunshinex/remote/ 尚不存在,deployer 不做 mkdir,由本面承担。
 * - 拉起失败收口:握手失败/exec 通道开不出 → stream.end() 兜底再抛(池把异常归一为
 *   「远程通道初始化失败:…」并拆 Client)。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as ssh2 from 'ssh2';
import { ensureDeployed, nodePathPrepend, type DeployConn, type RemoteServerArchive } from './deployer';
import { ProtocolSession } from './protocol-session';
import { RawChannel, type PoolOptions, type RemoteChannel } from './connection-pool';

export interface LauncherOptions {
  /** 本地 bundle 目录(含 server.cjs + remote-server.version);缺省 <cwd>/dist-remote */
  bundleDir?: string;
  /** 诊断行出口(server stderr 直透/握手噪音记录);缺省 console.error 吞不掉的静默丢弃 */
  onDiagnostics?: (line: string) => void;
}

/** sh 单引号安全引用(pool/deployer 同款惯例;' → '\'' 转义)。 */
function shq(v: string): string {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

/** ssh2 Client 裸 exec 一趟(禁 PTY;收集 stdout/stderr/退出码,通道 close 落定)。 */
function bareExec(client: ssh2.Client, cmd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((ok, no) => {
    client.exec(cmd, (err, stream) => {
      if (err !== undefined) return no(new Error(`远程 exec 失败(${cmd}):${err.message}`));
      let stdout = '';
      let stderr = '';
      let code = -1;
      stream.on('data', (c: Buffer) => {
        stdout += c.toString('utf8');
      });
      stream.stderr?.on('data', (c: Buffer) => {
        stderr += c.toString('utf8');
      });
      stream.on('exit', (c: number | null) => {
        code = c ?? -1;
      });
      stream.on('close', () => ok({ code, stdout, stderr }));
    });
  });
}

/** SFTP 子系统会话(懒开单飞;失败不缓存,下次重试)。 */
function getSftp(client: ssh2.Client): Promise<ssh2.SFTPWrapper> {
  return new Promise((ok, no) => {
    client.sftp((err, s) => {
      if (err !== undefined) return no(new Error(`SFTP 子系统启动失败:${err.message}`));
      ok(s);
    });
  });
}

/** 父目录逐级 mkdir(RawChannel.ensureParentDirs 同构副本:部署器头注裁定目录创建归访问器面;
 *  已存在/失败层级静默跳过,真错误由随后的 writeFile 依据实情报出)。 */
async function ensureSftpParentDirs(sftp: ssh2.SFTPWrapper, p: string): Promise<void> {
  const sep = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  if (sep <= 0) return;
  const dirs: string[] = [];
  let cur = p.slice(0, sep);
  while (cur.length > 0 && cur !== '/' && cur !== '\\') {
    dirs.unshift(cur);
    const i = Math.max(cur.lastIndexOf('/'), cur.lastIndexOf('\\'));
    if (i <= 0) break;
    cur = cur.slice(0, i);
  }
  for (const d of dirs) {
    await new Promise<void>((ok) => sftp.mkdir(d, () => ok()));
  }
}

/** 部署面裸访问器(T4 DeployConn):从同一 ssh2 Client 造——不经 RemoteChannel(鸡生蛋解耦)。 */
function deployConnOf(client: ssh2.Client): DeployConn {
  return {
    exec: (cmd) => bareExec(client, cmd),
    sftpRead: async (p) => {
      const s = await getSftp(client);
      return new Promise((ok, no) => {
        s.readFile(p, (err, buf) => {
          if (err !== undefined) return no(new Error(`远程读文件失败(${p}):${err.message}`));
          ok(buf);
        });
      });
    },
    sftpWrite: async (p, content) => {
      const s = await getSftp(client);
      await ensureSftpParentDirs(s, p);
      return new Promise((ok, no) => {
        s.writeFile(p, content, (err) => {
          if (err != null) return no(new Error(`远程写文件失败(${p}):${err.message}`)); // @types/ssh2 回调 err 含 null 形态
          ok();
        });
      });
    },
    sftpStat: async (p) => {
      const s = await getSftp(client);
      return new Promise((ok) => {
        s.stat(p, (err, st) => {
          if (err !== undefined || st === undefined) return ok(null); // 只答「在不在」,与 pool sftpStat 同语义
          ok({ isDirectory: st.isDirectory() });
        });
      });
    },
  };
}

/** 本地 bundle 读取(bundleDir 下 server.cjs + remote-server.version;任一缺失中文报错)。 */
export function resolveArchive(bundleDir: string): RemoteServerArchive & { version: string } {
  const bundlePath = path.join(bundleDir, 'server.cjs');
  const versionFile = path.join(bundleDir, 'remote-server.version');
  let raw: string;
  try {
    raw = fs.readFileSync(versionFile, 'utf8');
  } catch {
    throw new Error(`远程 server bundle 缺失(${versionFile} 不可读):请先在本机执行 pnpm bundle:remote 构建部署产物后再连接远程主机`);
  }
  let manifest: { version?: unknown; sha256?: unknown };
  try {
    manifest = JSON.parse(raw) as { version?: unknown; sha256?: unknown };
  } catch {
    throw new Error(`远程 server bundle 版本档损坏(${versionFile} 非 JSON):请重新执行 pnpm bundle:remote 后重试`);
  }
  if (typeof manifest.version !== 'string' || typeof manifest.sha256 !== 'string') {
    throw new Error(`远程 server bundle 版本档不合法(${versionFile} 缺 version/sha256):请重新执行 pnpm bundle:remote 后重试`);
  }
  if (!fs.existsSync(bundlePath)) {
    throw new Error(`远程 server bundle 缺失(${bundlePath} 不存在):请先在本机执行 pnpm bundle:remote 构建部署产物后再连接远程主机`);
  }
  return { bundlePath, version: manifest.version, sha256: manifest.sha256 };
}

/** 协议通道(RawChannel 基类复用 sftp 面 + openPty,exec 三方法改走协议会话;见头注 (d))。
 *  Task 10 ②③:ping/onLost 两面桥接协议会话——池通道级心跳的探活请求(server v1 方法面 ping
 *  直通)与通道死亡监视(协议会话断链转接池既有断线重连)。裸 RawChannel 不实现两面(可选面,
 *  池自动降级跳过)。 */
class LauncherChannel extends RawChannel {
  constructor(client: ssh2.Client, private readonly session: ProtocolSession, opts: PoolOptions = {}, private readonly lostCbs: Array<(e: Error) => void> = []) {
    super(client, opts);
  }

  override async execStart(params: { cmd: string; cwd: string; env?: Record<string, string>; timeoutMs?: number }): Promise<{ execId: string }> {
    return this.session.execStart(params);
  }

  override execWait(execId: string, onStream?: (stream: 'stdout' | 'stderr', chunk: string) => void): Promise<{ exitCode: number; aborted?: boolean }> {
    return this.session.execWait(execId, onStream);
  }

  override async execKill(execId: string, signal?: string): Promise<void> {
    await this.session.execKill(execId, signal);
  }

  /** 协议 ping(Task 10 ②):池心跳探活——server v1 方法面 ping,结果形状不关心,只判成败。 */
  ping(): Promise<void> {
    return this.session.request('ping', {}).then(() => undefined);
  }

  /** 通道死亡监视(Task 10 ③):协议会话断链(onBroken)回传全部订阅者(池挂的终结监视)。 */
  onLost(cb: (err: Error) => void): void {
    this.lostCbs.push(cb);
  }

  /** 协议会话收口 + exec 通道 end(SFTP 子系统随连接生命周期,不单独收——头注裁定)。 */
  override close(): void {
    this.session.close();
    super.close();
  }
}

/** 拉起命令(spec §5/controller 裁定):env 前缀注入版本(与部署 manifest 同源)→ bash -lc 登录
 *  shell(exec node,继承用户完整 PATH;~ 由 bash -c 词展开)。PATH 前置守卫=自装 node 目录
 *  (~/.sunshinex/node/bin,自动安装落点)优先于系统 PATH——目录缺=空操作,登录 PATH 零改动。
 *  禁 PTY 由 conn.exec 裸通道保证。 */
export function launchCommand(version: string): string {
  return `env SUNSHINEX_REMOTE_VERSION=${shq(version)} bash -lc '${nodePathPrepend()} exec node ~/.sunshinex/remote/server.cjs'`;
}

/** launcher 工厂:产出连接池 PoolOptions.launcher 缝的实现 `(conn, hooks) => Promise<RemoteChannel>`
 *  (hooks.onNodeInstallProgress=远程 node 自动安装步骤进度,池侧转写档案 lastError+广播)。 */
export function createLauncher(opts: LauncherOptions = {}): (conn: ssh2.Client, hooks?: { onNodeInstallProgress?: (msg: string) => void }) => Promise<RemoteChannel> {
  // bundle 目录解析链(2026-12-06 桌面端实测:CWD=system32 时 path.resolve('dist-remote') 落系统目录——
  // 快捷方式/服务形态无 repo CWD;2026-12-07 安装包实测二修:打包束 __dirname=resources/app-dist,
  // 旧「二级上溯」落安装根而非 resources,双候选全空回退 system32):①模块锚定(<包根>/dist-remote,
  // dist/serve/remote/launcher.js 三级上溯=仓库 tsc 形)→ ②resources 平铺位(一级上溯:
  // resources/app-dist → resources/dist-remote,electron-builder extraResources 落点)→
  // ③Electron resourcesPath 直拼(不依赖 __dirname 语义,daemon 居 Electron 进程内恒有)→
  // ④CWD/dist-remote(开发显式覆盖位)。注意 createLauncher 在 daemon 启动期即冻结 bundleDir——
  // 改动部署产物后须重启 daemon(重启应用)再连接。
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', 'dist-remote'),
    path.resolve(__dirname, '..', 'dist-remote'),
  ];
  const resourcesPath = (process as { resourcesPath?: unknown }).resourcesPath;
  if (typeof resourcesPath === 'string' && resourcesPath !== '') candidates.push(path.join(resourcesPath, 'dist-remote'));
  const found = candidates.find((dir) => fs.existsSync(path.join(dir, 'remote-server.version')));
  const bundleDir = opts.bundleDir ?? (found !== undefined ? found : path.resolve('dist-remote'));
  const onDiag = opts.onDiagnostics ?? (() => {});
  return async (conn: ssh2.Client, hooks?: { onNodeInstallProgress?: (msg: string) => void }): Promise<RemoteChannel> => {
    // (a) 部署(裸访问器,协议会话建立前;版本档三键对齐即秒级跳过;node 缺失/过旧=自动安装,
    //     2026-12-08 用户裁定「初次连接提供一个初始化的过程,远程准备环境」)
    const archive = resolveArchive(bundleDir);
    await ensureDeployed(deployConnOf(conn), archive, { onNodeInstallProgress: hooks?.onNodeInstallProgress });
    // (b) 裸 exec 通道拉起(禁 PTY;版本 env 前缀注入)
    const stream = await new Promise<ssh2.ClientChannel>((ok, no) => {
      conn.exec(launchCommand(archive.version), (err, s) => {
        if (err !== undefined) return no(new Error(`远程 server 拉起失败:${err.message}`));
        ok(s);
      });
    });
    // server stderr = 日志(不入协议)→ 诊断出口直透
    stream.stderr?.on('data', (c: Buffer) => onDiag(c.toString('utf8').replace(/\n$/, '')));
    // (c) 协议会话握手(hello 10s;protocol/版本校验不符明确报错)。onBroken=通道死亡回传
    // (Task 10 ③):断链经 lostCbs 转接 LauncherChannel.onLost 订阅者(池挂的终结监视)
    const lostCbs: Array<(e: Error) => void> = [];
    const session = new ProtocolSession(
      { stdin: stream, stdout: stream, end: () => stream.end() },
      { expectedVersion: archive.version, onDiagnostics: onDiag, onBroken: (err) => { for (const cb of lostCbs) cb(err); } },
    );
    try {
      await session.handshake();
    } catch (e) {
      try {
        stream.end(); // 握手败:先收通道再抛(池归一「远程通道初始化失败」并拆 Client)
        stream.close();
      } catch {
        /* 通道已断 */
      }
      throw e;
    }
    // (d) RemoteChannel:exec 走协议;sftp/openPty 复用 RawChannel 基类(同一 Client)
    return new LauncherChannel(conn, session, {}, lostCbs);
  };
}
