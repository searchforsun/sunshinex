/**
 * /remote HTTP 运维面(Task 10,spec 2026-11-24 远程工作区 SSH §4「连接层 HTTP 面」/§8):
 * 远程主机 CRUD(GET/POST /remote/hosts、PATCH/DELETE /remote/hosts/:id)+ 连接测试
 * (POST :id/test)+ 远程目录浏览(GET /remote/dirpicker)——GUI Task 11-13 的数据源单点。
 * handler 薄层(经 io 取 HostStore 单例与池结构面),daemon 侧 routes 表薄委托。
 * 裁定(控制器 2026-12-05 派发补充逐条):
 * - **test 面引用计数硬约束**:已 ready 只探状态不拆线——复用 channelIfReady,零 ensure/release、
 *   零通道调用(60s 闲置窗会把 channelIfReady 持有中会话的连接原地拆掉);未连才 ensure+立即
 *   release(此刻无会话持有场景,引用归零闲置窗到期自然收线)。归一化错误(normalizeSSHConnectError,
 *   pool 内)400 透出。
 * - **凭据不出户**:GET/PATCH 响应一律 hasPassphrase/hasPassword 布尔投影,内联 password/
 *   keyPassphrase 原值永不回传(HostStore 档 0600 落盘同源裁定);PATCH 缺省不动凭据字段,
 *   显式传空串=清除语义。
 * - **DELETE**:referencingWorkspaces 命中 409「仍有工作区引用」;放行后 store.remove +
 *   pool.discard 立即收线(不等 60s 闲置窗)。POST/PATCH 重名(name 唯一键)409。
 * - **dirpicker**:响应形状复用本地 DirPickerResp{path,parent,dirs}(dirs=裸名码点序,与本地
 *   handleDirpicker 逐字段同);parent=posixDirname 手拆(remote-route 单点,§3 禁本地 path API);
 *   目录过滤逐项 sftpStat(T9 tree 面同款——通道 readdir 只回名册无类型);path 缺省 '/';取通道
 *   ensure/release 配对(remoteStatFor 同构;缺 ensure 的假池回 channelIfReady 同步兜底)。
 * - **变更广播**:POST/PATCH/DELETE 成功经 io.broadcast 出 config-changed remote-hosts 帧
 *   (schedules/channels 直发先例,GUI 重拉;remote-hosts.json 不入 watcher 映射,外部直改无帧——
 *   与 schedules.json 同口径,daemon 写是唯一变更源)。
 * - **面未装配**:hosts=undefined(daemon 假池且未注档案)恒 400 明示——不静默空表。
 */
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { urlOf } from '../daemon-wire';
import { projectsRoot } from '../../config/data-dir';
import { isRemoteRoot, parseRemoteRoot, remotePathStrict } from '../../config/root-scheme';
import { posixDirname, remoteJoin } from '../remote-route';
import type { HostStore, RemoteHost } from './host-store';
import type { PoolEntryPhase, RemoteTestStage } from './connection-pool';
import type { RemoteChannel } from '../../types';
import type { RemoteBackendPool } from './backend-factory';

/** HTTP 触点(daemon 单点注入,send/readJson 沿现行 handler 惯例;schedules/channels 同模式)。 */
export interface RemoteHostsHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  readJson(req: http.IncomingMessage, cap?: number): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  /** 主机档案单例(T7 硬约束:daemon remoteHosts 注入,禁另建);undefined=面未装配(400 明示) */
  hosts: HostStore | undefined;
  /** 连接池结构面(真池 ConnectionPool;测试假池)。ensure/release/discard/stateOf 可选缺席降级 */
  pool: RemoteBackendPool;
  /** 变更广播钩子(POST/PATCH/DELETE 成功后 config-changed remote-hosts 帧;daemon 单点) */
  broadcast?(): void;
}

/** GUI 投影行(Task 11 connection-types RemoteHost 消费形状;2026-12-07 用户裁定「ssh密码是可
 *  以回显的」——凭据明文随投影带出供编辑表单回显,推翻旧「凭据不出户」:单机自有工具,档案
 *  本就 0600 落本机盘)。 */
