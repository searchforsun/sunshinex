import { defineMessages } from '../define';

export const agentMessages = defineMessages({
  'agent.action.filterExecutors': {
    params: {},
    surface: 'label',
    context: 'Agents form executor dropdown filter input placeholder',
  },
  'agent.action.newAgent': {
    params: {},
    surface: 'label',
    context: 'Agents editor dialog title for creating a new agent',
  },
  'agent.action.searchAgents': {
    params: {},
    surface: 'label',
    context: 'Agents pane search input placeholder',
  },
  'agent.aria.delete': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Agents pane accessible name for deleting the agent named {name}',
  },
  'agent.aria.edit': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Agents pane accessible name for opening the agent named {name} for editing',
  },
  'agent.aria.enable': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Agents pane switch accessible name for enabling the agent named {name}',
  },
  'agent.executor.followMain': {
    params: {},
    surface: 'label',
    context: 'Subagent model control label for following the main conversation model (trigger text and menu leading choice)',
  },
  'agent.executor.title': {
    params: {},
    surface: 'label',
    context: 'Subagent model menu accessible name',
  },
  'agent.field.customAgents': {
    params: {},
    surface: 'label',
    context: 'Agents pane section header above the custom agent card list',
  },
  'agent.field.defaultModel': {
    params: {},
    surface: 'label',
    context: 'Agents form label for the default model of this role',
  },
  'agent.field.defaultReasoningLevel': {
    params: {},
    surface: 'label',
    context: 'Agents form label for the default reasoning level of this role',
  },
  'agent.field.executor': {
    params: {},
    surface: 'label',
    context: 'Agents form label for choosing the executor of this role',
  },
  'agent.field.executorDefault': {
    params: {},
    surface: 'label',
    context: 'Agents form executor dropdown option label for the default built-in agent',
  },
  'agent.field.id': {
    params: {},
    surface: 'label',
    context: 'Agents form label for the agent id (directory name)',
  },
  'agent.field.instructions': {
    params: {},
    surface: 'label',
    context: 'Agents form label for the instruction body of this role',
  },
  'agent.field.presetAgents': {
    params: {},
    surface: 'label',
    context: 'Agents form label for the preset agents selection',
  },
  'agent.hint.bodyLoadFailed': {
    params: { error: 'string' },
    surface: 'error',
    context: 'Agents form error banner when the full agent body fails to load and the preview fallback is kept',
  },
  'agent.hint.bodyTruncated': {
    params: { cap: 'number', id: 'string' },
    surface: 'error',
    context:
      'Agents form guard error when saving an unchanged body that may be preview-truncated; cap is the preview character cap and id the agent directory name',
  },
  'agent.hint.descriptionPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Agents form placeholder for the one-line description',
  },
  'agent.hint.executorDefault': {
    params: {},
    surface: 'description',
    context: 'Agents form executor dropdown option description for the default built-in agent',
  },
  'agent.hint.idFormat': {
    params: {},
    surface: 'error',
    context: 'Agents form validation error when the id does not match the allowed directory-name pattern',
  },
  'agent.hint.instructionsPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Agents form placeholder for the instruction body',
  },
  'agent.hint.nameRequired': {
    params: {},
    surface: 'error',
    context: 'Agents form validation error when the name is empty',
  },
  'agent.hint.switchToGlobalToEdit': {
    params: {},
    surface: 'label',
    context: 'Agents pane hint shown when a role is read-only until switched to Global scope',
  },
  'agent.scope.global': {
    params: {},
    surface: 'label',
    context: 'Agents scope selector option storing the role in the global registry',
  },
  'agent.scope.project': {
    params: {},
    surface: 'label',
    context: 'Agents scope selector option storing the role in the project registry',
  },
  'agent.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Agents pane empty state shown while the agent list is loading',
  },
  'agent.status.noCustom': {
    params: {},
    surface: 'notice',
    context: 'Agents pane empty state when the list has no custom agents',
  },
  'agent.status.noPresetMatch': {
    params: {},
    surface: 'notice',
    context: 'Agents pane empty state when no preset agent matches the search filter',
  },
  'agent.status.shadowedByProject': {
    params: {},
    surface: 'label',
    context: 'Agents pane status tag for a global role shadowed by a project role',
  },
});
