import { defineMessages } from '../define';

/** ExternalAgentsPane（外置智能体设置页）域文案（agent.external.* 子族，agent 命名空间）。
 *  值从被迁源逐字搬运（P4b 批 2）；version/detail 为调用方拼好的后缀段（缺省传空串）。 */
export const agentExternalMessages = defineMessages({
  'agent.external.action.addEnv': {
    params: {},
    surface: 'label',
    context: 'External agents dialog button that appends an environment variable row',
  },
  'agent.external.aria.add': {
    params: { name: 'string' },
    surface: 'label',
    context: 'External agents quick-add row accessible name and tooltip for adding the preset {name}',
  },
  'agent.external.aria.addCustom': {
    params: {},
    surface: 'label',
    context: 'External agents quick-add row accessible name for opening the custom full-field dialog',
  },
  'agent.external.aria.test': {
    params: { name: 'string' },
    surface: 'label',
    context: 'External agents card accessible name for running the install probe on {name}',
  },
  'agent.external.error.presetOrCommandRequired': {
    params: {},
    surface: 'error',
    context: 'External agents dialog validation error when neither a preset nor a command is given',
  },
  'agent.external.field.approval': {
    params: {},
    surface: 'label',
    context: 'External agents dialog label and accessible name for the approval policy select',
  },
  'agent.external.field.args': {
    params: {},
    surface: 'label',
    context: 'External agents dialog label and accessible name for the one-argument-per-line textarea',
  },
  'agent.external.field.dialect': {
    params: {},
    surface: 'label',
    context: 'External agents dialog label and accessible name for the output dialect select (custom entries only)',
  },
  'agent.external.field.env': {
    params: {},
    surface: 'label',
    context: 'External agents dialog field label above the environment rows and remove-button fallback name',
  },
  'agent.external.field.envKey': {
    params: {},
    surface: 'label',
    context: 'External agents dialog environment row key input accessible name',
  },
  'agent.external.field.envValue': {
    params: {},
    surface: 'label',
    context: 'External agents dialog environment row value input accessible name',
  },
  'agent.external.hint.descriptionPlaceholder': {
    params: {},
    surface: 'label',
    context: 'External agents dialog placeholder for the one-line usage description',
  },
  'agent.external.hint.idFormat': {
    params: {},
    surface: 'error',
    context: 'External agents dialog validation error when a new id does not match the allowed pattern',
  },
  'agent.external.label.custom': {
    params: {},
    surface: 'label',
    context: 'External agents custom quick-add button label, tooltip and locked type select value',
  },
  'agent.external.modal.new': {
    params: {},
    surface: 'label',
    context: 'External agents dialog title when creating a custom agent',
  },
  'agent.external.probe.ok': {
    params: { name: 'string', version: 'string' },
    surface: 'notice',
    context: 'External agents probe success toast; {version} is the caller-built version suffix (empty when absent)',
  },
  'agent.external.probe.unavailable': {
    params: { detail: 'string', name: 'string', status: 'string' },
    surface: 'notice',
    context:
      'External agents probe failure toast; {status} is the daemon status code and {detail} the caller-built detail suffix (empty when absent)',
  },
  'agent.external.quickAdd': {
    params: {},
    surface: 'label',
    context: 'External agents quick-add row group accessible name',
  },
  'agent.external.search.placeholder': {
    params: {},
    surface: 'label',
    context: 'External agents pane search input placeholder',
  },
  'agent.external.status.empty': {
    params: {},
    surface: 'notice',
    context: 'External agents pane empty state when no agents are configured',
  },
  'agent.external.status.loading': {
    params: {},
    surface: 'notice',
    context: 'External agents pane empty state shown while the agent list is loading',
  },
  'agent.external.status.notProbed': {
    params: {},
    surface: 'label',
    context: 'External agents card status dot tooltip before the first probe',
  },
});
