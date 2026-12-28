import { useContext, useRef, useState } from 'react';
import { useOpenMemory } from './row-view-memory';
import type { ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, GitFork, Undo2 } from 'lucide-react';
import { msg } from '../../i18n';
import { fmtTokens, fmtSpeed, fmtTtft, pathBasename, withMinSpin } from '../../ui-util';
import { messageTimeMs } from '../../ui-util';
import { loadTurnUndone, undonePaths, TurnUndoContext } from './turn-undone-context';
import { useCopyFeedback } from '../../use-copy-feedback';
import type { ChatEntry } from '../../chat-reducer';
import type { TurnFileChange } from '../../../../src/types';
import { FileIcon } from '../../file-icon';
import { ChangeStat, changeCounts } from '../../change-stat';
import { useTurnLatest } from './use-live-changes';
import { useUsageStats } from '../../usage-stats';
import { useUiMode } from '../../ui-mode';
import { BusyContent } from '../../components/busy';

/** 4A-6 测试装配面再导出:TurnLatestContext 与 RunChangesBar 同件消费,
 *  memo 稳定性测试(memo-stability.test.tsx)单点取用 */
export { TurnLatestContext } from './use-live-changes';
export { TurnUndoContext } from './turn-undone-context';

/** run 尾部操作条与变更汇总（D32 批C-1 拆分自 Chat.tsx）：Worked for 时长/复制/分叉钮与
 *  本轮改动文件变更条——纯渲染件，props 注入。行为零变化（Chat.test 为锚）。
 */

/** run 尾部操作条(G11 §6,对标 Codex 回复工具行):复制该条 md/fork 新会话 + 封段统计
 *  (steps·tokens·HH:mm,数据缺省逐项省略)。常显淡灰(截图裁定),钮 hover 提亮。
 *  onFork 收 run 条目键(「fork 显示点击点之上所有记录」):宿主按 run
 *  在转录中的序位换算轮次,分档切在该轮之前——点哪轮,fork 上面的所有记录 */
