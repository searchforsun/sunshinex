import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { urlOf } from './daemon-wire';
import { projectsRoot, projectSlug } from '../config/data-dir';
import { userConfigDir } from '../config/env';
import { clearAppGuiStatePointer, removePinsByRoot } from './app-state-handlers';
import { writeJsonAtomic } from '../catalog/io';
import { isDefaultWorkspaceSlug } from './session-lifecycle';
import { msg } from '../i18n';
import { readHiddenSlugs } from './workspace-registry';
import { groupById } from './sunx-groups';
import { listSessions, readSessionMeta } from '../session/journal';
import { isRemoteRoot, parseRemoteRoot, remotePathStrict, remoteRootOf } from '../config/root-scheme';
import type { WorkspaceRow } from './daemon';

/** 工作区面 HTTP 处理器（D31 批3 拆分自 daemon.ts 类）：locate（标记文件全盘定位）/create（注册+建
 *  目录+落 AGENTS.md）/workspaces 清单/dirpicker 目录浏览——io 两面（send/readJson）；盘符扫描与
 *  标记追踪为模块纯助手。行为零变化（daemon.test 为锚）。
 *  create 增 remote 分支（{remote:{hostId,path}}）——
 *  档案/enabled 门+严格路径校验+一次性通道 stat 后落 workspace.json root=`ssh://` URI,幂等/隐藏档
 *  摘除与本地分支共用现行代码路径(root 换 URI 串);workspaces 清单行透 kind/hostId/hostName。
 *  rename（POST /workspaces/rename {slug,name}）——workspace.json
 *  name 键置/摘,纯显示层（slug/root/路径/数据档全不动）;读-改-写保护既有字段（非整档重建）,
 *  空串=清除别名;成功经 io.afterRename 广播 config-changed('workspaces')全局帧（侧栏重拉）;
 *  workspaces 清单行透 name（与 root 同一读档点,不二次读盘）。
 *  最小面裁定:io 不透 pool/HostStore 本体,只开两根可选访问器(remoteHost/remoteStat,见接口注)——
 *  handler 侧不做连接管理,daemon 侧收口 ensure/release 配对;两面缺席=远程注册面未装配(400)。
 */

export interface WorkspaceHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  readJson(req: http.IncomingMessage, cap?: number): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  /** 创建/登记成功后的静默补全钩子（创建后加载缺口收口——daemon 侧挂项目 watcher
   *  + 广播 skills 帧；GUI 侧回源 rows/重置 skills 闸）。幂等登记路径同样触发（重新添加也该加载） */
  afterCreate?(root: string): void;
  /** 改名成功后的广播钩子：daemon 侧广播 config-changed('workspaces',
   *  global) 帧供侧栏重拉清单（afterCreate 同形态——仅成功写档路径触发，400/404 不广播） */
  afterRename?(): void;
  /** 远程主机档案查（Task 7）：hostId → {name, enabled}；缺档回 undefined。注册面的「档案+enabled」
   *  门与 workspaces 清单 hostName 查档共用本单访问器——不透 HostStore 本体（io 面收敛,daemon 持
   *  唯一实例）。缺席=远程注册面未装配 */
  remoteHost?(hostId: string): { name: string; enabled: boolean } | undefined;
  /** 远程一次性 stat（Task 7）：注册面校验远端路径在不在/是不是目录。daemon 侧实现收口
   *  pool.ensure/release 配对（一次性短暂 stat,stat 后即还;失败以 {ok:false,error:中文} 回——
   *  HTTP 400 透传归一化文案）。缺席=远程注册面未装配 */
  remoteStat?(hostId: string, p: string): Promise<{ ok: true; isDirectory: boolean } | { ok: false; error: string }>;
  /** 通道配置投影（/workspace/refs 数据源之一）：channelRoots 回全部通道
   *  配置的 {id,name,platform,root(root==='auto' 折 undefined)};daemon 侧 loadChannels() 单点。
   *  缺席=引用面通道段恒空（旧桩降级） */
  channelRoots?(): Array<{ id: string; name: string; platform: string; root?: string }>;
  /** 工作区域是否有运行中会话(/workspaces 行 running 蓝点数据源):daemon 侧按在座会话 dataDir 归域 */
  hasRunningSession?(dataDir: string): boolean;
}

/** POST /workspace/locate {token, roots?}(G14.69 原生选择定位):浏览器 File System Access
 *  只回目录名不回路径——GUI 在用户所选目录写一枚标记文件,daemon 从各盘根 BFS 找同名标记文件,
 *  所在目录即所选文件夹绝对路径。roots 覆写供测试/加速;超时/未找到回 path:null(GUI 回退自建浏览) */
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

