import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { purgeSession, purgeSideJournals, sideJournalsOf, readSessionMeta, sessionsDir } from '../session/journal';
import { validSessionId, findJournalOwner, findSunxJournalOwner, findChannelsJournalOwner } from './session-handlers';
import { projectsRoot, sunxContainerDir, sunxDomainDir } from '../config/data-dir';
import { removeWorktreeForSession } from '../harness/worktree';
import { purgeBrowserState } from './builtin-browser';
import type { SessionRuntime } from './session';

// D126 批E 拆分件（docs/TECH-DEBT-LOG.md D126；会话寻址面）：受控删除（双寻址+归档门禁+有界回收
// +连带清理全家）与辅助对话清单自 daemon.ts 迁出——两处理器同为「按 id/journalId 寻址会话」语义族
// （双寻址口径同构：注册表命中优先,兜底按 journalId 认领/磁盘三扫定位）。注册表/激活指针/pty 清杀/
// 守护面拆除仍是 daemon 私态,经 io 六面注入（exposeRoutes/git-routes 同范式,ioOf 每请求取当帧触点）;
// 回收顺序红线注释（teardown 先于 purge/worktree 先于域删）逐字随迁,行为零变化 daemon.test 为锚。

/** 会话寻址面触点（D126 批E） */
export interface SessionAddressingIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  /** 会话注册表真源（双寻址/兜底认领/连带 side 回收共用;键恒=runtime id） */
  sessions(): Map<string, SessionRuntime>;
  /** 挂起表放弃回填（同 interrupt 裁定 3,防僵尸 asker） */
  denyPendingFor(key: string): void;
  /** 项目守护面拆除（同 root 仍被其他会话持有则保留——拆面在 daemon 单点） */
  unwatchProjectRoot(root: string): void;
  /** pty 双锚清杀（runtime id+journalId,幂等重复无害） */
  sealAndKillPtyFor(ownerKey: string, journalId?: string): void;
  /** 激活指针读面+清面（delete 回收命中即清） */
  activeKey(): string | undefined;
  clearActive(): void;
}

/** POST /session/:id/delete（2026-10-21 受控删除，归档页/侧栏/命令消费）：双寻址同 archive——:id 命中
 *  注册表走运行时路径（缺 journal 404），否则视作 journalId，先做 attached-journal 兜底认领（终审
 *  F1：同 journal 在座的 daemon 会话——含 idle，顶栏归档后从归档页删即此形，归档页按 journalId
 *  寻址——一律升格走运行时回收，防其仍开着的 runtime 下次 append 复活已清档；registry 命中优先，
 *  兜底不中再 findJournalOwner 跨工作区磁盘定位，未知 404）。running 一律 409（会话路径天然承继；
 *  兜底已覆盖「在座在跑」形态，旧 liveSessionByJournal 查在座在跑者随之冗余退役）。归档门禁：未归档
 *  409 'archive the session before deleting'——「下架但留档」职责已由归档态接管，删除即真清。放行后
 *  运行时路径做有界回收（deny/dismissed 挂起回填（同 interrupt 裁定 3，防僵尸 asker）+ teardown +
 *  注册表移出 + pty 连带清杀 + active 指向清 undefined；兜底命中时按 runtime id 键回收——注册表键
 *  ≠ 寻址 id），纯磁盘路径只服务真未挂载 journal；两路径同收 purgeSession 真清会话档全家（sessions
 *  目录 <jid>. 前缀伴生档 + gui/tui 面私有档） */
