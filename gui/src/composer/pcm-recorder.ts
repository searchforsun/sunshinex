/**
 * PCM 录音器(2026-12-05 桌面语音输入):getUserMedia + AudioContext + AudioWorklet 采集单声道
 * PCM,停录合并编码 16-bit WAV。选 WAV 不选 MediaRecorder 默认 webm/opus:OpenAI 兼容转写端点
 * 对 wav 的接受面最广(硅基流动 SenseVoice 等音频模型多只收 wav/mp3),自编 44 字节头零依赖。
 * encodeWav 纯函数单独导出(单测锚:头字段/钳制/长度)。工作线程代码内联 Blob URL,免打包配置。
 */

/** Float32 单声道采样 → 16-bit PCM mono WAV(纯函数;采样值钳 [-1,1],负半轴 ×0x8000 正半轴 ×0x7fff) */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt 块长(PCM 固定 16)
  view.setUint16(20, 1, true); // 线性 PCM
  view.setUint16(22, 1, true); // 单声道
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // 字节率=rate×2B
  view.setUint16(32, 2, true); // 块对齐
  view.setUint16(34, 16, true); // 位深
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    o += 2;
  }
  return buffer;
}

export interface VoiceRecording {
  blob: ArrayBuffer;
  mime: string;
}

export interface VoiceRecorder {
  start(): Promise<void>;
  stop(): Promise<VoiceRecording>;
  abort(): void;
  /** 采集上限自动停(120s 防 runaway 录音);true=确因上限停(非人为) */
  onCap?: () => void;
}

/** AudioWorklet 处理器源(每 128 帧量子抛一帧 Float32;process 恒 true 保泵活) */
const WORKLET_SRC = `class SxPcmRec extends AudioWorkletProcessor{process(inputs){const ch=inputs[0]&&inputs[0][0];if(ch)this.port.postMessage(ch.slice(0));return true;}}registerProcessor('sx-pcm-rec',SxPcmRec);`;

/** 单次录音上限(秒):128 帧@48kHz≈2.7ms/量子,样本计数闸在 onmessage 侧 */
const CAP_SECONDS = 120;

export class PcmRecorder implements VoiceRecorder {
  onCap?: () => void;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private total = 0;
  private capped = false;
  private onChunk = (e: MessageEvent): void => {
    const ch = e.data as Float32Array;
    this.chunks.push(ch);
    this.total += ch.length;
    // 上限闸:到点只回调一次(owner 走 stop() 正常收束编码)
    if (!this.capped && this.total >= this.sampleRate * CAP_SECONDS) {
      this.capped = true;
      this.onCap?.();
    }
  };
  private sampleRate = 48000;

  async start(): Promise<void> {
    if (typeof navigator === 'undefined' || navigator.mediaDevices?.getUserMedia === undefined) {
      throw new Error('mediaDevices unavailable');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.sampleRate = ctx.sampleRate;
    const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    this.node = new AudioWorkletNode(ctx, 'sx-pcm-rec');
    this.node.port.onmessage = this.onChunk;
    this.source = ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.node);
    // 不连 destination:免监听回授啸叫;worklet 活性由 process 恒 true 保证
  }

  async stop(): Promise<VoiceRecording> {
    this.cleanup();
    const merged = new Float32Array(this.total);
    let o = 0;
    for (const c of this.chunks) {
      merged.set(c, o);
      o += c.length;
    }
    const rate = this.sampleRate;
    this.chunks = [];
    this.total = 0;
    this.capped = false;
    return { blob: encodeWav(merged, rate), mime: 'audio/wav' };
  }

  abort(): void {
    this.cleanup();
    this.chunks = [];
    this.total = 0;
    this.capped = false;
  }

  /** 停流/断源/关 ctx(幂等;不清 chunks——stop() 编码在 cleanup 之后取数) */
  private cleanup(): void {
    if (this.node !== null) {
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node = null;
    }
    this.source?.disconnect();
    this.source = null;
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
