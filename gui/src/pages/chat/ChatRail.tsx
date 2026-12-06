import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { memo } from 'react';
import type { ChatEntry } from '../../chat-reducer';
import { t } from '../../i18n';
import { rAFConverge } from '../../ui-util';
import { CHAT_MAX_EVENT } from '../../thread-width';
import { zoomScale } from '../../ui-zoom';
import { isTouchMode } from '../../touch-hover';
import { MD_IMAGE_STRIP_RE } from './md-image-syntax';

/**
 * 对话刻度导航条(2026-10-27 十一轮):
 * - 位置:贴主对话滚动口左缘(边框+固定呼吸距 6px),实测视觉坐标 /zoomScale 归一注入 fixed 子树;
 * - 刻度:每条用户消息一枚等长短横(12×1.5);hover 变长为默认两倍(24px),相邻 18px 成弧形;
 *   当前滚动位置正对的刻度加重显色(不加长,长度变化只在 hover);
 * - 预览:hover 刻度右侧浮出固定宽 280px 预览卡(视觉对齐全局 data-tip 卡),高度随内容 8 行封顶;
 * - 显隐:列左实测余量 ≥17(上一轮 34 减半,2026-10-27 用户裁定「缩到当前间距的一半就开启」)
 *   且 ≥2 条用户消息——余量=滚动容器 padding-left−18(限宽由对称 padding 承担,满宽档/平台档
 *   同口径);贴边 6+hover 刻度 24 仍不侵入列起位(18+17=35>30);
 * - 居中:刻度串几何中线=滚动口视觉中线(rect 中心 /zoomScale),inner translateY(-50%) 精确
 *   落中线(弃 10vh..90vh 视口带,顶栏/composer 不对称致假居中)。列高限=76vh 与滚区净高取小
 *   (2026-12-06 用户裁定「刻度串收进对话区」,railAnchor cap 注),超限条内滚(预览卡 2026-11-20
 *   已移出列表,内滚裁切不再波及)。
 */

/** 呼吸参数(单一出处:组件测量门控与 CSS 视觉同口径) */
const HUG_LEFT = 6; // 贴边距
const SHOW_MIN_MARGIN = 17; // 余量门控:上一轮 34 减半(2026-10-27 用户裁定「缩到当前间距的一半就开启」)
const MIN_USERS = 2;

/** 滚动口实测锚(单点):show=余量门控;left/top=贴滚动口左缘+中线(视觉坐标 /zoomScale 归一,D50 契约)。
 *  2026-10-28 用户实测「导航条宽/短/跑到顶部」:容器 display:none(keep-alive 隐藏席/换页瞬间)
 *  时 rect 全 0——旧零尺寸守卫仍产出 (HUG_LEFT,0) 坐标并被 measure 写入 inner,把刻度钉死窗顶;
 *  RO 交付停滞期无改写机会即滞留(2026-11-07 用户报障「刚生成时出现在左上角」)。现零尺寸返回
 *  null=坐标不写、显隐保持上一态(容器 display:none 时 fixed 子树本就不可见,恢复由 RO 非零重测)。
 *  cap=刻度串限高(2026-12-06 用户裁定「刻度串收进对话区」):76vh 视口带(2026-11-20「齿轮」裁定)
 *  与滚区净高取小——下栏/输入框占高后滚区比视口矮,原 76vh 固定带会探出对话区(顶部顶到窗顶、
 *  底部压到下栏);呼吸位上下各留(视口带按 12vh/侧,滚区带压到 48px/侧封顶),下限 96px 保可滚 */
function railAnchor(el: HTMLElement): { show: boolean; left: number; top: number; cap: number } | null {
  const pad = Number.parseFloat(getComputedStyle(el).paddingLeft);
  if (!Number.isFinite(pad)) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const z = zoomScale() || 1;
  const breath = Math.min(window.innerHeight * 0.12, 48);
  const cap = Math.max(Math.min(window.innerHeight * 0.76, rect.height - breath * 2), 96);
  return {
    show: pad - 18 >= SHOW_MIN_MARGIN,
    left: Number.isFinite(rect.left) ? Math.round(rect.left / z + HUG_LEFT) : HUG_LEFT,
    top: Number.isFinite(rect.top) ? Math.round((rect.top + rect.height / 2) / z) : 0,
    cap: Math.round(cap / z),
  };
}

