import { useEffect, useRef, useState } from 'react';
import { t } from './i18n';
import { useUsageStats } from './usage-stats';
import { fmtSpeed, fmtTtftValue } from './ui-util';
import { zoomScale } from './ui-zoom';
import { isTouchMode } from './touch-hover';

/**
 * G14.18 上下文圆环(composer 模型 pill 左侧):SVG donut 示上文占用率(ctx 面 used/window),
 * hover(或点击/聚焦)弹回溯小层——占用总量+上下文构成明细(ctx 面 parts 逐段 tokens/条数)
 * +轮次步数/累计 tokens/缓存命中。G14.21 裁定:模型·强度行去除(pill 就在圆环旁,冗余)。
 * 纯展示组件:数据由 Chat 注入(sessionContext 拉取 + reducer 累计面),onOpen 供悬停时
 * 拉新(弹层永远看刚落的数据)。色阶随占用率:<70% 常态(accent)、<90% 预警(warn)、
 * 其余高危(err)。弹层复用 pill-pop 定位面(锚右上,展开向左不越卡沿)。
 */

interface ContextRingProps {
  /** 当前上文占用 tokens(ctx 面估算/水位) */
  used: number;
  /** 窗口预算 tokens(resolveRunWindow 同源) */
  window: number;
  /** 上下文构成明细(ctx 面分段:stable/instructions/skills/memory/compacted/chain/skill) */
  parts: ReadonlyArray<{ id: string; tokens: number; count: number }>;
  /** 会话任务轮数(run 条计数) */
  runs: number;
  /** 会话累计步数 */
  steps: number;
  /** 会话累计 tokens(usage 面) */
  tokens: number;
  /** 会话累计缓存命中 tokens */
  cacheTokens: number;
  /** 会话累计输出 tokens(completion_tokens 水位;token 速度分子) */
  completionTokens?: number;
  /** 会话模型请求时长累计 ms(解码窗=genMs−ttftMs) */
  genMs?: number;
  /** 会话首字延迟累计 ms 与计得轮数(平均 TTFT=ttftMs/ttftRounds) */
  ttftMs?: number;
  ttftRounds?: number;
  /** 弹层将显示(悬停进入/聚焦/点开)——调用方拉新数据 */
  onOpen?: () => void;
}

/** 分段标识 → 展示名(G14.21;id 与 harness contextBreakdown BreakdownPartId 对齐) */
function partName(id: string): string {
  switch (id) {
    case 'stable':
      return t('System', '系统段');
    case 'instructions':
      return t('Instructions', '指令快照');
    case 'skills':
      return t('Skills', '技能快照');
    case 'agents':
      return t('Sub-agents', '子智能体');
    case 'teams':
      return t('Agent teams', '智能体团队');
    case 'memory':
      return t('Memory', '记忆');
    case 'compacted':
      return t('Compacted', '压缩块');
    case 'chain':
      return t('Chain', '会话链');
    case 'skill':
      return t('Pending skill', '待注入技能');
    default:
      return id;
  }
}

const R = 7;
const CIRC = 2 * Math.PI * R;

/** 占用率 → 色阶档(0 常态/1 预警/2 高危) */
function level(pct: number): 0 | 1 | 2 {
  if (pct >= 90) return 2;
  if (pct >= 70) return 1;
  return 0;
}

