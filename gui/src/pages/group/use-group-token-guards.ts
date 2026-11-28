/**
 * 群聊输入面 token 原子性守卫簇（D114 批3 自 GroupChatPage 外提,逻辑逐字平迁）——守卫区间双源
 * （通用 token + 群 @成员）参数化四闭包（beforeinput/paste/composition/select 归位）+ IME 组字
 * 范围三拍压平面 + keydown 前奏（字符键钉尾/←→ 跨 token/组合复位/退格整删）。
 * 与主对话 use-composer-keys 同族不同形：本簇经 *Over 区间注入原语吃 guardSpans 多令牌模型
 * （@成员 CJK 名不在通用词法内）,主对话走 ⟦⟧ 单模型直检——原语层（mention.tsx）已共用单点,
 * 分发型按面板 plumbing 真异分立（D32 批D 判例:硬拆=跨链 deps 注入+令牌解析重复）。
 */
import { useCallback, useRef, useState } from 'react';
import type { ClipboardEvent, CompositionEvent, Dispatch, FormEvent, KeyboardEvent as ReactKeyboardEvent, MutableRefObject, SetStateAction } from 'react';
import { atomicRangeOver, groupMentionTokenSpans, splitMentionTokenSpans, tokenDeleteRangeOver, tokenGuardVerdictOver, tokenSpanAtOver } from '../chat/mention';

/** 守卫区间（有序 {s,e}） */
type Span = { s: number; e: number };

export function useGroupTokenGuards(deps: {
  readonly input: string;
  readonly setInput: Dispatch<SetStateAction<string>>;
  readonly inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  /** 在座成员名（@成员/@全体成员 令牌词法源,CJK 名走群令牌区间） */
  readonly memberNames: string[];
}): {
  /** 守卫区间双源合并（keydown 前奏等宿主面复用） */
  guardSpans: (text: string) => Span[];
  composingRef: MutableRefObject<boolean>;
  /** IME 组字范围（高亮层把与范围交叠的 chip 压平为普通段） */
  compRange: { start: number; end: number } | null;
  /** ComposerCard onCompositionRange 回抛位（幂等守卫随件） */
  onCompositionRange: (r: { start: number; end: number } | null) => void;
  onBeforeInputGuard: (e: FormEvent<HTMLTextAreaElement>) => void;
  onPasteGuard: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onCompositionGuard: (e: CompositionEvent<HTMLTextAreaElement>) => void;
  onCompositionEndGuard: () => void;
  onSelectGuard: () => void;
} {
  const { input, setInput, inputRef, memberNames } = deps;
  const guardSpans = useCallback((text: string): Span[] => [
    ...splitMentionTokenSpans(text),
    ...groupMentionTokenSpans(text, memberNames),
  ], [memberNames]);
  const composingRef = useRef(false);
  /** IME 组字范围（2026-11-28 五轮移植）：三拍回抛,高亮层把与范围交叠的 chip 压平为普通段 */
  const [compRange, setCompRange] = useState<{ start: number; end: number } | null>(null);
  const compRangeRef = useRef<{ start: number; end: number } | null>(null);
  const onCompositionRange = useCallback((r: { start: number; end: number } | null): void => {
    const prev = compRangeRef.current;
    if (prev === null ? r === null : r !== null && prev.start === r.start && prev.end === r.end) return;
    compRangeRef.current = r;
    setCompRange(r);
  }, []);
  const onCompositionGuard = useCallback((e: CompositionEvent<HTMLTextAreaElement>): void => {
    composingRef.current = true;
    const ta = e.currentTarget;
    const s = ta.selectionStart ?? 0;
    const en = ta.selectionEnd ?? 0;
    const [as, ae] = atomicRangeOver(s, en, guardSpans(input));
    if (as !== s || ae !== en) e.preventDefault();
  }, [guardSpans, input]);
  const onCompositionEndGuard = useCallback((): void => {
    composingRef.current = false;
  }, []);
  const onBeforeInputGuard = useCallback((e: FormEvent<HTMLTextAreaElement>): void => {
    const native = e.nativeEvent as InputEvent;
    const ta = e.currentTarget;
    const s = ta.selectionStart ?? 0;
    const en = ta.selectionEnd ?? 0;
    const v = tokenGuardVerdictOver(s, en, native.inputType ?? '', guardSpans(input));
    if (v.action === 'redirectEnd') {
      e.preventDefault();
      ta.setSelectionRange(v.to, v.to);
    } else if (v.action === 'splice') {
      e.preventDefault();
      setInput((prev) => prev.slice(0, v.s) + prev.slice(v.e));
      requestAnimationFrame(() => ta.setSelectionRange(v.s, v.s));
    }
  }, [guardSpans, input]);
  const onPasteGuard = useCallback((e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const ta = e.currentTarget;
    const s = ta.selectionStart ?? 0;
    const en = ta.selectionEnd ?? 0;
    const [as, ae] = atomicRangeOver(s, en, guardSpans(input));
    if (as !== s || ae !== en) {
      e.preventDefault();
      ta.setSelectionRange(ae, ae);
    }
  }, [guardSpans, input]);
  const onSelectGuard = useCallback((): void => {
    // G14.213 光标不落 token 中间:原生移动后的兜底归位(←→ 在 keydown 已跨 token);IME 组合中跳过
    if (composingRef.current) return;
    const ta = inputRef.current;
    if (ta === null) return;
    const v = ta.value;
    if (!v.includes('@') && !v.includes('⟦') && !v.includes('/') && !v.includes('$') && !v.includes('#')) return;
    const s = ta.selectionStart ?? 0;
    if ((ta.selectionEnd ?? s) !== s) return;
    const span = tokenSpanAtOver(s, guardSpans(v));
    if (span !== null) ta.setSelectionRange(span[1], span[1]);
  }, [guardSpans, inputRef]);
  return { guardSpans, composingRef, compRange, onCompositionRange, onBeforeInputGuard, onPasteGuard, onCompositionGuard, onCompositionEndGuard, onSelectGuard };
}