export interface RemoteHostView {
  id: string;
  name: string;
  host: string;
  port?: number;
  auth: 'agent' | 'key' | 'password';
  keyPath?: string;
  enabled: boolean;
  hasPassphrase: boolean;
  hasPassword: boolean;
  /** 明文凭据回显(编辑表单预填;空=未设) */
  password?: string;
  keyPassphrase?: string;
  state: PoolEntryPhase;
  lastError?: string;
  /** 远端系统描述(test 面探测回填,头注;缺省=未探测) */
  os?: string;
  /** 最近一次连接/初始化的阶段台账(2026-12-08 用户裁定「点击测试连接有一个过程显示各个
   *  阶段测试结果,从上到下」;pool stateOf 透出,缺省=未试/无记录) */
  stages?: RemoteTestStage[];
}

/** 面未装配文案(daemon 假池且未注档案;T6「假池不读档案」语义的 HTTP 面)。 */
const UNASSEMBLED = '远程主机面未装配:当前守护进程未启用远程主机档案';

/** 档案 → GUI 投影行:stateOf 缺席(假池)按 idle;lastError=池最近错误(spec §4「列表带 state+最近错误」)。 */
function hostView(h: RemoteHost, pool: RemoteBackendPool): RemoteHostView {
  const st = pool.stateOf?.(h.id);
  return {
    id: h.id,
    name: h.name,
    host: h.host,
    ...(h.port !== undefined ? { port: h.port } : {}),
    auth: h.auth,
    ...(h.keyPath !== undefined && h.keyPath !== '' ? { keyPath: h.keyPath } : {}),
    enabled: h.enabled,
    hasPassphrase: typeof h.keyPassphrase === 'string' && h.keyPassphrase !== '',
    hasPassword: typeof h.password === 'string' && h.password !== '',
    ...(typeof h.password === 'string' && h.password !== '' ? { password: h.password } : {}),
    ...(typeof h.keyPassphrase === 'string' && h.keyPassphrase !== '' ? { keyPassphrase: h.keyPassphrase } : {}),
    state: st?.state ?? 'idle',
    ...(st?.error !== undefined && st.error !== '' ? { lastError: st.error } : {}),
    ...(st?.stages !== undefined && st.stages.length > 0 ? { stages: st.stages } : {}),
    ...(h.os !== undefined && h.os !== '' ? { os: h.os } : {}),
  };
}

/**
 * POST(全量)/PATCH(部分)公共字段校验:值在场才验,文案恒中文。宽松口径对齐 host-store
 * isValidHost(id/name/host 非空 + auth 三值)+ port 1-65535;keyPath/keyPassphrase/password
 * 只验 string 类型(空串=清除语义,见头注)——keyPath 缺失等业务矛盾在连接期归一化报错
 * (connectConfig「auth=key 但 keyPath 缺失」),不在这里替用户猜。
 */
function hostFieldError(body: Record<string, unknown>, partial: boolean): string | null {
  if ((!partial || body.name !== undefined) && (typeof body.name !== 'string' || body.name.trim() === '')) {
    return '主机名称(name)必填且为非空字符串';
  }
  if ((!partial || body.host !== undefined) && (typeof body.host !== 'string' || body.host.trim() === '')) {
    return '连接目标(host)必填且为非空字符串(形态 user@hostname 或 ~/.ssh/config 别名)';
  }
  if ((!partial || body.auth !== undefined) && body.auth !== 'agent' && body.auth !== 'key' && body.auth !== 'password') {
    return '凭据形态(auth)必须为 agent/key/password 之一';
  }
  if (body.port !== undefined && (typeof body.port !== 'number' || !Number.isInteger(body.port) || body.port < 1 || body.port > 65535)) {
    return '端口(port)必须为 1-65535 的整数';
  }
  for (const k of ['keyPath', 'keyPassphrase', 'password'] as const) {
    if (body[k] !== undefined && typeof body[k] !== 'string') return `${k} 必须为字符串(空串=清除该凭据)`;
  }
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    return 'enabled 必须为布尔';
  }
  return null;
}

/** GET /remote/hosts:档案全列 + 池状态投影(凭据不出户)。 */
export function handleHostsList(io: RemoteHostsHandlerIo, res: http.ServerResponse): void {
  if (io.hosts === undefined) return io.send(res, 400, { error: UNASSEMBLED });
  io.send(res, 200, { hosts: io.hosts.list().map((h) => hostView(h, io.pool)) });
}

