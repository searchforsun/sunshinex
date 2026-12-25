import type { CreatorTarget } from './create-in-chat';

let handler: ((target: CreatorTarget) => void) | null = null;

export function setCreateInChatHandler(fn: ((target: CreatorTarget) => void) | null): void {
  handler = fn;
}

export function openCreateInChat(target: CreatorTarget): void {
  handler?.(target);
}