export async function deleteSessionOn(io: SessionAddressingIo, res: http.ServerResponse, id: string): Promise<void> {
  const session =
    io.sessions().get(id) ??
    [...io.sessions().values()].find((s) => s.attachedJournalId === id); // F1 兜底:按 journalId 认领在座会话
  let dataDir: string;
  let jid: string;
  if (session !== undefined) {
    if (session.status() === 'running') {
      io.send(res, 409, { error: 'cannot delete while a run is in progress' });
      return;
    }
    const attached = session.attachedJournalId;
    if (attached === undefined) {
      io.send(res, 404, { error: 'session has no journal' });
      return;
    }
    jid = attached;
    dataDir = session.dataDir; // 域绑定寻址（P3 Task 2）：sunx 随域,standard=resolveDataDir 既有推导字节不变
  } else {
    if (!validSessionId(id)) {
      io.send(res, 400, { error: 'invalid session id' });
      return;
    }
    const owner = findJournalOwner(projectsRoot(), id);
    // journalId 兜底三扫（终审 Fix 4 + 2026-11-22 通道归档可达性）：projects 区缺席再扫 sunx、
    // channels 两容器（归档 sunx/通道会话重启后删除入口按 journalId 寻址必须可达=死态根修；
    // 与 handleSessionArchive 兜底同款）
    const sunxDataDir = owner === undefined ? findSunxJournalOwner(id) : undefined;
    const chanDataDir = owner === undefined && sunxDataDir === undefined ? findChannelsJournalOwner(id) : undefined;
    if (owner === undefined && sunxDataDir === undefined && chanDataDir === undefined) {
      io.send(res, 404, { error: 'unknown session' });
      return;
    }
    jid = id;
    dataDir = owner !== undefined ? owner.dataDir : sunxDataDir !== undefined ? sunxDataDir : chanDataDir!;
  }
  // 归档门禁(2026-10-21):未归档拒删——「下架但留档」职责已由归档态接管,删除即真清
  if (readSessionMeta(dataDir, jid).archived !== true) {
    io.send(res, 409, { error: 'archive the session before deleting' });
    return;
  }
  if (session !== undefined) {
    const key = session.id; // 注册表键恒为 runtime id（兜底命中时 ≠ 寻址 id）
    io.denyPendingFor(key);
    await session.teardown();
    io.sessions().delete(key);
    // 任务14：会话关闭拆其项目监听（守护面——同 root 仍被其他会话持有则保留）
    io.unwatchProjectRoot(session.root);
    // G8b T3 插杀（单会话回收处）：会话回收连带清杀其全部 pty（daemon 持 manager——serve 分层，
    // session.ts 不引 pty）；kill 同步注销 → 该会话 pty 的后续 WS 连入收 error 'pty not found'。
    // 双锚清杀(2026-11-01 漏杀根修)：journal 惰性建档前分配的 pty owner=runtime id(44a4b0a 起
    // owner 取 attachedJournalId ?? session.id 的当场值),建档后不回填——只按 journalId 锚杀会漏掉
    // 这批条目(delete 后终端进程永活),runtime id 与 journalId 两锚都杀(幂等,重复无害)
    io.sealAndKillPtyFor(key, session.attachedJournalId);
    if (io.activeKey() === key) io.clearActive();
  }
  // 辅助会话连带删除(2026-11-06 用户裁定「删除主会话才连 side 一起清」):side 档清前先拆在座
  // side 运行时(顺序即正确性——teardown seal 落最后一笔后才 purge,否则 seal 复活已清档),pty 按
  // side journal 锚杀;浏览器状态键=journalId,side 逐个连清
  const sideIds = sideJournalsOf(dataDir, jid);
  for (const sid of sideIds) {
    const rt = [...io.sessions().values()].find((r2) => r2.attachedJournalId === sid);
    if (rt !== undefined) {
      const rk = rt.id;
      io.denyPendingFor(rk);
      await rt.teardown();
      io.sessions().delete(rk);
      io.unwatchProjectRoot(rt.root);
      io.sealAndKillPtyFor(rk);
    }
    io.sealAndKillPtyFor(sid);
  }
  // worktree 隔离会话连带清树(2026-11-10 用户裁定):registry 按 path 反查,脏树 kept-dirty 保护照旧;
  // 普通会话/未登记=not-worktree 静默跳过。**顺序铁律(P3 修复轮)**:必须在下方项目夹 purge 之前——
  // registry(<dataDir>/worktrees/registry.json)在项目夹内,purge 先行会先销登记,
  // removeWorktreeForSession 读不到 entry=not-worktree,树永不清(⑧b 回归根修)
  if (session !== undefined) {
    const wt = removeWorktreeForSession(session.root);
    if (wt.kind === 'kept-dirty') console.log('[serve] worktree kept (dirty):', session.root);
    else if (wt.kind === 'error') console.error('[serve] worktree remove failed:', wt.message);
  }
  purgeSession(dataDir, jid);
  purgeSideJournals(dataDir, jid); // 辅助会话档连带删除(2026-11-06 用户裁定:主删则 side 全家清)
  purgeBrowserState(dataDir, jid); // 浏览器键=journalId:状态文件/输出目录/侧栏分区随会话删除
  for (const sid of sideIds) purgeBrowserState(dataDir, sid);
  // 持久化文件夹连带清理（2026-11-15 用户裁定「归档点击删除时同时删除项目持久化文件夹」
  // +「不用兼容,sunx 就是独占」；2026-11-15 P3 修复轮两会话裁定归一，以此为准）：
  // sunx=独占域,整删其域目录（dirname(dataDir)=~/.sunshinex/sunx/<jid>/——记忆/任务账本/
  // 输出归档随域清；域容器物理独立于 projects/,standard 会话档天然零殃及；容器内守卫 paranoia）
  // ；standard=项目夹持久化随工作区存续（data/workspace.json 注册在=项目仍在,删会话不摘项目夹
  // ——delete 门禁/F1 既有契约:删档不删项目；仅当删后无其他 .jsonl 会话**且**工作区
  // 已失登记（workspace.json 缺席=悬挂数据,登记面不再认领）才整删项目夹）。
  // 域属收紧（2026-11-15 终审 Fix 1）：整删守卫按 journalId 推域属——仅当本档**独占**域
  // （dataDir===sunxDomainDir(jid),自己是域的唯一会话）才整删 dirname；fork/rewind 换座壳经
  // CreateSessionOpts.dataDir 领养父域（同域多 journal:父+子档共存,dataDir=父域 ≠
  // sunxDomainDir(子jid)）时只走上方 per-session 清理（purgeSession/purgeSideJournals/
  // purgeBrowserState）,域目录保留——否则删子档即灭父档/记忆/台账/兄弟档。
  // projectsRoot 直删守卫 paranoia;尽力而为,失败不阻断删除回执
  const isSunxSession = (session !== undefined ? session.sessionKind : readSessionMeta(dataDir, jid).kind) === 'sunx';
  const slugDir = path.dirname(dataDir);
  const purgeSlugDir = (): void => {
    if (slugDir === projectsRoot()) return; // paranoia:绝不直删 projects 根
    try {
      fs.rmSync(slugDir, { force: true, recursive: true });
    } catch {
      /* 尽力而为 */
    }
  };
  if (isSunxSession) {
    // 独占域判定单点（sunxDomainDir 同源推导直等）+容器内守卫（盘面 legacy sunx-in-projects 不整删,沿 per-session 清理）
    if (dataDir === sunxDomainDir(jid) && slugDir.startsWith(sunxContainerDir() + path.sep)) purgeSlugDir();
  } else {
    let remainingSessions = 0;
    try {
      for (const f of fs.readdirSync(sessionsDir(dataDir))) if (f.endsWith('.jsonl')) remainingSessions += 1;
    } catch {
      remainingSessions = 0; // 目录已空/不存在:无剩余会话
    }
    const workspaceRegistered = fs.existsSync(path.join(dataDir, 'workspace.json'));
    if (remainingSessions === 0 && !workspaceRegistered) purgeSlugDir(); // 无剩余会话+登记缺席=悬挂数据才连带
  }

  io.send(res, 200, { ok: true });
}

