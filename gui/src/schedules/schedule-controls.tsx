import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { getLanguage, msg } from '../i18n';
import { Select } from '../components/controls';
import type { SelectOption } from '../components/controls';
import { formatStamp, monthDayListLabel, pad2, weekdayLabel, weekdayListLabel } from './cycle';

/**
 * 定时任务自绘周期控件簇（ScheduleConfig 外提,D73 批）：时/分下拉、星期/几号多选、纵向滚轮、
 * 截止时间月历——全部项目自绘控件语言（sx-dd 弹层/sx-wheel 滚轮），非原生 select/date。
 * 纯呈现件：值与 onChange 经 props 进出，零 conn/表单态牵连；宿主按周期档位装配。
 */

const HOUR_OPTIONS: SelectOption[] = Array.from({ length: 24 }, (_, i) => ({ v: pad2(i), l: pad2(i) }));
export const MINUTE_OPTIONS: SelectOption[] = Array.from({ length: 60 }, (_, i) => ({ v: pad2(i), l: pad2(i) }));
const HOUR_VALUES = Array.from({ length: 24 }, (_, i) => i);
const MINUTE_VALUES = Array.from({ length: 60 }, (_, i) => i);
/** 滚轮行高（与 app.css .sx-wheel-item 同值；居中偏移=可视区 5 行，上下各留 2 行） */
const WHEEL_ROW = 28;

/** 时/分两枚自绘下拉（项目 sx-dd 语言）；hourly 只用分钟，daily/weekly/monthly 用两枚 */
export function TimeSelects({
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
    <span className="sx-schedule-time" role="group" aria-label={msg('schedule.field.time')}>
      <Select
        className="sx-schedule-dd sx-schedule-dd-num"
        value={pad2(hour)}
        options={HOUR_OPTIONS}
        ariaLabel={msg('schedule.field.hour')}
        noTip
        onChange={(v) => onHour(Number(v))}
      />
      <span className="sx-schedule-time-colon" aria-hidden="true">:</span>
      <Select
        className="sx-schedule-dd sx-schedule-dd-num"
        value={pad2(minute)}
        options={MINUTE_OPTIONS}
        ariaLabel={msg('schedule.field.minute')}
        noTip
        onChange={(v) => onMinute(Number(v))}
      />
    </span>
  );
}

/** 月「几号」多选下拉（「显示成 1、3、4日，支持多选」）：sx-dd 语言——
 *  trigger 显示「1、3、4日」，弹层内 7 列 1-31 网格多选高亮（至少保留一天），点外/Esc 收起 */
export function MonthDayGrid({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }): JSX.Element {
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
        aria-label={msg('schedule.field.dayOfMonth')}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sx-dd-value">{label}</span>
        <span className={`sx-dd-chevron${open ? ' up' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div
          className="sx-dd-pop sx-schedule-monthday-pop"
          role="listbox"
          aria-multiselectable="true"
          aria-label={msg('schedule.field.dayOfMonth')}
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
export function WeekdaySelect({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }): JSX.Element {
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
        aria-label={msg('schedule.field.weekdays')}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sx-dd-value">{label}</span>
        <span className={`sx-dd-chevron${open ? ' up' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className="sx-dd-pop sx-schedule-weekday-pop" role="listbox" aria-multiselectable="true" aria-label={msg('schedule.field.weekdays')}>
          {[1, 2, 3, 4, 5, 6, 7].map((d) => {
            const on = value.includes(d);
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
                  <span className="sx-dd-opt-label">{msg(weekdayLabel(d))}</span>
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


/** 时分滚轮（「时分应该显示在右侧，就是滚轮」）：自绘纵向滚轮，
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

/** 截止时间选择（「调度行右侧加上截止时间；日期选择用本项目格式，不用原生」）：
 *  自绘月历 + 右侧时/分滚轮；trigger 恒在调度行右端（margin-left:auto）。
 *  无值=「无截止」，选日/改时刻即时回写 until；清空回 undefined。过去日期禁用，今天可选
 *  （时刻合法性由保存面兜底）。 */
export function DeadlinePicker({ value, onChange }: { value: number | undefined; onChange: (v: number | undefined) => void }): JSX.Element {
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
  const label = value !== undefined ? `${msg('schedule.field.until')} ${formatStamp(value)}` : msg('schedule.state.noDeadline');
  return (
    <div className="sx-schedule-deadline-anchor" ref={rootRef}>
      <button
        type="button"
        className="composer-pill sx-schedule-deadline-pill"
        aria-label={msg('schedule.field.deadline')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Calendar size={14} strokeWidth={1.75} aria-hidden="true" />
        <span className="pill-label">{label}</span>
        <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <div className="sx-menu-pop sx-schedule-deadline-pop" role="dialog" aria-label={msg('schedule.field.deadline')}>
          <div className="sx-deadline-body">
            <div className="sx-deadline-cal">
              {/* 月份切换收在左栏内（「<> 显示在左边对齐」）。月标题 en「2026-12」补零 vs
                  zh「2026 年 12 月」原值——占位集 {y,mm}/{y,m} 不全等被 PLACEHOLDER_MISMATCH 排除，
                  值逐字红线排除折衷——按 EntryViews 唤醒先例 getLanguage 分支就地组合 */}
              <div className="sx-deadline-head">
                <button type="button" className="sx-iconbtn" aria-label={msg('schedule.aria.prevMonth')} onClick={() => setView((v) => (v.m === 0 ? { y: v.y - 1, m: 11 } : { y: v.y, m: v.m - 1 }))}>
                  <ChevronLeft size={16} strokeWidth={1.75} />
                </button>
                <span className="sx-deadline-month">
                  {getLanguage() === 'zh' ? `${view.y} 年 ${view.m + 1} 月` : `${view.y}-${pad2(view.m + 1)}`}
                </span>
                <button type="button" className="sx-iconbtn" aria-label={msg('schedule.aria.nextMonth')} onClick={() => setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }))}>
                  <ChevronRight size={16} strokeWidth={1.75} />
                </button>
              </div>
              <div className="sx-deadline-week">
                {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                  <span key={d}>{msg(weekdayLabel(d))}</span>
                ))}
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
              {/* 「无截止」与「时间」同列居中；表头行高对齐月历头 */}
              <div className="sx-deadline-time-head">
                <button type="button" className={`sx-deadline-clear${value === undefined ? ' is-active' : ''}`} onClick={() => onChange(undefined)}>
                  {msg('schedule.state.noDeadline')}
                </button>
              </div>
              <span className="sx-deadline-time-label">{msg('schedule.field.time')}</span>
              <div className="sx-wheel-pair">
                <TimeWheel values={HOUR_VALUES} value={hour} ariaLabel={msg('schedule.aria.deadlineHour')} onChange={(h) => setTime(h, minute)} />
                <span className="sx-schedule-time-colon" aria-hidden="true">:</span>
                <TimeWheel values={MINUTE_VALUES} value={minute} ariaLabel={msg('schedule.aria.deadlineMinute')} onChange={(m) => setTime(hour, m)} />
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
