import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { Connection } from '../../connection';
import type { ChatEntry } from '../../chat-reducer';

/** 输入框上下文建议(Codex Composer predictions 同向)：assistant 回复收束后输入框为空并空闲
 *  一段时间，生成本轮上下文的下一句建议；浅色 ghost 显示，Tab 接受为可编辑草稿（不自动发送），
 *  输入/Esc/轮次变化即取消。每轮上下文只请求一次，避免空闲期重复消耗模型调用。 */
export const SUGGEST_IDLE_MS = 1200;
const MODE_IDLE_MS = (import.meta as { env?: { MODE?: string } }).env?.MODE === 'test' ? 0 : SUGGEST_IDLE_MS;

export function useComposerSuggestion(deps: {
  readonly conn: Connection;
  readonly sessionId: string;
  readonly active: boolean;
  readonly connState: string;
  readonly seeding: boolean;
  readonly opening?: boolean;
  /** 设置页功能开关（缺省开）：关=不请求、不显示已有建议 */
  readonly enabled?: boolean;
  readonly running: boolean;
  /** 挂起卡/队列编辑等占用 composer 的场景：不触发建议 */
  readonly blocked: boolean;
  readonly input: string;
  readonly imagesCount: number;
  readonly entries: readonly ChatEntry[];
  readonly setInput: Dispatch<SetStateAction<string>>;
  readonly inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  readonly idleMs?: number;
}): {
  suggestion: string;
  acceptSuggestion: () => boolean;
  dismissSuggestion: () => boolean;
} {
  const { conn, sessionId, active, connState, seeding, opening = false, enabled = true, running, blocked, input, imagesCount, entries, setInput, inputRef, idleMs = MODE_IDLE_MS } = deps;
  const [suggestion, setSuggestion] = useState('');
  const suggestionRef = useRef('');
  const setSuggestionValue = useCallback((value: string): void => {
    suggestionRef.current = value;
    setSuggestion(value);
  }, []);

  let lastMessage: ChatEntry | undefined;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry !== undefined && (entry.kind === 'user' || entry.kind === 'assistant')) {
      lastMessage = entry;
      break;
    }
  }
  const hasUser = entries.some((entry) => entry.kind === 'user');
  const replyKey = lastMessage !== undefined
    && lastMessage.kind === 'assistant'
    && lastMessage.streaming !== true
    && lastMessage.md.trim() !== ''
    && hasUser
    ? `${sessionId}\u0000${lastMessage.key}\u0000${lastMessage.ts ?? ''}\u0000${lastMessage.md.length}`
    : '';
  const ready = enabled
    && active
    && connState === 'open'
    && !seeding
    && !opening
    && !running
    && !blocked
    && input === ''
    && imagesCount === 0
    && replyKey !== '';

  const latestRef = useRef({ ready, replyKey, input, imagesCount, active, sessionId });
  latestRef.current = { ready, replyKey, input, imagesCount, active, sessionId };
  const handledKeyRef = useRef('');
  const lastReplyKeyRef = useRef('');
  const genRef = useRef(0);
  const inflightRef = useRef<{ gen: number; controller: AbortController } | null>(null);

  const cancelInflight = useCallback((clear: boolean): void => {
    genRef.current += 1;
    const current = inflightRef.current;
    if (current !== null) {
      current.controller.abort();
      inflightRef.current = null;
    }
    if (clear && suggestionRef.current !== '') {
      suggestionRef.current = '';
      setSuggestion('');
    }
  }, []);

  useEffect(() => {
    if (lastReplyKeyRef.current !== replyKey) {
      lastReplyKeyRef.current = replyKey;
      cancelInflight(true);
    }
    if (replyKey !== '' && (input !== '' || imagesCount > 0)) {
      handledKeyRef.current = replyKey; // 开始输入即忽略本轮建议，清空后不反复请求
      if (suggestionRef.current !== '' || inflightRef.current !== null) cancelInflight(true);
      return;
    }
    if (!ready) {
      if (suggestionRef.current !== '' || inflightRef.current !== null) cancelInflight(true);
      return;
    }
    if (handledKeyRef.current === replyKey) return;
    if (typeof conn.sessionSuggest !== 'function') return;
    let alive = true;
    const timer = window.setTimeout(() => {
      if (!alive) return;
      const current = latestRef.current;
      if (!current.ready || current.replyKey !== replyKey || current.input !== '' || current.imagesCount > 0 || !current.active) return;
      handledKeyRef.current = replyKey;
      genRef.current += 1;
      const gen = genRef.current;
      const controller = new AbortController();
      inflightRef.current = { gen, controller };
      setSuggestionValue('');
      const acceptDelta = (delta: string): void => {
        if (gen !== genRef.current) return;
        const now = latestRef.current;
        if (!now.ready || now.replyKey !== replyKey || now.input !== '' || now.imagesCount > 0 || now.sessionId !== sessionId) return;
        const next = `${suggestionRef.current}${delta}`.replace(/\r/g, '');
        setSuggestionValue(next.trimStart());
      };
      void conn.sessionSuggest(sessionId, acceptDelta, controller.signal).then(
        (result) => {
          if (gen !== genRef.current) return;
          if (inflightRef.current?.gen === gen) inflightRef.current = null;
          const now = latestRef.current;
          if (!now.ready || now.replyKey !== replyKey || now.input !== '' || now.imagesCount > 0 || now.sessionId !== sessionId) return;
          const final = (result.text ?? suggestionRef.current).trim();
          setSuggestionValue(final);
        },
        () => {
          if (gen !== genRef.current) return;
          if (inflightRef.current?.gen === gen) inflightRef.current = null;
          if (suggestionRef.current !== '') setSuggestionValue('');
        },
      );
    }, Math.max(0, idleMs));
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [cancelInflight, conn, idleMs, imagesCount, input, ready, replyKey, sessionId, setSuggestionValue]);

  useEffect(() => () => {
    genRef.current += 1;
    inflightRef.current?.controller.abort();
    inflightRef.current = null;
  }, []);

  const dismissSuggestion = useCallback((): boolean => {
    if (suggestionRef.current === '' && inflightRef.current === null) return false;
    const key = latestRef.current.replyKey;
    if (key !== '') handledKeyRef.current = key;
    cancelInflight(true);
    return true;
  }, [cancelInflight]);

  const acceptSuggestion = useCallback((): boolean => {
    const text = suggestionRef.current.trim();
    if (text === '' || latestRef.current.input !== '') return false;
    const key = latestRef.current.replyKey;
    if (key !== '') handledKeyRef.current = key;
    cancelInflight(true);
    setInput(text);
    requestAnimationFrame(() => {
      const ta = inputRef.current;
      if (ta === null) return;
      ta.focus();
      const at = text.length;
      try {
        ta.setSelectionRange(at, at);
      } catch {
        /* detached input */
      }
    });
    return true;
  }, [cancelInflight, inputRef, setInput]);

  return { suggestion, acceptSuggestion, dismissSuggestion };
}
