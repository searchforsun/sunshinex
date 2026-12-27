import type { MessageDefinitions } from '../types';
import { agentExternalMessages } from './agent-external';
import { agentMessages } from './agent';
import { approvalMessages } from './approval';
import { channelMessages } from './channel';
import { cliMessages } from './cli';
import { commonMessages } from './common';
import { errorMessages } from './errors';
import { exposeMessages } from './expose';
import { mcpMessages } from './mcp';
import { noticeMessages } from './notices';
import { pluginMessages } from './plugin';
import { projectOpsMessages } from './project-ops';
import { promptMessages } from './prompt';
import { providerMessages } from './provider';
import { remoteHostMessages } from './remote-host';
import { scheduleMessages } from './schedule';
import { settingsMessages } from './settings';
import { shellMessages } from './shell';
import { storageMessages } from './storage';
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
  ...exposeMessages,
  ...noticeMessages,
  ...pluginMessages,
  ...projectOpsMessages,
  ...promptMessages,
  ...providerMessages,
  ...remoteHostMessages,
  ...scheduleMessages,
  ...settingsMessages,
  ...shellMessages,
  ...storageMessages,
  ...sunxMessages,
  ...teamMessages,
  ...tuiMessages,
  ...voiceMessages,
} as const satisfies MessageDefinitions;

export type MessageKey = keyof typeof MESSAGES;
