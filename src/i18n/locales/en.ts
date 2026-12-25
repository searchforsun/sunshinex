import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';

const en = {
  'common.action.cancel': 'Cancel',
  'common.action.close': 'Close',
  'common.action.save': 'Save',
  'common.field.name': 'Name',
  'common.status.loading': 'Loading…',
  'error.channel.duplicate': 'A channel named "{name}" already exists. Edit the existing channel or choose another name.',
  'notice.chat.cleared': {
    one: 'Cleared {count} queued message',
    other: 'Cleared {count} queued messages',
  },
  'settings.agent.crossSessionMemory': {
    text: 'Cross-session memory',
    description: "Keeps this role's own memory across conversations.",
  },
  'settings.agent.isolatedWorkspace': {
    text: 'Isolated workspace',
    description: 'Runs this role in a separate Git worktree.',
  },
} satisfies MessageTable<MessageKey>;

export default en;
