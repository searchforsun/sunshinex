import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { t } from '../i18n';

/**
 * 语音输入钩子(2026-12-05 语音输入轮):Web Speech API(SpeechRecognition/Chromium 前缀
 * webkitSpeechRecognition)单点。听写文以起听时光标为锚合成进草稿(final 落定、interim 实时
 * 显形,所见即所写);录音期用户手改草稿即就地重锚(已显形识别文并入正文,新听写续写其后)。
 * Chromium 静默断流自动续听(wantRef 闸);致命错误(权限/无麦/网络)停听并出短提示。
 * Electron 壳缺 Google 语音密钥通常以 network/service-not-allowed 收场——如实报错不装死;
 * 浏览器形态(Chrome/Edge)全量可用。jsdom 等无 API 环境 supported=false,按钮仍在(点击出
 * 「不支持」提示),状态矩阵与 e2e 断言稳定。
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
}

export interface VoiceInput {
  /** 环境是否带 Web Speech API(缺省=按钮仍在,点击出「不支持」提示) */
  readonly supported: boolean;
  readonly listening: boolean;
  /** 拾音失败短提示(非空=气泡在钮上方,6s 自清) */
  readonly error: string | null;
  readonly toggle: () => void;
}

export function useVoiceInput(deps: VoiceInputDeps): VoiceInput {
  const { input, setValue, inputRef } = deps;
  /** 最新值桥(事件回调闭包恒取当拍草稿/setter,不钉旧值;赋值即生效,无需 effect) */
  const liveRef = useRef({ input, setValue, inputRef });
  liveRef.current = { input, setValue, inputRef };
  const [supported] = useState((): boolean => voiceCtor() !== null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<VoiceRecognition | null>(null);
  /** 期望在听闸:true=onend 自动续听;false=用户收束/致命错,不再续 */
  const wantRef = useRef(false);
  /** 起听快照+插入锚:合成面 = base[0..caret) + appended + interim + base[caret..) */
  const baseRef = useRef('');
  const caretRef = useRef(0);
  const appendedRef = useRef('');
  const interimRef = useRef('');

  /** 听写文合成进草稿(光标钉在合成段尾沿;rAF 等受控重渲提交后再钉) */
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

  const toggle = useCallback((): void => {
    if (wantRef.current) stop();
    else start();
  }, [start, stop]);

  // 卸载收声(页签关/会话切:abort 立断,onend 续闸同步关)
  useEffect(() => {
    return () => {
      wantRef.current = false;
      try {
        recRef.current?.abort();
      } catch {
        /* 引擎已自停 */
      }
    };
  }, []);

  // 错误气泡 6s 自清(短暂提示不打持久标)
  useEffect(() => {
    if (error === null) return;
    const h = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(h);
  }, [error]);

  return { supported, listening, error, toggle };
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
