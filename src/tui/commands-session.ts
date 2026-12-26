import * as fs from 'fs';
import * as path from 'path';
import { t, renderNoticeText } from '../i18n';
import { resolveDataDir } from '../config/data-dir';
import { listSessions, markSessionArchived, parseJournalFile, reduceJournal, listAnchors, branchFrom, forkIncludeCut, rewindCutOfTurn, sessionsDir, writeSessionMeta, type SessionMeta } from '../session/journal';
import { createKernelRuntime } from '../session/runtime';
import { ensureEnvWorkdirFact } from '../harness/context';
import { crashWindowEntries, entriesToChainSteps } from '../session/seglog';
import { collectRestorePlan, applyRestorePlan } from './session-snapshots';
import { renderMd } from './md-ansi';
import { toolCallLine } from './tool-verbs';
import { isCommandToolEntry, commandRunningText, localizeCommandResultText } from './command-entry';
import type { ToolDisplayMeta } from '../harness/tools';
import type { ChatItem } from './chat-model';
import { reduceSteerRows, reduceSegRows } from '../session/seglog';
import { isQuietNotice, type KernelEntry } from '../session/entry';
import type { SessionController } from './session';
import { emptyBoard } from '../taskboard/model';

// D17 拆分件步3（docs/superpowers/TECH-DEBT-SURVEY.md H1）：会话谱系命令族（resume/rewind/fork/branchFlow 一族）迁出；
// 恢复三面直注入逻辑随族走，SessionController 保留 resumeLatest 公开薄委托（构造器 --continue 消费）。

/** 会话恢复选择卡（/resume 与 --resume 启动共用单点）：mtime 降序候选（排除当前在飞会话）→ askUser 挂起 → restoreFromSession */
export async function resumeFlow(ctrl: SessionController): Promise<void> {
  const dataDir = resolveDataDir(ctrl.root);
  // /resume 候选排除当前在飞会话（事件级落盘：命令输入自身即时建档，不排除会把本次命令的自建档选为最新恢复目标）
  // + 滤除归档会话（归档 spec §2：与主列表同口径——归档面只有 GUI 归档页，/resume 不再回捞）
  const currentId = ctrl.journal?.currentId;
  const sessions = listSessions(dataDir).filter((s) => s.id !== currentId && s.archived !== true);
  if (sessions.length === 0) {
    ctrl.pushNotice(t('No saved sessions yet', '暂无已保存会话'), 'warn');
    return;
  }
  // >8 项切 filterable 卡（规格 D6/D8）：全量直出、渲染层筛选，一次问询直达；≤8 项维持既有循环形态不变
  if (sessions.length > 8) {
    const items = sessions.map((s) => ({ label: s.id, description: (s.title ?? s.firstUser) ? (s.title ?? s.firstUser)!.slice(0, 60) : t('(no user input)', '（无用户输入）') }));
    const answer = await ctrl.askUser({
      question: t('Resume which session? (type to filter)', '恢复哪个会话？（输入即筛选）'),
      options: items,
      filterable: true,
    });
    if (answer.type !== 'selected') {
      ctrl.pushNotice(t('Resume cancelled', '已取消恢复'));
      return;
    }
    const pick = sessions.find((s) => s.id === answer.labels[0]);
    if (!pick) {
      ctrl.pushNotice(t('No such session: ' + (answer.labels[0] ?? ''), '没有这个会话：' + (answer.labels[0] ?? '')), 'warn');
      return;
    }
    await restoreOrFork(ctrl, pick);
    return;
  }
  // ≤8 档全量直出（翻页口径统一：滑窗自动翻页由渲染层承载，More…/Back… 循环退役）
  const answer = await ctrl.askUser({
    question: t('Resume which session?', '恢复哪个会话？'),
    options: sessions.map((s) => ({ label: s.id, description: (s.title ?? s.firstUser) ? (s.title ?? s.firstUser)!.slice(0, 60) : t('(no user input)', '（无用户输入）') })),
  });
  if (answer.type === 'dismissed') {
    ctrl.pushNotice(t('Resume cancelled', '已取消恢复'));
    return;
  }
  const pickedId = answer.type === 'custom' ? answer.text.trim() : (answer.labels[0] ?? '');
  const pick = sessions.find((s) => s.id === pickedId);
  if (!pick) {
    ctrl.pushNotice(t('No such session: ' + pickedId, '没有这个会话：' + pickedId), 'warn');
    return;
  }
  await restoreOrFork(ctrl, pick);
}

