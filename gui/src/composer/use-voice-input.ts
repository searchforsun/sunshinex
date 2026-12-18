import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { t } from '../i18n';
import { bytesToBase64 } from '../b64';
import { PcmRecorder } from './pcm-recorder';
import { VOICE_WAVE_BARS } from './VoiceWaveIndicator';
import type { VoiceRecorder } from './pcm-recorder';
import { registerVoiceResponder } from './voice-bus';
import { VOICE_STREAM_READY_TIMEOUT_MS, VOICE_STREAM_SAMPLE_RATE } from '../../../src/serve/voice-stream-wire';
import type { VoiceStreamChannel } from '../connection-types';

export type { VoiceRecorder };

/**
 * 语音输入钩子:引擎族单点,按配置与环境仲裁——
 * - 流式引擎(「默认支持流式」):voiceModels 有 enabled mode:'stream' 条目时优先——
 *   PCM 录音分片 → conn.openVoiceStream(/voice-stream WS) → daemon 中转 OpenAI Realtime
 *   transcription 会话,partial 实时替换在途分段(同 Web Speech interim 形态)、final 按句提交。
 *   失败(上游不兼容/网络)降级链:桌面=系统听写→批量转写;浏览器=Web Speech→批量转写。
 * - 浏览器形态(壳桥缺席):Web Speech API 流式听写(interim 实时显形);Chromium 静默断流自动续听;
 *   网络级致命错降级录音转写。
 * - 桌面壳形态:①系统听写(桥 voiceDictate,Win+H)②流式/批量转写(voiceModels 条目)。
 *   批量=PCM 录音(wav)→ conn.transcribeAudio → 首个 enabled mode:'batch' 条目,一次落框。
 * 门禁(「不存在语音模型配置则关闭语音输入开关」):voiceInput=on **且** voiceModels 有 enabled
 * 生效条目(activeBatch/activeStream 任一非 null)才可用——无任何语音模型配置=所有引擎一并关
 * (Win+H 桥与 Web Speech 不例外);settings 惰检 + config-changed 热跟随;失败按缺省关。
 * 听写文以起听光标(光标后)为锚合成进草稿;录音期用户手改草稿就地重锚(各引擎同 compose 单点,
 * 防下一帧合成把用户删除/输入覆盖回去)。
 */

/** Web Speech API 最小面(标准名与 Chromium 前缀同形,局部窄类型防全局类型漂移) */
interface VoiceRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: VoiceResultEvent) => void) | null;
  onerror: ((e: VoiceErrorEvent) => void) | null;
  onend: (() => void) | null;
}
interface VoiceResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}
interface VoiceErrorEvent {
  error: string;
}
type VoiceCtor = new () => VoiceRecognition;

const voiceCtor = (): VoiceCtor | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: VoiceCtor; webkitSpeechRecognition?: VoiceCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** 桌面壳桥(D33 单点声明,env-global.d.ts 同形;浏览器态缺席) */
const shellBridge = (): { voiceDictate?: () => void } | null =>
  typeof window === 'undefined' ? null : ((window as unknown as { sunshinex?: { voiceDictate?: () => void } }).sunshinex ?? null);

/** 桌面引擎 conn 结构面(minimal 接缝:Connection/WelcomeComposerConn 结构均满足;
 *  transcribeAudio/settings/onConfigChanged/openVoiceStream 可选——旧测试桩/降级面缺名按缺省关/不订阅处理) */
export interface VoiceConn {
  transcribeAudio?(body: { audio: string; mime: string; root?: string }): Promise<{ text: string }>;
  openVoiceStream?(root?: string): VoiceStreamChannel;
  settings?(root?: string): Promise<VoiceSettingsView | null>;
  onConfigChanged?(cb: (info: { resource: string }) => void): () => void;
}

/** 流式录音器结构面(PcmRecorder 结构满足;测试注入桩同形) */
export interface VoiceStreamRecorder {
  startStreaming(onChunk: (chunk: ArrayBuffer) => void, sampleRate: number): Promise<void>;
  stopStreaming(): void;
  abort(): void;
  onCap?: () => void;
  /** 录音电平回调(声波纹竖条;0..1,约 80ms 一帧) */
  onLevel?: (level: number) => void;
}

