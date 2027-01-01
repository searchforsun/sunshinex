import { defineMessages } from '../define';

/** 工作区注册档面 daemon 回执（D144 第二批词库收编）：远程注册门/删除阻挡/显示名校验/注册档读写
 *  四族的 io.send 出站文案——消费面为 GUI toast 与 TUI 错误行，经 msg() 调用时求值双语呈现。 */
export const workspaceMessages = defineMessages({
  'workspace.delete.blockedChannels': {
    params: { names: 'string' },
    surface: 'error',
    context: 'Daemon 409 reply when project deletion is blocked by bound channels; names is the channel name list',
  },
  'workspace.delete.blockedSessions': {
    params: { count: 'number' },
    surface: 'error',
    context: 'Daemon 409 reply when project deletion is blocked by remaining sessions; count is the session row count',
  },
  'workspace.delete.dataFailed': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Daemon 500 reply when deleting project data fails; reason is the underlying error message',
  },
  'workspace.displayName.controlChars': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when a workspace display name contains illegal control characters',
  },
  'workspace.displayName.notString': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when a workspace display name is not a string',
  },
  'workspace.displayName.tooLong': {
    params: { max: 'number' },
    surface: 'error',
    context: 'Daemon 400 reply when a workspace display name exceeds the length cap; max is the cap value',
  },
  'workspace.error.notFound': {
    params: { slug: 'string' },
    surface: 'error',
    context: 'Daemon 404 reply when a workspace slug has no registration record; slug is the workspace slug',
  },
  'workspace.register.hostDisabled': {
    params: { name: 'string' },
    surface: 'error',
    context: 'Daemon 400 reply when remote workspace registration targets a disabled host profile; name is the host profile name',
  },
  'workspace.register.hostNotFound': {
    params: { hostId: 'string' },
    surface: 'error',
    context: 'Daemon 400 reply when remote workspace registration targets an unknown host id; hostId is the host profile id',
  },
  'workspace.register.hostNotConnected': {
    params: { hostId: 'string' },
    surface: 'error',
    context: 'Daemon error reply when remote workspace registration targets a registered host that is not currently connected; hostId is the host profile id. Directs the user to connect the host first',
  },
  'workspace.register.missingArgs': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when remote workspace registration lacks remote.hostId or remote.path',
  },
  'workspace.register.notAssembled': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when remote workspace registration is requested but this daemon has no remote registration face assembled',
  },
  'workspace.register.pathNotFound': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when the remote path to register does not exist or is not a directory (stat gate)',
  },
  'workspace.registry.writeFailed': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Daemon 500 reply when writing the workspace registration record fails; reason is the underlying error message',
  },
});
