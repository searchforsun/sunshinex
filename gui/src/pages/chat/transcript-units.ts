import type { ChatEntry } from '../../chat-reducer';

/**
 * 转录块模型(结构性改造第一层):把「窗口内条目」切成虚拟列表的挂载单位。
 *
 * 为什么以「块」为单位而不是条目:现有渲染把连续的工具/思考/折叠旁白聚成一个 ToolSegBlock
 * (段内折叠开合是一个整体),虚拟窗口若按条目切会在段中间劈开——同一段被拆成两个块,折叠态
 * 与高度过渡都会裂。块边界 = DayGroupBlock 现有聚合规则(日分隔/命令三态/折叠段/run/用户/
 * 正文),两侧镜像同一口径;本模块是纯投影(不建 React 元素),可单测。
 *
 * 高度模型:单位高度 = 实测优先(heights),未实测走估算。前缀和给出块顶部偏移,视口切片用
 * 二分(O(log N)),spacer 高度 = 前缀和差值。与 react-virtuoso/@tanstack/react-virtual 同型
 * 的变高列表模型(差在块声明由宿主给定,无需逐行测量)。
 */

/** 块种类(估算高度与渲染分支同键) */
type UnitKind = 'day' | 'seg' | 'cmd' | 'run' | 'user' | 'assistant' | 'app';

export interface UnitSpan {
  /** 稳定键(React key / 高度表键):日=day:<groupKey>,段=seg:<首条 key>,其余=条目 key */
  readonly key: string;
  readonly kind: UnitKind;
  /** 所属日分组序号(渲染时取 groupEntries) */
  readonly group: number;
  /** 组内条目区间 [start, end)(日分隔块 start=end=组起点) */
  readonly start: number;
  readonly end: number;
  /** 日分隔块文案(仅 kind='day') */
  readonly label: string;
  /** 条目种类(估算用;单条块) */
  readonly entryKind?: ChatEntry['kind'];
  /** 内容估算高(px,建块时按 md 长度算;实测表命中时不用它)。冷开长帧根修:
   *  旧估算按块种类给常数(正文恒 150),巨型正文(大表格/代码)在首帧被当成 150px——
   *  视口±overscan 的切片一口气挂十几个大单元(实测 x0e2 冷开 225ms 长任务)。按字符量
   *  估算后首帧切片即贴着真实占比,只挂真正进视口的那几个;实测后仍由高度表覆盖 */
  readonly est?: number;
}

/** MCP Apps 工具结果自带可交互资源：工具行随段折叠，HTML 另出独立正文块 */
export function isInteractiveToolEntry(e: ChatEntry): boolean {
  return e.kind === 'tool' && e.ui !== undefined;
}

/** 段聚合判据(与 DayGroupBlock 同口径):工具/思考/折叠态正文·用户·旁白并入折叠段 */
export function isSegmentEntry(e: ChatEntry, hiddenKeys: ReadonlySet<string>): boolean {
  return e.kind === 'tool' || e.kind === 'thinking' || ((e.kind === 'assistant' || e.kind === 'user' || e.kind === 'notice') && hiddenKeys.has(e.key));
}

/** 斜杠命令三态行(daemon runCommand 落的 tool-call/tool-result,name=/cmd):
 *  系统提示行形态——不进 ToolSegBlock 聚合、不入轮次折叠区;亦是命令回合的
 *  结构自证(daemon runCommand 同拍泵 [user 行, 本三态行],命令回合不落 run 条) */
export function isCommandEntry(e: ChatEntry): boolean {
  return e.kind === 'tool' && typeof e.name === 'string' && e.name.startsWith('/');
}

/** 内容估算(px):按**视觉行数**算(长正文白屏根修)——正文列宽 750px、字号 14px、
 *  行高 14×1.6=22px(thread-width.ts / 根令牌),一行约容 88 个半角宽字符,CJK/全角记 2 宽。
 *  字符数×固定 px 的口径会把 ASCII 长文(代码块/表格)高估 2-3 倍:spacer 空洞大到超过 overscan
 *  后,视口一滑进「模型说还有内容、真实 DOM 已是空白 spacer」的区间就再也补挂不出来=滑动白屏。
 *  行数口径把首帧误差压到 ±30% 内 */