/** POST /workspace/create {name}|{path}(G10-C11):原生文件选择器确认后自动建项目。
 *  name=浏览器态(showDirectoryPicker 只回名字):projectsRoot 下建 <name>/ 并初始化
 *  data/sessions + data/workspace.json{root:<name> 目录};path=桌面壳态:注册该既有目录为
 *  项目根(workspace.json 落 projectsRoot/<basename>/data)。同名/同根幂等返回既有行 */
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
    if (hostId === '' || remotePath === '') return io.send(res, 400, { error: msg('workspace.register.missingArgs') });
    if (io.remoteHost === undefined || io.remoteStat === undefined) {
      return io.send(res, 400, { error: msg('workspace.register.notAssembled') });
    }
    const host = io.remoteHost(hostId);
    if (host === undefined) return io.send(res, 400, { error: msg('workspace.register.hostNotFound', { hostId }) });
    if (!host.enabled) return io.send(res, 400, { error: msg('workspace.register.hostDisabled', { name: host.name }) });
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
    if (!st.isDirectory) return io.send(res, 400, { error: msg('workspace.register.pathNotFound') });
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
  const hidden = readHiddenSlugs();
  if (fs.existsSync(wsFile)) {
    // 重新添加即原地加回:既有档(幂等早退/重添加既有目录)→ 从隐藏档摘除——
    // 移除项目不影响项目选择下拉框,再次添加可显示当前项目会话数据
    try {
      const raw = JSON.parse(fs.readFileSync(wsFile, 'utf8')) as { root?: unknown };
      if (raw?.root === root) {
        if (hidden.delete(projectSlug(root))) writeHiddenSlugs(hidden);
        io.afterCreate?.(root);
        return io.send(res, 200, { ok: true, root, slug: projectSlug(root) });
      }
    } catch {
      // 坏档:按新初始化覆写
    }
  }
  // 新注册臂(注册不自动进项目分组,首个会话落座才出组):
  // 注册即入隐藏档(侧栏项目组不出现;/workspaces 清单与项目选择下拉照常可见),
  // 首会话落座(/session/new 摘除臂)才出组
  if (hidden.add(projectSlug(root))) writeHiddenSlugs(hidden);
  fs.mkdirSync(path.join(dataDir, 'sessions'), { recursive: true });
  fs.writeFileSync(wsFile, JSON.stringify({ root }, null, 2));
  io.afterCreate?.(root);
  io.send(res, 200, { ok: true, root, slug: projectSlug(root) });
}

/** 移除工作区隐藏档(userConfigDir/gui/workspace-hidden.json;session 首会话摘除臂同源消费) */
export function workspaceHiddenFile(): string {
  return path.join(userConfigDir(), 'gui', 'workspace-hidden.json');
}

function writeHiddenSlugs(slugs: Set<string>): void {
  writeJsonAtomic(workspaceHiddenFile(), JSON.stringify([...slugs]));
}

/** workspace.json 注册档 root 读取单点（daemon attachById/工作区面共用）：档缺失/解析失败/
 *  root 非法一律 undefined——兜底语义（默认锚点/404/无指针可清）归调用方裁决，本函数不兜底 */
export function readWorkspaceRoot(dataDir: string): string | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')) as { root?: unknown };
    return typeof raw?.root === 'string' && raw.root.length > 0 ? raw.root : undefined;
  } catch {
    return undefined;
  }
}

/** 移除工作区:slug 入隐藏档(扫描过滤,盘上数据/目录不动)+ 清指向它的「上次打开」指针
 *  (治「手动删除/移除后刷新复活」——恢复现场不再按死指针重建目录)。移除弹窗二选:
 *  deleteSessions=true 连带清该工作区全部会话档(data/sessions 递归删——项目会话
 *  数据=daemon 本地 data-dir 单点,远程工作区同样落本机注册目录),仅移除臂(缺省)数据原样。 */
