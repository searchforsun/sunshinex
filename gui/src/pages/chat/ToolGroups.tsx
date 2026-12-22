import { memo, useEffect, useRef, type MutableRefObject, type ReactNode } from 'react';
import { ChevronRight, FolderSearch, Globe, Hourglass, type LucideIcon } from 'lucide-react';
import { t } from '../../i18n';
import { waitClassOf } from './tool-entry-data';
import { useOpenMemory, useStringSetMemory } from './row-view-memory';
import type { ChatEntry } from '../../chat-reducer';
import { useConciseMode } from '../../concise-mode';

/** 简洁模式段级折叠分类:逃逸面=spawn/团队全家/ask/exit_plan/task_stop
 *  (恒独立行);worktree/task_wait 并入折叠层。并入面=其余全部工具+思考行 */
const CONCISE_ESCAPE = new Set([
  'spawn', 'task_stop', 'agent_team_task_stop',
  'create_agent_team', 'create_agent_teammate', 'send_agent_team_message',
  'create_agent_team_task', 'get_agent_team_board', 'agent_team_task_wait',
  'ask_question', 'exit_plan',
]);

/** 并入面类别动词(总结头文案, 「不写数量」——只列类别动词,按首次出现排序去重) */
const CONCISE_VERB: Record<string, [string, string]> = {
  exec: ['Ran commands', '运行了命令'],
  read: ['Read files', '查阅了文件'], grep: ['Read files', '查阅了文件'], glob: ['Read files', '查阅了文件'],
  webfetch: ['Searched the web', '搜索了网页'], websearch: ['Searched the web', '搜索了网页'],
  write: ['Edited files', '修改了文件'], edit: ['Edited files', '修改了文件'],
  skill: ['Loaded skills', '加载了技能'], kb_search: ['Searched knowledge base', '检索了知识库'],
  memory_write: ['Saved memory', '保存了记忆'], todo_write: ['Updated todos', '更新了待办'],
  task_wait: ['Waited on tasks', '等待了任务'], worktree: ['Switched worktree', '切换了工作树'],
};

/** 段级总结文案:并入面逐条映射类别动词,按首次出现排序去重;思考行不计入总结(
 *  用户裁定「思考是不用显示的」——思考随段并入但不出现在总结文案里) */
function conciseSummary(seg: ChatEntry[]): [string, string] {
  const en: string[] = [];
  const zh: string[] = [];
  for (const e of seg) {
    if (e.kind !== 'tool' || e.name === undefined || CONCISE_ESCAPE.has(e.name)) continue;
    const pair = CONCISE_VERB[e.name] ?? ['Used tools', '调用了工具'];
    if (!en.includes(pair[0])) { en.push(pair[0]); zh.push(pair[1]); }
  }
  return [en.join(' · '), zh.join(' · ')];
}

/** 段含并入面工具行=折叠层成立(逃逸行恒独立)。ToolSegBlock 渲染面与 MessageList 的
 *  「末段/折叠轮末段」投影共用同一判据——轮尾常挂只含记忆/技能旁白的隐段,不是折叠行 */
export function isConciseFoldableSeg(seg: readonly ChatEntry[]): boolean {
  return seg.some((e) => e.kind === 'tool' && (e.name === undefined || !CONCISE_ESCAPE.has(e.name)));
}

/** 交织双方形图标(「折叠行前缀=两个正方形相互交织的形状」):前面方块吃
 *  surface 底色盖住后方方块一角=交织观感,两枚均 currentColor 描边随字体色 */
function ConciseIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="concise-icon">
      {/*  「两个正方形交叠,不要截断,参考已有实现」:两枚完整方框错位交叠
          (同 lucide Copy 形),无遮罩无织纹截断;currentColor 随行文字亮度 */}
      <rect x="1.5" y="5.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <rect x="5.5" y="1.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
