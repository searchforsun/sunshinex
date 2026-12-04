import { useCallback, useEffect, useRef, useState } from 'react';
import type { Connection } from '../../connection';
import type { SunxGroupDetail, SunxRoomMessage } from '../../connection-types';
import { rAFConverge } from '../../ui-util';

// D114 批5 拆分件（docs/TECH-DEBT-LOG.md D114；房间数据面）：群房间装载/轮询/分页/滚动驻留自
// GroupChatPage.tsx 迁出——detail/messages/cursor/hasMore/loading/error 态、mergeMessages/poll/
// loadInitial/loadOlder/revealSeq、滚动快照存档与回场锚对齐（saveScrollSnapshot/onScroll）、
// 三缓存中的房间缓存与滚动驻留两 Map（草稿 Map 留宿主——composer 面）。装配期 effect 拆分纪律：
// 房间面 hydrate+loadInitial+滚动存档清理随本 hook，composer 面复位（草稿恢复/命令·模型清单拉取）
// 留宿主平行 effect——同一 deps 两 effect 按声明序执行，与原单 effect 内序语义等价（loadInitial
// 本就 fire-and-forget,其回包晚于所有 effect）。DOM refs（scrollRef/nodeBySeq）留宿主（JSX 直写）,
// 经 opts 注入 hook 消费。

/** 群房间缓存（2026-11-28 九轮「为什么每次进入群聊都有加载的状态,不走内存吗」）：模块级按
 *  groupId 存 detail/messages/cursor/hasMore（群草稿/滚动驻留同口径）——重进即用缓存渲染
 *  （无「Group」过渡态）,轮询后台刷新;daemon 侧房间变化经 poll reset 自纠。 */
export const groupRoomCache = new Map<string, { detail: SunxGroupDetail; messages: SunxRoomMessage[]; cursor: number; hasMore: boolean }>();
/** 群聊滚动位置驻留（2026-11-28 七轮「上次显示到哪里,再切回时定位到哪里,不要一直定位到底部」）：
 *  模块级按 groupId 存「锚消息 seq+视口内偏移+scrollTop 兜底」（群草稿驻留同口径）——群条目带
 *  content-visibility 估算高度,裸 scrollTop 回放会被水合顶偏,恢复走锚节点对齐+rAFConverge 收敛。 */
export const groupScrolls = new Map<string, { seq: number; rel: number; top: number }>();
/** 群视图缓存帽（D114 批2）：三 Map 同帽逐最旧插入项（Map 保序;当前群豁免——挂载即读缓存,
 *  逐到在座群=回「加载中」过渡态,九轮缓存裁定要防的正是它）。上限 GROUP_CACHE_CAP 按会话驻留
 *  座三倍口径——群页独占整页,单用户同时活跃群有限。 */
const GROUP_CACHE_CAP = 12;
export function capGroupCache<T>(map: Map<string, T>, keep?: string): void {
  while (map.size > GROUP_CACHE_CAP) {
    let victim: string | undefined;
    for (const k of map.keys()) {
      if (k !== keep) {
        victim = k;
        break;
      }
    }
    if (victim === undefined) return; // 只剩 keep（size≤CAP 才可能）——守卫防死循环
    map.delete(victim);
  }
}
/** 群草稿驻留（2026-11-28 五轮移植主对话「切会话草稿不丢」）：模块级按 groupId 存 input/images
 *  （App 生命周期内,驻留座同口径）；切群/关页再回不丢草稿，提交通后由保活 effect 落空值。
 *  composer 面（宿主私有）—— ROOM/SCROLL 两 Map 随房间面在本件。 */
export const groupDrafts = new Map<string, { input: string; images: string[]; contents?: Array<[string, string]> }>();
/** 测试复位缝（resetTitleCacheForTests 先例）：三 Map 模块级跨用例残留的显式清档口；
 *  GroupChatPage 原位再导出保测试导入面。 */