const EST_LINE_PX = 22;
/** md 视觉行数:显式换行成行;CJK/全角按 2 宽,超出列宽折行(群聊页虚拟窗共用,勿改口径) */
export function estLines(md: string, cols: number = 88): number {
  let lines = 1;
  let col = 0;
  for (let i = 0; i < md.length; i += 1) {
    const c = md.charCodeAt(i);
    if (c === 10) {
      lines += 1;
      col = 0;
      continue;
    }
    col += c >= 0x2e80 ? 2 : 1;
    if (col > cols) {
      lines += 1;
      col = 0;
    }
  }
  return lines;
}
/** 简洁模式段级折叠分类:逃逸面=spawn/团队全家/ask/exit_plan/task_stop
 *  (恒独立行);worktree/task_wait 并入折叠层。并入面=其余全部工具+思考行 */
export const CONCISE_ESCAPE = new Set([
  'spawn', 'task_stop', 'agent_team_task_stop',
  'create_agent_team', 'create_agent_teammate', 'send_agent_team_message',
  'create_agent_team_task', 'get_agent_team_board', 'agent_team_task_wait',
  'ask_question', 'exit_plan',
]);
/** 段含并入面工具行=折叠层成立(逃逸行恒独立) */
export function isConciseFoldableSeg(seg: readonly ChatEntry[]): boolean {
  return seg.some((e) => e.kind === 'tool' && (e.name === undefined || !CONCISE_ESCAPE.has(e.name)));
}

/** 用户气泡列宽更窄(气泡限宽),每行半角宽取 72;长文默认限高折叠(CollapsibleBubble
 *  BUBBLE_MAX_HEIGHT=168+气泡内距/展开钮行实测块高 279)——按折叠后高度估算,与真实
 *  排版一致;展开态由实测表覆盖(挂载即量) */
const USER_BUBBLE_FOLDED_EST = 279;
const estUser = (md: string): number => Math.min(USER_BUBBLE_FOLDED_EST, Math.max(96, 72 + estLines(md, 72) * EST_LINE_PX));
/** 简洁模式折叠段默认只露折叠头(ConciseFold ~26px),段内工具/思考行体收着 */
const CONCISE_FOLD_EST = 26;
const estAssistant = (md: string, entryKind?: ChatEntry['kind']): number =>
  entryKind === 'notice' ? 48 : Math.max(150, 120 + estLines(md) * EST_LINE_PX);
/** 折叠段:行数主导(每行 ≈30px),字符量只作小幅修正 */
const estSeg = (count: number, chars: number): number => 44 + count * 30 + Math.ceil(chars * 0.05);
/** 单条块内容估算(日分隔/命令/run 与渲染高度基本无关,沿常数) */
function estOfEntry(entry: ChatEntry, kind: UnitKind): number {
  if (kind === 'user') return estUser(entry.md);
  if (kind === 'assistant') return estAssistant(entry.md, entry.kind);
  if (kind === 'cmd') return 40;
  if (kind === 'run') return 30;
  if (kind === 'app') return 460;
  return 80;
}

/**
 * 把某日分组切成块(镜像 DayGroupBlock 的节点装配循环):
 * - 日分隔行退役(去掉主对话日期行):不再产 day 块,日分组只作骨架缓存维度;
 * - 办公模式隐藏旁白整条跳过(不切断段);
 * - 命令三态行独立成块;
 * - 折叠段按「首条 hidden 态」分段(相异即断段);
 * - run/用户/正文各成一块。
 */
