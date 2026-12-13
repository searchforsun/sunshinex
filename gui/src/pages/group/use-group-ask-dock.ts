import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Connection } from '../../connection';
import type { GuiAskReq, SunxGroupMemberRow } from '../../connection-types';
import type { AskPick } from '../chat/PendingCards';
import { useAskCursor } from '../chat/AskPager';

/**
 * 群页 ask 卡交互面（D73 主动清偿批,use-group-* 钩族同径自 GroupChatPage 迁出）：来源成员收集、
 * 分页游标、弹窗量高让位、选项草稿、回执路由与撤卡——GroupChatPage 保留宿主态（detail/members
 * 快照与摘除回调）,本钩持交互态。回答走 /ask/:pid/reply（与成员会话同一 pid,两边同步）。
 */
export interface GroupAskDock {
  /** ask 卡清单：来源成员 + pid（成员快照 asks 扁平化,members 变化重导出） */
  askItems: Array<{ pid: string; req: GuiAskReq; member: SunxGroupMemberRow }>;
  /** 分页游标（D114 批1:集合缩小回写自愈） */
  askCur: number;
  setAskIdx: Dispatch<SetStateAction<number>>;
  /** 弹窗实测高度（2026-11-28 十轮「ask 卡覆盖正文」让位,量不到=0） */
  askH: number;
  askDockRef: RefObject<HTMLDivElement | null>;
  askPicks: Record<string, AskPick>;
  setAskPick(pid: string, patch: Partial<AskPick>): void;
  answerAsk(pid: string, answer: Parameters<Connection['replyAsk']>[1]): Promise<void>;
  submitAsk(item: { pid: string }): void;
}

export function useGroupAskDock(opts: {
  conn: Connection;
  members: SunxGroupMemberRow[];
  onError(msg: string): void;
  /** 回执成功/404 撤卡：宿主从成员快照摘除该 pid（detail 面归宿主,钩内零触） */
  onAskGone(pid: string): void;
}): GroupAskDock {
  const { conn, members, onError, onAskGone } = opts;
  /** ask 选项草稿（每 pid 独立,撤卡随删） */
  const [askPicks, setAskPicks] = useState<Record<string, AskPick>>({});
  /** ask 弹窗高度（2026-11-28 十轮「ask 卡覆盖正文」）：实测高度回填滚动区底部内距,
   *  正文不再被弹窗盖住（量不到=0,不改变原内距） */
  const [askH, setAskH] = useState(0);
  const askDockRef = useRef<HTMLDivElement | null>(null);
  /** 群页 ask 卡：来源成员 + 与成员会话同一 pid（回答走 /ask/:pid/reply，两边同步） */
  const askItems = useMemo<Array<{ pid: string; req: GuiAskReq; member: SunxGroupMemberRow }>>(
    () => members.flatMap((member) => (member.asks ?? []).map((a) => ({ pid: a.pid, req: a.req, member }))),
    [members],
  );
  const { setIdx: setAskIdx, cur: askCur } = useAskCursor(askItems.length); // D114 批1:游标+钳制单点(集合缩小回写自愈)
  // ask 弹窗高度让位（2026-11-28 十轮）：挂载/内容变化即量高,滚区底部内距=基础+弹窗高
  useEffect(() => {
    const el = askDockRef.current;
    if (el === null) {
      setAskH(0);
      return;
    }
    const apply = (): void => setAskH(Math.ceil(el.getBoundingClientRect().height) + 8);
    apply();
    const ro = new ResizeObserver(apply);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [askItems.length]);

  const setAskPick = useCallback((pid: string, patch: Partial<AskPick>): void => {
    setAskPicks((prev) => ({ ...prev, [pid]: { ...(prev[pid] ?? { labels: [], custom: '' }), ...patch } }));
  }, []);
  const dropAsk = useCallback((pid: string): void => {
    setAskPicks((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    onAskGone(pid);
  }, [onAskGone]);
  const answerAsk = useCallback(async (pid: string, answer: Parameters<Connection['replyAsk']>[1]): Promise<void> => {
    try {
      await conn.replyAsk(pid, answer);
      dropAsk(pid);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // 404（词边界，防消息正文撞号）=已在成员会话里回答/已过期：撤卡即可；其余真错误保留卡并提示。
      // 与主会话 dock「任意失败移卡」口径有意分立——群页卡以成员快照轮询对账兜底，可重试错误不丢卡
      if (/404/.test(msg)) dropAsk(pid);
      else onError(msg);
    }
  }, [conn, dropAsk, onError]);
  const submitAsk = useCallback((item: { pid: string }): void => {
    const pick = askPicks[item.pid] ?? { labels: [], custom: '' };
    const custom = pick.custom.trim();
    if (custom !== '') { void answerAsk(item.pid, { type: 'custom', text: custom }); return; }
    if (pick.labels.length > 0) void answerAsk(item.pid, { type: 'selected', labels: pick.labels });
  }, [answerAsk, askPicks]);

  return { askItems, askCur, setAskIdx, askH, askDockRef, askPicks, setAskPick, answerAsk, submitAsk };
}
