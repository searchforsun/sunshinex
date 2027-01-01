import { defineMessages } from '../define';

export const commonMessages = defineMessages({
  'common.aria.testConnection': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Shared accessible name for a per-entry test-connection button in resource card lists (providers and MCP panes)',
  },
  'common.action.add': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for adding an entry to a list',
  },
  'common.action.back': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for going back one step',
  },
  'common.action.cancel': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for dismissing a form or dialog',
  },
  'common.action.clear': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for clearing content or a selection',
  },
  'common.action.close': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for closing a dialog or panel',
  },
  'common.action.confirm': {
    params: {},
    surface: 'button',
    context: 'Shared standalone confirm button label for dialogs (chat session rename dialog first; distinct from tabs.diff.confirmArm, a sentence fragment prefixed to an action label)',
  },
  'common.action.configure': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for opening configuration for an item',
  },
  'common.action.copy': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for copying content to the clipboard',
  },
  'common.action.create': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for creating a new item',
  },
  'common.action.createInChat': {
    params: {},
    surface: 'button',
    context: 'Shared settings-pane toolbar button that exits to the chat composer pre-filled for in-chat creation',
  },
  'common.action.delete': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for deleting an item',
  },
  'common.action.disable': {
    params: {},
    surface: 'button',
    context: 'Shared action button or switch label for turning a feature off',
  },
  'common.action.done': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for finishing a flow',
  },
  'common.action.edit': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for opening an item for editing',
  },
  'common.action.enable': {
    params: {},
    surface: 'button',
    context: 'Shared action button or switch label for turning a feature on',
  },
  'common.action.filter': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for filtering a list',
  },
  'common.action.gotIt': {
    params: {},
    surface: 'button',
    context: 'Shared acknowledgment button that dismisses a blocked/confirmation dialog without further action',
  },
  'common.action.addToTask': {
    params: {},
    surface: 'button',
    context: 'Shared selection-bar action quoting the selection as a reference chip into the current task',
  },
  'common.action.hide': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for hiding a section or item',
  },
  'common.action.moreActions': {
    params: {},
    surface: 'button',
    context: 'Shared tip/aria of a more (…) overflow menu button',
  },
  'common.action.new': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for starting a new item or session',
  },
  'common.action.next': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for advancing to the next step',
  },
  'common.action.open': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for opening an item',
  },
  'common.action.refresh': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for refreshing the current view',
  },
  'common.action.reload': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for re-reading content from disk',
  },
  'common.action.remove': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for removing an entry from a list',
  },
  'common.action.reset': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for resetting changes or a form',
  },
  'common.action.restoreDefault': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for restoring default values',
  },
  'common.action.retry': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for retrying a failed operation',
  },
  'common.action.save': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for committing edits',
  },
  'common.action.search': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for searching',
  },
  'common.action.send': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for sending a message',
  },
  'common.action.show': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for showing a hidden section or item',
  },
  'common.action.test': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for running a quick test',
  },
  'common.action.testConnection': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for testing an endpoint connection',
  },
  'common.action.uninstall': {
    params: {},
    surface: 'button',
    context: 'Shared action button label for uninstalling a plugin or package',
  },
  'common.field.all': {
    params: {},
    surface: 'label',
    context: 'Generic label for an all-items filter or selection',
  },
  'common.field.command': {
    params: {},
    surface: 'label',
    context: 'Generic label for a command field',
  },
  'common.field.defaultWorkspace': {
    params: {},
    surface: 'label',
    context: 'Label for the built-in default workspace shown in workspace pickers and channel workspace rows',
  },
  'common.field.description': {
    params: {},
    surface: 'label',
    context: 'Generic label for a description field',
  },
  'common.field.device': {
    params: {},
    surface: 'label',
    context: 'Generic label for the device a workspace or remote host runs on',
  },
  'common.field.group': {
    params: {},
    surface: 'label',
    context: 'Generic label for a group or team field',
  },
  'common.field.key': {
    params: {},
    surface: 'label',
    context: 'Generic label for a secret key or credential field',
  },
  'common.field.members': {
    params: {},
    surface: 'label',
    context: 'Generic label for a members list field',
  },
  'common.field.mode': {
    params: {},
    surface: 'label',
    context: 'Generic label for a mode selection field',
  },
  'common.field.model': {
    params: {},
    surface: 'label',
    context: 'Generic label for a model selection field',
  },
  'common.field.name': {
    params: {},
    surface: 'label',
    context: 'Generic label for a name field',
  },
  'common.field.none': {
    params: {},
    surface: 'label',
    context: 'Generic label for the absence of a selection',
  },
  'common.field.projectName': {
    params: {},
    surface: 'label',
    context: 'Generic label for a workspace project name field',
  },
  'common.field.source': {
    params: {},
    surface: 'label',
    context: 'Generic label for the origin of an item',
  },
  'common.field.status': {
    params: {},
    surface: 'label',
    context: 'Generic label for a status column or field',
  },
  'common.field.thisPc': {
    params: {},
    surface: 'label',
    context: 'Device label shown for the local machine in workspace/device pickers',
  },
  'common.field.type': {
    params: {},
    surface: 'label',
    context: 'Generic label for a type field',
  },
  'common.field.value': {
    params: {},
    surface: 'label',
    context: 'Generic label for a value field',
  },
  'common.field.version': {
    params: {},
    surface: 'label',
    context: 'Generic label for a version field',
  },
  'common.status.creating': {
    params: {},
    surface: 'button',
    context: 'Create button label while the create request is in flight',
  },
  'common.status.copied': {
    params: {},
    surface: 'label',
    context: 'Shared clipboard copy-success feedback label shown on copy buttons and toasts',
  },
  'common.status.default': {
    params: {},
    surface: 'label',
    context: 'Label marking an item as the default',
  },
  'common.status.disabled': {
    params: {},
    surface: 'label',
    context: 'Label showing a feature or item is disabled',
  },
  'common.status.enabled': {
    params: {},
    surface: 'label',
    context: 'Label showing a feature or item is enabled',
  },
  'common.status.idle': {
    params: {},
    surface: 'label',
    context: 'Label showing a session or task is idle',
  },
  'common.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Status shown while content is loading',
  },
  'common.status.noDataYet': {
    params: {},
    surface: 'notice',
    context: 'Notice shown when a panel has no data yet',
  },
  'common.status.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Notice shown when a list or search returns no entries',
  },
  'common.status.optional': {
    params: {},
    surface: 'label',
    context: 'Label marking a field as optional',
  },
  'common.status.queued': {
    params: {},
    surface: 'label',
    context: 'Label showing a message or task is queued',
  },
  'common.status.running': {
    params: {},
    surface: 'label',
    context: 'Label showing a session or task is running',
  },
  'common.status.saved': {
    params: {},
    surface: 'notice',
    context: 'Notice shown after changes have been saved',
  },
  'common.status.saving': {
    params: {},
    surface: 'button',
    context: 'Save button label while the save request is in flight',
  },
  'common.value.empty': {
    params: {},
    surface: 'error',
    context: 'Placeholder for an empty value inside daemon receipt text (e.g. blank stderr excerpt)',
  },
  'common.value.noOutput': {
    params: {},
    surface: 'error',
    context: 'Placeholder for a command that produced no output inside daemon receipt text',
  },
  'common.value.unknown': {
    params: {},
    surface: 'error',
    context: 'Placeholder for an undetectable value (e.g. unprobed kernel or machine) inside daemon receipt text',
  },
});