export async function handleWorkspaceHide(io: WorkspaceHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { slug?: unknown; deleteSessions?: unknown } | null;
  const slug = body?.slug;
  if (typeof slug !== 'string' || slug === '' || slug === '..' || /[\\/]/.test(slug)) return io.send(res, 400, { error: 'invalid slug' });
  const slugs = readHiddenSlugs();
  slugs.add(slug);
  writeHiddenSlugs(slugs);
  let root: string | undefined;
  root = readWorkspaceRoot(path.join(projectsRoot(), slug, 'data'));
  if (root !== undefined) {
    clearAppGuiStatePointer(root);
    // 钉随隐藏工作区一并摘除：钉仍显示可点开,开钉即重写 lastRoot 令指针清理被旁路(复活病根走钉路径回流)
    removePinsByRoot(root);
  }
  if (body?.deleteSessions === true) {
    // 会话数据真删(deleteSessions 臂):data/sessions 递归清;目录缺场幂等
    try {
      fs.rmSync(path.join(projectsRoot(), slug, 'data', 'sessions'), { recursive: true, force: true });
    } catch {
      // 删档竞态(文件占用等):移除照旧生效,残留会话档由「重新添加可见」语义兜底,不阻断
    }
  }
  io.send(res, 200, { ok: true, slug, ...(root !== undefined ? { root } : {}) });
}

/** POST /workspace/delete {slug}（语义收紧「项目删除=删除这个项目的
 *  下拉选项;其绑定的 [项目][通道][SUNX] 才是会话数据承载,需要先将这些承载删除或者更换绑定
 *  (通道可更换)」）:显式删除工作区项目=整删本项目在本机 projects 根下的持久化夹
 *  （projectsRoot/<slug>：注册档 workspace.json、sessions、memory、tasks、gui/tui 私有态全量）
 *  + 清隐藏档/指针/钉——左侧项目菜单、选择器与项目数据一并消失，且不再可「重新添加找回会话」。
 *  守卫:承载未清即 409(会话在场/通道仍指向该项目,GUI 弹窗已阻断,服务端再拦一道)；成功返回
 *  ok。用户项目源文件夹(工作区 root 本体)绝不触碰——只删应用持久化数据夹。 */
export async function handleWorkspaceDelete(io: WorkspaceHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { slug?: unknown } | null;
  const slug = body?.slug;
  if (typeof slug !== 'string' || slug === '' || slug === '..' || /[\\/]/.test(slug)) return io.send(res, 400, { error: 'invalid slug' });
  const slugDir = path.join(projectsRoot(), slug);
  const dataDir = path.join(slugDir, 'data');
  let root: string | undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')) as { root?: unknown };
    if (typeof raw?.root === 'string' && raw.root.length > 0) root = raw.root;
  } catch {
    return io.send(res, 404, { error: msg('workspace.error.notFound', { slug }) });
  }
  const sessionRows = listSessions(dataDir);
  if (sessionRows.length > 0) {
    return io.send(res, 409, { error: msg('workspace.delete.blockedSessions', { count: sessionRows.length }), sessions: sessionRows.length });
  }
  const bound = (io.channelRoots?.() ?? []).filter((c) => c.root !== undefined && c.root === root);
  if (bound.length > 0) {
    const boundNames = bound.map((c) => c.name).join('、'); // 分隔符属功能性标点（§14 豁免），提出调用体避免绊线误报
    return io.send(res, 409, { error: msg('workspace.delete.blockedChannels', { names: boundNames }), channels: bound.map((c) => c.name) });
  }
  if (root !== undefined) {
    clearAppGuiStatePointer(root);
    removePinsByRoot(root);
  }
  try {
    fs.rmSync(slugDir, { recursive: true, force: true });
  } catch (e) {
    return io.send(res, 500, { error: msg('workspace.delete.dataFailed', { reason: e instanceof Error ? e.message : String(e) }) });
  }
  const hidden = readHiddenSlugs();
  if (hidden.delete(slug)) writeHiddenSlugs(hidden);
  io.send(res, 200, { ok: true, slug });
}

/** GET /workspace/refs?slug=（删除项目弹窗引用面——提示相关的 sunx 和通道名称,
 *  否则阻断):sessions=该项目全部会话行(count+标题,firstUser 摘要),channels=配置
 *  工作区指向该 root 的通道名(name+platform,sunx/普通通道同字段)。无档 404;channelRoots
 *  缺席(旧 io 桩)=通道段恒空。 */
