import { defineMessages } from '../define';

/**
 * 计划域（P4b 批12）：计划确认卡（gui/src/pages/chat/PlanCard）与计划页签
 * （gui/src/tabs/PlansTab）的用户可见文案。Cancel 复用 common.action.cancel,本域不重复登记。
 */
export const planMessages = defineMessages({
  'plan.action.openFile': {
    params: {},
    surface: 'label',
    context: 'Link that opens the plan markdown file, shared by the plan card head and the exit_plan expanded body',
  },
  'plan.card.title': {
    params: {},
    surface: 'label',
    context: 'Title of the plan approval pending card',
  },
  'plan.card.feedbackPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the plan card feedback textarea',
  },
  'plan.card.replan': {
    params: {},
    surface: 'button',
    context: 'Plan card button that re-plans with the feedback text',
  },
  'plan.card.implement': {
    params: {},
    surface: 'button',
    context: 'Plan card visible approve button text',
  },
  'plan.card.implAcceptEdits': {
    params: {},
    surface: 'label',
    context: 'Approve button tooltip and accessible name for landing on workspace edits',
  },
  'plan.card.implFullAccess': {
    params: {},
    surface: 'label',
    context: 'Approve button tooltip and accessible name for landing on full access',
  },
  'plan.tab.empty': {
    params: {},
    surface: 'notice',
    context: 'Empty title of the plans tab',
  },
  'plan.tab.emptyHint': {
    params: {},
    surface: 'description',
    context: 'Empty hint of the plans tab',
  },
  'plan.tab.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the plans tab when the search filter matches nothing',
  },
  'plan.tab.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and aria label of the plans tab search input',
  },
  'plan.tab.untitled': {
    params: {},
    surface: 'label',
    context: 'Fallback row label for a plan without a name',
  },
});
