import * as fs from 'fs';
import * as path from 'path';
import { writeSessionMeta, sessionsDir, parseJournalFile } from '../session/journal';
import type { SessionJournal } from '../session/journal';
import type { SessionEvent } from '../types';
import { isShadowEvent } from '../session/kernel';
import type { SessionRuntime } from './session';

// D116 批2 拆分件（docs/TECH-DEBT-LOG.md D116；档案出生面）：会话档铸造/出生写/收养族自 session.ts 迁出——
// ensureMintedWithBirth 建档单点（header+ctx-snap 出生行伴随,幽灵会话根因修）、persistBirthMeta sunx 出生
// meta、persistSnapshotRow 快照落档、syncSessionStores 会话维收养、hookJournalSink 落盘订阅、
// ensureBrowserKey/ensureJournalMinted/ensureSunxBirth 外窥入口、emitJournalMinted 铸造帧。
// journal 实例仍在控制器（rt.journal 公开=TUI SessionController.journal 同面先例），本族函数经 rt
// 单点协调；SessionRuntime 保留同名公开薄委托（daemon/charter 端点/浏览器装配调用面零变化）。

/** 会话维落盘收养：后台任务账本 + 团队/板/inbox（journalId 稳定身份；铸造后与 attach 同拍）。
 *  reset 换 Harness 后重收养。幂等。 */
export function syncSessionStoresOn(rt: SessionRuntime): void {
  const journalId = rt.journal?.currentId;
  if (journalId === undefined) return;
  const dataDir = rt.dataDir;
  const ledgerFile = path.join(dataDir, 'tasks', `ledger-${journalId}.jsonl`);
  // 账本只认自己的 journal（2026-11-25 用户裁定「只复制任务记录,不复制任务板和智能体团队」）:
  // 每个会话读写 ledger-<journalId>;**唯一跨会话记录来源=daemon /new 的显式并入单点**
  // （终态记录,boardDispatch 行过滤）。旧实现此处「通道会话首铸缺档吸收聊天域最新他席账本」
  // 的隐式路径已删——任意新会话都会整本继承旧任务,绕过「只有 /new 复制一次」裁定
  rt.runtime.harness.tasks.adoptLedger(ledgerFile);
  rt.runtime.harness.adoptSessionTeams(journalId);
}

/** journal 落盘订阅单点（单槽，后注册覆盖——attachJournal 重挂天然幂等不双写）：attach 与 reset 换新
 *  运行时后重挂共用；出生写语义（2026-10-31 spec §2）——会话铸造即建档落 header+ctx-snap 首拍,
 *  订阅内快照翻新走 persistSnapshotRow（末行为准） */
export function hookJournalSinkOn(rt: SessionRuntime): void {
  rt.runtime.harness.context.onContextChange((c) => {
    if (c.kind === 'append') {
      ensureMintedWithBirthOn(rt); // 首条实质事件建档即落 ctx-snap 出生行(header→ctx-snap→chain)——占座壳零事件零档(幽灵会话根因修),真会话冻结起点不变
      rt.journal?.log({ t: 'chain', steps: c.steps });
    } else if (c.kind === 'snap') {
      persistSnapshotRowOn(rt); // 快照翻新（压缩/显式刷新,/init）：新行落档,末行为准（2026-10-31 spec §2）
    } else if (c.kind === 'compact') {
      rt.journal?.log({ t: 'compact', chainFrom: c.chainFrom, compacted: c.compacted });
    }
  });
}

/** 快照落档单点（2026-10-31 spec §2）：出生写与翻新写共用——journal 未建档则先建档（惰性建档
 *  口径在此退役：出生写后每次 newSession 即铸造 header+ctx-snap 档,「空会话零文件」不变式由
 *  spec §2 显式废除,空会话档案增长是出生写语义的既定成本）;无 journal（理论不可达,守卫）no-op */
export function persistSnapshotRowOn(rt: SessionRuntime): void {
  if (rt.journal === undefined) return;
  if (rt.journal.currentId === undefined) {
    rt.journal.start(3);
    syncSessionStoresOn(rt);
    emitJournalMintedOn(rt);
  }
  rt.journal.log({ t: 'ctx-snap', ...rt.runtime.harness.context.snapshotExport() } as unknown as Parameters<SessionJournal['log']>[0]);
}

/** 内置浏览器会话键(2026-11-03 浏览器状态按会话隔离):= journalId——稳定身份,重启不变;侧栏
 *  webview 持久分区 persist:sx-<键> 与浏览器插件 MCP 连接同键。未建档即建档:取键只发生在打开浏览器
 *  页签/浏览器插件首次装配,均为实质交互,不产幽灵会话;无 journal(测试桩)回落运行时 id */
export function ensureBrowserKeyOn(rt: SessionRuntime): string {
  ensureMintedWithBirthOn(rt);
  return rt.journal?.currentId ?? rt.id;
}

/** 建档单点(出生写伴随):首条实质事件(链行/段级行任一路先到)触发建档——header 后立即落
 *  ctx-snap 出生行,两写路(链订阅/段级落档)共用,防「seg 行先铸档漏出生行」分叉 */
export function ensureMintedWithBirthOn(rt: SessionRuntime): void {
  const j = rt.journal;
  if (j === undefined || j.currentId !== undefined) return;
  j.start(3); // v3 档:daemon 会话 header v=3(段级行词汇,P11-T2 零兼容)
  syncSessionStoresOn(rt); // journalId 此刻才有——团队/账本按会话根收养，须在首笔工具前完成
  persistSnapshotRowOn(rt);
  persistBirthMetaOn(rt); // sunx 出生 meta（2026-11-15 P1 Task 4）：kind/title(name)/charterRev:1——跟 birth 链路走,禁提前建档
  emitJournalMintedOn(rt);
}

