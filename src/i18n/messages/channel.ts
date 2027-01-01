import { defineMessages } from '../define';

/**
 * 通道域文案（ChannelsPane/ChannelModalForm/ChannelCard/ChannelQuickCreate/ChannelInfoBar
 * + channel-drafts/channel-platforms 数据表面）。值从被迁源逐字搬运（P4b 批 3）；
 * 平台名保留原样技术名（Telegram/Mock en===zh）不立键——经 channel-platforms 的
 * name 字面直出，飞书/钉钉/企微与中性回落四对走本表键面。
 */
export const channelMessages = defineMessages({
  'channel.action.advanced': {
    params: {},
    surface: 'button',
    context: 'Channel modal collapse toggle that reveals the advanced fields section',
  },
  'channel.action.deleting': {
    params: {},
    surface: 'button',
    context: 'Channel delete confirm button label while the delete request is in flight',
  },
  'channel.action.insertCharter': {
    params: {},
    surface: 'button',
    context: 'Channel modal button that fills the charter textarea from the first unshadowed Sunx template',
  },
  'channel.action.manualSetup': {
    params: {},
    surface: 'button',
    context: 'Channel add-modal segment tab for the manual credential-entry creation flow',
  },
  'channel.action.newChannel': {
    params: {},
    surface: 'button',
    context: 'Channels pane toolbar button that opens the add-channel modal',
  },
  'channel.action.quickCreate': {
    params: {},
    surface: 'button',
    context: 'Channel add-modal segment tab for the QR-code quick-create flow',
  },
  'channel.allow.all': {
    params: {},
    surface: 'label',
    context: 'Channel admission option allowing anyone who finds the bot to start sessions',
  },
  'channel.allow.customList': {
    params: {},
    surface: 'label',
    context: 'Channel admission option backed by an explicit user-id allow-list',
  },
  'channel.allow.firstUser': {
    params: {},
    surface: 'label',
    context: 'Channel admission option locking sessions to the first respondent user',
  },
  'channel.allow.list': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Channel card admission value summary showing the allow-list user count',
  },
  'channel.aria.checkPermissions': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Channel card accessible name for running the permission probe on channel {name}',
  },
  'channel.label.createMethod': {
    params: {},
    surface: 'label',
    context: 'Channel add-modal segment tablist accessible name choosing the creation flow',
  },
  'channel.chatKind.direct': {
    params: {},
    surface: 'label',
    context: 'Channel info bar chip marking a direct one-to-one IM chat binding',
  },
  'channel.chatKind.group': {
    params: {},
    surface: 'label',
    context: 'Channel info bar chip marking a group IM chat binding',
  },
  'channel.command.agentsList': {
    params: {},
    surface: 'label',
    context: 'Chat command option /agents-list with its one-line description',
  },
  'channel.command.compact': {
    params: {},
    surface: 'label',
    context: 'Chat command option /compact with its one-line description',
  },
  'channel.command.context': {
    params: {},
    surface: 'label',
    context: 'Chat command option /context with its one-line description',
  },
  'channel.command.effort': {
    params: {},
    surface: 'label',
    context: 'Chat command option /effort with its one-line description',
  },
  'channel.command.help': {
    params: {},
    surface: 'label',
    context: 'Chat command option /help with its one-line description',
  },
  'channel.command.memory': {
    params: {},
    surface: 'label',
    context: 'Chat command option /memory with its one-line description',
  },
  'channel.command.memoryGc': {
    params: {},
    surface: 'label',
    context: 'Chat command option /memory-gc with its one-line description',
  },
  'channel.command.memoryOff': {
    params: {},
    surface: 'label',
    context: 'Chat command option /memory-off with its one-line description',
  },
  'channel.command.memoryOn': {
    params: {},
    surface: 'label',
    context: 'Chat command option /memory-on with its one-line description',
  },
  'channel.command.memoryRm': {
    params: {},
    surface: 'label',
    context: 'Chat command option /memory-rm with its one-line description',
  },
  'channel.command.model': {
    params: {},
    surface: 'label',
    context: 'Chat command option /model with its one-line description',
  },
  'channel.command.new': {
    params: {},
    surface: 'label',
    context: 'Chat command option /new with its one-line description',
  },
  'channel.command.skillsList': {
    params: {},
    surface: 'label',
    context: 'Chat command option /skills-list with its one-line description',
  },
  'channel.command.status': {
    params: {},
    surface: 'label',
    context: 'Chat command option /status with its one-line description',
  },
  'channel.command.stop': {
    params: {},
    surface: 'label',
    context: 'Chat command option /stop with its one-line description',
  },
  'channel.command.teamsList': {
    params: {},
    surface: 'label',
    context: 'Chat command option /teams-list with its one-line description',
  },
  'channel.command.workspace': {
    params: {},
    surface: 'label',
    context: 'Chat command option /workspace with its one-line description',
  },
  'channel.commands.all': {
    params: {},
    surface: 'label',
    context: 'Chat commands multi-select trigger summary and option when every command is enabled',
  },
  'channel.commands.none': {
    params: {},
    surface: 'label',
    context: 'Chat commands multi-select trigger summary when no command is enabled',
  },
  'channel.delete.confirm': {
    params: { name: 'string' },
    surface: 'notice',
    context: 'Channel delete dialog warning that deleting {name} removes all its session records and data directories',
  },
  'channel.error.allowListEmpty': {
    params: {},
    surface: 'error',
    context: 'Channel modal validation error when the allow-list admission kind has no user id',
  },
  'channel.error.choosePlatform': {
    params: {},
    surface: 'error',
    context: 'Channel modal validation error when adding a channel without a supported platform',
  },
  'channel.error.loadTimeout': {
    params: {},
    surface: 'error',
    context: 'Channels pane error banner when the initial channel load timed out',
  },
  'channel.error.nameTooLong': {
    params: { max: 'number' },
    surface: 'error',
    context: 'Channel modal validation error when the app name exceeds {max} characters',
  },
  'channel.error.notFound': {
    params: {},
    surface: 'error',
    context: 'Channel modal validation error when the edited channel draft is no longer present',
  },
  'channel.error.scanFirst': {
    params: {},
    surface: 'error',
    context: 'Channel modal validation error when saving quick-create without scanned credentials',
  },
  'channel.field.accessMode': {
    params: {},
    surface: 'label',
    context: 'Channel modal and card field label for the workspace access mode',
  },
  'channel.field.admission': {
    params: {},
    surface: 'label',
    context: 'Channel modal and card field label for who may start sessions',
  },
  'channel.field.appId': {
    params: {},
    surface: 'label',
    context: 'Channel modal and card field label for the Feishu App ID',
  },
  'channel.field.appName': {
    params: {},
    surface: 'label',
    context: 'Channel modal field label for the bot application display name',
  },
  'channel.field.appSecret': {
    params: {},
    surface: 'label',
    context: 'Channel modal field label for the Feishu app secret credential',
  },
  'channel.field.botToken': {
    params: {},
    surface: 'label',
    context: 'Channel modal field label for the Telegram bot token credential',
  },
  'channel.field.chatCommands': {
    params: {},
    surface: 'label',
    context: 'Channel modal field label for the chat-command multi-select',
  },
  'channel.field.followGlobal': {
    params: {},
    surface: 'label',
    context: 'Channel modal select option that follows the global default for model or reasoning effort',
  },
  'channel.field.platform': {
    params: {},
    surface: 'label',
    context: 'Channel modal field label and quick-create pinned-platform row accessible name',
  },
  'channel.field.platformPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Channel modal platform select placeholder when no platform is chosen yet',
  },
  'channel.field.secretPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Channel modal secret input placeholder prompting for the app secret',
  },
  'channel.field.sessionMode': {
    params: {},
    surface: 'label',
    context: 'Channel modal field label choosing between standard chat and Sunx orchestration sessions',
  },
  'channel.field.allowedUserIds': {
    params: {},
    surface: 'label',
    context: 'Channel modal textarea accessible name for the allow-list user ids',
  },
  'channel.field.workspace': {
    params: {},
    surface: 'label',
    context: 'Channel card info row label for the bound workspace project',
  },
  'channel.field.workspaceProject': {
    params: {},
    surface: 'label',
    context: 'Channel modal advanced field label for picking the workspace project',
  },
  'channel.engine.adapterDisconnected': {
    params: {},
    surface: 'error',
    context: 'Channels engine operation error fallback when the platform adapter reports a disconnected transport and provides no detail',
  },
  'channel.engine.notConfigured': {
    params: { channelId: 'string' },
    surface: 'error',
    context: 'Channels engine operation error when the channel id has no configuration record; channelId is the channel id',
  },
  'channel.engine.notRunningDelivery': {
    params: { channelId: 'string' },
    surface: 'error',
    context: 'Channels engine error when an inbound delivery targets a channel that is not running; channelId is the channel id. The delivery is dropped',
  },
  'channel.engine.notRunningStream': {
    params: { channelId: 'string' },
    surface: 'error',
    context: 'Channels engine error when a streaming push targets a channel that is not running; channelId is the channel id. The stream is dropped',
  },
  'channel.engine.secretRequired': {
    params: {},
    surface: 'error',
    context: 'Channels engine fail-closed gate reply when a channel requiring a platform secret has none configured; enabling is refused',
  },
  'channel.hint.botToken': {
    params: {},
    surface: 'description',
    context: 'Channel modal bot-token field hint pointing at the Telegram BotFather',
  },
  'channel.hint.intro': {
    params: {},
    surface: 'description',
    context: 'Channels pane one-line intro under the page heading',
  },
  'channel.info.attribution': {
    params: {},
    surface: 'label',
    context: 'Channel info bar tooltip for the read-only workspace ownership segment',
  },
  'channel.info.bound': {
    params: {},
    surface: 'label',
    context: 'Channel info bar prefix before the relative binding time',
  },
  'channel.info.boundAt': {
    params: {},
    surface: 'label',
    context: 'Channel info bar tooltip for the binding-time segment',
  },
  'channel.info.chat': {
    params: {},
    surface: 'label',
    context: 'Channel info bar prefix before the chat id',
  },
  'channel.info.chatId': {
    params: {},
    surface: 'label',
    context: 'Channel info bar tooltip for the chat id segment',
  },
  'channel.info.instance': {
    params: {},
    surface: 'label',
    context: 'Channel info bar tooltip for the channel instance id segment',
  },
  'channel.info.locked': {
    params: {},
    surface: 'label',
    context: 'Channel info bar prefix before the locked first-user id',
  },
  'channel.info.lockedUser': {
    params: {},
    surface: 'label',
    context: 'Channel info bar tooltip for the locked-user (first-user) segment',
  },
  'channel.modal.add': {
    params: {},
    surface: 'label',
    context: 'Channels pane add-channel modal title',
  },
  'channel.modal.delete': {
    params: {},
    surface: 'label',
    context: 'Channel delete confirmation dialog title',
  },
  'channel.modal.edit': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Channels pane edit-channel modal title carrying the app display name',
  },
  'channel.perms.checking': {
    params: {},
    surface: 'notice',
    context: 'Channel permissions dialog placeholder while the probe is in flight',
  },
  'channel.perms.granted': {
    params: {},
    surface: 'label',
    context: 'Channel permissions dialog status chip when a scope is granted',
  },
  'channel.perms.missing': {
    params: {},
    surface: 'label',
    context: 'Channel permissions dialog status chip when a required scope is missing',
  },
  'channel.perms.none': {
    params: {},
    surface: 'notice',
    context: 'Channel permissions dialog placeholder when the platform has no probeable scopes',
  },
  'channel.perms.required': {
    params: {},
    surface: 'label',
    context: 'Channel permissions dialog suffix marking a scope as required',
  },
  'channel.perms.title': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Channel permissions dialog title carrying the channel display name',
  },
  'channel.perms.unverified': {
    params: {},
    surface: 'label',
    context: 'Channel permissions dialog status chip when a scope state cannot be probed',
  },
  'channel.ownership.appliesNextNew': {
    params: {},
    surface: 'description',
    context: 'Channel info bar hint beside the workspace-override select that the change applies on next /new',
  },
  'channel.ownership.bindingWorkspace': {
    params: {},
    surface: 'label',
    context: 'Channel info bar workspace-override select accessible name',
  },
  'channel.ownership.chatOwnedCurrent': {
    params: {},
    surface: 'label',
    context: 'Channel info bar workspace-override select option for the chat-owned sandbox domain (current)',
  },
  'channel.ownership.realProject': {
    params: {},
    surface: 'label',
    context: 'Channel info bar ownership prefix before the bound real project path',
  },
  'channel.ownership.sandbox': {
    params: {},
    surface: 'label',
    context: 'Channel info bar ownership value for the chat-owned sandbox domain',
  },
  'channel.ownership.switchPending': {
    params: { target: 'string' },
    surface: 'label',
    context: 'Channel info bar ownership suffix naming the workspace the next /new switches to',
  },
  'channel.placeholder.charter': {
    params: {},
    surface: 'description',
    context: 'Channel modal charter textarea placeholder describing per-channel Sunx charter',
  },
  'channel.placeholder.name.default': {
    params: {},
    surface: 'label',
    context: 'Channel modal app-name input placeholder for platforms without a specific placeholder',
  },
  'channel.placeholder.name.feishu': {
    params: {},
    surface: 'label',
    context: 'Channel modal app-name input placeholder for Feishu channels; also the unnamed-card fallback display name',
  },
  'channel.placeholder.name.telegram': {
    params: {},
    surface: 'label',
    context: 'Channel modal app-name input placeholder for Telegram channels; also the unnamed-card fallback display name',
  },
  'channel.placeholder.userIds': {
    params: {},
    surface: 'description',
    context: 'Channel modal allow-list textarea placeholder describing the accepted separators',
  },
  'channel.platform.dingtalk': {
    params: {},
    surface: 'label',
    context: 'Display name of the DingTalk channel platform (placeholder entry, quick create not supported yet)',
  },
  'channel.platform.fallback': {
    params: {},
    surface: 'label',
    context: 'Neutral display name for a channel with an unknown or absent platform',
  },
  'channel.platform.feishu': {
    params: {},
    surface: 'label',
    context: 'Display name of the Feishu channel platform (quick create supported)',
  },
  'channel.platform.wecom': {
    params: {},
    surface: 'label',
    context: 'Display name of the WeCom channel platform (placeholder entry, quick create not supported yet)',
  },
  'channel.put.validationFailed': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when a structured channels PUT carries validation warnings; the write is rejected with zero partial application and per-field warnings are listed alongside',
  },
  'channel.qc.denied': {
    params: {},
    surface: 'notice',
    context: 'Quick-create status line when the user cancelled creation on the platform side',
  },
  'channel.qc.error': {
    params: {},
    surface: 'notice',
    context: 'Quick-create status line fallback when polling failed without a specific message',
  },
  'channel.qc.expired': {
    params: {},
    surface: 'notice',
    context: 'Quick-create status line when the QR code expired before being scanned',
  },
  'channel.qc.generating': {
    params: {},
    surface: 'label',
    context: 'Quick-create QR card accessible name while the code is being generated',
  },
  'channel.qc.qrLabel': {
    params: {},
    surface: 'label',
    context: 'Quick-create QR card and svg accessible name for the Feishu QR code',
  },
  'channel.qc.refresh': {
    params: {},
    surface: 'button',
    context: 'Quick-create button that regenerates the QR code in place',
  },
  'channel.qc.scanPrompt': {
    params: {},
    surface: 'description',
    context: 'Quick-create step line telling the user to open Feishu and scan the code',
  },
  'channel.qc.success': {
    params: {},
    surface: 'notice',
    context: 'Quick-create status line after the app was created and credentials are being connected',
  },
  'channel.qc.tryAgain': {
    params: {},
    surface: 'button',
    context: 'Quick-create retry button label after a denied, expired or failed attempt',
  },
  'channel.qc.unsupported': {
    params: {},
    surface: 'description',
    context: 'Quick-create placeholder when the connection lacks the quick-create endpoints',
  },
  'channel.sessionKind.standard': {
    params: {},
    surface: 'label',
    context: 'Channel session-mode option for a standard chat per conversation',
  },
  'channel.sessionKind.sunx': {
    params: {},
    surface: 'label',
    context: 'Channel session-mode option that spawns a Sunx orchestration session per chat',
  },
  'channel.status.empty': {
    params: {},
    surface: 'notice',
    context: 'Channels pane empty state when no channel is configured',
  },
  'channel.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Channels pane placeholder while the first channel load is in flight',
  },
  'channel.test.code.connectFailed': {
    params: {},
    surface: 'notice',
    context: 'Channel test toast brief mapped from the structured connect-failed code',
  },
  'channel.test.code.identInvalid': {
    params: {},
    surface: 'notice',
    context: 'Channel test toast brief mapped from the structured invalid-identity code',
  },
  'channel.test.code.secretMissing': {
    params: {},
    surface: 'notice',
    context: 'Channel test toast brief mapped from the structured missing-secret code',
  },
  'channel.test.failed': {
    params: { brief: 'string' },
    surface: 'notice',
    context: 'Channel test toast prefix followed by the brief failure reason',
  },
  'channel.test.passed': {
    params: { botId: 'string' },
    surface: 'notice',
    context: 'Channel test toast carrying the bot identity, empty when the daemon returned none',
  },
  'channel.tip.checkPermissions': {
    params: {},
    surface: 'label',
    context: 'Channel card permission-probe button hover tooltip',
  },
  'channel.pane.title': {
    params: {},
    surface: 'label',
    context: 'Channels pane page heading',
  },
  'channel.unbind.button': {
    params: {},
    surface: 'button',
    context: 'Channel info bar unbind button label and accessible name',
  },
  'channel.unbind.confirm': {
    params: {},
    surface: 'button',
    context: 'Channel info bar unbind confirmation button label in the morphed state',
  },
  'channel.unbind.nextFresh': {
    params: {},
    surface: 'notice',
    context: 'Channel info bar hint beside the unbind confirm button',
  },
  'channel.unbind.tip': {
    params: {},
    surface: 'label',
    context: 'Channel info bar unbind button hover tooltip describing the fresh-session effect',
  },
  'channel.warn.alreadyConnected': {
    params: {},
    surface: 'notice',
    context: 'Channels pane warn toast when saving a channel whose identity duplicates an existing one',
  },
  'channel.warn.fullAccess': {
    params: {},
    surface: 'notice',
    context: 'Channel modal alert under the access-mode select while full access is chosen',
  },
  'channel.warn.publicBot': {
    params: {},
    surface: 'notice',
    context: 'Channel modal alert under admission while open-to-everyone is chosen',
  },
});
