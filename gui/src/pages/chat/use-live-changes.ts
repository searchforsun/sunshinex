/**
 * 轮尾改动条动态渲染(「配合 git 就和审查对上;git 已提交的就不显示,避免冲突
 * 错误;最好动态渲染」):Chat 持有本会话一份**当前** git 变动清单(与侧栏审查页同源
 * conn.sessionChanges),各轮汇总条只显示「本轮记录路径 ∩ 当前变动」,行数取当前 git 值——
 * 已提交/已撤销/已手工还原的文件自然退场;他会话同期改动混入属 git 口径固有,不另行剔除。
 *
 * 刷新时机:挂载/换会话、run 收尾(running→false)、窗口回焦、`sunshinex:git-changed` 事件
 * (撤销/审查页刷新与提交后广播)、可见期轮询(内置终端里手工 commit 等无事件面)。
 * 4B-2 自适应退避:统计最近一次 /changes HTTP 耗时——>300ms 逐级退避 10s→20s→30s(封顶,
 * 大仓 daemon 长查询不再恒 10s 轰单线程);收到 git-changed 事件或页面回焦/恢复可见立即复位
 * 10s 并刷新;document.hidden 暂停轮询(事件面刷新不随暂停)。
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

interface LiveChangeFile {
  path: string;
  status: string;
  added: number | null;
  deleted: number | null;
  newLines?: number;
}

/** undefined=首拉未落定(汇总条暂不渲染,免闪出已提交项);null=拉取失败(回落轮记录) */
type LiveChanges = readonly LiveChangeFile[] | null | undefined;

export const LiveChangesContext = createContext<LiveChanges>(null);

/** 路径 → 最后一个改它的轮(runSeq)(冻结快照面配套):全 entries 汇总单点,轮尾条据此
 *  判「本轮是否仍是该文件最新一轮」——后续轮次覆盖=只能看不能撤(用户裁定),服务端 staleness 兜底 */
export const TurnLatestContext = createContext<ReadonlyMap<string, number>>(new Map());
export const useTurnLatest = (): ReadonlyMap<string, number> => useContext(TurnLatestContext);

/** git 变动广播:撤销/提交/审查页刷新后发,各会话 Chat 重拉 */
export const GIT_CHANGED_EVENT = 'sunshinex:git-changed';
export function notifyGitChanged(): void {
  window.dispatchEvent(new Event(GIT_CHANGED_EVENT));
}

export const POLL_MS = 10_000;
/** 慢响应判定阈值(ms):超过即逐级退避(实测大会话/大仓 /changes 单次 689–745ms) */
const SLOW_RESPONSE_MS = 300;
/** 退避封顶(ms):10s→20s→30s 后不再升 */
const POLL_MAX_MS = 30_000;

/** 自适应退避纯函数（单测面,nextPollInterval 档）：lastMs=最近一次 /changes 响应耗时;
 *  currentMs=当前轮询间隔。>300ms 逐级 +10s 至 30s 封顶(10_000→20_000→30_000→30_000);
 *  ≤300ms 复位 10s 基线（快响应即回正常节奏）。 */
export function nextPollInterval(lastMs: number, currentMs: number): number {
  if (lastMs <= SLOW_RESPONSE_MS) return POLL_MS;
  return Math.min(currentMs + POLL_MS, POLL_MAX_MS);
}

/** 同会话短窗合并(多会话卡顿实测):/changes 单次 689–745ms(大会话/大仓
 *  `git status`+numstat 口径),而每个 Chat 有两条消费线(live 改动条 + 顶栏总改动)同拍各发
 *  一发——单线程 daemon 被同一 session 的重复请求插队。以 sessionId 为键共享 250ms 内的在途
 *  /已落定 Promise(只够吃掉同拍双双发;不做长 TTL——git-changed 事件必须看到新鲜值)。
 *  隐藏驻留座不轮询由调用面 enabled 门控(Chat 传 active)。 */
const CHANGES_SHARE_MS = 250;
type ChangesShareMap = Map<string, { at: number; p: Promise<{ files: LiveChangeFile[] } | null> }>;
/** 归属隔离（连接实例级）：同一连接内 Chat 改动条/顶栏/目录树共享同会话在途，跨连接（测试新桩/重连换实例）
 *  不共享，防旧连接在途/落定 Promise 串到新连接（sessionId 同名跨测试即互串）。 */
