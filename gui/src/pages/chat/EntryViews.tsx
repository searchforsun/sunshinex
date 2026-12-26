import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOpenMemory } from './row-view-memory';
import { agentMessageOf, isModelSwitchNotice, noticeAccentOf, retryNoticeText, systemIconOf } from './entry-notice';
import type { Components } from 'react-markdown';
import { AlertCircle, Brain, Check, ChevronDown, ChevronRight, Copy, GitFork, Info } from 'lucide-react';
import { iterationName, openGoalTab } from '../../goal-focus';
import { AgentLogo } from '../../components/agent-logo';
import { t, getLanguage } from '../../i18n';
import { localizeNotice } from '../../i18n-notice';
import { commandRunningLabel } from './ToolEntry';
import { messageTimeMs } from '../../ui-util';
import type { Connection } from '../../connection';
import { useCopyFeedback } from '../../use-copy-feedback';
import type { ChatEntry, ChatRetryNotice } from '../../chat-reducer';
import type { WakeRef } from '../../../../src/session/entry';
import { RunChangesBar, RunFooter, TipButton } from './RunFooter';
import { ArtifactsStrip } from './ArtifactsStrip';
import { useChangeCards } from '../../change-cards';
import { buildMdComponents, MarkdownCached, renderMdCached, useDirOpener, useDirResolver } from './md-render';
import { sealPartialImage, sealPartialLinks, streamMdCut, unclosedFenceLang } from './stream-md';
import { useSmoothStreamText } from './stream-pace';
import { isOfficeHiddenNotice, useUiMode } from '../../ui-mode';
import { CollapsibleBubble, PlainUserText } from './entry-user-bubble';
import { useScrollFadeRef } from '../../use-scroll-fade';

/** 用户气泡族(编辑卡/来源章/折叠气泡/图片条)=entry-user-bubble.tsx 外提(D73 批);facade 再导出保全消费面 import 零改动(mention 先例) */
export { UserEntryView, CollapsibleBubble, ImageMissing } from './entry-user-bubble';

/** 流式尾块节流渲染(「输入卡顿又复现」):ms=0 直通(逐批渲染);
 *  ms>0 时值最多每 ms 更新一次。场景:长代码块流式期间,尾块=整个未闭合围栏(streamMdCut
 *  对围栏内空行不切断→head='' tail=全文),每个 32ms 批次都全量重解析+重高亮整个已累积
 *  围栏——块越长越贵(O(n²)),与贴底布局一起把主线程吃满,键入回显排队=「输入又卡」。
 *  未闭合围栏期降到 120ms(~8 帧/s)后,代码仍连续出现但阻塞段缩短 4 倍;围栏闭合/流结束
 *  走各自分支即时渲染,最终态不受影响 */
export const STREAM_FENCE_TAIL_MS = 120;
/** 超长非围栏尾块(大表格/长清单)同样降频的字符门槛:达到即视为重渲染重灾区 */
export const STREAM_LONG_TAIL_CHARS = 2048;

/** 尾块节流统一裁决(4A-2):mermaid 未闭合=草稿态 ms=0(自有节流成图链);其他未闭合**代码**
 *  围栏降频 STREAM_FENCE_TAIL_MS(修复旧 fenceDraft=A&&!A 恒 false 的死节流);非围栏但
 *  tailMd≥STREAM_LONG_TAIL_CHARS 同样降频;短文本/围栏已闭合/流结束 ms=0 即时追平 */
export function resolveTailThrottleMs(
  streaming: boolean,
  tailMd: string,
): { mermaidDraft: boolean; throttleMs: number } {
  if (!streaming) return { mermaidDraft: false, throttleMs: 0 };
  const openLang = unclosedFenceLang(tailMd);
  const mermaidDraft = openLang === 'mermaid';
  if (mermaidDraft) return { mermaidDraft: true, throttleMs: 0 };
  const needThrottle = openLang !== null || tailMd.length >= STREAM_LONG_TAIL_CHARS;
  return { mermaidDraft: false, throttleMs: needThrottle ? STREAM_FENCE_TAIL_MS : 0 };
}

function useThrottledValue(value: string, ms: number): string {
  const [shown, setShown] = useState(value);
  const lastAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  useEffect(() => {
    if (ms <= 0) {
      if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
      setShown(value);
      return;
    }
    const now = performance.now();
    if (now - lastAtRef.current >= ms) {
      lastAtRef.current = now;
      setShown(value);
      return;
    }
    // 值一变即重排(旧定时器闭包是旧值,不清会落后一拍):仍在 ms 窗口内就排到窗口尾
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      lastAtRef.current = performance.now();
      setShown(value);
    }, ms - (now - lastAtRef.current));
  }, [value, ms]);
  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
  }, []);
  return ms <= 0 ? value : shown;
}

