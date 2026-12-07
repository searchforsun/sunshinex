import type { ScheduleRecurrence } from '../connection-types';

/** 周期口径（2026-12-07 用户裁定「周期：分钟/小时/天/周/月，每隔 N；分钟不带秒，小时带分钟，
 *  天带时分，周带 1234567+时分，月带 1-31 几号+时分」）：unit 五档 + 每档自己的时间面；
 *  custom=编辑既有非五档（年/多倍 day 等）任务时保留原 recurrence 不动。所有时刻取本地墙钟。 */
export type ScheduleCadence = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'custom';

export interface ScheduleWhen {
  cadence: ScheduleCadence;
  /** 每隔 N（单位随 cadence） */
  every: number;
  /** 0..23（day/week/month 的时刻；hour 档不用） */
  hour: number;
  /** 0..59（hour 档=每 N 小时的第 M 分钟；day/week/month 的分） */
  minute: number;
  /** ISO 星期 1=周一..7=周日（week 用；有序去重） */
  weekdays: number[];
  /** 1..31（month 用；有序去重，支持多选） */
  daysOfMonth: number[];
}

/** 周期下拉五档（custom 不出现在新建下拉；编辑既有年/多倍 day 等任务时由 whenOf 识别） */
export const CADENCE_OPTIONS: ReadonlyArray<{ id: Exclude<ScheduleCadence, 'custom'>; label: { en: string; zh: string } }> = [
  { id: 'minute', label: { en: 'Minutes', zh: '分钟' } },
  { id: 'hour', label: { en: 'Hours', zh: '小时' } },
  { id: 'day', label: { en: 'Days', zh: '天' } },
  { id: 'week', label: { en: 'Weeks', zh: '周' } },
  { id: 'month', label: { en: 'Months', zh: '月' } },
];

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

/** 「每隔 N」连续整数档位（分钟 1..60 / 小时 1..24 / 天 1..31 / 周 1..52 / 月 1..12） */
export const INTERVAL_OPTIONS: Readonly<Record<'minute' | 'hour' | 'day' | 'week' | 'month', ReadonlyArray<number>>> = {
  minute: range(60),
  hour: range(24),
  day: range(31),
  week: range(52),
  month: range(12),
};

