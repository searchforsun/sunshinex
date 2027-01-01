import { defineMessages } from '../define';

/** CLI 帮助与 flag 校验错误族：usage 块单键双语全文（--language 行以 {languages} 占位符参数化，
 *  注册表驱动——新增语言注册进 LOCALES 即自动更新该行，usageText 调用时求值）；
 *  flag 非法值 fail-fast 报错随附 help 指引（{keys} 为违规旗标原值逗号清单）。
 *  P4c 批D（providers/channels/sunx/skills-install）、批E（serve/settings-cli/remote-hosts/mcp/
 *  external-agents/plugins/teams/skills/prompts/kb-index 命令面）与批F（headless/dir-arg/selfcheck/
 *  rules/projects/voice-models/expose/agents/paths 命令面）同库：usage 块沿 cli.usage.text 先例
 *  单键全文，表头/ok 行/错误行走 cli.<命令>.<角色>；cli.common.* 收纳跨命令同值表头标签（同文去重）。
 *  cli.skills.noSkillsFound 的 {id} 为字面模式记号（提示用户任意技能 id 形态）——声明参数以满足
 *  占位符全集校验，调用点零参数渲染即原样显示。 */
export const cliMessages = defineMessages({
  'cli.error.invalidFlag': {
    params: { keys: 'string' },
    surface: 'cli',
    context: 'Fail-fast error thrown by assertValidFlagValues when a session flag has an invalid value; keys is the comma-joined list of offending flags with their raw values',
  },
  'cli.permissions.addOk': {
    params: { list: 'string', scope: 'string' },
    surface: 'cli',
    context: 'permissions add success receipt; list is the permission list name (deny/allow/additionalDirs/additionalHosts) and scope the effective settings scope (global/project) (zh wording differs per direction, hence two keys)',
  },
  'cli.permissions.removeOk': {
    params: { list: 'string', scope: 'string' },
    surface: 'cli',
    context: 'permissions remove success receipt; list is the permission list name (deny/allow/additionalDirs/additionalHosts) and scope the effective settings scope (global/project) (zh wording differs per direction, hence two keys)',
  },
  'cli.permissions.usage': {
    params: {},
    surface: 'cli',
    context: 'Full permissions CLI usage line printed to stderr on a usage error (human path)',
  },
  'cli.usage.text': {
    params: { languages: 'string' },
    surface: 'cli',
    context: 'Full CLI usage block printed by sunshinex help and on unrecognized bare words; languages is the pipe-joined list of registered UI languages shown on the --language flag line',
  },

  'cli.channels.usage': {
    params: {},
    surface: 'cli',
    context: 'Full channels CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.channels.addOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'channels add success receipt; id is the new channel id',
  },
  'cli.channels.updateOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'channels update success receipt; id is the updated channel id',
  },
  'cli.channels.removeOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'channels remove success receipt; id is the removed channel id',
  },
  'cli.channels.testPassed': {
    params: {},
    surface: 'cli',
    context: 'channels test <id> success line; the caller appends the botId suffix when present',
  },
  'cli.channels.testFailed': {
    params: {},
    surface: 'cli',
    context: 'channels test <id> failure line; the caller appends the ": <error>" suffix when present',
  },
  'cli.channels.permCheckFailed': {
    params: {},
    surface: 'cli',
    context: 'channels permissions <id> failure line; the caller appends the ": <error>" suffix when present',
  },
  'cli.channels.noPermRows': {
    params: {},
    surface: 'cli',
    context: 'channels permissions <id> output when the daemon returned zero permission rows',
  },
  'cli.channels.labelHead': {
    params: {},
    surface: 'cli',
    context: 'channels permissions table head: label column',
  },
  'cli.channels.verificationUrl': {
    params: {},
    surface: 'cli',
    context: 'quick-create begin line label printed before the verification URL value',
  },
  'cli.channels.userCode': {
    params: {},
    surface: 'cli',
    context: 'quick-create begin line label printed before the user code value',
  },
  'cli.channels.deviceCode': {
    params: {},
    surface: 'cli',
    context: 'quick-create begin line label printed before the device code value',
  },
  'cli.channels.quickCreateOk': {
    params: { id: 'string', appId: 'string' },
    surface: 'cli',
    context: 'quick-create finish success receipt; id is the created channel id, appId the Feishu app id',
  },
  'cli.channels.connectionTest': {
    params: {},
    surface: 'cli',
    context: 'quick-create finish line label printed before the connection test verdict',
  },
  'cli.channels.passed': {
    params: {},
    surface: 'cli',
    context: 'quick-create finish connection test verdict when the probe succeeded',
  },
  'cli.channels.failed': {
    params: {},
    surface: 'cli',
    context: 'quick-create finish connection test verdict when the probe failed; the caller appends the ": <error>" suffix',
  },

  'cli.common.name': {
    params: {},
    surface: 'cli',
    context: 'CLI table head / line label "name" shared across command families (channels list table and quick-create receipt, sunx groups and templates tables, projects list table)',
  },

  'cli.providers.usage': {
    params: {},
    surface: 'cli',
    context: 'Full providers CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.providers.keyHead': {
    params: {},
    surface: 'cli',
    context: 'providers list table head: apiKey presence column',
  },
  'cli.providers.addOk': {
    params: { name: 'string', scope: 'string', file: 'string' },
    surface: 'cli',
    context: 'providers add success receipt; file is the settings file path the write landed in, scope the effective scope',
  },
  'cli.providers.setOk': {
    params: { name: 'string', scope: 'string', file: 'string' },
    surface: 'cli',
    context: 'providers set success receipt; file is the settings file path the write landed in, scope the effective scope',
  },
  'cli.providers.removeOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'providers remove success receipt',
  },
  'cli.providers.keyNeedsTty': {
    params: {},
    surface: 'cli',
    context: 'providers key rejection detail when stdin is not an interactive terminal',
  },
  'cli.providers.errorLine': {
    params: { detail: 'string' },
    surface: 'cli',
    context: 'providers key stderr error line; detail is the pre-rendered reason string',
  },
  'cli.providers.notFound': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'providers key/test stderr error line when the provider entry does not exist',
  },
  'cli.providers.apiKeyPrompt': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'providers key hidden-input prompt; the en value keeps its trailing space so the cursor stays on the prompt line',
  },
  'cli.providers.aborted': {
    params: {},
    surface: 'cli',
    context: 'providers key stderr line when the hidden input was aborted (Ctrl+C); nothing was written',
  },
  'cli.providers.emptyInput': {
    params: {},
    surface: 'cli',
    context: 'providers key stderr line when the hidden input was empty; nothing was written',
  },
  'cli.providers.keyStored': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'providers key success receipt; the key value itself is never printed',
  },
  'cli.providers.httpError': {
    params: { status: 'string', baseUrl: 'string' },
    surface: 'cli',
    context: 'providers test stderr error line for a non-2xx probe; status is rendered via String() to keep non-numeric states verbatim, baseUrl already has trailing slashes stripped by the caller',
  },
  'cli.providers.testOk': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'providers test success first line; the model count line follows',
  },
  'cli.providers.modelsCount': {
    params: { count: 'string' },
    surface: 'cli',
    context: 'providers test second line; count is the number of models or the literal word unknown',
  },
  'cli.providers.modelAddOk': {
    params: { provider: 'string', model: 'string', scope: 'string' },
    surface: 'cli',
    context: 'providers model add success receipt',
  },
  'cli.providers.modelRemoveOk': {
    params: { provider: 'string', model: 'string', scope: 'string' },
    surface: 'cli',
    context: 'providers model remove success receipt',
  },
  'cli.providers.modelMoveOkUp': {
    params: { provider: 'string', model: 'string', scope: 'string' },
    surface: 'cli',
    context: 'providers model move success receipt for direction=up (zh wording differs per direction, hence two keys)',
  },
  'cli.providers.modelMoveOkDown': {
    params: { provider: 'string', model: 'string', scope: 'string' },
    surface: 'cli',
    context: 'providers model move success receipt for direction=down (zh wording differs per direction, hence two keys)',
  },
  'cli.providers.modelTestOk': {
    params: { provider: 'string', model: 'string' },
    surface: 'cli',
    context: 'providers model test success first line; contextWindow/image lines follow',
  },

  'cli.skills.installUsage': {
    params: {},
    surface: 'cli',
    context: 'skills install usage line emitted when the first positional argument is not install',
  },
  'cli.skills.missingSource': {
    params: {},
    surface: 'cli',
    context: 'skills install rejection when no source argument was given',
  },
  'cli.skills.sourceNotFound': {
    params: { sourceRoot: 'string' },
    surface: 'cli',
    context: 'skills install rejection when the local source directory does not exist; sourceRoot is the resolved absolute path',
  },
  'cli.skills.noSkillsFound': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'skills install rejection when no skill directories were located; {id} is a literal pattern token (any skill id) — render with no params so it stays verbatim',
  },
  'cli.skills.pluginNoSkills': {
    params: {},
    surface: 'cli',
    context: 'skills install JSON-envelope rejection when the installed plugin exposes zero skills',
  },
  'cli.skills.noInstallable': {
    params: {},
    surface: 'cli',
    context: 'skills install JSON-envelope rejection when no installable skill directories were found in the source',
  },
  'cli.skills.cloning': {
    params: { url: 'string' },
    surface: 'cli',
    context: 'skills install progress line before the git clone starts (human path only)',
  },
  'cli.skills.pluginInstalled': {
    params: { name: 'string', dir: 'string' },
    surface: 'cli',
    context: 'skills install plugin-mode success line; dir is the plugin directory under ~/.sunshinex/plugins',
  },
  'cli.skills.pluginSkillsList': {
    params: { count: 'number', list: 'string', name: 'string' },
    surface: 'cli',
    context: 'skills install plugin-mode line listing the installed plugin skills and how to use them; count is the skill count, list the prejoined skill ids (join separator is language-specific), name the plugin id used as the /<plugin-id>:<skill-id> prefix',
  },
  'cli.skills.layoutTarget': {
    params: { layout: 'string', target: 'string' },
    surface: 'cli',
    context: 'skills install single-skill progress line; layout is the located layout kind, target the global skills root',
  },
  'cli.skills.installed': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'skills install per-skill line for each installed skill id',
  },
  'cli.skills.skipped': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'skills install per-skill line for each skipped (already present) skill id',
  },
  'cli.skills.done': {
    params: { installed: 'number', skipped: 'number' },
    surface: 'cli',
    context: 'skills install summary line; installed/skipped are the respective counts',
  },
  'cli.skills.invalidPluginId': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'plugin name resolution rejection: resolved id fails the kebab-case skill-id grammar',
  },
  'cli.skills.reservedPluginId': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'plugin name resolution rejection: the id collides with the built-in sunshinex plugin',
  },
  'cli.skills.pluginConflict': {
    params: { target: 'string' },
    surface: 'cli',
    context: 'plugin install rejection when the target directory exists and --force was not given; target is the plugin directory path',
  },
  'cli.skills.builtinPlugin': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'plugin remove rejection when the requested name is the built-in sunshinex plugin',
  },
  'cli.skills.invalidPluginIdShort': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'plugin remove rejection when the requested name fails the kebab-case skill-id grammar',
  },
  'cli.skills.pluginNotFound': {
    params: { target: 'string' },
    surface: 'cli',
    context: 'plugin remove rejection when no plugin directory exists under that name; target is the plugin directory path',
  },
  'cli.skills.removeNoManifest': {
    params: { target: 'string' },
    surface: 'cli',
    context: 'plugin remove rejection when the target directory has no plugin.json (not a sunshinex plugin)',
  },
  'cli.skills.removeIdMismatch': {
    params: { manifestId: 'string', name: 'string' },
    surface: 'cli',
    context: 'plugin remove rejection when plugin.json id does not match the requested plugin name',
  },
  'cli.skills.cloneFailed': {
    params: { message: 'string' },
    surface: 'cli',
    context: 'git clone rejection when the spawn itself errored; message is the spawn error message',
  },
  'cli.skills.cloneFailedExit': {
    params: { status: 'string', detail: 'string' },
    surface: 'cli',
    context: 'git clone rejection on non-zero exit; status is rendered via String() to keep null (signal kill) verbatim, detail the last stderr lines',
  },

  'cli.sunx.usage': {
    params: {},
    surface: 'cli',
    context: 'Full sunx CLI usage block; the en channel value doubles as the stable --json INVALID_ARG envelope text (single English source)',
  },
  'cli.sunx.titleHead': {
    params: {},
    surface: 'cli',
    context: 'sunx list table head: title column',
  },
  'cli.sunx.updatedHead': {
    params: {},
    surface: 'cli',
    context: 'sunx list table head: updatedAt column',
  },
  'cli.sunx.membersHead': {
    params: {},
    surface: 'cli',
    context: 'sunx groups list table head: member count column',
  },
  'cli.sunx.defaultHead': {
    params: {},
    surface: 'cli',
    context: 'sunx groups list table head: default-group marker column',
  },
  'cli.sunx.groupCreated': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'sunx groups create success receipt',
  },
  'cli.sunx.groupRenamed': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'sunx groups rename success receipt',
  },
  'cli.sunx.showTitle': {
    params: { title: 'string' },
    surface: 'cli',
    context: 'sunx show first line: session title heading',
  },
  'cli.sunx.modeLabel': {
    params: {},
    surface: 'cli',
    context: 'sunx show line label before the permission mode value',
  },
  'cli.sunx.modelLabel': {
    params: {},
    surface: 'cli',
    context: 'sunx show line label before the model value',
  },
  'cli.sunx.effortLabel': {
    params: {},
    surface: 'cli',
    context: 'sunx show line label before the reasoning effort value',
  },
  'cli.sunx.charterLabel': {
    params: {},
    surface: 'cli',
    context: 'sunx show line label before the charter body (rendered on the next line)',
  },
  'cli.sunx.createdOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'sunx create success receipt first part; model/effort/mode overrides are appended by the caller as key=value parts',
  },
  'cli.sunx.updatedOk': {
    params: { id: 'string', list: 'string' },
    surface: 'cli',
    context: 'sunx update success receipt; id is the live session id and list the prejoined applied step names (join separator is language-specific)',
  },

  'cli.common.enabled': {
    params: {},
    surface: 'cli',
    context: 'CLI table head "enabled" shared across command families (remote-hosts/mcp/external-agents/plugins/teams/voice-models/agents list tables)',
  },
  'cli.common.shadowed': {
    params: {},
    surface: 'cli',
    context: 'CLI table head "shadowed" shared across command families (mcp/teams/agents list tables)',
  },
  'cli.common.source': {
    params: {},
    surface: 'cli',
    context: 'CLI table head "source" shared across command families (plugins and skills list tables)',
  },

  'cli.serve.invalidPort': {
    params: { port: 'string' },
    surface: 'cli',
    context: 'serve fail-fast stderr error when --port is not a digits-only string or out of range; port is rendered via String() to keep the raw flag value verbatim',
  },
  'cli.serve.openToken': {
    params: { url: 'string', token: 'string' },
    surface: 'cli',
    context: 'serve browser entry hint when static GUI is mounted and a token was issued; url is the loopback listen URL, token the bearer token',
  },
  'cli.serve.openLocal': {
    params: { url: 'string' },
    surface: 'cli',
    context: 'serve browser entry hint when static GUI is mounted without auth; url is the loopback listen URL',
  },
  'cli.serve.staticRoot': {
    params: { root: 'string' },
    surface: 'cli',
    context: 'serve static-root line when the GUI assets are built and mounted; root is the resolved static root directory',
  },
  'cli.serve.staticRootNotBuilt': {
    params: { root: 'string' },
    surface: 'cli',
    context: 'serve static-root line when GUI assets are not built (API-only mode); root is the resolved static root directory',
  },
  'cli.serve.invalidRoot': {
    params: { root: 'string', reason: 'string' },
    surface: 'cli',
    context: 'serve fail-fast stderr error when the --root preselected directory is invalid; reason is the daemon creation error message',
  },
  'cli.serve.activeSession': {
    params: { session: 'string', root: 'string' },
    surface: 'cli',
    context: 'serve receipt when a session was preselected and activated; session is the session id, root the resolved workspace directory',
  },
  'cli.serve.noPreselect': {
    params: {},
    surface: 'cli',
    context: 'serve line when no root was preselected (empty-registry startup; sessions are created via the GUI home or POST /session/new)',
  },

  'cli.settings.usage': {
    params: {},
    surface: 'cli',
    context: 'Full settings CLI usage line printed to stderr on a usage error (human path)',
  },
  'cli.settings.unknownKey': {
    params: { key: 'string' },
    surface: 'cli',
    context: 'settings get/set rejection when the key is not a registered semantic key',
  },
  'cli.settings.commentsUnsupported': {
    params: {},
    surface: 'cli',
    context: 'settings set rejection when the settings file contains comments in a layout the surgical writer does not support (manual edit required, no disk side effect)',
  },
  'cli.settings.invalidJson': {
    params: { file: 'string', reason: 'string' },
    surface: 'cli',
    context: 'settings set rejection when the settings file is not valid JSON; reason is the parse error detail (may be empty)',
  },
  'cli.settings.rootNotObject': {
    params: { file: 'string' },
    surface: 'cli',
    context: 'settings set rejection when the settings file root is not a JSON object',
  },
  'cli.settings.unsupportedVersion': {
    params: { version: 'string', file: 'string' },
    surface: 'cli',
    context: 'settings set rejection when the settings file version is unsupported (only version 1 is accepted); version is the raw version detail rendered via ?? \'\' (may be empty)',
  },
  'cli.settings.setOk': {
    params: { key: 'string', value: 'string', scope: 'string', file: 'string' },
    surface: 'cli',
    context: 'settings set success receipt; file is the settings file path the write landed in, scope the effective scope',
  },

  'cli.i18n.ambiguousLabels': {
    params: { list: 'string' },
    surface: 'cli',
    context: 'i18n --labels query error line for labels that matched divergent catalog texts; list is the prejoined ambiguous label list (join separator is language-specific)',
  },
  'cli.i18n.unknownKeys': {
    params: { list: 'string' },
    surface: 'cli',
    context: 'i18n --keys query error line for requested keys missing from the catalog; list is the prejoined missing key list (join separator is language-specific)',
  },
  'cli.i18n.unknownLabels': {
    params: { list: 'string' },
    surface: 'cli',
    context: 'i18n --labels query error line for requested labels that resolved nowhere; list is the prejoined missing label list (join separator is language-specific)',
  },

  'cli.kbIndex.extraArgs': {
    params: { args: 'string' },
    surface: 'cli',
    context: 'kb-index warning when extra positional arguments beyond the target directory were given; args is the space-joined surplus list (language-neutral join)',
  },
  'cli.kbIndex.notConfigured': {
    params: { list: 'string' },
    surface: 'cli',
    context: 'kb-index failure when the embedding env is not configured; list is the prejoined missing env key list (join separator is language-specific), and the text points at MANUAL.md section 2',
  },
  'cli.kbIndex.notDirectory': {
    params: { dir: 'string' },
    surface: 'cli',
    context: 'kb-index rejection when the target path is not a directory',
  },
  'cli.kbIndex.built': {
    params: { chunks: 'number', backend: 'string', dataDir: 'string' },
    surface: 'cli',
    context: 'kb-index success receipt; chunks the indexed chunk count, backend the embedding backend id, dataDir the KB data directory',
  },

  'cli.remoteHosts.usage': {
    params: {},
    surface: 'cli',
    context: 'Full remote-hosts CLI usage block; the en channel value doubles as the stable --json INVALID_ARG envelope text (single English source)',
  },
  'cli.remoteHosts.empty': {
    params: {},
    surface: 'cli',
    context: 'remote-hosts list output when the daemon returned zero hosts',
  },
  'cli.remoteHosts.testPassed': {
    params: {},
    surface: 'cli',
    context: 'remote-hosts connection probe success verdict line',
  },
  'cli.remoteHosts.testFailed': {
    params: {},
    surface: 'cli',
    context: 'remote-hosts connection probe failure verdict line; the caller appends the ": <error>" suffix when present',
  },
  'cli.remoteHosts.addOk': {
    params: { name: 'string', id: 'string' },
    surface: 'cli',
    context: 'remote-hosts add success receipt; name/id are the sanitized host view fields',
  },
  'cli.remoteHosts.updateOk': {
    params: { name: 'string', id: 'string' },
    surface: 'cli',
    context: 'remote-hosts update success receipt; name is the sanitized host view name, id the updated host id',
  },
  'cli.remoteHosts.removeOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'remote-hosts remove success receipt',
  },

  'cli.mcp.usage': {
    params: {},
    surface: 'cli',
    context: 'Full mcp CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.mcp.endpointHead': {
    params: {},
    surface: 'cli',
    context: 'mcp list table head: endpoint column (url or command projection)',
  },
  'cli.mcp.addOk': {
    params: { name: 'string', scope: 'string', file: 'string' },
    surface: 'cli',
    context: 'mcp add success receipt; file is the mcp.json path the write landed in, scope the effective scope',
  },
  'cli.mcp.approveHint': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'mcp add stderr hint for project-scope entries (first load requires approval); diagnostic face, not the data pipeline',
  },
  'cli.mcp.removeOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'mcp remove success receipt',
  },
  'cli.mcp.enableOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'mcp enable success receipt (zh wording differs per direction, hence two keys)',
  },
  'cli.mcp.disableOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'mcp disable success receipt (zh wording differs per direction, hence two keys)',
  },
  'cli.mcp.approveOk': {
    params: { name: 'string', root: 'string' },
    surface: 'cli',
    context: 'mcp approve success receipt (zh wording differs per direction, hence two keys); root is the project root',
  },
  'cli.mcp.denyOk': {
    params: { name: 'string', root: 'string' },
    surface: 'cli',
    context: 'mcp deny success receipt (zh wording differs per direction, hence two keys); root is the project root',
  },
  'cli.mcp.testOk': {
    params: { name: 'string', count: 'number' },
    surface: 'cli',
    context: 'mcp test success line when the probed server lists no tools; count is the reported tool count',
  },
  'cli.mcp.testOkTools': {
    params: { name: 'string', count: 'number', list: 'string' },
    surface: 'cli',
    context: 'mcp test success line when the probed server lists tools; count is the reported tool count and list the prejoined tool names (join separator is language-specific)',
  },

  'cli.externalAgents.usage': {
    params: {},
    surface: 'cli',
    context: 'Full external-agents CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.externalAgents.addOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'external-agents add success receipt (zh wording differs per verb, hence two keys)',
  },
  'cli.externalAgents.updateOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'external-agents update success receipt (zh wording differs per verb, hence two keys)',
  },
  'cli.externalAgents.removeOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'external-agents remove success receipt',
  },
  'cli.externalAgents.enableOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'external-agents enable success receipt (zh wording differs per direction, hence two keys)',
  },
  'cli.externalAgents.disableOk': {
    params: { id: 'string' },
    surface: 'cli',
    context: 'external-agents disable success receipt (zh wording differs per direction, hence two keys)',
  },
  'cli.externalAgents.status': {
    params: {},
    surface: 'cli',
    context: 'external-agents test output line label before the probe status value',
  },
  'cli.externalAgents.version': {
    params: {},
    surface: 'cli',
    context: 'external-agents test output line label before the reported version value',
  },
  'cli.externalAgents.detail': {
    params: {},
    surface: 'cli',
    context: 'external-agents test output line label before the probe detail value',
  },

  'cli.plugins.usage': {
    params: {},
    surface: 'cli',
    context: 'Full plugins CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.plugins.platformHead': {
    params: {},
    surface: 'cli',
    context: 'plugins list table head: platform column',
  },
  'cli.plugins.warningsHead': {
    params: {},
    surface: 'cli',
    context: 'plugins list table head: warnings column',
  },
  'cli.plugins.validateOk': {
    params: { id: 'string', version: 'string', path: 'string' },
    surface: 'cli',
    context: 'plugins validate success line; path is the validated plugin directory',
  },
  'cli.plugins.installOk': {
    params: { id: 'string', version: 'string', dir: 'string' },
    surface: 'cli',
    context: 'plugins install success receipt; dir is the installed plugin directory',
  },
  'cli.plugins.enableOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'plugins enable success receipt (zh wording differs per direction, hence two keys)',
  },
  'cli.plugins.disableOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'plugins disable success receipt (zh wording differs per direction, hence two keys)',
  },

  'cli.teams.usage': {
    params: {},
    surface: 'cli',
    context: 'Full teams CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.teams.addOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'teams add success receipt',
  },
  'cli.teams.removeOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'teams remove success receipt',
  },
  'cli.teams.enableOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'teams enable success receipt (zh wording differs per direction, hence two keys)',
  },
  'cli.teams.disableOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'teams disable success receipt (zh wording differs per direction, hence two keys)',
  },

  'cli.prompts.usage': {
    params: {},
    surface: 'cli',
    context: 'Full prompts CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.prompts.titleHead': {
    params: {},
    surface: 'cli',
    context: 'prompts list table head: title column',
  },
  'cli.prompts.overridesHead': {
    params: {},
    surface: 'cli',
    context: 'prompts list table head: overrides column',
  },
  'cli.prompts.setOk': {
    params: { slot: 'string', scope: 'string', file: 'string' },
    surface: 'cli',
    context: 'prompts set success receipt; file is the prompts file path the write landed in, scope the effective scope',
  },
  'cli.prompts.deleteOk': {
    params: { slot: 'string', scope: 'string' },
    surface: 'cli',
    context: 'prompts delete success receipt',
  },

  'cli.skills.usage': {
    params: {},
    surface: 'cli',
    context: 'Full skills list/remove CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.skills.pluginHead': {
    params: {},
    surface: 'cli',
    context: 'skills list table head: plugin column (present only when plugin rows exist)',
  },
  'cli.skills.on': {
    params: {},
    surface: 'cli',
    context: 'skills list enabled cell when the plugin-provided skill is enabled',
  },
  'cli.skills.off': {
    params: {},
    surface: 'cli',
    context: 'skills list enabled cell when the plugin-provided skill is disabled',
  },
  'cli.skills.removeOk': {
    params: { name: 'string' },
    surface: 'cli',
    context: 'skills remove success receipt',
  },

  'cli.error.unrecognized': {
    params: {},
    surface: 'cli',
    context: 'Error printed when CLI dispatch cannot match a top-level command (headless runner and the dir-arg guard leaf)',
  },
  'cli.tui.unavailable': {
    params: {},
    surface: 'cli',
    context: 'Error printed when the tui command is invoked in a CLI bundle built without the interactive TUI entry',
  },
  'cli.dirArg.workdirPrecedence': {
    params: { dir: 'string' },
    surface: 'cli',
    context: 'Warning printed when a positional directory is ignored because --workdir takes precedence; dir is the ignored positional value',
  },

  'cli.selfcheck.mcp': {
    params: { servers: 'number', tools: 'number' },
    surface: 'cli',
    context: 'selfcheck MCP posture line; servers is the configured MCP server count, tools the registered mcp__-prefixed tool count',
  },
  'cli.selfcheck.kbReady': {
    params: { backend: 'string', embedding: 'string', chunks: 'number' },
    surface: 'cli',
    context: 'selfcheck knowledge line when the knowledge base assembled; backend the vector backend name, embedding the embedding model name, chunks the loaded index chunk count',
  },
  'cli.selfcheck.kbNotConfigured': {
    params: {},
    surface: 'cli',
    context: 'selfcheck knowledge line on machines without KB env (legal deterministic state); points at the shortest enable path',
  },

  'cli.rules.usage': {
    params: {},
    surface: 'cli',
    context: 'Full rules CLI usage block; consumed by the INVALID_ARG error envelope on both --json and human paths (pre-existing quirk kept verbatim)',
  },
  'cli.rules.notFound': {
    params: { file: 'string' },
    surface: 'cli',
    context: 'rules get stdout line when no global rules file exists; file is the global AGENTS.md path',
  },
  'cli.rules.setOk': {
    params: { file: 'string' },
    surface: 'cli',
    context: 'rules set success receipt; file is the global AGENTS.md path written',
  },

  'cli.projects.usage': {
    params: {},
    surface: 'cli',
    context: 'Full projects CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.projects.empty': {
    params: {},
    surface: 'cli',
    context: 'projects list stdout line when the daemon workspace registry has zero entries',
  },
  'cli.projects.sessionsHead': {
    params: {},
    surface: 'cli',
    context: 'projects list table head: sessions count column',
  },
  'cli.projects.addOk': {
    params: { name: 'string', root: 'string' },
    surface: 'cli',
    context: 'projects add success receipt; name the display name, root the registered root',
  },
  'cli.projects.renameOk': {
    params: { slug: 'string', name: 'string' },
    surface: 'cli',
    context: 'projects rename success receipt; slug the project slug, name the new display name',
  },
  'cli.projects.refs': {
    params: { slug: 'string', count: 'number', channels: 'number' },
    surface: 'cli',
    context: 'projects refs receipt; slug the project slug, count the referencing session count, channels the referencing channel count',
  },
  'cli.projects.deleteOk': {
    params: { slug: 'string' },
    surface: 'cli',
    context: 'projects delete success receipt; slug the deleted project slug',
  },

  'cli.voiceModels.usage': {
    params: {},
    surface: 'cli',
    context: 'Full voice-models CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.voiceModels.addOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'voice-models add success receipt; scope the effective scope',
  },
  'cli.voiceModels.updateOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'voice-models update success receipt; scope the effective scope',
  },
  'cli.voiceModels.removeOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'voice-models remove success receipt; scope the effective scope',
  },
  'cli.voiceModels.enableOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'voice-models enable success receipt; scope the effective scope',
  },
  'cli.voiceModels.disableOk': {
    params: { name: 'string', scope: 'string' },
    surface: 'cli',
    context: 'voice-models disable success receipt; scope the effective scope',
  },
  'cli.voiceModels.testOk': {
    params: {},
    surface: 'cli',
    context: 'voice-models test stdout line when the compatibility probe succeeded',
  },

  'cli.expose.usage': {
    params: {},
    surface: 'cli',
    context: 'Full expose CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.expose.statusLine': {
    params: { status: 'string' },
    surface: 'cli',
    context: 'expose human summary labeled line: tunnel status value from the daemon snapshot',
  },
  'cli.expose.urlLine': {
    params: { url: 'string' },
    surface: 'cli',
    context: 'expose human summary labeled line: tunnel URL, present only when the daemon reports one',
  },
  'cli.expose.errorLine': {
    params: { error: 'string' },
    surface: 'cli',
    context: 'expose human summary labeled line: tunnel error, present only when the daemon reports one',
  },
  'cli.expose.customDomainEnabled': {
    params: { host: 'string' },
    surface: 'cli',
    context: 'expose human summary line when the custom domain is present and enabled; host the custom domain',
  },
  'cli.expose.customDomainDisabled': {
    params: { host: 'string' },
    surface: 'cli',
    context: 'expose human summary line when the custom domain is present but disabled; host the custom domain',
  },
  'cli.expose.phoneConnectedYes': {
    params: {},
    surface: 'cli',
    context: 'expose human summary line when phone connectivity is reported and true',
  },
  'cli.expose.phoneConnectedNo': {
    params: {},
    surface: 'cli',
    context: 'expose human summary line when phone connectivity is reported and false',
  },

  'cli.agents.usage': {
    params: {},
    surface: 'cli',
    context: 'Full agents CLI usage block printed to stderr on a usage error (human path)',
  },
  'cli.agents.bodyFileError': {
    params: { file: 'string', detail: 'string' },
    surface: 'cli',
    context: 'agents add stderr error when --body-file cannot be read; detail the underlying fs error message',
  },
  'cli.agents.addOk': {
    params: { id: 'string', scope: 'string', dir: 'string' },
    surface: 'cli',
    context: 'agents add success receipt; dir the agents directory the write landed in',
  },
  'cli.agents.removeOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'agents remove success receipt; scope the effective scope',
  },
  'cli.agents.enableOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'agents enable success receipt; scope the effective scope',
  },
  'cli.agents.disableOk': {
    params: { id: 'string', scope: 'string' },
    surface: 'cli',
    context: 'agents disable success receipt; scope the effective scope',
  },

  'cli.paths.configDir': {
    params: {},
    surface: 'cli',
    context: 'paths output line label: user config directory',
  },
  'cli.paths.specDir': {
    params: {},
    surface: 'cli',
    context: 'paths output line label: spec staging directory',
  },
  'cli.paths.daemon': {
    params: {},
    surface: 'cli',
    context: 'paths output line label: daemon discovery row (value is daemon source/pid/port or none)',
  },
});
