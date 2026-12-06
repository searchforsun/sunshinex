import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { urlOf } from './daemon-wire';
import { projectsRoot, projectSlug } from '../config/data-dir';
import { userConfigDir } from '../config/env';
import { clearAppGuiStatePointer, removePinsByRoot } from './app-state-handlers';
import { writeJsonAtomic } from '../catalog/io';
import { defaultScratchRootPath, isDefaultWorkspaceSlug } from './session-lifecycle';
import { readHiddenSlugs } from './workspace-registry';
import { listSessions } from '../session/journal';
import { isRemoteRoot, parseRemoteRoot, remotePathStrict, remoteRootOf } from '../config/root-scheme';
import type { WorkspaceRow } from './daemon';

/** 工作区面 HTTP 处理器（D31 批3 拆分自 daemon.ts 类）：locate（标记文件全盘定位）/create（注册+建
 *  目录+落 SUNSHINE.md）/workspaces 清单/dirpicker 目录浏览——io 两面（send/readJson）；盘符扫描与
 *  标记追踪为模块纯助手。行为零变化（daemon.test 为锚）。
 *  Task 7（spec 2026-11-24 远程工作区 SSH §3）：create 增 remote 分支（{remote:{hostId,path}}）——
 *  档案/enabled 门+严格路径校验+一次性通道 stat 后落 workspace.json root=`ssh://` URI,幂等/隐藏档
 *  摘除与本地分支共用现行代码路径(root 换 URI 串);workspaces 清单行透 kind/hostId/hostName。
 *  最小面裁定:io 不透 pool/HostStore 本体,只开两根可选访问器(remoteHost/remoteStat,见接口注)——
 *  handler 侧不做连接管理,daemon 侧收口 ensure/release 配对;两面缺席=远程注册面未装配(400)。
 */

export interface WorkspaceHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  readJson(req: http.IncomingMessage, cap?: number): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  /** 创建/登记成功后的静默补全钩子（2026-10-30：创建提速后加载缺口收口——daemon 侧挂项目 watcher
   *  + 广播 skills 帧；GUI 侧回源 rows/重置 skills 闸）。幂等登记路径同样触发（重新添加也该加载） */
  afterCreate?(root: string): void;
  /** 远程主机档案查（Task 7）：hostId → {name, enabled}；缺档回 undefined。注册面的「档案+enabled」
   *  门与 workspaces 清单 hostName 查档共用本单访问器——不透 HostStore 本体（io 面收敛,daemon 持
   *  唯一实例）。缺席=远程注册面未装配 */
  remoteHost?(hostId: string): { name: string; enabled: boolean } | undefined;
  /** 远程一次性 stat（Task 7）：注册面校验远端路径在不在/是不是目录。daemon 侧实现收口
   *  pool.ensure/release 配对（一次性短暂 stat,stat 后即还;失败以 {ok:false,error:中文} 回——
   *  HTTP 400 透传归一化文案）。缺席=远程注册面未装配 */
  remoteStat?(hostId: string, p: string): Promise<{ ok: true; isDirectory: boolean } | { ok: false; error: string }>;
}

export async function handleWorkspaceLocate(io: WorkspaceHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { token?: unknown; roots?: unknown };
  const token = typeof body.token === 'string' ? body.token : '';
  if (token.length < 8) return io.send(res, 400, { error: 'invalid token' });
  const roots = Array.isArray(body.roots) && body.roots.every((r) => typeof r === 'string') && body.roots.length > 0
    ? (body.roots as string[]).map((r) => path.resolve(r))
    : systemScanRoots();
  const found = await walkForMarker(roots, token, 20_000);
  io.send(res, 200, { path: found });
}