export function RunFooter({ text, run, onFork }: { text: string; run: ChatEntry | undefined; onFork?: (runKey: string) => void | Promise<unknown> }): JSX.Element {
  const { status, copy } = useCopyFeedback();
  const [forking, setForking] = useState(false);
  const fork = (): void => {
    if (forking || onFork === undefined || run === undefined) return;
    const result = onFork(run.key);
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setForking(true);
      void withMinSpin(Promise.resolve(result)).catch(() => undefined).finally(() => setForking(false));
    }
  };
  const usageOn = useUsageStats(); // 用量统计开关:关=隐步数+tokens,时刻保留
  const time = run?.endedTs !== undefined ? messageTimeMs(run.endedTs) : run?.ts !== undefined ? messageTimeMs(run.ts) : undefined;
  // 「token 速度显示到每轮花费 tokens 后面」:纯解码速度(解码窗=genMs−ttftMs),
  // 一位小数;TTFT 单独拆开(二轮裁定)随行显示平均首字延迟。任一元缺场(旧档/端点不回 completion_tokens)
  // 各自整项隐藏
  const speed = fmtSpeed(run?.completionTokens, run?.genMs, run?.ttftMs);
  const ttft = fmtTtft(run?.ttftMs, run?.ttftRounds);
  return (
    <div className="run-footer">
      <TipButton
        tip={status === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
        label="copy reply"
        icon={status === 'ok' ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
        onClick={() => copy(text)}
      />
      {onFork !== undefined && run !== undefined && <TipButton tip={msg('chat.render.runFork')} label="fork session" icon={<GitFork size={14} strokeWidth={1.75} aria-hidden="true" />} busy={forking} onClick={fork} />}
      {(run?.steps !== undefined || run?.tokens !== undefined || time !== undefined) && (
        <span className="run-stats">
          {usageOn && run?.steps !== undefined && <span>{msg('chat.render.runSteps', { count: run.steps })}</span>}
          {usageOn && run?.tokens !== undefined && <span>{fmtTokens(run.tokens)}</span>}
          {usageOn && speed !== undefined && <span>{speed}</span>}
          {usageOn && ttft !== undefined && <span>{ttft}</span>}
          {time !== undefined && <span>{time}</span>}
        </span>
      )}
    </div>
  );
}

/** G14.100 轮尾变动汇总条(对标 Codex):「N 个文件已更改 +X -Y」折叠条+右侧撤销(整轮);
 *  展开逐文件(图标+名称+目录+±+行尾撤销)。
 *  「每轮修改产生快照写死,快照互不影响,只是当时的快照」冻结渲染:
 *  行=本轮落档记录、行数=冻结 blob 统计(轮内提交不吞、后续轮次不改写)——此前
 *  「∩ 当前 git 变动」动态渲染退役(提交吞数字/跨轮互染两个 bug 的根因);「已撤销」本地退场。
 *  可撤销=有前像且本轮是该文件最后一个改它的轮(后续覆盖=只能看不能撤,服务端 staleness 兜底);
 *  旧档无 checkpoint 数据回退 git restore(HEAD 口径)。撤销二次确认(首击武装 3s) */
export function RunChangesBar({
  changes,
  run,
  onOpenDiff,
  onRestore,
  onOpenTurn,
  onTurnRestore,
  viewScope,
}: {
  changes: ReadonlyArray<{ path: string; status: string; added: number | null; deleted: number | null; newLines?: number }>;
  /** 展开态记忆作用域(视图实例;缺省不持久) */
  viewScope?: string;
  /** 所属 run 条(本轮 diff 寻址/撤销寻址;缺省=旧装配回退 git 语义) */
  run?: Pick<ChatEntry, 'runSeq' | 'turn'>;
  onOpenDiff?: (path: string) => void;
  onRestore?: (path: string) => void | Promise<unknown>;
  /** checkpoint 通道:开本轮单文件 diff 页签 / 前像回写撤销(staleness 结果逐路径回传) */
  onOpenTurn?: (run: number, path: string) => void;
  onTurnRestore?: (run: number, paths: string[]) => Promise<Array<{ path: string; ok: boolean; stale?: boolean; noCheckpoint?: boolean }>>;
}): JSX.Element | null {
  const undoApi = useContext(TurnUndoContext);
  const journalId = undoApi.journalId;
  /** 轮尾变更列表展开态跨虚拟窗重挂持久(按视图作用域+轮 seq) */
  const [open, setOpen] = useOpenMemory(viewScope, `run-changes:${run?.runSeq ?? ''}`);
  const [restored, setRestored] = useState<ReadonlySet<string>>(() =>
    // 撤销持久化(「撤销后聚合行不应再出现」):重挂/切会话回来过滤已撤销行
    new Set(journalId !== '' && run?.runSeq !== undefined ? undonePaths(loadTurnUndone(), journalId, run.runSeq) : []),
  );
  const [stale, setStale] = useState<ReadonlySet<string>>(new Set());
  const [armed, setArmed] = useState<string | null>(null);
  /** 撤销在途键（'all' / row:<path>）：确认后按钮原地 loading 并禁连点 */
  const [undoing, setUndoing] = useState<string | null>(null);
  const armTimer = useRef<number | undefined>(undefined);
  const office = useUiMode() === 'office';
  // 4A-6 hook 顺序收口:useTurnLatest 提前到整轮撤销早退之前——早退面二态翻转(切换会话回来/
  // 撤销持久化落档)曾让 hook 数逐渲染跳变(「Rendered more hooks than during the previous render」)
  const latestByPath = useTurnLatest();
  // 整轮已撤销(持久化)→ 整条不渲染(切会话/重启回来也不复现,用户裁定)
  if (journalId !== '' && run?.runSeq !== undefined && undoApi.isRunUndone(journalId, run.runSeq)) return null;
  // 旧档 runmeta 兼容:目录项(porcelain '?? dir/' 带尾斜杠)不渲染(「文件夹不计入」;daemon 侧 diffChangeSets 已滤,此处兜旧盘档)
  const visible = changes.filter((c) => !c.path.endsWith('/') && !restored.has(c.path));
  const add = visible.reduce((n, c) => n + changeCounts(c).add, 0);
  const del = visible.reduce((n, c) => n + changeCounts(c).del, 0);
  const runSeq = run?.runSeq;
  const turnOf = (path: string): TurnFileChange | undefined => run?.turn?.find((x) => x.path.replaceAll('\\', '/') === path.replaceAll('\\', '/'));
  // 可撤销=有前像 且 本轮是该文件最后一个改它的轮(后续轮次覆盖=只能看不能撤;TurnLatestContext
  // 由全 entries 汇总,服务端 staleness 闸门兜底)
  const undoable = (path: string): boolean => {
    const norm = path.replaceAll('\\', '/');
    const c = turnOf(norm);
    const latest = latestByPath.get(norm);
    return runSeq !== undefined && c !== undefined && (c.before !== undefined || c.beforeDeleted === true) && (latest === undefined || latest === runSeq);
  };
  /** 二次确认武装键:首击武装,3s 内再击执行(审查页 useArm 同款口径);执行返回 Promise 时
   *  以 undoing 键原位 loading 并禁连点,落定复位 */
  const runUndo = (key: string, action: () => void | Promise<unknown>): void => {
    if (undoing !== null) return;
    window.clearTimeout(armTimer.current);
    if (armed === key) {
      setArmed(null);
      const result = action();
      if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
        setUndoing(key);
        void Promise.resolve(result).catch(() => undefined).finally(() => setUndoing(null));
      }
      return;
    }
    setArmed(key);
    armTimer.current = window.setTimeout(() => setArmed(null), 3000);
  };
  const restore = (path: string): void | Promise<void> => {
    if (runSeq !== undefined && undoable(path) && onTurnRestore !== undefined) {
      return onTurnRestore(runSeq, [path]).then((results) => {
        const row = results.find((x) => x.path.replaceAll('\\', '/') === path.replaceAll('\\', '/'));
        if (row !== undefined && row.stale === true) setStale((s) => new Set(s).add(path));
        else if (row === undefined || row.ok) {
          setRestored((s) => new Set(s).add(path));
          if (journalId !== '') undoApi.markPath(journalId, runSeq, path.replaceAll('\\', '/')); // 持久化(重挂不复现)
        }
      });
    }
    const legacy = onRestore?.(path); // 旧档回退:git restore(HEAD 口径)
    const markRestored = (): void => setRestored((s) => new Set(s).add(path));
    if (legacy !== undefined && typeof (legacy as PromiseLike<unknown>).then === 'function') {
      return Promise.resolve(legacy).then(markRestored);
    }
    markRestored();
    return undefined;
  };
  const restoreAll = (key: string): void => {
    runUndo(key, () => {
      if (runSeq !== undefined && onTurnRestore !== undefined) {
        const checkpointPaths = visible.filter((c) => undoable(c.path)).map((c) => c.path);
        const legacyPaths = visible.filter((c) => !undoable(c.path)).map((c) => c.path);
        const legacyPending: Array<Promise<unknown>> = [];
        if (checkpointPaths.length > 0) {
          legacyPending.push(onTurnRestore(runSeq, checkpointPaths).then((results) => {
            const okSet = new Set<string>();
            const staleSet = new Set<string>();
            for (const r of results) {
              const norm = r.path.replaceAll('\\', '/');
              if (r.stale === true) staleSet.add(norm);
              else if (r.ok) okSet.add(norm);
            }
            setStale((s) => new Set([...s, ...staleSet]));
            setRestored((s) => new Set([...s, ...okSet]));
            // 全部行落定后整条标记撤销(持久化,重挂/切会话不再复现,用户裁定)
            if (journalId !== '' && okSet.size + staleSet.size === results.length && staleSet.size === 0) undoApi.markRun(journalId, runSeq);
          }));
        }
        // 旧档行全撤也标整条(无 checkpoint 面,成功即成)
        if (checkpointPaths.length === 0 && legacyPaths.length > 0 && journalId !== '') undoApi.markRun(journalId, runSeq);
        for (const p of legacyPaths) {
          const r = onRestore?.(p);
          if (r !== undefined && typeof (r as PromiseLike<unknown>).then === 'function') {
            legacyPending.push(Promise.resolve(r).then(() => setRestored((s) => new Set(s).add(p))));
          } else {
            setRestored((s) => new Set(s).add(p));
          }
        }
        return legacyPending.length > 0 ? Promise.all(legacyPending).then(() => undefined) : undefined;
      }
      const pending: Array<Promise<void>> = [];
      for (const c of visible) {
        const r = restore(c.path);
        if (r !== undefined) pending.push(r);
      }
      return pending.length > 0 ? Promise.all(pending).then(() => undefined) : undefined;
    });
  };
  const openDiff = (path: string): void => {
    if (runSeq !== undefined && onOpenTurn !== undefined) onOpenTurn(runSeq, path);
    else onOpenDiff?.(path); // 旧装配/旧档回退审查页
  };
  if (office || visible.length === 0) return null; // 办公模式不显示代码变动(ui-mode.ts)
  return (
    <div className="run-changes" aria-label={msg('chat.render.runChangesAria')}>
      <div className="run-changes-head">
        <button type="button" className="run-changes-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" /> : <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />}
          <span>
            {msg('chat.render.runFilesChanged', { count: visible.length })}
          </span>
          <span className="run-changes-stat">
            <ChangeStat add={add} del={del} />
          </span>
        </button>
        <button
          type="button"
          className={`run-changes-undo${armed === 'all' || undoing === 'all' ? ' arm' : ''}`}
          data-tip={armed === 'all' ? msg('tabs.common.confirmAgain') : msg('chat.render.runRevertAll')}
          disabled={undoing !== null}
          aria-busy={undoing === 'all'}
          onClick={() => restoreAll('all')}
        >
          <BusyContent busy={undoing === 'all'}>
            <Undo2 size={14} strokeWidth={1.75} aria-hidden="true" />
            {msg('chat.render.runUndo')}
          </BusyContent>
        </button>
      </div>
      <div className={`run-changes-list${open ? ' open' : ''}`}>
        <div className="run-changes-list-clip">
          <div className="run-changes-list-pad">
          {visible.map((c) => {
            const norm = c.path.replaceAll('\\', '/');
            const base = pathBasename(norm);
            const dir = norm.slice(0, norm.length - base.length);
            const isStale = stale.has(c.path);
            // 被后续轮次覆盖=只能看不能撤:仅限有前像的 checkpoint 行——
            // 无前像旧档行(bash 改动)不受影响,照走 git restore 回退
            const superseded = (() => {
              const c = turnOf(norm);
              return c !== undefined && (c.before !== undefined || c.beforeDeleted === true) && !undoable(norm);
            })();
            const armKey = `row:${c.path}`;
            const isArmed = armed === armKey || undoing === armKey;
            return (
              <div
                key={c.path}
                className="run-changes-row clickable"
                role="button"
                tabIndex={0}
                onClick={() => openDiff(c.path)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDiff(c.path); } }}
              >
                <FileIcon path={c.path} />
                <span className="run-changes-name">{base}</span>
                <span className="run-changes-dir">{dir}</span>
                <span className="run-changes-stat">
                  <ChangeStat {...changeCounts(c)} />
                </span>
                <button
                  type="button"
                  className={`run-changes-undo-row${isArmed ? ' arm' : ''}`}
                  disabled={isStale || superseded || undoing !== null}
                  aria-busy={undoing === armKey}
                  data-tip={
                    isStale || superseded
                      ? msg('chat.render.runOverwritten')
                      : armed === armKey
                        ? msg('tabs.common.confirmAgain')
                        : msg('tabs.turndiff.revertFile')
                  }
                  onClick={(e) => { e.stopPropagation(); runUndo(armKey, () => restore(c.path)); }}
                >
                  <BusyContent busy={undoing === armKey}>
                    <Undo2 size={14} strokeWidth={1.75} aria-hidden="true" />
                    {msg('chat.render.runUndo')}
                  </BusyContent>
                </button>
              </div>
            );
          })}
          </div>
        </div>
      </div>
    </div>
  );
}/** 统一图标钮(G11 §8):纯图标 + data-tip Tooltip(视觉层)+ aria-label(可达性/查询锚)。
 *  不用原生 title;复制成功反馈由调用面换 icon/tip,本组件无状态 */
export function TipButton({ tip, label, icon, onClick, className, busy = false }: { tip: string; label: string; icon: ReactNode; onClick?: () => void; className?: string; busy?: boolean }): JSX.Element {
  return (
    <button
      type="button"
      className={className !== undefined ? `sx-tip ${className}` : 'sx-tip'}
      aria-label={label}
      aria-busy={busy || undefined}
      data-tip={tip}
      disabled={busy}
      onClick={onClick}
    >
      <BusyContent busy={busy}>{icon}</BusyContent>
    </button>
  );
}


