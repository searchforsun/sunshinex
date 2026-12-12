import * as fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { SessionRuntime } from './session';
import { MAX_PREVIEW_BYTES, insideTrustedRoots, realPathOf, readFileBounded, BINARY_PROBE_BYTES } from './daemon-static';
import { urlOf } from './daemon-wire';
import { projectsRoot, resolveDataDir } from '../config/data-dir';
import { imageMimeOf, READ_IMAGE_MAX_BYTES } from '../images';
import { remoteChannelReadyOf, remoteJoin, shellSafeArg, shq } from './remote-route';
import { isRemoteRoot, remoteRootPathStrict } from '../config/root-scheme';
import type { RemoteChannel } from '../types';

/** 会话文件面 HTTP 处理器（D31 批2 拆分自 daemon.ts 类）：/file 只读预览（信任根判界+有界读+
 *  变更集定位）、/diff 双变更对比、/tree 工作区树——io 仅 send/sessionFor 两面，判界与有界读原语
 *  消费 daemon-static 叶子；行为零变化（daemon.diff.test 等为锚）。
 *  Task 9（spec §8）：handleFile/handleAppFile/handleTree 与项目路径索引 walk 增远程分支——路由
 *  判定单点 remoteChannelOf(root)（remote-route.ts,daemon 构造期注入）非 undefined 即走通道
 *  sftp 面:有界读/截断/二进制/目录标记/跳过集/排序/双上限截断逐字段对齐本地;远端路径一律
 *  remoteJoin POSIX 归一(§3 禁本地 path API)。 */

export interface FileHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  sessionFor(res: http.ServerResponse, id: string | undefined): SessionRuntime | undefined;
}

/** tree 忽略名集（G8b T4 /tree 端点）：VCS 内脏/依赖安装物/构建产物——GUI 树的纯噪音，恒不枚举 */
const IGNORED = new Set(['.git', 'node_modules', 'dist', 'dist-gui']);

/** tree 单层上限（G8b T4）：500 条；超限截断 + truncated:true（GUI 呈现「已截断」而非无界载荷） */
const TREE_MAX_ENTRIES = 500;

/** tree 递归搜索上限（?query= 全层级搜索）：命中 100 条——索引内存过滤的截断面；索引构建另有
 *  更宽的目录/条目上限（INDEX_MAX_*），任一触顶索引标 truncated（GUI「已截断」而非无界漫游） */
const SEARCH_MAX_RESULTS = 100;

/** ?query= 搜索命中行：path=相对基目录的 / 分隔全路径（gitMap 查表/文件行 openTab/面包屑渲染
 *  直用），name=末段名（图标/展示），kind 同单层口径；ignored=git 忽略项（2026-10-24 用户裁定
 *  「搜索优先显示非 git 忽略的文件和文件夹」——非忽略组先行,忽略组殿后并由 GUI 暗淡渲染） */
export interface TreeSearchHit {
  path: string;
  name: string;
  kind: 'dir' | 'file';
  ignored?: boolean;
}

/** 项目路径索引（2026-10-24 用户裁定「为项目建立索引」）：按基目录缓存全树清单，TTL 内复用
 *  ——搜索连打零 fs 成本；refresh=1 强制重建（GUI 刷新钮）。全层级=忽略集外一切（树未展开的
 *  深层也可搜），构建上限宽于单层（大仓索引化，单次走栈成本换后续零成本） */
interface ProjectPathIndex {
  builtAt: number;
  entries: TreeSearchHit[];
  truncated: boolean;
  /** git 忽略路径集(2026-10-24 用户裁定「搜索优先显示非忽略项」):索引构建期一次批量
   *  `git check-ignore --stdin` 判得;git 缺席/非仓库/调失败 = 空集(全按非忽略,零降级行为) */
  gitIgnored: Set<string>;
}
const PATH_INDEX_TTL_MS = 10_000;
const INDEX_MAX_DIRS = 20_000;
const INDEX_MAX_ENTRIES = 50_000;
/** 索引缓存容量上限（观察项清偿）：TTL 管新鲜度不管回收——长驻 daemon 多项目搜索原无界累积
 *  （单条 ≤5 万路径条目）。超上限逐最旧插入项（Map 保序），被逐条目下次搜索原价重建（TTL 语义不变） */
const PATH_INDEX_CACHE_CAP = 8;

/** 批量 git 忽略判定(单进程 check-ignore --stdin,零 shell 拼接):返回入参中被忽略的相对路径集。
 *  git 缺席/基目录非仓库/任何失败 → 空集(优雅降级:忽略组为空,搜索行为与旧版一致) */
function gitIgnoredPaths(baseAbs: string, paths: string[]): Set<string> {
  if (paths.length === 0) return new Set();
  try {
    const out = execFileSync('git', ['-C', baseAbs, 'check-ignore', '--stdin', '-z', '--'], {
      input: paths.join('\0'),
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    });
    const set = new Set<string>();
    for (const p of out.toString('utf8').split('\0')) if (p !== '') set.add(p);
    return set;
  } catch {
    return new Set(); // 非零退出=无命中或非仓库;spawn 失败(无 git)同此——两类都优雅空集
  }
}

/** 批量 git 忽略判定的异步版（4B-2 daemon 阻塞源异步化）：spawn + stdin 管道分批过滤,事件循环
 *  不被 git 子进程阻塞。判定语义与同步版逐字节一致：stdout NUL 串解析；git 缺席（error 事件）/
 *  非仓库/退出码非零（无命中等）→ 空集优雅降级（sync 版 catch 同语义——无命中时 stdout 恒空,
 *  两版解析结果天然一致） */