/** G14.215 工具聚合行（再裁定「聚合计数不小于 2」——单条（含运行中）恒原生
 *  行,第二个同类工具行出牌才成组,组头流光/计数随出牌实时递增;「编辑/写入行不聚合」不变）：同类型
 *  相邻工具行折为一条聚合头（「查阅了 N 次」形,N≥2）;点击展开=成员工具行平级铺开（成员即原生
 *  工具行,非嵌套壳——展开容器仅作高度动画用,零视觉盒子）;禁止重排——分组只在相邻段内做、
 *  成员保持出牌顺序,非同类行/思考行天然切断分组;编辑/写入行携 diff 统计与文件身份,恒独立
 *  不聚合。
 *  分组 taxonomy(「查阅 还是 执行…影响大的不能折叠,有交互的不能折叠」):
 *  - 查阅组 inspect=read/grep/glob/exec(kind='inspect' 显式声明)——「查阅了 N 次文件」
 *  - 网页搜索组 websearch=webfetch/websearch——「搜索了 N 次网页」
 *  - 等待组 wait=task_wait——按等待类型分头(「区分等待后台命令/等待子
 *    智能体」):wait:exec=「等待后台命令 ×N」/wait:agent=「等待子智能体 ×N」/wait:mixed
 *    (混类或 null=等全部)=「等待后台任务 ×N」/wait(无一可辨,旧档/桩)=「等待了 N 项任务」;
 *    相邻同类才成组,类型异即切断
 *  - **执行类 exec(kind='execute'/缺声明)不折叠**:产生副作用的命令影响大,每条独立原生行;
 *    类型由模型在调用时声明(schema kind 枚举),前端零文本猜测 */
type ToolGroupKind = 'inspect' | 'websearch' | 'wait' | 'wait:exec' | 'wait:agent' | 'wait:mixed';

/** 聚合面工具清单（查阅/网页搜索/等待三类高频噪声行；spawn、task 系、ask 等语义行与编辑/写入行
 *  （携 diff 统计）与**执行类 exec** 保持独立不聚合） */
const GROUP_KIND_OF: Record<string, ToolGroupKind> = {
  read: 'inspect', grep: 'inspect', glob: 'inspect',
  webfetch: 'websearch', websearch: 'websearch',
  task_wait: 'wait',
};

const GROUP_META: Record<ToolGroupKind, { icon: LucideIcon; label: (n: number) => [string, string] }> = {
  //  「工具思考行文案更自然」:聚合头带量词名词——「查阅了 N 次文件」;
  // 等待头按类型分立(同裁定「区分等待后台命令/等待子智能体」),不可辨回落泛称
  inspect: { icon: FolderSearch, label: (n) => [`Read files ×${n}`, `查阅了 ${n} 次文件`] },
  websearch: { icon: Globe, label: (n) => [`Searched the web ×${n}`, `搜索了 ${n} 次网页`] },
  wait: { icon: Hourglass, label: (n) => [`Waited on tasks ×${n}`, `等待了 ${n} 项任务`] },
  'wait:exec': { icon: Hourglass, label: (n) => [`Waited on background commands ×${n}`, `等待后台命令 ×${n}`] },
  'wait:agent': { icon: Hourglass, label: (n) => [`Waited on subagents ×${n}`, `等待子智能体 ×${n}`] },
  'wait:mixed': { icon: Hourglass, label: (n) => [`Waited on background tasks ×${n}`, `等待后台任务 ×${n}`] },
};

/** 执行中判定(P11 与 ToolEntryView 折叠行同口径:三态 status 直读——md 占位判定退役) */
function executingOf(entry: ChatEntry): boolean {
  return entry.status === 'pending' || entry.status === 'running';
}

function groupKindOf(entry: ChatEntry, taskAgentOf: ((id: string) => { kind?: string } | undefined) | undefined): ToolGroupKind | undefined {
  if (entry.name === undefined) return undefined;
  if (entry.name === 'exec') {
    // exec 分组读**模型显式声明**(「让模型自己调用 exec 时指定类型」):schema
    // kind='inspect' 只读→并入查阅组;kind='execute' 或缺声明(旧档/旧调用)→不折叠(影响大者恒独立)
    const declared = entry.input !== undefined ? (entry.input as Record<string, unknown>).kind : undefined;
    return declared === 'inspect' ? 'inspect' : undefined;
  }
  const base = GROUP_KIND_OF[entry.name];
  if (entry.name === 'task_wait' && base === 'wait') {
    // 等待组按类型分头:相邻同类才成组——类型异即切断为另一组头
    const c = waitClassOf(entry.input !== undefined ? (entry.input as Record<string, unknown>).taskIds : undefined, taskAgentOf);
    if (c === 'exec') return 'wait:exec';
    if (c === 'agent') return 'wait:agent';
    if (c === 'mixed' || c === 'any') return 'wait:mixed';
    return 'wait';
  }
  return base;
}

