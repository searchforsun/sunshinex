import { defineMessages } from '../define';

/** ProvidersPane（模型与提供方面板）域文案。值从被迁源逐字搬运（P4b 批 2）；
 *  status/status 段参数（status/error/win/vision 等）为调用方拼好的后缀段（缺省传空串），
 *  保逐字拼接输出字节不变。 */
export const providerMessages = defineMessages({
  'provider.action.addModel': {
    params: {},
    surface: 'label',
    context: 'Providers pane per-provider button that opens the add-model dialog',
  },
  'provider.action.addProvider': {
    params: {},
    surface: 'label',
    context: 'Providers pane toolbar button that opens the new-provider dialog',
  },
  'provider.aria.deleteModel': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Providers pane accessible name for deleting the model row {name}',
  },
  'provider.aria.editModel': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Providers pane accessible name for opening the model row {name} for editing',
  },
  'provider.aria.enableModel': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Providers pane switch accessible name for toggling the model row {name}',
  },
  'provider.aria.imageInput': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog checkbox accessible name for image input support',
  },
  'provider.aria.testModel': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Providers pane accessible name for running the live model test on row {name}',
  },
  'provider.aria.videoInput': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog checkbox accessible name for video input support',
  },
  'provider.capability.image': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog input-type checkbox label for image input',
  },
  'provider.capability.text': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog input-type checkbox label for text input (always on)',
  },
  'provider.capability.video': {
    params: {},
    surface: 'label',
    context: 'Providers model capability chip and input-type checkbox label for video input',
  },
  'provider.capability.vision': {
    params: {},
    surface: 'label',
    context: 'Providers model capability chip for image input support',
  },
  'provider.error.baseUrlRequired': {
    params: {},
    surface: 'error',
    context: 'Providers provider dialog validation error when the base URL is empty',
  },
  'provider.error.modelRequired': {
    params: {},
    surface: 'error',
    context: 'Providers model dialog validation error when the model id is empty',
  },
  'provider.error.nameRequired': {
    params: {},
    surface: 'error',
    context: 'Providers provider dialog validation error when the provider name is empty',
  },
  'provider.error.paramsInvalidJson': {
    params: {},
    surface: 'error',
    context: 'Providers model dialog validation error when the extra parameters text is not valid JSON',
  },
  'provider.error.paramsNotObject': {
    params: {},
    surface: 'error',
    context: 'Providers model dialog validation error when the extra parameters JSON is not an object',
  },
  'provider.error.positiveNumber': {
    params: { label: 'string' },
    surface: 'error',
    context: 'Providers model dialog validation error when a numeric field {label} is not a positive number',
  },
  'provider.error.providerNotFound': {
    params: {},
    surface: 'error',
    context: 'Providers model dialog error when the host provider entry is missing from the loaded list',
  },
  'provider.field.apiKey': {
    params: {},
    surface: 'label',
    context: 'Providers provider dialog label and accessible name for the API key input',
  },
  'provider.field.baseUrl': {
    params: {},
    surface: 'label',
    context: 'Providers provider dialog label and accessible name for the base URL input',
  },
  'provider.field.contextTokens': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog label and accessible name for the context window token input',
  },
  'provider.field.defaultEffort': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog label and accessible name for the default reasoning effort select',
  },
  'provider.field.defaultTier': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog label and accessible name for the default reasoning level select',
  },
  'provider.field.displayName': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog label and accessible name for the display name input',
  },
  'provider.field.inputTypes': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog group label above the supported input type checkboxes',
  },
  'provider.field.maxOutputTokens': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog label and accessible name for the max output tokens input',
  },
  'provider.field.modelId': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog label and accessible name for the model id input',
  },
  'provider.field.params': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog JSON editor accessible label for extra request parameters',
  },
  'provider.field.paramsJson': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog field label for the extra request parameters JSON editor',
  },
  'provider.hint.displayName': {
    params: {},
    surface: 'description',
    context: 'Providers model dialog hint under the display name field',
  },
  'provider.hint.modelId': {
    params: {},
    surface: 'description',
    context: 'Providers model dialog hint under the model id field',
  },
  'provider.label.deleteModel': {
    params: {},
    surface: 'label',
    context: 'Providers pane model row delete button tooltip',
  },
  'provider.label.editModel': {
    params: {},
    surface: 'label',
    context: 'Providers pane model row edit button tooltip',
  },
  'provider.label.testModel': {
    params: {},
    surface: 'label',
    context: 'Providers pane model row test button tooltip',
  },
  'provider.modal.newModel': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog title when adding a model',
  },
  'provider.modal.newProvider': {
    params: {},
    surface: 'label',
    context: 'Providers provider dialog title when adding a provider',
  },
  'provider.modelTest.ok': {
    params: { label: 'string', vision: 'string', win: 'string' },
    surface: 'notice',
    context:
      'Providers model test success toast; {label} is provider/model, {win} the context window suffix and {vision} the vision suffix (caller-built, empty when absent)',
  },
  'provider.modelTest.stageConfig': {
    params: {},
    surface: 'notice',
    context: 'Providers model test failure stage label when the model config is inconsistent',
  },
  'provider.modelTest.stageImage': {
    params: {},
    surface: 'notice',
    context: 'Providers model test failure stage label when the image input check fails',
  },
  'provider.modelTest.stageRequest': {
    params: {},
    surface: 'notice',
    context: 'Providers model test failure stage label when the chat request itself fails',
  },
  'provider.modelTest.visionOk': {
    params: {},
    surface: 'notice',
    context: 'Providers model test success suffix stating the image input check passed',
  },
  'provider.pane.title': {
    params: {},
    surface: 'label',
    context: 'Providers pane provider list section heading',
  },
  'provider.probe.failed': {
    params: { error: 'string', name: 'string', status: 'string' },
    surface: 'notice',
    context:
      'Providers connection probe failure toast; {status} and {error} are caller-built suffixes (HTTP status and error detail, empty when absent)',
  },
  'provider.probe.keyRejected': {
    params: { name: 'string', status: 'string' },
    surface: 'notice',
    context: 'Providers connection probe toast when the API key is rejected; {status} is the caller-built HTTP status suffix',
  },
  'provider.probe.ok': {
    params: { name: 'string' },
    surface: 'notice',
    context: 'Providers connection probe success toast without a model count',
  },
  'provider.probe.okModels': {
    params: { count: 'number', name: 'string' },
    surface: 'notice',
    context: 'Providers connection probe success toast reporting the reachable model count',
  },
  'provider.section.models': {
    params: {},
    surface: 'label',
    context: 'Providers card sub-section heading above the model row list',
  },
  'provider.status.empty': {
    params: {},
    surface: 'notice',
    context: 'Providers pane empty state when no providers are configured',
  },
  'provider.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Providers pane empty state shown while the provider list is loading',
  },
  'provider.status.noModels': {
    params: {},
    surface: 'notice',
    context: 'Providers card hint when a provider has no model rows yet',
  },
  'provider.tip.keyConfigured': {
    params: {},
    surface: 'label',
    context: 'Providers card key status dot tooltip when an API key is present',
  },
  'provider.tip.keyMissing': {
    params: {},
    surface: 'label',
    context: 'Providers card key status dot tooltip when no API key is configured',
  },
});
