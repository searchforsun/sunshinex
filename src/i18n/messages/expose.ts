import { defineMessages } from '../define';

/**
 * 远程访问/暴露域（P4b 批6）：手机远程访问弹窗（MobileExposeDialog）、连接过程门
 * （ExposeConnectGate 四步进度面）与宿主状态机（use-app-expose——daemon 快照 error 的
 * §14 模式表翻译 + 门面分态失败文案）三面的用户可见文案。
 * 值逐字搬运自 gui/src 迁移源（值保真守卫对账）；通用动作串（取消/保存/复制/重试等）
 * 复用 common.action.* / common.status.*，本域不重复登记。
 */
export const exposeMessages = defineMessages({
  'expose.action.confirmStop': {
    params: {},
    surface: 'button',
    context: 'Confirm button of the stop-remote-access confirmation dialog',
  },
  'expose.action.copyLink': {
    params: {},
    surface: 'button',
    context: 'Copy button next to the one-off link row in the running state',
  },
  'expose.action.createFeishuChannel': {
    params: {},
    surface: 'button',
    context: 'Quick-create button for a Feishu bot channel in the chat channels column',
  },
  'expose.action.createTelegramChannel': {
    params: {},
    surface: 'button',
    context: 'Quick-create button for a Telegram bot channel in the chat channels column',
  },
  'expose.action.enableRemote': {
    params: {},
    surface: 'button',
    context: 'Primary button that starts the remote-access tunnel in the off state',
  },
  'expose.action.enterAnyway': {
    params: {},
    surface: 'button',
    context: 'Secondary gate action that dismisses the connect gate and enters the console after a sync timeout',
  },
  'expose.action.reconnect': {
    params: {},
    surface: 'button',
    context: 'Primary action button of gate failure states (network fail, taken over, desktop not responding)',
  },
  'expose.action.retrySync': {
    params: {},
    surface: 'button',
    context: 'Primary gate action that reruns the workspace sync step after a sync timeout',
  },
  'expose.action.stop': {
    params: {},
    surface: 'button',
    context: 'Inline stop button with an unlink icon in the running-state status card',
  },
  'expose.action.configureCustomDomain': {
    params: {},
    surface: 'button',
    context: 'Entry button that opens the custom domain tunnel configuration dialog',
  },
  'expose.action.refreshLink': {
    params: {},
    surface: 'button',
    context: 'Regenerate button in the running state; also the title of its confirmation dialog',
  },
  'expose.aria.customDomainSwitch': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the custom domain enabled switch; also the title of its confirmation dialog',
  },
  'expose.aria.hideToken': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the eye button that masks the tunnel token input',
  },
  'expose.aria.qrImage': {
    params: {},
    surface: 'label',
    context: 'Alt text of the QR code image for the one-off access link',
  },
  'expose.aria.setupGuide': {
    params: {},
    surface: 'label',
    context: 'Accessible name and tooltip of the question-mark button that opens the custom domain setup guide',
  },
  'expose.aria.showToken': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the eye button that reveals the tunnel token input',
  },
  'expose.aria.stopRemote': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the running-state stop button; also the title of its confirmation dialog',
  },
  'expose.confirm.customDomainNextEnable': {
    params: {},
    surface: 'description',
    context: 'Confirmation body for enabling the custom domain while remote access is off',
  },
  'expose.confirm.customDomainSwitchLive': {
    params: {},
    surface: 'description',
    context: 'Confirmation body for enabling the custom domain while the tunnel is running',
  },
  'expose.confirm.refreshLink': {
    params: {},
    surface: 'description',
    context: 'Confirmation body for regenerating the one-off link and QR code',
  },
  'expose.confirm.stopRemote': {
    params: {},
    surface: 'description',
    context: 'Confirmation body for stopping remote access',
  },
  'expose.confirm.temporaryLinkNextEnable': {
    params: {},
    surface: 'description',
    context: 'Confirmation body for disabling the custom domain while remote access is off',
  },
  'expose.confirm.temporaryLinkSwitchLive': {
    params: {},
    surface: 'description',
    context: 'Confirmation body for disabling the custom domain while the tunnel is running',
  },
  'expose.desc.gateLinkSetup': {
    params: {},
    surface: 'description',
    context: 'Gate description shown during the relay and device-auth steps',
  },
  'expose.desc.gateSyncDetail': {
    params: {},
    surface: 'description',
    context: 'Gate description shown once the link is established (pairing and sync steps)',
  },
  'expose.desc.phoneControlling': {
    params: {},
    surface: 'description',
    context: 'Status card description when the phone is connected and controlling the workspace',
  },
  'expose.desc.phoneScanToControl': {
    params: {},
    surface: 'description',
    context: 'Status card description when the phone has not connected yet',
  },
  'expose.error.cannotReachServer': {
    params: {},
    surface: 'error',
    context: 'Title of the gate failure state when the relay is unreachable',
  },
  'expose.error.linkExpiredDetail': {
    params: {},
    surface: 'error',
    context: 'Body of the gate failure state when the link token is expired or turned off',
  },
  'expose.error.loadFailed': {
    params: {},
    surface: 'error',
    context: 'Centered alert title in the dialog failed state before the daemon error detail line',
  },
  'expose.error.registrationTimeout': {
    params: {},
    surface: 'error',
    context: 'Dialog error detail translated from the daemon tunnel-registration-timeout signature',
  },
  'expose.error.relayUnreachable': {
    params: {},
    surface: 'error',
    context: 'Body of the gate failure state when the network is down or the relay is unreachable',
  },
  'expose.error.tooManyCreates': {
    params: {},
    surface: 'error',
    context: 'Dialog error detail translated from the daemon too-many-create-requests signature',
  },
  'expose.hint.channels': {
    params: {},
    surface: 'label',
    context: 'Intro line under the chat channels column heading',
  },
  'expose.hint.customDomainFirst': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the disabled custom domain switch before a domain is configured',
  },
  'expose.hint.intro': {
    params: {},
    surface: 'label',
    context: 'Always-visible intro line of the phone scan column',
  },
  'expose.label.cloudflareToken': {
    params: {},
    surface: 'label',
    context: 'Field label of the Cloudflare tunnel token input in the custom domain dialog',
  },
  'expose.label.customDomain': {
    params: {},
    surface: 'label',
    context: 'Field label of the custom domain host input',
  },
  'expose.label.localServiceUrl': {
    params: {},
    surface: 'label',
    context: 'Read-only field label showing the local service URL in the custom domain dialog',
  },
  'expose.label.openOnPhone': {
    params: {},
    surface: 'label',
    context: 'Row label in front of the copy and refresh actions for the one-off link',
  },
  'expose.placeholder.cloudflareToken': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the tunnel token input that also accepts a full install command',
  },
  'expose.state.desktopUnresponsive': {
    params: {},
    surface: 'label',
    context: 'Title of the gate failure state when desktop pairing timed out',
  },
  'expose.state.desktopUnresponsiveBody': {
    params: {},
    surface: 'description',
    context: 'Body of the gate failure state when desktop pairing timed out',
  },
  'expose.state.linkExpired': {
    params: {},
    surface: 'label',
    context: 'Title of the gate failure state after exchange auth failed with 401',
  },
  'expose.state.linkUpdated': {
    params: {},
    surface: 'label',
    context: 'Title of the info gate state when the desktop regenerated the access link',
  },
  'expose.state.linkUpdatedBody': {
    params: {},
    surface: 'description',
    context: 'Body of the info gate state when the desktop regenerated the access link',
  },
  'expose.state.syncTimeout': {
    params: {},
    surface: 'label',
    context: 'Title of the gate failure state when the workspace sync step timed out',
  },
  'expose.state.syncTimeoutBody': {
    params: {},
    surface: 'description',
    context: 'Body of the gate failure state when the workspace sync step timed out',
  },
  'expose.state.takenOver': {
    params: {},
    surface: 'label',
    context: 'Title of the gate failure state when another device took over the single consumer slot',
  },
  'expose.state.takenOverRetryBody': {
    params: {},
    surface: 'description',
    context: 'Taken-over body variant when a stored ticket exists and reconnect can retake the slot',
  },
  'expose.state.takenOverScanBody': {
    params: {},
    surface: 'description',
    context: 'Taken-over body variant when no stored ticket exists and a fresh QR scan is required',
  },
  'expose.test.waitForTimeout': {
    params: {},
    surface: 'error',
    context: 'Expose test utility error when the polling waitFor helper exhausts its deadline (test-infrastructure throw, lexicalized for the daemon reply CJK tripwire)',
  },
  'expose.status.checkingServer': {
    params: {},
    surface: 'label',
    context: 'Gate hint while probing the server before a full page re-entry',
  },
  'expose.status.establishing': {
    params: {},
    surface: 'label',
    context: 'Centered loading title while the tunnel link is being established',
  },
  'expose.status.phoneConnected': {
    params: {},
    surface: 'label',
    context: 'Status card name when the phone consumer is connected',
  },
  'expose.status.phoneOffline': {
    params: {},
    surface: 'label',
    context: 'Status card name when the phone consumer is not connected',
  },
  'expose.status.qrGenerating': {
    params: {},
    surface: 'label',
    context: 'Placeholder line while the QR code data URL has not been produced yet',
  },
  'expose.status.reconnectTakeover': {
    params: {},
    surface: 'label',
    context: 'Gate hint during the reconnect-and-take-over exchange after being superseded',
  },
  'expose.status.restoringConnection': {
    params: {},
    surface: 'label',
    context: 'Gate hint while waiting for the event stream to reopen after a smooth reconnect',
  },
  'expose.status.serverReachableReloading': {
    params: {},
    surface: 'label',
    context: 'Gate hint after the probe succeeded and before the page reloads',
  },
  'expose.status.verifiedRestoring': {
    params: {},
    surface: 'label',
    context: 'Gate hint after the reconnect exchange succeeded and before the event stream reopens',
  },
  'expose.status.waitingTunnel': {
    params: {},
    surface: 'label',
    context: 'Running-state line shown while the tunnel address has not arrived yet',
  },
  'expose.step.relay': {
    params: {},
    surface: 'label',
    context: 'Gate step 0 label: connect to the relay service',
  },
  'expose.step.verifyDevice': {
    params: {},
    surface: 'label',
    context: 'Gate step 1 label: verify the device via ticket exchange',
  },
  'expose.step.syncWorkspace': {
    params: {},
    surface: 'label',
    context: 'Gate step 3 label: sync workspace data from the desktop',
  },
  'expose.step.waitForPairing': {
    params: {},
    surface: 'label',
    context: 'Gate step 2 label: wait for the desktop to pair over the event stream',
  },
  'expose.title.chatChannels': {
    params: {},
    surface: 'label',
    context: 'Heading of the chat channels column in the remote access dialog',
  },
  'expose.title.customDomainTunnel': {
    params: {},
    surface: 'label',
    context: 'Title of the custom domain tunnel configuration dialog',
  },
  'expose.title.disableCustomDomain': {
    params: {},
    surface: 'label',
    context: 'Title of the confirmation dialog for disabling the custom domain switch',
  },
  'expose.title.gateConnecting': {
    params: {},
    surface: 'label',
    context: 'Gate head title during step 0',
  },
  'expose.title.gateFailed': {
    params: {},
    surface: 'label',
    context: 'Fallback gate head title for a failure state without a specific title',
  },
  'expose.title.gatePaired': {
    params: {},
    surface: 'label',
    context: 'Gate head title during step 2',
  },
  'expose.title.gateReady': {
    params: {},
    surface: 'label',
    context: 'Gate head title when all steps are done, right before the gate closes',
  },
  'expose.title.gateSyncing': {
    params: {},
    surface: 'label',
    context: 'Gate head title during step 3',
  },
  'expose.title.gateVerifying': {
    params: {},
    surface: 'label',
    context: 'Gate head title during step 1',
  },
  'expose.title.phoneScan': {
    params: {},
    surface: 'label',
    context: 'Heading of the phone scan column in the remote access dialog',
  },
  'expose.title.remoteAccess': {
    params: {},
    surface: 'label',
    context: 'Shell title of the mobile remote access dialog',
  },
});
