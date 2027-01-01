import { defineMessages } from '../define';

/** McpPane（MCP 服务器面板）域文案。值从被迁源逐字搬运（P4b 批 2）。 */
export const mcpMessages = defineMessages({
  'mcp.action.add': {
    params: {},
    surface: 'label',
    context: 'MCP pane toolbar button that opens the add-server dialog',
  },
  'mcp.action.addEnv': {
    params: {},
    surface: 'label',
    context: 'MCP dialog button that appends an environment variable row',
  },
  'mcp.aria.approve': {
    params: { name: 'string' },
    surface: 'label',
    context: 'MCP pane accessible name for approving the server {name}',
  },
  'mcp.aria.deny': {
    params: { name: 'string' },
    surface: 'label',
    context: 'MCP pane accessible name for denying the server {name}',
  },
  'mcp.aria.removeEnvRow': {
    params: { index: 'number' },
    surface: 'label',
    context: 'MCP dialog accessible name for removing environment variable row number {index} (1-based)',
  },
  'mcp.aria.tools': {
    params: { name: 'string' },
    surface: 'label',
    context: 'MCP card tools button accessible name; name is the server name',
  },
  'mcp.chip.disabledTools': {
    params: { count: 'number' },
    surface: 'label',
    context: 'MCP card chip showing how many tools are disabled for this server',
  },
  'mcp.error.commandRequired': {
    params: {},
    surface: 'error',
    context: 'MCP dialog validation error when a stdio server has no command',
  },
  'mcp.error.configNotObject': {
    params: {},
    surface: 'error',
    context: 'MCP dialog validation error when the parsed server config is not an object',
  },
  'mcp.error.expectedObject': {
    params: {},
    surface: 'error',
    context: 'MCP dialog validation error when the Source tab JSON is not a top-level object (value keeps literal braces)',
  },
  'mcp.error.invalidJson': {
    params: { message: 'string' },
    surface: 'error',
    context: 'MCP dialog validation error when the Source tab text fails to parse; {message} is the parser error',
  },
  'mcp.error.keyMismatch': {
    params: {},
    surface: 'error',
    context: 'MCP dialog validation error when the JSON entry key differs from the Name field',
  },
  'mcp.error.nameRequired': {
    params: {},
    surface: 'error',
    context: 'MCP dialog validation error when the server name is empty',
  },
  'mcp.error.seedMissingToggle': {
    params: {},
    surface: 'error',
    context: 'MCP per-tool toggle error when the raw file entry is missing; directs to the Source tab',
  },
  'mcp.error.seedUnavailable': {
    params: {},
    surface: 'error',
    context: 'MCP dialog degradation error when mcp.json has comments or invalid JSON so masked values cannot be seeded',
  },
  'mcp.error.singleEntry': {
    params: {},
    surface: 'error',
    context: 'MCP dialog validation error when the Source tab JSON holds more or less than one server entry',
  },
  'mcp.error.urlRequired': {
    params: {},
    surface: 'error',
    context: 'MCP dialog validation error when an http/sse server has no URL',
  },
  'mcp.field.argsOnePerLine': {
    params: {},
    surface: 'label',
    context: 'MCP dialog label and accessible name for the one-argument-per-line textarea',
  },
  'mcp.field.arguments': {
    params: {},
    surface: 'label',
    context: 'MCP card detail term for the server arguments',
  },
  'mcp.field.envKey': {
    params: {},
    surface: 'label',
    context: 'MCP dialog environment row key input accessible name',
  },
  'mcp.field.envKeyValue': {
    params: {},
    surface: 'label',
    context: 'MCP dialog field label above the environment key/value rows',
  },
  'mcp.field.envKeys': {
    params: {},
    surface: 'label',
    context: 'MCP card detail term for the masked environment variable key names',
  },
  'mcp.field.envValue': {
    params: {},
    surface: 'label',
    context: 'MCP dialog environment row value input accessible name',
  },
  'mcp.field.headerKeys': {
    params: {},
    surface: 'label',
    context: 'MCP card detail term for the masked header key names',
  },
  'mcp.field.serverJson': {
    params: {},
    surface: 'label',
    context: 'MCP dialog Source tab JSON editor accessible label',
  },
  'mcp.field.transport': {
    params: {},
    surface: 'label',
    context: 'MCP card detail term and dialog label for the transport select',
  },
  'mcp.hint.seedMissing': {
    params: {},
    surface: 'description',
    context: 'MCP dialog hint when the raw file entry is missing and the form starts from list-view fields',
  },
  'mcp.hint.togglesNextSession': {
    params: {},
    surface: 'description',
    context: 'MCP probe detail hint that per-tool toggles apply to the next session',
  },
  'mcp.modal.add': {
    params: {},
    surface: 'label',
    context: 'MCP dialog title when adding a server',
  },
  'mcp.pane.title': {
    params: {},
    surface: 'label',
    context: 'MCP pane heading',
  },
  'mcp.probe.connected': {
    params: {},
    surface: 'label',
    context: 'MCP card status dot tooltip and probe summary prefix when connected',
  },
  'mcp.probe.connectedTools': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'MCP probe detail summary line reporting the reachable tool count',
  },
  'mcp.probe.failed': {
    params: {},
    surface: 'label',
    context: 'MCP card status dot tooltip when the last probe failed',
  },
  'mcp.probe.probing': {
    params: {},
    surface: 'label',
    context: 'MCP card status dot tooltip while a probe is in flight',
  },
  'mcp.search.placeholder': {
    params: {},
    surface: 'label',
    context: 'MCP pane search input placeholder',
  },
  'mcp.status.denied': {
    params: {},
    surface: 'label',
    context: 'MCP card chip when the approval gate has denied the server',
  },
  'mcp.status.empty': {
    params: {},
    surface: 'notice',
    context: 'MCP pane empty state when no servers are registered',
  },
  'mcp.status.loading': {
    params: {},
    surface: 'notice',
    context: 'MCP pane empty state shown while the server list is loading',
  },
  'mcp.status.noMatches': {
    params: {},
    surface: 'notice',
    context:
      'Settings resource list empty state when the search filter matches nothing (registered at the MCP pane; external agents pane consumes the identical pair)',
  },
  'mcp.tab.config': {
    params: {},
    surface: 'label',
    context: 'MCP dialog tab label for the structured form view',
  },
  'mcp.tab.source': {
    params: {},
    surface: 'label',
    context: 'MCP dialog tab label for the raw JSON source view',
  },
  'mcp.tools.empty': {
    params: {},
    surface: 'notice',
    context: 'MCP tools dialog state when the connected server reports no tools',
  },
  'mcp.tools.label': {
    params: {},
    surface: 'label',
    context: 'MCP card tools button tooltip when no tools are disabled',
  },
  'mcp.tools.probing': {
    params: {},
    surface: 'notice',
    context: 'MCP tools dialog status line while the server probe is in flight',
  },
  'mcp.tools.tipDisabled': {
    params: { count: 'number' },
    surface: 'label',
    context: 'MCP card tools button tooltip reporting how many tools are disabled; count is the disabled tool count',
  },
  'mcp.tools.title': {
    params: { name: 'string' },
    surface: 'label',
    context: 'MCP tools dialog title naming the server; name is the server name',
  },
});
