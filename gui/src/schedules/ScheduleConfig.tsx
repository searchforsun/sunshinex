import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Calendar, ChevronDown, ChevronLeft, ChevronRight, Cloud, FileText, MessageSquare, Monitor, type LucideIcon } from 'lucide-react';
import { t } from '../i18n';
import { errText, openSettingsPane } from '../ui-util';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { isRemoteRoot } from '../root-scheme';
import { useWelcomeWorkspaces } from '../welcome/use-welcome-workspaces';
import { ProjectSelect, pillDeviceLabel, projectRowLabel, TwoPartLabel } from '../project-picker/ProjectSelect';
import { ProjectCreateDialog } from '../project-picker/ProjectCreateDialog';
import { baseModelName } from '../ui-util';
import { ModeIcon } from '../composer/mode-menu';
import { ComposerCard } from '../composer/ComposerCard';
import { EffortChip } from '../effort-slider';
import { ModelMenu } from '../model-menu';
import { ModeMenu, sessionModeLabel } from '../composer/mode-menu';
import { Select } from '../components/controls';
import type { SelectOption } from '../components/controls';
import type { Connection, ScheduleDraft, ScheduleJobView, ScheduleMode, ScheduleTargetKind } from '../connection';
import { SunxIcon } from '../sunx-icon';
import { DEFAULT_GROUP_ID, groupIdOf } from '../group-contract';
import { platformMeta } from '../channel-platforms';
import { CADENCE_OPTIONS, buildWhen, formatStamp, monthDayListLabel, pad2, weekdayLabel, weekdayListLabel, whenOf, whenSummary } from './cycle';
import type { ScheduleCadence, ScheduleWhen } from './cycle';

/**
 * 定时任务配置页（2026-11-20 用户裁定第二版）：上下布局三段——标题 / 调度一行 / 指令。
 * - 调度不再有开始时间：周期下拉（每小时/每天/每周/每月）+ 该周期自己的时间控件
 *   （小时=分钟选择、天/周/月=时:分；周=星期多选；月=日选择），下拉/多选全部项目自绘
 *   （settings Select + sx-dd 弹层语言），不用原生 select/date 控件。
 * - 指令完全复用对话输入框：工作区 pill（不再放「＋」）/权限弹窗/模型名/强度都收在底部 dock；
 *   模型名只读（定时执行使用应用当前默认模型），强度可调；保存钮移到页头右上角。
 * - 编辑既有非四档任务（分钟/年/多倍 every）保留 custom，原 recurrence 原样带回。
 */
interface ScheduleConfigProps {
  readonly conn: Connection;
  readonly job?: ScheduleJobView;
  readonly defaultModel: string;
  readonly onSaved: (job: ScheduleJobView) => void;
  readonly onBack: () => void;
}

const HOUR_OPTIONS: SelectOption[] = Array.from({ length: 24 }, (_, i) => ({ v: pad2(i), l: pad2(i) }));
const MINUTE_OPTIONS: SelectOption[] = Array.from({ length: 60 }, (_, i) => ({ v: pad2(i), l: pad2(i) }));
const HOUR_VALUES = Array.from({ length: 24 }, (_, i) => i);
const MINUTE_VALUES = Array.from({ length: 60 }, (_, i) => i);
/** 滚轮行高（与 app.css .sx-wheel-item 同值；居中偏移=可视区 5 行，上下各留 2 行） */
const WHEEL_ROW = 28;

/** 时/分两枚自绘下拉（项目 sx-dd 语言）；hourly 只用分钟，daily/weekly/monthly 用两枚 */
function TimeSelects({
  hour,
  minute,
  onHour,
  onMinute,
}: {
  hour: number;
  minute: number;
  onHour: (v: number) => void;
  onMinute: (v: number) => void;
}): JSX.Element {
  return (
    <span className="sx-schedule-time" role="group" aria-label={t('Time', '时间')}>
      <Select
        className="sx-schedule-dd sx-schedule-dd-num"
        value={pad2(hour)}
        options={HOUR_OPTIONS}
        ariaLabel={t('Hour', '小时')}
        noTip
        onChange={(v) => onHour(Number(v))}
      />
      <span className="sx-schedule-time-colon" aria-hidden="true">:</span>
      <Select
        className="sx-schedule-dd sx-schedule-dd-num"
        value={pad2(minute)}
        options={MINUTE_OPTIONS}
        ariaLabel={t('Minute', '分钟')}
        noTip
        onChange={(v) => onMinute(Number(v))}
      />
    </span>
  );
}

/** 月「几号」多选下拉（2026-12-07 用户裁定「显示成 1、3、4日，支持多选」）：sx-dd 语言——
 *  trigger 显示「1、3、4日」，弹层内 7 列 1-31 网格多选高亮（至少保留一天），点外/Esc 收起 */
