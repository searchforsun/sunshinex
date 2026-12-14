import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { ScheduleJobView, ScheduleTargetKind } from '../connection';
import { TwoPartLabel } from '../project-picker/ProjectSelect';

/**
 * 定时任务指令落点选择件（ScheduleConfig 外提,D73 批）：落点三分类目录 + 目标行类型 +
 * SUNX/通道/指定会话三弹层共用的筛选列表弹层。纯呈现件：行集与选中经 props 进出；
 * 行集装载（懒加载三族）在 use-schedule-targets 钩。
 */

/** 指令落点三类（2026-11-21 用户裁定）：项目=按工作区建新会话（原行为不动）；
 *  SUNX/通道=发给已有会话（选择器只选不改，不透新建入口）。 */
export const TARGET_OPTIONS: ReadonlyArray<{ id: ScheduleTargetKind; en: string; zh: string }> = [
  { id: 'project', en: 'Project', zh: '项目' },
  { id: 'sunx', en: 'SUNX', zh: 'SUNX' },
  { id: 'channel', en: 'Channel', zh: '通道' },
];

export interface TargetOpt {
  readonly id: string;
  readonly title: string;
  readonly sub?: string;
  /** SUNX 行：目标会话 groupId（保存快照消费） */
  readonly groupId?: string;
  /** 通道行：平台标识（保存快照消费） */
  readonly platform?: string;
  /** 行前图标（通道=平台图标如飞书；SUNX=冠标；2026-11-21 用户裁定） */
  readonly icon?: ComponentType<{ size?: number; strokeWidth?: number; className?: string }> | LucideIcon;
}

/** 项目落点的指定会话快照（2026-12-07）：编辑态回填 job.targetJournalId，新建任务='' */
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
  /** 当前选中 id（2026-12-07 用户裁定「会话下拉要显示哪一个被选中」）：行加 active 高亮 */
  readonly pickedId?: string;
  readonly onPick: (id: string) => void;
}): JSX.Element {
  return (
    <div className="proj-pop sx-schedule-target-pop" role="menu" aria-label={ariaLabel}>
      <div className="branch-pop-filter">
        <input
          autoFocus
          value={query}
          aria-label={placeholder}
          placeholder={placeholder}
          onChange={(e) => onQuery(e.target.value)}
        />
      </div>
      {rows.map((r) => {
        const Icon = r.icon;
        return (
          <button key={r.id} type="button" role="menuitem" className={`sx-menuitem${pickedId !== undefined && r.id === pickedId ? ' active' : ''}`} onClick={() => onPick(r.id)}>
            {Icon !== undefined && <Icon size={16} strokeWidth={1.75} aria-hidden="true" />}
            <span className="sx-schedule-target-opt">
              {/* 一主一副(2026-12-07 用户裁定):标题含 ' · '=主 · 副拆段显形(副段小/暗) */}
              <span className="sx-schedule-target-opt-title"><TwoPartLabel text={r.title} /></span>
              {r.sub !== undefined && r.sub !== '' && <span className="sx-schedule-target-opt-sub">{r.sub}</span>}
            </span>
          </button>
        );
      })}
      {rows.length === 0 && <div className="proj-empty">{empty}</div>}
    </div>
  );
}
