import type { MessageDefinitions } from '../types';
import { agentMessages } from './agent';
import { approvalMessages } from './approval';
import { cliMessages } from './cli';
import { commonMessages } from './common';
import { errorMessages } from './errors';
import { noticeMessages } from './notices';
import { settingsMessages } from './settings';
import { shellMessages } from './shell';
import { sunxMessages } from './sunx';
import { teamMessages } from './team';
import { tuiMessages } from './tui';

export const MESSAGES = {
  ...agentMessages,
  ...approvalMessages,
  ...cliMessages,
  ...commonMessages,
  ...errorMessages,
  ...noticeMessages,
  ...settingsMessages,
  ...shellMessages,
  ...sunxMessages,
  ...teamMessages,
  ...tuiMessages,
} as const satisfies MessageDefinitions;

export type MessageKey = keyof typeof MESSAGES;
