import type { MessageDefinitions } from '../types';
import { agentExternalMessages } from './agent-external';
import { agentMessages } from './agent';
import { approvalMessages } from './approval';
import { channelMessages } from './channel';
import { cliMessages } from './cli';
import { commonMessages } from './common';
import { errorMessages } from './errors';
import { mcpMessages } from './mcp';
import { noticeMessages } from './notices';
import { providerMessages } from './provider';
import { settingsMessages } from './settings';
import { shellMessages } from './shell';
import { sunxMessages } from './sunx';
import { teamMessages } from './team';
import { tuiMessages } from './tui';
import { voiceMessages } from './voice';

export const MESSAGES = {
  ...agentMessages,
  ...agentExternalMessages,
  ...approvalMessages,
  ...channelMessages,
  ...mcpMessages,
  ...cliMessages,
  ...commonMessages,
  ...errorMessages,
  ...noticeMessages,
  ...providerMessages,
  ...settingsMessages,
  ...shellMessages,
  ...sunxMessages,
  ...teamMessages,
  ...tuiMessages,
  ...voiceMessages,
} as const satisfies MessageDefinitions;

export type MessageKey = keyof typeof MESSAGES;