function MonthDayGrid({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current !== null && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  const toggle = (d: number): void => {
    const has = value.includes(d);
    if (has && value.length <= 1) return;
    const next = has ? value.filter((x) => x !== d) : [...value, d].sort((a, b) => a - b);
    onChange(next);
  };
  const label = monthDayListLabel(value);
  return (
    <div className="sx-dd sx-schedule-dd sx-schedule-monthday" ref={wrapRef}>
      <button
        type="button"
        className="sx-dd-trigger"
        aria-label={t('Day of month', '几号')}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sx-dd-value">{t(label.en, label.zh)}</span>
        <span className={`sx-dd-chevron${open ? ' up' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div
          className="sx-dd-pop sx-schedule-monthday-pop"
          role="listbox"
          aria-multiselectable="true"
          aria-label={t('Day of month', '几号')}
        >
          {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => {
            const on = value.includes(d);
            return (
              <button
                key={d}
                type="button"
                role="option"
                aria-selected={on}
                className={`sx-schedule-monthday-day${on ? ' is-selected' : ''}`}
                onClick={() => toggle(d)}
              >
                {d}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** 星期多选（sx-dd 弹层语言；至少保留一天——空集在保存面会被拦，这里直接不让清空） */
function WeekdaySelect({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current !== null && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  const label = weekdayListLabel(value);
  return (
    <div className="sx-dd sx-schedule-dd sx-schedule-weekdays" ref={wrapRef}>
      <button
        type="button"
        className="sx-dd-trigger"
        aria-label={t('Weekdays', '星期')}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sx-dd-value">{t(label.en, label.zh)}</span>
        <span className={`sx-dd-chevron${open ? ' up' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className="sx-dd-pop sx-schedule-weekday-pop" role="listbox" aria-multiselectable="true" aria-label={t('Weekdays', '星期')}>
          {[1, 2, 3, 4, 5, 6, 7].map((d) => {
            const on = value.includes(d);
            const lab = weekdayLabel(d);
            return (
              <li key={d}>
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`sx-dd-opt${on ? ' active' : ''}`}
                  onClick={() => {
                    const next = on ? value.filter((x) => x !== d) : [...value, d].sort((a, b) => a - b);
                    if (next.length > 0) onChange(next);
                  }}
                >
                  <span className="sx-dd-opt-label">{t(lab.en, lab.zh)}</span>
                  {on && <span className="sx-dd-opt-check" aria-hidden="true">✓</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}


/** 时分滚轮（2026-11-21 用户裁定「时分应该显示在右侧，就是滚轮」）：自绘纵向滚轮，
 *  项目自绘控件语言——非原生 select/input。滚动吸附到 28px 行，停稳后回写；点行直接选中；
 *  键盘 ↑/↓ 走一格。上下各留两行淡出，中间高亮带即当前值。 */
function TimeWheel({
  values,
  value,
  ariaLabel,
  onChange,
}: {
  readonly values: readonly number[];
  readonly value: number;
  readonly ariaLabel: string;
  readonly onChange: (v: number) => void;
}): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const valueRef = useRef(value);
  valueRef.current = value;
  const scrollToRow = (top: number): void => {
    const el = ref.current;
    if (el === null) return;
    if (typeof el.scrollTo === 'function') el.scrollTo({ top, behavior: 'smooth' });
    else el.scrollTop = top; // jsdom 无 scrollTo
  };
  // 弹层每次打开都是新挂载：直接滚到当前值，不做后续跟随（避免与手势抢滚动位置）
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.scrollTop = Math.max(0, values.indexOf(value)) * WHEEL_ROW;
    return () => window.clearTimeout(timer.current);
  }, []);
  const settle = (): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const el = ref.current;
      if (el === null) return;
      const idx = Math.min(values.length - 1, Math.max(0, Math.round(el.scrollTop / WHEEL_ROW)));
      const target = idx * WHEEL_ROW;
      if (Math.abs(el.scrollTop - target) > 1) scrollToRow(target);
      const v = values[idx]!;
      if (v !== valueRef.current) onChange(v);
    }, 120);
  };
  const step = (dir: number): void => {
    const idx = Math.max(0, Math.min(values.length - 1, values.indexOf(value) + dir));
    scrollToRow(idx * WHEEL_ROW);
    onChange(values[idx]!);
  };
  return (
    <div
      className="sx-wheel"
      role="group"
      aria-label={ariaLabel}
      tabIndex={0}
      ref={ref}
      onScroll={settle}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        step(e.key === 'ArrowUp' ? -1 : 1);
      }}
    >
      {values.map((v) => (
        <button
          key={v}
          type="button"
          className={`sx-wheel-item${v === value ? ' is-active' : ''}`}
          aria-pressed={v === value}
          onClick={() => {
            scrollToRow(values.indexOf(v) * WHEEL_ROW);
            onChange(v);
          }}
        >
          {pad2(v)}
        </button>
      ))}
    </div>
  );
}

/** 截止时间选择（2026-11-20 用户裁定「调度行右侧加上截止时间；日期选择用本项目格式，不用原生」）：
 *  自绘月历 + 右侧时/分滚轮（2026-11-21 用户裁定）；trigger 恒在调度行右端（margin-left:auto）。
 *  无值=「无截止」，选日/改时刻即时回写 until；清空回 undefined。过去日期禁用，今天可选
 *  （时刻合法性由保存面兜底）。 */
