import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { setLanguage } from '../i18n';
import { installShortcutDispatcher } from '../shortcuts/dispatch';
import { useVoiceInput } from './use-voice-input';
import type { VoiceConn, VoiceRecorder, VoiceStreamRecorder } from './use-voice-input';
import type { VoiceStreamChannel } from '../connection-types';

/** useVoiceInput 直测(2026-12-05 语音输入轮):假 SpeechRecognition 注入 window,验「起听光标
 *  锚定合成/interim 实时显形/final 落定/中英空格缝合/收声保留/权限拒绝出提示」。判别力:光标
 *  锚位算错(恒追加框尾/漏缝合)即红。 */

interface FakeResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

class FakeRecognition {
  static latest: FakeRecognition | null = null;
  lang = '';
  continuous = false;
  interimResults = false;
  onresult: ((e: FakeResultEvent) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.latest = this;
  }
  start(): void {}
  stop(): void {}
  abort(): void {}
  emit(transcript: string, isFinal: boolean): void {
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] });
  }
  fail(code: string): void {
    this.onerror?.({ error: code });
  }
}

/** 桩 conn(总开关 on;门禁=voiceModels 有 enabled 生效条目——无条目=强制关;开关轮:可用性
 *  =voiceInput on+门禁+引擎能力,经 settings 惰检)。activeBatch 在场=门禁过、流式缺席
 *  (浏览器测试走 Web Speech/批量) */
const SETTINGS_CONN: VoiceConn = {
  settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: null } })),
  transcribeAudio: vi.fn(async () => ({ text: '' })),
};

function Harness({ conn = SETTINGS_CONN }: { conn?: VoiceConn } = {}): JSX.Element {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const voice = useVoiceInput({ input: text, setValue: setText, inputRef: ref, conn });
  return (
    <>
      <span role="note">{voice.supported ? 'voice-supported' : 'voice-unsupported'}</span>
      <textarea ref={ref} aria-label="ta" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" aria-label={voice.listening ? 'stop voice input' : 'voice input'} onClick={voice.toggle}>
        {voice.listening ? 'on' : 'off'}
      </button>
      {voice.error !== null && <div role="status">{voice.error}</div>}
    </>
  );
}

function ta(): HTMLTextAreaElement {
  return screen.getByLabelText('ta') as HTMLTextAreaElement;
}

/** jsdom KeyboardEvent 助手(shortcuts.test 同款:cancelable 显式,preventDefault 才落 defaultPrevented) */
const kd = (key: string, init: KeyboardEventInit = {}): KeyboardEvent =>
  new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });

