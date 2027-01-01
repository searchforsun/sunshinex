import { defineMessages } from '../define';

/** ExternalAgentsPane（外置智能体设置页）域文案（agent.external.* 子族，agent 命名空间）。
 *  值从被迁源逐字搬运（P4b 批 2）；version/detail 为调用方拼好的后缀段（缺省传空串）。 */
export const agentExternalMessages = defineMessages({
  'acp.ask.decline': {
    params: {},
    surface: 'label',
    context: 'ACP external agent elicitation url-ask option label for declining the request',
  },
  'acp.ask.done': {
    params: {},
    surface: 'label',
    context: 'ACP external agent elicitation url-ask option label for completing the browser step',
  },
  'acp.ask.enterValue': {
    params: {},
    surface: 'label',
    context: 'ACP external agent elicitation text-ask option label for entering a custom value',
  },
  'acp.ask.no': {
    params: {},
    surface: 'label',
    context: 'ACP external agent elicitation boolean-ask option label for no',
  },
  'acp.ask.yes': {
    params: {},
    surface: 'label',
    context: 'ACP external agent elicitation boolean-ask option label for yes',
  },
  'agent.external.action.addConfig': {
    params: {},
    surface: 'label',
    context: 'External agents dialog button that appends a config key/value row',
  },
  'agent.external.action.addEnv': {
    params: {},
    surface: 'label',
    context: 'External agents dialog button that appends an environment variable row',
  },
  'agent.external.action.initialize': {
    params: {},
    surface: 'label',
    context: 'External agents card Initialize button label',
  },
  'agent.external.aria.initialize': {
    params: { name: 'string' },
    surface: 'label',
    context: 'External agents card Initialize button accessible name; name is the agent display name',
  },
  'agent.external.error.unknownPreset': {
    params: {},
    surface: 'error',
    context: 'External agents dialog validation error when the preset id is not in the bundled preset table',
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
  'agent.external.field.config': {
    params: {},
    surface: 'label',
    context: 'External agents dialog Config section label and fallback name in the config-row remove button',
  },
  'agent.external.field.configKey': {
    params: {},
    surface: 'label',
    context: 'External agents dialog config row key input accessible name',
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
  'agent.external.field.valueType': {
    params: {},
    surface: 'label',
    context: 'External agents dialog config row value type select accessible name',
  },
  'agent.external.hint.acpSessionDefault': {
    params: {},
    surface: 'description',
    context: 'External agents dialog hint under the model and mode fields marking them as ACP session defaults',
  },
  'agent.external.hint.acpSessionOptions': {
    params: {},
    surface: 'description',
    context: 'External agents dialog Config section hint',
  },
  'agent.external.hint.descriptionPlaceholder': {
    params: {},
    surface: 'label',
    context: 'External agents dialog placeholder for the one-line usage description',
  },
  'agent.external.hint.initialize': {
    params: {},
    surface: 'label',
    context: 'External agents card Initialize button tooltip',
  },
  'agent.external.initialize.ok': {
    params: {},
    surface: 'notice',
    context: 'External agents initialize success toast when the follow-up probe reports ok',
  },
  'agent.external.modal.configure': {
    params: { name: 'string' },
    surface: 'label',
    context: 'External agents dialog title when configuring a preset with no stored entry; name is the preset display name',
  },
  'agent.external.option.boolean': {
    params: {},
    surface: 'label',
    context: 'External agents dialog config value type select option for a boolean value',
  },
  'agent.external.option.text': {
    params: {},
    surface: 'label',
    context: 'External agents dialog config value type select option for a string value',
  },
  'agent.external.probe.ok': {
    params: { name: 'string', version: 'string' },
    surface: 'notice',
    context: 'External agents probe success toast; {version} is the caller-built version suffix (empty when absent)',
  },
  'agent.external.search.placeholder': {
    params: {},
    surface: 'label',
    context: 'External agents pane search input placeholder',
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