/** 辅助对话清单：主会话 journal 的 side 档（sideOf 回指）按 mtime 正序——GUI 重进主会话恢复页签。
 *  双寻址(2026-11-06 竞态根修):在座按 attachedJournalId 认领;不在座(重启后 GUI 收养完成前,
 *  GUI 手握 journal id 查询)退磁盘定位 findJournalOwner——清单本就纯盘面推导,不依赖在座;
 *  此前不在座恒 200 [] 假空,GUI 对账按「无 side」放闸 stale 页签=重启后辅助页签空转录 */
export function sessionSidesOn(io: SessionAddressingIo, res: http.ServerResponse, id: string): void {
  const session =
    io.sessions().get(id) ??
    [...io.sessions().values()].find((s) => s.attachedJournalId === id);
  let srcId: string | undefined = session?.attachedJournalId;
  let dataDir: string | undefined = session !== undefined ? session.dataDir : undefined; // 域绑定寻址（P3 Task 3）：sunx 随域,standard=resolveDataDir 既有推导字节不变
  if (session === undefined) {
    if (!validSessionId(id)) return io.send(res, 200, []);
    const owner = findJournalOwner(projectsRoot(), id);
    if (owner === undefined) return io.send(res, 200, []);
    srcId = id;
    dataDir = owner.dataDir;
  }
  if (srcId === undefined || dataDir === undefined) return io.send(res, 200, []);
  const dir = sessionsDir(dataDir);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return io.send(res, 200, []);
  }
  const out: Array<{ journalId: string; sessionId?: string; title: string; updatedAt: number }> = [];
  for (const name of names) {
    if (!name.endsWith('.meta.json')) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as { side?: unknown; sideOf?: unknown; title?: unknown };
      if (meta.side !== true || meta.sideOf !== srcId) continue;
      const jid = name.slice(0, -'.meta.json'.length);
      const live = [...io.sessions().values()].find((rt) => rt.attachedJournalId === jid);
      out.push({
        journalId: jid,
        ...(live !== undefined ? { sessionId: live.id } : {}),
        title: typeof meta.title === 'string' ? meta.title : '辅助对话',
        updatedAt: fs.statSync(path.join(dir, name)).mtimeMs,
      });
    } catch {
      /* 坏 meta 行跳过 */
    }
  }
  out.sort((a, b) => a.updatedAt - b.updatedAt);
  io.send(res, 200, out);
}
