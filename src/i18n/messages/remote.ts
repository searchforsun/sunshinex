import { defineMessages } from '../define';

/** 远程域 daemon 回执（D144 第二批词库收编，D145 余批补全）：连接池/部署器/bundle 装载/协议帧/
 *  远程终端/SFTP/TOFU/host key 门全族出站文案——消费面为 GUI toast 与 TUI 错误行，经 msg()
 *  调用时求值双语呈现（守卫只钉构造器直文形态，包装形态 no(new Error)/teardown/stage 的收编
 *  与直文同批落键）。主机档案 CRUD 面回执在 remote-host.ts（remote.host.error.*），此处只收
 *  非档案面回执。 */
export const remoteMessages = defineMessages({
  'remote.bundle.fileMissing': {
    params: { path: 'string' },
    surface: 'error',
    context: 'Launcher error when the remote server bundle file does not exist locally; path is the bundle file path. Directs the user to build the deployable first',
  },
  'remote.bundle.versionCorrupt': {
    params: { path: 'string' },
    surface: 'error',
    context: 'Launcher error when the bundle version file is not valid JSON; path is the version file path',
  },
  'remote.bundle.versionFileUnreadable': {
    params: { path: 'string' },
    surface: 'error',
    context: 'Launcher error when the bundle version file cannot be read; path is the version file path',
  },
  'remote.bundle.versionInvalid': {
    params: { path: 'string' },
    surface: 'error',
    context: 'Launcher error when the bundle version file lacks version or sha256 fields; path is the version file path',
  },
  'remote.deploy.archUnsupported': {
    params: { machine: 'string', minMajor: 'number' },
    surface: 'error',
    context: 'Deployer error when the remote architecture has no auto-install path; machine is the probed machine value, minMajor is the minimum Node.js major version',
  },
  'remote.deploy.downloadFailed': {
    params: { status: 'number', url: 'string' },
    surface: 'error',
    context: 'Deployer error when the Node.js distribution download returns a non-OK status; status is the HTTP status, url is the download URL',
  },
  'remote.deploy.kernelUnsupported': {
    params: { kernel: 'string', minMajor: 'number' },
    surface: 'error',
    context: 'Deployer error when the probed remote kernel is not Linux and auto-install cannot proceed; kernel is the probed kernel value, minMajor is the minimum Node.js major version',
  },
  'remote.deploy.nodeTooOld': {
    params: { nodeLine: 'string', minMajor: 'number', guidance: 'string' },
    surface: 'error',
    context: 'Deployer probe error when the remote node major version is below the minimum; nodeLine is the probed version line, minMajor the required major, guidance the install guidance suffix',
  },
  'remote.deploy.probeFailed': {
    params: { code: 'number', stderr: 'string', guidance: 'string' },
    surface: 'error',
    context: 'Deployer probe error when the remote node --version probe exits non-zero; code is the exit code, stderr the truncated probe stderr, guidance the install guidance suffix',
  },
  'remote.deploy.probeGuidance': {
    params: { minMajor: 'number' },
    surface: 'error',
    context: 'Deployer install guidance appended to remote node probe failures; minMajor is the minimum Node.js major version. Directs the user to install Node.js on the remote and confirm the login shell can run node',
  },
  'remote.deploy.probeOutputInvalid': {
    params: { detail: 'string', guidance: 'string' },
    surface: 'error',
    context: 'Deployer probe error when the remote node --version output is not parseable; detail is the truncated raw output, guidance the install guidance suffix',
  },
  'remote.deploy.shaMismatch': {
    params: { expected: 'string', actual: 'string' },
    surface: 'error',
    context: 'Deployer error when the uploaded bundle sha256 still mismatches after one re-upload; expected/actual are 16-char sha256 prefixes',
  },
  'remote.deploy.swapFailed': {
    params: { code: 'number', stderr: 'string', dir: 'string' },
    surface: 'error',
    context: 'Deployer error when the remote mv -f swap of the server bundle exits non-zero; code is the exit code, stderr is the truncated remote stderr, dir is the remote install directory',
  },
  'remote.deploy.untarFailed': {
    params: { code: 'number', stderr: 'string' },
    surface: 'error',
    context: 'Deployer error when untarring Node.js on the remote exits non-zero; code is the exit code, stderr is the truncated remote stderr',
  },
  'remote.deploy.verifyFailed': {
    params: { detail: 'string', minMajor: 'number' },
    surface: 'error',
    context: 'Deployer error when node is still not runnable after auto-install; detail is the verify stderr or version line, minMajor is the minimum Node.js major version',
  },
  'remote.file.readFailed': {
    params: { path: 'string', reason: 'string' },
    surface: 'error',
    context: 'Remote SFTP read failure over the SSH channel; path is the remote file path, reason is the underlying error message',
  },
  'remote.file.writeFailed': {
    params: { path: 'string', reason: 'string' },
    surface: 'error',
    context: 'Remote SFTP write failure over the SSH channel; path is the remote file path, reason is the underlying error message',
  },
  'remote.file.readdirFailed': {
    params: { path: 'string', reason: 'string' },
    surface: 'error',
    context: 'Remote SFTP directory read failure; path is the remote directory path, reason is the underlying error message',
  },
  'remote.file.deleteFailed': {
    params: { path: 'string', reason: 'string' },
    surface: 'error',
    context: 'Remote SFTP file deletion failure; path is the remote file path, reason is the underlying error message',
  },
  'remote.file.statFailed': {
    params: { path: 'string', reason: 'string' },
    surface: 'error',
    context: 'Remote SFTP stat failure other than absence (permission denial, connection drop, server failure); path is the remote path, reason is the underlying error message',
  },
  'remote.launch.execFailed': {
    params: { cmd: 'string', reason: 'string' },
    surface: 'error',
    context: 'Launcher error when a bare SSH exec of a remote command fails; cmd is the command line, reason is the underlying error message',
  },
  'remote.launch.serverStartFailed': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Launcher error when the remote server process fails to launch over the bare exec channel; reason is the underlying error message',
  },
  'remote.pool.authRejected': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Normalized SSH connect error when authentication fails; reason is the original ssh2 error message. Directs the user to check username/password/key credentials',
  },
  'remote.pool.channelInitFailed': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Connection pool error when the launcher channel seam throws during channel initialization; reason is the underlying error message',
  },
  'remote.pool.closedUnexpectedly': {
    params: {},
    surface: 'error',
    context: 'Normalized SSH connect error when the transport closes before the handshake settles',
  },
  'remote.pool.connectionLost': {
    params: {},
    surface: 'error',
    context: 'Rejection reason surfaced when an already-settled connection drops (connection-lost notification path)',
  },
  'remote.pool.execChannelInterrupted': {
    params: {},
    surface: 'error',
    context: 'Rejection of unsettled exec records when the raw channel tears down',
  },
  'remote.pool.execStartFailed': {
    params: { cmd: 'string', reason: 'string' },
    surface: 'error',
    context: 'Connection pool error when starting a remote exec channel fails; cmd is the composed command line, reason is the underlying error message',
  },
  'remote.pool.heartbeatLost': {
    params: { fails: 'number', reason: 'string' },
    surface: 'error',
    context: 'Connection pool error marking a ready connection dead after consecutive protocol ping failures; fails is the consecutive failure count, reason is the underlying error message',
  },
  'remote.pool.hostDisabled': {
    params: { name: 'string', hostId: 'string' },
    surface: 'error',
    context: 'Connection pool error when ensure targets a disabled host profile; name and hostId identify the profile',
  },
  'remote.pool.hostKeyUnavailable': {
    params: {},
    surface: 'error',
    context: 'Connection pool error when no host key fingerprint was captured during the handshake (TOFU gate)',
  },
  'remote.pool.hostKeyUnavailableHandshake': {
    params: {},
    surface: 'error',
    context: 'Connection pool rejection when the fingerprint gate runs before the handshake completed fingerprint capture',
  },
  'remote.pool.hostNotFound': {
    params: { hostId: 'string' },
    surface: 'error',
    context: 'Connection pool error when ensure targets a host id with no profile record; hostId is the unknown id',
  },
  'remote.pool.ptyOpenFailed': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Connection pool error when opening a remote pty shell fails; reason is the underlying error message',
  },
  'remote.pool.sftpSubsystemFailed': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Connection pool error when the ssh2 SFTP subsystem fails to start; reason is the underlying error message',
  },
  'remote.pool.sshConnectFailed': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Normalized SSH connect error fallback branch carrying the original failure; reason is the original ssh2 error message',
  },
  'remote.pool.sshHandshakeTimeout': {
    params: { seconds: 'number' },
    surface: 'error',
    context: 'Normalized SSH connect error when the ssh2 handshake times out; seconds is the rounded ready timeout. Directs the user to check host reachability and sshd',
  },
  'remote.pool.tofuChanged': {
    params: { name: 'string', stored: 'string', seen: 'string' },
    surface: 'error',
    context: 'TOFU gate refusal when the presented host key fingerprint differs from the stored one; name is the host profile name, stored/seen are the two fingerprints',
  },
  'remote.pool.tofuRejected': {
    params: { name: 'string', stored: 'string', seen: 'string' },
    surface: 'error',
    context: 'Full TOFU rejection message for the connect promise; same facts as remote.pool.tofuChanged plus guidance to delete hostKeyFingerprint from the profile if the host was genuinely rebuilt',
  },
  'remote.pool.passphraseRejected': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Normalized SSH connect error when an encrypted private key cannot be decrypted; reason is the original ssh2 error message. Directs the user to check keyPath and keyPassphrase in the host profile',
  },
  'remote.pool.closed': {
    params: {},
    surface: 'error',
    context: 'Connection pool error thrown to in-flight ensure operations after the pool has been closed',
  },
  'remote.pool.closedAbort': {
    params: {},
    surface: 'error',
    context: 'Rejection reason for in-flight connect attempts when the pool closes mid-handshake (abortNow path, not a throw shape)',
  },
  'remote.pool.execChannelClosed': {
    params: {},
    surface: 'error',
    context: 'Connection pool error when an exec operation hits a lost SSH connection',
  },
  'remote.pool.hostNotConnected': {
    params: { hostId: 'string' },
    surface: 'error',
    context: 'Backend factory error when the remote host is disconnected and the current pool does not support on-demand reconnect; hostId is the host profile id',
  },
  'remote.pool.keyPathMissing': {
    params: { name: 'string', id: 'string' },
    surface: 'error',
    context: 'Connection pool error when a host profile declares auth=key without a keyPath; name and id identify the profile',
  },
  'remote.pool.keyReadFailed': {
    params: { keyPath: 'string', reason: 'string' },
    surface: 'error',
    context: 'Connection pool error when reading the private key file fails; keyPath is the key file path, reason is the underlying error message',
  },
  'remote.pool.ptyChannelClosed': {
    params: {},
    surface: 'error',
    context: 'Connection pool error when a pty operation hits a lost SSH connection',
  },
  'remote.pool.unknownExecId': {
    params: { execId: 'string' },
    surface: 'error',
    context: 'Connection pool error when an exec operation references an execId not registered in the pool; execId is the unknown id',
  },
  'remote.protocol.disconnected': {
    params: {},
    surface: 'error',
    context: 'Protocol session rejection for any request issued after the session has torn down',
  },
  'remote.protocol.disconnectedExec': {
    params: {},
    surface: 'error',
    context: 'Rejection of pending exec waits when the protocol session tears down mid-exec',
  },
  'remote.protocol.disconnectedReason': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Protocol request rejection carrying the underlying transport failure reason',
  },
  'remote.protocol.execStartInvalid': {
    params: {},
    surface: 'error',
    context: 'Protocol error when a remote exec.start response carries no execId field',
  },
  'remote.protocol.frameParseFailed': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Fatal protocol error raised when a received frame cannot be parsed; the session tears down; reason is the parser error',
  },
  'remote.protocol.handshakeInFlight': {
    params: {},
    surface: 'error',
    context: 'Protocol error when handshake() is called while a previous handshake is still pending (single hello-frame semantics)',
  },
  'remote.protocol.handshakeTimeout': {
    params: { seconds: 'number' },
    surface: 'error',
    context: 'Protocol error when the remote server fails to report its hello frame within the handshake timeout; seconds is the rounded timeout value',
  },
  'remote.protocol.helloInvalid': {
    params: { detail: 'string' },
    surface: 'error',
    context: 'Protocol hello validation error when the server hello frame lacks version or protocol fields; detail is a truncated JSON preview of the frame',
  },
  'remote.protocol.requestFailed': {
    params: {},
    surface: 'error',
    context: 'Protocol request rejection fallback when the response carries no error text',
  },
  'remote.protocol.requestTimeout': {
    params: { method: 'string', seconds: 'number' },
    surface: 'error',
    context: 'Protocol request rejection when no response frame arrives within the per-request timeout; method is the request method, seconds the rounded timeout value',
  },
  'remote.protocol.streamOverflow': {
    params: {},
    surface: 'error',
    context: 'Fatal protocol error when the pre-hello noise buffer exceeds its 1MB cap (unbounded line-growth defense)',
  },
  'remote.protocol.versionIncompatible': {
    params: { expected: 'number', actual: 'number' },
    surface: 'error',
    context: 'Handshake validation error when the server reports a protocol version different from the daemon constant; expected/actual are the two protocol versions. Directs the user to upgrade sunshinex on both ends',
  },
  'remote.protocol.versionMismatch': {
    params: { expected: 'string', actual: 'string' },
    surface: 'error',
    context: 'Handshake validation error when the server version differs from the deployed bundle version; expected/actual are the two version strings. Reconnecting redeploys',
  },
  'remote.protocol.unknownExecId': {
    params: { execId: 'string' },
    surface: 'error',
    context: 'Protocol error when execWait references an execId unknown to the session (settled entries replay from retention instead); execId is the unknown id',
  },
  'remote.pty.channelUnavailable': {
    params: { hostId: 'string' },
    surface: 'error',
    context: 'Daemon error when a remote terminal channel is unreachable because the remote disconnected and the pool does not support on-demand reconnect; hostId is the host profile id',
  },
  'remote.pty.notAssembled': {
    params: {},
    surface: 'error',
    context: 'PtyManager error when a remote-directory terminal is requested but this daemon has no remote pty factory assembled',
  },
});