export function handleWorkspaceRefs(io: WorkspaceHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const slug = urlOf(req).searchParams.get('slug') ?? '';
  if (slug === '' || slug === '..' || /[\\/]/.test(slug)) return io.send(res, 400, { error: 'invalid slug' });
  let root: string | undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(projectsRoot(), slug, 'data', 'workspace.json'), 'utf8')) as { root?: unknown };
    if (typeof raw?.root === 'string' && raw.root.length > 0) root = raw.root;
  } catch {
    return io.send(res, 404, { error: msg('workspace.error.notFound', { slug }) });
  }
  const dataDir = path.join(projectsRoot(), slug, 'data');
  const metas = listSessions(dataDir);
  // 会话行(副标题=对应的项目名称/sunx 群聊名称/通道名称,前置对应图标区分;会话名称取最新):
  // 标题=meta.title(改名/最新)优先回落首条摘要;
  // parent=承载实名(sunx=群聊名[groupId 反查]/通道=配置名[channel id 反查]/项目=本项目名),
  // platform 随行供 GUI 前置平台图标。截前 20 条防超长项目撑爆弹窗
  const wsName = (() => {
    try {
      const rawW = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')) as { name?: unknown; root?: unknown };
      const nm = typeof rawW?.name === 'string' ? rawW.name.trim() : '';
      if (nm !== '') return nm;
      // 无别名(slug 是内部折叠键用户对不上号,须回落可读名)
      // → 回 root 尾段(远端拆 path 尾段,本地取路径尾段)
      const rt = typeof rawW?.root === 'string' ? rawW.root : '';
      if (isRemoteRoot(rt)) {
        try {
          const p = parseRemoteRoot(rt).path.replace(/\/+$/, '');
          const base = p.slice(p.lastIndexOf('/') + 1);
          if (base !== '') return base;
        } catch {
          // 畸形 URI:回 slug
        }
      } else if (rt !== '') {
        const base = path.basename(rt.replace(/[\\/]+$/, ''));
        if (base !== '') return base;
      }
      return slug;
    } catch {
      return slug;
    }
  })();
  const channelCfgs = io.channelRoots?.() ?? [];
  const items = metas.slice(0, 20).map((m) => {
    const meta = readSessionMeta(dataDir, m.id);
    const title = (meta.title ?? m.firstUser ?? '').trim() || '未命名会话';
    if (meta.channel !== undefined && meta.channel !== '') {
      const cfg = channelCfgs.find((c) => c.id === meta.channel);
      return { title, kind: 'channel', parent: cfg?.name ?? meta.channel, platform: cfg?.platform ?? '' };
    }
    if (meta.kind === 'sunx') {
      const g = groupById(meta.groupId ?? '');
      return { title, kind: 'sunx', parent: g?.name ?? (meta.groupId ?? 'Sunx'), platform: '' };
    }
    return { title, kind: 'project', parent: wsName, platform: '' };
  });
  const channels = (io.channelRoots?.() ?? [])
    .filter((c) => c.root !== undefined && c.root === root)
    .map((c) => ({ name: c.name, platform: c.platform }));
  io.send(res, 200, { slug, root: root ?? '', sessions: { count: metas.length, items }, channels });
}

/** 项目显示名别名长度上限（项目选择器 rename 面）：纯显示层别名，超长即拒——
 *  GUI 输入框同上限对齐；60 字符按 Unicode 码点计（length 即码点数，代理对个别计入上限内） */
const WORKSPACE_NAME_MAX = 60;

/** 别名非法控制符（C0 + C1 + DEL）：换行/制表/不可见控制位都拒——显示名进侧栏单行渲染 */
const WORKSPACE_NAME_CTRL = /[\u0000-\u001F\u007F-\u009F]/;

/** POST /workspaces/rename {slug, name}（项目显示名别名面，纯显示层）：workspace.json
 *  name 键置/摘——slug/root/路径/数据档全不动。slug 校验同 handleWorkspaceHide 口径（非空/无路径
 *  分隔/拒 '..'）；name 字符串 trim：空串=清除别名（显示回退 basename，由 GUI 兜底），超长（>60
 *  码点）/含控制符 400 中文；读-改-写 **保护既有字段**（除 root 外未来可能有别的键——非整档重建，
 *  root 原样保留）；同名重复提交幂等 ok；成功经 io.afterRename 广播（侧栏重拉）。无档/坏档/无
 *  root 键 404（无可改名对象，与 hide 的「无档静默」不同——rename 必须点名到档） */