/** sunx 出生 meta 落档单点（2026-11-15 sunx P1 Task 4；P3 Task 2 起可达面=惰性建档
 *  ensureMintedWithBirth 与出生即铸档 ensureSunxBirth 两路）。kind==='sunx' 才落键;standard 不落
 *  任何新键(既有路径字节不变)。title=自定义名(仅进 G14.16 既有显示链,不进提示词);charterRev:1=
 *  出生品性即初版——charter 编辑端点读旧值 ?? 0 后 +1;root=工作区根（P3 Task 2 域旁车——attachSunx
 *  重开壳根唯一定位源,出生未跑也有）。落盘位置随 dataDir 外窥（域绑定后=域内旁车） */
function persistBirthMetaOn(rt: SessionRuntime): void {
  if (rt.sessionKind !== 'sunx') return;
  const journalId = rt.journal?.currentId;
  if (journalId === undefined) return;
  writeSessionMeta(rt.dataDir, journalId, {
    kind: 'sunx',
    // title（2026-11-25 用户裁定「每个会话的名称和普通会话一样显示成第一句消息的总结」）：
    // **通道聊天会话不题名**——journalDisplayTitle 落到首条用户消息总结（重命名经 ⋯ 菜单落
    // meta.title 同普通会话）;手建 Sunx 保持 name 题名（名称即身份,创建名即显示名）
    ...(rt.sessionName !== undefined && rt.opts.channelMeta === undefined ? { title: rt.sessionName } : {}),
    ...(rt.opts.groupId !== undefined && rt.opts.groupId !== '' ? { groupId: rt.opts.groupId } : {}),
    charterRev: 1,
    root: rt.root, // 域旁车带 root（P3 Task 2）：attachSunx 重开壳根的唯一定位源——出生未跑也有
  });
}

/** 惰性建档外窥（2026-11-15 charter 编辑端点消费）：sunx 会话未铸档时先落 birth（含 meta
 *  charterRev:1）再算替代序次——替代链行 append 紧随其后,零幽灵窗;已铸档幂等 no-op */
export function ensureJournalMintedOn(rt: SessionRuntime): void {
  ensureMintedWithBirthOn(rt);
}

/** sunx 出生即铸档收尾（2026-11-15 sunx P3 Task 2）：createSessionIn 已在域目录内建档（journalId
 *  先铸——sunxDomainDir 域路径依赖它；header 经 SessionJournal.startWithId 落盘）并 attachJournal
 *  （syncSessionStores 收养域内台账/团队）——本点补出生三面：ctx-snap 快照冻结起点（persistSnapshotRow）
 *  + 出生 meta（persistBirthMeta——kind/title/charterRev:1/root 落域旁车）+ journal-minted 铸造帧
 *  （GUI 即刻回填稳定身份）。持久化实体语义：出生即存在（无实质事件也建档）；standard 惰性建档
 *  （ensureMintedWithBirth）零变化。非 sunx/档未铸（直构防御）静默 no-op */
export function ensureSunxBirthOn(rt: SessionRuntime): void {
  if (rt.sessionKind !== 'sunx') return;
  if (rt.journal?.currentId === undefined) return;
  persistSnapshotRowOn(rt);
  persistBirthMetaOn(rt);
  emitJournalMintedOn(rt);
}

/** journal 铸造推送(2026-11-07 用户裁定「主动推送是基本能力」):旁路帧(不经 pump 主链)
 *  ——GUI 即刻回填升级链稳定身份,免 recents 对账窗口 */
function emitJournalMintedOn(rt: SessionRuntime): void {
  const journalId = rt.journal?.currentId;
  if (journalId === undefined) return;
  rt.emitBypassFrame({ type: 'journal-minted', payload: { journalId }, ts: Date.now() });
}

/** G14.2xx b 影子事件全量读面（HTTP 水合端点用）：journal shadow 行（board/delegation/subagent）
 *  原始事件按序返回,cut=读档时刻的泵水位。环窗（EVENT_BUFFER_CAP=512）对长会话子智能体流必溢出,
 *  且 GUI 刷新时 WS 连接建立先于会话 attach——「连接时刻回放」对影子投影天生够不着;journal 是
 *  唯一全量源(落档先于广播)。客户端契约:水合在途的实时 shadow 帧按 seq 缓冲,落定后清零重放
 *  本列、再重放缓冲中 seq > cut 的帧——cut 前的帧已含于行集(读档先于其广播),cut 后的帧只在
 *  缓冲,零丢帧零重复。无档/读档失败回空列(尽力恢复,不炸调用面)。 */
export function shadowJournalEventsOn(rt: SessionRuntime): { events: SessionEvent[]; cut: number } {
  const jid = rt.attachedJournalId;
  if (jid === undefined) return { events: [], cut: rt.lastSeqNum };
  try {
    const file = path.join(sessionsDir(rt.dataDir), `${jid}.jsonl`);
    if (!fs.existsSync(file)) return { events: [], cut: rt.lastSeqNum };
    const events: SessionEvent[] = [];
    for (const row of parseJournalFile(file).events) {
      // 旧写面兼容(seedShadow 同款):board 行 ev/e 二取一,缺一跳过(坏行不得炸水合)
      const e =
        row.t === 'board'
          ? ((row as { e?: SessionEvent }).e ?? (row as { ev?: SessionEvent }).ev)
          : row.t === 'delegation' || row.t === 'subagent'
            ? row.e
            : undefined;
      if (e !== undefined && isShadowEvent(e)) events.push(e);
    }
    return { events, cut: rt.lastSeqNum };
  } catch {
    return { events: [], cut: rt.lastSeqNum };
  }
}