function DeadlinePicker({ value, onChange }: { value: number | undefined; onChange: (v: number | undefined) => void }): JSX.Element {
  const initial = value !== undefined ? new Date(value) : new Date();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<{ y: number; m: number }>({ y: initial.getFullYear(), m: initial.getMonth() });
  const [hour, setHour] = useState(value !== undefined ? new Date(value).getHours() : 23);
  const [minute, setMinute] = useState(value !== undefined ? new Date(value).getMinutes() : 59);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  // 外部值变化（编辑态初值/清空）同步月视图与时刻
  useEffect(() => {
    if (value === undefined) return;
    const d = new Date(value);
    setHour(d.getHours());
    setMinute(d.getMinutes());
    setView({ y: d.getFullYear(), m: d.getMonth() });
  }, [value]);
  const setTime = (h: number, m: number): void => {
    setHour(h);
    setMinute(m);
    if (value !== undefined) {
      const d = new Date(value);
      d.setHours(h, m, 0, 0);
      onChange(d.getTime());
    }
  };
  const cells = useMemo(() => {
    const first = new Date(view.y, view.m, 1);
    const lead = (first.getDay() + 6) % 7; // 周一为首列
    const days = new Date(view.y, view.m + 1, 0).getDate();
    const arr: Array<number | null> = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= days; d += 1) arr.push(d);
    while (arr.length % 7 !== 0) arr.push(null);
    return arr;
  }, [view]);
  const selected = value !== undefined ? new Date(value) : undefined;
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
  const label = value !== undefined ? `${t('Until', '截至')} ${formatStamp(value)}` : t('No deadline', '无截止');
  return (
    <div className="sx-schedule-deadline-anchor" ref={rootRef}>
      <button
        type="button"
        className="composer-pill sx-schedule-deadline-pill"
        aria-label={t('Deadline', '截止时间')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Calendar size={14} strokeWidth={1.75} aria-hidden="true" />
        <span className="pill-label">{label}</span>
        <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <div className="sx-menu-pop sx-schedule-deadline-pop" role="dialog" aria-label={t('Deadline', '截止时间')}>
          <div className="sx-deadline-body">
            <div className="sx-deadline-cal">
              {/* 月份切换收在左栏内（2026-11-21 用户裁定「<> 显示在左边对齐」） */}
              <div className="sx-deadline-head">
                <button type="button" className="sx-iconbtn" aria-label={t('Previous month', '上个月')} onClick={() => setView((v) => (v.m === 0 ? { y: v.y - 1, m: 11 } : { y: v.y, m: v.m - 1 }))}>
                  <ChevronLeft size={16} strokeWidth={1.75} />
                </button>
                <span className="sx-deadline-month">{t(`${view.y}-${pad2(view.m + 1)}`, `${view.y} 年 ${view.m + 1} 月`)}</span>
                <button type="button" className="sx-iconbtn" aria-label={t('Next month', '下个月')} onClick={() => setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }))}>
                  <ChevronRight size={16} strokeWidth={1.75} />
                </button>
              </div>
              <div className="sx-deadline-week">
                {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                  const lab = weekdayLabel(d);
                  return <span key={d}>{t(lab.en, lab.zh)}</span>;
                })}
              </div>
              <div className="sx-deadline-grid">
                {cells.map((day, i) => {
                  if (day === null) return <span key={`b${i}`} className="sx-deadline-day is-blank" />;
                  const key = `${view.y}-${pad2(view.m + 1)}-${pad2(day)}`;
                  const isSel = selected !== undefined && selected.getFullYear() === view.y && selected.getMonth() === view.m && selected.getDate() === day;
                  const isPast = new Date(view.y, view.m, day).getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`sx-deadline-day${isSel ? ' is-selected' : ''}${key === todayKey ? ' is-today' : ''}`}
                      aria-label={key}
                      disabled={isPast}
                      onClick={() => onChange(new Date(view.y, view.m, day, hour, minute, 0, 0).getTime())}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="sx-deadline-time-col">
              {/* 「无截止」与「时间」同列居中（2026-11-21 用户裁定）；表头行高对齐月历头 */}
              <div className="sx-deadline-time-head">
                <button type="button" className={`sx-deadline-clear${value === undefined ? ' is-active' : ''}`} onClick={() => onChange(undefined)}>
                  {t('No deadline', '无截止')}
                </button>
              </div>
              <span className="sx-deadline-time-label">{t('Time', '时间')}</span>
              <div className="sx-wheel-pair">
                <TimeWheel values={HOUR_VALUES} value={hour} ariaLabel={t('Deadline hour', '截止小时')} onChange={(h) => setTime(h, minute)} />
                <span className="sx-schedule-time-colon" aria-hidden="true">:</span>
                <TimeWheel values={MINUTE_VALUES} value={minute} ariaLabel={t('Deadline minute', '截止分钟')} onChange={(m) => setTime(hour, m)} />
                <span className="sx-wheel-fade is-top" aria-hidden="true" />
                <span className="sx-wheel-fade is-bottom" aria-hidden="true" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 指令落点三类（2026-11-21 用户裁定）：项目=按工作区建新会话（原行为不动）；
 *  SUNX/通道=发给已有会话（选择器只选不改，不透新建入口）。 */
const TARGET_OPTIONS: ReadonlyArray<{ id: ScheduleTargetKind; en: string; zh: string }> = [
  { id: 'project', en: 'Project', zh: '项目' },
  { id: 'sunx', en: 'SUNX', zh: 'SUNX' },
  { id: 'channel', en: 'Channel', zh: '通道' },
];

interface TargetOpt {
  readonly id: string;
  readonly title: string;
  readonly sub?: string;
  /** SUNX 行：目标会话 groupId（保存快照消费） */
  readonly groupId?: string;
  /** 通道行：平台标识（保存快照消费） */
  readonly platform?: string;
  /** 行前图标（通道=平台图标如飞书；SUNX=冠标；2026-11-21 用户裁定） */
  readonly icon?: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }> | LucideIcon;
}

/** 项目落点的指定会话快照（2026-12-07）：编辑态回填 job.targetJournalId，新建任务='' */
function targetProjJidOf(job?: ScheduleJobView): string {
  return job?.target === 'project' ? (job.targetJournalId ?? '') : '';
}

/** 目标选择弹层（SUNX 会话 / 通道聊天）：筛选 + 列表，无新增/浏览入口（用户裁定只选已有） */
function TargetPickPop({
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

export function ScheduleConfig({ conn, job, defaultModel, onSaved, onBack }: ScheduleConfigProps): JSX.Element {
  const initialWhen = useMemo(() => whenOf(job), [job]);
  const [when, setWhen] = useState<ScheduleWhen>(initialWhen);
  /** 每隔输入框草稿（允许清空/中间态；失焦回落到当前值；2026-12-08 用户裁定数字输入框） */
  const [everyDraft, setEveryDraft] = useState(String(initialWhen.every));
  useEffect(() => {
    setEveryDraft(String(when.every));
  }, [when.every]);
  const [until, setUntil] = useState<number | undefined>(job?.until);
  const [name, setName] = useState(job?.name ?? t('Untitled scheduled task', '未命名定时任务'));
  const [prompt, setPrompt] = useState(job?.prompt ?? '');
  const [effort, setEffort] = useState(job?.effort ?? 'medium');
  const [model, setModel] = useState<string | undefined>(job?.model);
  const [modelChoices, setModelChoices] = useState<Array<{ id: string; effort?: string; supportsImages?: boolean }>>([]);
  const [mode, setMode] = useState<ScheduleMode>(job?.mode ?? 'full-access');
  const [picked, setPicked] = useState(job?.root ?? '');
  const [projOpen, setProjOpen] = useState(false);
  const [projQuery, setProjQuery] = useState('');
  const [hint, setHint] = useState('');
  /** 「创建项目」弹窗(公共项目组件·组件二 C2):工作区 pill 弹层底部入口改开 ProjectCreateDialog
   *  (组件一)——旧 DirPicker 两段式对外触发面退役 */
  const [createOpen, setCreateOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nextPreview, setNextPreview] = useState<number | null>(null);
  const projRef = useRef<HTMLDivElement>(null);
  // 指令落点（2026-11-21 用户裁定三种）：project 原样；sunx/channel 选已有会话
  const [target, setTarget] = useState<ScheduleTargetKind>(job?.target ?? 'project');
  const [sunxJid, setSunxJid] = useState(job?.target === 'sunx' ? (job.targetJournalId ?? '') : '');
  const [sunxLabel, setSunxLabel] = useState(job?.target === 'sunx' ? (job.targetLabel ?? '') : '');
  const [chanId, setChanId] = useState(job?.target === 'channel' ? (job.targetChannelId ?? '') : '');
  const [chatId, setChatId] = useState(job?.target === 'channel' ? (job.targetChatId ?? '') : '');
  const [chanLabel, setChanLabel] = useState(job?.target === 'channel' ? (job.targetLabel ?? '') : '');
  const [chanPlatform, setChanPlatform] = useState(job?.targetPlatform ?? '');
  const [sunxGroupId, setSunxGroupId] = useState(job?.targetGroupId ?? '');
  // 项目指定会话（2026-12-07 用户裁定「项目会话添加指定会话的定时任务」）：''=每次新建（原行为）
  const [projSessionJid, setProjSessionJid] = useState(targetProjJidOf(job));
  const [projSessionLabel, setProjSessionLabel] = useState(job?.target === 'project' ? (job.targetLabel ?? '') : '');
  const [projSessOpen, setProjSessOpen] = useState(false);
  const [projSessQuery, setProjSessQuery] = useState('');
  const [projSessRows, setProjSessRows] = useState<TargetOpt[] | null>(null);
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetQuery, setTargetQuery] = useState('');
  const [sunxRows, setSunxRows] = useState<TargetOpt[] | null>(null);
  const [chanRows, setChanRows] = useState<TargetOpt[] | null>(null);

  /** 编辑态根权威：workspaces 清单可能不含任务原 root——把 job.root 合成一行喂给 hook，
   *  用户显式改选前恒保持原 root，rename-only 不改落点 */
  const wsConn = useMemo(() => {
    const heldRoot = job?.root;
    if (heldRoot === undefined || heldRoot === '') return conn;
    return {
      workspaces: async (): Promise<Array<{ slug: string; root?: string; sessionCount: number; name?: string; kind?: 'local' | 'remote'; hostId?: string; hostName?: string }>> => {
        const list = await conn.workspaces();
        return list.some((r) => r.root === heldRoot) ? list : [...list, { slug: heldRoot, root: heldRoot, sessionCount: 0 }];
      },
      createWorkspace: conn.createWorkspace,
      onConfigChanged: conn.onConfigChanged,
    };
  }, [conn, job?.root]);
  const { rows, refreshRows, adoptWorkspace } = useWelcomeWorkspaces(wsConn, job?.root, 0, {
    setPicked,
    setProjOpen,
    setHint,
  });
  // 弹层点外收(面板选择器并 .sx-session-row-pop 行菜单在座点选不收、.sx-editor-modal-backdrop
  // 「重命名」弹窗在座弹窗内 mousedown 不收——首点输入框/保存即连带卸载改名静默丢,review Critical-1)
  usePopOutsideClose(projOpen, '.proj-pop, .sx-session-row-pop, .sx-editor-modal-backdrop', '.sx-schedule-ws-anchor', () => setProjOpen(false));
  usePopOutsideClose(modelOpen, '.sx-schedule-model-pop', '.sx-schedule-model-pill', () => setModelOpen(false));
  usePopOutsideClose(modeOpen, '.mode-pop', '.sx-schedule-mode-pill', () => setModeOpen(false));
  usePopOutsideClose(targetOpen, '.sx-schedule-target-pop', '.sx-schedule-target-anchor', () => setTargetOpen(false));
  usePopOutsideClose(projSessOpen, '.proj-pop', '.sx-schedule-projsess-anchor', () => setProjSessOpen(false));

  // 项目指定会话清单（2026-12-07）：打开选择器时按当前工作区根惰拉；默认锚/未选根=空列提示
  useEffect(() => {
    if (!projSessOpen || projSessRows !== null) return;
    const root = picked.trim();
    if (root === '' || root === 'default' || typeof conn.sessionsOf !== 'function') {
      setProjSessRows([]);
      return;
    }
    let alive = true;
    conn.sessionsOf(root).then(
      (rows) => {
        if (!alive) return;
        setProjSessRows(
          rows
            .filter((r) => (r as { archived?: boolean; side?: boolean }).archived !== true && (r as { side?: boolean }).side !== true)
            .map((r) => ({
              id: r.id,
              title: r.title ?? r.firstUser ?? t('New session', '新会话'),
              sub: r.liveSessionId !== undefined ? t('Open', '已在座') : undefined,
            })),
        );
      },
      () => {
        if (alive) setProjSessRows([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [projSessOpen, projSessRows, picked, conn]);

  // SUNX 目标清单（只选已有，不新建）：切到 SUNX 时惰拉；失败=空列提示
  useEffect(() => {
    if (target !== 'sunx' || sunxRows !== null) return;
    if (typeof conn.sunxSessions !== 'function') { // 旧桩缺方法守卫(use-menu-channels 同口径):测试桩降级空清单
      setSunxRows([]);
      return;
    }
    let alive = true;
    Promise.all([
      conn.sunxSessions(),
      typeof conn.sunxGroups === 'function' ? conn.sunxGroups().catch(() => []) : Promise.resolve([]),
    ]).then(
      ([rows, groups]) => {
        if (!alive) return;
        // 2026-11-21 用户裁定：不做自己的 sunx 过滤；每行前挂 Sunx 图标；
        // 名称=「会话名 · 群组名」(2026-12-07 用户裁定「一主一副」:会话名主段在前,群组=定位副段,
        // groupId 经 /sunx/groups 反查群名,侧栏归档区同口径;TwoPartLabel 拆段显形)
        const groupNames = new Map((groups as Array<{ id: string; name: string }>).map((g) => [g.id, g.name]));
        setSunxRows(
          rows.map((r) => {
            const name = r.title ?? r.firstUser ?? t('New session', '新会话');
            const gid = groupIdOf(r.groupId);
            const group = groupNames.get(gid) ?? (gid === DEFAULT_GROUP_ID ? t('Default group', '默认群组') : gid);
            return {
              id: r.id,
              title: `${name} · ${group}`,
              icon: SunxIcon,
              groupId: gid,
            };
          }),
        );
      },
      () => {
        if (alive) setSunxRows([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [target, sunxRows, conn]);

  // 通道目标清单（通道配置 × 绑定聊天，只选已有）：绑定键两段 + 配置名/聊天名富化
  useEffect(() => {
    if (target !== 'channel' || chanRows !== null) return;
    if (typeof conn.channelBindings !== 'function') { // 旧桩缺方法守卫:测试桩降级空清单
      setChanRows([]);
      return;
    }
    let alive = true;
    Promise.all([
      conn.channelBindings(),
      typeof conn.channelSessions === 'function' ? conn.channelSessions().catch(() => []) : Promise.resolve([]),
      typeof conn.settingsChannels === 'function' ? conn.settingsChannels().catch(() => ({ channels: [], warnings: [] })) : Promise.resolve({ channels: [], warnings: [] }),
    ]).then(
      ([bindings, sessions, cfg]) => {
        if (!alive) return;
        const cfgById = new Map(cfg.channels.map((c) => [c.id, c]));
        const rowByJid = new Map(sessions.map((r) => [r.id, r]));
        setChanRows(
          bindings.bindings
            .map((b): TargetOpt | null => {
              const i = b.key.indexOf(':');
              const channelId = i >= 0 ? b.key.slice(0, i) : b.key;
              const row = b.journalId !== undefined ? rowByJid.get(b.journalId) : undefined;
              // 已删除/未知通道配置的残留绑定不显示（2026-11-21 用户裁定「后台已标为删除的通道不要显示」）
              const cfgRow = cfgById.get(channelId);
              if (cfgRow === undefined) return null;
              const chatTitle =
                b.chatTitle ??
                (row as { chatTitle?: string } | undefined)?.chatTitle ??
                row?.title ??
                t('Unnamed chat', '未命名聊天');
              // 通道无自定义展示名时用平台名（飞书/Telegram…），不回退通道 id；行前挂平台图标
              const pm = platformMeta(cfgRow.platform);
              return {
                id: b.key,
                title: `${cfgRow.name ?? t(pm.en, pm.zh)} · ${chatTitle}`,
                icon: pm.Icon,
                platform: cfgRow.platform,
              };
            })
            .filter((x): x is TargetOpt => x !== null),
        );
      },
      () => {
        if (alive) setChanRows([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [target, chanRows, conn]);

  // 模型清单（与输入框同一个 ModelMenu 数据源；旧桩无 settings 时留空，pill 回显 defaultModel）
  useEffect(() => {
    if (typeof conn.settings !== 'function') return; // 旧桩缺方法守卫:测试桩降级
    conn.settings().then(
      (v) => setModelChoices(v.providers.choices),
      () => undefined,
    );
  }, [conn]);
  const summary = whenSummary(when);
  /** 选中条统一样式(2026-12-07 用户裁定「图标(电脑或云) 全局统一;默认锚不带设备段」+同日
   *  「全局 · 分隔改一主一副:项目主信息+设备定位信息(小一点暗一点)」):主段=项目名(别名回显),
   *  副段=设备,TwoPartLabel 拆段显形(渲染位),落档 targetLabel 仍整串 */
  const wsLabel = useMemo(() => {
    const r = picked.trim();
    if (r === '' || r === 'default') return t('Default workspace', '默认工作区');
    const row = rows.find((x) => x.root === r) as { name?: string; hostName?: string } | undefined;
    return `${projectRowLabel({ root: r, name: row?.name }, t)} · ${pillDeviceLabel(r, row, t)}`; // 别名回显(2026-12-06 用户裁定)
  }, [picked, rows]);
  const customSrc = job !== undefined ? { recurrence: job.recurrence, startAt: job.startAt } : undefined;

  // 预览（250ms 防抖）：调度态任一变更即按同一 buildWhen 计算下一次触发；不是每日新算 now 的锚，
  // 只影响 hourly 的相位时刻——engine 会自行快进到未来最近一次
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      const built = buildWhen(when, Date.now(), customSrc);
      conn.previewSchedule({ recurrence: built.recurrence, startAt: built.startAt, ...(until !== undefined ? { until } : {}) }).then(
        (r) => {
          if (alive) setNextPreview(r.next[0] ?? null);
        },
        () => {
          if (alive) setNextPreview(null);
        },
      );
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // customSrc 由 job 派生，job 在挂载期内稳定（SchedulePage 按 id 重挂配置页）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn, when, until]);

  // 保存/创建钮仅在两必填项齐备时可点（2026-11-20 用户裁定：指令与调度都填了之后才能保存）
  // 2026-11-21：SUNX/通道落点必须选好目标才可保存
  const targetReady = target === 'project' || (target === 'sunx' ? sunxJid !== '' : chanId !== '' && chatId !== '');
  const canSave = prompt.trim() !== '' && targetReady && (when.cadence !== 'week' || when.weekdays.length > 0);

  const save = (): void => {
    if (busy) return;
    const built = buildWhen(when, Date.now(), customSrc);
    if (name.trim() === '') {
      setError(t('Title is required', '标题必填'));
      return;
    }
    if (prompt.trim() === '') {
      setError(t('Instruction is required', '指令必填'));
      return;
    }
    if (when.cadence === 'week' && when.weekdays.length === 0) {
      setError(t('Pick at least one weekday', '至少选择一个星期'));
      return;
    }
    if (until !== undefined && until <= built.startAt) {
      setError(t('Deadline must be after the start', '截止时间必须晚于开始'));
      return;
    }
    if (target === 'sunx' && sunxJid === '') {
      setError(t('Pick a Sunx session', '请选择 Sunx 会话'));
      return;
    }
    if (target === 'channel' && (chanId === '' || chatId === '')) {
      setError(t('Pick a channel chat', '请选择通道聊天'));
      return;
    }
    setBusy(true);
    setError('');
    const targetFields: Pick<ScheduleDraft, 'target' | 'targetLabel' | 'targetJournalId' | 'targetGroupId' | 'targetChannelId' | 'targetChatId' | 'targetPlatform'> =
      target === 'sunx'
        ? { target: 'sunx', targetJournalId: sunxJid, ...(sunxLabel !== '' ? { targetLabel: sunxLabel } : {}), ...(sunxGroupId !== '' ? { targetGroupId: sunxGroupId } : {}) }
        : target === 'channel'
          ? { target: 'channel', targetChannelId: chanId, targetChatId: chatId, ...(chanLabel !== '' ? { targetLabel: chanLabel } : {}), ...(chanPlatform !== '' ? { targetPlatform: chanPlatform } : {}) }
          : {
              target: 'project',
              ...(projSessionJid !== ''
                ? { targetJournalId: projSessionJid, ...(projSessionLabel !== '' ? { targetLabel: projSessionLabel } : {}) }
                : { targetLabel: wsLabel }),
            };
    const body: ScheduleDraft = {
      name: name.trim(),
      prompt: prompt.trim(),
      root: picked.trim() === '' ? 'default' : picked.trim(),
      ...targetFields,
      ...(model !== undefined ? { model } : {}),
      effort,
      mode,
      recurrence: built.recurrence,
      startAt: built.startAt,
      ...(until !== undefined ? { until } : {}),
    };
    const p = job !== undefined ? conn.updateSchedule(job.id, body) : conn.createSchedule(body);
    p.then(
      (savedJob) => {
        setBusy(false);
        onSaved(savedJob);
      },
      (e: unknown) => {
        setBusy(false);
        setError(errText(e));
      },
    );
  };

  // Esc 层级：本面弹层（工作区/目标/强度/权限）先收，不连带退页；Select 自己的 Esc 在弹层内收
  useEffect(() => {
    if (!projOpen && !modelOpen && !modeOpen && !createOpen && !targetOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setProjOpen(false);
      setModelOpen(false);
      setModeOpen(false);
      setTargetOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [projOpen, modelOpen, modeOpen, createOpen, targetOpen]);

  const nextLabel = nextPreview !== null ? new Date(nextPreview).toLocaleString() : '—';
  const targetRows = target === 'sunx' ? (sunxRows ?? []) : (chanRows ?? []);
  const targetQueryN = targetQuery.trim().toLowerCase();
  const filteredTargets = targetQueryN === '' ? targetRows : targetRows.filter((r) => r.title.toLowerCase().includes(targetQueryN));

  return (
    <div className="sx-schedule-editor">
      <div className="sx-schedule-editor-head">
        {/* 大标题独占一行（2026-11-20 用户裁定）：返回与保存/创建在下一行 */}
        <h1 className="sx-schedule-title">{job !== undefined ? t('Edit scheduled task', '编辑定时任务') : t('New scheduled task', '新建定时任务')}</h1>
        <div className="sx-schedule-editor-sub">
          <button type="button" className="sx-schedule-back" onClick={onBack}>
            <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('Back', '返回')}
          </button>
          <button type="button" className="sx-schedule-save" disabled={busy || !canSave} onClick={save}>
            {job !== undefined ? t('Save', '保存') : t('Create', '创建')}
          </button>
        </div>
      </div>

      {error !== '' && (
        <p className="sx-schedule-error" role="alert">
          {error}
        </p>
      )}

      <div className="sx-schedule-field sx-schedule-title-field">
        <label className="sx-schedule-field-label" htmlFor="sx-schedule-name">
          {t('Title', '标题')}
        </label>
        <input
          id="sx-schedule-name"
          className="sx-schedule-name-input"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
      </div>

      <div className="sx-schedule-field">
        <span className="sx-schedule-field-label">{t('Schedule', '调度')}</span>
        <div className="sx-schedule-when" role="group" aria-label={t('Schedule', '调度')}>
          <Select
            className="sx-schedule-dd sx-schedule-dd-unit"
            value={when.cadence}
            options={[
              ...CADENCE_OPTIONS.map((o) => ({ v: o.id, l: t(o.label.en, o.label.zh) })),
              ...(when.cadence === 'custom' ? [{ v: 'custom', l: t('Custom (keep)', '自定义（沿用）') }] : []),
            ]}
            ariaLabel={t('Repeat', '周期')}
            noTip
            onChange={(v) => setWhen((w) => ({ ...w, cadence: v as ScheduleCadence }))}
          />
          {/* 每隔 N（2026-12-08 用户裁定「纯数字计数 >0 的数字输入框」）：仅正整数，失焦非法回落 1 */}
          {when.cadence !== 'custom' && (
            <>
              <span className="sx-schedule-when-inline">{t('every', '每隔')}</span>
              <input
                className="sx-schedule-every-input"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label={t('Every', '每隔')}
                value={everyDraft}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                  setEveryDraft(digits);
                  const n = Number(digits);
                  if (digits !== '' && n >= 1) setWhen((w) => ({ ...w, every: Math.min(9999, n) }));
                }}
                onBlur={() => setEveryDraft(String(when.every))}
              />
            </>
          )}
          {when.cadence === 'minute' && (
            <span className="sx-schedule-when-inline">{t('minutes', '分钟')}</span>
          )}
          {when.cadence === 'hour' && (
            <>
              <span className="sx-schedule-when-inline">{t('hours', '小时')}</span>
              <span className="sx-schedule-when-inline">{t('at minute', '第')}</span>
              <Select
                className="sx-schedule-dd sx-schedule-dd-num"
                value={pad2(when.minute)}
                options={MINUTE_OPTIONS}
                ariaLabel={t('Minute', '分钟')}
                noTip
                onChange={(v) => setWhen((w) => ({ ...w, minute: Number(v) }))}
              />
              <span className="sx-schedule-when-inline">{t('past the hour', '分钟')}</span>
            </>
          )}
          {when.cadence === 'day' && (
            <>
              <span className="sx-schedule-when-inline">{t('days', '天')}</span>
              <TimeSelects
                hour={when.hour}
                minute={when.minute}
                onHour={(v) => setWhen((w) => ({ ...w, hour: v }))}
                onMinute={(v) => setWhen((w) => ({ ...w, minute: v }))}
              />
            </>
          )}
          {when.cadence === 'week' && (
            <>
              <span className="sx-schedule-when-inline">{t('weeks', '周')}</span>
              <WeekdaySelect value={when.weekdays} onChange={(days) => setWhen((w) => ({ ...w, weekdays: days }))} />
              <TimeSelects
                hour={when.hour}
                minute={when.minute}
                onHour={(v) => setWhen((w) => ({ ...w, hour: v }))}
                onMinute={(v) => setWhen((w) => ({ ...w, minute: v }))}
              />
            </>
          )}
          {when.cadence === 'month' && (
            <>
              <span className="sx-schedule-when-inline">{t('months', '月')}</span>
              {/* 几号=1..31 多选换行网格（2026-12-07 用户裁定「显示成 1、3、4日，支持多选」） */}
              <MonthDayGrid value={when.daysOfMonth} onChange={(days) => setWhen((w) => ({ ...w, daysOfMonth: days }))} />
              <TimeSelects
                hour={when.hour}
                minute={when.minute}
                onHour={(v) => setWhen((w) => ({ ...w, hour: v }))}
                onMinute={(v) => setWhen((w) => ({ ...w, minute: v }))}
              />
            </>
          )}
          {when.cadence === 'custom' && <span className="sx-schedule-when-inline">{t('Custom cadence kept', '沿用原有自定义周期')}</span>}
          <DeadlinePicker value={until} onChange={setUntil} />
        </div>
        <p className="sx-schedule-hint">
          {t(summary.en, summary.zh)} · {t('Next', '接下来')} {nextLabel}
          {until !== undefined ? ` · ${t('Until', '截至')} ${formatStamp(until)}` : ''}
        </p>
      </div>

      <div className="sx-schedule-field">
        <div className="sx-schedule-instr-head">
          <span className="sx-schedule-field-label">{t('Instruction', '指令')}</span>
          {/* 落点三选一（2026-11-21 用户裁定）：项目=建新会话；SUNX/通道=发给已有会话 */}
          <div className="sx-schedule-target-tabs" role="tablist" aria-label={t('Instruction target', '指令落点')}>
            {TARGET_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="tab"
                aria-selected={target === o.id}
                className={`sx-schedule-target-tab${target === o.id ? ' is-active' : ''}`}
                onClick={() => {
                  setTarget(o.id);
                  setTargetOpen(false);
                  setTargetQuery('');
                }}
              >
                {t(o.en, o.zh)}
              </button>
            ))}
          </div>
        </div>
        <ComposerCard
          label={t('Instruction', '指令')}
          value={prompt}
          onChange={setPrompt}
          placeholder={t(
            'e.g. Review commits from the last 24 hours, summarize possible bugs and fixes',
            '例如：检查最近 24 小时的提交，总结可能引入的问题和修复建议',
          )}
          rows={4}
          onKeyDown={() => undefined}
          className="sx-schedule-instruction"
          footLeft={
            <>
              {target === 'project' ? (
                <div className="pill-anchor sx-schedule-ws-anchor">
                  <button
                    type="button"
                    className="composer-pill"
                    aria-label={t('Workspace', '工作区')}
                    data-tip={wsLabel}
                    aria-expanded={projOpen}
                    onClick={() => {
                      setProjQuery('');
                      setProjSessRows(null); // 根可能被改选——会话清单缓存作废
                      setProjSessOpen(false); // 与指定会话弹层互斥（2026-12-07 用户裁定）
                      setProjOpen((v) => !v);
                    }}
                  >
                    {/* 图标随选中分流(2026-12-07 用户裁定):默认锚/本地 Monitor/远程 Cloud */}
                    {picked.trim() !== '' && picked.trim() !== 'default' && isRemoteRoot(picked.trim()) ? <Cloud size={14} strokeWidth={1.75} aria-hidden="true" /> : <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />}
                    <span className="pill-label"><TwoPartLabel text={wsLabel} /></span>
                    <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {projOpen && (
                    <ProjectSelect
                      rows={rows}
                      picked={picked}
                      query={projQuery}
                      onQuery={setProjQuery}
                      onPick={(root) => {
                        setPicked(root);
                        setProjOpen(false);
                      }}
                      conn={conn}
                      onCreateProject={() => setCreateOpen(true)}
                      onRenamed={refreshRows}
                      onOpenRemoteHostSettings={() => openSettingsPane('remote')}
                      hint={hint}
                      projRef={projRef}
                    />
                  )}
                  {/* 创建项目弹窗(组件一;conn=整只 Connection 满足 ProjectCreateConn):成功回抛
                      =收编选中+清单静默回源(欢迎页/NewSunxDialog 同口径) */}
                  {createOpen && (
                    <ProjectCreateDialog
                      conn={conn}
                      onConfirm={(root) => {
                        setCreateOpen(false);
                        adoptWorkspace(root);
                        refreshRows();
                      }}
                      onCancel={() => setCreateOpen(false)}
                    />
                  )}
                </div>
              ) : (
                <div className="pill-anchor sx-schedule-ws-anchor sx-schedule-target-anchor">
                  <button
                    type="button"
                    className="composer-pill sx-schedule-target-pill"
                    aria-label={target === 'sunx' ? t('Sunx session', 'Sunx 会话') : t('Channel chat', '通道聊天')}
                    data-tip={
                      target === 'sunx'
                        ? sunxLabel !== ''
                          ? sunxLabel
                          : t('Select Sunx session', '选择 Sunx 会话')
                        : chanLabel !== ''
                          ? chanLabel
                          : t('Select channel chat', '选择通道聊天')
                    }
                    aria-expanded={targetOpen}
                    onClick={() => {
                      setTargetQuery('');
                      setTargetOpen((v) => !v);
                    }}
                  >
                    {/* 选中后 pill 图标跟目标走（2026-11-21 用户裁定「选中后显示对应通道图标」）：
                        SUNX=冠标；通道=所选聊天的平台图标（飞书→羽毛…），未选=中性图标 */}
                    {(() => {
                      if (target === 'sunx') {
                        return <SunxIcon size={16} strokeWidth={1.75} className="sx-schedule-target-mark" />;
                      }
                      const pickedRow = (chanRows ?? []).find((r) => r.id === `${chanId}:${chatId}`);
                      const Icon = pickedRow?.icon;
                      return Icon !== undefined ? <Icon size={16} strokeWidth={1.75} aria-hidden="true" /> : <MessageSquare size={16} strokeWidth={1.75} aria-hidden="true" />;
                    })()}
                    <span className="pill-label">
                      <TwoPartLabel
                        text={target === 'sunx'
                          ? sunxLabel !== ''
                            ? sunxLabel
                            : t('Select Sunx session', '选择 Sunx 会话')
                          : chanLabel !== ''
                            ? chanLabel
                            : t('Select channel chat', '选择通道聊天')}
                      />
                    </span>
                    <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {targetOpen && (
                    <TargetPickPop
                      ariaLabel={target === 'sunx' ? t('Sunx session', 'Sunx 会话') : t('Channel chat', '通道聊天')}
                      placeholder={target === 'sunx' ? t('Filter Sunx sessions…', '筛选 Sunx 会话…') : t('Filter channel chats…', '筛选通道聊天…')}
                      query={targetQuery}
                      onQuery={setTargetQuery}
                      rows={filteredTargets}
                      empty={
                        targetRows.length === 0
                          ? target === 'sunx'
                            ? t('No Sunx sessions', '暂无 Sunx 会话')
                            : t('No bound channel chats', '暂无已绑定的通道聊天')
                          : t('No matches', '无匹配项')
                      }
                      pickedId={target === 'sunx' ? sunxJid : `${chanId}:${chatId}`}
                      onPick={(id) => {
                        if (target === 'sunx') {
                          const row = (sunxRows ?? []).find((r) => r.id === id);
                          setSunxJid(id);
                          setSunxLabel(row?.title ?? id);
                          setSunxGroupId(row?.groupId ?? '');
                        } else {
                          const row = (chanRows ?? []).find((r) => r.id === id);
                          const i = id.indexOf(':');
                          const cid = i >= 0 ? id.slice(0, i) : id;
                          const chat = i >= 0 ? id.slice(i + 1) : '';
                          if (row !== undefined) {
                            setChanId(cid);
                            setChatId(chat);
                            setChanLabel(row.title);
                            setChanPlatform(row.platform ?? '');
                          }
                        }
                        setTargetOpen(false);
                      }}
                    />
                  )}
                </div>
              )}
              {/* 指定会话（2026-12-07 用户裁定「项目会话添加指定会话的定时任务」）：可选——缺省每次
                  新建会话；选定后定时发该已有会话（忙=steer 排队不丢） */}
              {target === 'project' && (
                <div className="pill-anchor sx-schedule-ws-anchor sx-schedule-projsess-anchor">
                  <button
                    type="button"
                    className="composer-pill"
                    aria-label={t('Target session', '指定会话')}
                    data-tip={
                      projSessionJid !== ''
                        ? projSessionLabel !== ''
                          ? projSessionLabel
                          : t('Pinned session', '已选会话')
                        : t('New session each run', '每次新建会话')
                    }
                    aria-expanded={projSessOpen}
                    onClick={() => {
                      setProjSessQuery('');
                      setProjSessRows(null);
                      setProjOpen(false); // 与工作区弹层互斥（2026-12-07 用户裁定）
                      setProjSessOpen((v) => !v);
                    }}
                  >
                    <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="pill-label">
                      <TwoPartLabel
                        text={projSessionJid !== ''
                          ? projSessionLabel !== ''
                            ? projSessionLabel
                            : t('Pinned session', '已选会话')
                          : t('New session each run', '每次新建会话')}
                      />
                    </span>
                    <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {projSessOpen && (
                    <TargetPickPop
                      ariaLabel={t('Target session', '指定会话')}
                      placeholder={t('Filter sessions…', '筛选会话…')}
                      query={projSessQuery}
                      onQuery={setProjSessQuery}
                      rows={[
                        { id: '', title: t('New session each run', '每次新建会话') },
                        ...(projSessRows ?? []),
                      ]}
                      empty={
                        picked.trim() === '' || picked.trim() === 'default'
                          ? t('Pick a concrete workspace first', '请先选择具体工作区')
                          : (projSessRows ?? []).length === 0
                            ? t('No sessions in this workspace', '该工作区暂无会话')
                            : t('No matches', '无匹配项')
                      }
                      pickedId={projSessionJid}
                      onPick={(id) => {
                        if (id === '') {
                          setProjSessionJid('');
                          setProjSessionLabel('');
                        } else {
                          const row = (projSessRows ?? []).find((r) => r.id === id);
                          setProjSessionJid(id);
                          setProjSessionLabel(row?.title ?? id);
                        }
                        setProjSessOpen(false);
                      }}
                    />
                  )}
                </div>
              )}
              <div className="pill-anchor">
                <button
                  type="button"
                  className={`composer-pill sx-schedule-mode-pill${mode === 'full-access' ? ' mode-pill-warn' : ''}`}
                  aria-label="approval mode"
                  aria-expanded={modeOpen}
                  data-tip={sessionModeLabel(mode)}
                  onClick={() => setModeOpen((v) => !v)}
                >
                  <ModeIcon mode={mode} />
                  <span className="pill-label">{sessionModeLabel(mode)}</span>
                  <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
                {modeOpen && (
                  <ModeMenu
                    mode={mode}
                    allowPlan={false}
                    ariaLabel="approval mode menu"
                    onPick={(m) => {
                      if (m !== 'plan') setMode(m);
                      setModeOpen(false);
                    }}
                  />
                )}
              </div>
            </>
          }
          footRight={
            /* 与输入框同一枚模型 pill（模型名 + 强度 chip + 同一 ModelMenu 弹层）：
               2026-11-20 用户裁定「模型选择和思考强度完全使用输入框的，不要分开」 */
            <div className="pill-anchor">
              <button
                type="button"
                className="composer-pill model-pill sx-schedule-model-pill"
                aria-label="model"
                aria-expanded={modelOpen}
                data-tip={model ?? defaultModel ?? modelChoices[0]?.id}
                onClick={() => setModelOpen((v) => !v)}
              >
                {baseModelName(model ?? defaultModel ?? modelChoices[0]?.id)}
                <EffortChip effort={effort} />
                <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              {modelOpen && (
                <ModelMenu
                  className="sx-schedule-model-pop"
                  choices={modelChoices}
                  current={model ?? defaultModel}
                  effort={effort}
                  onPick={(id, e) => {
                    setModel(id);
                    if (e !== undefined) setEffort(e);
                  }}
                  onEffort={setEffort}
                  onManage={() => setModelOpen(false)}
                />
              )}
            </div>
          }
        />
      </div>
    </div>
  );
}