/** 会话条目渲染件群（D32 批C-4 拆分自 Chat.tsx；D73 批用户气泡族出叶 entry-user-bubble.tsx,
 *  facade 再导出）：run 状态行/思考折叠行/系统行(含旁白着色)/命令行与单条渲染单元。memo 语义与
 *  DOM 逐字节不变;md 渲染工厂(keepUrl/buildUserMdComponents/buildMdComponents/renderUserMd)
 *  与 token 工具留 Chat 原路径消费。行为零变化(Chat.test 转录组为锚)。 */

/** 秒数格式(G14.118 中文单位,扩时日档):<60s 「34秒」;≥60s 「5分 20秒」;≥1h 「6小时 1分」;
 *  ≥1d 「2天 3小时」(运行态行/外置轮品牌行共用;en 恒英文单位)——长任务(361分)不再挤在分钟档。
 *  导出:外置轮品牌行(AgentTranscriptTab)复用同一格式 */
export function runElapsed(seconds: number): string {
  if (seconds < 60) return t(`${seconds}s`, `${seconds}秒`);
  if (seconds < 3600) return t(`${Math.floor(seconds / 60)}m ${seconds % 60}s`, `${Math.floor(seconds / 60)}分 ${seconds % 60}秒`); // G14.185b 分秒之间加间隙
  if (seconds < 86_400) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return t(`${h}h ${m}m`, `${h}小时 ${m}分`);
  }
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  return t(`${d}d ${h}h`, `${d}天 ${h}小时`);
}


/** run 状态行(G11 §1.2):streaming=Working(旋转环+1s tick+会话 tokens);封段=✓ Worked for Xs 淡灰
 *  保留。memo 包裹:sealed 行 entry/tokens 双稳定→不随 token 帧重渲;tick 是组件内部 state 自驱动,
 *  memo 不影响;tokens 变化(usage 帧)仍重渲(期望行为)。种子历史无 run 条,重连后自下一轮
 *  model-start 恢复(spec §0) */