/** 系统扫描根(Windows=各盘根;其余平台家目录);盘符探测 C..Z 存在即入列 */
function systemScanRoots(): string[] {
  if (process.platform !== 'win32') return [os.homedir()];
  const roots: string[] = [];
  for (let i = 67; i <= 90; i += 1) {
    const drive = `${String.fromCharCode(i)}:\\`;
    if (fs.existsSync(drive)) roots.push(drive);
  }
  return roots.length > 0 ? roots : [os.homedir()];
}

/** 多根 BFS 找标记文件(标记文件名=token):单次 readdir 即判本目录是否命中;噪声目录
 *  (系统/程序目录/node_modules/$ 开头)剪枝,深度 ≤10,整体限时;命中即返绝对路径 */
async function walkForMarker(roots: string[], token: string, capMs: number): Promise<string | null> {
  const deadline = Date.now() + capMs;
  const skip = new Set([
    'windows', 'program files', 'program files (x86)', 'programdata', 'appdata',
    '$recycle.bin', 'system volume information', '$windows.~bt', 'recovery', 'perflogs',
    'node_modules', '.git',
  ]);
  const queue: Array<{ dir: string; depth: number }> = roots.map((r) => ({ dir: r, depth: 0 }));
  while (queue.length > 0) {
    if (Date.now() > deadline) return null;
    const { dir, depth } = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // 无权限/系统占用——跳过
    }
    for (const ent of entries) {
      if (ent.isFile() && ent.name === token) return dir;
    }
    if (depth >= 10) continue;
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const name = ent.name.toLowerCase();
      if (name.startsWith('$') || skip.has(name)) continue;
      queue.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
    }
  }
  return null;
}