/** POST /remote/hosts:形状校验 → 重名 409 → add(id 由 store 生成)→ broadcast → 200 带投影行。 */
export async function handleHostsCreate(io: RemoteHostsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (io.hosts === undefined) return io.send(res, 400, { error: UNASSEMBLED });
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = (parsed.body ?? {}) as Record<string, unknown>;
  const err = hostFieldError(body, false);
  if (err !== null) return io.send(res, 400, { error: err });
  const name = (body.name as string).trim();
  if (io.hosts.list().some((h) => h.name === name)) {
    return io.send(res, 409, { error: `同名主机档案已存在:${name}` });
  }
  const made = io.hosts.add({
    name,
    host: (body.host as string).trim(),
    ...(typeof body.port === 'number' ? { port: body.port } : {}),
    auth: body.auth as RemoteHost['auth'],
    ...(typeof body.keyPath === 'string' && body.keyPath !== '' ? { keyPath: body.keyPath } : {}),
    ...(typeof body.keyPassphrase === 'string' && body.keyPassphrase !== '' ? { keyPassphrase: body.keyPassphrase } : {}),
    ...(typeof body.password === 'string' && body.password !== '' ? { password: body.password } : {}),
    enabled: body.enabled !== false,
  });
  io.broadcast?.();
  io.send(res, 200, { ok: true, host: hostView(made, io.pool) });
}

/** PATCH /remote/hosts/:id:部分更新(partial patch,缺省不动;空串凭据=清除)→ 重名 409
 *  (对其他档案)→ broadcast → 200 带投影行;未知 id 404。 */
export async function handleHostsUpdate(io: RemoteHostsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  if (io.hosts === undefined) return io.send(res, 400, { error: UNASSEMBLED });
  const parsed = await io.readJson(req);
  if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
  const body = (parsed.body ?? {}) as Record<string, unknown>;
  const hasField = ['name', 'host', 'port', 'auth', 'keyPath', 'keyPassphrase', 'password', 'enabled'].some((k) => body[k] !== undefined);
  if (!hasField) {
    return io.send(res, 400, { error: 'PATCH 需要至少一个可更新字段(name/host/port/auth/keyPath/keyPassphrase/password/enabled)' });
  }
  const err = hostFieldError(body, true);
  if (err !== null) return io.send(res, 400, { error: err });
  if (io.hosts.get(id) === undefined) return io.send(res, 404, { error: `远程主机档案不存在:${id}` });
  const name = typeof body.name === 'string' ? body.name.trim() : undefined;
  if (name !== undefined && io.hosts.list().some((h) => h.name === name && h.id !== id)) {
    return io.send(res, 409, { error: `同名主机档案已存在:${name}` });
  }
  const updated = io.hosts.update(id, {
    ...(name !== undefined ? { name } : {}),
    ...(typeof body.host === 'string' ? { host: body.host.trim() } : {}),
    ...(typeof body.port === 'number' ? { port: body.port } : {}),
    ...(body.auth !== undefined ? { auth: body.auth as RemoteHost['auth'] } : {}),
    ...(typeof body.keyPath === 'string' ? { keyPath: body.keyPath } : {}),
    ...(typeof body.keyPassphrase === 'string' ? { keyPassphrase: body.keyPassphrase } : {}),
    ...(typeof body.password === 'string' ? { password: body.password } : {}),
    ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
  });
  if (updated === undefined) return io.send(res, 404, { error: `远程主机档案不存在:${id}` }); // get/update 窄竞态防御
  io.broadcast?.();
  io.send(res, 200, { ok: true, host: hostView(updated, io.pool) });
}

/** DELETE /remote/hosts/:id:referencingWorkspaces 命中 409(「仍有工作区引用」+refs=关联项目
 *  名名单[别名优先回 slug],2026-12-08 用户裁定「删除主机弹窗显示项目名称,否则阻断」)→ remove +
 *  pool.discard 立即收线(不等闲置窗)→ broadcast → 200;未知 id 404。 */