export const RunEntryView = memo(function RunEntryView({ entry, collapsed, onToggle, wake, scheduled, restored, onOpenTask, taskAgentOf, retry }: { entry: ChatEntry; collapsed?: boolean; onToggle?: (key: string) => void; wake?: WakeRef[]; scheduled?: true; restored?: true; onOpenTask?: (ref: string) => void; /** kind 自愈映射(转录回执单点;旧档 wake 无 kind 时补辨分型) */ taskAgentOf?: (id: string) => import('./tool-entry-data').TaskAgentRef | undefined; /** 模型请求自动重连指示（瞬态；有值替代 Working 显示次数，恢复后清空） */ retry?: ChatRetryNotice }): JSX.Element {
  const [, setTick] = useState(0);
  const streaming = entry.streaming === true;
  useEffect(() => {
    if (!streaming) return;
    const h = setInterval(() => setTick((v) => v + 1), 1_000);
    return () => clearInterval(h);
  }, [streaming]);
  // bg-wake 批F(spec §6):唤醒前缀——只有任务名可点(bg:<账本id>/板 id 路由,stopPropagation 鼠标+键盘
  // 都不触发折叠);「后台任务」「唤醒」恒静态,无名整行纯文本无点击元素。悬浮提示 data-tip(§13.1 禁原生 title)
  const first = wake?.[0];
  // kind 自愈(「唤醒也是子智能体唤醒,跳转也要到子智能体页」):daemon 侧 kind
  // 缺席(旧档 wake 引用/旧 daemon 帧)时按转录回执映射(taskAgentOf)补辨——dispatch/spawn 腿=
  // 子智能体,exec 腿=后台命令;板任务不参与映射(板名解析自带 board 面)。路由随型:bgsub:=
  // 子智能体页签定位,bg:=后台命令页
  const firstKind = first === undefined
    ? undefined
    : first.board === true
      ? first.kind
      : (first.kind ?? taskAgentOf?.(first.id)?.kind);
  const nameEl = first !== undefined && first.name !== undefined ? (
    <span
      className="wake-name"
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onOpenTask?.(first.board === true ? (first.boardRef ?? first.id) : `${firstKind === 'subagent' ? 'bgsub' : 'bg'}:${first.id}`);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onOpenTask?.(first.board === true ? (first.boardRef ?? first.id) : `${firstKind === 'subagent' ? 'bgsub' : 'bg'}:${first.id}`);
        }
      }}
    >
      {first.name}
    </span>
  ) : undefined;
  // 前缀按任务类分型(「唤醒的改成后台命令/子智能体」):exec=后台命令、
  // subagent=子智能体;板任务/映射也无出处才回落泛称「后台任务」。中文有名尾段「唤醒」同构随类
  const wakeLead = (() => {
    if (first === undefined) return undefined;
    if (firstKind === 'exec') return first.name !== undefined ? t('Woken by background command ', '后台命令 ') : t('Woken by background command', '后台命令唤醒');
    if (firstKind === 'subagent') return first.name !== undefined ? t('Woken by subagent ', '子智能体 ') : t('Woken by subagent', '子智能体唤醒');
    return first.name !== undefined ? t('Woken by background task ', '后台任务 ') : t('Woken by background task', '后台任务唤醒');
  })();
  const wakePrefix = first !== undefined ? (
    <span className="wake-prefix">
      <span className="wake-lead">{wakeLead}</span>
      {first.name !== undefined && nameEl}
      {/* 尾段仅中文语法需要(「后台任务 X 唤醒」);en 语序尾段为空,空 key 不进 i18n 表 */}
      {first.name !== undefined && getLanguage() === 'zh' && <span className="wake-tail">唤醒</span>}
    </span>
  ) : undefined;
  // 定时唤醒前缀(文案迁显示层):scheduled 标记行整行静态
  // (无任务名段无点击),单行 flex 版式与 bg-wake 前缀同族;与 wake 互斥(一轮只属一族)
  const scheduledPrefix = first === undefined && scheduled === true ? (
    <span className="wake-prefix">
      <span className="wake-lead">{t('Scheduled wake', '定时唤醒')}</span>
    </span>
  ) : undefined;
  // 重启自动唤醒前缀(「重启自动唤醒也要和后台任务唤醒一样显示」):restored
  // 标记行整行静态(无任务名段无点击),与 bg-wake/定时前缀同族同版式——band 由此从裸「运行中 N 秒」
  // 变为「中断自动唤醒，运行中 N 秒 >」(run-sep 逗号既有)
  const restoredPrefix = first === undefined && scheduled !== true && restored === true ? (
    <span className="wake-prefix">
      <span className="wake-lead">{t('Interrupted auto-wake', '中断自动唤醒')}</span>
    </span>
  ) : undefined;
  const runPrefix = wakePrefix ?? scheduledPrefix ?? restoredPrefix;
  const wakeStart = wake !== undefined || scheduled === true || restored === true;
  if (!streaming) {
    // G14.31:sealed 行即轮折叠开关——点击折叠/展开其后工具与思考行;chevron 恒渲染、hover 显形。
    // data-entry-key=跨 Sunx 归因行定位锚(接收方点击来源行,滚到发送方该轮)
    return (
      <div
        className={`entry entry-run sealed${wakeStart ? ' wake-start' : ''}`}
        data-entry-key={entry.key}
        aria-label="run summary"
        role={onToggle !== undefined ? 'button' : undefined}
        tabIndex={onToggle !== undefined ? 0 : undefined}
        aria-expanded={onToggle !== undefined ? !collapsed : undefined}
        onClick={onToggle !== undefined ? () => onToggle(entry.key) : undefined}
        onKeyDown={
          onToggle !== undefined
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onToggle(entry.key);
                }
              }
            : undefined
        }
      >
        {runPrefix}
        {runPrefix !== undefined && <span className="run-sep">{t(', ', '，')}</span>}
        <span className="run-status">
          {entry.stopped === true
            ? t('Stopped', '已停止')
            : entry.seconds !== undefined
              ? t(`Worked for ${runElapsed(entry.seconds)}`, `已运行 ${runElapsed(entry.seconds)}`)
              : t('Worked', '已运行')}
        </span>
        {onToggle !== undefined && (
          <span className="run-chev" aria-hidden="true">
            {collapsed ? <ChevronRight size={14} strokeWidth={1.75} /> : <ChevronDown size={14} strokeWidth={1.75} />}
          </span>
        )}
      </div>
    );
  }
  const elapsed = entry.ts !== undefined ? Math.max(0, Math.round((Date.now() - entry.ts) / 1000)) : 0;
  // G14.11:状态行只示时长(圆圈/tokens 迁工具行尾)——tokens 参数保留由调用面透传(历史签名)
  // 运行中也可折叠:折叠留最后一条工具/思考行与最后一段正文,封段后常规折叠。
  // data-entry-key 同上（跨 Sunx 归因定位锚）
  return (
    <div
      className={`entry entry-run live${wakeStart ? ' wake-start' : ''}`}
      data-entry-key={entry.key}
      role={onToggle !== undefined ? 'button' : 'status'}
      aria-label="run status"
      tabIndex={onToggle !== undefined ? 0 : undefined}
      aria-expanded={onToggle !== undefined ? !collapsed : undefined}
      onClick={onToggle !== undefined ? () => onToggle(entry.key) : undefined}
      onKeyDown={
        onToggle !== undefined
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onToggle(entry.key);
              }
            }
          : undefined
      }
    >
      {runPrefix}
      {runPrefix !== undefined && <span className="run-sep">{t(', ', '，')}</span>}
      <span className={`run-status${retry !== undefined ? ' run-retrying' : ''}`}>
        {retry !== undefined ? retryNoticeText(retry) : t('Working', '运行中')}
      </span>
      <span className="run-meta" aria-hidden="true">{runElapsed(elapsed)}</span>
      {onToggle !== undefined && (
        <span className="run-chev" aria-hidden="true">
          {collapsed ? <ChevronRight size={14} strokeWidth={1.75} /> : <ChevronDown size={14} strokeWidth={1.75} />}
        </span>
      )}
    </div>
  );
});