/** ASCII 词邻接缝合:左右任一侧含 CJK/标点/空白则直连,两侧都是 ASCII 词即补单空格(中英混排) */
const joinSp = (a: string, b: string): string => {
  if (a === '' || b === '') return a + b;
  return a + (/\w$/.test(a) && /^\w/.test(b) ? ' ' : '') + b;
};

/** 听写文合成纯函数:base[0..caret) + appended + interim + base[caret..);pin=合成段尾沿。
 *  空听写期(dict='')恒等 base(不误插空格);compose 与手改重锚共用单点防口径漂移 */
function composeDraft(base: string, caret: number, appended: string, interim: string): { text: string; pin: number } {
  const pre = base.slice(0, caret);
  const post = base.slice(caret);
  const dict = joinSp(appended, interim);
  const head = joinSp(pre, dict);
  const text = dict !== '' ? joinSp(head, post) : base;
  return { text, pin: head.length };
}

export interface VoiceInputDeps {
  /** 当前草稿(经 ref 桥供事件回调取当拍值) */
  readonly input: string;
  readonly setValue: Dispatch<SetStateAction<string>>;
  /** textarea 访问器(起听取光标/合成后钉位/手改重锚) */
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  /** 桌面引擎依赖(壳桥在场面必传;缺席=桌面视为不可用,按钮隐藏——三轮裁定③) */
  readonly conn?: VoiceConn;
  /** 录音器工厂(测试注入桩;缺省 PcmRecorder) */
  readonly recorderFactory?: () => VoiceRecorder;
  /** 流式录音器工厂(测试注入桩;缺省 PcmRecorder——同一类的流式形态) */
  readonly streamRecorderFactory?: () => VoiceStreamRecorder;
}

export interface VoiceInput {
  /** 环境是否可用(消费面 supported=false 即不渲染按钮;桌面为 settings 惰检结果) */
  readonly supported: boolean;
  readonly listening: boolean;
  /** 桌面引擎转写在途(收束后、文本落框前;按钮显 spinner) */
  readonly transcribing: boolean;
  /** 录音电平历史(声波纹条带;最后 16 帧 0..1,非录音态空数组) */
  readonly levels: readonly number[];
  /** 失败短提示(非空=气泡在钮上方,6s 自清) */
  readonly error: string | null;
  readonly toggle: () => void;
}

/** settings 视图共享缓存(按 conn 实例 WeakMap;四输入面挂载共享一次拉取,不逐面打点——
 *  App.test settingsCalls 序列钉子依赖此单次口径;config-changed 即失效重拉) */
interface VoiceSettingsView {
  voiceModels?: { activeBatch?: string | null; activeStream?: string | null };
  keys?: Array<{ key: string; value: string | null }>;
}
const settingsCache = new WeakMap<object, Promise<VoiceSettingsView | null>>();
const getSettingsCached = (conn: VoiceConn): Promise<VoiceSettingsView | null> => {
  const cached = settingsCache.get(conn);
  if (cached !== undefined) return cached;
  const p = (typeof conn.settings === 'function' ? conn.settings() : Promise.resolve(null)).catch(() => null);
  settingsCache.set(conn, p);
  return p;
};

