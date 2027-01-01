import { defineMessages } from '../define';

/**
 * 提示词策略面（PromptsPane）词库：槽位标题/策略说明两族按 PROMPT_SLOTS 注册表 id 立键——
 * 槽位是闭集七员（harness/prompts/registry 单点）；title 键为槽位标题双语元数据的唯一来源，
 * 注册表经 entryTexts 成对读取（daemon wire 的 titleEn/titleZh 同源投影）；GUI 按 id 取键渲染，
 * 未知 id 回退 wire 英文标题（wire 层可判定回退）。
 */
export const promptMessages = defineMessages({
  'prompt.action.customizeInChat': {
    params: {},
    surface: 'button',
    context: 'Prompt policies pane toolbar button that exits to the chat composer pre-filled for in-chat customization',
  },
  'prompt.notice.restoreFailed': {
    params: {},
    surface: 'error',
    context: 'Prompt policies pane toast when restoring a slot to its built-in default failed',
  },
  'prompt.notice.restored': {
    params: {},
    surface: 'notice',
    context: 'Prompt policies pane toast after a slot override was deleted and the built-in default applies again',
  },
  'prompt.placeholder.body': {
    params: {},
    surface: 'label',
    context: 'Prompt policies editor textarea placeholder for the prompt policy text',
  },
  'prompt.search.placeholder': {
    params: {},
    surface: 'label',
    context: 'Prompt policies pane toolbar search input placeholder',
  },
  'prompt.slot.agent-team-guide.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the /agent-team recipe guide strategy (mirrors harness PROMPT_SLOTS registry verbatim; dev1 merge)',
  },
  'prompt.slot.scheduler-guide.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the /scheduler task recipe guide strategy (mirrors harness PROMPT_SLOTS registry verbatim; dev1 merge)',
  },
  'prompt.slot.swarm-guide.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the /swarm recipe guide strategy (mirrors harness PROMPT_SLOTS registry verbatim; dev1 merge)',
  },
  'prompt.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Prompt policies pane empty state shown while the slot list is loading',
  },
  'prompt.slot.compaction.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the compaction summary strategy (word-library source read by harness PROMPT_SLOTS registry via entryTexts)',
  },
  'prompt.slot.init-guide.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the /init writing norms strategy (word-library source read by harness PROMPT_SLOTS registry via entryTexts)',
  },
  'prompt.slot.learned-distill.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the skill distillation strategy (word-library source read by harness PROMPT_SLOTS registry via entryTexts)',
  },
  'prompt.slot.memory-consolidation.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the memory consolidation strategy (word-library source read by harness PROMPT_SLOTS registry via entryTexts)',
  },
  'prompt.slot.memory-extraction.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the memory extraction strategy (word-library source read by harness PROMPT_SLOTS registry via entryTexts)',
  },
  'prompt.slot.plan-doc.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the plan document structure strategy (word-library source read by harness PROMPT_SLOTS registry via entryTexts)',
  },
  'prompt.slot.sunx-strategy.title': {
    params: {},
    surface: 'label',
    context: 'Prompt slot title for the Sunx orchestration strategy (word-library source read by harness PROMPT_SLOTS registry via entryTexts)',
  },
  'prompt.strategy.agent-team-guide.description': {
    params: {},
    surface: 'description',
    context: 'Prompt policies pane one-line description for the agent-team-guide slot',
  },
  'prompt.strategy.compaction.description': {
    params: {},
    surface: 'description',
    context: 'Prompt slot one-line description for the compaction summary strategy',
  },
  'prompt.strategy.init-guide.description': {
    params: {},
    surface: 'description',
    context: 'Prompt slot one-line description for the /init writing norms strategy',
  },
  'prompt.strategy.learned-distill.description': {
    params: {},
    surface: 'description',
    context: 'Prompt slot one-line description for the skill distillation strategy',
  },
  'prompt.strategy.memory-consolidation.description': {
    params: {},
    surface: 'description',
    context: 'Prompt slot one-line description for the memory consolidation strategy',
  },
  'prompt.strategy.memory-extraction.description': {
    params: {},
    surface: 'description',
    context: 'Prompt slot one-line description for the memory extraction strategy',
  },
  'prompt.strategy.plan-doc.description': {
    params: {},
    surface: 'description',
    context: 'Prompt slot one-line description for the plan document structure strategy',
  },
  'prompt.strategy.scheduler-guide.description': {
    params: {},
    surface: 'description',
    context: 'Prompt policies pane one-line description for the scheduler-guide slot',
  },
  'prompt.strategy.sunx-strategy.description': {
    params: {},
    surface: 'description',
    context: 'Prompt slot one-line description for the Sunx orchestration strategy',
  },
  'prompt.strategy.swarm-guide.description': {
    params: {},
    surface: 'description',
    context: 'Prompt policies pane one-line description for the swarm-guide slot',
  },
});