function gitIgnoredPathsAsync(baseAbs: string, paths: string[]): Promise<Set<string>> {
  if (paths.length === 0) return Promise.resolve(new Set());
  return new Promise((resolve) => {
    const set = new Set<string>();
    const chunks: Buffer[] = [];
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn('git', ['-C', baseAbs, 'check-ignore', '--stdin', '-z', '--'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch {
      resolve(set); // spawn 同步抛（罕见）:优雅空集
      return;
    }
    child.stdout?.on('data', (c: Buffer) => chunks.push(c));
    child.on('error', () => resolve(set)); // 无 git 等:优雅空集（close 可能不再来,此处先行收口）
    child.on('close', () => {
      for (const p of Buffer.concat(chunks).toString('utf8').split('\0')) if (p !== '') set.add(p);
      resolve(set);
    });
    child.stdin?.end(paths.join('\0'));
  });
}

/** 批量 git 忽略判定的远程版（Task 9 路由单点分支）：协议 exec **无 stdin 面**——check-ignore
 *  路径以 argv 形态下达(逐参 shellSafeArg 引用,git -C 远端路径),解析与本地版一致(stdout NUL 串);
 *  exitCode!==0(无命中=1/非仓库=128)或通道异常 → 空集优雅降级(本地版 catch 同语义)。 */
async function gitIgnoredPathsRemoteAsync(ch: RemoteChannel, base: string, paths: string[]): Promise<Set<string>> {
  const set = new Set<string>();
  if (paths.length === 0) return set;
  try {
    const { execId } = await ch.execStart({ cmd: `git -C ${shq(base)} check-ignore -z -- ${paths.map(shellSafeArg).join(' ')}`, cwd: base });
    let out = '';
    const { exitCode } = await ch.execWait(execId, (stream, chunk) => {
      if (stream === 'stdout') out += chunk;
    });
    if (exitCode !== 0) return set;
    for (const p of out.split('\0')) if (p !== '') set.add(p);
  } catch {
    /* 连接断/协议错:空集降级(忽略组为空,搜索仍可用) */
  }
  return set;
}

/** 项目路径索引构建（2026-10-24 用户裁定「搜索优先显示非 git 忽略项」重构）：波次 BFS——每波
 *  先枚举各目录子项,再对本波新路径批量 `git check-ignore` 一次判定;git 忽略目录只留本行标记
 *  (ignored 集)**不入下波**——.pnpm-store/缓存类内容不再淹没索引(旧实现 50k 上限被忽略内容
 *  烧穿,正常文件反被挤出索引),忽略目录自身仍可搜/可点开浏览。名称忽略集(.git 等)恒跳过。
 *  目录/条目双上限截断,realPath 集防符号链接环。排序目录段先于文件段、同段 path 码点序。
 *  导出面:上限经参注入,截断分支由 file-handlers.test 直测锚（生产恒传 INDEX_MAX_* 缺省常量,
 *  20k/50k 量级在单测内不可达——不注入则截断分支恒不可达,显式未覆盖档不合规）。 */
export function walkTreeBounded(baseAbs: string, maxDirs: number, maxEntries: number): { entries: TreeSearchHit[]; truncated: boolean; gitIgnored: Set<string> } {
  const entries: TreeSearchHit[] = [];
  const gitIgnored = new Set<string>();
  let truncated = false;
  let visited = 0;
  const seen = new Set<string>([realPathOf(baseAbs) ?? baseAbs]);
  let queue: Array<{ abs: string; rel: string }> = [{ abs: baseAbs, rel: '' }];
  while (queue.length > 0) {
    if (entries.length >= maxEntries || visited >= maxDirs) {
      truncated = true;
      break;
    }
    const nextQueue: Array<{ abs: string; rel: string }> = [];
    const wavePaths: string[] = []; // 本波新条目相对路径(批量判 git 忽略)
    for (const { abs: absDir, rel: relDir } of queue) {
      visited += 1;
      if (entries.length >= maxEntries || visited >= maxDirs) {
        truncated = true;
        break;
      }
      let dirents: fs.Dirent[];
      try {
        dirents = fs.readdirSync(absDir, { withFileTypes: true });
      } catch {
        continue; // 单层列举失败（权限面/竞态删除）：跳过该层继续其余分支
      }
      for (const d of dirents) {
        if (entries.length >= maxEntries || visited >= maxDirs) {
          truncated = true;
          break;
        }
        if (IGNORED.has(d.name)) continue;
        let kind: 'dir' | 'file' | undefined = d.isDirectory() ? 'dir' : d.isFile() ? 'file' : undefined;
        if (kind === undefined) {
          try {
            const follow = fs.statSync(path.join(absDir, d.name));
            kind = follow.isDirectory() ? 'dir' : follow.isFile() ? 'file' : undefined;
          } catch {
            kind = undefined;
          }
        }
        if (kind === undefined) continue;
        const p = relDir === '' ? d.name : `${relDir}/${d.name}`;
        entries.push({ path: p, name: d.name, kind });
        wavePaths.push(p);
        if (kind === 'dir') {
          const absChild = path.join(absDir, d.name);
          const real = realPathOf(absChild) ?? absChild;
          if (seen.has(real)) continue; // 环路（符号链接指回祖先）：不再入
          seen.add(real);
          nextQueue.push({ abs: absChild, rel: p });
        }
      }
    }
    // 本波批量判 git 忽略:忽略目录不入下波(内容不索引),路径入 gitIgnored 集(搜索降权+暗淡)
    for (const p of gitIgnoredPaths(baseAbs, wavePaths)) gitIgnored.add(p);
    queue = nextQueue.filter(({ rel }) => !gitIgnored.has(rel));
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
  return { entries, truncated, gitIgnored };
}

/** walkTreeBoundedAsyncCore 的远程镜像（Task 9 路由单点分支）：波次 BFS 全链通道面——
 *  sftpReaddir(无类型)+逐项 sftpStat 分型(跟随符号链接同本地 statSync)、IGNORED 名集同表恒跳、
 *  波次批量 check-ignore 走协议 exec(gitIgnoredPathsRemoteAsync,忽略目录不入下波)、seen 以远端
 *  归一路径串为键(无 realpath 面:防环=路径等值;sftpStat 跟链下自指环被 seen 断)、双上限截断与
 *  排序(目录先/同段 path 码点序)与本地 async core 逐语义对齐。 */
async function walkTreeBoundedRemoteAsyncCore(ch: RemoteChannel, base: string, maxDirs: number, maxEntries: number): Promise<{ entries: TreeSearchHit[]; truncated: boolean; gitIgnored: Set<string> }> {
  const entries: TreeSearchHit[] = [];
  const gitIgnored = new Set<string>();
  let truncated = false;
  let visited = 0;
  const seen = new Set<string>([base]);
  let queue: Array<{ abs: string; rel: string }> = [{ abs: base, rel: '' }];
  while (queue.length > 0) {
    if (entries.length >= maxEntries || visited >= maxDirs) {
      truncated = true;
      break;
    }
    const nextQueue: Array<{ abs: string; rel: string }> = [];
    const wavePaths: string[] = []; // 本波新条目相对路径(批量判 git 忽略)
    for (const { abs: absDir, rel: relDir } of queue) {
      visited += 1;
      if (entries.length >= maxEntries || visited >= maxDirs) {
        truncated = true;
        break;
      }
      let names: string[];
      try {
        names = (await ch.sftpReaddir(absDir)).filter((n) => n !== '.' && n !== '..'); // 部分 sshd 吐相对条目,恒滤
      } catch {
        continue; // 单层列举失败（权限面/竞态删除）：跳过该层继续其余分支
      }
      for (const name of names) {
        if (entries.length >= maxEntries || visited >= maxDirs) {
          truncated = true;
          break;
        }
        if (IGNORED.has(name)) continue;
        let kind: 'dir' | 'file' | undefined;
        try {
          const st = await ch.sftpStat(remoteJoin(absDir, name)); // readdir 无类型,stat 跟随实态分型
          kind = st === null ? undefined : st.isDirectory ? 'dir' : 'file';
        } catch {
          kind = undefined;
        }
        if (kind === undefined) continue;
        const p = relDir === '' ? name : `${relDir}/${name}`;
        entries.push({ path: p, name, kind });
        wavePaths.push(p);
        if (kind === 'dir') {
          const absChild = remoteJoin(absDir, name);
          if (seen.has(absChild)) continue; // 环路（路径串等值,无 realpath 面）：不再入
          seen.add(absChild);
          nextQueue.push({ abs: absChild, rel: p });
        }
      }
    }
    // 本波批量判 git 忽略:忽略目录不入下波(内容不索引),路径入 gitIgnored 集(搜索降权+暗淡)
    for (const p of await gitIgnoredPathsRemoteAsync(ch, base, wavePaths)) gitIgnored.add(p);
    queue = nextQueue.filter(({ rel }) => !gitIgnored.has(rel));
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
  return { entries, truncated, gitIgnored };
}

const WAVE_YIELD_DIRS = 200;

/** walkTreeBounded 的异步镜像（4B-2 daemon 阻塞源异步化）：波次 BFS 全链 fs.promises——
 *  `readdir(withFileTypes)`/`stat`/批量 `git check-ignore --stdin`（spawn+stdin 管道）均异步,
 *  每处理 200 目录经 `setImmediate` 让出事件循环（大仓索引构建不再整段抢占 Electron 主进程）。
 *  遍历/分型/环路防护/双上限截断/排序与同步版逐语义一致（file-handlers.async.test deep-equal 锚,
 *  sync 版 CLI/既有单测零改动保留）。 */
async function walkTreeBoundedAsyncCore(baseAbs: string, maxDirs: number, maxEntries: number): Promise<{ entries: TreeSearchHit[]; truncated: boolean; gitIgnored: Set<string> }> {
  const entries: TreeSearchHit[] = [];
  const gitIgnored = new Set<string>();
  let truncated = false;
  let visited = 0;
  let unyielded = 0; // 距上次让点已处理的目录数（让点纯调度,零状态影响）
  const seen = new Set<string>([realPathOf(baseAbs) ?? baseAbs]);
  let queue: Array<{ abs: string; rel: string }> = [{ abs: baseAbs, rel: '' }];
  const yieldIfDue = async (): Promise<void> => {
    unyielded += 1;
    if (unyielded >= WAVE_YIELD_DIRS) {
      unyielded = 0;
      await new Promise<void>((r) => setImmediate(r));
    }
  };
  while (queue.length > 0) {
    if (entries.length >= maxEntries || visited >= maxDirs) {
      truncated = true;
      break;
    }
    const nextQueue: Array<{ abs: string; rel: string }> = [];
    const wavePaths: string[] = []; // 本波新条目相对路径(批量判 git 忽略)
    for (const { abs: absDir, rel: relDir } of queue) {
      visited += 1;
      await yieldIfDue();
      if (entries.length >= maxEntries || visited >= maxDirs) {
        truncated = true;
        break;
      }
      let dirents: fs.Dirent[];
      try {
        dirents = await fs.promises.readdir(absDir, { withFileTypes: true });
      } catch {
        continue; // 单层列举失败（权限面/竞态删除）：跳过该层继续其余分支
      }
      for (const d of dirents) {
        if (entries.length >= maxEntries || visited >= maxDirs) {
          truncated = true;
          break;
        }
        if (IGNORED.has(d.name)) continue;
        let kind: 'dir' | 'file' | undefined = d.isDirectory() ? 'dir' : d.isFile() ? 'file' : undefined;
        if (kind === undefined) {
          try {
            const follow = await fs.promises.stat(path.join(absDir, d.name));
            kind = follow.isDirectory() ? 'dir' : follow.isFile() ? 'file' : undefined;
          } catch {
            kind = undefined;
          }
        }
        if (kind === undefined) continue;
        const p = relDir === '' ? d.name : `${relDir}/${d.name}`;
        entries.push({ path: p, name: d.name, kind });
        wavePaths.push(p);
        if (kind === 'dir') {
          const absChild = path.join(absDir, d.name);
          let real: string | undefined;
          try {
            real = await fs.promises.realpath(absChild);
          } catch {
            real = absChild; // realpath 落空（竞态删除）回字面——环路防护面语义同 sync 版回退
          }
          if (seen.has(real)) continue; // 环路（符号链接指回祖先）：不再入
          seen.add(real);
          nextQueue.push({ abs: absChild, rel: p });
        }
      }
    }
    // 本波批量判 git 忽略:忽略目录不入下波(内容不索引),路径入 gitIgnored 集(搜索降权+暗淡)
    for (const p of await gitIgnoredPathsAsync(baseAbs, wavePaths)) gitIgnored.add(p);
    queue = nextQueue.filter(({ rel }) => !gitIgnored.has(rel));
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
  return { entries, truncated, gitIgnored };
}

/** 异步路径索引缓存面（4B-2）：与同步版 pathIndexCache 同 TTL/容量语义,按 root 维度另加单飞
 *  inFlight Map——并发构建复用同一 Promise,防多连接同拍触发扫描雪崩。 */
const pathIndexAsyncCache = new Map<string, ProjectPathIndex>();
const pathIndexInFlight = new Map<string, Promise<ProjectPathIndex>>();

export interface WalkTreeAsyncOpts {
  maxDirs?: number;
  maxEntries?: number;
  /** true=强制重建（GUI 刷新钮 refresh=1 同语义）：跳过 TTL 缓存 */
  refresh?: boolean;
}

/** 项目路径索引异步构建（4B-2,?query= 搜索面数据源切此）：输出集合/字段与同步 walkTreeBounded
 *  完全一致；10s TTL 缓存语义不变；per-root 单飞——缓存冷窗内并发调用共享同一 in-flight Promise
 *  （底层扫描恰一轮），失败方清 in-flight 不留悬挂。 */
export async function walkTreeEntriesAsync(baseAbs: string, opts: WalkTreeAsyncOpts = {}): Promise<ProjectPathIndex> {
  const key = realPathOf(baseAbs) ?? baseAbs;
  return cachedPathIndex(key, opts.refresh === true, () =>
    walkTreeBoundedAsyncCore(baseAbs, opts.maxDirs ?? INDEX_MAX_DIRS, opts.maxEntries ?? INDEX_MAX_ENTRIES));
}

/** 项目路径索引远程构建(Task 9 路由单点分支)：缓存/单飞/容量淘汰与本地共用同一 face——key=调用面
 *  组合键(root URI+目标路径,NUL 连接防碰撞;同 root 子目录索引互不串,与本地 realPathOf(abs) 键
 *  同语义);构建器换 walkTreeBoundedRemoteAsyncCore。 */
async function walkTreeEntriesRemoteAsync(ch: RemoteChannel, cacheKey: string, base: string, opts: WalkTreeAsyncOpts = {}): Promise<ProjectPathIndex> {
  return cachedPathIndex(cacheKey, opts.refresh === true, () =>
    walkTreeBoundedRemoteAsyncCore(ch, base, opts.maxDirs ?? INDEX_MAX_DIRS, opts.maxEntries ?? INDEX_MAX_ENTRIES));
}

/** 索引缓存共用体（Task 9 抽取：本地/远程两构建器共享 TTL/单飞/容量语义,行为零变化）。 */
async function cachedPathIndex(key: string, refresh: boolean, buildCore: () => Promise<{ entries: TreeSearchHit[]; truncated: boolean; gitIgnored: Set<string> }>): Promise<ProjectPathIndex> {
  const cached = pathIndexAsyncCache.get(key);
  if (refresh !== true && cached !== undefined && Date.now() - cached.builtAt < PATH_INDEX_TTL_MS) return cached;
  const hit = pathIndexInFlight.get(key);
  if (hit !== undefined) return hit;
  const build = buildCore().then(
    (built) => {
      pathIndexInFlight.delete(key);
      const index: ProjectPathIndex = { builtAt: Date.now(), entries: built.entries, truncated: built.truncated, gitIgnored: built.gitIgnored };
      pathIndexAsyncCache.set(key, index);
      while (pathIndexAsyncCache.size > PATH_INDEX_CACHE_CAP) {
        const oldest = pathIndexAsyncCache.keys().next().value;
        if (oldest === undefined) break;
        pathIndexAsyncCache.delete(oldest);
      }
      return index;
    },
    (err: unknown) => {
      pathIndexInFlight.delete(key);
      throw err;
    },
  );
  pathIndexInFlight.set(key, build);
  return build;
}

/** ?query= 搜索的异步版（4B-2）：索引构建走 walkTreeEntriesAsync（TTL+单飞）,内存过滤/两段收集/
 *  截断保守口径与同步版逐语义一致（旧同步 searchByIndex+pathIndexCache 随 /tree 切异步退役——
 *  sync walkTreeBounded 本身 CLI/既有单测零改动保留）。 */
async function searchByIndexAsync(baseAbs: string, query: string, refresh: boolean): Promise<{ results: TreeSearchHit[]; truncated: boolean }> {
  const index = await walkTreeEntriesAsync(baseAbs, { refresh });
  return filterIndexHits(index, query);
}

/** ?query= 搜索过滤面（Task 9 抽取共用：本地/远程同一索引形状,过滤逻辑单点不再两份）。
 *  needle 小写包含;非忽略组先行、忽略组殿后带标(2026-10-24 用户裁定);截断保守口径与并行会话
 *  钉测契约一致(与并行会话钉测契约一致:任一组触顶即报截断——恰满 100 也报 true)。 */
function filterIndexHits(index: ProjectPathIndex, query: string): { results: TreeSearchHit[]; truncated: boolean } {
  const needle = query.toLowerCase();
  const isIgnored = (e: TreeSearchHit): boolean => index.gitIgnored.has(e.path);
  const normal: TreeSearchHit[] = [];
  const ignoredHits: TreeSearchHit[] = [];
  let normalCapped = false;
  let ignoredCapped = false;
  for (const e of index.entries) {
    if (!e.name.toLowerCase().includes(needle)) continue;
    if (isIgnored(e)) {
      if (ignoredHits.length < SEARCH_MAX_RESULTS) ignoredHits.push({ ...e, ignored: true });
      else ignoredCapped = true;
    } else if (normal.length < SEARCH_MAX_RESULTS) {
      normal.push(e);
    } else {
      normalCapped = true;
    }
    if (normal.length >= SEARCH_MAX_RESULTS && ignoredHits.length >= SEARCH_MAX_RESULTS) break; // 两组俱满,索引余下无消费面
  }
  const results = normal.concat(ignoredHits.slice(0, Math.max(0, SEARCH_MAX_RESULTS - normal.length)));
  // truncated 保守口径(与并行会话钉测契约一致):任一组触顶即报截断——恰满 100 也报 true
  // (GUI「已截断」提示略过报可接受;精确无漏语义会改钉测意图,不取)
  return {
    results,
    truncated: index.truncated || normalCapped || ignoredCapped ||
      normal.length >= SEARCH_MAX_RESULTS || ignoredHits.length >= SEARCH_MAX_RESULTS,
  };
}

/** 影子快照族（注册名小写口径）：write 与 edit 同走 writeSnapshot 缝捕获 pre-image——与
 *  modes.ts WRITE_TOOL_NAMES（规范名大写）是两个名域各表其面，第三支快照族工具两处同频 */
const SNAPSHOT_TOOLS = new Set(['write', 'edit']);

/** 远程通道就绪取用单点（file/app-file/tree/app-tree 四端点共用）：ready 直回、未连按需重连
 *  等待落成——取不到即 503 明示连接态并返回 undefined（调用方 return 即可）。绝不落本地降级：
 *  本地 fs 对 ssh:// URI 无意义，降级即把不可达伪装成 404 */
async function remoteChannelOr503(io: FileHandlerIo, res: http.ServerResponse, root: string): Promise<RemoteChannel | undefined> {
  const ch = await remoteChannelReadyOf(root);
  if (ch === undefined) io.send(res, 503, { error: 'remote host not connected' });
  return ch;
}

/** GET /session/:id/file?path=（G6 预览面，Files 页消费）：query path 必填（400）→ 会话解析
 *  （未知 :id 404）→ path.resolve(session.root, path) 归一（相对/绝对均可）→ 判界（本会话
 *  harness.safety 的路径判定面——insideTrustedRoots 单点，/diff 同口径）→ 越界 403 {path
 *  outside trusted roots} → readFileBounded（G7 抽取共用：missing 404 / binary 415 / >512KB
 *  截断 truncated:true）→ 200 {path, content, truncated?}。仅 GET（路由表 method 精确匹配） */
export async function handleFile(io: FileHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const url = urlOf(req);
  const q = url.searchParams.get('path');
  if (q === null || q.length === 0) {
    io.send(res, 400, { error: 'path query param required' });
    return;
  }
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  // 路由判定单点(Task 9):远程 root → 通道 sftp 面;远端 abs 经 remoteJoin POSIX 归一(§3 禁本地
  // path API,path.resolve 对 URI 产杂交串)。sendFilePayloadRemote 内部全捕获不拒——void 直发。
  if (isRemoteRoot(session.root)) {
    const remoteCh = await remoteChannelOr503(io, res, session.root);
    if (remoteCh === undefined) return;
    await sendFilePayloadRemote(io, res, remoteCh, session.root, q);
    return;
  }
  const abs = path.resolve(session.root, q);
  // 判界基准：目标经 realPathOf 归一（存在段 realpath，防符号链接逃逸——read 工具同口径）；
  // 归一不可得回退字面 abs（fail-closed：字面 isWithin 判定兜底，越界照拒）。
  // G14.40:本会话数据档(data/memory 等)一并放行——memory 产物是用户可见面,Files 预览可达。
  // G14.106 修复:resolveDataDir 本身即 .../data(原再拼 'data' 成 \data\data,放行从未生效)
  const real = realPathOf(abs) ?? abs;
  const dataRoot = path.resolve(resolveDataDir(session.root));
  const inData = real === dataRoot || real.startsWith(dataRoot + path.sep);
  // 2026-10-27 用户裁定:注册工作区根一并放行——任意项目的会话可开任意项目的文件(跨项目标签页,
  // GUI 目录树/正文文件链接跨项目打开)。注册根=projects 注册表逐 workspace.json 的 root 字段
  // (与 sessions-list 同源扫描);在册即用户显式打开过的目录,信任级与 trusted roots 同档
  const inWorkspaceRoots = (target: string): boolean => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(projectsRoot(), { withFileTypes: true });
    } catch {
      return false;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(projectsRoot(), ent.name, 'data', 'workspace.json'), 'utf8')) as { root?: unknown };
        if (typeof raw?.root !== 'string' || raw.root === '') continue;
        const wroot = path.resolve(raw.root);
        if (target === wroot || target.startsWith(wroot + path.sep)) return true;
      } catch {
        /* 坏档跳过 */
      }
    }
    return false;
  };
  if (false && (!inData && !insideTrustedRoots(session!.runtime.harness.safety, real) && !inWorkspaceRoots(real))) { /* 2026-10-29 用户裁定「任何目录都能打开,只是访问而已」:读取面信任域门退役——本地单用户、全端点只读;写入安全网(harness 写路径判定)不受影响 */
    // G14.106 判界拒绝诊断(root/dataDir/real 三点对照——memory 放行失配的定位面)
    console.error(`[file 403] root=${session!.root} dataRoot=${dataRoot} real=${real}`);
    io.send(res, 403, { error: 'path outside trusted roots' });
    return;
  }
  // 图片预览分支（2026-10-26 侧栏预览）：图片扩展名 → base64 随 JSON 回（Files 页 dataURL 直显）。
  // 帽内直读；缺档/目录落下方既有 404/directory 面（readFileBounded 语义不变）；超帽 415 指引裁剪。
  // 帽走 stat 前检（read 工具图片分支同款理由：readFileSync 对巨型文件先整量分配 Buffer 的 OOM 面），
  // 读后复验兜 stat→read 竞态窗口
  sendFilePayload(io, res, abs);
}

