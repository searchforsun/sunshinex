import { defineMessages } from '../define';

export const commonMessages = defineMessages({
  'common.action.cancel': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for dismissing a form or dialog',
  },
  'common.action.close': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for closing a dialog or panel',
  },
  'common.action.save': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for committing edits',
  },
  'common.field.name': {
    params: {},
    surface: 'label',
    context: 'Generic label for a name field',
  },
  'common.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Status shown while content is loading',
  },
});