/** /unarchive（D40：TUI 撤销归档通道）：已归档会话选择卡（archivedAt 降序，
 *  输入即筛选）→ 选中即撤销归档——只翻 meta 标记不切会话，回执提示 /resume 可找回。
 *  与 GUI 归档页撤销钮同原语（markSessionArchived false）；当前会话在归档中亦入卡。 */
export async function unarchiveFlow(ctrl: SessionController): Promise<void> {
  const dataDir = resolveDataDir(ctrl.root);
  const sessions = listSessions(dataDir)
    .filter((s) => s.archived === true)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  if (sessions.length === 0) {
    ctrl.pushNotice(t('No archived sessions', '暂无归档会话'), 'warn');
    return;
  }
  const answer = await ctrl.askUser({
    question: t('Unarchive which session? (type to filter)', '撤销哪个会话的归档？（输入即筛选）'),
    options: sessions.map((s) => ({ label: s.id, description: (s.title ?? s.firstUser) ? (s.title ?? s.firstUser)!.slice(0, 60) : t('(no user input)', '（无用户输入）') })),
    filterable: true,
  });
  if (answer.type !== 'selected') {
    ctrl.pushNotice(t('Unarchive cancelled', '已取消撤销归档'));
    return;
  }
  const pick = sessions.find((s) => s.id === answer.labels[0]);
  if (!pick) {
    ctrl.pushNotice(t('No such session: ' + (answer.labels[0] ?? ''), '没有这个会话：' + (answer.labels[0] ?? '')), 'warn');
    return;
  }
  markSessionArchived(dataDir, pick.id, false);
  ctrl.pushNotice(t(`Session ${pick.id} unarchived; /resume to switch to it`, `已撤销 ${pick.id} 的归档；/resume 可切换过去`));
}

/** --continue（规格 D1/D3）：续接最近会话（listSessions mtime 降序首项，对标 CC -c）；无档提示后按新会话继续（不静默吞）。
 *  归档会话滤除（spec §2：与 /resume 主列表同口径——首项在归档面时跳过取下一非归档档） */
export function resumeLatest(ctrl: SessionController): void {
  const dataDir = resolveDataDir(ctrl.root);
  const meta = listSessions(dataDir).filter((s) => s.archived !== true)[0];
  if (!meta) {
    ctrl.pushNotice(t('No saved session to continue; started a fresh one', '没有可续接的已保存会话，已开启新会话'), 'warn');
    return;
  }
  restoreFromSession(ctrl, meta);
}

/** 内核条目 → 静态区消息重建(P3,resume v3 装载面):形态与 live 入档对齐——user 裸文直用;
 *  assistant 终态 md 现渲 ANSI;thinking 折叠摘要行(closeLiveBlock 同形,detail 保全文);
 *  tool call+result 两件(toolCallLine(name,input)/结果全文,CC 配对同形);notice/error→system 行
 *  (error 带 `Error: ` 前缀与 live 同形;安静 notice 同 live 臂不渲染;正文经 sidecar 渲染器——
 *  sidecar 在场→词库值,TUI 无 legacy 表未迁移事件英文原样);run 跳过(状态栏承载)。seq 重建自 1。
 *  meta 显式注入(P2 Task 1 去单例):调用方传 ctrl.runtime.toolDisplay(缺省回落进程级兜底表) */
