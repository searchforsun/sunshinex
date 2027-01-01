import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, MouseEvent as ReactMouseEvent, MutableRefObject, SetStateAction } from 'react';
import { msg } from '../../i18n';
import { zoomScale } from '../../ui-zoom';
import type { Connection } from '../../connection';
import { applyChatEvent } from '../../chat-reducer';
import type { ChatEntry, ChatState } from '../../chat-reducer';
import { isCommandEntry } from './transcript-units';
import { notifyGitChanged } from './use-live-changes';

/** 轮次折叠簇(D32 第六批批F-5 自 Chat.tsx 平移,行为零变化):collapsedRuns/G14.136 段内中间
 *  正文折叠 hiddenKeys/G14.48 展开折叠防闪动校正/entry 面回调稳定化(G14.211)。 */
/** 成员消息旁白(`[from → to] text`):与轮内插入同待遇——可见、不进折叠行、不复位 hide */
function isAgentMessageNotice(e: ChatEntry): boolean {
  return e.kind === 'notice' && /^\[[^\]]+ → [^\]]+\]/.test(e.md);
}

/** 记忆/技能沉淀旁白(`[memory]`/`[skills]`):与工具同行进折叠行 */
function isMemoryOrSkillNotice(e: ChatEntry): boolean {
  return e.kind === 'notice' && (e.md.startsWith('[memory]') || e.md.startsWith('[skills]'));
}

/** 随轮折叠的旁白(记忆/技能沉淀);成员消息与普通系统提示保留可见 */
function isFoldNotice(e: ChatEntry): boolean {
  return isMemoryOrSkillNotice(e);
}

/** 轮内插入判定:显式内核标记（user 事件到达时 run 仍开启）优先；旧档缺标记走轮序启发式：
 *  当前位置之后、下一 run/user 边界之前还有本轮工作条目(非斜杠工具/思考/正文/折叠旁白)。
 *  插入气泡本身不上折叠行、走紧凑边距(entry-user-insert 上下 10px),且不得复位 hide。
 *  边界判据(抖动根修):内核 run 条惰性落座——首个 pump 若是工具条,run 条排在工具之后
 *  ([user, tool, run] 形态),旧「见内容条即真」会把新轮首误判成插入档(气泡错位+编辑钮消失)。
 *  改为前瞻最近边界:先遇 run 时——若 run 之前已见 thinking/assistant（模型输出）,该 run 属后续
 *  唤醒/新轮而非本条新开场,判插入;仅工具/旁白前置才归新回合非插入。先遇 user 或到尾=续接旧轮
 *  (插入)。连续用户条按整组裁决(轮内可连发多条插入气泡):先跳过紧邻 user 再看后继内容归属;
 *  其后无内容(流式在途尾追插入)时回看仍在途的 run 判定。
 *  命令回合自证:命令 user 条直接跟随自己的斜杠三态行(daemon runCommand 同拍泵
 *  [user, 斜杠 tool],命令回合不落 run 条)=独立回合,纯系统命令连发互不构成「续接旧轮」——
 *  「见 user 即插入」对命令连发的误判根修(2026-12-27:多条命令气泡全被缩成插入档、行距忽长忽短)。 */
export function isMidRunInsert(entries: readonly ChatEntry[], from: number): boolean {
  if (entries[from]?.insert === true) return true;
  const next = entries[from + 1];
  if (next !== undefined && isCommandEntry(next)) return false;
  let j = from + 1;
  while (j < entries.length && entries[j]!.kind === 'user') j += 1;
  let sawModelOutput = false;
  let sawWork = false;
  for (; j < entries.length; j += 1) {
    const n = entries[j]!;
    if (n.kind === 'run') return sawModelOutput; // 见模型输出后才遇 run=后续唤醒/新轮,本条真插入;纯工具前置=新轮首惰性 run
    if (n.kind === 'user') return true;
    if (n.kind === 'tool' && typeof n.name === 'string' && n.name.startsWith('/')) continue;
    if (n.kind === 'assistant' || n.kind === 'thinking') sawModelOutput = true;
    if (n.kind === 'tool' || n.kind === 'assistant' || n.kind === 'thinking' || n.kind === 'notice' || n.kind === 'error' || isFoldNotice(n) || isAgentMessageNotice(n)) {
      sawWork = true;
    }
  }
  if (sawWork) return true;
  // 尾部插入:其后尚无工作条目——仍在途的 run 内=轮内插入;否则=待起轮的新开场
  for (let p = from - 1; p >= 0; p -= 1) {
    const prev = entries[p]!;
    if (prev.kind === 'run') return prev.streaming === true;
  }
  return false;
}