export function handleHostsDelete(io: RemoteHostsHandlerIo, res: http.ServerResponse, id: string): void {
  if (io.hosts === undefined) return io.send(res, 400, { error: UNASSEMBLED });
  if (io.hosts.get(id) === undefined) return io.send(res, 404, { error: `远程主机档案不存在:${id}` });
  const refs = io.hosts.referencingWorkspaces(id);
  if (refs.length > 0) {
    // 引用名解析(2026-12-08 用户裁定「显示成名称,不然用户怎么找」):别名优先;无别名回 root
    // 尾段(remote=远端路径尾段,本地=路径尾段)——slug 是内部折叠键,用户对不上号
    const refNames = refs.map((slug) => {
      let alias = '';
      let root: string | undefined;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(projectsRoot(), slug, 'data', 'workspace.json'), 'utf8')) as { name?: unknown; root?: unknown };
        if (typeof raw?.name === 'string') alias = raw.name.trim();
        if (typeof raw?.root === 'string' && raw.root.length > 0) root = raw.root;
      } catch {
        // 无档:回 slug
      }
      if (alias !== '') return alias;
      if (root !== undefined) {
        if (isRemoteRoot(root)) {
          try {
            const p = parseRemoteRoot(root).path.replace(/\/+$/, '');
            const base = p.slice(p.lastIndexOf('/') + 1);
            if (base !== '') return base;
          } catch {
            // 畸形 URI:回 slug
          }
        } else {
          const base = path.basename(root.replace(/[\\/]+$/, ''));
          if (base !== '') return base;
        }
      }
      return slug;
    });
    return io.send(res, 409, { error: `仍有工作区引用该主机:${refNames.join('、')}。请先移除或切换这些项目的工作区,再删除主机`, refs: refNames });
  }
  io.hosts.remove(id);
  io.pool.discard?.(id); // 档案已删,连接面随档案终结(假池无 discard 静默跳过)
  io.broadcast?.();
  io.send(res, 200, { ok: true });
}

/**
 * POST /remote/hosts/:id/test——连接测试(test 面引用计数硬约束,头注裁定逐字):
 * 已 ready 只探状态不拆线(channelIfReady 命中即 200,零 ensure/release/零通道调用);未连才
 * ensure+立即 release(引用归零,闲置窗到期自然收线;release 前**顺路探测远端系统描述**
 * `uname -sr` 回填档案 os 字段——2026-12-07 用户裁定主机卡片展示系统版本,失败静默不挡结论)。
 * 归一化错误(pool 内 normalizeSSHConnectError)400 透出。os 回填时广播 remote-hosts 帧(GUI 刷新)。
 */
