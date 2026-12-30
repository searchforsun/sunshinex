import { RunSpinner } from '../../components/run-spinner';
import { ArrowUpToLine, ChevronDown, CornerDownRight, GripVertical, Image as ImageIcon, PenLine, Trash2, X } from 'lucide-react';
import { Fragment, useRef, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { t } from '../../i18n';
import { BusyContent } from '../../components/busy';
import { withMinSpin } from '../../ui-util';
import type { Connection } from '../../connection';
import { RefTokenChip, renderMentionSpans, splitBrowserFences } from './mention';
import { useDragSort } from '../../use-drag-sort';
import type { QueueInflightEntry, QueueInflightKind } from './use-queue';

/** 排队 chips 条(D32 第六批批F-2 自 Chat.tsx 平移):折叠摘要行+拖拽排序清单,立即/插入/
 *  放回输入框编辑/删除四动作。台账编辑在场时该行只保留「取消编辑」图标钮,其余行全部动作
 *  保持可点(点另一行编辑=切换编辑行,原编辑行回常态,无全局锁);队列态由 queue 帧实时推
 *  (P5)——动作后快照重拉仅作显式确认(refreshQueued),轮询已退役。开关与队列态 props 注入。
 *  防竞态:立即/插入点击后本条显示转圈(会话标题运行中同款 run-spinner),
 *  直至对应文本落出正文(用户条文本命中);在途期间全部行的四动作禁点(拖拽同锁)。
 *  「立即也要 loading 直到气泡显示出来;暂停时正常恢复,和插入时一样,
 *  避免状态死锁」:①转圈载荷带文本锚(kind+text)——立即行经 cancelSteer 队列帧摘除后转
 *  ghost 行(列表顶部,转圈持续),气泡落出(entryTexts 命中)才撤;seq 重排 recycled 行不再
 *  错锁(实际行转圈要求载荷文本与行文本同源);②暂停竞窗=转圈统一解除(插入
 *  同款),送出侧由 use-queue 提交闸重回队列。③在途状态由 useQueue 会话态持有并注入本组件
 *  （队列仅余一条时点击立即→cancelSteer 清空队列→本组件卸载，组件内 state 会丢 loading） */
interface SteerQueueProps {
  readonly queued: Array<{ seq: number; text: string; images?: string[] }>;
  readonly queueFolded: boolean;
  /** 队列暂停态（「中断同时暂停队列」）：真=首条上侧横幅（暂停说明+继续钮） */
  readonly queuePaused?: boolean;
  /** 横幅「继续」钮：解除暂停（daemon idle 即按序自动发送;running 由收束 gate 接力） */
  readonly onResumeQueue?: () => void | Promise<unknown>;
  readonly setQueueFolded: Dispatch<SetStateAction<boolean>>;
  readonly setQueued: Dispatch<SetStateAction<Array<{ seq: number; text: string; images?: string[] }>>>;
  readonly conn: Connection;
  readonly sessionId: string;
  readonly refreshQueued: () => void;
  readonly pauseAndSend: (q: { seq: number; text: string; images?: string[] }) => void;
  /** 当前编辑中的队列行 seq：该行只保留取消编辑钮，其余行动作全开；null=无编辑 */
  readonly editingSeq?: number | null;
  /** 「放回输入框编辑」交由宿主统一处理:暂存当前输入框原文(含图片)、回填本条文本/图片;
   *  队列行原地保留并进入编辑态(不撤回);点另一行编辑则切换宿主编辑目标 */
  readonly onEditQueued: (q: { seq: number; text: string; images?: string[] }) => void;
  /** 编辑行「取消编辑」:退出编辑态并回填暂存草稿(队列行保持原样) */
  readonly onCancelEdit?: () => void;
  /** 在途条（useQueue 持有——SteerQueue 卸载不丢） */
  readonly inflight: ReadonlyMap<number, QueueInflightEntry>;
  readonly markInflight: (seq: number, kind: QueueInflightKind, text: string) => void;
}

export function SteerQueue(props: SteerQueueProps): JSX.Element {
  const { queued, queueFolded, queuePaused, onResumeQueue, setQueueFolded, setQueued, conn, sessionId, refreshQueued, pauseAndSend, editingSeq = null, onEditQueued, onCancelEdit, inflight, markInflight } = props;
  /** 队列操作锁只对在途送出(立即/插入)生效；编辑态不再锁其他行 */
  const locked = inflight.size > 0;
  const [resuming, setResuming] = useState(false);
  const resume = (): void => {
    if (resuming) return;
    const result = onResumeQueue?.();
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setResuming(true);
      void withMinSpin(Promise.resolve(result)).catch(() => undefined).finally(() => setResuming(false));
    }
  };
  //  「拖动排序要顺滑」:拖动让位(共享 use-drag-sort)——行拖过时其余行按
  // 真实落点平滑滑开,松手清位移像素恒等零跳变;drop 仍走既有本地重排+conn.moveSteer 链
  const sort = useDragSort('y');
  const listRef = useRef<HTMLDivElement>(null);
  /** 行文本渲染单点(排队行/立即 ghost 行同构):⟦token⟧ 围栏折回芯片+mention 高亮;纯图消息
   *  占位(「排队里面不需要显示图片缩略」) */
  const queueText = (text: string): ReactNode =>
    text !== '' ? (
      splitBrowserFences(text).map((seg, i) =>
        'fence' in seg ? (
          <RefTokenChip key={i} inner={seg.label} isTerm={seg.kind === 'text-selection'} content={seg.fence} />
        ) : (
          <Fragment key={i}>{renderMentionSpans(seg.text)}</Fragment>
        ),
      )
    ) : (
      <span className="steer-img-only">
        <ImageIcon size={14} strokeWidth={1.75} aria-hidden="true" />
        {t('(image)', '(图片)')}
      </span>
    );
  /** 立即 ghost 行(帧已摘除、气泡未落):文本不在队列面即在途=送出中,置列表顶(下一发语义) */
  const queuedTexts = new Set(queued.map((x) => x.text));
  const ghosts = [...inflight.entries()].filter(([, p]) => p.kind === 'now' && !queuedTexts.has(p.text));
  return (
        <div className="steer-queue" aria-label="queued messages">
          {/* G14.87 折叠摘要行:嵌条头部(欢迎页 options-bar 同形),折叠只留此行不推高 dock；
              队列清空只剩立即 ghost 转圈时隐藏 0 计数头与折叠态，ghost loading 恒可见 */}
          {queued.length > 0 && (
            <button
              type="button"
              className="steer-fold"
              aria-expanded={!queueFolded}
              onClick={() => setQueueFolded((v) => !v)}
            >
              <span>
                {t('Queued', '排队')} · {queued.length}
              </span>
              <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className={queueFolded ? 'steer-fold-chev up' : 'steer-fold-chev'} />
            </button>
          )}
          {(!queueFolded || queued.length === 0) && (
        <div
          className="steer-list"
          ref={listRef}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const range = sort.drop();
            if (range === null || range.from === range.to) return;
            setQueued((qs) => {
              const arr = [...qs];
              const [m] = arr.splice(range.from, 1);
              arr.splice(range.to, 0, m);
              return arr.map((x, i2) => ({ ...x, seq: i2 }));
            });
            conn.moveSteer(sessionId, range.from, range.to).then(refreshQueued, () => {});
          }}
        >
          {/* 暂停横幅：中断后队列暂停,首条上侧一行说明+右侧「继续」钮
             （无框无图标纯文字）——点击解除暂停,daemon idle 即按序自动发送,running 由收束 gate 接力 */}
          {(queuePaused === true || resuming) && (
            <div className="steer-paused" role="status">
              <span className="steer-paused-text">{t('Session interrupted — the queue is paused.', '由于你中断了会话，队列已暂停。')}</span>
              <button type="button" className="steer-resume" disabled={resuming} aria-busy={resuming} onClick={resume}>
                <BusyContent busy={resuming}>{t('Resume', '继续')}</BusyContent>
              </button>
            </div>
          )}
          {/* 立即 ghost 行(「loading 直到气泡显示出来」):队列帧已摘除但
              气泡未落=送出中,转圈持续;无四动作无拖拽(role=status 呈现) */}
          {ghosts.map(([seq, p]) => (
            <div key={`now-${seq}`} className="steer-row" role="status">
              <span className="steer-grip">
                <GripVertical size={14} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="steer-row-text">{queueText(p.text)}</span>
              <span className="steer-row-actions">
                <RunSpinner preset="ring" label={t('Sending queued message', '正在送出排队消息')} />
              </span>
            </div>
          ))}
          {queued.map((q, i) => {
            const p = inflight.get(q.seq);
            const busy = p !== undefined && p.text === q.text;
            const isEditing = editingSeq === q.seq;
            return (
            <div
              key={q.seq}
              data-sort-item=""
              className={`steer-row${isEditing ? ' editing' : ''}`}
              style={sort.style(i)}
              draggable={!locked}
              onDragStart={(e) => {
                if (locked) {
                  e.preventDefault();
                  return;
                }
                sort.start(i, listRef.current);
                e.dataTransfer.setData('text/steer-seq', String(i));
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={() => {
                if (sort.drag !== null) sort.hover(i);
              }}
              onDragEnd={() => sort.revert()}
            >
              <span className="steer-grip" data-tip={locked ? undefined : t('Drag to reorder', '拖拽调整排序')}>
                <GripVertical size={14} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="steer-row-text">
                {/*  「排队里面不需要显示图片缩略」:队列行不渲缩略图(排队图源
                    直读本地路径,列表里常成破图;纯图消息已由下方「(图片)」占位代表)。
                     「发送到队列就没有 chip 了」:排队态存的是发送期展开档
                     (⟦token⟧ 已围栏化),行渲染与用户气泡同构折叠回芯片(hover 同件) */}
                {queueText(q.text)}
              </span>
              <span className="steer-row-actions">
                {isEditing ? (
                  <>
                    <span className="steer-edit-hint">{t('Editing below', '正在下方编辑')}</span>
                    <button
                      type="button"
                      className="steer-act steer-act-icon"
                      aria-label={t('Cancel edit', '取消编辑')}
                      data-tip={t('Cancel edit', '取消编辑')}
                      disabled={locked}
                      onClick={() => {
                        if (locked) return;
                        onCancelEdit?.();
                      }}
                    >
                      <X size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </>
                ) : busy ? (
                  // 在途=会话标题运行中同款转圈,直至对应文本落出正文(四动作整体让位)
                  <RunSpinner preset="ring" label={t('Sending queued message', '正在送出排队消息')} />
                ) : (
                  <>
                <button
                  type="button"
                  className="steer-act"
                  disabled={locked}
                  data-tip={t('Pause the session and send this now', '暂停会话并立即发送消息')}
                  onClick={() => {
                    markInflight(q.seq, 'now', q.text);
                    void pauseAndSend(q);
                  }}
                >
                  <ArrowUpToLine size={14} strokeWidth={1.75} aria-hidden="true" />
                  {t('Now', '立即')}
                </button>
                <button
                  type="button"
                  className="steer-act"
                  disabled={locked}
                  data-tip={t('Insert this message into the session', '插入消息到会话中')}
                  onClick={() => {
                    markInflight(q.seq, 'insert', q.text);
                    conn.frontSteer(sessionId, q.seq).then(refreshQueued, () => {});
                  }}
                >
                  <CornerDownRight size={14} strokeWidth={1.75} aria-hidden="true" />
                  {t('Insert', '插入')}
                </button>
                <button
                  type="button"
                  className="steer-act steer-act-icon"
                  aria-label={t('Edit in input box', '放回输入框编辑')}
                  data-tip={t('Edit in input box', '放回输入框编辑')}
                  disabled={locked}
                  onClick={() => {
                    if (locked) return;
                    onEditQueued(q);
                  }}
                >
                  <PenLine size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="steer-act steer-act-icon"
                  aria-label={t('Delete', '删除')}
                  data-tip={t('Delete', '删除')}
                  disabled={locked}
                  onClick={() => {
                    setQueued((qs) => qs.filter((x) => x.seq !== q.seq));
                    // 删除同理:本地即消,daemon 侧残留由 refreshQueued 重拉自纠
                    conn.cancelSteer(sessionId, q.seq).catch(() => {});
                  }}
                >
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
                  </>
                )}
              </span>
            </div>
            );
          })}
        </div>
          )}
        </div>
  );
}
