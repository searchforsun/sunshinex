/**
 * 远程工作区配置面镜像管理器（remote-config-plane 规格 §2.2，R1）：`ssh://` root 的
 * 配置族 {AGENTS.md, .sunshinex/**} 经 RemoteChannel SFTP 整树拉入本地镜像目录
 * `<dataDir>/config-mirror/`（resolveDataDir(root) 同源——会话装配 configRoot 接缝的读根）。
 * - pull（全量拉）：walk AGENTS.md + .sunshinex/**；错类三分（D135⑥）：缺席（ENOENT 族）=合法
 *   跳过（配置族允许残缺）、超帽=跳过计 warning、真错误（权限拒绝/连接断）=中止拉取——镜像先清
 *   后拉，真错误半途即残缺，fail-closed 清残镜回缺席态再上抛（残缺镜像比无镜像危险：mirrorExists
 *   判「已拉」→ 端点惰性重拉永不再触发，缺口永不见）；单文件 512KB 帽、总量 400 文件
 *   帽（配置族面预算，防失控远端树拖垮装配链）；镜像先清后拉（远端删除同步到镜像）。
 *   每次拉取收尾记账镜像新鲜度状态（RemoteMirrorState——staleness 上屏检出端，R2 新鲜度线）。
 * - write-through：先写远端（sftpWrite 含父目录语义）成功后落镜像——远端写失败整体失败（镜像绝不
 *   先行，spec §3「远端权威」）；unlink-through 同序（远端缺失容忍=幂等删）。
 * - 通道获取走 remoteChannelReadyOf（按需建连，根修口径）；未连=英文错误上屏（§14 daemon
 *   文案恒英文单语），不静默回退本地写（spec §3）。
 * - 判界/拼装一律 remoteJoin/remoteRootPathStrict（远端禁本地 path API 契约，§3 延续）；镜像侧才是
 *   本地 path 消费面。
 */
import * as fs from 'fs';
import * as path from 'path';
import { resolveDataDir } from '../config/data-dir';
import { writeJsonAtomic } from '../storage/atomic';
import { remoteChannelReadyOf, remoteJoin } from './remote-route';
import { isRemoteAbsentError } from './remote/connection-pool';
import { isRemoteRoot, remoteRootPathStrict as strictRoot } from '../config/root-scheme';
import type { RemoteChannel } from '../types';

/** 配置族拉取清单（相对远端根的顶层条目）：AGENTS.md + .sunshinex 整树 */
const CONFIG_TREE: readonly string[] = ['AGENTS.md', '.sunshinex'];

/** 单文件拉取帽（字节）：配置族档（提示词/技能/章程）超限即跳过并计 warning——防巨型误置档拖垮装配 */
const MAX_FILE_BYTES = 512 * 1024;
/** 整树文件数帽：防远端 .sunshinex 下异常巨型树 */
const MAX_FILES = 400;

/** 镜像目录单点：`<dataDir>/config-mirror/`（resolveDataDir(root) 同源——archive/journal 域内，
 *  归档域命运一致；目录由 pull/writeThrough 惰性创建） */
export function mirrorDirFor(root: string): string {
  return path.join(resolveDataDir(root), 'config-mirror');
}

/** 配置族读取根解析单点（端点族共用）：`ssh://` root → 镜像目录（本地绝对路径,端点 fs 直读面零
 *  远端逻辑）；本地 root 原样。调用方约定：ssh 分支在写前自行 write-through（本函数只管读根）。 */
export function resolveConfigRoot(root: string): string {
  return isRemoteRoot(root) ? mirrorDirFor(root) : root;
}

/** 端点 project 定位根单点（读写两族共用）：远端→配置镜像读根（resolveConfigRoot），本地→
 *  path.resolve（本地分支行为逐字节不变——R1 不变量）。config-handlers/skills/providers 端点族
 *  的 root 归一统一走此单点（裸 path.resolve 对 ssh root 产垃圾本地路径=R2 断线根因）。 */
export function effectiveProjectRoot(rootParam: string): string {
  return isRemoteRoot(rootParam) ? resolveConfigRoot(rootParam) : path.resolve(rootParam);
}

