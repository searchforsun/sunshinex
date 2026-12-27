import { Clock3, Folder, History, MessageSquare, MoreHorizontal, Pencil, Play, Trash2 } from 'lucide-react';
import { msg } from '../i18n';
import { isDefaultWorkspacePath, pathBasename } from '../ui-util';
import { SunxIcon } from '../sunx-icon';
import { platformMeta } from '../channel-platforms';
import { whenOf, whenSummary } from './cycle';
import type { ScheduleJobView, ScheduleTargetKind } from '../connection';
import { BusyContent } from '../components/busy';

/**
 * 列表卡(scheduled-tasks Task 10,spec §9.4):恒四行——首行开关+名称+⋯ 菜单、
 * 内容两行截断、目标行(项目/SUNX/通道+目标名)、倒计时行(停用=已暂停/ended=已结束)。
 * 倒计时行左侧补调度周期说明(如「每天 00:45 ·」),右端补已运行次数;
 * 卡面字号随 --sx-font(≥14px)。卡体点击进执行记录;开关/⋯/菜单项各自 stopPropagation。
 */
interface ScheduleCardProps {
  readonly job: ScheduleJobView;
  readonly now: number;
  readonly busy: boolean;
  /** 菜单动作在途：run=立即执行中 / delete=删除中（对应菜单项原地 loading） */
  readonly pendingAction?: 'run' | 'delete' | null;
  readonly menuOpen: boolean;
  readonly confirmDelete: boolean;
  readonly focus: boolean;
  /** 卡根 ref 回调(SchedulePage 按 id 收表:保存/取消后 scrollIntoView 定位) */
  readonly cardRef?: (el: HTMLDivElement | null) => void;
  readonly onOpen: () => void;
  readonly onToggle: () => void;
  readonly onMenu: () => void;
  readonly onRun: () => void;
  readonly onRecords: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

/** 距下次触发的相对文案(秒/分/时/天四档;≤0=即将执行) */
function countdown(ms: number): string {
  if (ms <= 0) return msg('schedule.state.dueNow');
  const s = Math.floor(ms / 1000);
  if (s < 60) return msg('schedule.countdown.seconds', { s });
  const m = Math.floor(s / 60);
  if (m < 60) return msg('schedule.countdown.minutes', { m });
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 24) {
    return rm > 0 ? msg('schedule.countdown.hoursRemainder', { h, rm }) : msg('schedule.countdown.hours', { h });
  }
  return msg('schedule.countdown.days', { d: Math.floor(h / 24), h: h % 24 });
}

/** 目标类型/显示名（「外侧卡片展示三种类型」）：旧任务 target 缺席=项目 */
function targetOf(job: ScheduleJobView): { kind: ScheduleTargetKind; label: string } {
  const kind: ScheduleTargetKind = job.target === 'sunx' || job.target === 'channel' ? job.target : 'project';
  if (kind === 'sunx') {
    return { kind, label: job.targetLabel ?? msg('schedule.field.sunxSession') };
  }
  if (kind === 'channel') {
    const fallback = [job.targetChannelId, job.targetChatId].filter((x) => x !== undefined && x !== '').join(' · ');
    return { kind, label: job.targetLabel ?? (fallback !== '' ? fallback : msg('channel.platform.fallback')) };
  }
  const base = job.root === 'default' ? '' : pathBasename(job.root);
  const label = job.targetLabel ?? (base === '' || isDefaultWorkspacePath(job.root) ? msg('common.field.defaultWorkspace') : base);
  return { kind, label };
}