export function entriesToChatItems(entries: readonly KernelEntry[], mdWidth: () => number, meta?: Readonly<Record<string, ToolDisplayMeta>>): ChatItem[] {
  const items: ChatItem[] = [];
  for (const e of entries) {
    const seq = items.length + 1;
    if (e.kind === 'user') {
      // user 裸文直读(v3 写面单形态,P11-T2 零读侧归一——旧 `> ` 剥前缀随 v2 退役);
      // images 随行透传(图片功能),渲染面显 [Image N] 占位标记
      items.push({ role: 'user', text: e.md, ts: e.ts, seq, ...(e.images !== undefined && e.images.length > 0 ? { images: e.images } : {}) });
      continue;
    }
    if (e.kind === 'assistant') {
      items.push({ role: 'assistant', text: renderMd(e.md, mdWidth()), ts: e.ts, seq, ansi: true });
      continue;
    }
    if (e.kind === 'thinking') {
      items.push({ role: 'thinking', text: `Thought for ${e.seconds ?? 0}s`, detail: e.md, ts: e.ts, seq });
      continue;
    }
    if (e.kind === 'tool') {
      if (isCommandToolEntry(e)) {
        // 斜杠命令内联条目按系统提示重建（与 live 投影同形；不落普通工具两行）；
        // i18n 旁车随档入命令回执通道（sidecar 命中词库优先，否则既有迷你表——零行为变化）
        const ok = e.result?.ok ?? true;
        items.push({
          role: 'system',
          text: e.result !== undefined ? localizeCommandResultText(e.name ?? '', e.result.text, ok, e.i18n) : commandRunningText(e.name ?? '', e.i18n),
          ts: e.ts,
          seq,
          ...(e.result !== undefined && !ok ? { level: 'error' as const } : {}),
        });
        continue;
      }
      items.push({ role: 'tool', kind: 'call', text: toolCallLine(e.name ?? '…', e.input, meta), pending: false, callId: e.callId, ts: e.ts, seq });
      items.push({
        role: 'tool', kind: 'result', text: e.result?.text ?? '…', ok: e.result?.ok ?? true, callId: e.callId, ts: e.ts, seq: items.length + 2,
        // 全量观测随档(P8 result.full):detail 展开与 live 同源——旧档无 full 字段自然缺省
        ...(e.result?.full !== undefined ? { detail: e.result.full } : {}),
      });
      continue;
    }
    if (e.kind === 'error') {
      // P10 前缀归渲染词汇且双语对齐 live 面(内核 md=裸文本);正文经 sidecar 渲染器
      // (P3 恢复面收口,与 live 臂 chat-projection 同构——sidecar 在场→词库值,无旁车英文原样)
      const body = renderNoticeText(e.md, e.i18n, (md) => md);
      items.push({ role: 'system', level: 'error', text: t(`Error: ${body}`, `错误：${body}`), ts: e.ts, seq });
      continue;
    }
    if (e.kind === 'notice') {
      // P10 显示裁定单点(isQuietNotice):机制回执行恢复面同样不渲染——live 臂与 GUI 同源过滤,双端行数一致
      if (isQuietNotice(e.md)) continue;
      // 回执级别映射(D82 批D):warn/error 随档,与 live 臂同源;正文经 sidecar 渲染器
      // (P3 恢复面收口:TUI 无 legacy 表,未迁移事件英文原样=现状)
      items.push({ role: 'system', text: renderNoticeText(e.md, e.i18n, (md) => md), ts: e.ts, seq, ...(e.level !== undefined ? { level: e.level } : {}) });
    }
    // run:跳过(轮统计由状态栏/旁车 meta 承载,静态区无 run 行形态)
  }
  return items;
}

/** 恢复会话（规格 §6 恢复三面;P3 装载序,journal v3）：flush 当前 → 解析目标日志 → 版本守卫(v3) →
 *  三面直注入(链/压缩归 ContextManager;转录=seg 面重建消息区 + 内核 seed 续写;待办/档位归控制器)
 *  → journal 续挂目标档 */