beforeEach(() => {
  setLanguage('zh');
  FakeRecognition.latest = null;
  (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
});

afterEach(() => {
  delete (window as unknown as { sunshinex?: unknown }).sunshinex;
});

/** 桌面引擎测试面(壳桥在场):supported 可见性探针+录音器/转写注入桩 */
function DesktopHarness({ conn, recorder }: { conn: VoiceConn; recorder: VoiceRecorder }): JSX.Element {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const voice = useVoiceInput({ input: text, setValue: setText, inputRef: ref, conn, recorderFactory: () => recorder });
  return (
    <>
      <div role="note">{voice.supported ? 'supported' : 'unsupported'}</div>
      <textarea ref={ref} aria-label="ta" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" aria-label={voice.listening ? 'stop voice input' : 'voice input'} onClick={voice.toggle}>
        {voice.transcribing ? 'busy' : voice.listening ? 'on' : 'off'}
      </button>
      {voice.error !== null && <div role="status">{voice.error}</div>}
    </>
  );
}

describe('useVoiceInput 桌面引擎(壳桥在场)', () => {
  it('门禁:voiceInput on 但 voiceModels 无生效条目 → unsupported(「不存在语音模型配置则关闭语音输入开关」——消费面按钮隐藏,Alt+V 裁决面同闸)', async () => {
    const voiceDictate = vi.fn();
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined, voiceDictate };
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }] })), // 无 voiceModels 面=无配置
    };
    render(<DesktopHarness conn={conn} recorder={{ start: vi.fn(), stop: vi.fn(async () => ({ blob: new ArrayBuffer(8), mime: 'audio/wav' })), abort: vi.fn() }} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('unsupported'));
  });

  it('引擎① 系统听写(桥有 voiceDictate):门禁过(有条目)即可用,toggle 聚焦输入框并唤起', async () => {
    const voiceDictate = vi.fn();
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined, voiceDictate };
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: null } })),
    };
    render(<DesktopHarness conn={conn} recorder={{ start: vi.fn(), stop: vi.fn(async () => ({ blob: new ArrayBuffer(8), mime: 'audio/wav' })), abort: vi.fn() }} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported')); // 听写=有条目即用
    fireEvent.change(ta(), { target: { value: '前' } });
    ta().setSelectionRange(1, 1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    expect(document.activeElement).toBe(ta()); // 听写落点=OS 键盘焦点,先钉输入框
    expect(voiceDictate).toHaveBeenCalledTimes(1); // 唤起系统语音键入
    await act(async () => {});
  });

  it('引擎② 厂商批量转写(桥无 voiceDictate):录音→daemon 转写,无 interim 一次落框', async () => {
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined };
    const transcribeAudio = vi.fn(async () => ({ text: '桌面听写' }));
    const recorder: VoiceRecorder = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => ({ blob: new ArrayBuffer(8), mime: 'audio/wav' })),
      abort: vi.fn(),
    };
    const conn: VoiceConn = {
      transcribeAudio,
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'main', activeStream: null } })),
    };
    render(<DesktopHarness conn={conn} recorder={recorder} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    fireEvent.change(ta(), { target: { value: '前' } });
    ta().setSelectionRange(1, 1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' })); // 起录
    });
    expect(recorder.start).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'stop voice input' }).textContent).toBe('on');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop voice input' })); // 收束→转写
    });
    await waitFor(() => expect(ta().value).toBe('前桌面听写'));
    expect(transcribeAudio).toHaveBeenCalledWith({ audio: expect.any(String), mime: 'audio/wav' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'voice input' }).textContent).toBe('off')); // 转写完回闲
  });

  it('转写失败(503 未配置)→ 错误气泡指路设置页;无 voiceModels 生效条目 → 按钮不可用', async () => {
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined };
    const transcribeAudio = vi.fn(async () => {
      throw new Error('HTTP 503 transcribe-not-configured');
    });
    const recorder: VoiceRecorder = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => ({ blob: new ArrayBuffer(8), mime: 'audio/wav' })),
      abort: vi.fn(),
    };
    const conn: VoiceConn = {
      transcribeAudio,
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'main', activeStream: null } })),
    };
    render(<DesktopHarness conn={conn} recorder={recorder} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop voice input' }));
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('语音输入未配置'));
    // 门禁档:settings 无 voiceModels 面(无任何语音模型配置)=不可用
    const poor: VoiceConn = {
      transcribeAudio,
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }] })),
    };
    render(<DesktopHarness conn={poor} recorder={recorder} />);
    await waitFor(() => {
      const notes = screen.getAllByRole('note');
      expect(notes[notes.length - 1]!.textContent).toBe('unsupported');
    });
  });
});

