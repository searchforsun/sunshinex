import { defineMessages } from '../define';

export const settingsMessages = defineMessages({
  'settings.agent.crossSessionMemory': {
    params: {},
    surface: 'label',
    context: "Agents form: switch label for keeping this role's own memory across conversations",
    needsDescription: true,
  },
  'settings.agent.isolatedWorkspace': {
    params: {},
    surface: 'label',
    context: 'Agents form: switch label for running this role in a separate Git worktree',
    needsDescription: true,
  },
});