function restoreFromSession(ctrl: SessionController, meta: SessionMeta): void {
  const parsed = parseJournalFile(meta.file);
  const replay = reduceJournal(parsed.events);
  if (replay.version !== 3) {
    ctrl.pushNotice(t('Cannot restore this session: unsupported journal version', '无法恢复该会话：日志版本不受支持'), 'error');
    return;
  }
  // 转录面:seg 行重放 → 消息区重建 + 内核 seed(后续 live 条目 seq 续接,落档零双写)
  const entries = reduceSegRows(parsed.events);
  const messages = entriesToChatItems(entries, () => ctrl.mdWidth(), ctrl.runtime.toolDisplay);
  // 三面还原（直注入不经 pushMsg/订阅——零重复入志、零前缀击穿）：链/压缩归 ContextManager；消息/待办/档位归控制器；UI 现场暂存供 entry 播种
  ctrl.runtime.harness.context.restoreSession({ chain: replay.chain, chainFrom: replay.chainFrom, compacted: replay.compacted });
  // 环境事实行对齐（/resume 与 /rewind 共用本函数）：分档/回退后的链 vs 当前活动根
  // （worktree 翻转行被锚点截掉/跨会话恢复携带他档翻转行）失配即尾追修正——重建上下文不带入错位
  ensureEnvWorkdirFact(ctrl.runtime.harness.context, ctrl.runtime.harness.context.root, ctrl.runtime.harness.safety.activeRoot);
  // 快照回种（spec §4）：落档快照直注入（不重读磁盘,离场变更留首条提交追尾）;旧档无行/坏包
  // 视同不存在——保持 restoreSession 的磁盘现读,并在 attach 后补出生写（快照冻结起点随恢复重建）
  const snapOk = replay.snapshot !== undefined && ctrl.runtime.harness.context.restoreSnapshot(replay.snapshot);
  ctrl.msgSeq = messages.length;
  // 模型选择还原（/model）：档内 modelId 事件末值即目标态（undefined = 回缺省主模型，内芯一并复位）；
  // 配置漂移（id 已不在清单）保持当前不硬切、告警行随状态注入后上屏（注入前 push 会被 replay.messages 吞掉）
  let modelDriftWarn: string | undefined;
  let restoredModelId: string | undefined;
  if (ctrl.modelSwitcher) {
    const ok = ctrl.modelSwitcher.switchTo(replay.modelId);
    restoredModelId = ctrl.modelSwitcher.currentId();
    if (!ok) modelDriftWarn = t(`Saved model "${replay.modelId}" is no longer in settings.json providers; keeping the current model`, `存档模型「${replay.modelId}」已不在 settings.json providers 清单，保持当前模型`);
  }
  ctrl.state = {
    ...ctrl.state,
    messages, // seg 面重建(P3;v2 档无 msg 行,replay.messages 恒空)
    todos: replay.todos,
    status: 'idle',
    ...(replay.tier !== undefined ? { tier: replay.tier } : {}),
    ...(replay.effort !== undefined ? { effort: replay.effort } : {}),
    ...(restoredModelId !== undefined
      ? { modelId: restoredModelId, modelLabel: ctrl.modelSwitcher!.label, ...(ctrl.modelSwitcher!.contextWindow !== undefined ? { modelWindow: ctrl.modelSwitcher!.contextWindow } : { modelWindow: undefined }) }
      : { modelId: undefined, modelLabel: undefined, modelWindow: undefined }),
    approval: undefined,
    live: undefined,
    children: [],
    delegations: [],
    // 板投影先占空位；attach + 会话团队收养后再自 harness 真相源回填（按 journalId 隔离）
    board: emptyBoard(),
  };
  ctrl.restoredUi = { history: replay.history, expandAll: replay.view.expandAll, latestFull: replay.view.latestFull };
  ctrl.kernelSeedForRestore(entries); // 转录面入核:后续 live 条目 seg 行 seq 续接(P3)
  ctrl.queueRestore(reduceSteerRows(parsed.events)); // 等待队列回种(P5):末条 steer 行整列恢复
  ctrl.ensureJournal().attach(meta.id);
  ctrl.bindSessionStores();
  ctrl.state = { ...ctrl.state, board: ctrl.runtime.harness.taskboard.snapshot() };
  // 崩溃档兜底回灌（spec §2）：seg 面有而链没有的在飞窗口归约成链行 appendChain——
  // 走单点故压缩/面板/后续 seed 自动一致；attach 之后执行,回灌行经订阅落 journal chain 行（恢复
  // 即持久化）。正常档窗口恒空、零开销;回灌失败不阻塞 resume——恢复永远可用,只是兜底少一条
  try {
    const crash = entriesToChainSteps(crashWindowEntries(parsed.events));
    if (crash.length > 0) ctrl.runtime.harness.context.appendChain(crash);
  } catch {
    /* 兜底尽力而为:残缺档不阻塞恢复 */
  }
  // 快照出生写回退（spec §4）：旧档无 ctx-snap 行或坏包被拒——磁盘现读即出生写,档尾补新行
  // （必须在 attach 之后——journal 有 id 才落行;置末序与 serve 对等:attach → 崩溃回灌 → 出生写）
  if (!snapOk) ctrl.persistSnapshotRow();
  // 模型配置漂移告警（状态注入后上屏，防被 replay.messages 吞掉）
  if (modelDriftWarn !== undefined) ctrl.pushNotice(modelDriftWarn, 'warn');
  // 横幅在状态注入后上屏（注入前 push 会被 messages 覆盖吞掉）；撕裂场景合并提示，保持「消息 + 单条提示行」
  if (parsed.truncated) {
    ctrl.pushNotice(t('Session restored: ' + meta.id + ' — journal tail was truncated (previous crash?); restored up to the last complete event', '已恢复会话：' + meta.id + '（日志尾部截断，此前可能异常退出；已恢复到最后一条完整事件）'), 'warn');
  } else {
    ctrl.pushNotice(t('Session restored: ' + meta.id, '已恢复会话：' + meta.id));
  }
}