const changesShareByOwner = new WeakMap<object, ChangesShareMap>();
const changesShareFallback: ChangesShareMap = new Map();
function shareMapOf(owner?: object): ChangesShareMap {
  if (owner === undefined) return changesShareFallback;
  let map = changesShareByOwner.get(owner);
  if (map === undefined) {
    map = new Map();
    changesShareByOwner.set(owner, map);
  }
  return map;
}
function shareChanges(sessionId: string, run: () => Promise<{ files: LiveChangeFile[] } | null>, owner?: object): Promise<{ files: LiveChangeFile[] } | null> {
  const share = shareMapOf(owner);
  const now = performance.now();
  const hit = share.get(sessionId);
  if (hit !== undefined && now - hit.at < CHANGES_SHARE_MS) return hit.p;
  const p = run();
  share.set(sessionId, { at: now, p });
  if (share.size > 8) {
    const oldest = share.keys().next().value;
    if (oldest !== undefined) share.delete(oldest);
  }
  p.catch(() => {
    if (share.get(sessionId)?.p === p) share.delete(sessionId);
  });
  return p;
}

export function useLiveGitChanges(
  /** 返回 null=非 git 目录(checkpoint 面 git 无关,改动卡回落轮记录原样)或拉取失败——
   *  live 缺场时 visibleRunChanges 回落轮记录,轮次数据仍可见 */
  fetcher: (() => Promise<{ files: LiveChangeFile[] } | null>) | undefined,
  sessionId: string,
  running: boolean,
  /** 会话内有轮改动记录才拉(无汇总条的会话/辅助对话零 git 开销) */
  enabled: boolean,
  /** 共享域归属（连接实例；缺省退回全局共享——测试直调场景） */
  owner?: object,
): LiveChanges {
  const [files, setFiles] = useState<LiveChanges>(undefined);
  const genRef = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  /** 当前轮询间隔(4B-2 自适应退避状态):事件面复位 10s,慢响应逐级退避,换会话/停用回基线 */
  const intervalRef = useRef(POLL_MS);
  /** 单次拉取(计时面):返回耗时 ms 供退避状态机消费——失败/空转归 0(≤300ms 档即复位基线) */
  const load = useCallback((): Promise<number> => {
    const f = fetcherRef.current;
    if (f === undefined || sessionId === '' || !enabledRef.current) {
      setFiles(null);
      return Promise.resolve(0);
    }
    const gen = ++genRef.current;
    const startedAt = performance.now();
    return shareChanges(sessionId, f, owner).then(
      (r) => {
        if (gen === genRef.current) setFiles(r === null ? null : r.files);
        return performance.now() - startedAt;
      },
      () => {
        if (gen === genRef.current) setFiles((prev) => (prev === undefined ? null : prev));
        return performance.now() - startedAt;
      },
    );
  }, [sessionId, owner]);

  useEffect(() => {
    setFiles(undefined);
    load();
  }, [load, enabled]);

  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) load();
    wasRunning.current = running;
  }, [running, load]);

  /** 轮询链(4B-2 重写):setInterval 恒频 → 自调度 setTimeout 环——每拍计时,慢响应逐级退避
   *  (10s→20s→30s 封顶),document.hidden 到点即停(暂停,事件面/恢复面重启链);visibility
   *  恢复/窗口回焦/git-changed 事件立即复位 10s 并刷新。 */
  useEffect(() => {
    if (!enabled) return;
    let disposed = false; // 卸载/enabled 翻面门:在途 load 落定的 .then 续体不得再装定时器(零僵尸链)
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const scheduleNext = (): void => {
      if (disposed) return; // cleanup 后在途应答落定不复活链
      clear();
      timer = setTimeout(() => {
        timer = null;
        void tick();
      }, intervalRef.current);
    };
    const tick = (): void => {
      if (disposed) return;
      if (document.visibilityState !== 'visible') return; // hidden=暂停:恢复可见/回焦面重启链
      void load().then((dur) => {
        if (disposed) return; // 卸载竞窗(大会话 /changes ~0.7s 在途):落定不再装定时器
        intervalRef.current = nextPollInterval(dur, intervalRef.current);
        scheduleNext();
      });
    };
    /** 事件面:复位 10s 基线+立即刷新+链重启(git-changed/回焦/恢复可见三口共用) */
    const resetAndRefresh = (): void => {
      if (disposed) return;
      intervalRef.current = POLL_MS;
      clear();
      void load().then(() => {
        if (!disposed) scheduleNext();
      });
    };
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') resetAndRefresh();
    };
    window.addEventListener('focus', resetAndRefresh);
    window.addEventListener(GIT_CHANGED_EVENT, resetAndRefresh);
    document.addEventListener('visibilitychange', onVisible);
    scheduleNext(); // 首拉由上方挂载 effect 承载,本链管后续周期
    return () => {
      disposed = true;
      clear();
      intervalRef.current = POLL_MS; // 换会话/停用回基线
      window.removeEventListener('focus', resetAndRefresh);
      window.removeEventListener(GIT_CHANGED_EVENT, resetAndRefresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, enabled]);

  return files;
}
