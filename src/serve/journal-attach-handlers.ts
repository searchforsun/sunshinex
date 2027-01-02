import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Result } from '../result';
import type { SessionRuntime } from './session';
import { listSessions, sessionsDir } from '../session/journal';
import { projectsRoot, sunxContainerDir } from '../config/data-dir';
import { findChannelsJournalOwner, findJournalOwner, findSunxJournalOwner, validSessionId } from './session-handlers';
import { readWorkspaceRoot } from './workspace-handlers';
import * as lifecycle from './session-lifecycle';

/** journalId 开座/重开域（D73 批自 GuiDaemon 迁出，D31 io 注入 handler 族同形：groups-handlers
 *  先例——daemon 留路由薄委托与 journalAttachIo getter（每请求组装当帧触点），本叶只持
 *  「凭 journalId 怎么开座」一个职责。attachSunxRuntime 单点留宿主（fanout/对等投递/ensureLive
 *  多子系统共用缝，经 io 注入本叶）。逐字平迁零行为变化：`this.X` → `io.X`，唯一实例态展开=
 *  在座热命中的 active 写入（setActive 缝，sessionAddressingIo activeKey/clearActive 同口径）。 */

export interface JournalAttachHandlerIo {
  send: (res: http.ServerResponse, status: number, body: object) => void;
  readJson: (req: http.IncomingMessage, cap?: number) => Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  sessions: Map<string, SessionRuntime>;
  runtimeByJournal: (journalId: string) => SessionRuntime | undefined;
  attachSunxRuntime: (journalId: string, opts?: { activate?: boolean }) => Result<{ sessionId: string; root: string }>;
  createSession: (root: string) => Result<{ sessionId: string }>;
  attach: (sessionId: string, journalId: string) => Result<{ sessionId: string; root: string }>;
  releaseSession: (sessionId: string) => void;
  setActive: (sessionId: string) => void;
}

/**
 * sunx 舰队启动活跃扫（「应用重启时，所有的sunx都是处于活跃状态」）：
 * boot 序（通道引擎起座后）扫 sunx 域容器逐域 listSessions，非归档档逐个后台开座
 * （attachSunxIn {activate:false}——与群 fan-out/对等投递同链）。attach 全链自带中断恢复轮
 * （板自愈/台账孤儿/未决挂起素材→R9 重估起跑）、定时调度重布防（过期项补发一次）、群 @ 与
 * 对等投递接缝——重启后免点击自动执行。归档档跳过：归档=用户收起，且 retention 清扫按
 * archived 判据清档，活跃扫不得隔挡其保留期清除。尽力而为纪律：单实例失败（根已删/版本
 * 拒载/档损坏）计数继续不击穿启动；全空容器静默（零 sunx 常态）。
 */