/** 思考链折叠行(G11 §3):折叠=Brain 图标+「思考中.../思考 Ns」+末行内联预览(尾锚定,新内容自右
 *  推入旧文左流=「往前流动」,左缘 mask 渐隐);展开=全文内滚容器(streaming 时贴底闩吸底,
 *  直设 scrollTop 不平滑——逐 token 跟手;用户上翻即放手,同主对话非对称闩)。展开/折叠
 *  grid-rows 过渡(同工具行公式) */
export const ThinkingEntryView = memo(function ThinkingEntryView({ entry, foldScope }: { entry: ChatEntry; /** 展开态记忆作用域(会话 id):虚拟窗重挂续态 */ foldScope?: string }): JSX.Element {
  const [open, setOpen] = useOpenMemory(foldScope, `thinking:${entry.key}`);
  const [, setTick] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fadeScrollRef = useScrollFadeRef<HTMLDivElement>();
  const setScrollEl = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    fadeScrollRef(el);
  }, [fadeScrollRef]);
  /** 展开体内滚贴底闩:仅距底 <4 重贴;上翻/滚轮即放手——流式 md 增长不得抵消用户阅读位 */
  const bodyStickRef = useRef(true);
  const streaming = entry.streaming === true;
  /** 思考流静默检测:最近一条思考增量时刻(md 变化即增量)。静默 >3s 视为思考已完成——
   *  行就地定格「思考了 N秒」(N=首增量→最近增量,与内核封口 streamTs 同口径),不再走表;
   *  端点攒块的静默参数生成窗不被盖进思考计时(与封口数字一致,接棒零跳变) */
  const lastDeltaRef = useRef(Date.now());
  useEffect(() => {
    lastDeltaRef.current = Date.now();
  }, [entry.md]);
  useEffect(() => {
    if (!streaming) return;
    const h = setInterval(() => setTick((v) => v + 1), 1_000); // G14.37:流式秒针——头部持续计数
    return () => clearInterval(h);
  }, [streaming]);
  useEffect(() => {
    if (open && streaming && bodyStickRef.current && scrollRef.current !== null) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [open, streaming, entry.md]);
  // G14.37 流式两件套:头部秒数持续计数 / 内容右向流动窗(G14.52:速率显示去——思考行占满整行)
  const elapsed = streaming && entry.ts !== undefined ? Math.max(1, Math.round((Date.now() - entry.ts) / 1000)) : undefined;
  const quiet = streaming && Date.now() - lastDeltaRef.current > 3_000;
  const quietSeconds = Math.max(1, Math.ceil(Math.max(0, lastDeltaRef.current - (entry.ts ?? lastDeltaRef.current)) / 1000));
  const flow = streaming ? entry.md.slice(-220) : ''; // G14.79:加宽尾窗,宽行下思考内容充满整行
  return (
    <div className={`entry entry-thinking${open ? ' open' : ''}${streaming ? ' streaming' : ''}`}>
      <button
        type="button"
        className="thinking-summary"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => {
            if (!v) bodyStickRef.current = true; // 展开即贴底跟流
            return !v;
          });
          window.dispatchEvent(new Event('sx-row-toggle')); // 贴地时展开/收起→滚动跟随(use-chat-scroll)
        }}
      >
        <Brain size={14} strokeWidth={1.75} aria-hidden="true" />
        <span className="thinking-label">
          {streaming && quiet ? (
            /* 思考流静默=思考已完成:就地定格「思考了 N秒」(真实思考时长,不再走表)——
               与内核封口(streamTs 口径)同值,接棒零跳变 */
            t(`Thought for ${quietSeconds}s`, `思考了 ${quietSeconds}秒`)
          ) : streaming ? (
            /* 流光文字(思考行与执行行同语言);秒数向上取整最少 1s(
               「思考最少 1s,向上取整」——亚秒/0 值不再显 0 秒) */
            <span className="exec-running-text">{t(`Thinking ${Math.max(1, Math.ceil(elapsed ?? 0))}s`, `思考中 ${Math.max(1, Math.ceil(elapsed ?? 0))}秒`)}</span>
          ) : entry.seconds !== undefined ? (
            t(`Thought for ${Math.max(1, Math.ceil(entry.seconds))}s`, `思考了 ${Math.max(1, Math.ceil(entry.seconds))}秒`)
          ) : (
            t('Thought', '思考')
          )}
        </span>
        {streaming && !open && !quiet && flow !== '' && (
          <span className="thinking-flow" aria-hidden="true">
            {flow}
          </span>
        )}
        <ChevronRight className="think-chev" size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <div className="think-body">
        <div className="think-body-inner">
          <div
            className="thinking-scroll"
            ref={setScrollEl}
            onScroll={(e) => {
              const el = e.currentTarget;
              bodyStickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
            }}
            onWheel={(e) => {
              if (e.deltaY < 0) bodyStickRef.current = false;
            }}
          >
            <pre className="thinking-detail">{entry.md}</pre>
          </div>
        </div>
      </div>
    </div>
  );
});


