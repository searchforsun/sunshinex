import { defineMessages } from '../define';

/**
 * loop 引擎终态回执域（P4c 批G）：src/loop/engine.ts 的 paused/failed 终态 error 字段。
 * 消费面=TUI /goal 终态 notice、CLI run-loop 结果 JSON——显示面零写链（链行与判据 prompt
 * 仍英文单语，不在本域）。值逐字自源迁入；receipts.i18n.test 为双语钉面锚。
 */
export const loopMessages = defineMessages({
  'loop.fail.noDetail': {
    params: {},
    surface: 'notice',
    context: 'Loop node failed receipt fallback when the node output carries no reply detail',
  },
  'loop.fail.nodeFailed': {
    params: { detail: 'string', node: 'string' },
    surface: 'error',
    context: 'Loop failed terminal receipt: a non-check node returned fail; node is the node id, detail is the node reply or the no-detail fallback',
  },
  'loop.terminal.interrupted': {
    params: {},
    surface: 'notice',
    context: 'Loop paused terminal receipt when the run signal aborted at a node boundary (Esc/Ctrl+C)',
  },
});
