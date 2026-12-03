import { ArrowUpToLine, ChevronDown, CornerDownRight, GripVertical, Image as ImageIcon, PenLine, Trash2 } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { t } from '../../i18n';
import type { Connection } from '../../connection';
import { RefTokenChip, rebuildPickTokens, renderMentionSpans, splitBrowserFences } from './mention';
import { useDragSort } from '../../use-drag-sort';

/** 排队 chips 条(D32 第六批批F-2 自 Chat.tsx 平移):折叠摘要行+拖拽排序清单,立即/插入/
 *  放回输入框编辑/删除四动作。内联编辑退役(2026-10-26 用户裁定:队列编辑统一走输入框——
 *  「放回输入框」带图回填后重发,内联单行 input 承载不了图片附件)。队列态由 queue 帧实时推
 *  (P5)——动作后快照重拉仅作显式确认(refreshQueued),轮询已退役。开关与队列态 props 注入。
 *  2026-10-31 用户裁定防竞态:立即/插入点击后本条显示转圈(会话标题运行中同款 run-spinner),
 *  直至对应文本落出正文(用户条文本命中)或队列帧摘除;期间全部行的四动作禁点(拖拽同锁)。 */
interface SteerQueueProps {
  readonly queued: Array<{ seq: number; text: string; images?: string[] }>;
  readonly queueFolded: boolean;
  /** 队列暂停态（2026-11-23 用户裁定「中断同时暂停队列」）：真=首条上侧横幅（暂停说明+继续钮） */
  readonly queuePaused?: boolean;
  /** 横幅「继续」钮：解除暂停（daemon idle 即按序自动发送;running 由收束 gate 接力） */
  readonly onResumeQueue?: () => void;
  readonly setQueueFolded: Dispatch<SetStateAction<boolean>>;
  readonly setQueued: Dispatch<SetStateAction<Array<{ seq: number; text: string; images?: string[] }>>>;
  readonly conn: Connection;
  readonly sessionId: string;
  readonly refreshQueued: () => void;
  readonly pauseAndSend: (q: { seq: number; text: string; images?: string[] }) => void;
  readonly setInput: Dispatch<SetStateAction<string>>;
  /** 放回输入框编辑时随行回填图片附件(composer 待发态,Chat 持有) */
  readonly setImages: Dispatch<SetStateAction<string[]>>;
  /** 当前会话用户条文本集(2026-10-31 防竞态):立即/插入后该条转圈直至文本命中正文 */
  readonly entryTexts: ReadonlySet<string>;
}