/** 系统行图标(G11 §4):error=AlertCircle;notice 按 md 形态分流(委派 ✻=Bot/agent 消息 [a → b]
 *  =MessageSquare/通用=Info)。md 原文不动,纯前置装饰 */
/** 单条渲染单元(React.memo):reducer 保未动条目引用——流式 token 帧只有流式条重渲染(md 解析 O(1) 摊销)。
 *  G8d T5:streaming 条末挂流式光标 span.sx-stream-cursor(闪灭动画定义在 app.css 特批小段;done 收段
 *  条 streaming=false → 光标随 memo 重渲染退场)。G11 §4 结构化:.entry-md 包装(含 icon 时 has-icon
 *  类)+.entry-md-body 内 md 与光标(后代查询兼容)。G11 §6 终审:footer 收敛为 footerRun(条目引用
 *  而非元素)——调用面传 `runFooterByEntry.get(entry.key)`(undefined 恒稳定,reducer 保条目引用,浅
 *  比较恢复命中),组件内在场时自渲染 RunFooter;终审前传 ReactNode 每帧新建元素击穿 memo,长会话
 *  每 token 触发历史末条全文重解析 */
/** 流式分域渲染(对齐 TUI 块缓冲口径,「正文流式期间状态行向下抖动」):
 *  已完成块=整块 markdown(memo——头串稳定即跳过重解析),在途尾块=markdown 实时渲染。
 *  「实时渲染从上层统一定,穷尽不完」:结构前缀枚举(tailIsStructured)
 *  退役——代码块/引用行等随 token 成形;切分见 streamMdCut(围栏内空行不切断)。mermaid 未闭合=
 *  live 试渲流式(节流成图随流生长,半截语法保留上一帧;「无法实时流式渲染」
 *  推翻此前零 render 等闭合策略);闭合后正式成图入缓存。尾块=在途块,晋升并入 memo 头 */
const MarkdownHead = memo(function MarkdownHead({ md, components }: { md: string; components: Components }): JSX.Element {
  if (md === '') return <></>;
  return <>{renderMdCached(md, components)}</>;
});

/** 斜杠命令三态系统提示行(「显示成系统提示行,不是普通工具行;系统提示也要
 *  三态;不受工具折叠影响」):daemon runCommand 落的 tool-call/tool-result 行(name=/cmd)在此以
 *  notice 形态直渲——运行中 spinner+「上下文压缩中」/完成 ✓+回执/失败 ✗+错误;不进 ToolSegBlock
 *  聚合,不入轮次折叠区(use-chat-fold 同步豁免) */
export function isCommandEntry(e: ChatEntry): boolean {
  return e.kind === 'tool' && typeof e.name === 'string' && e.name.startsWith('/');
}
export const CommandEntryView = memo(function CommandEntryView({ entry }: { entry: ChatEntry }): JSX.Element {
  const name = entry.name ?? '';
  if (name === '/goal') return <></>; // 目标模式状态由顶部目标条+目标页签承载，命令行提示行不刷屏
  const done = entry.result !== undefined;
  const failed = done && entry.result?.ok === false;
  const text = done ? localizeNotice(entry.result?.text ?? '') : commandRunningLabel(name); // 运行态由波纹承载,不加 ...
  // 统一样式语言(「不要 ✓;成功=灰色叹号系统提示,失败=红色叹号+背景框」):
  // 成功/运行中=entry-notice(Info 灰);失败=entry-error(AlertCircle err 色+err 底框,与 error 条同款)
  return (
    <div className={`entry ${failed ? 'entry-error' : 'entry-notice'} cmd-entry`} role="status" data-cmd={name} data-state={!done ? 'running' : failed ? 'failed' : 'done'}>
      <div className="entry-md has-icon">
        <span className="entry-icon">
          {failed ? <AlertCircle size={14} strokeWidth={1.75} aria-hidden="true" /> : <Info size={14} strokeWidth={1.75} aria-hidden="true" />}
        </span>
        <div className={`entry-md-body${!done ? ' exec-running-text' : ''}`}>{text !== '' ? text : name}</div>
      </div>
    </div>
  );
});