export function useVoiceInput(deps: VoiceInputDeps): VoiceInput {  const { input, setValue, inputRef } = deps;
  /** 最新值桥(事件回调闭包恒取当拍草稿/setter,不钉旧值;赋值即生效,无需 effect) */
  const liveRef = useRef({ input, setValue, inputRef });
  liveRef.current = { input, setValue, inputRef };
  const desktop = shellBridge() !== null;
  // 可用性统一惰检(「提供开关,默认不开启」):voiceInput=on 且引擎各自
  // 能力到位才可用——settings 拉取落地前 false(按钮不渲染,无闪现);缺 settings 面=缺省关
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const transcribingRef = useRef(false);
  transcribingRef.current = transcribing;
  const [levels, setLevels] = useState<number[]>([]);
  /** 电平帧入队(声波纹:保最后 VOICE_WAVE_BARS 帧,新帧右端尾追、旧帧左移=右到左流动) */
  const pushLevel = useCallback((lv: number): void => {
    setLevels((prev) => [...prev.slice(-(VOICE_WAVE_BARS - 1)), lv]);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<VoiceRecognition | null>(null);
  const pcmRef = useRef<VoiceRecorder | null>(null);
  /** 流式引擎在途面:通道+录音器双柄(null=未在途) */
  const streamRef = useRef<VoiceStreamChannel | null>(null);
  const streamRecRef = useRef<VoiceStreamRecorder | null>(null);
  /** 流式引擎可用(activeStream 条目在场且通道面在座)——settings 惰检写,toggle 仲裁读 */
  const streamActiveRef = useRef(false);
  /** 期望在听闸:true=Web Speech onend 自动续听;false=用户收束/致命错,不再续 */
  const wantRef = useRef(false);
  /** 浏览器降级闸:Web Speech 网络级致命错(network/service 拒绝)后置 true——后续 toggle 直走
   *  录音转写,不再反复试打不通的实时听写(国内谷歌语音不可达的常态路径) */
  const webBatchRef = useRef(false);
  /** 起听快照+插入锚:合成面 = base[0..caret) + appended + interim + base[caret..) */
  const baseRef = useRef('');
  const caretRef = useRef(0);
  const appendedRef = useRef('');
  const interimRef = useRef('');

  /** 待钉位(compose 写入后 React 提交再落钉——受控 textarea 重渲会把选区推到末尾,rAF 单次
   *  可能与提交竞态导致钉位丢失,故以 useLayoutEffect 在提交后兜底重钉) */
  const pendingPinRef = useRef<number | null>(null);

  /** 听写文合成进草稿(插在起听光标锚位,光标钉在合成段尾沿;rAF+提交后兜底双保险)——各引擎共用单点 */
  const compose = useCallback((interim: string): void => {
    const { setValue: set, inputRef: ta } = liveRef.current;
    const { text, pin: pinAt } = composeDraft(baseRef.current, caretRef.current, appendedRef.current, interim);
    pendingPinRef.current = pinAt;
    set(text);
    const pin = (): void => {
      const el = ta.current;
      if (el !== null) el.setSelectionRange(pinAt, pinAt);
    };
    // rAF 缺席环境(jsdom 等):同步兜底钉位(受控提交重置光标的回归面仅影响钉点精度,不影响文本)
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(pin);
    else pin();
  }, []);

  // React 提交后落钉(受控 textarea 重渲把选区推到末尾时,提交后的 effect 再钉回目标位)
  useLayoutEffect(() => {
    const p = pendingPinRef.current;
    if (p === null) return;
    pendingPinRef.current = null;
    const el = liveRef.current.inputRef.current;
    if (el !== null) el.setSelectionRange(p, p);
  });

  /** 录音期用户手改草稿或移动光标:就地重锚(当前草稿为新基、沿用户当前位置续写、清在途分段)——
   *  ① 草稿值被改(删除/输入)→ 重锚防下一帧合成用旧 base 快照回填被删内容(「删都删不掉」根因);
   *  ② 仅光标被移动(未改值)→ 按新光标重锚(否则听写仍落在旧锚位=「跑到最后」)
   *  合成面自带钉位=composeDraft.pin,与当前选区比对即区分用户移动;各引擎在每帧合成前先过此闸 */
  const reanchorIfEdited = useCallback((): void => {
    const cur = liveRef.current.inputRef.current;
    if (cur === null) return;
    const { text: expected, pin } = composeDraft(baseRef.current, caretRef.current, appendedRef.current, interimRef.current);
    const selStart = cur.selectionStart ?? cur.value.length;
    const selEnd = cur.selectionEnd ?? selStart;
    if (cur.value !== expected || selStart !== pin || selEnd !== pin) {
      baseRef.current = cur.value;
      caretRef.current = selEnd;
      appendedRef.current = '';
      interimRef.current = '';
    }
  }, []);

  const start = useCallback((): void => {
    // 桌面引擎在 stop 分支收束;此处 Web Speech 起听
    const Ctor = voiceCtor();
    if (Ctor === null) {
      setError(t('Voice input is not available in this environment — use the browser form (Chrome/Edge)', '当前环境不支持语音识别 — 请用浏览器形态(Chrome/Edge)'));
      return;
    }
    const el = liveRef.current.inputRef.current;
    if (el !== null && el.disabled) return; // 输入面封禁(断连/播种中)不起听
    const value = el?.value ?? liveRef.current.input;
    baseRef.current = value;
    caretRef.current = el?.selectionEnd ?? value.length;
    appendedRef.current = '';
    interimRef.current = '';
    setError(null);
    wantRef.current = true;
    setListening(true);
    let rec = recRef.current;
    if (rec === null) {
      rec = new Ctor();
      rec.lang = typeof navigator !== 'undefined' && navigator.language !== '' ? navigator.language : 'zh-CN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => {
        reanchorIfEdited(); // 录音期手改草稿:就地重锚
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i]!;
          const seg = r[0]?.transcript ?? '';
          if (r.isFinal) {
            const chunk = seg.trim();
            if (chunk !== '') appendedRef.current = joinSp(appendedRef.current, chunk);
          } else {
            interim += seg;
          }
        }
        interimRef.current = interim;
        compose(interim);
      };
      rec.onerror = (e) => {
        // no-speech(静默超时)/aborted(引擎让位):非致命,交 onend 续听闸
        if ((e.error === 'no-speech' || e.error === 'aborted') && wantRef.current) return;
        wantRef.current = false;
        setListening(false);
        // 实时识别服务不可达(谷歌语音网络异常/service 拒绝——国内网络常态):有转写通道即无缝
        // 降级为录音转写(expose 隧道 https 下麦克风可用),本拍自动起录,用户无感切换
        if ((e.error === 'network' || e.error === 'service-not-allowed') && typeof deps.conn?.transcribeAudio === 'function') {
          webBatchRef.current = true;
          void startBatch().then((ok) => {
            if (ok) setError(t('Real-time dictation unavailable — switched to record-and-transcribe; click the mic again to finish', '实时听写不可用 — 已切换录音转写,说完点语音钮收束'));
          });
          return;
        }
        setError(voiceErrorText(e.error));
      };
      rec.onend = () => {
        if (!wantRef.current) return;
        try {
          rec!.start();
        } catch {
          /* 续启竞窗(已在途):丢拍即可 */
        }
      };
      recRef.current = rec;
    }
    try {
      rec.start();
    } catch {
      /* 已在听(重复 start 掷 InvalidStateError):幂等忽略 */
    }
  }, [compose, reanchorIfEdited, deps.conn]);

  const stop = useCallback((): void => {
    wantRef.current = false;
    setListening(false);
    // 半截中间结果不回收:它已实时显形在框里,留在原地即用户所见(下次起听重锚自动并入正文)
    try {
      recRef.current?.stop();
    } catch {
      /* 引擎已自停 */
    }
  }, []);

  // ---- 录音转写引擎(桌面备选 / 浏览器 Web Speech 不可达时的降级):录音 → daemon 转写 →
  // 文本落框(无 interim,批量一次落) ----
  const startBatch = useCallback(async (): Promise<boolean> => {
    const conn = deps.conn;
    if (conn === undefined || typeof conn.transcribeAudio !== 'function') {
      // 无识别 API 也无转写通道:如实提示(旧降级文案;有通道时 mic/HTTPS 错误在下方各自分流)
      setError(t('Voice input is not available in this environment — use the browser form (Chrome/Edge)', '当前环境不支持语音识别 — 请用浏览器形态(Chrome/Edge)'));
      return false;
    }
    const el = liveRef.current.inputRef.current;
    if (el !== null && el.disabled) return false; // 输入面封禁(断连/播种中)不起录
    const value = el?.value ?? liveRef.current.input;
    baseRef.current = value;
    caretRef.current = el?.selectionEnd ?? value.length;
    appendedRef.current = '';
    interimRef.current = '';
    setError(null);
    const rec = deps.recorderFactory !== undefined ? deps.recorderFactory() : new PcmRecorder();
    pcmRef.current = rec;
    rec.onLevel = pushLevel;
    try {
      await rec.start();
    } catch (e) {
      pcmRef.current = null;
      const msg = e instanceof Error ? e.message : String(e);
      // 权限拒绝/无麦克风:Chromium NotAllowedError/NotFoundError 家族按文案分流,其余原样透出
      // 分流顺序固定:mediaDevices(非安全上下文)先于 device 判定——'mediaDevices' 词面含 'device'
      setError(/denied|permission/i.test(msg) ? t('Microphone permission denied — allow mic access and retry', '麦克风权限被拒 — 允许麦克风后重试') : /mediaDevices/i.test(msg) ? t('Microphone unavailable on this page — requires HTTPS (or localhost)', '当前页面无法用麦克风 — 需 HTTPS 或本机页面') : /find|not.*available|device/i.test(msg) ? t('No microphone found', '未检测到麦克风') : msg.slice(0, 120));
      return false;
    }
    rec.onCap = () => {
      void stopBatch();
    };
    setListening(true);
    setLevels(new Array<number>(VOICE_WAVE_BARS).fill(0)); // 声波纹初始平条(首帧电平前即显形)
    return true;
  }, [deps.conn, deps.recorderFactory, pushLevel]);

  const stopBatch = useCallback(async (): Promise<void> => {
    const rec = pcmRef.current;
    const conn = deps.conn;
    if (rec === null || conn === undefined || typeof conn.transcribeAudio !== 'function') return;
    pcmRef.current = null;
    setListening(false);
    setLevels([]);
    setTranscribing(true);
    try {
      const { blob, mime } = await rec.stop();
      const audio = bytesToBase64(new Uint8Array(blob));
      const out = await conn.transcribeAudio({ audio, mime });
      const text = out.text.trim();
      if (text !== '') {
        reanchorIfEdited();
        appendedRef.current = joinSp(appendedRef.current, text);
        compose('');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/503|not-configured/i.test(msg) ? t('Voice input not configured — Settings → Voice input', '语音输入未配置 — 设置 → 语音输入') : t('Transcription failed: ', '转写失败：') + msg.slice(0, 100));
    } finally {
      setTranscribing(false);
    }
  }, [deps.conn, compose, reanchorIfEdited]);

  // ---- 流式引擎(「默认支持流式」):voiceModels activeStream 在场时优先——/voice-stream WS 会话,
  // partial 实时替换在途分段(interim 同 Web Speech 形态)、final 按句提交 ----
  const streamCleanup = useCallback((): void => {
    streamRef.current = null;
    streamRecRef.current = null;
    setListening(false);
    setTranscribing(false);
    setLevels([]);
  }, []);

  const startStream = useCallback(async (): Promise<void> => {
    const conn = deps.conn;
    if (conn === undefined || typeof conn.openVoiceStream !== 'function') return;
    const el = liveRef.current.inputRef.current;
    if (el !== null && el.disabled) return; // 输入面封禁(断连/播种中)不起流
    const value = el?.value ?? liveRef.current.input;
    baseRef.current = value;
    caretRef.current = el?.selectionEnd ?? value.length;
    appendedRef.current = '';
    interimRef.current = '';
    setError(null);
    setListening(true);
    const ch = conn.openVoiceStream();
    streamRef.current = ch;
    let settled = false;
    let ready = false;
    ch.onClose(() => {
      if (settled) return;
      settled = true;
      streamCleanup();
    });
    const failOver = (copy: { en: string; zh: string }): void => {
      if (settled) return;
      settled = true;
      try { ch.close(); } catch { /* 已死连接 */ }
      streamCleanup();
      // 降级链先行(startBatch 入口清错误面——其自身失败自出 HTTPS/权限文案),落地后补
      // 「不支持流式」切换说明(Web Speech 网络降级同序:降级通知后置)
      streamFallbackRef.current();
      setError(t(copy.en, copy.zh));
    };
    ch.onMessage((text) => {
      let f: { kind?: string; text?: string; error?: string; detail?: string };
      try {
        f = JSON.parse(text) as { kind?: string; text?: string; error?: string; detail?: string };
      } catch {
        return; // 非 JSON 帧忽略
      }
      if (f.kind === 'ready') {
        ready = true;
        void (async (): Promise<void> => {
          const rec = deps.streamRecorderFactory !== undefined ? deps.streamRecorderFactory() : new PcmRecorder();
          streamRecRef.current = rec;
          rec.onCap = () => { stopStreamRef.current(); };
          rec.onLevel = pushLevel;
          setLevels(new Array<number>(VOICE_WAVE_BARS).fill(0));
          try {
            await rec.startStreaming((chunk) => {
              const cur = streamRef.current;
              if (cur !== null) cur.sendAudio(chunk);
            }, VOICE_STREAM_SAMPLE_RATE);
          } catch (e) {
            settled = true;
            try { ch.close(); } catch { /* 已死连接 */ }
            streamCleanup();
            const msg = e instanceof Error ? e.message : String(e);
            setError(/denied|permission/i.test(msg) ? t('Microphone permission denied — allow mic access and retry', '麦克风权限被拒 — 允许麦克风后重试') : /find|not.*available|device/i.test(msg) ? t('No microphone found', '未检测到麦克风') : msg.slice(0, 120));
          }
        })();
        return;
      }
      if (f.kind === 'partial') {
        reanchorIfEdited();
        interimRef.current = f.text ?? '';
        compose(interimRef.current);
        return;
      }
      if (f.kind === 'final') {
        const seg = (f.text ?? '').trim();
        if (seg !== '') {
          reanchorIfEdited();
          appendedRef.current = joinSp(appendedRef.current, seg);
          interimRef.current = '';
          compose('');
        }
        return;
      }
      if (f.kind === 'error') {
        failOver({
          en: `Streaming transcription failed${f.error !== undefined ? ` (${f.error}${f.detail !== undefined ? `: ${f.detail.slice(0, 80)}` : ''})` : ''} — voice model may not support streaming (OpenAI Realtime required); switched to fallback`,
          zh: `流式转写失败${f.error !== undefined ? `（${f.error}${f.detail !== undefined ? `：${f.detail.slice(0, 80)}` : ''}）` : ''}——语音模型可能不支持流式(需 OpenAI Realtime 兼容端点)，已切换备用引擎`,
        });
      }
    });
    ch.send(JSON.stringify({ kind: 'start' }));
    // ready 守护:共享常量大于 daemon 连接超时(daemon 超时会回 error 帧);超时=报「不支持」并降级
    // 降级先行再补说明(降级链入口清错误面,顺序同 failOver)
    setTimeout(() => {
      if (settled || ready) return;
      settled = true;
      try { ch.close(); } catch { /* 已死连接 */ }
      streamCleanup();
      streamFallbackRef.current();
      setError(t('Voice model did not start streaming (requires an OpenAI Realtime-compatible endpoint) — switched to fallback', '语音模型未进入流式(需 OpenAI Realtime 兼容端点)——已切换备用引擎'));
    }, VOICE_STREAM_READY_TIMEOUT_MS);
  }, [deps.conn, deps.streamRecorderFactory, compose, reanchorIfEdited, streamCleanup, pushLevel]);

  const stopStream = useCallback((): void => {
    const ch = streamRef.current;
    const rec = streamRecRef.current;
    if (ch === null && rec === null) return;
    setTranscribing(true);
    setLevels([]);
    if (rec !== null) rec.stopStreaming();
    streamRecRef.current = null;
    if (ch !== null) {
      // stop 帧 → daemon commit 冲刷 → final 回推 → 上游关连接(onClose 收尾);守护 10s 强清
      // (须大于 daemon stop 宽限 8s——上游滞后时 completed 可晚至数秒)
      ch.send(JSON.stringify({ kind: 'stop' }));
      setTimeout(() => {
        if (streamRef.current === ch) {
          try { ch.close(); } catch { /* 已死连接 */ }
          streamCleanup();
        }
      }, 10000);
    } else {
      streamCleanup();
    }
  }, [streamCleanup]);

  /** 流式降级链 ref 桥(startStream 闭包取当拍,不钉旧值) */
  const streamFallbackRef = useRef<() => void>(() => {});
  const stopStreamRef = useRef<() => void>(() => {});
  stopStreamRef.current = stopStream;

  // ---- 系统听写(桌面引擎①):聚焦输入框后唤起 Windows 语音键入——面板直接往焦点框逐字
  // 打字(实时),面板由系统管理(静音自动收束),壳层不做状态机 ----
  const startDictate = useCallback((): void => {
    const br = shellBridge();
    if (typeof br?.voiceDictate !== 'function') return;
    const el = liveRef.current.inputRef.current;
    if (el === null || el.disabled) return;
    el.focus(); // 听写文本落点=OS 键盘焦点,先钉输入框
    setError(null);
    try {
      br.voiceDictate();
    } catch (e) {
      setError(t('Failed to summon Windows voice typing', '系统听写唤起失败') + (e instanceof Error ? `: ${e.message.slice(0, 80)}` : ''));
    }
  }, []);

  /** 流式失败降级链:桌面=系统听写→批量转写;浏览器=Web Speech→批量转写(toggle 同序;
   *  ref 桥供 startStream 闭包取当拍) */
  const streamFallback = useCallback((): void => {
    if (desktop) {
      if (typeof shellBridge()?.voiceDictate === 'function') {
        startDictate();
        return;
      }
    } else if (!webBatchRef.current && voiceCtor() !== null) {
      start();
      return;
    }
    void startBatch();
  }, [desktop, startDictate, start, startBatch]);
  streamFallbackRef.current = streamFallback;

  const toggle = useCallback((): void => {
    // 流式引擎优先(「默认支持流式」):activeStream 在场且通道面在座——在途=收束,否则起流。
    // (门禁层=消费面按钮隐藏 supported=false + Alt+V 裁决面 supportedRef 闸 + daemon 双闸;
    //  toggle 本身不加闸:settings 惰检异步落地前 Web Speech 直启路径保持同步可用)
    if (streamActiveRef.current && typeof deps.conn?.openVoiceStream === 'function') {
      if (streamRef.current !== null || streamRecRef.current !== null) stopStream();
      else void startStream();
      return;
    }
    if (desktop) {
      // 引擎①:系统听写(桥有 voiceDictate)——零配置实时,面板由系统管理
      if (typeof shellBridge()?.voiceDictate === 'function') {
        startDictate();
        return;
      }
    } else if (!webBatchRef.current && voiceCtor() !== null) {
      // 浏览器:Web Speech 实时听写优先;网络级致命错已在 onerror 落 webBatchRef 并自动起录
      if (wantRef.current) stop();
      else start();
      return;
    }
    // 录音转写(桌面引擎② / 浏览器降级):转写在途再点=忽略(pcmRef 已收空,不守卫会误起第二段录音)
    if (pcmRef.current !== null) void stopBatch();
    else if (!transcribingRef.current) void startBatch();
  }, [desktop, start, stop, startBatch, stopBatch, startDictate, startStream, stopStream, deps.conn]);

  // 卸载收声(Web Speech abort;录音/流式 abort 丢弃半程音频;流式通道关连)
  useEffect(() => {
    return () => {
      wantRef.current = false;
      try {
        recRef.current?.abort();
      } catch {
        /* 引擎已自停 */
      }
      try {
        pcmRef.current?.abort();
      } catch {
        /* 录音已收 */
      }
      try {
        streamRecRef.current?.abort();
      } catch {
        /* 流式录音已收 */
      }
      try {
        streamRef.current?.close();
      } catch {
        /* 通道已关 */
      }
    };
  }, []);

  // 可用性判定(挂载一次 + settings 变更热跟随):总闸 voiceInput=on **且** voiceModels 有 enabled
  // 生效条目(activeBatch/activeStream 任一非 null)——「不存在语音模型配置则关闭语音输入开关」
  // (浏览器/桌面所有引擎一并管住,Win+H 桥与 Web Speech 不例外)。settings 缺面/拉取失败=缺省关。
  // config-changed(resource=settings)即失效缓存重检:设置页拨开关/改条目按钮即时显隐,无需刷新
  useEffect(() => {
    const conn = deps.conn;
    if (conn === undefined) return;
    let alive = true;
    const check = async (): Promise<void> => {
      const view = await getSettingsCached(conn);
      if (!alive) return;
      const keys = view?.keys ?? [];
      const on = keys.some((k) => k.key === 'voiceInput' && k.value === 'on');
      if (!on) {
        setSupported(false);
        return;
      }
      // 门禁:voiceModels 无任何 enabled 生效条目=强制关(用户裁定)
      const vm = view?.voiceModels;
      const hasModel = (vm?.activeBatch ?? null) !== null || (vm?.activeStream ?? null) !== null;
      if (!hasModel) {
        streamActiveRef.current = false;
        setSupported(false);
        return;
      }
      // 流式仲裁面:activeStream 在场且通道面在座=toggle 流式优先(「默认支持流式」)
      streamActiveRef.current = (vm?.activeStream ?? null) !== null && typeof conn.openVoiceStream === 'function';
      const canStream = streamActiveRef.current;
      const canBatch = typeof conn.transcribeAudio === 'function';
      if (!desktop) {
        // 浏览器:Web Speech(实时)或流式/录音转写兜底——expose 隧道 https 下麦克风可用
        setSupported(voiceCtor() !== null || canStream || canBatch);
        return;
      }
      // 桌面:系统听写(桥)或流式/批量转写(voiceModels 条目)任一在座即可用
      setSupported(typeof shellBridge()?.voiceDictate === 'function' || canStream || canBatch);
    };
    void check();
    const off = conn.onConfigChanged?.((info) => {
      if (info.resource !== 'settings') return;
      settingsCache.delete(conn);
      void check();
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [desktop, deps.conn]);

  // 快捷键裁决面('composer.voice',Alt+V 缺省):注册到 voice-bus,首问即答——本面可接手
  // (语音可用+textarea 在 DOM+非禁用+非 inert 隐藏页签)即 toggle 并消费键;否则让位下一面。
  // supported/toggle 经 ref 取当拍值(订阅一次,不随重渲重挂)
  const supportedRef = useRef(supported);
  supportedRef.current = supported;
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  useEffect(() => {
    return registerVoiceResponder(() => {
      if (!supportedRef.current) return false;
      const el = liveRef.current.inputRef.current;
      if (el === null || el.disabled) return false;
      if (el.closest('[inert]') !== null) return false; // keep-alive 隐藏页签(inert 面)
      toggleRef.current();
      return true;
    });
  }, []);

  // 错误气泡 6s 自清(短暂提示不打持久标)
  useEffect(() => {
    if (error === null) return;
    const h = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(h);
  }, [error]);

  return { supported, listening, transcribing, levels, error, toggle };
}

function voiceErrorText(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return t('Microphone permission denied — allow mic access and retry', '麦克风权限被拒 — 允许麦克风后重试');
    case 'audio-capture':
      return t('No microphone found', '未检测到麦克风');
    case 'network':
      return t('Speech service network error — check your connection', '语音识别网络异常 — 请检查网络');
    case 'language-not-supported':
      return t('Recognition language not supported', '当前语言不支持识别');
    default:
      return t('Voice recognition failed', '语音识别失败');
  }
}
