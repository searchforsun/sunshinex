import type { PromoteGate } from '../types';

/** 插入转后台让路观察（spawn 竞态与 task_wait 等场景共用）：订阅 gate，pending 首次成真即 resolve；
 *  dispose 只为撤订（未触发时静默放弃，已触发无操作）——防一次性工具调用遗留监听 */
export interface PromoteWatch {
  readonly fired: Promise<void>;
  dispose(): void;
}

export function watchPromote(gate: PromoteGate | undefined): PromoteWatch {
  if (gate === undefined) return { fired: new Promise<void>(() => {}), dispose: () => {} };
  let done = false;
  let unsub: (() => void) | undefined;
  let resolveFired: (() => void) | undefined;
  const fired = new Promise<void>((resolve) => {
    resolveFired = resolve;
  });
  const cleanup = (): void => {
    if (unsub === undefined) return;
    const u = unsub;
    unsub = undefined;
    u();
  };
  const check = (): void => {
    if (done || !gate.pending()) return;
    done = true;
    cleanup();
    resolveFired?.();
  };
  unsub = gate.subscribe(check);
  check(); // 订阅前已 pending 的窗口单点收口（订阅后仍再查一次）
  return {
    fired,
    dispose: () => {
      if (done) return;
      done = true;
      cleanup();
    },
  };
}
