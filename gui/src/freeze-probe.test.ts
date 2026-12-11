import { describe, it, expect } from 'vitest';
import { summarizeTasks } from './freeze-probe';
import type { FreezeTask } from './freeze-probe';

/**
 * 4C-3 探针收编(spec §5.3):__freezeDump() 结构化摘要单测——纯函数 summarizeTasks
 * 直测(无 PerformanceObserver 环境,jsdom 下探针观察器不缺席也不影响本面):
 * 摘要只算 task 条目(dur>=0),errors 计 dur<0(错误/rejection 直捕条);
 * p95 取最近秩位(nearest-rank:升序排序后取 ceil(0.95*n) 位,1 基)——无序输入先排序。
 */

function task(dur: number, t0 = 0): FreezeTask {
  return { t0, dur, kind: 'task' };
}

function errorEntry(kind = 'error:boom'): FreezeTask {
  return { t0: Date.now(), dur: -1, kind };
}

describe('freeze-probe summarizeTasks(4C-3 结构化摘要)', () => {
  it('空时间线=全零摘要', () => {
    expect(summarizeTasks([])).toEqual({ count: 0, maxMs: 0, p95Ms: 0, totalMs: 0, errors: 0 });
  });

  it('无序输入:count/maxMs/totalMs 与序无关,p95 在排序后取最近秩位', () => {
    // 升序后 [30,60,120,240]:n=4 → 秩 ceil(0.95*4)=4 → 第 4 位=240(max 重合但来源不同)
    const s = summarizeTasks([task(120), task(240), task(30), task(60)]);
    expect(s.count).toBe(4);
    expect(s.totalMs).toBe(450);
    expect(s.maxMs).toBe(240);
    expect(s.p95Ms).toBe(240);
  });

  it('p95 最近秩位:20 条升序 1..20 → 秩 ceil(19)=19 → 值 19(≠线性插值 19.05)', () => {
    const s = summarizeTasks(Array.from({ length: 20 }, (_, i) => task(i + 1)));
    expect(s.count).toBe(20);
    expect(s.p95Ms).toBe(19);
  });

  it('单条目:p95=该条时长', () => {
    expect(summarizeTasks([task(42)])).toEqual({ count: 1, maxMs: 42, p95Ms: 42, totalMs: 42, errors: 0 });
  });

  it('errors 只计 dur<0(错误/rejection 直捕条),不进 count/totalMs/p95', () => {
    const s = summarizeTasks([task(100), errorEntry('error:e1'), task(50), errorEntry('rejection:r1'), task(30)]);
    expect(s.count).toBe(3);
    expect(s.errors).toBe(2);
    expect(s.totalMs).toBe(180);
    expect(s.maxMs).toBe(100);
    // 排序后 [30,50,100]:n=3 → 秩 ceil(2.85)=3 → 第 3 位=100
    expect(s.p95Ms).toBe(100);
  });

  it('纯错误时间线:count=0 但 errors 照计,maxMs/p95Ms/totalMs=0', () => {
    expect(summarizeTasks([errorEntry(), errorEntry()])).toEqual({ count: 0, maxMs: 0, p95Ms: 0, totalMs: 0, errors: 2 });
  });
});
