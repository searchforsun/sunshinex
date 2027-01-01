import type { CreatorTarget } from './create-in-chat';

let handler: ((target: CreatorTarget) => void) | null = null;
let resolveHandler: ((target: CreatorTarget, errorText: string) => void) | null = null;

export function setCreateInChatHandler(fn: ((target: CreatorTarget) => void) | null): void {
  handler = fn;
}

export function openCreateInChat(target: CreatorTarget): void {
  handler?.(target);
}

/** 「在会话中解决」处理器注册（App 挂载期注册）：开聊天页预填 技能 token + 报错原文 + 排查说明 */
export function setResolveInChatHandler(fn: ((target: CreatorTarget, errorText: string) => void) | null): void {
  resolveHandler = fn;
}

export function openResolveInChat(target: CreatorTarget, errorText: string): void {
  resolveHandler?.(target, errorText);
}