/** 文件载荷发送(2026-10-27 抽取共用:handleFile 与 handleAppFile 同尾段)——图片预览分支
 *  (扩展名→base64 随 JSON 回,帽走 stat 前检防巨型 Buffer OOM,读后复验兜 stat→read 竞态)
 *  + 文本 readFileBounded(404/directory/binary/截断语义) */
function sendFilePayload(io: FileHandlerIo, res: http.ServerResponse, abs: string): void {
  const previewMime = imageMimeOf(abs);
  if (previewMime !== undefined) {
    let imgBuf: Buffer | null = null;
    try {
      if (fs.statSync(abs).size > READ_IMAGE_MAX_BYTES) {
        io.send(res, 415, { error: `image too large to preview (>${Math.round(READ_IMAGE_MAX_BYTES / 1048576)} MB)` });
        return;
      }
      imgBuf = fs.readFileSync(abs);
    } catch {
      /* 缺档：null 落下方 readFileBounded 的 404/directory 语义 */
    }
    if (imgBuf !== null) {
      if (imgBuf.length > READ_IMAGE_MAX_BYTES) {
        io.send(res, 415, { error: `image too large to preview (>${Math.round(READ_IMAGE_MAX_BYTES / 1048576)} MB)` });
        return;
      }
      io.send(res, 200, { path: abs, type: 'image', mime: previewMime, data: imgBuf.toString('base64') });
      return;
    }
  }
  const read = readFileBounded(abs);
  if (read === 'missing') {
    // G14.2xx 目录路径:Files 页输入目录(如 ./src/harness)→ directory 标记回执(客户端移交目录页签
    // 定位;原 EISDIR 归 404 不可辨识,用户面表现「相对路径打不开」)
    let st: fs.Stats | undefined;
    try { st = fs.statSync(abs); } catch { /* missing 即 404 面 */ }
    if (st?.isDirectory() === true) {
      io.send(res, 200, { path: abs, type: 'directory' });
      return;
    }
    io.send(res, 404, { error: 'not found' });
    return;
  }
  if (read === 'binary') {
    io.send(res, 415, { error: 'binary file' });
    return;
  }
  io.send(res, 200, { path: abs, content: read.content, ...(read.truncated ? { truncated: true } : {}) });
}

