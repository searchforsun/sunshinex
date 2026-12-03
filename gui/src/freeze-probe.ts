/**
 * 冻结探针(2026-11-30 产物卡死排查):localStorage 'sunshinex.freeze-probe'='1' 开启——
 * PerformanceObserver 记录全部长任务(>50ms)时长+起始时刻;window 错误/rejection 直捕。
 * 冻结复现后控制台 `window.__freezeDump()` 导出:长任务时间线直接区分「持续小任务流」
 * (每秒成百小任务=循环风暴)与「单个巨任务」(毫秒级万数=同步巨量渲染/解析)。
 * 关闭时仅一次惰性读,零常驻成本。
 */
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
    console.log('[freeze-probe] 长任务/错误时间线:', JSON.stringify(tasks));
  };
}
