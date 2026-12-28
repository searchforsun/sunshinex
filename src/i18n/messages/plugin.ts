import { defineMessages } from '../define';

export const pluginMessages = defineMessages({
  'plugin.aria.toolToggles': {
    params: {},
    surface: 'label',
    context: 'Plugin config modal tools tab group accessible name for the default-exposed tool switches',
  },
  'plugin.chip.platformUnsupported': {
    params: {},
    surface: 'label',
    context: 'Plugin card subtitle suffix marking the plugin as unsupported on this platform',
  },
  'plugin.chip.tools': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Plugin card subtitle suffix counting the default-exposed tools',
  },
  'plugin.chip.version': {
    params: { version: 'string' },
    surface: 'label',
    context: 'Plugin card subtitle version tag rendered as v<version> in both languages',
  },
  'plugin.error.configNotObject': {
    params: {},
    surface: 'error',
    context: 'Plugin config modal error when the source JSON parses to a non-object value',
  },
  'plugin.error.invalidJson': {
    params: { message: 'string' },
    surface: 'error',
    context: 'Plugin config modal error when the source tab text is not valid JSON; message carries the parse error',
  },
  'plugin.error.invalidNumber': {
    params: { key: 'string', value: 'string' },
    surface: 'error',
    context: 'Plugin config modal error when a schema number field holds a non-numeric value',
  },
  'plugin.field.configJson': {
    params: {},
    surface: 'label',
    context: 'Plugin config modal source tab JSON editor label',
  },
  'plugin.label.useSystemBrowser': {
    params: {},
    surface: 'label',
    context: 'Browser plugin card switch label for driving browser automation in the system browser',
  },
  'plugin.modal.configure': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Plugin config modal title for configuring the plugin named {name}',
  },
  'plugin.placeholder.enterValue': {
    params: {},
    surface: 'label',
    context: 'Plugin config modal generic text input placeholder for schema string fields',
  },
  'plugin.search.placeholder': {
    params: {},
    surface: 'label',
    context: 'Plugins pane toolbar search input placeholder',
  },
  'plugin.state.platformUnsupported': {
    params: {},
    surface: 'label',
    context: 'Plugins pane tooltip and disabled-state reason for plugins unsupported on this platform',
  },
  'plugin.status.empty': {
    params: {},
    surface: 'notice',
    context: 'Plugins pane empty state when no plugins are loaded',
  },
  'plugin.status.loadWarnings': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Plugins pane footer collapsible summary counting plugin load warnings',
  },
  'plugin.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Plugins pane empty state shown while the plugin list is loading',
  },
  'plugin.tab.tools': {
    params: {},
    surface: 'label',
    context: 'Plugin config modal tab label for the exposed-tools switches (config/source tabs share the MCP tab keys by value)',
  },
  'plugin.desc.browserUse': {
    params: {},
    surface: 'description',
    context: 'Built-in browser-use plugin card description (localized display name for the bundled plugin whose manifest ships one language)',
  },
  'plugin.desc.computerUse': {
    params: {},
    surface: 'description',
    context: 'Built-in computer-use plugin card description (localized display name for the bundled plugin whose manifest ships one language)',
  },
  'plugin.desc.sunshinex': {
    params: {},
    surface: 'description',
    context: 'Built-in sunshinex plugin card description (localized display name for the bundled plugin whose manifest ships one language)',
  },
  'plugin.name.browserUse': {
    params: {},
    surface: 'label',
    context: 'Built-in browser-use plugin display name (localized in place of the single-language manifest name)',
  },
  'plugin.name.computerUse': {
    params: {},
    surface: 'label',
    context: 'Built-in computer-use plugin display name (localized in place of the single-language manifest name)',
  },
  'plugin.name.sunshinex': {
    params: {},
    surface: 'label',
    context: 'Built-in sunshinex plugin display name (localized in place of the single-language manifest name)',
  },
});