/** 锚点/限高直写单点(测量/挂载即锚/重挂补锚三面同口径;不经 React 提交——果冻效应根因,见组件内注) */
function applyRailGeo(a: { left: number; top: number; cap: number }, inner: HTMLElement | null, list: HTMLElement | null): void {
  if (inner !== null) {
    inner.style.left = `${a.left}px`;
    inner.style.top = `${a.top}px`;
  }
  if (list !== null && list.style.maxHeight !== `${a.cap}px`) list.style.maxHeight = `${a.cap}px`;
}

/** 气泡文本 → 预览文本:剥 markdown 痕迹,限 200 字(预览卡 8 行封顶,CSS line-clamp 兜底) */
function previewText(md: string): string {
  const flat = md
    .replace(/^>\s?/gm, '')
    .replace(MD_IMAGE_STRIP_RE, t('[image]', '[图]'))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*`_~]/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .join(' ');
  return flat.length > 200 ? `${flat.slice(0, 200)}…` : flat;
}

/** 刻度行数据一次算好(2026-11-18 大会话滚动 CPU 轮抽纯函数,4B-1 冻结面直测点):
 *  行只存条目引用,预览串不再封存——previewText 要对每条正文全文跑正则,长回答(大表格/代码)
 *  上是 O(总字符);预览只在 hover 那一刻算当前一枚。每部分回复正文(2026-10-31 用户裁定:取该轮
 *  最后一个正文条——流式/思考分段会把一轮拆成多条 assistant,末条=收束全文)。纯图用户输入
 *  (2026-11-19 裁定)同样入刻度 */
interface RailRow { key: string; user: ChatEntry; reply?: ChatEntry }

function buildRailRows(entries: readonly ChatEntry[]): RailRow[] {
  const out: RailRow[] = [];
  let pending: RailRow | null = null;
  for (const e of entries) {
    if (e.kind === 'user') {
      // 纯图用户输入也进刻度:判据=正文非空 **或** 带图
      const hasImages = e.images !== undefined && e.images.length > 0;
      pending = e.md.trim() !== '' || hasImages ? { key: e.key, user: e } : null;
      if (pending !== null) out.push(pending);
      continue;
    }
    if (pending !== null && e.kind === 'assistant' && e.md.trim() !== '') pending.reply = e;
  }
  return out;
}

/** 悬停预览的实时 reply 取用(4B-1 fix):按 key 自宿主镜像尾回扫——在途轮恒列尾=O(1),
 *  未命中(镜像缺拍/群聊页缺镜像)返回 undefined 由调用面回退行内引用 */
function liveReplyOf(mirror: Readonly<{ current: readonly ChatEntry[] }> | undefined, key: string): ChatEntry | undefined {
  if (mirror === undefined) return undefined;
  const entries = mirror.current;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (entries[i]!.key === key) return entries[i]!;
  }
  return undefined;
}

export const ChatRail = memo(function ChatRail(props: {
  /** 全量条目(2026-11-18 用户裁定「刻度条一次加载完」:序列=模型而非挂载窗——冷/后台补齐期
   *  刻度即刻完整;点击未挂载条目经 onReveal 先扩窗后落点)。DOM 气泡按 data-entry-key 寻址,
   *  纯图/空 md 不入列。4B-1:接入 structureVersion/seedGen 的调用面按结构键封存行(纯内容帧
   *  零重算,entries 经 ref 快照);未接键的调用面(群聊页)退回 entries 身份判等(行为不变) */
  readonly entries: readonly ChatEntry[];
  /** 条目实时镜像(4B-1 fix,MessageList 直穿):ref **对象**引用恒定、`.current` 恒为最新条目列
   *  ——行冻结模式下 ChatRail 整段 memo bail-out(流式千帧零重渲),本镜像仍让悬停预览在悬停
   *  那一刻读到在途轮的最新流式文本(行内 reply 引用停在结构键翻面拍,纯文本流式不翻键)。
   *  缺省(群聊页等)回落行内引用,行为不变 */
  readonly entriesRef?: Readonly<{ current: readonly ChatEntry[] }>;
  /** 派生冻结键(4B-1,MessageList 直穿):两键在场=行冻结模式 */
  readonly structureVersion?: number;
  readonly seedGen?: number;
  readonly chatScrollRef: MutableRefObject<HTMLElement | null>;
  /** 辅助对话标记(2026-11-18 起不再门控显隐——辅助会话同样显示刻度行;保留 prop 兼容调用方) */
  readonly sideChat?: boolean;
  /** 目标条目未挂载时先扩挂载窗(MessageList 提供:返回是否已挂上);缺省=旧行为(找不到即不跳) */
  readonly onReveal?: (key: string) => boolean;
  /** 模型反查当前轮(2026-11-18 用户裁定「刻度时刻显示视口下侧所属用户气泡轮次、没有空档期」):
   *  入参=判定线的内容坐标(块前缀和同空间),返回该线所属用户条的 key。虚拟窗口下长正文轮的
   *  用户气泡常在挂载窗外,旧 DOM 反查取不到=加亮断档;传入即按模型算,缺省回落 DOM 反查 */
  readonly activeKeyAt?: (lineContent: number) => string | null;
}): JSX.Element {
  const { entries, chatScrollRef, onReveal } = props;
  /** 4B-1 entries 镜像(行冻结模式快照):重算拍必见最新——行 memo 依赖只列结构键 */
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const frozenRows = props.structureVersion !== undefined && props.seedGen !== undefined;
  /** 4B-1 行冻结键:接入键=结构键(纯内容帧零重算);未接入=entries 身份(调用面行为不变) */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 冻结模式按调用面二选一,挂载期恒定
  const rows = useMemo(() => buildRailRows(frozenRows ? entriesRef.current : entries), frozenRows ? [props.structureVersion, props.seedGen] : [entries]);
  // 显隐+锚点+中线实测(RO 三值):余量=paddingLeft−18 判显隐;滚动口左缘/中线视觉坐标除以
  // zoomScale 换算回 CSS 坐标注入 fixed 子树(zoom 子树内坐标=视觉/zoom,D50 契约)

  /** 键 → 刻度序(滚动判定用;随 rows 封存) */
  const keyIdx = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);
  /** hover/focus 的刻度序(-1=无):预览串按需只为这一枚计算 */
  const [hover, setHover] = useState(-1);
  /** 预览卡锚点(2026-11-20 刻度条内滚轮滚动):预览移出滚动列表 DOM,按悬停刻度实测位置在
   *  inner 坐标系(视觉 /zoomScale)定位——列表 overflow 裁切不再波及预览卡 */
  const [hoverPos, setHoverPos] = useState<{ left: number; top: number } | null>(null);
  const hoverAt = (i: number, el: HTMLElement): void => {
    setHover(i);
    const inner = innerRef.current;
    if (inner === null) return;
    const z = zoomScale() || 1;
    const tr = el.getBoundingClientRect();
    const ir = inner.getBoundingClientRect();
    setHoverPos({ left: (tr.right - ir.left) / z + 10, top: (tr.top + tr.height / 2 - ir.top) / z });
  };
  const hoverClear = (i: number): void => {
    setHover((h) => (h === i ? -1 : h));
    setHoverPos(null);
  };
  const hoverPreview = useMemo(() => {
    const r = hover >= 0 ? rows[hover] : undefined;
    if (r === undefined) return null;
    // 4B-1 fix:回复预览读实时条目——行冻结拍封存的 reply 引用在纯文本流式期会滞留旧正文,
    // 悬停那一刻经宿主镜像 ref 按 key 尾回扫取最新(在途轮恒列尾=O(1));无镜像 ref 调用面
    // (群聊页)回落行内引用。user 条 append-only(md 恒不变),行内引用即最新
    const reply = r.reply !== undefined ? (liveReplyOf(props.entriesRef, r.reply.key) ?? r.reply) : undefined;
    // 纯图条无正文:预览卡显占位文案(图片条数),不落空卡
    const pv = r.user.md.trim() !== '' ? previewText(r.user.md) : t('Image', '图片') + ((r.user.images?.length ?? 0) > 1 ? ` ×${r.user.images!.length}` : '');
    return { pv, reply: reply !== undefined ? previewText(reply.md) : undefined };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- entriesRef 对象引用恒定(宿主镜像),悬停翻拍即读 .current
  }, [hover, rows, props.entriesRef]);
  // 锚点直写 style 不经 React 提交(十三轮半,果冻效应根因):left/top 若走 state,重渲染
  // 落地比测量晚一拍——拖三栏滑动线/开关菜单时锚点追着布局跑,刻度悬在半空不落新边框。
  // show 仍走 state(挂卸载决策,翻转由 layout effect 当帧补锚)
  const innerRef = useRef<HTMLDivElement | null>(null);
  /** 刻度列表节点(限高直写面,2026-12-06 刻度串收进对话区——见 railAnchor cap 注) */
  const listRef = useRef<HTMLDivElement | null>(null);
  const [show, setShow] = useState(false);
  /** 首亮放行门(2026-10-31 用户复测「稳定门后仍会跳」):两次相同测量可能都落在内容未渲染的
   *  过渡布局上,条目落位后照样跳——改为时限放行:挂载 350ms 沉降期内的测量只静默写坐标不放行
   *  显示,沉降完成才可首亮(亮起即终位);已亮后实时跟随不受门限(流式高度变化不停亮)。
   *  2026-11-19 热切换轮:挂载即有行(keep-alive 缓存座重挂/切回)时沉降期缩到 40ms——座内
   *  布局随显示翻转同拍定格(RO 可立即量到终值),350ms 门只剩「刻度迟一步出现」的观感;
   *  冷座(播种未到)维持 350ms,避免首亮落在内容涌进的重排期 */
  const revealAtRef = useRef(false);
  const warmAtMountRef = useRef(rows.length > 0);
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el === null) return;
    let raf = 0;
    // 测量单点(多通道汇入):读值全部现取(padding/rect 强制同步布局),锚点直写,show 同值守卫
    const measure = (): void => {
      const a = railAnchor(el);
      if (a === null) return; // 零尺寸/异常:坐标与显隐都保持上一态,绝不写 (6,0) 毒化坐标
      applyRailGeo(a, innerRef.current, listRef.current);
      setShow((p) => {
        if (p) return a.show ? p : false; // 已亮:只随余量门收起,位置继续实时跟随
        return revealAtRef.current && a.show; // 未亮:沉降期(350ms)不放行,亮起即终位
      });
    };
    // 显隐/锚点滞后一拍的三种来源各配一条触发线(十二轮半:单挂 RO 时,交互拖拽/渲染步
    // 节流期间 RO 交付停滞,刻度状态整段拖到偶发交付才更新——缩/涨两向滞后到越过阈值很远):
    // ①RO:盒尺寸变化(三栏拖拽/视口/折叠);②resize:窗口级变化的兜底通道(rAF 去抖);
    // ③CHAT_MAX_EVENT:限宽写入方直发(thread-width 单点,App RO 落 --chat-max 内联值即同步
    //   派发,冒泡至 window)——渲染步冻结时也送达,专治 RO 停摆段;自身 left/top 写回同值
    //   自愈(setGeo 守卫截停)。2026-10-27 技术债轮 I4:原 documentElement 全树
    //   MutationObserver 补丁通道退役(观测「写入后果」改「写入本身」)
    measure();
    // 首载沉降补测(2026-10-28 用户实测:首次加载锚在左上角,加宽才复位)——首帧测量时
    // 顶栏/菜单/字体未定稿,rect 是过渡值;其后滚动口尺寸若不变 RO 不再触发,错锚即滞留。
    // 挂载后数帧+350ms+字体就绪各补测一次(railAnchor 幂等,零尺寸由守卫收起)
    const settleRafs = [2, 5, 9].map(() => requestAnimationFrame(() => measure()));
    // 沉降放行(首亮门):补测同帧放行首亮——此前测量只养坐标不显示;时长见 warmAtMountRef 注
    const settleTimer = window.setTimeout(() => {
      revealAtRef.current = true;
      measure();
    }, warmAtMountRef.current ? 40 : 350);
    void Promise.resolve(document.fonts?.ready).then(() => measure(), () => undefined);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const onResize = (): void => {
      if (raf !== 0) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        measure();
      });
    };
    window.addEventListener('resize', onResize);
    // 通道③直达不经 rAF 去抖:原 MO 微任务语义=渲染步冻结也即到,去抖会退回帧依赖
    const onChatMax = (): void => measure();
    window.addEventListener(CHAT_MAX_EVENT, onChatMax);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener(CHAT_MAX_EVENT, onChatMax);
      if (raf !== 0) cancelAnimationFrame(raf);
      settleRafs.forEach((f) => cancelAnimationFrame(f));
      window.clearTimeout(settleTimer);
    };
  }, [chatScrollRef]);
  // 挂载/重挂当帧补锚(show 翻转重渲染后,绘制前同步写 left/top,避免 fixed auto 位置闪帧)
  useLayoutEffect(() => {
    if (!show) return;
    const el = chatScrollRef.current;
    if (el === null) return;
    const a = railAnchor(el);
    if (a !== null) applyRailGeo(a, innerRef.current, listRef.current);
  }, [show, chatScrollRef]);
  /** 当前滚动位置正对的刻度(九轮):视口下缘上 40px 分界——最后一条顶边越线的用户气泡;
   *  scroll rAF 节流单点,加重显色不加长(长度变化只在 hover)。
   *  十二轮半:DOM .entry-user 与刻度序列不再同序同长(纯图/空 md 用户气泡进 DOM 不进刻度),
   *  按 data-entry-key 键寻址——越线的最后一只带键气泡反查刻度序。
   *  2026-11-18 大会话滚动 CPU 轮(用户实测「打开多个会话后滑动 CPU 高」,上千条产品口径):
   *  ①气泡节点表一次收集、按 rows 签名失效——旧实现每滚动帧 querySelectorAll 全表;
   *  ②二分查越线气泡(O(log N) 次盒读,文档序=纵向序)——旧实现逐只 gBCR 严格 O(N)/帧;
   *  ③加亮直改 DOM class,不走 state——旧实现每变一次 activeIdx 整条刻度重渲染(N 按钮+N 预览);
   *  ④80ms 节流 + 尾帧补算:加亮是视觉指示,不需要逐帧。 */
  const activeRef = useRef(-1);
  const tickRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const applyActive = useCallback((idx: number): void => {
    if (activeRef.current === idx) return;
    const prev = tickRefs.current[activeRef.current];
    if (prev !== undefined && prev !== null) prev.classList.remove('active');
    activeRef.current = idx;
    const next = tickRefs.current[idx];
    if (next !== undefined && next !== null) {
      next.classList.add('active');
      // 刻度过多条内滚动时,让当前刻度始终保持在条可见区(2026-11-20;nearest 只滚本容器)
      next.scrollIntoView({ block: 'nearest' });
    }
  }, []);
  // rows 更替(或刻度条重挂)后新按钮无 active 类:按仍有效的旧序号补回(超界归 -1)
  useLayoutEffect(() => {
    if (activeRef.current >= rows.length) activeRef.current = -1;
    const el = tickRefs.current[activeRef.current];
    if (el !== undefined && el !== null) el.classList.add('active');
  }, [rows, show]);
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el === null) return;
    if (rows.length < MIN_USERS) return;
    let raf = 0;
    let trailing: ReturnType<typeof setTimeout> | null = null;
    let lastAt = 0;
    let nodes: Element[] = [];
    let nodesSig = '';
    const collect = (): Element[] => {
      const sig = `${rows.length}:${rows[rows.length - 1]?.key ?? ''}`;
      if (sig === nodesSig && nodes.length > 0 && nodes[0]!.isConnected) return nodes;
      nodesSig = sig;
      nodes = Array.from(el.querySelectorAll('.entry-user[data-entry-key]'));
      return nodes;
    };
    const compute = (): void => {
      lastAt = performance.now();
      // 模型反查优先(入参=内容坐标):视口下缘所属轮与挂载无关,永不断档
      if (props.activeKeyAt !== undefined) {
        const rect = el.getBoundingClientRect();
        const key = props.activeKeyAt(el.scrollTop + (rect.bottom - 40 - rect.top));
        applyActive(key === null ? -1 : (keyIdx.get(key) ?? -1));
        return;
      }
      const list = collect();
      if (list.length === 0) {
        applyActive(-1);
        return;
      }
      // 判定线=滚动口下缘上 40px(2026-10-28 用户裁定:加粗刻度=「输入框上面那个会话」,
      // 旧 top+120 以视口顶为准,与尾随阅读位不符);取线上最后一只带键气泡反查刻度序
      const line = el.getBoundingClientRect().bottom - 40;
      let lo = 0;
      let hi = list.length - 1;
      let hit = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid]!.getBoundingClientRect().top <= line) {
          hit = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      applyActive(hit < 0 ? -1 : (keyIdx.get(list[hit]!.getAttribute('data-entry-key') ?? '') ?? -1));
    };
    const onScroll = (): void => {
      // 隐藏态(辅助对话/消息不足)不排动画帧:贴底跟随测试以 rAF 计数为不变量面,
      // 且隐藏态无意义;可见性随 rows.length 变化由 effect 依赖重跑承接
      if (raf !== 0 || trailing !== null) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (performance.now() - lastAt < 80) {
          trailing = setTimeout(() => {
            trailing = null;
            compute();
          }, 80);
          return;
        }
        compute();
      });
    };
    compute();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf !== 0) cancelAnimationFrame(raf);
      if (trailing !== null) clearTimeout(trailing);
    };
  }, [chatScrollRef, rows, keyIdx, applyActive]);

  // <2 条用户消息/余量不足放不下变长刻度:整条不渲染(用户裁定);辅助会话与主会话同规
  // (2026-11-18 用户裁定「辅助会话也要正常显示左侧刻度行」「到第一个阶梯时再有空隙才会显示,
  //  否则隐藏」):显隐只看本处余量门控(pad−18≥17),不按 sideChat 特判、不强行加宽内边距
  if (rows.length < MIN_USERS || !show) return <></>;


  const jump = (index: number): void => {
    const el = chatScrollRef.current;
    if (el === null) return;
    // 键寻址(十二轮半):DOM 用户气泡集 ⊇ 刻度序列(纯图/空 md 进 DOM 不进刻度),按序号
    // 反查会错位——按 data-entry-key 直取目标气泡
    const target = rows[index];
    if (target === undefined) return;
    let node = el.querySelector(`.entry-user[data-entry-key="${CSS.escape(target.key)}"]`);
    if (node === null) {
      // 未挂载条目(刻度全量、挂载窗/虚拟窗口未覆盖):先扩窗并落模型坐标(虚拟窗口下滚动事件
      // 驱动切片重算),块序列/切片落定后节点才出现——有界 rAF 轮询(≤90 帧)再落点收敛;
      // 旧实现只给扩窗返回值 true 的路径重试,跨窗跳转(返回 false)会直接放弃
      if (onReveal === undefined) return;
      // 2026-11-19 跳转后跳动根修:虚拟窗口下 revealEntry 已用 landOnUnit 按目标块独占落点并
      // 自收敛(150 帧);这里若再开一套 rAFConverge(目标 0 vs 落点 off)两循环每帧互相推翻,
      // 实测跳转后内容 ~8-13px 高频抖动。true=已接管,直接返回
      if (onReveal(target.key)) return;
      let tries = 0;
      const seek = (): void => {
        const n2 = el.querySelector(`.entry-user[data-entry-key="${CSS.escape(target.key)}"]`);
        if (n2 === null) {
          tries += 1;
          if (tries < 90) requestAnimationFrame(seek);
          return;
        }
        el.scrollTop += n2.getBoundingClientRect().top - el.getBoundingClientRect().top;
        rAFConverge(el, () => n2.getBoundingClientRect().top - el.getBoundingClientRect().top, (d) => { el.scrollTop += d; }, 2);
      };
      requestAnimationFrame(seek);
      return;
    }
    // 落点要准(用户裁定,不要平滑滑动):.entry 挂 content-visibility:auto,离屏条目
    // 只有估算高(contain-intrinsic-size),scrollIntoView 一次到位按估算高算滚动量必落偏——
    // 即时跳到位后按目标真实盒位置迭代校正;上方条目陆续水合会把目标继续推偏,迭代骨架
    // =ui-util rAFConverge 单点(eps=2,150 帧封顶:24 帧封顶实测残差 87px,级联未停循环已退役)
    el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top;
    rAFConverge(
      el,
      () => node.getBoundingClientRect().top - el.getBoundingClientRect().top,
      (delta) => {
        el.scrollTop += delta;
      },
      2,
    );
  };

  return (
    <div className="sx-rail" aria-hidden="true">
      {/* 贴滚动口左缘+中线:fixed 锚实测 x/中线 y 直写 style(测量同帧落位;translateY(-50%) 落中线)。
          挂载即锚(ref 回调):show 已亮期间 users<2→≥2 跨渲染门阈值时 inner 首次挂载,而 [show]
          布局效应不重跑——此前坐标从未写入,fixed 落静态位置=内容左缘顶部(2026-11-07 用户报障
          「运行中生成第二用户气泡产生刻度时出现在左上角」) */}
      <div
        ref={(el) => {
          innerRef.current = el;
          const sc = chatScrollRef.current;
          if (el !== null && sc !== null) {
            const a = railAnchor(sc);
            if (a !== null) applyRailGeo(a, el, listRef.current);
          }
        }}
        className="sx-rail-inner"
        role="navigation"
        aria-label={t('Session outline rail', '会话刻度导航')}
      >
        <div className="sx-rail-list" ref={listRef}>
          {rows.map((r, i) => (
            <button
              key={r.key}
              ref={(el) => {
                tickRefs.current[i] = el;
              }}
              type="button"
              className="sx-rail-tick"
              aria-label={t(`Message ${i + 1}`, `第 ${i + 1} 条消息`)}
              onClick={() => jump(i)}
              onMouseEnter={(e) => { if (!isTouchMode()) hoverAt(i, e.currentTarget); }}
              onMouseLeave={() => hoverClear(i)}
              onFocus={(e) => { if (!isTouchMode()) hoverAt(i, e.currentTarget); }}
              onBlur={() => hoverClear(i)}
            >
              <span className="sx-rail-bar" />
            </button>
          ))}
        </div>
        {/* 预览卡(2026-10-31 改版文案;2026-11-20 移出滚动列表):前段=用户输入(2 行封顶),
            后段=该轮回复正文(2 行封顶),line-clamp 省略;仅 hover/focus 一枚挂载 */}
        {hover !== -1 && hoverPreview !== null && hoverPos !== null && (
          <span className="sx-rail-preview" style={{ left: hoverPos.left, top: hoverPos.top }}>
            <span className="sx-rail-pv-user">{hoverPreview.pv}</span>
            {hoverPreview.reply !== undefined && <span className="sx-rail-pv-reply">{hoverPreview.reply}</span>}
          </span>
        )}
      </div>
    </div>
  );
  // 4B-1 memo 判等面(见下方比较器):entries 不列——行冻结模式(结构键在场)下行数据按
  // [structureVersion, seedGen] 封存,entries 经 ref 快照,纯内容帧跳过整条刻度重渲;
  // 未接键调用面(群聊页)按 entries 身份判等(旧行为)。滚动/测量全走 ref 与 DOM 直写
}, (a, b) =>
  a.chatScrollRef === b.chatScrollRef
  && a.sideChat === b.sideChat
  && a.onReveal === b.onReveal
  && a.activeKeyAt === b.activeKeyAt
  && a.structureVersion === b.structureVersion
  && a.seedGen === b.seedGen
  && (a.structureVersion !== undefined || a.entries === b.entries),
);