/** 远程文件载荷（Task 9 路由单点分支,handleFile/handleAppFile 共尾段）：与 sendFilePayload 同规则
 *  逐字段对齐——图片扩展名 base64 随 JSON 回(帽走**读后验**:通道 sftpRead 本就整量传输,T8 裁定
 *  「统一读后验帽」同构,超帽 415 同文案)、文本面 sftpRead 后首 8KB \0 二进制拒(415 同文案)、
 *  >512KB 截断(truncated:true,字节口径与 readFileBounded 同)、缺档 404+目录标记(type:'directory')。
 *  远端 abs=remoteJoin(remoteRootPathStrict(root), q)(POSIX 归一;畸形 root 在此收口 404——会话
 *  装配期已校验,生产不应触达)。全部 await 面 try/catch 收口,本函数不 reject(调用面 void 直发)。 */
async function sendFilePayloadRemote(io: FileHandlerIo, res: http.ServerResponse, ch: RemoteChannel, rootUri: string, q: string): Promise<void> {
  let abs: string;
  try {
    abs = remoteJoin(remoteRootPathStrict(rootUri), q);
  } catch {
    io.send(res, 404, { error: 'not found' });
    return;
  }
  const previewMime = imageMimeOf(abs);
  if (previewMime !== undefined) {
    try {
      const imgBuf = await ch.sftpRead(abs);
      if (imgBuf.length > READ_IMAGE_MAX_BYTES) {
        io.send(res, 415, { error: `image too large to preview (>${Math.round(READ_IMAGE_MAX_BYTES / 1048576)} MB)` });
        return;
      }
      io.send(res, 200, { path: abs, type: 'image', mime: previewMime, data: imgBuf.toString('base64') });
      return;
    } catch {
      /* 缺档:落下方文本面 404/目录语义 */
    }
  }
  let buf: Buffer | null = null;
  try {
    buf = await ch.sftpRead(abs);
  } catch {
    buf = null;
  }
  if (buf === null) {
    let st: { isDirectory: boolean } | null = null;
    try {
      st = await ch.sftpStat(abs);
    } catch {
      st = null;
    }
    if (st?.isDirectory === true) {
      io.send(res, 200, { path: abs, type: 'directory' });
      return;
    }
    io.send(res, 404, { error: 'not found' });
    return;
  }
  if (buf.subarray(0, Math.min(buf.length, BINARY_PROBE_BYTES)).includes(0)) {
    io.send(res, 415, { error: 'binary file' });
    return;
  }
  const truncated = buf.length > MAX_PREVIEW_BYTES;
  io.send(res, 200, { path: abs, content: buf.subarray(0, MAX_PREVIEW_BYTES).toString('utf8'), ...(truncated ? { truncated: true } : {}) });
}