export function dayUnitSpans(
  groupIndex: number,
  entries: readonly ChatEntry[],
  hiddenKeys: ReadonlySet<string>,
  office: boolean,
  isCommand: (e: ChatEntry) => boolean,
  isOfficeHidden: (kind: ChatEntry['kind'], md: string) => boolean,
  concise = false,
): UnitSpan[] {
  const out: UnitSpan[] = [];
  let segStart = -1;
  let segHidden = false;
  let segApps: Array<{ entry: ChatEntry; index: number }> = [];
  const flushSeg = (end: number): void => {
    if (segStart < 0) return;
    let chars = 0;
    for (let k = segStart; k < end; k += 1) chars += entries[k]!.md.length;
    // 折叠态(随轮折叠)整段不可见=实际高 0(简洁折叠头已收在闭合折叠壳内,不再有
    // 「Worked」头行)——估 0;旧值 44 会在尾块未挂载时留一条 44px 空洞(运行状态行被顶远);
    // 简洁模式下未折叠段只显折叠头(体收着)估 CONCISE_FOLD_EST;非简洁/展开体按行+字符估
    const segEntries = entries.slice(segStart, end);
    out.push({
      key: `seg:${entries[segStart]!.key}`,
      kind: 'seg',
      group: groupIndex,
      start: segStart,
      end,
      label: '',
      est: segHidden ? 0 : (concise && isConciseFoldableSeg(segEntries)) ? CONCISE_FOLD_EST : estSeg(end - segStart, chars),
    });
    // 工具行随段折叠；其 MCP Apps HTML 作为正文独立块排在段后（段收合/办公模式下仍常驻）
    for (const app of segApps) {
      out.push({
        key: `app:${app.entry.key}`,
        kind: 'app',
        group: groupIndex,
        start: app.index,
        end: app.index + 1,
        label: '',
        entryKind: app.entry.kind,
        est: estOfEntry(app.entry, 'app'),
      });
    }
    segApps = [];
    segStart = -1;
  };
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (office && isOfficeHidden(entry.kind, entry.md)) continue;
    if (isCommand(entry)) {
      flushSeg(i);
      out.push({ key: entry.key, kind: 'cmd', group: groupIndex, start: i, end: i + 1, label: '', entryKind: entry.kind, est: 40 });
      continue;
    }
    if (isSegmentEntry(entry, hiddenKeys)) {
      const hidden = hiddenKeys.has(entry.key);
      // 折叠态相异即分段(运行中折叠留出的末条工具/思考行与其前的折叠区不同段)
      if (segStart >= 0 && segHidden !== hidden) flushSeg(i);
      if (segStart < 0) {
        segStart = i;
        segHidden = hidden;
      }
      if (isInteractiveToolEntry(entry)) segApps.push({ entry, index: i });
      continue;
    }
    flushSeg(i);
    const kind: UnitKind = entry.kind === 'run' ? 'run' : entry.kind === 'user' ? 'user' : 'assistant';
    out.push({ key: entry.key, kind, group: groupIndex, start: i, end: i + 1, label: '', entryKind: entry.kind, est: estOfEntry(entry, kind) });
  }
  flushSeg(entries.length);
  return out;
}

/** 条目 key → 块序号(刻度跳转/未挂载定位用;段内条目指向所在段块)。4B-1 抽纯函数单点:
 *  MessageList 结构层冻结面据此模块伪装计数(structureKey 未变即零重建) */
export function unitIndexOfEntryOf(units: readonly UnitSpan[], dayGroups: ReadonlyArray<{ entries: readonly ChatEntry[] }>): Map<string, number> {
  const m = new Map<string, number>();
  units.forEach((u, i) => {
    if (u.kind === 'day') return;
    const g = dayGroups[u.group]!.entries;
    for (let k = u.start; k < u.end; k += 1) m.set(g[k]!.key, i);
  });
  return m;
}

/** 未实测单位的估算高度(px;实测后由高度表覆盖)。块自带 est(按 md 长度算)优先;
 *  缺省常数仅作老调用面/日分隔兜底。值影响首帧切片与滚动条比例,偏差在块挂载测量后按
 *  「上方变化回钉」校正,不产生视觉跳动 */
export function unitEstimate(kind: UnitKind, entryKind?: ChatEntry['kind'], est?: number): number {
  if (est !== undefined && est >= 0) return est; // 显式 0(整段折叠不可见)有效,勿回落默认常数
  switch (kind) {
    case 'day':
      return 46;
    case 'seg':
      return 44;
    case 'cmd':
      return 40;
    case 'run':
      return 30;
    case 'user':
      return 96;
    case 'assistant':
      return entryKind === 'notice' ? 48 : 150;
    case 'app':
      return 460;
    default:
      return 80;
  }
}

/** 块间纵向间距(.chat flex gap:8px)——高度模型必须计入:spacer 与已挂块互换时
 *  实际占位=高+间距,漏计则每次换界差 8px×块数、回钉改 scrollTop=滚动条上下抖动 */