describe('useVoiceInput(听写合成链)', () => {
  it('interim 实时显形+final 落定:光标在框尾,中文直连', () => {
    render(<Harness />);
    fireEvent.change(ta(), { target: { value: 'hello' } });
    ta().setSelectionRange(5, 5);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    const rec = FakeRecognition.latest;
    expect(rec).not.toBeNull();
    act(() => {
      rec!.emit('你好', false);
    });
    expect(ta().value).toBe('hello你好');
    act(() => {
      rec!.emit('你好', true);
    });
    expect(ta().value).toBe('hello你好');
  });

  it('ASCII 词邻接缝合单空格:CJK 直连不受影响', () => {
    render(<Harness />);
    fireEvent.change(ta(), { target: { value: 'hello' } });
    ta().setSelectionRange(5, 5);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    const rec = FakeRecognition.latest!;
    act(() => {
      rec.emit('world', true);
    });
    expect(ta().value).toBe('hello world');
    act(() => {
      rec.emit('again', true);
    });
    expect(ta().value).toBe('hello world again');
  });

  it('光标居中起听:听写插在光标锚位,后文原样保留(空听写期不误插空格)', () => {
    render(<Harness />);
    fireEvent.change(ta(), { target: { value: '前后文' } });
    ta().setSelectionRange(2, 2);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    const rec = FakeRecognition.latest!;
    act(() => {
      rec.emit('', false); // 空中间帧:合成面恒等,文本不被改写
    });
    expect(ta().value).toBe('前后文');
    act(() => {
      rec.emit('插入', true);
    });
    expect(ta().value).toBe('前后插入文');
  });

  it('录音期手改草稿(删除听写文):就地重锚,下一帧不回填被删内容', () => {
    render(<Harness />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    const rec = FakeRecognition.latest!;
    act(() => {
      rec.emit('你好', false);
    });
    expect(ta().value).toBe('你好');
    fireEvent.change(ta(), { target: { value: '' } }); // 用户删除听写文
    act(() => {
      rec.emit('世界', false);
    });
    expect(ta().value).toBe('世界'); // 旧快照不回填被删的「你好」
    act(() => {
      rec.emit('世界', true);
    });
    expect(ta().value).toBe('世界');
  });

  it('收声保留已显形文本,再起听重锚续写;权限拒绝出短提示并停听', () => {
    render(<Harness />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    const rec = FakeRecognition.latest!;
    act(() => {
      rec.emit('记下来', true);
    });
    expect(ta().value).toBe('记下来');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'stop voice input' }));
    });
    expect(screen.getByRole('button', { name: 'voice input' }).textContent).toBe('off');
    expect(ta().value).toBe('记下来');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    act(() => {
      FakeRecognition.latest!.fail('not-allowed');
    });
    expect(screen.getByRole('status').textContent).toContain('麦克风权限被拒');
    expect(screen.getByRole('button', { name: 'voice input' }).textContent).toBe('off');
  });

  it('钩子降级路径:无 API 但有转写通道 → 批量起录,jsdom 无 mediaDevices 出 HTTPS 提示', async () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    render(<Harness />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('HTTPS'));
  });

  it('桌面壳态(壳桥 window.sunshinex 在场):supported=false(Electron 缺语音服务,消费面不渲染)', () => {
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined };
    function SupportedProbe(): JSX.Element {
      const voice = useVoiceInput({ input: '', setValue: () => undefined, inputRef: { current: null } });
      return <div role="note">{voice.supported ? 'supported' : 'unsupported'}</div>;
    }
    render(<SupportedProbe />);
    expect(screen.getByRole('note').textContent).toBe('unsupported');
    delete (window as unknown as { sunshinex?: unknown }).sunshinex;
  });
});

describe('useVoiceInput 浏览器降级(Web Speech 不可达 → 录音转写;远程页/国内网络常态)', () => {
  /** 起听即 network 错的识别桩(模拟谷歌语音服务不可达) */
  class NetFailRec {
    static latest: NetFailRec | null = null;
    lang = '';
    continuous = false;
    interimResults = false;
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    constructor() {
      NetFailRec.latest = this;
    }
    start(): void {
      setTimeout(() => this.onerror?.({ error: 'network' }), 0);
    }
    stop(): void {}
    abort(): void {}
  }

  it('起听遇 network 致命错:自动降级录音转写(起录音机),收束后文本落框;降级闸后续直走批量', async () => {
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = NetFailRec;
    const transcribeAudio = vi.fn(async () => ({ text: '降级转写' }));
    const recorder: VoiceRecorder = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => ({ blob: new ArrayBuffer(8), mime: 'audio/wav' })),
      abort: vi.fn(),
    };
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: null } })),
      transcribeAudio,
    };
    function FallbackHarness(): JSX.Element {
      const [text, setText] = useState('');
      const ref = useRef<HTMLTextAreaElement | null>(null);
      const voice = useVoiceInput({ input: text, setValue: setText, inputRef: ref, conn, recorderFactory: () => recorder });
      return (
        <>
          <span role="note">{voice.supported ? 'voice-supported' : 'voice-unsupported'}</span>
          <textarea ref={ref} aria-label="ta" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="button" aria-label={voice.listening ? 'stop voice input' : 'voice input'} onClick={voice.toggle}>
            {voice.transcribing ? 'busy' : voice.listening ? 'on' : 'off'}
          </button>
          {voice.error !== null && <div role="status">{voice.error}</div>}
        </>
      );
    }
    render(<FallbackHarness />);
    await screen.findByText('voice-supported'); // API 在场即可用(降级兜底)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' })); // 起听→network 错→自动起录
    });
    await waitFor(() => expect(recorder.start).toHaveBeenCalled()); // 无缝切录音机
    expect(screen.getByRole('button', { name: 'stop voice input' }).textContent).toBe('on');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop voice input' })); // 收束→转写
    });
    await waitFor(() => expect(transcribeAudio).toHaveBeenCalled());
    await waitFor(() => expect(ta().value).toBe('降级转写'));
    // 降级闸:第二次点击直走批量(不再碰打不通的识别桩)
    expect(NetFailRec.latest).not.toBeNull();
    const callsBefore = NetFailRec.latest ? 1 : 0;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
    expect((NetFailRec.latest === null ? 0 : 1)).toBe(callsBefore); // 识别桩未被再次实例化
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop voice input' }));
    });
    await waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(2));
  });

  it('无识别 API 且无转写通道 → 「不支持」老文案', async () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    const noBatch: VoiceConn = { settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: null } })) };
    render(<Harness conn={noBatch} />);
    await screen.findByText('voice-unsupported');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('不支持语音识别'));
  });

  it('页面无 mediaDevices(非安全上下文/http 远程)→ 批量起录出 HTTPS 提示', async () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    const withBatch: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: null } })),
      transcribeAudio: vi.fn(async () => ({ text: 'x' })),
    };
    render(<Harness conn={withBatch} />);
    await screen.findByText('voice-supported'); // 转写通道在场即可用
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' })); // 直走批量→jsdom 无 mediaDevices
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('HTTPS'));
  });
});