export function resetGroupChatCachesForTests(): void {
  groupRoomCache.clear();
  groupScrolls.clear();
  groupDrafts.clear();
}

export function useGroupRoom(opts: {
  conn: Connection;
  groupId: string;
  /** 查询侧栏开态（poll 失败静默判据——查询面自管错误条,轮询失败不打断浏览） */
  searchOpen: boolean;
  scrollRef: React.MutableRefObject<HTMLDivElement | null>;
  nodeBySeq: React.MutableRefObject<Map<number, HTMLDivElement>>;
}): {
  detail: SunxGroupDetail | null;
  setDetail: React.Dispatch<React.SetStateAction<SunxGroupDetail | null>>;
  messages: SunxRoomMessage[];
  setMessages: React.Dispatch<React.SetStateAction<SunxRoomMessage[]>>;
  cursorRef: React.MutableRefObject<number>;
  hasMore: boolean;
  setHasMore: React.Dispatch<React.SetStateAction<boolean>>;
  loading: boolean;
  error: string;
  setError: React.Dispatch<React.SetStateAction<string>>;
  activeSeq: number | null;
  setActiveSeq: React.Dispatch<React.SetStateAction<number | null>>;
  atBottom: boolean;
  atBottomRef: React.MutableRefObject<boolean>;
  mergeMessages: (incoming: SunxRoomMessage[], reset: boolean) => void;
  poll: () => Promise<void>;
  loadOlder: () => Promise<void>;
  revealSeq: (seq: number) => Promise<void>;
  onScroll: () => void;
} {
  const { conn, groupId, searchOpen, scrollRef, nodeBySeq } = opts;
  const cachedRoom = groupRoomCache.get(groupId);
  const [detail, setDetail] = useState<SunxGroupDetail | null>(() => cachedRoom?.detail ?? null);
  const [messages, setMessages] = useState<SunxRoomMessage[]>(() => cachedRoom?.messages ?? []);
  const [cursor, setCursor] = useState(() => cachedRoom?.cursor ?? 0);
  const [hasMore, setHasMore] = useState(() => cachedRoom?.hasMore ?? false);
  const [loading, setLoading] = useState(() => cachedRoom === undefined);
  const [error, setError] = useState('');
  const [activeSeq, setActiveSeq] = useState<number | null>(null);
  /** 回到底部钮显隐（2026-11-28 三轮裁定「发送按钮正上方要有回到底部按钮」）：非贴底(80px 同主对话)即显 */
  const [atBottom, setAtBottom] = useState(true);
  const cursorRef = useRef(0);
  /** 4B-3 详情 rev 水位：轮询判等单点（同 rev 即短路）;NaN=未种/rev 缺席（旧 daemon 退化为逐拍刷新） */
  const detailRevRef = useRef<number>(Number.NaN);
  const messagesRef = useRef<SunxRoomMessage[]>([]);
  const atBottomRef = useRef(true);
  /** run 收尾跳高亮自灭定时器（revealSeq 3s 自灭） */
  const jumpTimerRef = useRef<number | undefined>(undefined);
  /** 滚动快照节流水位（500ms 一档） */
  const lastSnapRef = useRef(0);

  useEffect(() => { cursorRef.current = cursor; }, [cursor]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  // 房间缓存写入（与上行恢复配对）：装载/轮询刷新即落缓存,重进零过渡态
  useEffect(() => {
    if (detail === null) return;
    capGroupCache(groupRoomCache, groupId);
    groupRoomCache.set(groupId, { detail, messages, cursor, hasMore });
  }, [groupId, detail, messages, cursor, hasMore]);

  const mergeMessages = useCallback((incoming: SunxRoomMessage[], reset: boolean): void => {
    if (reset) {
      setMessages(incoming);
      return;
    }
    setMessages((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]));
      for (const m of incoming) map.set(m.id, m);
      return [...map.values()].sort((a, b) => a.seq - b.seq);
    });
  }, []);

  const poll = useCallback(async (): Promise<void> => {
    try {
      const r = await conn.sunxGroupMessages(groupId, { after: cursorRef.current });
      if (r.reset === true) {
        mergeMessages(r.messages, true);
      } else if (r.messages.length > 0) {
        mergeMessages(r.messages, false);
      }
      // 游标无变化不 setState（2026-11-30 群聊卡顿轮）：旧实现每拍 setCursor=每 1.5s 整页重渲
      if (r.cursor !== cursorRef.current) {
        setCursor(r.cursor);
        cursorRef.current = r.cursor;
      }
      setHasMore((v) => (r.reset === true ? r.hasMore : v));
    } catch (e) {
      // 查询侧栏开着时静默（错误条属查询面自管,轮询失败不打断浏览）；关着=常规轮询失败可见化
      if (!searchOpen) setError(e instanceof Error ? e.message : String(e));
    }
  }, [conn, groupId, mergeMessages, searchOpen]);

  const loadInitial = useCallback(async (): Promise<void> => {
    // 有房间缓存不置装载态（2026-11-28 九轮「不走内存吗」）：缓存已在渲染,刷新静默进行
    setLoading(groupRoomCache.get(groupId) === undefined);
    setError('');
    try {
      const [d, r] = await Promise.all([
        conn.sunxGroupDetail(groupId),
        conn.sunxGroupMessages(groupId, { limit: 200 }),
      ]);
      setDetail(d);
      // 4B-3：装载即种 rev 水位——随后轮询同 rev 直接短路（不重 setDetail）
      detailRevRef.current = typeof d.rev === 'number' ? d.rev : Number.NaN;
      // 滚动位置恢复（2026-11-28 七轮）：上次离开时的 scrollTop 初载回放（内容高度基本同构）；
      // 无存档=贴底跟随（atBottomRef 缺省 true,跟随 effect 兜底）。有存档先落非贴底——
      // 否则首帧 [messages] 跟随 effect 抢先跳底,rAF 恢复被顶掉
      const saved = groupScrolls.get(groupId);
      if (saved !== undefined) atBottomRef.current = false;
      setMessages(r.messages);
      setCursor(r.cursor);
      cursorRef.current = r.cursor;
      setHasMore(r.hasMore);
      if (saved !== undefined) {
        // 锚节点对齐恢复:先按 saved.top 粗落,再按「锚消息视口偏移=saved.rel」rAFConverge 收敛
        // （群条目 content-visibility 估算高度会被水合顶偏,裸 scrollTop 必漂）
        window.requestAnimationFrame(() => {
          const el = scrollRef.current;
          if (el === null) return;
          el.scrollTop = saved.top;
          const node = saved.seq > 0
            ? el.querySelector<HTMLElement>(`.sx-group-msg[data-seq="${saved.seq}"]`)
            : null;
          if (node !== null) {
            const align = (): number => node.getBoundingClientRect().top - el.getBoundingClientRect().top - saved.rel;
            el.scrollTop += align();
            rAFConverge(el, align, (delta) => { el.scrollTop += delta; }, 2);
          }
          atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setAtBottom(atBottomRef.current);
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [conn, groupId, scrollRef]);

  // 装载/切群房间面（composer 面复位归宿主平行 effect,拆分纪律见头注）：
  useEffect(() => {
    // 房间缓存优先（2026-11-28 九轮「不走内存吗」）：重进/切群即用缓存渲染(无过渡态),
    // 无缓存才落装载态;loadInitial/轮询随后刷新,daemon 变化经 poll reset 自纠
    const cached = groupRoomCache.get(groupId);
    // 回场定位（2026-11-28 十轮「每次进入群聊还是回到底部」根因）：有滚动快照时先关掉贴底跟随，
    // 否则缓存消息首帧的 [messages] 跟随 effect 抢先跳底并触发 scroll → onScroll 距底<80 把快照删了,
    // loadInitial 再读已无存档=恒回底部。先立非贴底旗，快照才活到恢复时刻。
    if (groupScrolls.get(groupId) !== undefined) atBottomRef.current = false;
    setDetail(cached?.detail ?? null);
    setMessages(cached?.messages ?? []);
    setCursor(cached?.cursor ?? 0);
    cursorRef.current = cached?.cursor ?? 0;
    setHasMore(cached?.hasMore ?? false);
    setLoading(cached === undefined);
    setError('');
    setActiveSeq(null);
    nodeBySeq.current.clear();
    void loadInitial();
    // 滚动位置离场存档（2026-11-28 七轮,与初载恢复配对）：锚=视口下缘上 40px 的最后一条消息
    // （seq+视口内偏移）+scrollTop 兜底;贴底(距底<80)不存档,回场自然贴底。
    // 元素在 effect 体捕获——卸载序里 ref 先于 passive cleanup 置 null,cleanup 读 ref 恒 null
    // （实测存档从未执行=回场恒贴底的根因）
    const scrollEl = scrollRef.current;
    return () => {
      if (scrollEl === null) return;
      const dist = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
      if (dist < 80) return;
      const rect = scrollEl.getBoundingClientRect();
      let seq = 0;
      let rel = 0;
      for (const node of scrollEl.querySelectorAll<HTMLElement>('.sx-group-msg[data-seq]')) {
        const r = node.getBoundingClientRect();
        if (r.top <= rect.bottom - 40) {
          seq = Number(node.dataset.seq);
          rel = r.top - rect.top;
        } else {
          break;
        }
      }
      capGroupCache(groupScrolls, groupId);
      groupScrolls.set(groupId, { seq, rel, top: scrollEl.scrollTop });
    };
  }, [conn, groupId, loadInitial, nodeBySeq, scrollRef]);

  // 成员状态（running/awaiting）刷新：ask_question 挂起在成员会话，群页据此弹同一张 ask 卡并跳转。
  // 2026-11-30 群聊卡顿轮：daemon 每拍都回全新 JSON,身份永不同——按签名判等,无变化不 setDetail
  // （旧实现每 1.5s 无条件 setState=整页全量气泡重渲,滚动/打字全被轮询打断）。
  // 4B-3 rev 判等轮：daemon 详情响应带单调整数 rev（任何 detail 可见变更自增,sunx-groups
  // 群指纹单点）——相等即 O(1) 短路:不 setState、不做全量 JSON.stringify（旧签名轮每拍
  // stringify 整 detail 是本页 1.5s 恒定 CPU 开销病根）。rev 缺席（旧 daemon）⇒ NaN≠NaN
  // 恒判变化=退化为逐拍刷新（与旧签名轮前行为等价,只少 stringify）。document.hidden 暂停
  // interval;visibilitychange 回可见立即拉一次并恢复。
  useEffect(() => {
    detailRevRef.current = Number.NaN; // 切群复位:新群首拍必刷新
    let timer: number | undefined = undefined;
    const tick = (): void => {
      if (document.hidden) return; // 暂停双保险（事件丢失/节拍竞态时零拉取兜底）
      void conn.sunxGroupDetail(groupId).then((d) => {
        const rev = typeof d.rev === 'number' ? d.rev : Number.NaN;
        if (rev === detailRevRef.current) return; // O(1) 判等:零 setState 零 stringify
        detailRevRef.current = rev;
        setDetail(d);
      }, () => undefined);
    };
    const start = (): void => {
      if (timer === undefined) timer = window.setInterval(tick, 1500);
    };
    const stop = (): void => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const onVisibility = (): void => {
      if (document.hidden) {
        stop(); // 隐藏即暂停（无拉取无 setState）
        return;
      }
      tick(); // 回可见立即一次（不等下一拍）
      start();
    };
    if (document.hidden) stop();
    else start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [conn, groupId]);

  useEffect(() => {
    const id = window.setInterval(() => { void poll(); }, 1500);
    const onFocus = (): void => { void poll(); };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, [poll]);

  // 新消息在底部时跟随；否则保留位置（新消息胶囊由下方滚动条/轮询自然出现）
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    if (atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, scrollRef]);

  /** 滚动快照存档（2026-11-28 七轮「上次显示到哪里,再切回时定位到哪里」）：滚动时节流 500ms
   *  落锚快照（视口下缘上 40px 的最后一条消息 seq+视口内偏移+scrollTop 兜底）——卸载清理里
   *  ref 已被 React 置 null 且 DOM 已脱离（实测存档从未执行）,活滚动面才是可靠存档点 */
  const saveScrollSnapshot = useCallback((): void => {
    const el = scrollRef.current;
    if (el === null) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (dist < 80) {
      groupScrolls.delete(groupId); // 贴底不存档,回场自然贴底
      return;
    }
    const rect = el.getBoundingClientRect();
    let seq = 0;
    let rel = 0;
    for (const node of el.querySelectorAll<HTMLElement>('.sx-group-msg[data-seq]')) {
      const r = node.getBoundingClientRect();
      if (r.top <= rect.bottom - 40) {
        seq = Number(node.dataset.seq);
        rel = r.top - rect.top;
      } else {
        break;
      }
    }
    capGroupCache(groupScrolls, groupId);
    groupScrolls.set(groupId, { seq, rel, top: el.scrollTop });
  }, [groupId, scrollRef]);
  const onScroll = useCallback((): void => {
    const el = scrollRef.current;
    if (el === null) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    atBottomRef.current = near;
    setAtBottom(near);
    const now = Date.now();
    if (now - lastSnapRef.current >= 500) {
      lastSnapRef.current = now;
      saveScrollSnapshot();
    }
  }, [saveScrollSnapshot, scrollRef]);

  const loadOlder = useCallback(async (): Promise<void> => {
    const first = messagesRef.current[0];
    if (first === undefined || !hasMore) return;
    try {
      const r = await conn.sunxGroupMessages(groupId, { before: first.seq, limit: 200 });
      setMessages((prev) => [...r.messages, ...prev]);
      setHasMore(r.hasMore);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [conn, groupId, hasMore]);

  /** 按 seq 定位；不在已加载窗口时先向前拉一页（搜索/引用跳转共用）。
   *  2026-11-28 四轮裁定：高亮只染气泡（CSS 作用域收窄）+ 3 秒自灭（timerRef 单点,连跳先清）。 */
  useEffect(() => () => window.clearTimeout(jumpTimerRef.current), []); // 卸载清高亮自灭定时器
  const revealSeq = useCallback(async (seq: number): Promise<void> => {
    const go = (): void => {
      const node = nodeBySeq.current.get(seq);
      if (node === undefined) return;
      node.scrollIntoView({ block: 'center', behavior: 'auto' });
      setActiveSeq(seq);
      window.clearTimeout(jumpTimerRef.current);
      jumpTimerRef.current = window.setTimeout(() => setActiveSeq((cur) => (cur === seq ? null : cur)), 3000);
    };
    if (messagesRef.current.some((m) => m.seq === seq)) {
      go();
      return;
    }
    try {
      const r = await conn.sunxGroupMessages(groupId, { before: seq + 1, limit: 200 });
      if (r.messages.length > 0) {
        mergeMessages(r.messages, false);
        window.requestAnimationFrame(go);
      }
    } catch {
      // 定位失败不报错（旧消息已清理）
    }
  }, [conn, groupId, mergeMessages, nodeBySeq]);

  return {
    detail, setDetail,
    messages, setMessages,
    cursorRef, hasMore, setHasMore,
    loading, error, setError,
    activeSeq, setActiveSeq,
    atBottom, atBottomRef,
    mergeMessages, poll, loadOlder, revealSeq, onScroll,
  };
}