export const UNIT_GAP = 8;
/** 块在流内的占用(高+间距);整段折叠(seg 高 0)margin-top:-8px 抵消前一个 gap,占用 0 */
export function unitExtent(u: UnitSpan, h: number): number {
  return u.kind === 'seg' && u.est === 0 ? 0 : h + UNIT_GAP;
}

/** 前缀和(长度 n+1;offsets[i]=第 i 块顶部,offsets[n]=总高)。实测优先,缺省估算;含块间距 */
export function prefixOffsets(units: readonly UnitSpan[], heights: ReadonlyMap<string, number>): number[] {
  const offsets = new Array<number>(units.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < units.length; i += 1) {
    const u = units[i]!;
    const h = heights.get(u.key) ?? unitEstimate(u.kind, u.entryKind, u.est);
    offsets[i + 1] = offsets[i]! + unitExtent(u, h);
  }
  return offsets;
}

/** 视口顶所在块:第一个底边越过 scrollTop 的块(二分;阅读态锚定用) */
export function firstUnitAt(offsets: readonly number[], scrollTop: number): number {
  const n = offsets.length - 1;
  if (n <= 0) return 0;
  let a = 0;
  let b = n - 1;
  let ans = n - 1;
  while (a <= b) {
    const mid = (a + b) >> 1;
    if (offsets[mid + 1]! > scrollTop) {
      ans = mid;
      b = mid - 1;
    } else {
      a = mid + 1;
    }
  }
  return ans;
}

/** 视口切片:返回 [first, last) 块区间(含 overscan 像素上下余量;至少 1 块)。
 *  二分定位:首块 = 底部越过视口顶-(behind 缺省=overscan) 的第一块;末块 = 顶部越过视口底+overscan
 *  的第一块。behind 独立入参供「停顿期向前预挂载」用(只往前扩,
 *  不往前缩)。 */
export function sliceRange(
  offsets: readonly number[],
  scrollTop: number,
  viewport: number,
  overscan: number,
  behind: number = overscan,
): { first: number; last: number } {
  const n = offsets.length - 1;
  if (n <= 0) return { first: 0, last: 0 };
  const lo = scrollTop - behind;
  const hi = scrollTop + Math.max(viewport, 0) + overscan;
  // 第一个 offsets[i+1] > lo 的 i(scrollTop 之前的块不挂)
  let a = 0;
  let b = n - 1;
  let first = n - 1;
  while (a <= b) {
    const mid = (a + b) >> 1;
    if (offsets[mid + 1]! > lo) {
      first = mid;
      b = mid - 1;
    } else {
      a = mid + 1;
    }
  }
  // 第一个 offsets[i] >= hi 的 i(其后的块不挂)
  a = first;
  b = n;
  let last = n;
  while (a <= b) {
    const mid = (a + b) >> 1;
    if (mid >= n || offsets[mid]! >= hi) {
      last = mid;
      b = mid - 1;
    } else {
      a = mid + 1;
    }
  }
  if (last <= first) last = Math.min(n, first + 1);
  return { first, last };
}

/** 组内重切时复用未变块的 span 身份(流式/滑动去重渲):UnitView memo 以 span 对象
 *  为身份指纹,流式尾块一变整组重切——若整组 span 全换新,同组已挂块(长会话一个日分组成百块)
 *  每个流式批次全量重渲。按 key 对齐后逐位比对成员条目引用:未变块沿用旧 span,只有真变的块换新。
 *  成员区间用条目引用比对而非下标:前面有插入/隐藏时 start 平移不影响判定 */
export function reuseUnchangedSpans(
  fresh: UnitSpan[],
  oldSpans: readonly UnitSpan[],
  oldEntries: readonly ChatEntry[],
  entries: readonly ChatEntry[],
): UnitSpan[] {
  if (oldSpans.length === 0) return fresh;
  const byKey = new Map(oldSpans.map((s) => [s.key, s]));
  for (let i = 0; i < fresh.length; i += 1) {
    const f = fresh[i]!;
    const old = byKey.get(f.key);
    if (old === undefined) continue;
    const len = f.end - f.start;
    if (old.end - old.start !== len) continue;
    if (f.start + len > entries.length || old.start + len > oldEntries.length) continue;
    let same = true;
    for (let k = 0; k < len; k += 1) {
      if (oldEntries[old.start + k] !== entries[f.start + k]) { same = false; break; }
    }
    if (same) fresh[i] = old;
  }
  return fresh;
}