export async function activateSunxFleet(io: JournalAttachHandlerIo): Promise<void> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(sunxContainerDir(), { withFileTypes: true });
  } catch {
    return; // 容器缺席=零 sunx，合法空态
  }
  let attached = 0;
  let archived = 0;
  let failed = 0;
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    let rows;
    try {
      rows = listSessions(path.join(sunxContainerDir(), ent.name, 'data'));
    } catch {
      failed += 1;
      continue;
    }
    for (const r of rows) {
      if (r.archived === true) {
        archived += 1;
        continue;
      }
      if (io.runtimeByJournal(r.id) !== undefined) continue; // 已在座（attachSunxIn 收编早退同判）
      try {
        const res = io.attachSunxRuntime(r.id, { activate: false });
        if (res.ok) attached += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
      // 大容器舰队全量 attach 期间逐条让出事件循环：桌面主进程即 daemon 宿主，整段同步会
      // 阻塞窗口创建/静态资源响应（实测慢机启动可达数十秒）
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
  if (attached > 0 || archived > 0 || failed > 0) {
    console.log(`[daemon] sunx fleet active: attached ${attached}, archived skipped ${archived}, failed ${failed}`);
  }
}

/** POST /sunx/attach {journalId}（sunx P3 Task 2）：sunx 重开链——薄委托
 *  lifecycle.attachSunxIn（域定位/壳铸造/attach 全链都在单点）；body 形判 400 面与 handleAttach 同口径 */
export async function handleSunxAttach(io: JournalAttachHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const journalId = (parsed.body as { journalId?: unknown } | null)?.journalId;
  if (typeof journalId !== 'string' || journalId.length === 0) {
    io.send(res, 400, { error: 'journalId must be a non-empty string' });
    return;
  }
  const r = io.attachSunxRuntime(journalId);
  if (!r.ok) {
    io.send(res, r.error.code === 'INVALID_STATE' ? 409 : 400, { error: r.error.message });
    return;
  }
  // sunx 域重开恒 sunx(GUI 首帧即知形态)
  io.send(res, 200, { ok: true, sessionId: r.value.sessionId, root: r.value.root, kind: 'sunx' });
}

/** POST /sessions/attach-by-id {journalId}（会话 chip 点击直达单点）：
 *  仅凭 journalId 统一打开任意域会话——在座热命中直接激活返回，否则按三容器
 *  （sunx → projects → channels，及 SUNSHINEX_DATA_DIR 显式重定向兜底）寻址建壳并 attach。 */
export async function handleAttachById(io: JournalAttachHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const journalId = (parsed.body as { journalId?: unknown } | null)?.journalId;
  if (typeof journalId !== 'string' || !validSessionId(journalId)) {
    io.send(res, 400, { error: 'journalId must be a valid session id' });
    return;
  }
  const live = io.runtimeByJournal(journalId);
  if (live !== undefined) {
    io.setActive(live.id);
    io.send(res, 200, {
      ok: true,
      sessionId: live.id,
      root: live.root,
      ...(live.sessionKind !== undefined ? { kind: live.sessionKind } : {}),
    });
    return;
  }
  if (findSunxJournalOwner(journalId) !== undefined) {
    const r = io.attachSunxRuntime(journalId);
    if (!r.ok) {
      io.send(res, r.error.code === 'INVALID_STATE' ? 409 : 400, { error: r.error.message });
      return;
    }
    io.send(res, 200, { ok: true, sessionId: r.value.sessionId, root: r.value.root, kind: 'sunx' });
    return;
  }
  let targetRoot: string | undefined;
  const owner = findJournalOwner(projectsRoot(), journalId);
  if (owner !== undefined) {
    // 历史工作区无注册档=root 缺席,由下方默认锚点兜底
    targetRoot = readWorkspaceRoot(owner.dataDir);
    if (targetRoot === undefined && lifecycle.isDefaultWorkspaceSlug(owner.slug)) {
      targetRoot = lifecycle.defaultScratchRootPath();
    }
  }
  if (targetRoot === undefined) {
    const chanDataDir = findChannelsJournalOwner(journalId);
    if (chanDataDir !== undefined) targetRoot = path.dirname(chanDataDir);
  }
  if (targetRoot === undefined && process.env.SUNSHINEX_DATA_DIR !== undefined && process.env.SUNSHINEX_DATA_DIR.length > 0) {
    const envDataDir = path.resolve(process.env.SUNSHINEX_DATA_DIR);
    if (fs.existsSync(path.join(sessionsDir(envDataDir), `${journalId}.jsonl`))) {
      targetRoot = readWorkspaceRoot(envDataDir) ?? lifecycle.defaultScratchRootPath();
    }
  }
  if (targetRoot === undefined) {
    io.send(res, 404, { error: 'unknown session' });
    return;
  }
  const created = io.createSession(targetRoot);
  if (!created.ok) {
    io.send(res, 400, { error: created.error.message });
    return;
  }
  const attached = io.attach(created.value.sessionId, journalId);
  if (!attached.ok) {
    io.releaseSession(created.value.sessionId);
    io.send(res, attached.error.code === 'INVALID_STATE' ? 409 : 400, { error: attached.error.message });
    return;
  }
  const finalSess = io.sessions.get(attached.value.sessionId);
  io.send(res, 200, {
    ok: true,
    sessionId: attached.value.sessionId,
    root: attached.value.root,
    ...(finalSess?.sessionKind !== undefined ? { kind: finalSess.sessionKind } : {}),
  });
}