export async function handleHostsTest(io: RemoteHostsHandlerIo, res: http.ServerResponse, id: string): Promise<void> {
  if (io.hosts === undefined) return io.send(res, 400, { error: UNASSEMBLED });
  if (io.hosts.get(id) === undefined) return io.send(res, 404, { error: `远程主机档案不存在:${id}` });
  if (io.pool.channelIfReady(id) !== undefined) {
    // 快路径(已连接在座):重置台账为单条结论+广播(2026-12-08 用户裁定「点击测试连接没有
    // 反应」——在座臂也要有本轮反馈,GUI 阶段行即时刷新)
    io.pool.noteStages?.(id, 'ok', '已连接,连接正常');
    return io.send(res, 200, { ok: true, state: 'ready' as const });
  }
  if (io.pool.ensure === undefined) {
    return io.send(res, 400, { ok: false, error: `远程主机未连接(${id}):当前连接池不支持按需连接` });
  }
  try {
    // 阶段事件镜像回调:每阶段推 remote-hosts 广播帧(GUI 卡片逐行流式渲染测试过程,
    // 2026-12-08 用户裁定「点击测试连接有一个过程显示各个阶段测试结果,从上到下显示」)
    const ch = await io.pool.ensure(id, { onStage: () => io.broadcast?.() });
    const os = await probeRemoteOs(ch);
    if (os !== undefined && io.hosts.get(id)?.os !== os) {
      io.hosts.update(id, { os });
      io.broadcast?.();
    }
    io.pool.release?.(id);
    io.send(res, 200, { ok: true, state: 'ready' as const });
  } catch (e) {
    io.send(res, 400, { ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

/** 远端系统描述探测(2026-12-08 用户裁定「系统识别不到是 ubuntu 版本吗」:发行版名优先——
 *  /etc/os-release 的 PRETTY_NAME(Ubuntu 26.04.1 LTS 等),读不到回落 uname -sr 内核串;
 *  5s 超时;stdout 首行折叠空白截 80 码元;任何失败=undefined(展示面缺省不显——探测是顺路
 *  增强,不是测试结论的一部分)。 */
async function probeRemoteOs(ch: RemoteChannel): Promise<string | undefined> {
  try {
    const { execId } = await ch.execStart({
      cmd: `bash -lc 'p=""; . /etc/os-release 2>/dev/null && [ -n "$PRETTY_NAME" ] && p="$PRETTY_NAME"; [ -z "$p" ] && p="$(uname -sr)"; printf "%s" "$p"'`,
      cwd: '/',
      timeoutMs: 5000,
    });
    let out = '';
    const r = await ch.execWait(execId, (stream, chunk) => {
      if (stream === 'stdout') out += chunk;
    });
    if (r.exitCode !== 0) return undefined;
    const line = out.replace(/\s+/g, ' ').trim();
    return line === '' ? undefined : line.slice(0, 80);
  } catch {
    return undefined;
  }
}

/**
 * GET /remote/dirpicker?host=&path=——远程目录浏览(远程目录选择弹窗数据源,GUI Task 12)。
 * path 缺省 '/'(远端根,确定形态的最低起点;~ 不展开同注册面裁定)。取通道 ensure/release 配对
 * (remoteStatFor 同构;缺 ensure 的假池回 channelIfReady 同步兜底,与 T7 一致)。目录过滤逐项
 * sftpStat(T9 tree 面同款),响应 {path,parent,dirs} 与本地 handleDirpicker 逐字段同(dirs=裸名
 * 码点序);readdir 失败(缺路径等)400 归一化文案透出。
 */
export async function handleRemoteDirpicker(io: RemoteHostsHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (io.hosts === undefined) return io.send(res, 400, { error: UNASSEMBLED });
  const q = urlOf(req).searchParams;
  const hostId = q.get('host') ?? '';
  if (hostId === '') return io.send(res, 400, { error: 'host query param required' });
  let p: string;
  try {
    // 严格形态门(绝对路径/tilde 不展开,root-scheme 中文文案)→ POSIX 归一(//与尾斜杠折叠,
    // remoteJoin 根拼装单点)——本地 dirpicker 的 path.resolve 语义镜像:回执 path 恒归一形态
    p = remoteJoin('/', remotePathStrict(q.get('path') ?? '/'));
  } catch (e) {
    return io.send(res, 400, { error: e instanceof Error ? e.message : String(e) });
  }
  if (io.hosts.get(hostId) === undefined) return io.send(res, 404, { error: `远程主机不存在:${hostId}` });
  let ch: RemoteChannel;
  let releaseAfter = false;
  if (io.pool.ensure === undefined) {
    const ready = io.pool.channelIfReady(hostId);
    if (ready === undefined) {
      return io.send(res, 400, { error: `远程主机未连接(${hostId}):请先连接该远程主机后再浏览远程目录` });
    }
    ch = ready;
  } else {
    try {
      ch = await io.pool.ensure(hostId);
      releaseAfter = true;
    } catch (e) {
      return io.send(res, 400, { error: e instanceof Error ? e.message : String(e) }); // 档案缺/禁用/连接失败归一化文案
    }
  }
  try {
    // 恒滤 '.'/'..'(2026-12-07 实机:部分 sshd READDIR 会吐相对条目,面板把 '..' 当目录渲染;
    // 上级导航由 parent 字段承担)——形状过滤与面板前端过滤无关,此处是数据面净化
    const names = (await ch.sftpReaddir(p)).filter((n) => n !== '.' && n !== '..');
    // 目录过滤逐项 stat(通道 readdir 只回名册无类型;单条 stat 失败/缺档跳过,不整单失败)
    const typed = await Promise.all(names.map(async (name) => {
      const child = p === '/' ? `/${name}` : `${p}/${name}`; // POSIX 手拼(§3 禁本地 path API)
      let dir = false;
      try {
        dir = (await ch.sftpStat(child))?.isDirectory === true;
      } catch {
        /* 条目竞态消失/不可 stat:按非目录跳过 */
      }
      return { name, dir };
    }));
    const dirs = typed.filter((t) => t.dir).map((t) => t.name).sort();
    io.send(res, 200, { path: p, parent: posixDirname(p), dirs });
  } catch (e) {
    io.send(res, 400, { error: e instanceof Error ? e.message : String(e) });
  } finally {
    if (releaseAfter) io.pool.release?.(hostId); // ensure 配对归零(引用记账让位于稳态,remoteStatFor 同口径)
  }
}
