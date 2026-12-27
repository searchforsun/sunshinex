import type { ScheduleRecurrence } from '../connection-types';
import { getLanguage, msg } from '../i18n';
import type { MessageKey } from '../i18n';

/** 周期口径（「周期：分钟/小时/天/周/月，每隔 N；分钟不带秒，小时带分钟，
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

/** 周期下拉五档（custom 不出现在新建下拉；编辑既有年/多倍 day 等任务时由 whenOf 识别）；
 *  键渲染期 msg 求值——模块常量不冻结文案 */
export const CADENCE_OPTIONS: ReadonlyArray<{ id: Exclude<ScheduleCadence, 'custom'>; key: MessageKey }> = [
  { id: 'minute', key: 'schedule.cadence.minute' },
  { id: 'hour', key: 'schedule.cadence.hour' },
  { id: 'day', key: 'schedule.cadence.day' },
  { id: 'week', key: 'schedule.cadence.week' },
  { id: 'month', key: 'schedule.cadence.month' },
];

/** ISO 星期 1..7 → 词库键（下标即 day-1）；越界输入两处消费面（星期多选/月历表头）恒传 1..7 */
const WEEKDAY_KEYS: ReadonlyArray<MessageKey> = [
  'schedule.weekday.mon',
  'schedule.weekday.tue',
  'schedule.weekday.wed',
  'schedule.weekday.thu',
  'schedule.weekday.fri',
  'schedule.weekday.sat',
  'schedule.weekday.sun',
];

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

export function weekdayLabel(day: number): MessageKey {
  return WEEKDAY_KEYS[day - 1] ?? 'schedule.weekday.mon';
}

/** 当前语言下的星期列表串（en 「Mon, Wed」/zh 「周一、周三」）：名取词库键，
 *  连接符是各语言的列集格式规则（随语言在渲染期定），非词库文案 */
export function weekdayListLabel(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const names = sorted.map((d) => {
    const key = WEEKDAY_KEYS[d - 1];
    return key !== undefined ? msg(key) : '';
  });
  return getLanguage() === 'zh' ? names.join('、') : names.join(', ');
}

/** 当前语言下的「几号」列表串（en 「Day 1, 3」/zh 「1、3日」）：框句走词库键，
 *  数字连接符同 weekdayList 属格式规则 */
export function monthDayListLabel(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const list = getLanguage() === 'zh' ? sorted.join('、') : sorted.join(', ');
  return msg('schedule.monthDay.list', { days: list });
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

/** 调度值 → 存储 recurrence + 锚（五档+每隔 N 口径）：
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

/** 周期人话说明（every=1 走「每X」习惯用法；当前语言单串，渲染期 msg 求值）。
 *  hour 档例外：en「:05」补零分钟 vs zh「第 5 分钟」原值——两语占位集（{every,mm}/{every,minute}）
 *  不全等，validate 的 PLACEHOLDER_MISMATCH 要求键内 en/zh 占位集全等，整句键化被词库校验规则
 *  排除，而值逐字红线排除「补零进 zh」/「去补零进 en」的折衷——按 EntryViews 唤醒后缀先例，
 *  该档就地 getLanguage 分支组合 */
export function whenSummary(when: ScheduleWhen): string {
  const time = hhmm(when.hour, when.minute);
  switch (when.cadence) {
    case 'minute':
      return msg('schedule.summary.minute', { every: when.every });
    case 'hour':
      return getLanguage() === 'zh'
        ? when.every === 1
          ? `每小时第 ${when.minute} 分钟`
          : `每 ${when.every} 小时第 ${when.minute} 分钟`
        : `Every ${when.every} h at :${pad2(when.minute)}`;
    case 'day':
      return when.every === 1
        ? msg('schedule.summary.day1', { time })
        : msg('schedule.summary.dayN', { every: when.every, time });
    case 'week': {
      const days = weekdayListLabel(when.weekdays);
      return when.every === 1
        ? msg('schedule.summary.week1', { days, time })
        : msg('schedule.summary.weekN', { every: when.every, days, time });
    }
    case 'month': {
      // en 原文对 Day 列表取小写（'day 1, 3'）；zh 串 toLowerCase 恒等
      const days = monthDayListLabel(when.daysOfMonth).toLowerCase();
      return when.every === 1
        ? msg('schedule.summary.month1', { days, time })
        : msg('schedule.summary.monthN', { every: when.every, days, time });
    }
    case 'custom':
      return msg('schedule.summary.custom');
  }
}