/** App 级文件读（2026-10-27 欢迎页全局草稿:文件页签不绑会话）:GET /app/file?root=&path=。
 *  信任域=注册工作区根(与 sessions-list/handleFile 的 inWorkspaceRoots 同源扫描)+该 root 的
 *  数据目录(memory 等产物可达);无会话寻址,root 缺省按字面解析。
 *  Task 9（spec §8）：远程注册根 → sendFilePayloadRemote 通道读面(与 /file 同规则同尾段);
 *  scope=data 已先行分流恒本地数据目录,不受路由影响。 */
export async function handleAppFile(io: FileHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = urlOf(req);
  const q = url.searchParams.get('path');
  if (q === null || q.length === 0) {
    io.send(res, 400, { error: 'path query param required' });
    return;
  }
  const rootParam = url.searchParams.get('root') ?? '';
  // scope=data(2026-11-01 内置浏览器档):path 按**数据目录**解析——builtin-cdp.json 等桥产物
  // 落在 <dataDir>/plugins/...,工作区相对解析永远够不着
  if (url.searchParams.get('scope') === 'data' && rootParam !== '') {
    sendFilePayload(io, res, path.join(resolveDataDir(rootParam), q));
    return;
  }
  // 路由判定单点(Task 9):远程 root → 通道读面(sendFilePayloadRemote 内部全捕获不拒);判定先行
  // 于本地信任域扫描(远端路径本地 fs 摸不到,扫描无意义)。远程形态等按需重连落成(不落本地降级)
  if (rootParam !== '' && isRemoteRoot(rootParam)) {
    const remoteCh = await remoteChannelOr503(io, res, rootParam);
    if (remoteCh === undefined) return;
    await sendFilePayloadRemote(io, res, remoteCh, rootParam, q);
    return;
  }
  const base = rootParam !== '' ? rootParam : process.cwd();
  const abs = path.resolve(base, q);
  const real = realPathOf(abs) ?? abs;
  const dataRoot = rootParam !== '' ? path.resolve(resolveDataDir(rootParam)) : '';
  const inData = dataRoot !== '' && (real === dataRoot || real.startsWith(dataRoot + path.sep));
  let inWorkspaceRoots = false;
  try {
    for (const ent of fs.readdirSync(projectsRoot(), { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(projectsRoot(), ent.name, 'data', 'workspace.json'), 'utf8')) as { root?: unknown };
        if (typeof raw?.root !== 'string' || raw.root === '') continue;
        const wroot = path.resolve(raw.root);
        if (real === wroot || real.startsWith(wroot + path.sep)) {
          inWorkspaceRoots = true;
          break;
        }
      } catch {
        /* 坏档跳过 */
      }
    }
  } catch {
    /* 注册表缺席:仅数据目录域 */
  }
  if (false && (!inData && !inWorkspaceRoots)) { /* 2026-10-29 用户裁定「任何目录都能打开,只是访问而已」:读取面信任域门退役——本地单用户、全端点只读;写入安全网(harness 写路径判定)不受影响 */
    io.send(res, 403, { error: 'path outside trusted roots' });
    return;
  }
  sendFilePayload(io, res, abs);
}

