import { useCallback, useEffect, useRef, useState } from 'react';
import type { Connection } from '../../connection';
import type { ChatState } from '../../chat-reducer';
import { appendUserMessage, applyChatEvent } from '../../chat-reducer';
import { isSubmitBusy } from '../../ui-util';

/** 队列在途条（立即/插入已点、气泡未落）：文本锚双职责——实际行转圈要求文本同源（seq 重排不错锁），
 *  ghost 行（立即经 cancelSteer 帧摘除后）自带文本渲染到气泡落出 */
export type QueueInflightKind = 'now' | 'insert';
export interface QueueInflightEntry {
  kind: QueueInflightKind;
  text: string;
}

/** 队列面 hook（D32 批B 拆分自 Chat.tsx）：steering 排队 chips 的状态与动作——refreshQueued 快照
 *  回显、pauseAndSend「暂停当前轮并立即发送」、排队条目的本地增删与折叠。会话流可见化（setChat）
 *  与 @ 展开依赖由 Chat 注入；行为零变化（Chat.pause-send.test 为锚）。 */
export function useQueue(
  conn: Connection,
  sessionId: string,
  root: string | undefined,
  resolveFileRef: (name: string) => string | undefined,
  expandFileRefs: (text: string, root: string | undefined, resolve?: (name: string) => string | undefined) => string,
  setChat: React.Dispatch<React.SetStateAction<ChatState>>,
  entryTexts: ReadonlySet<string>,
): {
  queued: Array<{ seq: number; text: string; images?: string[] }>;
  setQueued: React.Dispatch<React.SetStateAction<Array<{ seq: number; text: string; images?: string[] }>>>;
  queueFolded: boolean;
  setQueueFolded: React.Dispatch<React.SetStateAction<boolean>>;
  /** 队列暂停态（「中断同时暂停队列」）：真=收束不自动发出,面板显示暂停横幅 */
  queuePaused: boolean;
  setQueuePaused: React.Dispatch<React.SetStateAction<boolean>>;
  /** 暂停（输入框停止钮联动）：置本地态 + daemon 暂停端点（快照重拉自纠） */
  pauseQueue: () => void;
  /** 恢复（横幅「继续」钮）：daemon 解除暂停（idle 即按序续发）+ 本地态清 + 快照重拉 */
  resumeQueue: () => Promise<void>;
  refreshQueued: () => void;
  pauseAndSend: (q: { seq: number; text: string; images?: string[] }) => Promise<void>;
  /** 立即/插入在途条（loading 锚）：状态提在会话面而非 SteerQueue 内部——队列清空转圈期
   *  SteerQueue 会卸载（dock 条件渲染），组件内 state 随卸载丢失=点击立即无 loading 根因 */
  inflight: ReadonlyMap<number, QueueInflightEntry>;
  markInflight: (seq: number, kind: QueueInflightKind, text: string) => void;
} {
  /** 排队插话 chips(G10-C4;snapshot.queued 回显,撤回即本地移除);images=随行图片附件(快照直映) */
  const [queued, setQueued] = useState<Array<{ seq: number; text: string; images?: string[] }>>([]);
  /** G14.87 队列条折叠:折叠只留摘要行,不推高 dock(正文让位) */
  const [queueFolded, setQueueFolded] = useState(false);
  /** 队列暂停态：快照播种 + 停止钮/横幅钮本地直置（权威态随快照重拉自纠） */
  const [queuePaused, setQueuePaused] = useState(false);
  /** 在途条（立即/插入已点、气泡未落）：会话态持有——SteerQueue 随队列清空卸载不丢 loading */
  const [inflight, setInflight] = useState<ReadonlyMap<number, QueueInflightEntry>>(() => new Map());
  // 收口：文本命中正文（用户气泡落出）即撤转圈；插入另「队列文本面已无此条」即撤（帧摘除=已收编消费）；
  // 立即帧摘除不清（ghost 行承载到气泡落出）；暂停态在途一律解除（插入/立即同款竞窗裁定）
  useEffect(() => {
    if (queuePaused) {
      setInflight((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }
    setInflight((prev) => {
      if (prev.size === 0) return prev;
      const queuedTexts = new Set(queued.map((x) => x.text));
      const next = new Map<number, QueueInflightEntry>();
      for (const [seq, p] of prev) {
        if (entryTexts.has(p.text.trim())) continue;
        if (p.kind === 'insert' && !queuedTexts.has(p.text)) continue;
        next.set(seq, p);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [queued, entryTexts, queuePaused]);
  const markInflight = useCallback((seq: number, kind: QueueInflightKind, text: string): void => {
    setInflight((s) => (s.has(seq) ? s : new Map(s).set(seq, { kind, text })));
  }, []);
  /** 暂停态镜像（pauseAndSend 异步流提交闸读取）：pauseQueue/resumeQueue 即时同步（点击拍落 ref，
   *  免等 effect 帧），快照/横幅等 setState 路径走下方 effect 兜底镜像 */
  const queuePausedRef = useRef(false);
  useEffect(() => {
    queuePausedRef.current = queuePaused;
  }, [queuePaused]);
  /** G14.83 队列操作后同步 daemon 快照(seq 会重排) */
  const refreshQueued = useCallback((): void => {
    conn.sessionSnapshot(sessionId, undefined, { bumpSeq: false }).then(
      (s2) => {
        setQueued(s2.queued ?? []);
        setQueuePaused(s2.queuePaused === true);
      },
      () => {},
    );
  }, [conn, sessionId]);
  /** 暂停（输入框停止钮联动）：daemon 置暂停态 + 本地态即切（横幅即时出现,快照重拉权威自纠）；
   *  ref 即时同步（pauseAndSend 提交闸读镜像,点击拍即生效） */
  const pauseQueue = useCallback((): void => {
    queuePausedRef.current = true;
    setQueuePaused(true);
    conn.queuePause(sessionId).catch(() => {});
  }, [conn, sessionId]);
  /** 恢复（横幅「继续」钮）：daemon 解除暂停（idle 即按序自动发送）+ 本地态清 + 快照重拉;
   *  返回 Promise 供横幅钮在途原地 loading */
  const resumeQueue = useCallback((): Promise<void> => {
    queuePausedRef.current = false;
    setQueuePaused(false);
    // 先落 daemon 恢复再拉快照:并发发出时快照可能先于 POST 处理,读回旧 queuePaused=true
    // 把横幅又点亮(「继续发送队列后暂停行突然再现」竞窗根修)
    return conn.queueResume(sessionId).then(() => refreshQueued(), () => {});
  }, [conn, sessionId, refreshQueued]);
  /** G14.83 暂停当前轮并立即发送本条:撤队列→中断当前 run→等 idle→作为新任务提交。
   *  「点击立即=行转圈 loading,等真正停止了再发布消息」(2026-12-22 用户裁定,插入同款
   *  可视契约,符合直觉):转圈期不落乐观气泡——气泡只随真正提交落位(G14.89 本地回显,
   *  submit 后 entryTexts 命中才撤转圈),无「点击即落、reseed 再补」的补丁链。
   *  三路收口:①暂停竞窗(「暂停时正常恢复,和插入时一样,避免状态死锁」,插入同款裁定):
   *  转圈期点停止(停止钮联动队列暂停)→不送出,原条重回队列,转圈由暂停态统一解除;
   *  ②压缩(compacting=true)→零回显,daemon 压缩完成后广播 user 帧落气泡(气泡不抢在
   *  压缩提示前面,submitText 同一裁定);③提交失败→回显+error 条可见化(静默即消息无声丢失)。
   *  409 临界窗(busy,同 submitText 裁定)→steer 转队列承接,队列 chips 即时归位 */
  const pauseAndSend = useCallback(
    async (q: { seq: number; text: string; images?: string[] }): Promise<void> => {
      await conn.cancelSteer(sessionId, q.seq).catch(() => {}); // 撤队列失败不阻断:条目仍在本地+快照重拉自纠,重复撤幂等
      await conn.sessionInterrupt(sessionId).catch(() => {}); // 中断失败不阻断:下方 snapshot 等 idle 兜底,仍未停则 submit 409 倒 error 条
      //  立即暂停:run 信号已穿透前台阻塞面(exec 收割/模型中止/task_wait 穿透),
      // 收束通常亚秒;窗口放宽到 10s(40×250)覆盖在途模型调用收尾——旧 3s 窗在慢收尾下
      // 强行 submit 撞 409(「暂停并发送」反成错误条)。仍未 idle 则照旧 submit 面如实倒错;
      // 转圈期暂停翻转即早退(送出闸下方改重回队列,免白等 10s)
      for (let i = 0; i < 40; i += 1) {
        if (queuePausedRef.current === true) break;
        const snap = await conn.sessionSnapshot(sessionId, undefined, { bumpSeq: false }).catch(() => undefined);
        if (snap !== undefined && snap.status === 'idle') break;
        await new Promise((r) => setTimeout(r, 250));
      }
      // 提交闸:转圈期队列被暂停(停止钮联动)→ 不送出重回队列
      if (queuePausedRef.current === true) {
        await conn.sessionSteer(sessionId, q.text, q.images).catch(() => {});
        refreshQueued();
        return;
      }
      const echo = (): void => {
        setChat((c) => appendUserMessage(c, q.text, undefined, q.images));
      };
      try {
        const res = await conn.sessionSubmit(sessionId, expandFileRefs(q.text, root, resolveFileRef), q.images);
        // compacting=true：daemon 先压缩、压缩完成后广播 user 帧落气泡（气泡不抢在压缩提示前面）
        if (res?.compacting !== true) echo();
      } catch (err: unknown) {
        // 临界窗 busy 409(同 submitText:收束尾窗撞 busy,2026-12-22 用户裁定「不报,走队列」)：
        // steer 转队列承接(轮收束 daemon 自动发出),队列 chips 即时归位,零错误条零气泡;
        // 其余失败(网络断等)必须可见——静默即「暂停并发送」的消息无声丢失,回显+错误条
        if (isSubmitBusy(err)) {
          await conn.sessionSteer(sessionId, q.text, q.images).catch(() => {});
          refreshQueued();
          return;
        }
        echo();
        setChat((c) => applyChatEvent(c, { type: 'error', text: err instanceof Error ? err.message : String(err), ts: Date.now() }));
      }
    },
    [conn, sessionId, root, resolveFileRef, expandFileRefs, setChat, refreshQueued],
  );
  return { queued, setQueued, queueFolded, setQueueFolded, queuePaused, setQueuePaused, pauseQueue, resumeQueue, refreshQueued, pauseAndSend, inflight, markInflight };
}