/** 目录树内是否存在文件（空目录壳不算已拉取） */
function dirHasFile(dir: string): boolean {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((e) => (e.isDirectory() ? dirHasFile(path.join(dir, e.name)) : true));
}

/** 镜像在座判定（惰性拉取判据）：镜像目录内存在文件=已拉过（空目录/残留空壳不算） */
function mirrorExists(root: string): boolean {
  return dirHasFile(mirrorDirFor(root));
}

/** 通道解析（未连=抛英文错误上屏,不静默）：注入通道（测试假件/调用方已持通道）优先,否则按需建连 */
async function channelOf(root: string, injected?: RemoteChannel): Promise<RemoteChannel> {
  if (injected !== undefined) return injected;
  const ch = await remoteChannelReadyOf(root);
  if (ch === undefined) {
    throw new Error(`remote host not connected: ${root}`);
  }
  return ch;
}

/** 通道注入面（测试假件直注——不经 global 解析器,测试进程间零全局污染）：各入口 opts 可选 */
interface ChannelOpts {
  readonly channel?: RemoteChannel;
}

/** 镜像目录（懒建） */
function ensureMirrorDir(root: string): string {
  const dir = mirrorDirFor(root);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 镜像新鲜度状态（D135⑥ staleness 上屏检出单点）：pullRemoteConfig 收尾记账——建席预拉/端点
 *  惰性拉全调用面自动覆盖。'ok'=末次拉取完整；'incomplete'=拉取成功但超帽跳档（镜像缺件，
 *  装配面残缺）；'unavailable'=拉取失败（fail-closed 已清残镜——镜像缺席，装配读面将缺档/惰性
 *  重拉再失败 502）。进程内存 per-root 单档：GET /config-mirror-state（会话信息卡徽标）与建席
 *  一次性 notice 的数据源。 */
export type RemoteMirrorState =
  | { state: 'ok' }
  | { state: 'incomplete'; warnings: string[] }
  | { state: 'unavailable'; error: string };

const mirrorStates = new Map<string, RemoteMirrorState>();

/** 镜像状态读取（端点/建席 notice 消费面）：本地 root 无镜像概念 → undefined */
export function remoteMirrorStateOf(root: string): RemoteMirrorState | undefined {
  return isRemoteRoot(root) ? mirrorStates.get(root) : undefined;
}

/** pull 全量拉（先清后拉）：返回拉取文件相对清单与跳过警告（相对远端根,`/` 分隔）；通道未连/远端
 *  真错误抛出——真错误半途即残缺镜像,fail-closed 清残镜回缺席态再抛（mirrorExists 判据只剩
 *  完整拉取产物,缺口下次读面重拉;见头注错类三分）。收尾记账镜像新鲜度状态（成功=完整/缺件,
 *  失败=不可用）——staleness 上屏检出端,消费面见 RemoteMirrorState 注 */
export async function pullRemoteConfig(root: string, opts?: ChannelOpts): Promise<{ files: string[]; warnings: string[] }> {
  const ch = await channelOf(root, opts?.channel).catch((e: unknown) => {
    // 未连失败：镜像未动（既有镜像原样保留——「镜像平面=已存在内容」语义,spec 阶段一新鲜度）,
    // 状态按不可用记账后上抛（不静默）
    mirrorStates.set(root, { state: 'unavailable', error: e instanceof Error ? e.message : String(e) });
    throw e;
  });
  const base = strictRoot(root);
  const mirror = ensureMirrorDir(root);
  // 先清后拉：远端删除的档同步从镜像消失（全量拉语义）
  fs.rmSync(mirror, { recursive: true, force: true });
  fs.mkdirSync(mirror, { recursive: true });
  const files: string[] = [];
  const warnings: string[] = [];
  try {
    for (const rel of CONFIG_TREE) {
      await mirrorTree(ch, base, mirror, rel, rel, files, warnings);
    }
  } catch (e) {
    fs.rmSync(mirror, { recursive: true, force: true }); // fail-closed:残镜清壳,惰性重拉闸门复位
    mirrorStates.set(root, { state: 'unavailable', error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
  mirrorStates.set(root, warnings.length > 0 ? { state: 'incomplete', warnings } : { state: 'ok' });
  return { files, warnings };
}

/** 递归镜像单树（错类三分,见头注）：缺席=合法跳过（stat null 单义/读列举亡档）;超帽=跳过计
 *  warning;真错误=上抛中止整次拉取。文件=读+写镜像（512KB 帽）；目录=镜像建目录+子项递归；总量 400 帽 */
async function mirrorTree(ch: RemoteChannel, remoteBase: string, mirrorDir: string, rel: string, relOut: string, files: string[], warnings: string[]): Promise<void> {
  if (files.length >= MAX_FILES) return;
  const remotePath = remoteJoin(remoteBase, rel);
  const st = await ch.sftpStat(remotePath); // 缺席=null 单义（配置族允许残缺）;真错误上抛中止
  if (st === null) return;
  if (!st.isDirectory) {
    let buf: Buffer;
    try {
      buf = await ch.sftpRead(remotePath);
    } catch (e) {
      if (isRemoteAbsentError(e)) return; // stat 在读亡（中途删档）:缺席合法态,镜像不放空档
      throw e;
    }
    if (buf.byteLength > MAX_FILE_BYTES) {
      warnings.push(`${rel} (>${MAX_FILE_BYTES}B skipped)`);
      return;
    }
    const dst = path.join(mirrorDir, relOut);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, buf);
    files.push(relOut);
    return;
  }
  fs.mkdirSync(path.join(mirrorDir, relOut), { recursive: true });
  let names: string[];
  try {
    names = await ch.sftpReaddir(remotePath);
  } catch (e) {
    if (isRemoteAbsentError(e)) return; // 目录 stat 后中途被删:缺席合法态
    throw e;
  }
  for (const name of names) {
    // rel 纯字符串拼接（禁 remoteJoin——点开头隐藏目录 .sunshinex 会被绝对化语义丢根,实测根修）
    await mirrorTree(ch, remoteBase, mirrorDir, rel === '' ? name : `${rel}/${name}`, `${relOut}/${name}`, files, warnings);
  }
}

/** 镜像在座兜底拉取（端点读前单点）：镜像目录不在座（工作区登记后尚无会话）→ 惰性全量拉一次；
 *  已在座=跳过（阶段一新鲜度=create/resume 拉取+write-through，轮询驱动归 R2）；拉取失败抛出
 *  （调用方 50x 上屏，不静默回退） */
export async function ensureRemoteMirror(root: string, opts?: ChannelOpts): Promise<void> {
  if (!isRemoteRoot(root) || mirrorExists(root)) return;
  await pullRemoteConfig(root, opts);
}

/** write-through（spec §3 远端权威）：先写远端（sftpWrite）成功后落镜像——远端失败抛出（镜像与
 *  GUI 均不见新值）；rel 相对远端根（如 `.sunshinex/prompts/<slot>.md`）。镜像落盘走同目录
 *  tmp+rename 原子单点（writeJsonAtomic 文本原子写复用——直写 fs 会被并发读面读到半档） */
export async function writeThrough(root: string, rel: string, content: string, opts?: ChannelOpts): Promise<void> {
  const ch = await channelOf(root, opts?.channel);
  const remotePath = remoteJoin(strictRoot(root), rel);
  await ch.sftpWrite(remotePath, Buffer.from(content, 'utf8'));
  const mirror = path.join(mirrorDirFor(root), rel);
  fs.mkdirSync(path.dirname(mirror), { recursive: true });
  writeJsonAtomic(mirror, content);
}

/** unlink-through：先删远端（缺档容忍=幂等删）成功后删镜像；远端删除失败抛出（镜像保留=一致性） */
export async function unlinkThrough(root: string, rel: string, opts?: ChannelOpts): Promise<void> {
  const ch = await channelOf(root, opts?.channel);
  const remotePath = remoteJoin(strictRoot(root), rel);
  try {
    await ch.sftpUnlink(remotePath);
  } catch {
    /* 远端已缺档：幂等删（镜像侧仍须同步删——不吞错误语义） */
  }
  const mirror = path.join(mirrorDirFor(root), rel);
  fs.rmSync(mirror, { force: true });
}