describe('useVoiceInput 快捷键裁决(composer.voice/Alt+V 缺省,voice-bus 首问即答)', () => {
  it('可见面响应:Alt+V 起听并消费键;再按收束(键面与按钮点击同路 toggle)', async () => {
    const uninstall = installShortcutDispatcher();
    render(<Harness />);
    await screen.findByText('voice-supported'); // 等可用性惰检落地(开关轮:缺省关)
    const e1 = kd('v', { altKey: true });
    act(() => {
      window.dispatchEvent(e1); // act 包裹:setListening 的受控重渲同步落 DOM
    });
    expect(e1.defaultPrevented).toBe(true); // 已接手才拦截
    expect(FakeRecognition.latest).not.toBeNull(); // 起听了
    expect(screen.getByRole('button', { name: 'stop voice input' }).textContent).toBe('on');
    const e2 = kd('v', { altKey: true });
    act(() => {
      window.dispatchEvent(e2);
    });
    expect(screen.getByRole('button', { name: 'voice input' }).textContent).toBe('off');
    uninstall();
  });

  it('inert 隐藏页签(keep-alive)让位:不响应不消费', async () => {
    const uninstall = installShortcutDispatcher();
    function InertHarness(): JSX.Element {
      const [text, setText] = useState('');
      const ref = useRef<HTMLTextAreaElement | null>(null);
      const voice = useVoiceInput({ input: text, setValue: setText, inputRef: ref, conn: SETTINGS_CONN });
      return (
        <div ref={(el) => el?.setAttribute('inert', '')}>
          <textarea ref={ref} aria-label="ta" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="button" aria-label={voice.listening ? 'stop voice input' : 'voice input'} onClick={voice.toggle}>
            {voice.listening ? 'on' : 'off'}
          </button>
        </div>
      );
    }
    render(<InertHarness />);
    await act(async () => {}); // 等惰检微任务队列清空(结果与让位无关,仅求稳定)
    const e = kd('v', { altKey: true });
    act(() => {
      window.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(false); // 全员让位=放行不拦
    expect(screen.getByRole('button', { name: 'voice input' }).textContent).toBe('off');
    uninstall();
  });

  it('双面挂载:首个可见面独占响应,不双触发', async () => {
    const uninstall = installShortcutDispatcher();
    const one = render(<Harness />);
    const two = render(<Harness />);
    await waitFor(() => {
      expect(screen.getAllByText('voice-supported')).toHaveLength(2);
    });
    const e = kd('v', { altKey: true });
    act(() => {
      window.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(true);
    const btnOf = (c: { container: HTMLElement }, label: string): string =>
      (c.container.querySelector(`button[aria-label="${label}"]`)?.textContent ?? '');
    expect(btnOf(one, 'stop voice input')).toBe('on'); // 首面起听
    expect(btnOf(two, 'voice input')).toBe('off'); // 次面让位未动
    one.unmount();
    const e2 = kd('v', { altKey: true });
    act(() => {
      window.dispatchEvent(e2);
    });
    expect(btnOf(two, 'stop voice input')).toBe('on'); // 首面卸载后次面接手
    two.unmount();
    uninstall();
  });

  it('语音不可用(API 缺席且无转写通道):Alt+V 放行不拦(裁定③的键面延伸)', async () => {
    const uninstall = installShortcutDispatcher();
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    const noBatch: VoiceConn = { settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: null } })) };
    render(<Harness conn={noBatch} />);
    await screen.findByText('voice-unsupported'); // 惰检收口(API 缺席且无转写通道=不可用)
    const e = kd('v', { altKey: true });
    act(() => {
      window.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(false);
    uninstall();
  });
});

describe('useVoiceInput 流式引擎(「默认支持流式」:activeStream 在场即流式优先;门禁/降级链)', () => {
  /** /voice-stream 通道桩:收发记录+事件注入 */
  function fakeChannel(): VoiceStreamChannel & { sent: string[]; audio: ArrayBuffer[]; emit(t: string): void; end(): void } {
    const sent: string[] = [];
    const audio: ArrayBuffer[] = [];
    let msgCb: ((text: string) => void) | null = null;
    let closeCb: ((code: number) => void) | null = null;
    return {
      sent,
      audio,
      send: (frame) => { sent.push(frame); },
      sendAudio: (chunk) => { audio.push(chunk); },
      close: () => { closeCb?.(1000); },
      onMessage: (cb) => { msgCb = cb; return () => { msgCb = null; }; },
      onClose: (cb) => { closeCb = cb; return () => { closeCb = null; }; },
      emit: (text) => { msgCb?.(text); },
      end: () => { closeCb?.(1000); },
    };
  }

  /** 流式录音器桩:startStreaming 捕获 onChunk 供注入分片;stopStreaming 计数 */
  function fakeStreamRec(): VoiceStreamRecorder & { chunks: Array<(chunk: ArrayBuffer) => void>; stopCalls: number } {
    const rec = {
      chunks: [] as Array<(chunk: ArrayBuffer) => void>,
      stopCalls: 0,
      startStreaming: vi.fn(async function (this: { chunks: Array<(chunk: ArrayBuffer) => void> }, onChunk: (chunk: ArrayBuffer) => void, _rate: number): Promise<void> { rec.chunks.push(onChunk); }),
      stopStreaming: vi.fn(function (this: { stopCalls: number }): void { rec.stopCalls += 1; }),
      abort: vi.fn(),
    };
    return rec;
  }

  /** 流式测试面:DesktopHarness + streamRecorderFactory(桌面/浏览器同形);
   *  recorder=批量降级录音器桩(流式失败降级批量时消费,缺省=PcmRecorder→jsdom 无 mediaDevices) */
  function StreamHarness({ conn, rec, recorder }: { conn: VoiceConn; rec: VoiceStreamRecorder; recorder?: VoiceRecorder }): JSX.Element {
    const [text, setText] = useState('');
    const ref = useRef<HTMLTextAreaElement | null>(null);
    const voice = useVoiceInput({ input: text, setValue: setText, inputRef: ref, conn, streamRecorderFactory: () => rec, ...(recorder !== undefined ? { recorderFactory: () => recorder } : {}) });
    return (
      <>
        <div role="note">{voice.supported ? 'supported' : 'unsupported'}</div>
        <textarea ref={ref} aria-label="ta" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="button" aria-label={voice.listening ? 'stop voice input' : 'voice input'} onClick={voice.toggle}>
          {voice.transcribing ? 'busy' : voice.listening ? 'on' : 'off'}
        </button>
        {voice.error !== null && <div role="status">{voice.error}</div>}
      </>
    );
  }

  it('起流→ready 起录音→partial 实时显形→final 落定;stop 发 stop 帧+停录音', async () => {
    const ch = fakeChannel();
    const rec = fakeStreamRec();
    const openVoiceStream = vi.fn(() => ch);
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: 'rt' } })),
      openVoiceStream,
      transcribeAudio: vi.fn(async () => ({ text: '' })),
    };
    render(<StreamHarness conn={conn} rec={rec} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' })); // 起流
    });
    await waitFor(() => expect(ch.sent).toContain(JSON.stringify({ kind: 'start' }))); // start 帧
    ch.emit(JSON.stringify({ kind: 'ready' }));
    await waitFor(() => expect(rec.startStreaming).toHaveBeenCalled()); // ready 后起录音
    rec.chunks.forEach((emit) => emit(new ArrayBuffer(8))); // 录音分片→通道 binary
    expect(ch.audio.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'partial', text: '你好' }));
    });
    expect(ta().value).toBe('你好'); // partial 实时显形(compose 为 setState,act 后可断言)
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'final', text: '你好世界' }));
    });
    expect(ta().value).toBe('你好世界'); // final 落定
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop voice input' })); // 收束
    });
    expect(rec.stopStreaming).toHaveBeenCalled();
    expect(ch.sent).toContain(JSON.stringify({ kind: 'stop' })); // stop 帧(commit 冲刷由 daemon 侧做)
    ch.end();
    await waitFor(() => expect(screen.getByRole('button', { name: 'voice input' }).textContent).toBe('off'));
  });

  it('流式优先仲裁:activeStream 在场时桌面壳也起流,不走系统听写', async () => {
    const voiceDictate = vi.fn();
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined, voiceDictate };
    const ch = fakeChannel();
    const rec = fakeStreamRec();
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: null, activeStream: 'rt' } })),
      openVoiceStream: vi.fn(() => ch),
    };
    render(<StreamHarness conn={conn} rec={rec} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await waitFor(() => expect(ch.sent).toContain(JSON.stringify({ kind: 'start' })));
    expect(voiceDictate).not.toHaveBeenCalled(); // 流式优先:听写桥未动
  });

  it('上游 error 帧 → 报「不支持流式」并降级批量(浏览器形态起录音机)', async () => {
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined }; // 桌面无听写桥
    const ch = fakeChannel();
    const rec = fakeStreamRec();
    const openVoiceStream = vi.fn(() => ch);
    const batchRec: VoiceRecorder = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => ({ blob: new ArrayBuffer(8), mime: 'audio/wav' })),
      abort: vi.fn(),
    };
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: 'rt' } })),
      openVoiceStream,
      transcribeAudio: vi.fn(async () => ({ text: '降级批量' })),
    };
    render(<StreamHarness conn={conn} rec={rec} recorder={batchRec} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' })); // 起流
    });
    await waitFor(() => expect(ch.sent).toContain(JSON.stringify({ kind: 'start' })));
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'error', error: 'voice-stream-failed', detail: 'HTTP 404' }));
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('不支持流式'));
    await waitFor(() => expect(batchRec.start).toHaveBeenCalled()); // 降级链:批量起录(语义连续,不丢话)
    expect(openVoiceStream).toHaveBeenCalledTimes(1); // 本拍只开一次流
  });

  it('ready 超时(端点不兼容无响应)→ 报「未进入流式」并降级', async () => {
    vi.useFakeTimers();
    try {
      delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition; // 降级链直走批量(浏览器)
      delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
      const ch = fakeChannel();
      const rec = fakeStreamRec();
      const batchRec: VoiceRecorder = {
        start: vi.fn(async () => undefined),
        stop: vi.fn(async () => ({ blob: new ArrayBuffer(8), mime: 'audio/wav' })),
        abort: vi.fn(),
      };
      const conn: VoiceConn = {
        settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: 'rt' } })),
        openVoiceStream: vi.fn(() => ch),
        transcribeAudio: vi.fn(async () => ({ text: 'x' })),
      };
      render(<StreamHarness conn={conn} rec={rec} recorder={batchRec} />);
      await act(async () => {}); // 惰检(fake timers 下微任务手动清)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
      });
      expect(ch.sent).toContain(JSON.stringify({ kind: 'start' }));
      await act(async () => {
        vi.advanceTimersByTime(12_100); // ready 守护到点（共享常量=daemon 连接超时 10s + 2s 余量）
      });
      expect(screen.getByRole('status').textContent).toContain('未进入流式');
      expect(batchRec.start).toHaveBeenCalled(); // 降级批量
    } finally {
      vi.useRealTimers();
    }
  });

  it('ready 后录音器起录失败 → 关流通道并报错，不留悬空上游会话', async () => {
    const ch = fakeChannel();
    const closeSpy = vi.spyOn(ch, 'close');
    const rec: VoiceStreamRecorder & { chunks: Array<(chunk: ArrayBuffer) => void>; stopCalls: number } = {
      chunks: [],
      stopCalls: 0,
      startStreaming: vi.fn(async () => { throw new Error('NotAllowedError: permission denied'); }),
      stopStreaming: vi.fn(),
      abort: vi.fn(),
    };
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: null, activeStream: 'rt' } })),
      openVoiceStream: vi.fn(() => ch),
    };
    render(<StreamHarness conn={conn} rec={rec} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await waitFor(() => expect(ch.sent).toContain(JSON.stringify({ kind: 'start' })));
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'ready' }));
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('麦克风权限被拒'));
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('声波纹:录音器 onLevel 回调驱动 levels(初始平条 14 帧,新帧右端尾追;停录清空)', async () => {
    const ch = fakeChannel();
    const rec = fakeStreamRec();
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: null, activeStream: 'rt' } })),
      openVoiceStream: vi.fn(() => ch),
    };
    function LevelsProbe(): JSX.Element {
      const [text, setText] = useState('');
      const ref = useRef<HTMLTextAreaElement | null>(null);
      const voice = useVoiceInput({ input: text, setValue: setText, inputRef: ref, conn, streamRecorderFactory: () => rec });
      return (
        <>
          <div role="note">{`${voice.supported ? 's' : 'u'}|${voice.levels.length}|${voice.levels.join(',')}`}</div>
          <textarea ref={ref} aria-label="ta" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="button" aria-label={voice.listening ? 'stop voice input' : 'voice input'} onClick={voice.toggle}>x</button>
        </>
      );
    }
    render(<LevelsProbe />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('s|0|'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await waitFor(() => expect(ch.sent).toContain(JSON.stringify({ kind: 'start' })));
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'ready' }));
    });
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('s|14|' + '0,'.repeat(13) + '0')); // 初始平条
    await act(async () => {
      rec.onLevel?.(0.8);
    });
    expect(screen.getByRole('note').textContent).toBe('s|14|' + '0,'.repeat(12) + '0,0.8'); // 新帧右端尾追
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop voice input' }));
    });
    expect(screen.getByRole('note').textContent).toBe('s|0|'); // 停录清空
  });

  it('流式录音期手改草稿(删除听写文):就地重锚,下一帧 partial 不回填被删内容', async () => {
    const ch = fakeChannel();
    const rec = fakeStreamRec();
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: null, activeStream: 'rt' } })),
      openVoiceStream: vi.fn(() => ch),
    };
    render(<StreamHarness conn={conn} rec={rec} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await waitFor(() => expect(ch.sent).toContain(JSON.stringify({ kind: 'start' })));
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'ready' }));
    });
    await waitFor(() => expect(rec.startStreaming).toHaveBeenCalled());
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'partial', text: '你好' }));
    });
    expect(ta().value).toBe('你好');
    fireEvent.change(ta(), { target: { value: '' } }); // 录音期删除听写文
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'partial', text: '世界' }));
    });
    expect(ta().value).toBe('世界'); // 不回填被删的「你好」
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'final', text: '世界' }));
    });
    expect(ta().value).toBe('世界');
  });

  it('录音期仅移动光标(不改值):按新光标位置重锚续写(不跑回旧锚位/末尾)', async () => {
    const ch = fakeChannel();
    const rec = fakeStreamRec();
    const conn: VoiceConn = {
      settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: null, activeStream: 'rt' } })),
      openVoiceStream: vi.fn(() => ch),
    };
    render(<StreamHarness conn={conn} rec={rec} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await waitFor(() => expect(ch.sent).toContain(JSON.stringify({ kind: 'start' })));
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'ready' }));
    });
    await waitFor(() => expect(rec.startStreaming).toHaveBeenCalled());
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'partial', text: '你好' }));
    });
    expect(ta().value).toBe('你好');
    await act(async () => {}); // 冲刷 compose 钉位(rAF)
    ta().setSelectionRange(0, 0); // 仅移动光标到开头(不改值)
    await act(async () => {
      ch.emit(JSON.stringify({ kind: 'partial', text: '世界' }));
    });
    expect(ta().value).toBe('世界你好'); // 按新光标位置插入
  });
});
