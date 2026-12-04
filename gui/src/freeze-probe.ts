/**
 * 冻结探针(2026-11-30 产物卡死排查):localStorage 'sunshinex.freeze-probe'='1' 开启——
 * PerformanceObserver 记录全部长任务(>50ms)时长+起始时刻;window 错误/rejection 直捕。
 * 冻结复现后控制台 `window.__freezeDump()` 导出:长任务时间线直接区分「持续小任务流」
 * (每秒成百小任务=循环风暴)与「单个巨任务」(毫秒级万数=同步巨量渲染/解析)。
 * 关闭时仅一次惰性读,零常驻成本。
 * 4C-3 探针收编(spec §5.3):__freezeDump() 在原时间线上加结构化摘要
 * `{ summary:{count,maxMs,p95Ms,totalMs,errors}, timeline }`——摘要只算 task 条目(dur>=0),
 * errors 计 dur<0(错误/rejection 直捕条);p95 取最近秩位(nearest-rank:时长升序排序后取
 * 第 ceil(0.95*n) 位,1 基——n=20 时取第 19 位,与线性插值可区分);摘要计算收为纯导出函数
 * summarizeTasks,单测直测(无 PerformanceObserver 环境亦可测,观察器缺席不影响本面)。
 */
export interface FreezeTask {
  t0: number;
  dur: number;
  kind: string;
}

export interface FreezeSummary {
  count: number;
  maxMs: number;
  p95Ms: number;
  totalMs: number;
  errors: number;
}

/** 结构化摘要纯函数(4C-3):task 条目(dur>=0)算 count/maxMs/totalMs/p95Ms,errors 计 dur<0 */
export function summarizeTasks(tasks: ReadonlyArray<FreezeTask>): FreezeSummary {
  const durs = tasks.filter((t) => t.dur >= 0).map((t) => t.dur).sort((a, b) => a - b);
  const errors = tasks.length - durs.length;
  const totalMs = durs.reduce((sum, d) => sum + d, 0);
  const maxMs = durs.length > 0 ? durs[durs.length - 1]! : 0;
  // 最近秩位 p95:1 基秩 = ceil(0.95*n),取升序第秩位;空集/单元素自然退化
  const p95Ms = durs.length > 0 ? durs[Math.ceil(0.95 * durs.length) - 1]! : 0;
  return { count: durs.length, maxMs, p95Ms, totalMs, errors };
}

let probeOn: boolean | null = null;
const tasks: Array<{ t0: number; dur: number; kind: string }> = [];

export function freezeProbeInit(): void {
  if (probeOn !== null) return;
  try {
    probeOn = localStorage.getItem('sunshinex.freeze-probe') === '1';
  } catch {
    probeOn = false;
  }
  if (probeOn !== true) return;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) tasks.push({ t0: Math.round(e.startTime), dur: Math.round(e.duration), kind: 'task' });
    }).observe({ entryTypes: ['longtask'] });
  } catch {
    /* 无 longtask 支持(测试面):静默 */
  }
  window.addEventListener('error', (e) => {
    tasks.push({ t0: Date.now(), dur: -1, kind: `error:${String(e.message).slice(0, 160)}` });
  });
  window.addEventListener('unhandledrejection', (e) => {
    tasks.push({ t0: Date.now(), dur: -1, kind: `rejection:${String(e.reason).slice(0, 160)}` });
  });
  (window as unknown as { __freezeDump: () => void }).__freezeDump = (): void => {
    // eslint-disable-next-line no-console
    console.log('[freeze-probe] 长任务/错误摘要+时间线:', JSON.stringify({ summary: summarizeTasks(tasks), timeline: tasks }));
  };
}