/** G14.31 轮次折叠:collapsedRuns=被封段的 Worked 行 key 集;hiddenKeys=折叠区间内的
 *  工具/思考/成员消息/记忆·技能沉淀旁白。最终回复与用户条(含轮内插入)保留可见。G14.73:隐藏条目保持挂载,
 *  渲染层包进 seg-collapse 平滑容器(展开/收合高度过渡),不再瞬切。
 *  G14.136 折叠不显非最终正文:段内 sealed assistant 除末条(=最终回复)外一并随轮折叠
 *  (phase 叙述/中间解释默认不露),展开轮时照常可见。
 *  轮内插入:不上折叠行、不复位 hide(其后工具仍折);新开场用户条才收段复位。
 *  G14.2xx b:投影抽纯函数单点——主对话 hook 与子智能体转录页(本地折叠态)同源消费 */
export function collapsedHiddenKeys(entries: readonly ChatEntry[], collapsedRuns: ReadonlySet<string>): ReadonlySet<string> {
  const s = new Set<string>();
  let hide = false;
  /** 运行中折叠(「运行中折叠=取最后一个正文和一个工具/思考行,不管这个
   *  工具/思考行是什么形式」):在途轮被手动折叠时留在外面两条——最后一条工具/思考行(按本来
   *  样子显示,不套折叠汇总头,见 ToolSegBlock runFolded)与最后一段正文(含流式终答)。
   *  封段后回到常规折叠(只留终答,不再露工具/折叠行——否则出现「运行完了折叠还显示工具行」) */
  let liveKeep: LiveKeep | null = null;
  /** 段内 sealed assistant 收集:段收口(run 再启/流尽/新开场)时除末条外入 hidden */
  let segAssistants: string[] = [];
  const closeSeg = (): void => {
    if (hide) for (let i = 0; i < segAssistants.length - 1; i += 1) s.add(segAssistants[i]!);
    segAssistants = [];
  };
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    if (e.kind === 'run') {
      closeSeg();
      hide = collapsedRuns.has(e.key);
      liveKeep = hide && e.streaming === true ? liveKeepOf(entries, i) : null;
      continue;
    }
    if (e.kind === 'assistant') {
      if (liveKeep !== null) {
        if (e.key !== liveKeep.assistant) s.add(e.key);
        continue;
      }
      if (e.streaming !== true) {
        segAssistants.push(e.key); // 流式条即当前段末条(实况),不折
      }
      continue;
    }
    if (e.kind === 'user') {
      if (hide && isMidRunInsert(entries, i)) {
        // 轮内插入:可见、不进折叠行、保持 hide 使后续工具/思考仍折
        continue;
      }
      closeSeg();
      // 新开场用户条:其后工具不属于上一轮折叠区(「/compact 三态行不显示」钉)
      hide = false;
      liveKeep = null;
      continue;
    }
    // 斜杠命令三态行=系统提示行,不受折叠影响(/goal 迭代轮次头已并入 run 行前缀,不经本折叠面)
    if (hide && e.kind === 'tool' && typeof e.name === 'string' && e.name.startsWith('/')) continue;
    if (hide && liveKeep !== null && e.key === liveKeep.work) continue;
    if (hide && (e.kind === 'tool' || e.kind === 'thinking' || isFoldNotice(e))) s.add(e.key);
  }
  closeSeg();
  return s;
}

/** 在途轮 run 行 key(末个 run 条目且 streaming;无=''):自尾向前扫到首个 run 即止 */
function liveRunKeyOf(entries: readonly ChatEntry[]): string {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const e = entries[i]!;
    if (e.kind === 'run') return e.streaming === true ? e.key : '';
  }
  return '';
}

interface LiveKeep {
  /** 最后一条工具/思考行 key(折叠运行中留外的那一条,原样呈现) */
  readonly work?: string;
  /** 最后一段正文 key */
  readonly assistant?: string;
}

/** 在途轮(entries[runAt] 为其 run 行)内最后一条工具/思考行与最后一段正文:扫到下一 run 或新开场
 *  用户条止(轮内插入不截断;斜杠命令三态行不计——它本就不随折叠) */
function liveKeepOf(entries: readonly ChatEntry[], runAt: number): LiveKeep {
  let work: string | undefined;
  let assistant: string | undefined;
  for (let j = runAt + 1; j < entries.length; j += 1) {
    const n = entries[j]!;
    if (n.kind === 'run') break;
    if (n.kind === 'user' && !isMidRunInsert(entries, j)) break;
    if (n.kind === 'tool' && typeof n.name === 'string' && n.name.startsWith('/')) continue;
    if (n.kind === 'tool' || n.kind === 'thinking') work = n.key;
    else if (n.kind === 'assistant') assistant = n.key;
  }
  return { ...(work !== undefined ? { work } : {}), ...(assistant !== undefined ? { assistant } : {}) };
}