export async function handleWorkspaceRename(io: WorkspaceHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = parsed.body as { slug?: unknown; name?: unknown } | null;
  const slug = body?.slug;
  if (typeof slug !== 'string' || slug === '' || slug === '..' || /[\\/]/.test(slug)) return io.send(res, 400, { error: 'invalid slug' });
  const rawName = body?.name;
  if (typeof rawName !== 'string') return io.send(res, 400, { error: msg('workspace.displayName.notString') });
  const name = rawName.trim();
  if (name !== '') {
    if (name.length > WORKSPACE_NAME_MAX) return io.send(res, 400, { error: msg('workspace.displayName.tooLong', { max: WORKSPACE_NAME_MAX }) });
    if (WORKSPACE_NAME_CTRL.test(name)) return io.send(res, 400, { error: msg('workspace.displayName.controlChars') });
  }
  const wsFile = path.join(projectsRoot(), slug, 'data', 'workspace.json');
  let raw: Record<string, unknown>;
  try {
    const parsedJson: unknown = JSON.parse(fs.readFileSync(wsFile, 'utf8'));
    if (parsedJson === null || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) throw new Error('not an object');
    raw = parsedJson as Record<string, unknown>;
    if (typeof raw.root !== 'string' || raw.root.length === 0) throw new Error('no root');
  } catch {
    return io.send(res, 404, { error: msg('workspace.error.notFound', { slug }) });
  }
  // 读-改-写：spread 保既有键（未来扩展字段不丢），root 原样；name 置/摘（空串=摘键，档面不留空壳）
  const next: Record<string, unknown> = { ...raw };
  if (name !== '') next.name = name;
  else delete next.name;
  try {
    fs.writeFileSync(wsFile, JSON.stringify(next, null, 2));
  } catch (e) {
    return io.send(res, 500, { error: msg('workspace.registry.writeFailed', { reason: e instanceof Error ? e.message : String(e) }) });
  }
  io.afterRename?.();
  io.send(res, 200, { ok: true, slug, name });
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
    // 隐藏行不再服务端滤除,
    // 行带 hidden:true 透出——侧栏项目组渲染层滤除(项目组=会话>0 且未移除),下拉/选择器照常可见
    const isHidden = hidden.has(ent.name);
    const dataDir = path.join(projectsRoot(), ent.name, 'data');
    let st: fs.Stats;
    try {
      st = fs.statSync(dataDir);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    let root: string | undefined;
    let name: string | undefined;
    try {
      // name 别名与 root 同一读档点取出（不二次读盘）；空串视为
      // 无别名（rename 清除后档面不留键,手改空串同样降级不透出）
      const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')) as { root?: unknown; name?: unknown };
      if (typeof raw?.root === 'string' && raw.root.length > 0) root = raw.root;
      if (typeof raw?.name === 'string' && raw.name.length > 0) name = raw.name;
    } catch {
      // 历史工作区无档/坏档 → slug-only（root undefined，前端不可 attach）
    }
    // G14.32:计数与列表同源(listSessions——side 辅助会话滤除),徽标不再虚高
    // G14.165 回退:注册表恒全量(欢迎页项目下拉要能选到刚建 0 会话的工作区);
    // 0 会话残渣的隐藏归 GUI 侧栏渲染层(sessionCount>0 门)
    const sessionCount = listSessions(dataDir).length;
    // Task 7 kind 透出（spec §3,GUI 侧栏远程组消费归 Task 11）:root 谓词推导——`ssh://` 形态=
    // remote(hostId 自 URI 拆解;hostName 查档案,缺档/已删主机留空串,行仍出列=降级可见);本地=
    // local;无档历史行(不可 attach)kind 缺省不参与形态分组。坏形态 URI(手改档)hostId/hostName
    // 留空不抛——行照出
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
    // 默认锚点工作区只读标记(2026-12-18 统一收敛):root 末段走 isDefaultWorkspaceSlug 单点;
    // 每行恒显式布尔(默认锚 true/普通行 false)——GUI 默认工作区判定只读本字段,不再各面自拼 basename
    const isDefault = root !== undefined && isDefaultWorkspaceSlug(path.basename(root.replace(/[\\/]+$/, '')));
    const running = io.hasRunningSession?.(dataDir) === true;
    // createdAt=注册目录创建时刻(birthtime;项目排序「创建时间」维度的数据面)
    rows.push({
      ...(root !== undefined ? { root } : {}),
      ...(kind !== undefined ? { kind } : {}),
      ...(hostId !== undefined ? { hostId } : {}),
      ...(hostName !== undefined ? { hostName } : {}),
      isDefault,
      // 显示名别名（可选字段，缺省=无别名）
      ...(name !== undefined ? { name } : {}),
      slug: ent.name,
      mtime: st.mtimeMs,
      sessionCount,
      createdAt: st.birthtimeMs,
      ...(isHidden ? { hidden: true } : {}),
      ...(running ? { running: true } : {}),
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
