import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { setLanguage } from '../i18n';
import { useVoiceInput } from './use-voice-input';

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

beforeEach(() => {
  setLanguage('zh');
  FakeRecognition.latest = null;
  (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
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

  it('无 Web Speech API 环境:按钮仍在,点击出「不支持」提示(降级不装死)', () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    render(<Harness />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'voice input' }));
    });
    expect(screen.getByRole('status').textContent).toContain('语音识别');
  });
});
