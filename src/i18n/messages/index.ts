import type { MessageDefinitions } from '../types';
import { agentMessages } from './agent';
import { approvalMessages } from './approval';
import { commonMessages } from './common';
import { errorMessages } from './errors';
import { noticeMessages } from './notices';
import { settingsMessages } from './settings';
import { sunxMessages } from './sunx';
import { teamMessages } from './team';

export const MESSAGES = {
  ...agentMessages,
  ...approvalMessages,
  ...commonMessages,
  ...errorMessages,
  ...noticeMessages,
  ...settingsMessages,
  ...sunxMessages,
  ...teamMessages,
} as const satisfies MessageDefinitions;

export type MessageKey = keyof typeof MESSAGES;
