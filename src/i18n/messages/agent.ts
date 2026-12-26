import { defineMessages } from '../define';

export const agentMessages = defineMessages({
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
  'agent.status.shadowedByProject': {
    params: {},
    surface: 'label',
    context: 'Agents pane status tag for a global role shadowed by a project role',
  },
});
