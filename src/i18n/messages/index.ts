import type { MessageDefinitions } from '../types';
import { agentExternalMessages } from './agent-external';
import { agentMessages } from './agent';
import { appMessages } from './app';
import { approvalMessages } from './approval';
import { artifactsMessages } from './artifacts';
import { channelMessages } from './channel';
import { commandMessages } from './commands';
import { chatMessages } from './chat';
import { catalogMessages } from './catalog';
import { cliMessages } from './cli';
import { composerMessages } from './composer';
import { commonMessages } from './common';
import { dirPickerMessages } from './dir-picker';
import { errorMessages } from './errors';
import { exposeMessages } from './expose';
import { filesMessages } from './files';
import { graphMessages } from './graph';
import { groupMessages } from './group';
import { harnessMessages } from './harness';
import { loopMessages } from './loop';
import { mcpMessages } from './mcp';
import { modelMessages } from './model';
import { noticeMessages } from './notices';
import { planMessages } from './plan';
import { pluginMessages } from './plugin';
import { projectOpsMessages } from './project-ops';
import { projectSelectMessages } from './project-select';
import { projectCreateMessages } from './project-create';
import { promptMessages } from './prompt';
import { providerMessages } from './provider';
import { remoteHostMessages } from './remote-host';
import { remoteMessages } from './remote';
import { scheduleMessages } from './schedule';
import { settingsMessages } from './settings';
import { shortcutMessages } from './shortcuts';
import { sidebarMessages } from './sidebar';
import { shellMessages } from './shell';
import { storageMessages } from './storage';
import { sunxMessages } from './sunx';
import { teamMessages } from './team';
import { tabsMessages } from './tabs';
import { toolMessages } from './tool';
import { tuiMessages } from './tui';
import { voiceMessages } from './voice';
import { welcomeMessages } from './welcome';
import { workspaceMessages } from './workspace';

export const MESSAGES = {
  ...agentMessages,
  ...agentExternalMessages,
  ...appMessages,
  ...approvalMessages,
  ...artifactsMessages,
  ...catalogMessages,
  ...channelMessages,
  ...chatMessages,
  ...commandMessages,
  ...composerMessages,
  ...mcpMessages,
  ...modelMessages,
  ...cliMessages,
  ...commonMessages,
  ...dirPickerMessages,
  ...errorMessages,
  ...exposeMessages,
  ...filesMessages,
  ...graphMessages,
  ...groupMessages,
  ...harnessMessages,
  ...loopMessages,
  ...noticeMessages,
  ...planMessages,
  ...pluginMessages,
  ...projectOpsMessages,
  ...projectSelectMessages,
  ...projectCreateMessages,
  ...promptMessages,
  ...providerMessages,
  ...remoteHostMessages,
  ...remoteMessages,
  ...scheduleMessages,
  ...settingsMessages,
  ...shortcutMessages,
  ...shellMessages,
  ...sidebarMessages,
  ...storageMessages,
  ...sunxMessages,
  ...teamMessages,
  ...tabsMessages,
  ...toolMessages,
  ...tuiMessages,
  ...voiceMessages,
  ...welcomeMessages,
  ...workspaceMessages,
} as const satisfies MessageDefinitions;

export type MessageKey = keyof typeof MESSAGES;