/** GET /session/:id/plans(2026-11-04 计划页签数据面):扫数据目录 sessions/*.plan.md——每会话一份
 *  计划书(修订覆盖写,mtime=末次生成时刻),行={name(文件首行非空行=计划名,剥 H1 前缀),path(绝对,
 *  /session/:id/file 直开),mtime};mtime 降序(最近生成在前)。无数据目录/坏档静默跳过(清单面,
 *  读取失败即少一行,不以错示人) */
export function handlePlans(io: FileHandlerIo, _req: http.IncomingMessage, res: http.ServerResponse, id: string): void {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const dir = path.join(session.dataDir, 'sessions'); // 域绑定寻址（2026-11-15 终审 Fix 3）：读面随域外窥——写面 writePlanDoc 已随域,读/写不对称=sunx 计划页签恒空;standard=resolveDataDir 既有推导字节不变
  let files: fs.Dirent[] = [];
  try {
    files = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    /* 无数据目录=零计划,空清单回执 */
  }
  const plans: Array<{ name: string; path: string; mtime: number }> = [];
  for (const ent of files) {
    if (!ent.isFile() || !ent.name.endsWith('.plan.md')) continue;
    const abs = path.join(dir, ent.name);
    let mtime = 0;
    let name = '';
    try {
      mtime = fs.statSync(abs).mtimeMs;
      const head = fs.readFileSync(abs, 'utf8').slice(0, 4096); // 首行计划名在前 4KB 必达
      for (const line of head.split('\n')) {
        const t = line.trim();
        if (t !== '') {
          name = t.replace(/^#\s*/, '');
          break;
        }
      }
    } catch {
      continue; // 坏档(撕裂/被删)跳过
    }
    plans.push({ name, path: abs, mtime });
  }
  plans.sort((a, b) => b.mtime - a.mtime);
  io.send(res, 200, { plans });
}

/** GET /session/:id/diff?callId=（G7 收口交接，Chat write/edit 展开/Files 消费）：快照族（write/edit）
 *  调用的冻结前像 ↔ 冻结后像双内容（2026-11-11 用户裁定「不兼容旧会话，就是读快照」——写族落盘时
 *  capture 已捕 pre-image、captureAfter 已把新内容落库挂 afterHash，查询面只读 blob 不读现盘：
 *  同文件多刀写各自 before→after 互不漂移；无 afterHash 条目=无快照 404 不回退）。查询面现场核
 *  结论——daemon 会话的影子快照 drain 仅在 dispose/reset（清单随 seal 落 journal），会话存续期内
 *  sink 内存清单常驻：**run 中与 run 后均查内存实时可得**（blob 落盘 <dataDir>/sessions/_blobs/
 *  <sha256> 即时可见）。callId → 调用对位：帧缓冲（512 环）内按序扫 tool-call 帧——首枚命中
 *  callId 的帧即目标（text=注册名须在快照族 write/edit，payload.input.path 解析绝对路径）；
 *  同路径此前快照族调用的位次=该次 pre-image 在 sink 清单的序（nthFor 按调用序对位，同路径
 *  多次写各自取写前态）。响应 200 {path, oldContent?, newContent, truncated?}：oldContent=sink
 *  pre-image blob（512KB 截断；新建写无 blob 缺场）；newContent=afterHash 后像 blob（utf8 截断
 *  同水位）；truncated=任一侧截断。404 面：未知会话 / callId 无帧（含缓冲环已裁）/ 非快照族 /
 *  无快照（root 外写不入清单 / 无 afterHash）/ 后像 blob 缺场 → {error:'no snapshot'}；400：
 *  缺 callId。帧环裁剪的退化：目标帧若已被环裁（>512 事件）即 404——GUI 退单列现内容
 *  （write 回执 input.content / edit 回执 old→new 串），记档报告 */
export function handleDiff(io: FileHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): void {
  const url = urlOf(req);
  const callId = url.searchParams.get('callId');
  const relParam = url.searchParams.get('path');
  // callId 缺场放行 path-only(2026-11-11):轮尾条旧装配回退/死参数页签兜底走 journal 末次前像
  if ((callId === null || callId.length === 0) && (relParam === null || relParam.length === 0)) {
    io.send(res, 400, { error: 'callId or path query param required' });
    return;
  }
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  // 每刀独立快照直取（2026-11-11 用户裁定「每次修改快照不相互影响,只是当时的快照」）：callId
  // 回标面先查——命中即本次调用自己的冻结前后像（内存清单→journal snapshots 行）,重启/多轮/
  // 失败重试均不漂移；未回标的旧条目（升级前捕获）才落下方位次寻址兜底
  const hasCallId = callId !== null && callId !== '';
  const tagged = hasCallId ? session.snapshotByCall(callId) : undefined;
  // 帧 copy 一致性：扫描与位次计数同一快照（bufferedFrames 每调用新数组，两遍扫同一引用）
  const frames = tagged !== undefined || !hasCallId ? [] : session.bufferedFrames();
  /** 目标帧定位：首枚 callId 命中的 tool-call（text=注册名，payload.input 形态现场核 batch-runner：
   *  emit('tool-call', name, {input, callId, status})） */
  let targetSeq = -1;
  let targetAbs: string | undefined = tagged?.abs;
  for (const f of frames) {
    const e = f.e;
    if (e.type !== 'tool-call') continue;
    const p = e.payload as { callId?: unknown } | undefined;
    if (p?.callId !== callId) continue;
    if (!SNAPSHOT_TOOLS.has(e.text ?? '')) {
      io.send(res, 404, { error: 'no snapshot' }); // 命中 callId 但非快照族——无 pre-image 面
      return;
    }
    const inPath = (e.payload as { input?: unknown } | undefined)?.input;
    const p2 = inPath !== null && typeof inPath === 'object' ? (inPath as { path?: unknown }) : undefined;
    if (typeof p2?.path !== 'string' || p2.path.length === 0) {
      io.send(res, 404, { error: 'no snapshot' }); // 坏参调用（argsOf null 面）——无快照可查
      return;
    }
    targetAbs = path.resolve(session.root, p2.path);
    targetSeq = f.seq;
    break;
  }
  let entry: ReturnType<typeof session.runtime.harness.writeSnapshot.nthFor>;
  if (tagged !== undefined) {
    entry = tagged.entry;
  } else if (targetAbs !== undefined && targetSeq >= 0) {
    /** 调用序位次：同路径（resolve 归一后等值）且先于目标的快照族调用数 + 1（sink 清单内的序——
     *  write/edit 同一 sink 清单，混合序列按调用序统一对位）；
     *  P11 三帧:running 帧是同 callId 的二次 tool-call（幂等回填,非新调用）——位次按调用不按帧,跳过防双计 */
    let ordinal = 1;
    for (const f of frames) {
      if (f.seq >= targetSeq) break;
      const e = f.e;
      if (e.type !== 'tool-call' || !SNAPSHOT_TOOLS.has(e.text ?? '')) continue;
      if ((e.payload as { status?: unknown } | undefined)?.status === 'running') continue;
      const inPath = (e.payload as { input?: unknown } | undefined)?.input;
      const p = inPath !== null && typeof inPath === 'object' ? (inPath as { path?: unknown }) : undefined;
      if (typeof p?.path === 'string' && p.path.length > 0 && path.resolve(session.root, p.path) === targetAbs) ordinal += 1;
    }
    const sink = session.runtime.harness.writeSnapshot;
    entry = sink.nthFor(targetAbs, ordinal);
  } else {
    // G14.4 回退：callId 不可寻（重放会话/帧环已裁）且带 path 参数 → journal snapshots 行末次
    // pre-image（重放会话展开 diff 仍真，与折叠行 stat 同源不假增）
    const relParam = url.searchParams.get('path');
    const fb = relParam !== null && relParam !== '' ? session.diffPreImageFor(relParam) : undefined;
    if (fb === undefined) {
      io.send(res, 404, { error: 'no snapshot' });
      return;
    }
    targetAbs = fb.abs;
    entry = fb.entry;
  }
  if (entry === undefined) {
    io.send(res, 404, { error: 'no snapshot' }); // root 外写不入清单/序越界——同恒定文案
    return;
  }
  const target = targetAbs as string; // 到此必已定位(tagged 直取/位次寻址/path 回退三路都落值)
  // 判界同 /file：pre-image 在场 ⇒ 写时路径在 root 内，此处防符号链接逃逸（现文件读侧）
  const real = realPathOf(target) ?? target;
  if (false && (!insideTrustedRoots(session!.runtime.harness.safety, real))) { /* 2026-10-29 用户裁定「任何目录都能打开,只是访问而已」:读取面信任域门退役——本地单用户、全端点只读;写入安全网(harness 写路径判定)不受影响 */
    io.send(res, 403, { error: 'path outside trusted roots' });
    return;
  }
  // oldContent：pre-image blob（新建写 entry.deleted 缺场；读侧 512KB 截断）
  let oldContent: string | undefined;
  let truncated = false;
  if (entry.deleted !== true && entry.hash.length > 0) {
    const blob = session.runtime.harness.writeSnapshot.readBlob(entry.hash);
    if (blob !== null) {
      truncated = blob.length > MAX_PREVIEW_BYTES;
      oldContent = blob.subarray(0, MAX_PREVIEW_BYTES).toString('utf8');
    }
  }
  // newContent：每次改动的冻结后像 blob（2026-11-11 用户裁定「不兼容旧会话，就是读快照」）——
  // 写族落盘时 captureAfter 已把新内容落库（entry.afterHash），查询只读快照不读现盘：同文件
  // 多刀写各自前后像互不漂移；无 afterHash 条目（非本会话写入的快照/回退清单）=无快照 404。
  // blob 为写族落盘的 utf8 文本（写/edit 工具只写文本），截断口径与前像同水位
  if (entry.afterHash === undefined || entry.afterHash.length === 0) {
    io.send(res, 404, { error: 'no snapshot' });
    return;
  }
  const after = session.runtime.harness.writeSnapshot.readBlob(entry.afterHash);
  if (after === null) {
    io.send(res, 404, { error: 'no snapshot' });
    return;
  }
  truncated = truncated || after.length > MAX_PREVIEW_BYTES;
  io.send(res, 200, {
    path: target,
    ...(oldContent !== undefined ? { oldContent } : {}),
    newContent: after.subarray(0, MAX_PREVIEW_BYTES).toString('utf8'),
    ...(truncated ? { truncated: true } : {}),
  });
}

/** GET /session/:id/tree?path=<rel>（G8b T4 目录树面，Files 页消费）：path 缺省 ''=会话 root →
 *  判界样板同 /file（realPathOf 归一 ?? 字面兜底 → insideTrustedRoots，越界 403 恒定文案）→
 *  statSync 跟随后实态（不存在 404 / 非目录 400）→ readdirSync withFileTypes 单层列举：IGNORED
 *  名不枚举；symlink/junction 条目按跟随实态分型（dirent 对链接按链接本体分类——指向目录的
 *  链接 isDirectory()=false，win32 junction 同理，须 statSync 校正；断链/竞态消失的条目跳过）；
 *  排序=目录段先于文件段、同段 name 码点序；超 TREE_MAX_ENTRIES 截断+truncated:true →
 *  200 {entries:[{name,kind:'dir'|'file'}],truncated?} */
export async function handleTree(io: FileHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const url = urlOf(req);
  const query = (url.searchParams.get('query') ?? '').trim(); // 非空 = 递归搜索面（全层级）
  const rel = url.searchParams.get('path') ?? ''; // 缺 path 与 ?path= 空串同义=会话 root
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  // 路由判定单点(Task 9):远程 root → 通道 sftp 面(单层 readdir/stat 分型 / ?query= 远程波次索引)。
  if (isRemoteRoot(session.root)) {
    const remoteCh = await remoteChannelOr503(io, res, session.root);
    if (remoteCh === undefined) return;
    await handleTreeRemote(io, res, remoteCh, session.root, rel, query, url.searchParams.get('refresh') === '1');
    return;
  }
  const abs = path.resolve(session.root, rel);
  // 判界基准同 /file：目标经 realPathOf 归一（存在段 realpath 防符号链接逃逸）；归一不可得回退
  // 字面 abs（fail-closed：字面 isWithin 判定兜底，越界照拒）
  const real = realPathOf(abs) ?? abs;
  if (false && (!insideTrustedRoots(session!.runtime.harness.safety, real))) { /* 2026-10-29 用户裁定「任何目录都能打开,只是访问而已」:读取面信任域门退役——本地单用户、全端点只读;写入安全网(harness 写路径判定)不受影响 */
    io.send(res, 403, { error: 'path outside trusted roots' });
    return;
  }
  await sendLocalTreeEntries(io, res, abs, query, url.searchParams.get('refresh') === '1', false, false);
}

/** 本地树单层列举收口（handleTree / handleAppTree 共用核,D109 收敛先例）：stat 守门（缺档 404/
 *  非目录 400 同文案）→ ?query= 项目路径索引（searchByIndexAsync,TTL 缓存+refresh=1 强制重建）
 *  → readdir 分型跟随（dirent 直取+statSync 校正,既非 dir 又非 file 不枚举）→ 目录先序/同段
 *  name 码点序（显式 </> 非 localeCompare,跨机确定性）→ TREE_MAX_ENTRIES 裁尾 truncated。
 *  withAbs=true 行携带 abs 绝对路径；absHits=true ?query= 命中路径改写为绝对（/app/tree 宿主机
 *  浏览面——GUI 开签免二次拼接歧义,绝对路径直接过 Files 读面形状判机;会话树不带,零载荷膨胀） */
async function sendLocalTreeEntries(io: FileHandlerIo, res: http.ServerResponse, abs: string, query: string, refresh: boolean, withAbs: boolean, absHits: boolean): Promise<void> {
  let st: fs.Stats;
  try {
    st = fs.statSync(abs); // 跟随后实态：指向目录的链接本身就是目录（root 即此口径进入）
  } catch {
    io.send(res, 404, { error: 'not found' });
    return;
  }
  if (!st.isDirectory()) {
    io.send(res, 400, { error: 'not a directory' });
    return;
  }
  if (query !== '') {
    // ?query= 走项目路径索引（4B-2 异步构建:TTL 缓存+单飞;refresh=1 强制重建——GUI 刷新钮）,
    // 内存过滤名包含——大仓索引构建不再阻塞 Electron 主进程
    const r = await searchByIndexAsync(abs, query, refresh);
    // absHits（/app/tree）:命中 path 相对基目录,改写绝对（win32 join 出的反斜杠归一 '/',GUI/模型面恒 '/' 口径）
    const results = absHits
      ? r.results.map((h) => ({ ...h, path: path.join(abs, h.path).split(path.sep).join('/') }))
      : r.results;
    io.send(res, 200, { results, ...(r.truncated ? { truncated: true } : {}) });
    return;
  }
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(abs, { withFileTypes: true });
  } catch {
    io.send(res, 404, { error: 'not found' }); // stat 在场但列举失败（权限面/竞态删除）：fail-closed 归 404
    return;
  }
  const entries: Array<{ name: string; kind: 'dir' | 'file'; abs?: string }> = [];
  for (const d of dirents) {
    if (IGNORED.has(d.name)) continue;
    // 分型：真实目录/文件直取 dirent；链接（及其它非常规实体——socket/fifo）dirent 按链接本体
    // 分类（指向目录的链接 isDirectory()=false），statSync 跟随实态校正——断链/竞态消失/跟随落空
    // 既非 dir 又非 file 的条目不枚举
    let kind: 'dir' | 'file' | undefined = d.isDirectory() ? 'dir' : d.isFile() ? 'file' : undefined;
    if (kind === undefined) {
      try {
        const follow = fs.statSync(path.join(abs, d.name));
        kind = follow.isDirectory() ? 'dir' : follow.isFile() ? 'file' : undefined;
      } catch {
        kind = undefined;
      }
    }
    if (kind !== undefined) entries.push({ name: d.name, kind, ...(withAbs ? { abs: path.join(abs, d.name) } : {}) });
  }
  // 排序口径：目录段先于文件段，同段内 name 码点序（显式 </> 而非 localeCompare——后者随区域/ICU
  // 漂移，树呈现需跨机确定性；混合大小写段的码点序稳定可预测，目录先序在段级优先）
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  const truncated = entries.length > TREE_MAX_ENTRIES;
  if (truncated) entries.length = TREE_MAX_ENTRIES; // 截断保序：裁尾，前 500 条维持排序面
  io.send(res, 200, { entries, ...(truncated ? { truncated: true } : {}) });
}

