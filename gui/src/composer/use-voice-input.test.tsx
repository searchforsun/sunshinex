import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { setLanguage } from '../i18n';
import { installShortcutDispatcher } from '../shortcuts/dispatch';
import { useVoiceInput } from './use-voice-input';
import type { VoiceConn, VoiceRecorder } from './use-voice-input';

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

function Harness(): JSX.Element {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const voice = useVoiceInput({ input: text, setValue: setText, inputRef: ref });
  return (
    <>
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

describe('useVoiceInput 桌面引擎(壳桥在场:录音→daemon 转写,无 interim 一次落框)', () => {
  it('providers 任一持密钥 → supported;转写链:起录→收束→文本合成进草稿光标锚位', async () => {
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined };
    const transcribeAudio = vi.fn(async () => ({ text: '桌面听写' }));
    const recorder: VoiceRecorder = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => ({ blob: new ArrayBuffer(8), mime: 'audio/wav' })),
      abort: vi.fn(),
    };
    const conn: VoiceConn = {
      transcribeAudio,
      settings: vi.fn(async () => ({ providers: { apiKeyPresent: { main: true } } })),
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

  it('转写失败(503 未配置)→ 错误气泡指路设置页;providers 零持密钥 → 按钮不可用', async () => {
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
      settings: vi.fn(async () => ({ providers: { apiKeyPresent: { main: true } } })),
    };
    render(<DesktopHarness conn={conn} recorder={recorder} />);
    await waitFor(() => expect(screen.getByRole('note').textContent).toBe('supported'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop voice input' }));
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('语音转写未配置'));
    // 零持密钥档:换 conn 重渲(supported 惰检失败=不可用)
    const poor: VoiceConn = {
      transcribeAudio,
      settings: vi.fn(async () => ({ providers: { apiKeyPresent: { main: false } } })),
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

  it('光标居中起听:听写插在锚位,后文原样保留(空听写期不误插空格)', () => {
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

  it('钩子降级路径:无 API 时 toggle 出「不支持」提示(按钮隐藏由消费面负责,三轮裁定③)', () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    render(<Harness />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    expect(screen.getByRole('status').textContent).toContain('语音识别');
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

describe('useVoiceInput 快捷键裁决(composer.voice/Alt+V 缺省,voice-bus 首问即答)', () => {
  it('可见面响应:Alt+V 起听并消费键;再按收束(键面与按钮点击同路 toggle)', () => {
    const uninstall = installShortcutDispatcher();
    render(<Harness />);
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

  it('inert 隐藏页签(keep-alive)让位:不响应不消费', () => {
    const uninstall = installShortcutDispatcher();
    function InertHarness(): JSX.Element {
      const [text, setText] = useState('');
      const ref = useRef<HTMLTextAreaElement | null>(null);
      const voice = useVoiceInput({ input: text, setValue: setText, inputRef: ref });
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
    const e = kd('v', { altKey: true });
    act(() => {
      window.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(false); // 全员让位=放行不拦
    expect(screen.getByRole('button', { name: 'voice input' }).textContent).toBe('off');
    uninstall();
  });

  it('双面挂载:首个可见面独占响应,不双触发', () => {
    const uninstall = installShortcutDispatcher();
    const one = render(<Harness />);
    const two = render(<Harness />);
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

  it('语音不可用(API 缺席):Alt+V 放行不拦(裁定③的键面延伸)', () => {
    const uninstall = installShortcutDispatcher();
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    render(<Harness />);
    const e = kd('v', { altKey: true });
    act(() => {
      window.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(false);
    uninstall();
  });
});