export function SteerQueue(props: SteerQueueProps): JSX.Element {
  const { queued, queueFolded, queuePaused, onResumeQueue, setQueueFolded, setQueued, conn, sessionId, refreshQueued, pauseAndSend, setInput, setImages, entryTexts } = props;
  /** 在途条(立即/插入已点、正文未落):seq 集;任一在途=全部行动作锁定(防连点竞态) */
  const [inflight, setInflight] = useState<ReadonlySet<number>>(() => new Set());
  // 收口:队列帧已摘除(daemon 已消费)或文本命中正文(用户条落出)即撤转圈。
  // 2026-11-29 用户裁定「插入转圈过程中点暂停,也要暂停发送重回队列,避免死锁」:暂停横幅在场
  // (会话已中断,队列暂停)=在途插入不会被注入,文本永不落正文且队列帧不摘——转圈永久锁死全部
  // 动作(死锁本体);此态下在途条一律解除转圈重回普通排队行(条目仍在队列帧=未被消费,四动作恢复)
  useEffect(() => {
    if (queuePaused === true) {
      setInflight((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    setInflight((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<number>();
      for (const seq of prev) {
        const q = queued.find((x) => x.seq === seq);
        if (q === undefined) continue; // 队列帧已摘除
        if (entryTexts.has(q.text.trim())) continue; // 正文已落出
        next.add(seq);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [queued, entryTexts, queuePaused]);
  const markInflight = (seq: number): void => setInflight((s) => (s.has(seq) ? s : new Set(s).add(seq)));
  const locked = inflight.size > 0;
  // 2026-12-04 用户裁定「拖动排序要顺滑」:拖动让位(共享 use-drag-sort)——行拖过时其余行按
  // 真实落点平滑滑开,松手清位移像素恒等零跳变;drop 仍走既有本地重排+conn.moveSteer 链
  const sort = useDragSort('y');
  const listRef = useRef<HTMLDivElement>(null);
  return (
        <div className="steer-queue" aria-label="queued messages">
          {/* G14.87 折叠摘要行:嵌条头部(欢迎页 options-bar 同形),折叠只留此行不推高 dock */}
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
          {!queueFolded && (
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
          {/* 暂停横幅（2026-11-23 用户裁定）：中断后队列暂停,首条上侧一行说明+右侧「继续」钮
             （无框无图标纯文字）——点击解除暂停,daemon idle 即按序自动发送,running 由收束 gate 接力 */}
          {queuePaused === true && (
            <div className="steer-paused" role="status">
              <span className="steer-paused-text">{t('Session interrupted — the queue is paused.', '由于你中断了会话，队列已暂停。')}</span>
              <button type="button" className="steer-resume" onClick={() => onResumeQueue?.()}>
                {t('Resume', '继续')}
              </button>
            </div>
          )}
          {queued.map((q, i) => {
            const busy = inflight.has(q.seq);
            return (
            <div
              key={q.seq}
              data-sort-item=""
              className="steer-row"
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
                {/* 2026-11-26 用户裁定「排队里面不需要显示图片缩略」:队列行不渲缩略图(排队图源
                    直读本地路径,列表里常成破图;纯图消息已由下方「(图片)」占位代表) */}
                {q.text !== '' ? (
                  /* 2026-11-05 用户裁定「发送到队列就没有 chip 了」:排队态存的是发送期展开档
                     (⟦token⟧ 已围栏化),行渲染与用户气泡同构折叠回芯片(hover 同件) */
                  splitBrowserFences(q.text).map((seg, i) =>
                    'fence' in seg ? (
                      <RefTokenChip key={i} inner={seg.label} isTerm={seg.kind === 'text-selection'} content={seg.fence} />
                    ) : (
                      <Fragment key={i}>{renderMentionSpans(seg.text)}</Fragment>
                    ),
                  )
                ) : (
                  <span className="steer-img-only"><ImageIcon size={14} strokeWidth={1.75} aria-hidden="true" />{t('(image)', '(图片)')}</span>
                )}
              </span>
              <span className="steer-row-actions">
                {busy ? (
                  // 在途=会话标题运行中同款转圈,直至对应文本落出正文(四动作整体让位)
                  <span className="run-spinner" aria-label={t('Sending queued message', '正在送出排队消息')} />
                ) : (
                  <>
                <button
                  type="button"
                  className="steer-act"
                  disabled={locked}
                  data-tip={t('Pause the session and send this now', '暂停会话并立即发送消息')}
                  onClick={() => {
                    markInflight(q.seq);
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
                    markInflight(q.seq);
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
                    setQueued((qs) => qs.filter((x) => x.seq !== q.seq));
                    // cancel 失败=daemon 队列保留原条目,下次 refreshQueued 重拉自纠(行重现可再操作)
                    conn.cancelSteer(sessionId, q.seq).catch(() => {});
                    // 队列编辑统一走输入框(2026-10-26 裁定):文本+随行图片一并回填,编辑后重发;
                    // 2026-11-05:回填重 token 化(围栏折回芯片+注册表记账)——q.text 是展开档,
                    // 直灌输入框=裸围栏原文(用户实测截图),重发还会二次展开
                    setInput(q.text === '' ? '' : rebuildPickTokens(q.text));
                    setImages(q.images ?? []);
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
