/**
 * /voice-stream 线协议常量与帧类型（零依赖叶子）：daemon 与 GUI 共享同一契约单点——GUI 直接
 * import 本文件（主仓 TS 源类型同源），不触碰 voice-stream.ts（顶层 import Node 侧 ws，浏览器
 * 束不可达）。协议语义（交互流程/错误语义/冲刷规则）唯一登记 voice-stream.ts 头注。
 */

/** daemon↔GUI 下行帧 */
export type VoiceStreamServerFrame =
  | { kind: 'ready' }
  | { kind: 'partial'; text: string }
  | { kind: 'final'; text: string }
  | { kind: 'error'; error: string; detail?: string; hint?: string };

/** /voice-stream 路径（daemon-ws upgrade 分支判据；GUI 连接 URL 同此） */
export const VOICE_STREAM_PATH = '/voice-stream';

/** PCM16 单声道采样率（realtime pcm16 原生 24k；GUI 侧把麦克风流重采样到此率再分片上行） */
export const VOICE_STREAM_SAMPLE_RATE = 24_000;

/** daemon 上游连接超时（握手+open）；GUI 等待 ready 的守护须大于此值（共享单点防两侧漂移） */
export const VOICE_STREAM_CONNECT_TIMEOUT_MS = 10_000;

/** GUI 等待 ready 的守护上限（daemon 连接超时后仍会回 error 帧，余量 2s） */
export const VOICE_STREAM_READY_TIMEOUT_MS = VOICE_STREAM_CONNECT_TIMEOUT_MS + 2_000;
