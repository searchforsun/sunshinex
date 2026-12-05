import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { t } from '../i18n';
import { PcmRecorder } from './pcm-recorder';
import type { VoiceRecorder } from './pcm-recorder';
import { registerVoiceResponder } from './voice-bus';

export type { VoiceRecorder };

/**
 * 语音输入钩子(2026-12-05):双引擎单点,按环境自动切换——
 * - 浏览器形态(壳桥缺席):Web Speech API(webkitSpeechRecognition)流式听写,interim 实时显形。
 *   Chromium 静默断流自动续听(wantRef 闸);致命错误(权限/无麦/网络)停听并出短提示。
 * - 桌面壳形态(壳桥 window.sunshinex 在场,Electron 缺 Google 语音服务):PCM 录音(wav)→
 *   conn.transcribeAudio → daemon 代理 → 配置厂商 /audio/transcriptions。批量转写无 interim:
 *   点击起录(律动),再点收束(转写中 spinner),文本一次落框;120s 上限自动收束。
 * 可用性(三轮裁定「语音不可使用就不显示按钮」):浏览器=API 在场;桌面=transcribeAudio 在座且
 * providers 任一持密钥(settings 惰检一次,失败按不可用)——消费面 supported=false 即不渲染按钮。
 * 听写文以起听光标为锚合成进草稿;录音期用户手改草稿就地重锚(两引擎同 compose 单点)。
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
const isShell = (): boolean => typeof window !== 'undefined' && (window as unknown as { sunshinex?: unknown }).sunshinex !== undefined;

/** 桌面引擎 conn 结构面(minimal 接缝:Connection/WelcomeComposerConn 结构均满足;
 *  transcribeAudio 可选——旧测试桩/降级面缺名=桌面不可用,守卫口径同 onConfigChanged 族;
 *  settings.providers 形状各家面宽窄不一——apiKeyPresent 为可用性判据,choices?: unknown 破弱型) */
export interface VoiceConn {
  transcribeAudio?(body: { audio: string; mime: string }): Promise<{ text: string }>;
  settings?(root?: string): Promise<{ providers?: { apiKeyPresent?: Record<string, boolean>; choices?: unknown }; keys?: Array<{ key: string; value: string | null }> }>;
}

/** ASCII 词邻接缝合:左右任一侧含 CJK/标点/空白则直连,两侧都是 ASCII 词即补单空格(中英混排) */
const joinSp = (a: string, b: string): string => {
  if (a === '' || b === '') return a + b;
  return a + (/\w$/.test(a) && /^\w/.test(b) ? ' ' : '') + b;
};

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
}

export interface VoiceInput {
  /** 环境是否可用(消费面 supported=false 即不渲染按钮;桌面为 settings 惰检结果) */
  readonly supported: boolean;
  readonly listening: boolean;
  /** 桌面引擎转写在途(收束后、文本落框前;按钮显 spinner) */
  readonly transcribing: boolean;
  /** 失败短提示(非空=气泡在钮上方,6s 自清) */
  readonly error: string | null;
  readonly toggle: () => void;
}