/** /resume 选中后二级动作卡（rewind/fork 规格 §7.2 入口 B）：restore=现行恢复路径；Fork from…=branchFlow 显式源分档——可从任意历史会话分叉，目标无需是当前会话。
 *  不走「先 restore 源会话再 branch」：事件级落盘下中间 restore 会把横幅行追加进源档（违背 §7.2 源会话原地保留）并污染分档前缀 */
async function restoreOrFork(ctrl: SessionController, pick: SessionMeta): Promise<void> {
  const mode = await ctrl.askUser({
    question: t('Restore this session, or fork from it?', '恢复该会话，还是从它分叉？'),
    options: [{ label: 'restore' }, { label: 'Fork from…' }],
  });
  if (mode.type === 'dismissed') {
    ctrl.pushNotice(t('Resume cancelled', '已取消恢复'));
    return;
  }
  const mpick = mode.type === 'custom' ? mode.text.trim() : (mode.labels[0] ?? '');
  if (mpick === 'Fork from…') {
    await branchFlow(ctrl, 'fork', pick);
    return;
  }
  restoreFromSession(ctrl, pick);
}

/** /rewind //fork 共用分支流程（rewind/fork 规格 §7）：锚点选择 → 分档 → 装载 → 代码回退（可选）→ 回执 + 输入回填；
 *  source 缺省=当前会话（/rewind //fork 斜杠入口），显式传入=/resume Fork from… 的任意历史会话（§7.2 入口 B） */