const WEEKDAY_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY_ZH = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function hhmm(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** 本地时间戳 → `YYYY-MM-DD HH:mm`（截止时间展示/测试稳定格式） */
export function formatStamp(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function weekdayLabel(day: number): { en: string; zh: string } {
  return { en: WEEKDAY_EN[day - 1] ?? '', zh: WEEKDAY_ZH[day - 1] ?? '' };
}

export function weekdayListLabel(days: readonly number[]): { en: string; zh: string } {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  return {
    en: sorted.map((d) => WEEKDAY_EN[d - 1] ?? '').join(', '),
    zh: sorted.map((d) => WEEKDAY_ZH[d - 1] ?? '').join('、'),
  };
}

export function monthDayListLabel(days: readonly number[]): { en: string; zh: string } {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  return {
    en: `Day ${sorted.join(', ')}`,
    zh: `${sorted.join('、')}日`,
  };
}

/** HH:mm → {h,m}（坏值回落 09:00） */
function parseAt(at: string | undefined, fallbackTs: number): { h: number; m: number } {
  const m = at !== undefined ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(at) : null;
  if (m !== null) return { h: Number(m[1]), m: Number(m[2]) };
  const d = new Date(fallbackTs);
  return { h: d.getHours(), m: d.getMinutes() };
}

/** 既有任务 → 编辑态调度值；五档外（年/多倍 day 等）判 custom，控件仍填合理初值。 */
export function whenOf(src?: { recurrence: ScheduleRecurrence; startAt: number }): ScheduleWhen {
  const fallback: ScheduleWhen = { cadence: 'day', every: 1, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1] };
  if (src === undefined) return fallback;
  const { recurrence: rec, startAt } = src;
  const d = new Date(startAt);
  const { h, m } = parseAt(rec.at, startAt);
  const every = rec.every >= 1 ? rec.every : 1;
  const daysOfMonth =
    rec.daysOfMonth !== undefined && rec.daysOfMonth.length > 0
      ? [...new Set(rec.daysOfMonth)].sort((a, b) => a - b)
      : [rec.dayOfMonth ?? d.getDate()];
  const base = {
    every,
    hour: h,
    minute: rec.unit === 'hour' && rec.at === undefined ? d.getMinutes() : m,
    weekdays: rec.unit === 'week' && rec.weekdays !== undefined && rec.weekdays.length > 0 ? [...new Set(rec.weekdays)].sort((a, b) => a - b) : [1],
    daysOfMonth,
  };
  if (rec.unit === 'minute') return { cadence: 'minute', ...base, hour: 0 };
  if (rec.unit === 'hour') return { cadence: 'hour', ...base };
  if (rec.unit === 'day') return { cadence: 'day', ...base };
  if (rec.unit === 'weekday') return { cadence: 'week', ...base, weekdays: [1, 2, 3, 4, 5] };
  if (rec.unit === 'week') return { cadence: 'week', ...base };
  if (rec.unit === 'month') return { cadence: 'month', ...base };
  return { cadence: 'custom', ...base };
}

/** 调度值 → 存储 recurrence + 锚（2026-12-07 五档+每隔 N 口径）：
 *  - minute：{unit:'minute',every}，锚=当前分钟整（秒清零——分钟档不带秒）；
 *  - hour：{unit:'hour',every,at:第M分钟}，锚=当前小时+选中分钟；
 *  - day/week/month：{unit,every,at}（week 另带 weekdays，month 另带 dayOfMonth），锚=now。
 *  - custom：原样保留既有 recurrence/startAt。 */
export function buildWhen(
  when: ScheduleWhen,
  now: number,
  custom?: { recurrence: ScheduleRecurrence; startAt: number },
): { recurrence: ScheduleRecurrence; startAt: number } {
  const every = Math.max(1, Math.round(when.every));
  if (when.cadence === 'custom') {
    if (custom !== undefined) return { recurrence: custom.recurrence, startAt: custom.startAt };
    return { recurrence: { unit: 'day', every, at: hhmm(when.hour, when.minute) }, startAt: now };
  }
  if (when.cadence === 'minute') {
    const anchor = new Date(now);
    anchor.setSeconds(0, 0);
    return { recurrence: { unit: 'minute', every }, startAt: anchor.getTime() };
  }
  if (when.cadence === 'hour') {
    const anchor = new Date(now);
    anchor.setMinutes(Math.max(0, Math.min(59, Math.round(when.minute))), 0, 0);
    return { recurrence: { unit: 'hour', every, at: hhmm(0, when.minute) }, startAt: anchor.getTime() };
  }
  if (when.cadence === 'day') {
    return { recurrence: { unit: 'day', every, at: hhmm(when.hour, when.minute) }, startAt: now };
  }
  if (when.cadence === 'week') {
    const days = [...new Set(when.weekdays)].sort((a, b) => a - b);
    return {
      recurrence: { unit: 'week', every, weekdays: days.length > 0 ? days : [1], at: hhmm(when.hour, when.minute) },
      startAt: now,
    };
  }
  const mdays = [...new Set(when.daysOfMonth)].sort((a, b) => a - b);
  return {
    recurrence: { unit: 'month', every, daysOfMonth: mdays.length > 0 ? mdays : [1], at: hhmm(when.hour, when.minute) },
    startAt: now,
  };
}

/** 周期人话说明（every=1 走「每X」习惯用法；渲染期 t() 求值） */
export function whenSummary(when: ScheduleWhen): { en: string; zh: string } {
  const time = hhmm(when.hour, when.minute);
  switch (when.cadence) {
    case 'minute':
      return { en: `Every ${when.every} min`, zh: `每 ${when.every} 分钟` };
    case 'hour':
      return {
        en: `Every ${when.every} h at :${pad2(when.minute)}`,
        zh: when.every === 1 ? `每小时第 ${when.minute} 分钟` : `每 ${when.every} 小时第 ${when.minute} 分钟`,
      };
    case 'day':
      return {
        en: `Every ${when.every} d at ${time}`,
        zh: when.every === 1 ? `每天 ${time}` : `每 ${when.every} 天 ${time}`,
      };
    case 'week': {
      const w = weekdayListLabel(when.weekdays);
      return {
        en: `Every ${when.every} w on ${w.en} at ${time}`,
        zh: when.every === 1 ? `每${w.zh} ${time}` : `每 ${when.every} 周${w.zh} ${time}`,
      };
    }
    case 'month': {
      const md = monthDayListLabel(when.daysOfMonth);
      return {
        en: `Every ${when.every} mo on ${md.en.toLowerCase()} at ${time}`,
        zh: when.every === 1 ? `每月 ${md.zh} ${time}` : `每 ${when.every} 月 ${md.zh} ${time}`,
      };
    }
    case 'custom':
      return { en: 'Keep the existing custom cadence', zh: '沿用原有自定义周期' };
  }
}
