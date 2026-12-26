import { describe, expect, it } from 'vitest';
import {
  STREAM_PACE_CONFIG,
  createPacerState,
  effectiveTargetLatency,
  stepPacer,
} from './stream-pace';

describe('流式正文输出平滑器（对齐 smooth-stream-text pacing 核心）', () => {
  it('浮点游标逐帧累积：小 backlog 不会停摆，速率夹在 min/max 之间', () => {
    let state = createPacerState(0);
    // 仅 1 个字节待显示：rate 下限 12cps，16ms 帧推进 ~0.192 字符，小数必须保留
    state = stepPacer(state, { pending: 1, dtMs: 16, closed: false, msSinceLastInput: 0, msSinceClose: Infinity });
    expect(state.rate).toBeCloseTo(STREAM_PACE_CONFIG.minCharsPerSecond / 1000, 6);
    expect(state.exact).toBeGreaterThan(0);
    expect(state.exact).toBeLessThan(1);
    // 连续帧后累计跨过 1 字符（旧实现每帧截断 floor 会永远停在 0）
    for (let i = 0; i < 6; i += 1) {
      state = stepPacer(state, { pending: 1, dtMs: 16, closed: false, msSinceLastInput: 0, msSinceClose: Infinity });
    }
    expect(state.exact).toBeGreaterThanOrEqual(1);
    expect(state.rate).toBeLessThanOrEqual(STREAM_PACE_CONFIG.maxCharsPerSecond / 1000);
  });

  it('突发按目标延迟平滑排空，不整段倾泻；闭流 settle 衰减 target 并最终追平', () => {
    let state = createPacerState(0);
    const burst = 300;
    let pos = 0;
    let ticks = 0;
    while (pos < burst && ticks < 600) {
      state = stepPacer(state, {
        pending: burst - pos,
        dtMs: 16,
        closed: true,
        msSinceLastInput: 16 * ticks,
        msSinceClose: 16 * ticks,
      });
      pos = Math.floor(state.exact);
      ticks += 1;
      if (ticks === 1) {
        expect(pos).toBeGreaterThanOrEqual(0);
        expect(pos).toBeLessThan(burst / 4); // 首帧不会整段弹出
      }
    }
    expect(pos).toBe(burst);
    // settle 后目标延迟线性降到 0（强制追赶）
    expect(effectiveTargetLatency(true, STREAM_PACE_CONFIG.settleMs, 0)).toBe(0);
    expect(effectiveTargetLatency(false, 0, STREAM_PACE_CONFIG.idleGraceMs + STREAM_PACE_CONFIG.settleMs)).toBe(0);
    expect(effectiveTargetLatency(true, 0, 0)).toBe(STREAM_PACE_CONFIG.targetLatencyMs);
  });

  it('安全性：无积压时速率随目标→0 回落并保持最小速率下限；adaptMs 缓动不跳变', () => {
    let state = createPacerState(100);
    state = stepPacer(state, { pending: 0, dtMs: 16, closed: true, msSinceLastInput: 2000, msSinceClose: 1000 });
    // 调用方按 source.length 截顶；这里断言速率仍在 [min,max] 闭集内且不跳上限
    expect(state.rate).toBeGreaterThanOrEqual(STREAM_PACE_CONFIG.minCharsPerSecond / 1000);
    expect(state.rate).toBeLessThanOrEqual(STREAM_PACE_CONFIG.maxCharsPerSecond / 1000);
    const low = createPacerState(0);
    const gentle = stepPacer(low, { pending: 50, dtMs: 16, closed: false, msSinceLastInput: 0, msSinceClose: Infinity });
    expect(gentle.rate).toBeGreaterThan(low.rate); // 缓动而非跳变
    expect(gentle.rate).toBeLessThan(50 / (STREAM_PACE_CONFIG.targetLatencyMs / 1000));
  });
});