/** keydown token 原子性前奏（2026-11-28 五轮移植主对话 G14.212/213）：字符键/IME 不可落 token
 *  中间（阻止+钉尾）；←→ 单击跨整个 token（尾→头/头→尾,有选区原生移动）；组合结束兜底复位；
 *  退格/删除在 token 内整删。返回 true=事件已消费（宿主直接 return）。 */
export function groupTokenKeydownPrologue(
  e: ReactKeyboardEvent<HTMLTextAreaElement>,
  opts: {
    readonly input: string;
    readonly guardSpans: (text: string) => Span[];
    readonly composingRef: MutableRefObject<boolean>;
    readonly setInput: Dispatch<SetStateAction<string>>;
    readonly inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  },
): boolean {
  const { input, guardSpans, composingRef, setInput, inputRef } = opts;
  if ((e.key.length === 1 || e.key === 'Process') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const taA = e.currentTarget as HTMLTextAreaElement;
    const cs = taA.selectionStart ?? input.length;
    const ce = taA.selectionEnd ?? cs;
    const [as, ae] = atomicRangeOver(cs, ce, guardSpans(input));
    if (as !== cs || ae !== ce) {
      e.preventDefault();
      taA.setSelectionRange(ae, ae);
      return true;
    }
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const taA = e.currentTarget as HTMLTextAreaElement;
    const c = taA.selectionStart ?? 0;
    const ce = taA.selectionEnd ?? c;
    if (c === ce) {
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      const nc = c + dir;
      if (nc >= 0 && nc <= taA.value.length) {
        const span = tokenSpanAtOver(nc, guardSpans(taA.value));
        if (span !== null) {
          e.preventDefault();
          const to = dir < 0 ? span[0] : span[1];
          taA.setSelectionRange(to, to);
        }
      }
    }
  }
  if (e.key !== 'Process' && e.nativeEvent.isComposing !== true) composingRef.current = false;
  if (e.key === 'Backspace' || e.key === 'Delete') {
    const ta = e.currentTarget as HTMLTextAreaElement;
    const caret = ta.selectionStart ?? input.length;
    if (ta.selectionStart === ta.selectionEnd) {
      const range = tokenDeleteRangeOver(caret, e.key, guardSpans(input));
      if (range !== null) {
        e.preventDefault();
        const [s, e2] = range;
        setInput((prev) => prev.slice(0, s) + prev.slice(e2));
        requestAnimationFrame(() => { inputRef.current?.setSelectionRange(s, s); });
        return true;
      }
    }
  }
  return false;
}
