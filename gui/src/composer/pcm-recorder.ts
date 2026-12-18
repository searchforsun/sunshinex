/**
 * PCM 录音器(语音输入采集单点):getUserMedia + AudioContext + AudioWorklet 采集单声道 PCM,
 * 两形态——batch:停录合并编码 16-bit WAV(选 WAV 不选 MediaRecorder 默认 webm/opus:OpenAI 兼容
 * 转写端点对 wav 的接受面最广,自编 44 字节头零依赖);stream:线性重采样→按 200ms 粒度切
 * Int16LE 分片上行(voice-stream 归一契约音频面,采样率由调用方指定)。纯函数单独导出
 * (encodeWav/floatToInt16/resampleLinear 单测锚:头字段/钳制/长度/插值)。工作线程代码内联
 * Blob URL,免打包配置。
 */

/** 采样值 → 16-bit 整型（纯函数;钳 [-1,1],负半轴 ×0x8000 正半轴 ×0x7fff——encodeWav 与流式分片同源） */
export function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/** 线性插值重采样（纯函数;from=to 恒等复制,输出长度=round(n×to/from)——麦克风率→流式上行率） */
export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || samples.length === 0) return samples;
  const n = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const out = new Float32Array(n);
  const step = (samples.length - 1) / Math.max(1, n - 1);
  for (let i = 0; i < n; i++) {
    const pos = i * step;
    const i0 = Math.floor(pos);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = (samples[i0] ?? 0) * (1 - frac) + (samples[i1] ?? 0) * frac;
  }
  return out;
}

/** Float32 拼接（纯函数;流式残量滚存用） */
function concatF32(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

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
  const ints = floatToInt16(samples);
  let o = 44;
  for (let i = 0; i < ints.length; i++) {
    view.setInt16(o, ints[i]!, true);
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
  /** 电平回调(录音声波纹竖条):窗口聚合 RMS 归一到 0..1,约 80ms 报一帧 */
  onLevel?: (level: number) => void;
}

/** AudioWorklet 处理器源(每 128 帧量子抛一帧 Float32;process 恒 true 保泵活) */
const WORKLET_SRC = `class SxPcmRec extends AudioWorkletProcessor{process(inputs){const ch=inputs[0]&&inputs[0][0];if(ch)this.port.postMessage(ch.slice(0));return true;}}registerProcessor('sx-pcm-rec',SxPcmRec);`;

/** 单次录音上限(秒):128 帧@48kHz≈2.7ms/量子,样本计数闸在 onmessage 侧 */
const CAP_SECONDS = 120;

/** 流式分片时长(ms):重采样后按此粒度切 Int16 块上行(voice-stream 归一契约音频粒度) */
const STREAM_CHUNK_MS = 200;

export class PcmRecorder implements VoiceRecorder {
  onCap?: () => void;
  onLevel?: (level: number) => void;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private total = 0;
  private capped = false;
  /** 工作形态:batch=停录合并编码 WAV(缺省);stream=分片上行(不做 WAV,不攒 chunks) */
  private mode: 'batch' | 'stream' = 'batch';
  private streamSink: ((chunk: ArrayBuffer) => void) | null = null;
  private streamRate = 24000;
  /** 流式重采样残量(<一分片粒度,跨量子滚存) */
  private pending: Float32Array = new Float32Array(0);
  /** 电平聚合窗(声波纹):窗口内平方和/样本数,约 80ms 出一帧 0..1 */
  private levelSum = 0;
  private levelSamples = 0;
  private levelWindowAt = 0;
  private onChunk = (e: MessageEvent): void => {
    const ch = e.data as Float32Array;
    this.total += ch.length;
    if (this.onLevel !== undefined) {
      for (let i = 0; i < ch.length; i++) {
        const s = ch[i] ?? 0;
        this.levelSum += s * s;
      }
      this.levelSamples += ch.length;
      const now = Date.now();
      if (this.levelWindowAt === 0) this.levelWindowAt = now;
      if (now - this.levelWindowAt >= 80) {
        const rms = Math.sqrt(this.levelSum / Math.max(1, this.levelSamples));
        // 平方根压缩(人耳响度感):安静近 0,正常说话中段,大声拉满
        this.onLevel(Math.min(1, Math.sqrt(rms) * 2.5));
        this.levelSum = 0;
        this.levelSamples = 0;
        this.levelWindowAt = now;
      }
    }
    if (this.mode === 'stream' && this.streamSink !== null) {
      // 流式路径:线性重采样→攒满一分片粒度即切 Int16 上行,残量滚存
      const rs = resampleLinear(ch, this.sampleRate, this.streamRate);
      const merged = this.pending.length === 0 ? rs : concatF32(this.pending, rs);
      const chunkSamples = Math.max(1, Math.floor((this.streamRate * STREAM_CHUNK_MS) / 1000));
      let o = 0;
      for (; o + chunkSamples <= merged.length; o += chunkSamples) {
        this.streamSink(floatToInt16(merged.slice(o, o + chunkSamples)).buffer as ArrayBuffer);
      }
      this.pending = merged.slice(o);
    } else {
      this.chunks.push(ch);
    }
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

  /** 流式形态起录:同采集管线,分片粒度重采样上行(voice-stream 归一契约;不攒 WAV)。
   *  onChunk 收 Int16LE mono 的 ArrayBuffer(含 .buffer 视图,零拷贝直发 WS binary) */
  async startStreaming(onChunk: (chunk: ArrayBuffer) => void, targetRate: number): Promise<void> {
    this.mode = 'stream';
    this.streamSink = onChunk;
    this.streamRate = targetRate;
    this.pending = new Float32Array(0);
    await this.start();
  }

  /** 流式停录:停流断源(无 WAV 编码;残量丢弃——上游 VAD 已对已收分片负责) */
  stopStreaming(): void {
    this.cleanup();
    this.streamSink = null;
    this.pending = new Float32Array(0);
    this.total = 0;
    this.capped = false;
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
    this.pending = new Float32Array(0);
    this.streamSink = null;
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
