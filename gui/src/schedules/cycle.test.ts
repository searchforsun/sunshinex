import { describe, it, expect } from 'vitest';
import { buildWhen, whenOf, whenSummary, weekdayListLabel } from './cycle';
import { getLanguage, setLanguage } from '../i18n';
import type { ScheduleWhen } from './cycle';

const hourly = (minute: number): ScheduleWhen => ({ cadence: 'hour', every: 1, hour: 0, minute, weekdays: [1], daysOfMonth: [1] });
const daily = (hour: number, minute: number): ScheduleWhen => ({ cadence: 'day', every: 1, hour, minute, weekdays: [1], daysOfMonth: [1] });

describe('调度值映射（周期 → recurrence/锚点）', () => {
  it('whenOf：新建缺省每天 09:00；五档识别（含多倍间隔）；年仅归 custom', () => {
    expect(whenOf()).toEqual({ cadence: 'day', every: 1, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1] });
    const start = new Date(2026, 10, 20, 10, 42, 0, 0).getTime();
    expect(whenOf({ recurrence: { unit: 'minute', every: 15 }, startAt: start })).toMatchObject({ cadence: 'minute', every: 15 });
    expect(whenOf({ recurrence: { unit: 'hour', every: 2 }, startAt: start })).toMatchObject({ cadence: 'hour', every: 2, minute: 42 });
    expect(whenOf({ recurrence: { unit: 'day', every: 1, at: '08:15' }, startAt: start })).toMatchObject({ cadence: 'day', hour: 8, minute: 15 });
    expect(whenOf({ recurrence: { unit: 'weekday', every: 1, at: '08:15' }, startAt: start })).toMatchObject({ cadence: 'week', weekdays: [1, 2, 3, 4, 5] });
    expect(whenOf({ recurrence: { unit: 'week', every: 1, weekdays: [3, 1], at: '10:30' }, startAt: start })).toMatchObject({ cadence: 'week', weekdays: [1, 3], hour: 10, minute: 30 });
    expect(whenOf({ recurrence: { unit: 'month', every: 1, dayOfMonth: 5, at: '07:00' }, startAt: start })).toMatchObject({ cadence: 'month', daysOfMonth: [5] });
    expect(whenOf({ recurrence: { unit: 'month', every: 1, daysOfMonth: [15, 1, 3], at: '07:00' }, startAt: start })).toMatchObject({ cadence: 'month', daysOfMonth: [1, 3, 15] });
    expect(whenOf({ recurrence: { unit: 'year', every: 1, month: 3, day: 5, at: '09:00' }, startAt: start }).cadence).toBe('custom');
    expect(whenOf({ recurrence: { unit: 'day', every: 2, at: '09:00' }, startAt: start })).toMatchObject({ cadence: 'day', every: 2, hour: 9 });
  });

  it('hour：锚点=当前小时+选中分钟（秒/毫秒清零），engine 以 startAt 为相位步进', () => {
    const now = new Date(2026, 10, 20, 10, 40, 12, 345).getTime();
    const built = buildWhen(hourly(30), now);
    expect(built.recurrence).toEqual({ unit: 'hour', every: 1, at: '00:30' });
    const anchor = new Date(built.startAt);
    expect([anchor.getHours(), anchor.getMinutes(), anchor.getSeconds(), anchor.getMilliseconds()]).toEqual([10, 30, 0, 0]);
  });

  it('day/week/month：startAt=now，at=HH:mm，every 透传；weekdays/daysOfMonth 去重排序；custom 原样保留', () => {
    const now = new Date(2026, 10, 20, 10, 40, 0, 0).getTime();
    expect(buildWhen(daily(9, 5), now)).toEqual({ recurrence: { unit: 'day', every: 1, at: '09:05' }, startAt: now });
    expect(
      buildWhen({ cadence: 'week', every: 2, hour: 10, minute: 30, weekdays: [5, 1, 3, 3], daysOfMonth: [1] }, now),
    ).toEqual({ recurrence: { unit: 'week', every: 2, weekdays: [1, 3, 5], at: '10:30' }, startAt: now });
    expect(
      buildWhen({ cadence: 'month', every: 3, hour: 7, minute: 0, weekdays: [1], daysOfMonth: [15, 1, 3, 1] }, now),
    ).toEqual({ recurrence: { unit: 'month', every: 3, daysOfMonth: [1, 3, 15], at: '07:00' }, startAt: now });
    const custom = { recurrence: { unit: 'year' as const, every: 1, month: 3, day: 5, at: '09:00' }, startAt: 123 };
    expect(buildWhen({ cadence: 'custom', every: 1, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1] }, now, custom)).toEqual(custom);
  });

  it('minute（分钟档，不带秒）：锚点=分钟整，每隔 N 透传', () => {
    const now = new Date(2026, 10, 20, 10, 40, 45, 678).getTime();
    const built = buildWhen({ cadence: 'minute', every: 20, hour: 0, minute: 0, weekdays: [1], daysOfMonth: [1] }, now);
    expect(built.recurrence).toEqual({ unit: 'minute', every: 20 });
    const anchor = new Date(built.startAt);
    expect([anchor.getMinutes(), anchor.getSeconds(), anchor.getMilliseconds()]).toEqual([40, 0, 0]);
  });

  it('人话说明/星期标签：every=1 走「每X」，>1 带间隔数（迁词库后=当前语言渲染串，双语逐字）', () => {
    const prev = getLanguage();
    try {
      setLanguage('en');
      expect(whenSummary(hourly(30))).toBe('Every 1 h at :30');
      expect(whenSummary(daily(9, 0))).toBe('Every 1 d at 09:00');
      expect(whenSummary({ cadence: 'week', every: 1, hour: 9, minute: 0, weekdays: [1, 3], daysOfMonth: [1] })).toBe('Every 1 w on Mon, Wed at 09:00');
      expect(whenSummary({ cadence: 'week', every: 2, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1] })).toBe('Every 2 w on Mon at 09:00');
      expect(whenSummary({ cadence: 'month', every: 1, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1, 3, 15] })).toBe('Every 1 mo on day 1, 3, 15 at 09:00');
      expect(whenSummary({ cadence: 'minute', every: 20, hour: 0, minute: 0, weekdays: [1], daysOfMonth: [1] })).toBe('Every 20 min');
      expect(whenSummary({ cadence: 'custom', every: 1, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1] })).toBe('Keep the existing custom cadence');
      expect(weekdayListLabel([5, 1, 3, 3])).toBe('Mon, Wed, Fri');
      setLanguage('zh');
      expect(whenSummary(hourly(30))).toBe('每小时第 30 分钟');
      expect(whenSummary(daily(9, 0))).toBe('每天 09:00');
      expect(whenSummary({ cadence: 'week', every: 1, hour: 9, minute: 0, weekdays: [1, 3], daysOfMonth: [1] })).toBe('每周一、周三 09:00');
      expect(whenSummary({ cadence: 'week', every: 2, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1] })).toBe('每 2 周周一 09:00');
      expect(whenSummary({ cadence: 'month', every: 1, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1, 3, 15] })).toBe('每月 1、3、15日 09:00');
      expect(whenSummary({ cadence: 'minute', every: 20, hour: 0, minute: 0, weekdays: [1], daysOfMonth: [1] })).toBe('每 20 分钟');
      expect(whenSummary({ cadence: 'custom', every: 1, hour: 9, minute: 0, weekdays: [1], daysOfMonth: [1] })).toBe('沿用原有自定义周期');
      expect(weekdayListLabel([5, 1, 3, 3])).toBe('周一、周三、周五');
    } finally {
      setLanguage(prev);
    }
  });
});
