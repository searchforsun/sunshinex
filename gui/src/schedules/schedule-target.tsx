import { useLayoutEffect, useRef } from 'react';
import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { ScheduleJobView, ScheduleTargetKind } from '../connection';
import type { MessageKey } from '../i18n';
import { TwoPartLabel } from '../project-picker/ProjectSelect';
import { clampedPopupMaxHeight, clampedPopupShift } from '../use-clamped-popup';
import { zoomScale } from '../ui-zoom';

/**
 * 定时任务指令落点选择件（ScheduleConfig 外提,D73 批）：落点三分类目录 + 目标行类型 +
 * SUNX/通道/指定会话三弹层共用的筛选列表弹层。纯呈现件：行集与选中经 props 进出；
 * 行集装载（懒加载三族）在 use-schedule-targets 钩。
 */

/** 指令落点三类：项目=按工作区建新会话（原行为不动）；
 *  SUNX/通道=发给已有会话（选择器只选不改，不透新建入口）。键渲染期 msg 求值；
 *  project/channel 与 agent.scope/channel.platform 值同文共用一键，SUNX 为品牌词键 */
export const TARGET_OPTIONS: ReadonlyArray<{ id: ScheduleTargetKind; key: MessageKey }> = [
  { id: 'project', key: 'agent.scope.project' },
  { id: 'sunx', key: 'schedule.target.sunx' },
  { id: 'channel', key: 'channel.platform.fallback' },
];

export interface TargetOpt {
  readonly id: string;
  readonly title: string;
  readonly sub?: string;
  /** SUNX 行：目标会话 groupId（保存快照消费） */
  readonly groupId?: string;
  /** 通道行：平台标识（保存快照消费） */
  readonly platform?: string;
  /** 行前图标（通道=平台图标如飞书；SUNX=冠标） */
  readonly icon?: ComponentType<{ size?: number; strokeWidth?: number; className?: string }> | LucideIcon;
}

/** 项目落点的指定会话快照：编辑态回填 job.targetJournalId，新建任务='' */
export function targetProjJidOf(job?: ScheduleJobView): string {
  return job?.target === 'project' ? (job.targetJournalId ?? '') : '';
}

/** 目标选择弹层（SUNX 会话 / 通道聊天）：筛选 + 列表，无新增/浏览入口（用户裁定只选已有） */
export function TargetPickPop({
  ariaLabel,
  placeholder,
  query,
  onQuery,
  rows,
  empty,
  pickedId,
  onPick,
}: {
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly query: string;
  readonly onQuery: (v: string) => void;
  readonly rows: readonly TargetOpt[];
  readonly empty: string;
  /** 当前选中 id（「会话下拉要显示哪一个被选中」）：行加 active 高亮 */
  readonly pickedId?: string;
  readonly onPick: (id: string) => void;
}): JSX.Element {
  const popRef = useRef<HTMLDivElement>(null);
  /** 弹层向上展开：高度收进「锚点上方到应用边界」的可用空间并封顶（超出内部滚动），
   *  横向越界时平移收回应用边界内（2026-12-22 用户实测「选择会话超出应用」）。 */
  useLayoutEffect(() => {
    const pop = popRef.current;
    if (pop === null) return;
    const clamp = (): void => {
      const bound = pop.closest<HTMLElement>('.sx-main, .sx-schedules-layer');
      const b = bound?.getBoundingClientRect();
      const bTop = b?.top ?? 0;
      const bLeft = b?.left ?? 0;
      const bRight = b?.right ?? window.innerWidth;
      const scale = zoomScale();
      pop.style.maxHeight = '';
      pop.style.transform = '';
      const r = pop.getBoundingClientRect();
      pop.style.maxHeight = `${clampedPopupMaxHeight(r.bottom, bTop, undefined, undefined, scale)}px`;
      const after = pop.getBoundingClientRect();
      const shift = clampedPopupShift(after.left, after.right, bLeft, bRight);
      if (shift !== 0) pop.style.transform = `translateX(${Math.round(shift / scale)}px)`;
    };
    clamp();
    window.addEventListener('resize', clamp);
    const bound = pop.closest<HTMLElement>('.sx-main, .sx-schedules-layer');
    const ro = bound !== null && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => clamp()) : null;
    if (bound !== null) ro?.observe(bound);
    return () => {
      window.removeEventListener('resize', clamp);
      ro?.disconnect();
    };
  }, []);
  return (
    <div ref={popRef} className="proj-pop sx-schedule-target-pop" role="menu" aria-label={ariaLabel}>
      <div className="branch-pop-filter">
        <input
          autoFocus
          value={query}
          aria-label={placeholder}
          placeholder={placeholder}
          onChange={(e) => onQuery(e.target.value)}
        />
      </div>
      <div className="sx-schedule-target-list">
        {rows.map((r) => {
          const Icon = r.icon;
          return (
            <button key={r.id} type="button" role="menuitem" className={`sx-menuitem${pickedId !== undefined && r.id === pickedId ? ' active' : ''}`} onClick={() => onPick(r.id)}>
              {Icon !== undefined && <Icon size={16} strokeWidth={1.75} aria-hidden="true" />}
              <span className="sx-schedule-target-opt">
                {/* 一主一副:标题含 ' · '=主 · 副拆段显形(副段小/暗) */}
                <span className="sx-schedule-target-opt-title"><TwoPartLabel text={r.title} /></span>
                {r.sub !== undefined && r.sub !== '' && <span className="sx-schedule-target-opt-sub">{r.sub}</span>}
              </span>
            </button>
          );
        })}
        {rows.length === 0 && <div className="proj-empty">{empty}</div>}
      </div>
    </div>
  );
}