/** 段内相邻折叠节点：entry=思考/隐正文（切断相邻性），tool=单行（非聚合面/完成段计数 1），group=聚合 */
type SegNode =
  | { type: 'entry'; entry: ChatEntry }
  | { type: 'tool'; entry: ChatEntry }
  | { type: 'group'; kind: ToolGroupKind; gkey: string; entries: ChatEntry[] };

/** 段内相邻折叠（纯函数，出牌顺序即成员顺序）：连续同类工具行 >1 折成组，其余保持单行。
 *  （替代「运行中段 1 条即成组」）：单条（含运行中）恒原生行——执行中单行
 *  自带流光标签；第二个同类工具行出牌才成组，聚合计数不小于 2 */
export function buildSegNodes(seg: ChatEntry[], taskAgentOf?: (id: string) => { kind?: string } | undefined): SegNode[] {
  const nodes: SegNode[] = [];
  let open: { kind: ToolGroupKind; entries: ChatEntry[] } | null = null;
  const flush = (): void => {
    if (open === null) return;
    if (open.entries.length > 1) {
      nodes.push({ type: 'group', kind: open.kind, gkey: `group:${open.kind}:${open.entries[0]!.key}`, entries: open.entries });
    } else {
      nodes.push({ type: 'tool', entry: open.entries[0]! });
    }
    open = null;
  };
  for (const entry of seg) {
    if (entry.kind !== 'tool') {
      flush();
      nodes.push({ type: 'entry', entry });
      continue;
    }
    const kind = groupKindOf(entry, taskAgentOf);
    if (kind !== undefined && open !== null && open.kind === kind) {
      open.entries.push(entry);
      continue;
    }
    flush();
    if (kind !== undefined) open = { kind, entries: [entry] };
    else nodes.push({ type: 'tool', entry });
  }
  flush();
  return nodes;
}

/** 简洁模式段级折叠头:交织双方形图标+类别动词总结(不带数量);点击展开内层
 *  既有聚合=第二层。grid 0fr/1fr 高度过渡=并入动画(成员行收起即「向上并入」观感) */
