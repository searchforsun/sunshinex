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
  'agent.external.warn.approval': {
    params: { label: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry approval value is outside the closed set; entry falls back to the default ask. label is the entry id, origin is the settings file tier',
  },
  'agent.external.warn.args': {
    params: { label: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry args is not an array of strings; value ignored and preset default kept. label is the entry id, origin is the settings file tier',
  },
  'agent.external.warn.commandNotString': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry command is not a non-empty string; value ignored and preset default kept',
  },
  'agent.external.warn.configNotObject': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry config is not an object; value ignored',
  },
  'agent.external.warn.configValueInvalid': {
    params: { id: 'string', key: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry config value is neither string nor boolean; value ignored. key is the config key',
  },
  'agent.external.warn.descriptionNotString': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry description is not a non-empty string; value ignored',
  },
  'agent.external.warn.dialect': {
    params: { label: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry dialect is outside the four-dialect closed set; value ignored and preset default kept. label is the entry id, origin is the settings file tier',
  },
  'agent.external.warn.duplicateId': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry id collides with an earlier entry; the first entry is kept and the duplicate dropped',
  },
  'agent.external.warn.enabledNotBoolean': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry enabled is not a boolean; falls back to default true',
  },
  'agent.external.warn.envNotObject': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry env is not an object; value ignored',
  },
  'agent.external.warn.envRefMissing': {
    params: { id: 'string', value: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry env $ENV: reference is not defined in the process environment; it expands to an empty string at spawn time. value is the raw reference expression',
  },
  'agent.external.warn.envValueNotString': {
    params: { id: 'string', key: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry env value is not a string; entry ignored. key is the env variable name',
  },
  'agent.external.warn.entryMissingId': {
    params: { origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry has no id field; entry skipped',
  },
  'agent.external.warn.entryNotObject': {
    params: { origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry is not an object; entry skipped',
  },
  'agent.external.warn.idLexical': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry id fails the id lexeme rule; entry skipped',
  },
  'agent.external.warn.loginHintNotString': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry loginHint is not a non-empty string; value ignored and preset default kept',
  },
  'agent.external.warn.missingCommand': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry has no command and no preset default; entry skipped',
  },
  'agent.external.warn.modeNotString': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry mode is not a non-empty string; value ignored',
  },
  'agent.external.warn.modelNotString': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry model is not a non-empty string; value ignored',
  },
  'agent.external.warn.notArray': {
    params: { origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents value is not an array; the whole key is ignored',
  },
  'agent.external.warn.unknownKey': {
    params: { id: 'string', key: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry carries a key outside the known key set; ignored. key is the unknown key name',
  },
  'agent.external.warn.unknownPreset': {
    params: { id: 'string', presetName: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry references a preset name not in the preset table; entry skipped',
  },
  'agent.external.warn.probeArgsNotStringArray': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry probeArgs is not an array of strings; value ignored',
  },
  'agent.external.warn.registryShape': {
    params: { id: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry registry is not an object with non-empty string id and version; value ignored',
  },
  'agent.external.warn.resumeArgs': {
    params: { label: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry resumeArgs is not an array of strings; value ignored and preset default kept. label is the entry id, origin is the settings file tier',
  },
  'agent.external.warn.transport': {
    params: { label: 'string', origin: 'string' },
    surface: 'notice',
    context: 'Settings validation warning: externalAgents entry transport is outside the cli/acp closed set; value ignored and preset default kept. label is the entry id, origin is the settings file tier',
  },
});
