import { defineMessages } from '../define';

/** CLI 帮助与 flag 校验错误族：usage 块单键双语全文（--language 行以 {languages} 占位符参数化，
 *  注册表驱动——新增语言注册进 LOCALES 即自动更新该行，usageText 调用时求值）；
 *  flag 非法值 fail-fast 报错随附 help 指引（{keys} 为违规旗标原值逗号清单）。
 *  P4c 批D（providers/channels/sunx/skills-install 命令面）同库：usage 块沿 cli.usage.text 先例单键全文，
 *  表头/ok 行/错误行走 cli.<命令>.<角色>；cli.common.* 收纳跨命令同值表头标签（同文去重）。
 *  cli.skills.noSkillsFound 的 {id} 为字面模式记号（提示用户任意技能 id 形态）——声明参数以满足
 *  占位符全集校验，调用点零参数渲染即原样显示。 */
export const cliMessages = defineMessages({
  'cli.error.invalidFlag': {
    params: { keys: 'string' },
    surface: 'cli',
    context: 'Fail-fast error thrown by assertValidFlagValues when a session flag has an invalid value; keys is the comma-joined list of offending flags with their raw values',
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
  'cli.channels.enabledHead': {
    params: {},
    surface: 'cli',
    context: 'channels list table head: enabled column',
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
    context: 'CLI table head / line label "name" shared across command families (channels list table and quick-create receipt, sunx groups and templates tables)',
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
  'cli.sunx.shadowedHead': {
    params: {},
    surface: 'cli',
    context: 'sunx templates list table head: shadowed marker column',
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
});
