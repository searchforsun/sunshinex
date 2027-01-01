import type { ChatMessage } from '../types';
import type { KernelEntry } from '../session/entry';

/** Prompt suggestion request builder (server-side, isolated one-shot model call).
 *  Input = recent user/assistant conversation text; output = one short next user message.
 *  Prompt text stays English-only (model prompt contract); the suggestion language follows the user's context. */
export const SUGGESTION_PROMPT = [
  'You suggest the user\'s most likely next message in an AI coding assistant conversation.',
  'Use the recent conversation below as context. Write one concise next message the user would plausibly send now, in the same language as the user\'s recent messages.',
  'Rules:',
  '- Output only the suggested message text: one short sentence or phrase, at most 120 characters.',
  '- No quotes, no explanation, no markdown, no prefix such as "Suggestion:".',
  '- Do not repeat an earlier user message verbatim.',
  '- If no useful suggestion is possible, output nothing.',
].join('\n');

const SUGGESTION_MAX_MESSAGES = 12;
const SUGGESTION_MAX_MESSAGE_CHARS = 1500;
const SUGGESTION_MAX_CONTEXT_CHARS = 6000;
const SUGGESTION_MAX_OUTPUT_CHARS = 300;

/** Build one-shot ChatRequest messages from transcript entries; null when no usable conversation. */
export function buildSuggestionMessages(entries: readonly KernelEntry[]): ChatMessage[] | null {
  const lines: string[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'user' && entry.kind !== 'assistant') continue;
    const text = entry.md.replace(/\r/g, '').trim();
    if (text === '') continue;
    const clipped = text.length > SUGGESTION_MAX_MESSAGE_CHARS ? `${text.slice(0, SUGGESTION_MAX_MESSAGE_CHARS)}...` : text;
    lines.push(`${entry.kind === 'user' ? 'User' : 'Assistant'}: ${clipped}`);
  }
  const recent = lines.slice(-SUGGESTION_MAX_MESSAGES);
  let context = recent.join('\n');
  if (context.trim() === '') return null;
  if (context.length > SUGGESTION_MAX_CONTEXT_CHARS) context = context.slice(context.length - SUGGESTION_MAX_CONTEXT_CHARS);
  return [{ role: 'user', content: `${SUGGESTION_PROMPT}\n\nConversation (oldest to newest):\n${context}` }];
}

/** Final suggestion cleanup (strip quotes/outer whitespace, collapse lines, cap length). */
export function cleanSuggestionText(raw: string): string {
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' ')
    .replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, '')
    .trim()
    .slice(0, SUGGESTION_MAX_OUTPUT_CHARS)
    .trim();
}