export async function branchFlow(ctrl: SessionController, kind: 'rewind' | 'fork', source?: SessionMeta): Promise<void> {
  const dataDir = resolveDataDir(ctrl.root);
  const srcId = source?.id ?? ctrl.journal?.currentId;
  const srcFile = srcId ? path.join(sessionsDir(dataDir), srcId + '.jsonl') : undefined;
  if (!srcId || !srcFile || !fs.existsSync(srcFile)) {
    ctrl.pushNotice(t(kind === 'rewind' ? 'No journaled session to rewind' : 'No journaled session to fork', kind === 'rewind' ? '当前会话没有可回退的日志' : '当前会话没有可分叉的日志'), 'warn');
    return;
  }
  const parsed = parseJournalFile(srcFile);
  const anchors = listAnchors(parsed);
  if (anchors.length === 0) {
    ctrl.pushNotice(t(kind === 'rewind' ? 'No turns to rewind yet' : 'No turns to fork yet', kind === 'rewind' ? '暂无可回退的任务轮' : '暂无可分叉的任务轮'), 'warn');
    return;
  }
  const a = await ctrl.askUser({
    question: t(kind === 'rewind' ? 'Rewind to which turn?' : 'Fork from which turn?', kind === 'rewind' ? '回退到哪一轮？' : '从哪一轮分叉？'),
    options: anchors.map((x, i) => ({
      label: String(i + 1),
      description: x.text.length > 48 ? x.text.slice(0, 48) + '…' : x.text,
    })),
  });
  if (a.type === 'dismissed') {
    ctrl.pushNotice(t(kind === 'rewind' ? 'Rewind cancelled' : 'Fork cancelled', kind === 'rewind' ? '已取消回退' : '已取消分叉'));
    return;
  }
  const idx = Number.parseInt(a.type === 'custom' ? a.text.trim() : (a.labels[0] ?? ''), 10) - 1;
  const anchor = Number.isInteger(idx) && idx >= 0 && idx < anchors.length ? anchors[idx] : undefined;
  if (!anchor) {
    ctrl.pushNotice(t('No such turn', '没有这一轮'), 'warn');
    return;
  }
  let codeAction = false;
  if (kind === 'rewind') {
    const hasFiles = collectRestorePlan(srcFile, anchor.line).length > 0; // 提示面粗界(真边界=cut+1,申请面下方统一)
    const opts = hasFiles ? ['code and conversation', 'conversation only', 'code only'] : ['conversation only'];
    const b = await ctrl.askUser({
      question: t('What to restore?', '恢复哪些内容？'),
      options: opts.map((label) => ({ label })),
    });
    if (b.type === 'dismissed') {
      ctrl.pushNotice(t('Rewind cancelled', '已取消回退'));
      return;
    }
    const picked = b.type === 'custom' ? b.text.trim() : (b.labels[0] ?? '');
    if (picked === 'code and conversation' || picked === 'code only') codeAction = true;
  } else {
    const c = await ctrl.askUser({
      question: t('Fork a parallel session from this turn?', '从这一轮分叉出平行会话？'),
      options: [{ label: 'fork' }],
    });
    if (c.type === 'dismissed') {
      ctrl.pushNotice(t('Fork cancelled', '已取消分叉'));
      return;
    }
  }
  // 切点单点（D82 批A 与 daemon 对齐，原裸 anchor.line-1 为两处漂移载体）：rewind=rewindCutOfTurn
  // （retractDanglingUser 回撤紧贴切点的悬挂 user 段行——GUI seg 档 user 行先于其 task 链行,裸切
  // 留悬挂 user 行）;fork=forkIncludeCut（「点哪轮 fork 其上全部」=含点击轮整轮——切点若在
  // 点击轮锚点前,点击轮内容不进子档+下轮 user 段行悬挂）。rewind 血缘随 daemon 同款
  // inheritLineage（GUI 回退=同一会话延续,列表不出「↳ rewind from」）
  const turn = anchors.indexOf(anchor) + 1;
  let cutLine: number;
  if (kind === 'rewind') {
    const cut = rewindCutOfTurn(parsed, turn);
    if (cut === undefined) {
      ctrl.pushNotice(t('No such turn', '没有这一轮'), 'warn');
      return;
    }
    cutLine = cut.cut;
  } else {
    cutLine = forkIncludeCut(parsed, anchors, turn);
  }
  let newId: string;
  try {
    newId = branchFrom(dataDir, srcId, cutLine, kind, kind === 'rewind' ? { inheritLineage: true } : undefined); // 切点后行不进新档（规格 §5.2）
  } catch (err) {
    ctrl.pushNotice(t('Branch failed: ' + String((err as Error).message), '分档失败：' + String((err as Error).message)), 'warn');
    return;
  }
  // 续挂新档并切指针（不可变分档：源档零改动；事件级落盘下 restore 无收口写回面）
  ctrl.journal?.attach(newId);
  restoreFromSession(ctrl, { id: newId, file: path.join(sessionsDir(dataDir), newId + '.jsonl'), updatedAt: Date.now() });
  if (kind === 'rewind' && codeAction) {
    const plan = collectRestorePlan(srcFile, cutLine + 1); // 以分支前源档收集（规格 §6.2;切点之后=被丢弃段,daemon 同式）
    const r = applyRestorePlan(ctrl.root, plan, path.join(dataDir, 'sessions', '_blobs'));
    const parts = [
      r.restored.length > 0 ? `${r.restored.length} restored` : '',
      r.removed.length > 0 ? `${r.removed.length} removed` : '',
      r.skipped.length > 0 ? `${r.skipped.length} skipped` : '',
    ].filter(Boolean).join(', ');
    ctrl.pushNotice(t('Code restored to turn start (' + parts + ')', '代码已回退到该轮起点（' + parts + '）'), r.skipped.length > 0 ? 'warn' : undefined);
  }
  const anchorIdx = turn;
  if (kind === 'rewind') {
    ctrl.pushNotice(t(`Rewound to turn ${anchorIdx} — previous timeline kept, /resume to return`, `已回退到第 ${anchorIdx} 轮——原时间线保留，/resume 可回`));
  } else {
    ctrl.pushNotice(t(`Forked new session from turn ${anchorIdx} — source session kept`, `已从第 ${anchorIdx} 轮分叉出新会话——源会话保留`));
  }
  ctrl.state = { ...ctrl.state, backfill: anchor.text }; // 锚点轮输入回填（重发经正常任务提交进链）
  ctrl.notify();
}