export function useVoiceInput(deps: VoiceInputDeps): VoiceInput {  const { input, setValue, inputRef } = deps;
  /** 最新值桥(事件回调闭包恒取当拍草稿/setter,不钉旧值;赋值即生效,无需 effect) */
  const liveRef = useRef({ input, setValue, inputRef });
  liveRef.current = { input, setValue, inputRef };
  const desktop = isShell();
  const [supported, setSupported] = useState((): boolean => !desktop && voiceCtor() !== null);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const transcribingRef = useRef(false);
  transcribingRef.current = transcribing;
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<VoiceRecognition | null>(null);
  const pcmRef = useRef<VoiceRecorder | null>(null);
  /** 期望在听闸:true=Web Speech onend 自动续听;false=用户收束/致命错,不再续 */
  const wantRef = useRef(false);
  /** 起听快照+插入锚:合成面 = base[0..caret) + appended + interim + base[caret..) */
  const baseRef = useRef('');
  const caretRef = useRef(0);
  const appendedRef = useRef('');
  const interimRef = useRef('');

  /** 听写文合成进草稿(光标钉在合成段尾沿;rAF 等受控重渲提交后再钉)——两引擎共用单点 */
  const compose = useCallback((interim: string): void => {
    const { setValue: set, inputRef: ta } = liveRef.current;
    const base = baseRef.current;
    const caret = caretRef.current;
    const pre = base.slice(0, caret);
    const post = base.slice(caret);
    // 空听写期不缝合(dict=''):草稿原样保留,光标居词中也不误插空格
    const dict = joinSp(appendedRef.current, interim);
    const head = joinSp(pre, dict);
    const text = dict !== '' ? joinSp(head, post) : base;
    set(text);
    const pin = (): void => {
      const el = ta.current;
      if (el !== null) el.setSelectionRange(head.length, head.length);
    };
    // rAF 缺席环境(jsdom 等):同步兜底钉位(受控提交重置光标的回归面仅影响钉点精度,不影响文本)
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(pin);
    else pin();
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
        // 录音期手改草稿:就地重锚(显形识别文已并入正文,新听写续写其后)
        const cur = liveRef.current.inputRef.current;
        if (cur !== null) {
          const expected = baseRef.current.slice(0, caretRef.current) + appendedRef.current + interimRef.current + baseRef.current.slice(caretRef.current);
          if (cur.value !== expected) {
            baseRef.current = cur.value;
            caretRef.current = cur.selectionEnd ?? cur.value.length;
            appendedRef.current = '';
          }
        }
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
  }, [compose]);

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

  // ---- 桌面引擎(壳桥在场):录音 → daemon 转写 → 文本落框(无 interim,批量一次落) ----
  const startDesktop = useCallback(async (): Promise<void> => {
    const conn = deps.conn;
    if (conn === undefined || typeof conn.transcribeAudio !== 'function') return;
    const el = liveRef.current.inputRef.current;
    if (el !== null && el.disabled) return; // 输入面封禁(断连/播种中)不起录
    const value = el?.value ?? liveRef.current.input;
    baseRef.current = value;
    caretRef.current = el?.selectionEnd ?? value.length;
    appendedRef.current = '';
    interimRef.current = '';
    setError(null);
    const rec = deps.recorderFactory !== undefined ? deps.recorderFactory() : new PcmRecorder();
    pcmRef.current = rec;
    try {
      await rec.start();
    } catch (e) {
      pcmRef.current = null;
      const msg = e instanceof Error ? e.message : String(e);
      // 权限拒绝/无麦克风:Chromium NotAllowedError/NotFoundError 家族按文案分流,其余原样透出
      setError(/denied|permission/i.test(msg) ? t('Microphone permission denied — allow mic access and retry', '麦克风权限被拒 — 允许麦克风后重试') : /find|not.*available|device/i.test(msg) ? t('No microphone found', '未检测到麦克风') : msg.slice(0, 120));
      return;
    }
    rec.onCap = () => {
      void stopDesktop();
    };
    setListening(true);
  }, [deps.conn, deps.recorderFactory]);

  const stopDesktop = useCallback(async (): Promise<void> => {
    const rec = pcmRef.current;
    const conn = deps.conn;
    if (rec === null || conn === undefined || typeof conn.transcribeAudio !== 'function') return;
    pcmRef.current = null;
    setListening(false);
    setTranscribing(true);
    try {
      const { blob, mime } = await rec.stop();
      const bytes = new Uint8Array(blob);
      let bin = '';
      const CH = 0x8000;
      for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode(...bytes.subarray(i, i + CH));
      const audio = btoa(bin);
      const out = await conn.transcribeAudio({ audio, mime });
      const text = out.text.trim();
      if (text !== '') {
        appendedRef.current = joinSp(appendedRef.current, text);
        compose('');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/503|not-configured|key-missing/i.test(msg) ? t('Voice transcription not configured — Settings → General → Voice transcription', '语音转写未配置 — 设置 → 通用 → 语音转写') : t('Transcription failed: ', '转写失败：') + msg.slice(0, 100));
    } finally {
      setTranscribing(false);
    }
  }, [deps.conn, compose]);

  const toggle = useCallback((): void => {
    if (desktop) {
      // 转写在途(transcribing)再点=忽略:pcmRef 已收空,不守卫会误起第二段录音
      if (pcmRef.current !== null) void stopDesktop();
      else if (!transcribingRef.current) void startDesktop();
      return;
    }
    if (wantRef.current) stop();
    else start();
  }, [desktop, start, stop, startDesktop, stopDesktop]);

  // 卸载收声(Web Speech abort;桌面录音 abort 丢弃半程音频)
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
    };
  }, []);

  // 桌面可用性惰检(挂载一次):transcribeAudio 在座且 providers 任一持密钥(settings 全局面;
  // 失败按不可用——三轮裁定「语音不可使用就不显示按钮」)
  useEffect(() => {
    if (!desktop) return;
    const conn = deps.conn;
    if (conn === undefined || typeof conn.transcribeAudio !== 'function') return;
    let alive = true;
    void conn
      .settings?.()
      .then((view) => {
        if (!alive) return;
        const keyed = Object.values(view.providers?.apiKeyPresent ?? {}).some((v) => v === true);
        const named = (view.keys ?? []).some((k) => k.key === 'transcribeProvider' && k.value !== null && k.value !== '');
        setSupported(keyed || named);
      })
      .catch(() => {
        if (alive) setSupported(false);
      });
    return () => {
      alive = false;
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

  return { supported, listening, transcribing, error, toggle };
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