/** 「完成后自动折叠工具/思考行」:sealed(封段,streaming 非 true)run key 集
 *  ——主对话与子智能体转录页两处消费方各持 autoFolded ref,仅首见封段时并入折叠集(用户手动
 *  展开不回折;会话重开/重放全量首见=历史轮一并折叠) */
function sealedRunKeys(entries: readonly ChatEntry[]): string[] {
  return entries.filter((e) => e.kind === 'run' && e.streaming !== true).map((e) => e.key);
}

/** 自动折叠共用 hook:sealed run 首见并入 collapsedRuns(ref 去重防手动展开被回折);
 *  keepOpen=用户手动展开过的轮(跨会话切换持久),首见也不折。
 *  同步派生 effective 集并在 layoutEffect 写回状态：切换会话/快照首次落屏即隐藏，
 *  不留一帧「展开闪现」（旧 useEffect 在首帧绘制后才折叠）。 */
export function useAutoCollapseRuns(
  entries: readonly ChatEntry[],
  collapsedRuns: ReadonlySet<string>,
  setCollapsedRuns: Dispatch<SetStateAction<ReadonlySet<string>>>,
  keepOpen?: ReadonlySet<string>,
): ReadonlySet<string> {
  const autoFoldedRef = useRef<Set<string>>(new Set());
  useLayoutEffect(() => {
    const sealed = sealedRunKeys(entries).filter((k) => !autoFoldedRef.current.has(k) && keepOpen?.has(k) !== true);
    if (sealed.length === 0) return;
    for (const k of sealed) autoFoldedRef.current.add(k);
    setCollapsedRuns((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const k of sealed) {
        if (!next.has(k)) {
          next.add(k);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [entries, setCollapsedRuns, keepOpen]);
  return useMemo(() => {
    let next: Set<string> | null = null;
    for (const k of sealedRunKeys(entries)) {
      if (keepOpen?.has(k) === true || autoFoldedRef.current.has(k)) continue; // 已自动折叠过/手动展开：尊重 current 状态
      if (!collapsedRuns.has(k)) {
        next ??= new Set(collapsedRuns);
        next.add(k);
      }
    }
    return next ?? collapsedRuns;
  }, [entries, collapsedRuns, keepOpen]);
}

/** 轮次折叠手动态跨会话切换持久(「记录运行中展开和折叠状态,切换会话不要自动展开」):
 *  按会话记用户手动折叠(c)/展开(o)过的 run key(`k<seq>` 来自 journal,重开稳定);每档上限 200 键 */
const FOLD_KEY = (sessionId: string): string => `sunshinex.run-fold.${sessionId}`;
const FOLD_CAP = 200;
type FoldMemo = { c: string[]; o: string[] };
export function readFoldMemo(sessionId: string): FoldMemo {
  try {
    const raw = JSON.parse(localStorage.getItem(FOLD_KEY(sessionId)) ?? 'null') as Partial<FoldMemo> | null;
    return { c: Array.isArray(raw?.c) ? raw.c : [], o: Array.isArray(raw?.o) ? raw.o : [] };
  } catch {
    return { c: [], o: [] };
  }
}
function writeFoldMemo(sessionId: string, key: string, collapsed: boolean): void {
  const m = readFoldMemo(sessionId);
  const c = m.c.filter((k) => k !== key);
  const o = m.o.filter((k) => k !== key);
  (collapsed ? c : o).push(key);
  try {
    localStorage.setItem(FOLD_KEY(sessionId), JSON.stringify({ c: c.slice(-FOLD_CAP), o: o.slice(-FOLD_CAP) }));
  } catch {
    // 存储满/禁用:本次会话内仍生效,只是不跨切换
  }
}

export function useChatFold(deps: {
  readonly chat: ChatState;
  readonly setChat: Dispatch<SetStateAction<ChatState>>;
  readonly conn: Connection;
  readonly sessionId: string;
  readonly onOpenDiff?: (callId: string, path: string) => void;
  readonly chatScrollRef: MutableRefObject<HTMLElement | null>;
  readonly chatStickRef: MutableRefObject<boolean>;
}): {
  collapsedRuns: ReadonlySet<string>;
  toggleRun: (key: string) => void;
  hiddenKeys: ReadonlySet<string>;
  onEntryToggleClick: (e: ReactMouseEvent<HTMLDivElement>) => void;
  onEntryOpenDiff: (p: string) => void;
  onEntryRestore: (p: string) => void | Promise<unknown>;
} {
  const { chat, setChat, conn, sessionId, onOpenDiff, chatScrollRef, chatStickRef } = deps;
/** G14.31 轮次折叠:见 collapsedHiddenKeys(工具/思考/成员消息/记忆·技能旁白随折;用户条含轮内插入可见;终答与新开场保留) */
const [memo] = useState(() => readFoldMemo(sessionId));
const [collapsedRunsState, setCollapsedRuns] = useState<ReadonlySet<string>>(() => new Set(memo.c));
const keepOpen = useMemo(() => new Set(memo.o), [memo]);
// 轮次完成(sealed)自动折叠工具/思考行——手动展开不回折(含切换会话后)；首帧同步隐藏防展开闪现
const collapsedRuns = useAutoCollapseRuns(chat.entries, collapsedRunsState, setCollapsedRuns, keepOpen);
const toggleRun = useCallback((key: string): void => {
  setCollapsedRuns((prev) => {
    const next = new Set(prev);
    const collapse = !next.has(key);
    if (collapse) next.add(key);
    else next.delete(key);
    writeFoldMemo(sessionId, key, collapse);
    return next;
  });
}, [sessionId]);
// liveRun 入依赖:封段只翻 run 的 streaming 位(条目数不变,structureVersion 不动),运行中已手动折叠的轮
// 在自动折叠时又已在集合内(no-op)——不入依赖则封段后仍按在途口径留末条工具/思考行
const liveRun = liveRunKeyOf(chat.entries);
const hiddenKeys = useMemo(() => collapsedHiddenKeys(chat.entries, collapsedRuns), [chat.structureVersion, chat.seedGen, collapsedRuns, liveRun]);

/** G14.48 展开/折叠不闪动:贴地(阅读位在底)→ 钉底,内容整体上移;未贴地 → 锚定被点行,
 *  内容整体下移——两侧永不同时动。capture 先于行内 toggle 记 preTop,动画收尾后再校正一次;
 *  原生 scroll-anchor 关闭(overflow-anchor:none)防与本校正互搏 */
const onEntryToggleClick = useCallback((e: ReactMouseEvent<HTMLDivElement>): void => {
  const target = e.target instanceof Element ? e.target.closest('.thinking-summary, .tool-summary, .entry-run.sealed, .entry-run.live') : null;
  const row = target !== null ? target.closest('.entry') : null;
  const el = chatScrollRef.current;
  if (target === null || row === null || el === null) return;
  el.style.overflowAnchor = 'none'; // G14.211 校正窗口内关原生锚定(防互搏),收窗即还原恒 auto
  const preTop = row.getBoundingClientRect().top;
  const stick = chatStickRef.current;
  // G14.64:贴地时贯穿整个展开/收合动画(0.22s grid)逐帧钉底——单次校正会让视口随动画
  // 增高先下滑、兜底再上跳;未贴地锚定被点行(行自身展开,行顶不动,单次校正已足)
  const restore = (): void => {
    if (stick) {
      const t0 = performance.now();
      const pin = (): void => {
        el.scrollTop = el.scrollHeight;
        if (performance.now() - t0 < 300) requestAnimationFrame(pin);
      };
      requestAnimationFrame(pin);
      return;
    }
    if (!row.isConnected) return;
    el.scrollTop += (row.getBoundingClientRect().top - preTop) / zoomScale(); // gBCR 视觉差→scrollTop 本地空间
  };
  requestAnimationFrame(restore);
  if (!stick) setTimeout(restore, 240); // 0.22s grid 动画收尾后再校正一次(非贴地路径)
  setTimeout(() => { el.style.overflowAnchor = ''; }, 320);
}, []);
/** G14.211 entry 面回调稳定化(memo 生效前提):内联闭包每次渲染换新,任一 prop 变即
 *  全量 entry 重渲染——点一次文件=整列表闪帧(正文抖动源之一) */
const onEntryOpenDiff = useCallback((p: string): void => { onOpenDiff?.('', p); }, [onOpenDiff]);
const onEntryRestore = useCallback((p: string): Promise<void> =>
  conn.restoreChange(sessionId, p).then(notifyGitChanged, () => {
    setChat((c) => applyChatEvent(c, { type: 'error', text: msg('tabs.turndiff.revertFailed'), ts: Date.now() }));
  }), [conn, sessionId]);
  return { collapsedRuns, toggleRun, hiddenKeys, onEntryToggleClick, onEntryOpenDiff, onEntryRestore };
}