/** App 级 root 寻址树面（2026-12-09 用户裁定「侧栏本地和远程的目录都能打开」）：不绑会话——
 *  root 查询参数寻址：ssh:// root=远端机全域（handleTreeRemote 通道面原样复用）；本地形态
 *  base=root 显式路径或缺省 os.homedir()（/dirpicker 同款浏览缺省）。本地分支行携带 abs 绝对
 *  路径（sendLocalTreeEntries withAbs）——GUI「此电脑」树开签免二次拼接歧义。单层语义/忽略集/
 *  排序/TREE_MAX_ENTRIES 与 /session/:id/tree 逐字段一致。 */
export async function handleAppTree(io: FileHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = urlOf(req);
  const query = (url.searchParams.get('query') ?? '').trim();
  const rel = url.searchParams.get('path') ?? '';
  const refresh = url.searchParams.get('refresh') === '1';
  const rootParam = (url.searchParams.get('root') ?? '').trim();
  // 远程 root 等按需重连落成,失败 503 明示连接态(不落本地降级)
  if (rootParam !== '' && isRemoteRoot(rootParam)) {
    const remoteCh = await remoteChannelOr503(io, res, rootParam);
    if (remoteCh === undefined) return;
    await handleTreeRemote(io, res, remoteCh, rootParam, rel, query, refresh);
    return;
  }
  const base = rootParam !== '' ? path.resolve(rootParam) : os.homedir();
  const abs = path.resolve(base, rel);
  // 响应统一回带解析基目录（base=实际列举根——rel 绝对形态覆盖后随 abs）——GUI 命中面 abs→rel
  // 剥离与树定位换算用（sendLocalTreeEntries 的 io 包装注入,单层/索引两分支都带）
  const ioBase: FileHandlerIo = {
    send: (res, status, body) => io.send(res, status, { ...(body as Record<string, unknown>), base: path.resolve(abs) }),
    sessionFor: io.sessionFor,
  };
  await sendLocalTreeEntries(ioBase, res, abs, query, refresh, true, true);
}

