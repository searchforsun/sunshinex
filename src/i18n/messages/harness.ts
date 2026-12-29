import { defineMessages } from '../define';

/**
 * harness 引擎面域（P4c 批G）：src/harness/guardrail.ts describeGuardrailHit（loop/graph 双引擎
 * 共用的护栏终态文案单点）与 src/harness/reactor.ts 步事件兜底标。护栏文案消费面=两引擎终态
 * error/reply（TUI notice / CLI 结果 JSON）；步事件兜底标经 SessionEvent 'step' 旁路——显示面
 * 零写链（链行 observation 仍英文单语）。值逐字自源迁入。
 */
export const harnessMessages = defineMessages({
  'harness.run.budgetPaused': {
    params: { max: 'number', used: 'number' },
    surface: 'notice',
    context: 'Guardrail budget hit: the run pauses with the token usage against the cap; used is the tokens consumed, max is the token cap',
  },
  'harness.run.maxStepsExhausted': {
    params: { max: 'number' },
    surface: 'error',
    context: 'Guardrail max-steps hit: the iteration/step limit is exhausted; max is the configured limit',
  },
  'harness.run.noAction': {
    params: {},
    surface: 'tui',
    context: 'Reactor step-event action fallback label for a round that produced no tool calls',
  },
  'harness.run.timeout': {
    params: { ms: 'number' },
    surface: 'error',
    context: 'Guardrail deadline hit: the run timed out; ms is the configured timeout in milliseconds',
  },
});