function ConciseFold({ open, onToggle, summary }: { open: boolean; onToggle: () => void; summary: [string, string] }): JSX.Element {
  return (
    <button type="button" className={`concise-fold${open ? ' open' : ''}`} aria-expanded={open} onClick={onToggle}>
      <ConciseIcon />
      <span className="concise-fold-label">{t(summary[0], summary[1])}</span>
      {/*  「展开图标 hover 时才显示,紧跟文字行后」:label 去 flex 撑开,箭头随文字 */}
      <ChevronRight className="concise-chev" size={14} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

/** 聚合头锚定窗口（ms，覆盖 grid 0fr→1fr 高度过渡 --dur-relaxed=0.3s + 余量）：窗口内贴底跟随
 *  挂起（滚动容器 dataset.groupAnchor 旗，use-chat-scroll 贴底 effect 读），聚合头逐帧回钉视口位
 *  ——折叠/展开只动头下内容，头部视口位恒定（用户裁定：上侧不动、下侧工具行向上吸附） */
const ANCHOR_MS = 420;

/** P1 seg 逐位判等(Task 3):seg 数组每帧新身份,条目对象身份才是真身份——viewCache 契约
 *  (chat-reducer WeakMap)未变行引用恒定、内容变更行(key 同)换新对象,身份逐位相等即
 *  「成员集与内容双重未变」;closed 变化=折叠切换必须重渲;三个 render 回调引用由 MessageList
 *  ref 稳定化保证跨帧恒定——全等即整段 bail-out,段内成员行(renderTool 逐员执行)零重跑。
 *  (按 key 判等会把「运行中→完成」的内容更新一并 bail-out,错误——身份才是内容指纹) */
function segPropsEqual(prev: ToolSegBlockProps, next: ToolSegBlockProps): boolean {
  return prev.seg.length === next.seg.length
    && prev.seg.every((e, i) => e === next.seg[i])
    && prev.closed === next.closed
    && prev.taskAgentOf === next.taskAgentOf
    && prev.runFolded === next.runFolded
    && prev.foldScope === next.foldScope
    && prev.renderTool === next.renderTool
    && prev.renderThinking === next.renderThinking
    && prev.renderAssistant === next.renderAssistant
    && prev.renderEntry === next.renderEntry;
}

interface ToolSegBlockProps {
  seg: ChatEntry[];
  closed: boolean;
  /** 等待类型解析(task_wait 聚合头分型, ;App 转录映射,MessageList 稳定化直穿) */
  taskAgentOf?: (id: string) => { kind?: string } | undefined;
  /** 在途轮已被折叠(「运行中折叠=取最后一个正文和一个工具/思考行,不管
   *  这个工具/思考行是什么形式」):该段不加简洁折叠层——末条工具/思考行按展开态本来的样子
   *  直接显示(工具行/思考行/逃逸行各是自己),不套「运行了命令 · 查阅了文件」汇总头 */
  runFolded?: boolean;
  /** 折叠开合点击时间戳(MessageList 捕获层记录;收合动画分流:无近期点击的 closed
   *  false→true=run 收束自动收合,瞬时完成;有近期点击=用户手动收合,走平滑过渡) */
  userFoldAtRef?: MutableRefObject<number>;
  /** 展开态持久作用域(会话 id):提供时简洁折叠体/聚合组展开态跨虚拟窗重挂保持 */
  foldScope?: string;
  renderTool: (e: ChatEntry) => ReactNode;
  renderThinking: (e: ChatEntry) => ReactNode;
  renderAssistant: (e: ChatEntry) => ReactNode;
  /** 轮内插入用户条/成员消息等随折条目(缺省走 renderAssistant——ChatEntryView 可渲 notice) */
  renderEntry?: (e: ChatEntry) => ReactNode;
}

/** 会话折叠段块（Chat flushSeg 抽件，G14.73 seg-collapse 壳不变）：段内条目经 buildSegNodes 聚合——
 *  聚合头（图标+计数文案+chevron）点击展开/收起。 成组原地显示,不出现进入态
 *  过程(ghost 渐收行退役,防上下正文抖动)——组形成即最终形,无帧间过渡动画。
 *  P1 行级 memo(Task 3):segPropsEqual 逐位判等——token 帧重渲染时段块整体 bail-out */
export const ToolSegBlock = memo(function ToolSegBlock({
  seg,
  closed,
  taskAgentOf,
  runFolded,
  userFoldAtRef,
  foldScope,
  renderTool,
  renderThinking,
  renderAssistant,
  renderEntry,
}: ToolSegBlockProps): JSX.Element {
  /** 简洁折叠面判定(段内含并入面工具行才加折叠层;逃逸行恒独立) */
  const concise = useConciseMode();
  const foldableEarly = concise && isConciseFoldableSeg(seg);
  const segKey = seg[0]?.key ?? '';
  /** 展开态（聚合头点击）：gkey 集合——键含首成员 key，计数增长键不变、展开态跨渲染保持;
   *  按会话+段首键持久(虚拟窗重挂续态) */
  const [expanded, setExpanded] = useStringSetMemory(foldScope, `seg-groups:${segKey}`);
  /** 聚合头锚定 rAF 句柄（卸载清理；窗口自终止） */
  const anchorRafs = useRef<number[]>([]);
  /** 锚定中的滚动容器(贴底不滚 bug 修复面):卸载清理时同步摘旗用——rAF 循环可被
   *  卸载打断(流式重排重键致组件换实例),旗留在 dataset 上则 use-chat-scroll 贴底 effect
   *  永久让位=「贴地时不自动往下滚」 */
  const anchorContainerRef = useRef<HTMLElement | null>(null);

  /** 聚合头锚定 toggle（用户裁定「上侧不动、下侧向上吸附」）：记点击时头钮视口位，展开/收合后
   *  逐帧把头钮差值回钉到滚动容器——头在动画区上方，布局本身不动它，动的只有贴底跟随的
   *  scrollTop 写入（同渲染的贴底 effect）与原生滚动锚定；窗口内挂起贴底（dataset 旗）+逐帧
   *  回钉即稳。窗口后旗自摘，贴底语义交还 onScroll 距底判定（锚定后不再贴底=放手，正解）。
   *  贴底态分流（「多个折叠时展开闪一下后被输入框盖住」；§12 铁律 3
   *  「贴底场景动画期逐帧钉底」）：距底 ≤4（onScroll 重贴阈值同口径）=运行中页脚聚合头——
   *  头锚定在此形态会把成员向下长到折叠线以下（被 composer 截住=图3 形），锚定窗后无归底
   *  信号即闪跳+截断。此态改派 sx-row-toggle（use-chat-scroll 既有 450ms 逐帧钉底，覆盖
   *  grid 0fr→1fr 过渡全程）——底缘钉住，成员向上生长入视口（图2 形），与思考/工具单行
   *  展开同款；阅读位（非贴底）头锚定契约不动 */
  const toggleGroup = (gkey: string, headEl: HTMLButtonElement): void => {
    const container = headEl.closest<HTMLElement>('.chat');
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(gkey)) next.delete(gkey);
      else next.add(gkey);
      return next;
    });
    if (container === null) return;
    const dist = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (dist <= 4) {
      window.dispatchEvent(new Event('sx-row-toggle'));
      return;
    }
    const before = headEl.getBoundingClientRect().top;
    container.dataset.groupAnchor = '1';
    anchorContainerRef.current = container;
    const t0 = Date.now();
    const step = (): void => {
      const delta = headEl.getBoundingClientRect().top - before;
      if (delta !== 0) container.scrollTop += delta;
      if (Date.now() - t0 < ANCHOR_MS) {
        anchorRafs.current.push(requestAnimationFrame(step));
      } else {
        delete container.dataset.groupAnchor;
      }
    };
    anchorRafs.current.push(requestAnimationFrame(step));
  };

  useEffect(() => () => {
    for (const id of anchorRafs.current) cancelAnimationFrame(id);
    // 卸载破窗守卫:rAF 取消时同步摘旗——旗若残留,贴底跟随(每渲染归底 effect)永久让位
    // (「贴地时不自动往下滚」根因:流式重排打断锚定循环,旗漏清)
    if (anchorContainerRef.current !== null) {
      delete anchorContainerRef.current.dataset.groupAnchor;
      anchorContainerRef.current = null;
    }
  }, []);

  /** 简洁模式段级折叠:并入面条目≥1 才加折叠层;段内全为逃逸行不折叠。
   *  折叠头恒在(「简洁模式下只显示最后一个(工具行)、不显示『运行了命令,
   *  查看了文件』折叠行」):任何状态都是「折叠头+body」——运行中头照常常驻(摘要随类别增长,
   *  不闪隐),点开=看内层既有聚合行(第二层)。
   *  在途轮已折叠(runFolded):该段不折——末条工具/思考行按本来样子显示(
   *  「最后一行是运行了命令就显示运行了命令,显示思考中就显示思考中,不强行变成折叠的」)。
   *  「运行中不应自动显示具体命令」:运行中只显折叠头,具体命令/思考行点折叠头才见 */
  const foldable = foldableEarly && runFolded !== true;
  /** 展开态跨渲染保持(「运行中展开=正常显示折叠行和阶段正文」:
   *  折叠体默认收着,点折叠头才看段内工具/思考行);按会话+段首键持久(虚拟窗重挂续态) */
  const [segOpen, setSegOpen] = useOpenMemory(foldScope, `seg-open:${segKey}`);
  // 懒建隐藏子树:初始即收合(整段随轮折叠 closed)的新挂载不建段内行——段内可有数百
  // 工具/思考行,虚拟窗滚回顶部重挂该段时一次性建满 DOM=主线程卡顿+顶部 spacer 空白帧
  // (实机「滑到顶卡一下/用户气泡区白屏」)。首次整段展开才挂载,此后保持既有「挂载不回卸」
  // 语义(收合过渡动画与二次展开零重挂)
  const openedOnceRef = useRef(false);
  if (!closed) openedOnceRef.current = true;
  const nodes = openedOnceRef.current ? buildSegNodes(seg, taskAgentOf) : [];
  const segNodes = nodes.map((n) => {
    if (n.type === 'entry') {
      if (n.entry.kind === 'thinking') return renderThinking(n.entry);
      if (n.entry.kind === 'assistant') return renderAssistant(n.entry);
      return (renderEntry ?? renderAssistant)(n.entry);
    }
    if (n.type === 'tool') return renderTool(n.entry);
    const isOpen = expanded.has(n.gkey);
    const meta = GROUP_META[n.kind];
    const Icon = meta.icon;
    const [en, zh] = meta.label(n.entries.length);
    // 任一成员在跑 = 组头流光（用户裁定:有一个文件显示运行中,折叠行即显流光状态）
    const executing = n.entries.some((e) => executingOf(e));
    return (
      <div key={n.gkey} className={`tool-group${executing ? ' executing' : ''}`}>
        <button
          type="button"
          className={`tool-group-head${isOpen ? ' open' : ''}`}
          aria-expanded={isOpen}
          onClick={(e) => toggleGroup(n.gkey, e.currentTarget)}
        >
          <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
          {/* key=计数：计数增长即重挂重播 pop 动画（语言切换不换 key 不重播）;运行中=流光文字 */}
          <span className="tool-group-label" key={n.entries.length}>
            <span className={executing ? 'exec-running-text' : undefined}>{t(en, zh)}</span>
          </span>
          <ChevronRight className="tool-chev" size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>
        {/* 成员平级铺开：透明网格容器仅作 0fr→1fr 高度动画（与 tool-body 同配方），零视觉嵌套 */}
        <div className={`tool-group-members${isOpen ? ' open' : ''}`} aria-hidden={!isOpen}>
          <div className="tool-group-members-inner">{n.entries.map((e) => renderTool(e))}</div>
        </div>
      </div>
    );
  });
  const inner = <div className="seg-inner">{segNodes}</div>;
  // run 收束的自动收合瞬时完成(closed false→true 那一拍 transition:none):0.3s 收合动画期
  // 段盒在视口顶露空盒数帧=正文上方白屏一瞬(实机帧级复现;强制重绘截图无此帧=合成器呈现的
  // 真实上屏)。分流依据=近期折叠点击(userFoldAtRef,MessageList 捕获层记):无点击=自动收合
  // (瞬时;段块在收束拍才出生、一生无 runFolded,实例史不可作依据),有点击=用户手动收合走
  // G14.73 平滑过渡。误抑制面=收束瞬间 600ms 内恰有无关点击,退回旧行为无害
  const prevClosedRef = useRef(closed);
  const instantClose = prevClosedRef.current === false
    && closed === true
    && performance.now() - (userFoldAtRef?.current ?? 0) > 600;
  useEffect(() => {
    prevClosedRef.current = closed;
  });
  const instant = instantClose || undefined;
  if (foldable) {
    //  结构重修:concise 折叠=ConciseFold 头+concise-body(单子链 grid 0fr/1fr——
    // 折叠类挂 seg-inner 多子容器上时 grid 行高只作用首行=空占位/相互覆盖)。
    //  「运行中不应自动显示具体命令」:运行中只显折叠头(流光即进度),
    // 点折叠头才展开段内工具/思考行;摘要随类别增长不闪隐(口径见上方 JSDoc)
    return (
      <div className={`seg-collapse${closed ? '' : ' open'}`} data-instant={instant}>
        <div className="concise-wrap">
          <ConciseFold
            open={segOpen}
            onToggle={() => setSegOpen((v) => !v)}
            summary={conciseSummary(seg)}
          />
          <div className={`concise-body${segOpen ? ' open' : ''}`}>
            <div className="concise-body-inner">{inner}</div>
          </div>
        </div>
      </div>
    );
  }
  return <div className={`seg-collapse${closed ? '' : ' open'}`} data-instant={instant}>{inner}</div>;
}, segPropsEqual);