export async function handleWorkspaceCreate(io: WorkspaceHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { name?: unknown; path?: unknown; remote?: unknown };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const extPath = typeof body.path === 'string' ? path.resolve(body.path) : '';
  let root: string;
  // Task 7 远程分支（spec §3）:body.remote 在场即走远程注册(remote 优先于 path/name 两形态)——
  // 顺序铁律:档案/enabled 门 → 严格路径校验(tilde 400,root-scheme 归一化中文文案) → 一次性通道
  // stat(ensure/release 配对收口在 daemon 侧 io.remoteStat)→ 落 workspace.json root=URI。stat 校验
  // 是注册面准入的实打(远程 statSync 门在 createSessionIn 已跳过,注册时验一次是唯一远端存在性校验点)
  const remoteRaw = body.remote;
  if (remoteRaw !== null && typeof remoteRaw === 'object' && !Array.isArray(remoteRaw)) {
    const rb = remoteRaw as { hostId?: unknown; path?: unknown };
    const hostId = typeof rb.hostId === 'string' ? rb.hostId.trim() : '';
    const remotePath = typeof rb.path === 'string' ? rb.path : '';
    if (hostId === '' || remotePath === '') return io.send(res, 400, { error: '远程工作区注册需要 remote.hostId 与 remote.path' });
    if (io.remoteHost === undefined || io.remoteStat === undefined) {
      return io.send(res, 400, { error: '远程注册面未装配:当前守护进程不支持远程工作区' });
    }
    const host = io.remoteHost(hostId);
    if (host === undefined) return io.send(res, 400, { error: `远程主机不存在(${hostId}):请先在设置 → 远程主机中添加档案` });
    if (!host.enabled) return io.send(res, 400, { error: `远程主机已禁用:${host.name}——请先启用后再注册工作区` });
    // 严格形态门(绝对路径/禁 tilde,root-scheme 归一化中文文案)——必须在 remoteRootOf 拼装**前**
    // 对原始 path 校验:非 '/' 开头的 path 拼进 URI 后 '~' 会被编码进 hostId 段,拼装后再验是马后炮
    try {
      remotePathStrict(remotePath);
    } catch (e) {
      return io.send(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
    root = remoteRootOf(hostId, remotePath);
    const st = await io.remoteStat(hostId, remotePath);
    if (!st.ok) return io.send(res, 400, { error: st.error }); // 连接失败等:归一化中文错误透传
    if (!st.isDirectory) return io.send(res, 400, { error: '远程路径不存在或不是目录' });
  } else if (extPath !== '') {
    let st: fs.Stats;
    try {
      st = fs.statSync(extPath);
    } catch {
      return io.send(res, 400, { error: 'path does not exist' });
    }
    if (!st.isDirectory()) return io.send(res, 400, { error: 'path is not a directory' });
    root = extPath;
  } else {
    if (name === '' || /[\\/:*?"<>|]/.test(name)) return io.send(res, 400, { error: 'invalid project name' });
    root = path.join(projectsRoot(), name);
    fs.mkdirSync(root, { recursive: true });
  }
  // 以下与本地分支共用(root 已按形态定形:本地=绝对路径,远程=ssh:// URI)——projectSlug 对远程
  // root 原样作折叠/摘要键(data-dir 单点裁定),幂等早退按 root 串全等比对,隐藏档摘除按 slug 同名
  const dataDir = path.join(projectsRoot(), projectSlug(root), 'data');
  const wsFile = path.join(dataDir, 'workspace.json');
  // 重新添加即原地加回(2026-10-23):注册命中即从隐藏档摘除——含既有档幂等早退路径,故置于此
  const hidden = readHiddenSlugs();
  if (hidden.delete(projectSlug(root))) writeHiddenSlugs(hidden);
  if (fs.existsSync(wsFile)) {
    try {
      const raw = JSON.parse(fs.readFileSync(wsFile, 'utf8')) as { root?: unknown };
      if (raw?.root === root) {
        io.afterCreate?.(root);
        return io.send(res, 200, { ok: true, root, slug: projectSlug(root) });
      }
    } catch {
      // 坏档:按新初始化覆写
    }
  }
  fs.mkdirSync(path.join(dataDir, 'sessions'), { recursive: true });
  fs.writeFileSync(wsFile, JSON.stringify({ root }, null, 2));
  io.afterCreate?.(root);
  io.send(res, 200, { ok: true, root, slug: projectSlug(root) });
}

/** 移除工作区隐藏档(2026-10-23 用户裁定:组头 ⋯→移除——仅摘出侧栏,数据/目录不动;
 *  重新「添加工作区」即原地加回,历史会话原样回来):userConfigDir/gui/workspace-hidden.json
 *  (slug 数组;机器级,与 pins/seen 同目录同分层口径) */
function workspaceHiddenFile(): string {
  return path.join(userConfigDir(), 'gui', 'workspace-hidden.json');
}

function writeHiddenSlugs(slugs: Set<string>): void {
  writeJsonAtomic(workspaceHiddenFile(), JSON.stringify([...slugs]));
}

/** 移除工作区:slug 入隐藏档(扫描过滤,盘上数据/目录不动)+ 清指向它的「上次打开」指针
 *  (治「手动删除/移除后刷新复活」——恢复现场不再按死指针重建目录) */
export async function handleWorkspaceHide(io: WorkspaceHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const slug = (parsed.body as { slug?: unknown } | null)?.slug;
  if (typeof slug !== 'string' || slug === '' || slug === '..' || /[\\/]/.test(slug)) return io.send(res, 400, { error: 'invalid slug' });
  const slugs = readHiddenSlugs();
  slugs.add(slug);
  writeHiddenSlugs(slugs);
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(projectsRoot(), slug, 'data', 'workspace.json'), 'utf8')) as { root?: unknown };
    if (typeof raw?.root === 'string' && raw.root.length > 0) {
      clearAppGuiStatePointer(raw.root);
      // 钉随隐藏工作区一并摘除：钉仍显示可点开,开钉即重写 lastRoot 令指针清理被旁路(复活病根走钉路径回流)
      removePinsByRoot(raw.root);
    }
  } catch {
    // 无档:无指针/钉可清
  }
  io.send(res, 200, { ok: true, slug });
}

export function handleWorkspaces(io: WorkspaceHandlerIo, res: http.ServerResponse): void {
  const rows: WorkspaceRow[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(projectsRoot(), { withFileTypes: true });
  } catch {
    // projects 根不存在/不可读：空注册表（合法态——从未建过会话）
    io.send(res, 200, rows);
    return;
  }
  const hidden = readHiddenSlugs(); // 循环外读一次（隐藏档不随枚举变更，N 工作区 N 次重读盘纯浪费）
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    if (hidden.has(ent.name)) continue; // 2026-10-23 移除工作区:隐藏档命中即不出列(数据保留,重新添加即回)
    const dataDir = path.join(projectsRoot(), ent.name, 'data');
    let st: fs.Stats;
    try {
      st = fs.statSync(dataDir);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    let root: string | undefined;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')) as { root?: unknown };
      if (typeof raw?.root === 'string' && raw.root.length > 0) root = raw.root;
    } catch {
      // 历史工作区无档/坏档 → slug-only（root undefined，前端不可 attach）
    }
    if (root === undefined && isDefaultWorkspaceSlug(ent.name)) {
      // G14.96 默认锚点历史档降级:slug 自证身份,root 回锚定路径(可 attach/可开回)——判定与路径走单点(D90)
      root = defaultScratchRootPath();
    }
    // G14.32:计数与列表同源(listSessions——side 辅助会话滤除),徽标不再虚高
    // G14.165 回退:注册表恒全量(欢迎页项目下拉要能选到刚建 0 会话的工作区);
    // 0 会话残渣的隐藏归 GUI 侧栏渲染层(sessionCount>0 门)
    const sessionCount = listSessions(dataDir).length;
    // Task 7 kind 透出（spec §3,GUI 侧栏远程组消费归 Task 11）:root 谓词推导——`ssh://` 形态=
    // remote(hostId 自 URI 拆解;hostName 查档案,缺档/已删主机留空串,行仍出列=降级可见);本地=
    // local;无档历史行(不可 attach)kind 缺省不参与形态分组。响应形状向后兼容(kind 等为新可选
    // 字段,旧 GUI 忽略)。坏形态 URI(手改档)hostId/hostName 留空不抛——行照出
    let kind: 'local' | 'remote' | undefined;
    let hostId: string | undefined;
    let hostName: string | undefined;
    if (root !== undefined && isRemoteRoot(root)) {
      kind = 'remote';
      try {
        const hid = parseRemoteRoot(root).hostId;
        hostId = hid;
        hostName = io.remoteHost?.(hid)?.name ?? '';
      } catch {
        // ssh:// 前缀但形态不合法(无 hostId 段):hostId/hostName 留空,行仍出列
      }
    } else if (root !== undefined) {
      kind = 'local';
    }
    // createdAt=注册目录创建时刻(birthtime;2026-10-31 用户裁定项目排序「创建时间」维度的数据面)
    rows.push({
      ...(root !== undefined ? { root } : {}),
      ...(kind !== undefined ? { kind } : {}),
      ...(hostId !== undefined ? { hostId } : {}),
      ...(hostName !== undefined ? { hostName } : {}),
      slug: ent.name,
      mtime: st.mtimeMs,
      sessionCount,
      createdAt: st.birthtimeMs,
    });
  }
  rows.sort((a, b) => b.mtime - a.mtime);
  io.send(res, 200, rows);
}

export function handleDirpicker(io: WorkspaceHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const abs = path.resolve(url.searchParams.get('path') ?? os.homedir());
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    io.send(res, 400, { error: `path does not exist: ${abs}` });
    return;
  }
  if (!st.isDirectory()) {
    io.send(res, 400, { error: `path is not a directory: ${abs}` });
    return;
  }
  let dirs: string[];
  try {
    dirs = fs
      .readdirSync(abs, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    io.send(res, 400, { error: `path is not readable: ${abs}` });
    return;
  }
  io.send(res, 200, { path: abs, parent: path.resolve(abs, '..'), dirs });
}