export function ContextRing(props: ContextRingProps): JSX.Element {
  const { used, window: win, parts, runs, steps, tokens, cacheTokens, completionTokens, genMs, ttftMs, ttftRounds, onOpen } = props;
  // 用量统计开关(2026-11-14 用户裁定「转圈里的具体数字只留百分比,除了第一行总的」):关=构成段
  // 只留百分比(去括号去具体 tokens)、轮次/步数行整行隐、缓存命中率只留百分比
  const usageOn = useUsageStats();
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const popRef = useRef<HTMLDivElement | null>(null);
  // G14.62:弹层锚圆环向左展开,窄主区会压过菜单分界——展开后量主区左界,越界即右移收回。
  // 用 translateX(right:0 锚定下 margin-left 会被 auto 边吸收,不位移)
  useEffect(() => {
    if (!open) return;
    const pop = popRef.current;
    const main = document.querySelector('.sx-main');
    if (pop === null || main === null) return;
    pop.style.transform = '';
    const over = main.getBoundingClientRect().left + 8 - pop.getBoundingClientRect().left;
    // over 是视觉 px(gBCR 同域),transform 写本地空间=视觉/根放缩(ui-zoom.ts 跨空间契约)
    if (over > 0) pop.style.transform = `translateX(${Math.round(over / zoomScale())}px)`;
  }, [open]);
  const pct = win > 0 ? Math.min(100, Math.round((used / win) * 100)) : 0;
  // 弧长与示数分离:占用 >0 即画最短 3% 弧(大窗口小会话真值四舍五入为 0% 时圆环不可辨);
  // 弹层示数仍用真实 pct
  const arc = used > 0 ? Math.max(pct, 3) : 0;
  const lv = level(pct);
  // G14.77:数值 k/m 单位化(1.2k / 1m;整位 .0 去尾)
  const fmt = (n: number): string => {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
    return String(n);
  };

  const show = (): void => {
    window.clearTimeout(timer.current);
    onOpen?.(); // 每次展开拉新(本地端点零负担,弹层恒见刚落的数据)
    setOpen(true);
  };
  const hide = (): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), 150); // 越缝宽限:锚与弹层间隙不闪收
  };

  // G14.97 百分比一位小数(00.0%);token k/m 同 fmt
  const pct1 = (n: number): string => `${(Math.round(n * 10) / 10).toFixed(1)}%`;

  const ringRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent): void => {
      const target = e.target instanceof Node ? e.target : null;
      if (target !== null && ringRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside, true);
    return () => document.removeEventListener('pointerdown', onOutside, true);
  }, [open]);

  return (
    <div ref={ringRef} className="ctx-ring" onMouseEnter={() => { if (!isTouchMode()) show(); }} onMouseLeave={() => { if (!isTouchMode()) hide(); }}>
      <button
        type="button"
        className="ctx-ring-btn tip-right"
        aria-label={t('Context usage', '上下文占用')}
        aria-expanded={open}
        onFocus={() => { if (!isTouchMode()) show(); }}
        onBlur={() => { if (!isTouchMode()) hide(); }}
        onClick={() => {
          setOpen((v) => {
            const next = !v;
            if (next) onOpen?.();
            return next;
          });
        }}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle className="ctx-ring-track" cx="9" cy="9" r={R} fill="none" strokeWidth="2" />
          <circle
            className={`ctx-ring-bar lv${lv}`}
            cx="9"
            cy="9"
            r={R}
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${(arc / 100) * CIRC} ${CIRC}`}
            transform="rotate(-90 9 9)"
          />
        </svg>
      </button>
      {open && (
        <div
          ref={popRef}
          className="sx-menu-pop pill-pop pill-pop-right ctx-pop"
          role="status"
          aria-label={t('Context details', '上下文详情')}
          onMouseEnter={show}
          onMouseLeave={hide}
        >
          {/* G14.97 三分区横线分割:上下文(构成含 token+百分比) / 轮次步数 / 缓存命中率(含具体量)。
              2026-10-26 二轮裁定(参考图):总量一根条(占用率色阶),构成段行改彩色圆点+数值——
              不再每段一根条;数值括号形态;缓存命中率行同括号口径 */}
          <div className="ctx-pop-row">
            <span className="k">{t('Context', '上下文')}</span>
            <span className="v">{`${fmt(used)}/${fmt(win)}(${pct1((used / Math.max(1, win)) * 100)})`}</span>
          </div>
          <div className="ctx-pop-bar" aria-hidden="true">
            <span className={`ctx-pop-bar-fill lv${lv}`} style={{ width: `${pct}%` }} />
          </div>
          {parts.length > 0 && (
            parts.map((p, i) => {
              const partPct = Math.min(100, (p.tokens / Math.max(1, used)) * 100);
              return (
                <div className="ctx-pop-row sub" key={p.id}>
                  <span className="k">
                    <span className={`ctx-dot c${i % 6}`} aria-hidden="true" />
                    {partName(p.id)}
                  </span>
                  <span className="v">{usageOn ? `${fmt(p.tokens)}(${pct1(partPct)})` : pct1(partPct)}</span>
                </div>
              );
            })
          )}
          {usageOn && <div className="ctx-pop-sep" />}
          {usageOn && (
            <div className="ctx-pop-row">
              <span className="k">{t('Turns / Steps', '轮次 / 步数')}</span>
              <span className="v">{`${runs} / ${steps}`}</span>
            </div>
          )}
          {/* 2026-12-05 用户裁定「全局 token 速度显示在缓存命中率上面一行」:会话纯解码均速=输出
              tokens 累计/解码窗累计(二轮裁定 TTFT 拆开:首字等待不占速度分母),一位小数;同轮次/
              步数行归用量统计开关(关=隐),任一元缺场整行隐藏。TTFT 平均值紧随其后同行区 */}
          {usageOn && fmtSpeed(completionTokens, genMs, ttftMs) !== undefined && (
            <div className="ctx-pop-row">
              <span className="k">{t('Token speed', 'token 速度')}</span>
              <span className="v">{fmtSpeed(completionTokens, genMs, ttftMs)}</span>
            </div>
          )}
          {usageOn && fmtTtftValue(ttftMs, ttftRounds) !== undefined && (
            <div className="ctx-pop-row">
              <span className="k">{t('TTFT', '首字延迟')}</span>
              <span className="v">{fmtTtftValue(ttftMs, ttftRounds)}</span>
            </div>
          )}
          {/* 缓存命中率上方分割线恒显(2026-11-14 用户复裁定「缓存命中不是有一行线分割吗」):
              关态只隐轮次/步数行与其上分割线,缓存段保持独立分割形态 */}
          <div className="ctx-pop-sep" />
          <div className="ctx-pop-row">
            <span className="k">{t('Cache hit rate', '缓存命中率')}</span>
            <span className="v">
              {!usageOn
                ? tokens > 0 ? pct1((cacheTokens / tokens) * 100) : '0.0%'
                : tokens > 0
                  ? `${fmt(cacheTokens)}/${fmt(tokens)}(${pct1((cacheTokens / tokens) * 100)})`
                  : '0.0%'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