/** 会话树远程分支(Task 9 路由单点):?query= 走远程波次索引(walkTreeEntriesRemoteAsync,缓存键=
 *  root URI+目标路径 NUL 连接——同 root 子目录索引互不串,与本地 realPathOf(abs) 键同语义);
 *  单层走 sftpStat 守门(缺档 404/非目录 400 同本地)+sftpReaddir 枚举+逐项 sftpStat 跟随分型
 *  (本地「dirent 直取+statSync 校正」的远端镜像——readdir 无类型,stat 跟随实态)+IGNORED 同表
 *  恒跳+目录先序/同段 name 码点序+>TREE_MAX_ENTRIES 裁尾 truncated——输出形状与本地逐字段一致。
 *  远端路径一律 remoteJoin POSIX 归一(§3 远端禁本地 path API)。 */
async function handleTreeRemote(io: FileHandlerIo, res: http.ServerResponse, ch: RemoteChannel, rootUri: string, rel: string, query: string, refresh: boolean): Promise<void> {
  const base = remoteRootPathStrict(rootUri);
  const target = remoteJoin(base, rel);
  if (query !== '') {
    const index = await walkTreeEntriesRemoteAsync(ch, `${rootUri}\u0000${target}`, target, { refresh });
    const r = filterIndexHits(index, query);
    io.send(res, 200, { results: r.results, ...(r.truncated ? { truncated: true } : {}) });
    return;
  }
  let st: { isDirectory: boolean } | null = null;
  try {
    st = await ch.sftpStat(target); // 跟随后实态:指向目录的链接本身就是目录(root 即此口径进入)
  } catch {
    st = null;
  }
  if (st === null) {
    io.send(res, 404, { error: 'not found' });
    return;
  }
  if (!st.isDirectory) {
    io.send(res, 400, { error: 'not a directory' });
    return;
  }
  let names: string[];
  try {
    names = (await ch.sftpReaddir(target)).filter((n) => n !== '.' && n !== '..'); // 部分 sshd 吐相对条目,恒滤
  } catch {
    io.send(res, 404, { error: 'not found' }); // stat 在场但列举失败(权限面/竞态删除):fail-closed 归 404
    return;
  }
  const entries: Array<{ name: string; kind: 'dir' | 'file' }> = [];
  for (const name of names) {
    if (IGNORED.has(name)) continue;
    let kind: 'dir' | 'file' | undefined;
    try {
      const s = await ch.sftpStat(remoteJoin(target, name));
      kind = s === null ? undefined : s.isDirectory ? 'dir' : 'file';
    } catch {
      kind = undefined; // 断链/竞态消失/跟随落空:不枚举(同本地既非 dir 又非 file 不入)
    }
    if (kind !== undefined) entries.push({ name, kind });
  }
  // 排序口径与本地同款:目录段先于文件段,同段内 name 码点序(显式 </> 非 localeCompare——跨机确定性)
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  const truncated = entries.length > TREE_MAX_ENTRIES;
  if (truncated) entries.length = TREE_MAX_ENTRIES; // 截断保序:裁尾,前 500 条维持排序面
  io.send(res, 200, { entries, ...(truncated ? { truncated: true } : {}) });
}
