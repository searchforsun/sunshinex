import { defineMessages } from '../define';

/** TUI 斜杠命令回执族（/compact）：daemon 英文规范串落档，TUI 恢复面/活动行按当前语言经
 *  renderNoticeText 渲染（sidecar 命中词库优先，无旁车落既有迷你表）。 */
export const tuiMessages = defineMessages({
  'tui.compact.done': {
    params: { before: 'number', after: 'number' },
    surface: 'tui',
    context: '/compact receipt after a successful context compaction; before/after are the context watermark token counts before and after compaction',
  },
  'tui.compact.failed': {
    params: { text: 'string' },
    surface: 'tui',
    context: '/compact receipt when context compaction failed; text is the failure reason passed through verbatim',
  },
  'tui.compact.running': {
    params: {},
    surface: 'tui',
    context: 'Running-state line shown in the static transcript while a /compact context compaction is in progress',
  },
});
