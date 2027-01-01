import { RunSpinner } from '../../components/run-spinner';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Goal } from 'lucide-react';
import { msg } from '../../i18n';
import type { GoalRun } from '../../../../src/types';
import { goalDisplayName, openGoalTab } from '../../goal-focus';
import { startTitleMarquee } from '../../sidebar/title-marquee';

/** 顶栏目标芯片（/goal 目标模式，2026-12-26 用户裁定「显示在顶栏，和后台命令和任务一起」；
 *  2026-12-27 用户复裁定「只显示图标+目标名称」）：运行中=转圈、其余=Goal 旗靶（状态语言收进
 *  目标页签卡，芯片不再挂状态图标/耗时/创建时间）。名称限宽裁切+恒隐现渐隐（2026-12-27「末尾
 *  隐现不只在 hover」——超宽即落 data-cut 掩码，hover 停留后跑马灯轮转，title-marquee 同控制器）；
 *  tooltip=生成后的目标名（用户原文含验收标准段不上浮层——用户裁定）。点击开目标页签。
 *  收缩语言=chat-dyn-buttons 同族（2026-12-27 用户裁定「参考已有的待办等显示逻辑:缩窄应用宽度时
 *  自动隐现,直至不显示」）：芯片宿主槽 flex-shrink 999+min-width 0+overflow hidden，RO 判溢出即挂
 *  tight 右缘渐隐 mask，槽被顶栏挤到 0 宽=整体自然消失；显示时机归宿主（近两轮无关即不传）。 */
export function GoalBanner({ goals }: { readonly goals: readonly GoalRun[] }): JSX.Element | null {
  const goal = goals.length > 0 ? goals[goals.length - 1] : undefined;
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const slotRef = useRef<HTMLSpanElement | null>(null);
  const marqueeRef = useRef<(() => void) | null>(null);
  const [tight, setTight] = useState(false);
  const [, setTick] = useState(0);
  const running = goal?.status === 'running';
  useEffect(() => {
    if (!running) return;
    const h = window.setInterval(() => setTick((v) => v + 1), 1_000);
    return () => window.clearInterval(h);
  }, [running]);
  // 收缩判定(chat-dyn-buttons 同款):槽内容溢出槽宽即挂 tight 渐隐——缩窄顶栏时先隐现,槽到 0 即整体不显
  useEffect(() => {
    const el = slotRef.current;
    if (goal === undefined || el === null) return;
    const judge = (): void => setTight(el.scrollWidth > el.clientWidth + 1);
    judge();
    const ro = new ResizeObserver(judge);
    ro.observe(el);
    return () => ro.disconnect();
  }, [goal]);
  const stopMarquee = (): void => {
    marqueeRef.current?.();
    marqueeRef.current = null;
  };
  useEffect(() => stopMarquee, []);
  // 恒隐现裁切标记:超宽即落 data-cut + --cut-overflow(CSS mask 渐隐单点),文本/计时变化后重测
  // (与 GoalTab .goal-card-title 量测同配方);跑马灯仍是 hover 停留行为(测量与轮转解耦)
  useLayoutEffect(() => {
    const outer = innerRef.current?.parentElement;
    const inner = innerRef.current;
    if (outer === null || outer === undefined || inner === null) return;
    if (outer.scrollWidth > outer.clientWidth + 1) {
      outer.setAttribute('data-cut', '');
      outer.style.setProperty('--cut-overflow', `${outer.scrollWidth - outer.clientWidth}px`);
    } else {
      outer.removeAttribute('data-cut');
      outer.style.removeProperty('--cut-overflow');
    }
  });
  if (goal === undefined) return null;
  return (
    <span className={`goal-top-chip-slot${tight ? ' tight' : ''}`} ref={slotRef}>
      <button
        type="button"
        className="goal-top-chip"
        data-tip={goal.text}
        aria-label={msg('chat.goal.bannerAria')}
        onClick={() => openGoalTab({ goalId: goal.id })}
      >
        {running ? (
          <RunSpinner />
        ) : (
          <Goal size={14} strokeWidth={1.75} aria-hidden="true" className="goal-chip-icon" />
        )}
        <span
          className="goal-chip-name"
          onMouseEnter={(e) => {
            const outer = e.currentTarget;
            const inner = innerRef.current;
            if (inner === null) return;
            if (outer.scrollWidth > outer.clientWidth + 1) {
              outer.setAttribute('data-cut', '');
              outer.style.setProperty('--cut-overflow', `${outer.scrollWidth - outer.clientWidth}px`);
              stopMarquee();
              marqueeRef.current = startTitleMarquee(outer, inner);
            }
          }}
          onMouseLeave={() => {
            // 只停轮转(收环形副本归位);data-cut 隐现掩码恒在(2026-12-27「末尾隐现不只在 hover」),
            // 归 layout effect 量测面所有,移出不清
            stopMarquee();
          }}
        >
          <span className="goal-chip-name-inner" ref={innerRef}>{goalDisplayName(goal.text, goal.name)}</span>
        </span>
      </button>
    </span>
  );
}