export function ScheduleCard(props: ScheduleCardProps): JSX.Element {
  const { job, now, busy, pendingAction = null, menuOpen, confirmDelete, focus } = props;
  // 周期说明（「左下角最前面补充调度的周期」）：由 recurrence 反推四档口径
  const summary = whenSummary(whenOf({ recurrence: job.recurrence, startAt: job.startAt }));
  const target = targetOf(job);
  return (
    <div
      className={`sx-schedule-card${job.enabled ? '' : ' is-off'}${focus ? ' is-focus' : ''}`}
      ref={props.cardRef}
      onClick={props.onOpen}
    >
      <div className="sx-schedule-card-top">
        <button
          type="button"
          role="switch"
          aria-checked={job.enabled}
          aria-label={job.enabled ? msg('common.action.disable') : msg('common.action.enable')}
          className={`sx-switch${job.enabled ? ' on' : ''}`}
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            props.onToggle();
          }}
        >
          <span className="knob" />
        </button>
        <span className="sx-schedule-name">{job.name}</span>
        <button
          type="button"
          className="sx-iconbtn sx-schedule-more"
          aria-label={msg('schedule.action.more')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation();
            props.onMenu();
          }}
        >
          <MoreHorizontal size={16} strokeWidth={1.75} />
        </button>
        {menuOpen && (
          <div className="sx-menu-pop" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="sx-menuitem" disabled={pendingAction !== null} aria-busy={pendingAction === 'run'} onClick={props.onRun}>
              <BusyContent busy={pendingAction === 'run'}>
                <Play size={14} strokeWidth={1.75} />
                {msg('schedule.action.runNow')}
              </BusyContent>
            </button>
            <button type="button" className="sx-menuitem" onClick={props.onRecords}>
              <History size={14} strokeWidth={1.75} />
              {msg('schedule.action.runHistory')}
            </button>
            <button type="button" className="sx-menuitem" onClick={props.onEdit}>
              <Pencil size={14} strokeWidth={1.75} />
              {msg('common.action.edit')}
            </button>
            <button
              type="button"
              className={`sx-menuitem${confirmDelete ? ' sx-schedule-danger' : ''}`}
              disabled={pendingAction !== null}
              aria-busy={pendingAction === 'delete'}
              onClick={props.onDelete}
            >
              <BusyContent busy={pendingAction === 'delete'}>
                <Trash2 size={14} strokeWidth={1.75} />
                {confirmDelete ? msg('settings.action.confirmDelete') : msg('common.action.delete')}
              </BusyContent>
            </button>
          </div>
        )}
      </div>
      {/* 目标行：图标 = 类型（项目文件夹/Sunx 冠标/通道平台图标如飞书）+ 目标名。
          独立一行，无边框无底色（用户裁定「不要 hover 背景」），与时钟图标同 x/同大小。 */}
      <div className="sx-schedule-target-row">
        <span
          className={`sx-schedule-target-chip is-${target.kind}`}
          data-tip={target.label}
        >
          {target.kind === 'project' ? (
            <Folder size={16} strokeWidth={1.75} aria-hidden="true" />
          ) : target.kind === 'sunx' ? (
            <SunxIcon size={16} strokeWidth={1.75} />
          ) : (
            (() => {
              // 通道行：图标 = 快照平台（targetPlatform）；旧任务无快照不兼容，退中性图标。
              const Icon = job.targetPlatform !== undefined ? platformMeta(job.targetPlatform).Icon : undefined;
              return Icon !== undefined ? <Icon size={16} strokeWidth={1.75} aria-hidden="true" /> : <MessageSquare size={16} strokeWidth={1.75} aria-hidden="true" />;
            })()
          )}
          <span className="sx-schedule-target-label">{target.label}</span>
        </span>
      </div>
      <p className="sx-schedule-prompt">{job.prompt}</p>
      <div className="sx-schedule-next">
        <Clock3 size={14} strokeWidth={1.75} />
        <span className="sx-schedule-next-cadence">{summary}</span>
        {job.enabled && job.ended !== true && <span className="sx-schedule-next-dot">·</span>}
        <span className="sx-schedule-next-label">{msg('schedule.field.next')}</span>
        <span className={`count${job.enabled ? '' : ' off'}`}>
          {job.ended === true
            ? msg('schedule.state.ended')
            : !job.enabled
              ? msg('schedule.state.paused')
              : countdown((job.nextRunAt ?? now) - now)}
        </span>
        {job.runCount > 0 && (
          <span className="sx-schedule-runcount" data-tip={msg('schedule.field.totalRuns')}>
            {msg('schedule.chip.runs', { count: job.runCount })}
          </span>
        )}
      </div>
    </div>
  );
}
