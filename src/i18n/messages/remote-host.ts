import { defineMessages } from '../define';

/**
 * 远程主机域（P4b 批7）：远程主机表单件（remote-host-form——DirPicker 内联卡与设置 pane
 * 复用同一字段面）与设置页「远程主机」管理面（RemoteHostsPane 行卡/添加编辑弹窗/删除确认）
 * 的用户可见文案。值逐字搬运自 gui/src 迁移源（值保真守卫对账）；通用动作串（取消/保存/
 * 删除/编辑/重试等）复用 common.action.* / common.status.*，本域不重复登记。
 */
export const remoteHostMessages = defineMessages({
  'remote.host.action.addAndTest': {
    params: {},
    surface: 'button',
    context: 'Create-mode submit button that saves the host profile and runs the connection test',
  },
  'remote.host.action.copyProjectName': {
    params: {},
    surface: 'button',
    context: 'Copy button next to each referencing project name in the delete-blocked dialog',
  },
  'remote.host.action.newHost': {
    params: {},
    surface: 'button',
    context: 'Pane toolbar button that opens the add-host dialog',
  },
  'remote.host.action.rebuildConnection': {
    params: {},
    surface: 'button',
    context: 'Row icon-button tooltip that reruns the connection test and refreshes host state',
  },
  'remote.host.aria.editForm': {
    params: {},
    surface: 'label',
    context: 'Remote host form container accessible name in edit mode',
  },
  'remote.host.aria.rebuildConnection': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Row icon-button accessible name for rebuilding the connection of host {name}',
  },
  'remote.host.aria.stages': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Per-host test-stage ledger accessible name for host {name}',
  },
  'remote.host.auth.agent': {
    params: {},
    surface: 'label',
    context: 'Host card info row value for agent-based authentication',
  },
  'remote.host.auth.agentSsh': {
    params: {},
    surface: 'label',
    context: 'Auth-mode option label for the ssh-agent authentication form',
  },
  'remote.host.auth.keyFile': {
    params: {},
    surface: 'label',
    context: 'Auth-mode option label and host card info row value for SSH key file authentication',
  },
  'remote.host.auth.password': {
    params: {},
    surface: 'label',
    context: 'Auth-mode option label and host card info row value for password authentication',
  },
  'remote.host.dialog.blockedRefs': {
    params: {},
    surface: 'notice',
    context: 'Delete-blocked dialog body asking to remove or switch the projects that still reference the host',
  },
  'remote.host.dialog.deleteConfirm': {
    params: { name: 'string', host: 'string' },
    surface: 'notice',
    context: 'Delete-confirm dialog body naming host {name} and its connection target {host}, warning the action cannot be undone',
  },
  'remote.host.dialog.deleteTitle': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Delete-confirm dialog title for host {name}',
  },
  'remote.host.dialog.editTitle': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Edit dialog title for host {name}',
  },
  'remote.host.desc.desktopOnly': {
    params: {},
    surface: 'description',
    context: 'Empty-state text shown in place of the pane while phone remote control is active',
  },
  'remote.host.desc.intro': {
    params: {},
    surface: 'description',
    context: 'One-line hint under the pane heading',
  },
  'remote.host.error.blockedRefs': {
    params: { refs: 'string' },
    surface: 'error',
    context: 'Daemon 409 reply when host deletion is blocked by referencing workspaces; refs is the workspace name list',
  },
  'remote.host.error.duplicate': {
    params: { name: 'string' },
    surface: 'error',
    context: 'Daemon 409 reply when creating or renaming a host profile collides with an existing name; name is the colliding profile name',
  },
  'remote.host.error.hostRequired': {
    params: {},
    surface: 'error',
    context: 'Inline submit error when the host field is blank',
  },
  'remote.host.error.notConnected': {
    params: { id: 'string' },
    surface: 'error',
    context: 'Daemon 400 reply when a remote host operation targets a disconnected host and the pool does not support on-demand connect; id is the host profile id',
  },
  'remote.host.error.notConnectedBrowse': {
    params: { hostId: 'string' },
    surface: 'error',
    context: 'Daemon 400 reply when remote directory browsing targets a disconnected host; hostId is the host profile id',
  },
  'remote.host.error.notFound': {
    params: { id: 'string' },
    surface: 'error',
    context: 'Daemon 404 reply when a host profile operation references an unknown id; id is the host profile id',
  },
  'remote.host.error.notFoundBrowse': {
    params: { hostId: 'string' },
    surface: 'error',
    context: 'Daemon 404 reply when remote directory browsing references an unknown host id; hostId is the host profile id',
  },
  'remote.host.error.authInvalid': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 validation reply when the auth field is not one of agent/key/password',
  },
  'remote.host.error.credentialString': {
    params: { k: 'string' },
    surface: 'error',
    context: 'Daemon 400 validation reply when a credential field is present but not a string; k is the field name. Empty string clears the credential',
  },
  'remote.host.error.enabledInvalid': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 validation reply when the enabled field is not a boolean',
  },
  'remote.host.error.nameRequired': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 validation reply when the name field is missing or not a non-empty string',
  },
  'remote.host.error.notAssembled': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when a host profile operation is requested but this daemon has no host store assembled (fake pool, profile registration not enabled)',
  },
  'remote.host.error.patchNoFields': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when a host profile PATCH body carries no updatable field',
  },
  'remote.host.error.passwordRequired': {
    params: {},
    surface: 'error',
    context: 'Inline submit error when password auth is selected with a blank SSH password',
  },
  'remote.host.error.portInvalid': {
    params: {},
    surface: 'error',
    context: 'Inline submit error when the port is not an integer between 1 and 65535',
  },
  'remote.host.error.portRangeInvalid': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 validation reply when the port field is not an integer between 1 and 65535',
  },
  'remote.host.error.targetRequired': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 validation reply when the host (connection target) field is missing or not a non-empty string; the target shape is user@hostname or an ~/.ssh/config alias',
  },
  'remote.host.error.usernameRequired': {
    params: {},
    surface: 'error',
    context: 'Inline submit error when the username field is blank',
  },
  'remote.host.field.address': {
    params: {},
    surface: 'label',
    context: 'Host card info row label for the user@host:port connection target',
  },
  'remote.host.field.auth': {
    params: {},
    surface: 'label',
    context: 'Form field label for choosing the authentication mode',
  },
  'remote.host.field.authShort': {
    params: {},
    surface: 'label',
    context: 'Host card info row label for the authentication mode value',
  },
  'remote.host.field.host': {
    params: {},
    surface: 'label',
    context: 'Form field label for the SSH hostname or IP',
  },
  'remote.host.field.keyPassphrase': {
    params: {},
    surface: 'label',
    context: 'Form field label for the optional SSH key passphrase',
  },
  'remote.host.field.keyPath': {
    params: {},
    surface: 'label',
    context: 'Form field label for the optional SSH private key path',
  },
  'remote.host.field.password': {
    params: {},
    surface: 'label',
    context: 'Form field label for the SSH password input',
  },
  'remote.host.field.port': {
    params: {},
    surface: 'label',
    context: 'Form field label for the optional port next to the host field',
  },
  'remote.host.field.username': {
    params: {},
    surface: 'label',
    context: 'Form field label for the required SSH username',
  },
  'remote.host.hint.secretKeep': {
    params: {},
    surface: 'label',
    context: 'Edit-mode secret placeholder telling the user a secret is already set and leaving it blank keeps it',
  },
  'remote.host.placeholder.device': {
    params: {},
    surface: 'label',
    context: 'Device name input placeholder with an example alias',
  },
  'remote.host.placeholder.host': {
    params: {},
    surface: 'label',
    context: 'Host input placeholder for hostname or IP',
  },
  'remote.host.placeholder.keyPassphrase': {
    params: {},
    surface: 'label',
    context: 'Key passphrase input placeholder in create mode',
  },
  'remote.host.placeholder.password': {
    params: {},
    surface: 'label',
    context: 'SSH password input placeholder in create mode',
  },
  'remote.host.state.connected': {
    params: {},
    surface: 'label',
    context: 'Unified remote status badge text for the ready state (host card / session hover card / device dropdown)',
  },
  'remote.host.state.connecting': {
    params: {},
    surface: 'label',
    context: 'Unified remote status badge text for the connecting state (host card / session hover card / device dropdown)',
  },
  'remote.host.state.disconnected': {
    params: {},
    surface: 'label',
    context: 'Unified remote status badge text for the idle/disconnected state (host card / session hover card / device dropdown)',
  },
  'remote.host.state.failed': {
    params: {},
    surface: 'label',
    context: 'Unified remote status badge text for the error state (host card / session hover card / device dropdown)',
  },
  'remote.host.status.addedOk': {
    params: {},
    surface: 'notice',
    context: 'Inline success line after create and connection test both succeed',
  },
  'remote.host.status.adding': {
    params: {},
    surface: 'button',
    context: 'Create-mode submit button label while the create/test chain is in flight',
  },
  'remote.host.status.empty': {
    params: {},
    surface: 'notice',
    context: 'Empty-state text when no host profiles exist yet',
  },
  'remote.host.title.add': {
    params: {},
    surface: 'label',
    context: 'Add-host dialog title and the form container accessible name in create mode',
  },
});