/** /goal 自动迭代轮次头（任务唤醒样式单行：`目标迭代 {名}，正在运行 N 秒`，无图标——
 *  2026-12-26 用户裁定；运行中每秒跳字，轮收束转「已运行」；点击跳目标页签对应迭代行）。
 *  轮次权威态经 goalRounds 查询（goal 帧/快照整替），marker 自带 startedAt 兜底旧档。 */
function GoalIterationRow({ gi, goalRounds }: { gi: { goalId: string; round: number; startedAt?: number }; goalRounds?: readonly import('../../../../src/types').GoalRun[] }): JSX.Element {
  const it = goalRounds?.find((g) => g.id === gi.goalId)?.iterations.find((i) => i.round === gi.round);
  const startedAt = it?.startedAt ?? gi.startedAt ?? Date.now();
  const live = it === undefined ? true : it.status === 'running' || it.status === 'verifying';
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const h = window.setInterval(() => setTick((v) => v + 1), 1_000);
    return () => window.clearInterval(h);
  }, [live]);
  const seconds = Math.max(0, Math.round(((it?.endedAt ?? (live ? Date.now() : startedAt)) - startedAt) / 1000));
  return (
    <div
      className="entry entry-run goal-iter-entry"
      role="status"
      data-tip={t('View this round in Goal tab', '在目标页签查看本轮')}
      onClick={() => openGoalTab({ goalId: gi.goalId, round: gi.round })}
    >
      <span className="goal-iter-lead">{t(`Goal iteration ${iterationName(gi.round)}`, `目标迭代 ${iterationName(gi.round)}`)}</span>
      <span className="run-sep">{t(', ', '，')}</span>
      <span className="run-status">{live ? t('Working', '正在运行') : t(`Worked for ${runElapsed(seconds)}`, `已运行 ${runElapsed(seconds)}`)}</span>
      {live && <span className="run-meta" aria-hidden="true">{runElapsed(seconds)}</span>}
    </div>
  );
}

