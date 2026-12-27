import { defineMessages } from '../define';

export const tuiMessages = defineMessages({
  'tui.status.ledger': {
    params: { runs: 'number', tokens: 'number', messages: 'number', todos: 'number' },
    surface: 'tui',
    context: '/status receipt line summarizing the run ledger (runs and total tokens) plus session message and todo counts',
  },
});