/** G14.29 辅助问答流程（/btw /side，对标 Codex side conversation）：fork 整档旁路（side 标记，
 *  列表全滤除）+ 一次性隔离 runtime 跑一轮问答——答案以 ⪽ 旁白落屏，主链上下文零污染。
 *  runtime 用完即弃（mcpClose 收口），不接 UI 事件（旁白由 ctrl.pushMsg 单点承载）。 */
export async function btwFlow(ctrl: SessionController, question: string): Promise<void> {
  const journalId = ctrl.ensureJournal().currentId;
  if (journalId === undefined) {
    ctrl.pushNotice(t('No journaled session to fork', '无已建档会话可 fork'), 'warn');
    return;
  }
  const dataDir = resolveDataDir(ctrl.root);
  let forkId: string;
  try {
    const parsed = parseJournalFile(path.join(sessionsDir(dataDir), journalId + '.jsonl'));
    forkId = branchFrom(dataDir, journalId, parsed.lines.length, 'fork');
  } catch (err) {
    ctrl.pushNotice(t(`Fork failed: ${err instanceof Error ? err.message : String(err)}`, `分档失败：${err instanceof Error ? err.message : String(err)}`), 'warn');
    return;
  }
  writeSessionMeta(dataDir, forkId, { side: true });
  ctrl.pushNotice(t('⪽ side session: thinking on a forked side chain…', '⪽ 辅助会话：fork 旁路思考中…'));
  const rt = createKernelRuntime({ root: ctrl.root, model: ctrl.runtime.harness.model, onEvent: () => {} });
  try {
    rt.harness.context.appendInstructionLine(question);
    const outcome = await rt.runTask(question);
    const reply = (outcome?.reply ?? '').trim();
    ctrl.pushNotice(reply === '' ? t('⪽ side session: no reply', '⪽ 辅助会话：无回复') : `⪽ ${reply}`);
  } catch (err) {
    ctrl.pushNotice(t(`⪽ side failed: ${err instanceof Error ? err.message : String(err)}`, `⪽ 辅助会话失败：${err instanceof Error ? err.message : String(err)}`), 'warn');
  } finally {
    void rt.harness.mcpClose?.().catch(() => undefined);
  }
}