export const ChatEntryView = memo(function ChatEntryView({ entry, footerRun, conn, sessionId, viewScope, root, onOpError, onOpenWeb, onRunInTerminal, onOpenArtifacts, onFork, onOpenFile, onOpenDiff, onRestore, onOpenTurn, onTurnRestore, onOpenAgent, onOpenSession, sideChat, onOpenLeader, goalRounds }: { entry: ChatEntry; footerRun?: ChatEntry; conn?: Connection; sessionId?: string; viewScope?: string; root?: string; onOpError?: (err: unknown) => void; onOpenWeb?: (url: string) => void; onRunInTerminal?: (command: string) => void; onOpenArtifacts?: () => void; onFork?: (runKey: string) => void | Promise<unknown>; onOpenFile?: (p: string) => void; onOpenDiff?: (path: string) => void; onRestore?: (path: string) => void | Promise<unknown>; onOpenTurn?: (run: number, path: string) => void; onTurnRestore?: (run: number, paths: string[]) => Promise<Array<{ path: string; ok: boolean; stale?: boolean; noCheckpoint?: boolean }>>; onOpenAgent?: (label: string, agentTitle: string, task?: string, activityKey?: string) => void; onOpenSession?: (sessionId: string) => void; sideChat?: boolean; onOpenLeader?: (m: { from: string; text: string }) => void; goalRounds?: readonly import('../../../../src/types').GoalRun[] }): JSX.Element {
  /* conn/sessionId/root/onOpError=轮末产物卡区(ArtifactsStrip,spec §4)数据与动作面;
   *  onOpenArtifacts=产物库页签入口(节头「全部产物 →」链接,App openArtifactsTab 下发;缺席不渲染链接) */
  const office = useUiMode() === 'office';
  /** 改动卡条显隐(普通态不显示,开发者模式缺省开) */
  const changeCards = useChangeCards();
  const msg = agentMessageOf(entry);
  /** 插入气泡(成员报告/send_message)不支持编辑(「插入会话去掉编辑能力和入口,
   *  包括智能体团队的 send_message」):能力与入口一并撤除——气泡只读,复制保留 */
  const accent = noticeAccentOf(entry);
  const icon = accent !== null ? accent.icon : systemIconOf(entry);
  /** 模型切换说明（与 fork 提示同档上边距）:notice 形态按文案单点识别 */
  const modelSwitch = entry.kind === 'notice' && isModelSwitchNotice(entry.md);
  const { status: copied, copy: copyText } = useCopyFeedback();
  // G14.85:正文工作区文件链接化(工厂按 onOpenFile 装配;引用稳定仅 onOpenFile 变化时重建);
  // isDir=目录解析(目录链接显黄目录;context 缺省恒 false——代理转录等无会话索引面按文件)
  const isDir = useDirResolver();
  const openDir = useDirOpener();
  const mdc = useMemo(() => buildMdComponents(onOpenFile ?? (() => undefined), isDir, { onOpenDirectory: openDir ?? undefined }), [onOpenFile, isDir, openDir]);
  const streaming = entry.streaming === true;
  const smoothMd = useSmoothStreamText(entry.md, streaming); // 输出平滑器：突发 token 按帧均匀吐出（测试态直出）
  // 闭流 settle 期平滑器仍在追平（smoothMd 落后于终稿）：继续走流式尾块渲染，避免半截链接/不完整 md 外露与终稿重排跳动
  const settling = !streaming && accent === null && smoothMd !== entry.md;
  const streamLike = accent === null && (streaming || settling);
  // 块缓冲切分:安全空行为界(未闭合围栏不切断)——前段=已完成块,尾段=在途块
  let headMd = '';
  let tailMd = '';
  if (streamLike) {
    const cut = streamMdCut(smoothMd);
    headMd = cut.head;
    tailMd = sealPartialImage(sealPartialLinks(cut.tail)); // 半截链接/图片语法收口,不外露 md 原始目标
  }
  // 尾块节流统一裁决(见 resolveTailThrottleMs 注):未闭合**代码**围栏降频重渲(修复旧
  // fenceDraft=streaming&&hasUnclosedFence&&!mermaidDraft 恒 false 的死节流);mermaid 草稿
  // 有自己的节流成图链走 ms=0;超长非围栏尾块(大表格)同样降频;闭合/流结束即时追平。
  const { mermaidDraft, throttleMs } = resolveTailThrottleMs(streaming, tailMd);
  const mdcTail = useMemo(
    () => buildMdComponents(onOpenFile ?? (() => undefined), isDir, { mermaidDraft, onOpenDirectory: openDir ?? undefined }),
    [onOpenFile, isDir, mermaidDraft, openDir],
  );
  const tailShown = useThrottledValue(tailMd, throttleMs);
  // /goal 自动迭代轮次头（类后台唤醒：点击跳目标页签并定位对应迭代行）
  if (entry.kind === 'notice' && entry.goalIteration !== undefined) return <GoalIterationRow gi={entry.goalIteration} goalRounds={goalRounds} />;
  // 办公模式(ui-mode.ts):记忆/技能更新旁白不显示
  if (office && isOfficeHiddenNotice(entry.kind, entry.md)) return <></>;
  if (msg !== null) {
    // 与插入档用户胶囊同形(+发送人名可点;无编辑):限高折叠 + 下沿复制。
    // from=leader:点击=定位主对话对应发送气泡
    const fromLeader = msg.from === 'leader';
    const fromLabel = fromLeader ? 'leader' : msg.from;
    return (
      <div className="entry entry-user entry-user-insert agent-msg" data-from={fromLabel}>
        <div className="agent-msg-head">
          {/* 成员互发图标=机器人（「从气泡图标改成机器人的图标」）：图标进可点元素
              内部——与名称同 accent 色、同段下划线（用户裁定「图标灰度不一致」「蓝色下划线要包含图标」） */}
          {fromLeader && onOpenLeader !== undefined ? (
            <button
              type="button"
              className="agent-msg-from"
              onClick={() => onOpenLeader({ from: 'leader', text: msg.text })}
            >
              <AgentLogo label={fromLabel} size={16} />
              <span>{fromLabel}</span>
            </button>
          ) : !fromLeader && onOpenAgent !== undefined ? (
            <button
              type="button"
              className="agent-msg-from"
              onClick={() => onOpenAgent(msg.from, msg.from)}
            >
              <AgentLogo label={fromLabel} size={16} />
              <span>{fromLabel}</span>
            </button>
          ) : (
            <span className="agent-msg-from">
              <AgentLogo label={fromLabel} size={16} />
              <span>{fromLabel}</span>
            </span>
          )}
        </div>
        {msg.text !== '' && (
          <CollapsibleBubble text={msg.text} render={(md) => <div className="agent-msg-text"><PlainUserText md={md} onOpenFile={onOpenFile} /></div>} />
        )}
        <div className="user-actions">
          {entry.ts !== undefined && <span className="user-time">{messageTimeMs(entry.ts)}</span>}
          <TipButton
            className="user-action"
            tip={copied === 'ok' ? t('Copied', '已复制') : copied === 'fail' ? t('Not copied', '未复制') : t('Copy', '复制')}
            label="Copy"
            icon={copied === 'ok' ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => copyText(msg.text)}
          />
        </div>
      </div>
    );
  }
  // 辅助会话与主会话绑定,不渲染「以上内容分叉自会话」fork 注记
  if (sideChat === true && entry.kind === 'notice' && entry.md.startsWith('[fork-origin]')) return <></>;
  if (entry.kind === 'notice' && entry.md.startsWith('[fork-origin]')) {
    // fork 分割点(合成 notice 段行,daemon attach 按 upToLine 边界装载):文案即分割语义——
    // 本行**以上**=fork 前来自父会话的内容,**以下**=子会话新内容;父会话名可点回源。
    // 坏编码退普通 notice 渲染不丢行
    let info: { sessionId: string; title: string } | null = null;
    try {
      const parsed = JSON.parse(entry.md.slice('[fork-origin]'.length)) as { sessionId?: unknown; title?: unknown };
      if (typeof parsed.sessionId === 'string' && typeof parsed.title === 'string') info = { sessionId: parsed.sessionId, title: parsed.title };
    } catch {
      /* 退普通 notice */
    }
    if (info !== null) {
      return (
        <div className="entry entry-notice fork-origin" role="status">
          <span className="entry-icon">
            <GitFork size={14} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="entry-md">
            {t('Content above forked from session', '以上内容分叉自会话')}：
            <button type="button" className="fork-origin-link" onClick={() => onOpenSession?.(info!.sessionId)}>
              {info!.title}
            </button>
          </div>
        </div>
      );
    }
  }
  return (
    <div
      className={`entry entry-${entry.kind}${streaming ? ' streaming' : ''}${modelSwitch ? ' model-switch' : ''}`}
      {...(accent?.tag !== undefined
        ? { 'data-notice-tag': accent.tag, 'data-notice-ref': accent.ref ?? '', 'data-notice-clickable': '1' }
        : {})}
    >
      <div className={`entry-md${icon !== null ? ' has-icon' : ''}`}>
        {icon !== null && <span className={`entry-icon${accent !== null ? ' accent' : ''}`}>{icon}</span>}
        <div className="entry-md-body">
          {streamLike ? (
            <>
              <MarkdownHead md={headMd} components={mdc} />
              {/* 尾块:未闭合 mermaid=live 试渲随流成图;闭合后正式成图(迁头块,缓存命中零闪)。
                  渲染串用 tailShown(未闭合围栏期 120ms 节流,见上方注) */}
              {tailShown !== '' && (
                <div className="entry-stream-tail-md">
                  {/* draft=true:流式尾块逐批新串绕缓存(不污染窗口);processor 单例仍省装配 */}
                  <MarkdownCached md={tailShown} components={mdcTail} draft />
                </div>
              )}
            </>
          ) : (
            <MarkdownCached md={accent !== null ? accent.md : smoothMd} components={mdc} />
          )}
        </div>
      </div>
      {/* 辅助会话正文不渲染 fork/回退行 */}
      {/* 辅助会话仅裁 fork 入口(「只让去掉 fork 入口」):复制/步数/tokens/时间照常 */}
      {/* 改动条在正文与复制行之间(「正文后审查行放到复制按钮行上面,正文下面」) */}
      {/* 轮末产物卡区(spec §4):改动条之前;conn/sessionId 缺席面(子智能体转录/测试桩)不渲染 */}
      {footerRun !== undefined && footerRun.stopped !== true && conn !== undefined && sessionId !== undefined && footerRun.artifacts !== undefined && footerRun.artifacts.length > 0 && (
        <ArtifactsStrip
          artifacts={footerRun.artifacts}
          conn={conn}
          sessionId={sessionId}
          root={root}
          onOpenFile={onOpenFile}
          onOpenWeb={onOpenWeb}
          onRunInTerminal={onRunInTerminal}
          onOpError={onOpError}
          onOpenArtifacts={onOpenArtifacts}
        />
      )}
      {changeCards && footerRun !== undefined && footerRun.stopped !== true && footerRun.changes !== undefined && footerRun.changes.length > 0 && (
        <RunChangesBar
          changes={footerRun.changes}
          run={footerRun}
          onOpenDiff={onOpenDiff}
          onRestore={onRestore}
          onOpenTurn={onOpenTurn}
          onTurnRestore={onTurnRestore}
          viewScope={viewScope}
        />
      )}
      {/* 「意外出现暂停时,不显示复制分叉图标行」;
          「正文中已停止状态不要显示 diff 产物等内容」:停态轮整组不渲——卡点行/改动条(RunChangesBar
          含 diff 撤销)/产物卡全退场,暂停画面只留正文与错误说明;续跑(激活唤醒)后 stopped 旗
          撤销,交付面自然回归 */}
      {footerRun !== undefined && footerRun.stopped !== true && <RunFooter text={entry.md} run={footerRun} onFork={sideChat === true ? undefined : onFork} />}
    </div>
  );
});
