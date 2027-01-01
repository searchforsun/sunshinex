import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { Connection } from '../../connection';
import { useChatSubmit } from './use-chat-submit';

const ENTITY_TOKEN = '⟦文本⟧';
const TOKEN_CONTENT = 'SECRET-SNIPPET';

function makeDeps(overrides?: {
  running?: boolean;
  submit?: () => Promise<void>;
  steer?: () => Promise<void>;
}) {
  const sessionSubmit = vi.fn((_sessionId: string, _text: string): Promise<void | { compacting?: boolean }> => (overrides?.submit ?? (() => Promise.resolve()))());
  const sessionSteer = vi.fn((_sessionId: string, _text: string): Promise<void> => (overrides?.steer ?? (() => Promise.resolve()))());
  const runCommand = vi.fn(() => Promise.resolve());
  const setSessionMode = vi.fn(() => Promise.resolve());
  const conn = {
    sessionSubmit,
    sessionSteer,
    runCommand,
    setSessionMode,
  } as unknown as Connection;
  const setChat = vi.fn();
  const onSideChat = vi.fn();
  const onAccepted = vi.fn();
  const refreshQueued = vi.fn();
  const deps = {
    conn,
    sessionId: 's1',
    running: overrides?.running ?? false,
    sessMode: 'acceptEdits' as const,
    root: '/ws',
    resolveFileRef: (name: string) => (name === 'file.ts' ? '/ws/file.ts' : undefined),
    refContents: new Map([[ENTITY_TOKEN, TOKEN_CONTENT]]),
    entityRefs: new Map(),
    refEntries: { agents: [], teams: [] },
    cmdData: { commands: ['/plan'], descriptions: {}, supported: ['/plan'] },
    setChat: setChat as never,
    onSideChat,
    refreshQueued,
    input: '',
    images: [],
    onAccepted,
  };
  return { deps, sessionSubmit, sessionSteer, runCommand, setChat, onSideChat, onAccepted, refreshQueued };
}

describe('useChatSubmit plain-turn submission', () => {
  it('sends slash-looking action text literally instead of routing /plan or /btw', async () => {
    const { deps, sessionSubmit, runCommand, onSideChat } = makeDeps();
    const { result } = renderHook(() => useChatSubmit(deps));
    await result.current.submitPlainText('/plan reset the form');
    await result.current.submitPlainText('/btw side channel');
    expect(sessionSubmit).toHaveBeenCalledTimes(2);
    // merge dev1：submitPlainText 携 images/surfaceAction 两可选参（新签名 4 参）
    expect(sessionSubmit.mock.calls[0]).toEqual(['s1', '/plan reset the form', undefined, undefined]);
    expect(sessionSubmit.mock.calls[1]).toEqual(['s1', '/btw side channel', undefined, undefined]);
    expect(runCommand).not.toHaveBeenCalled();
    expect(onSideChat).not.toHaveBeenCalled();
  });

  it('does not expand mention/entity tokens inside protocol payloads', async () => {
    const { deps, sessionSubmit } = makeDeps();
    const { result } = renderHook(() => useChatSubmit(deps));
    const literal = `@file.ts and ${ENTITY_TOKEN}`;
    await result.current.submitPlainText(literal);
    expect(sessionSubmit).toHaveBeenCalledWith('s1', literal, undefined, undefined);
    const sent = sessionSubmit.mock.calls[0]![1] as string;
    expect(sent).not.toContain('/ws/file.ts');
    expect(sent).not.toContain(TOKEN_CONTENT);
  });

  it('uses steer while running and keeps error semantics', async () => {
    const running = makeDeps({ running: true });
    const { result: runningResult } = renderHook(() => useChatSubmit(running.deps));
    await runningResult.current.submitPlainText('/plan next');
    expect(running.sessionSteer).toHaveBeenCalledWith('s1', '/plan next', undefined, undefined);
    expect(running.sessionSubmit).not.toHaveBeenCalled();

    const failing = makeDeps({ submit: () => Promise.reject(new Error('boom')) });
    const { result: failingResult } = renderHook(() => useChatSubmit(failing.deps));
    await expect(failingResult.current.submitPlainText('go')).rejects.toThrow('boom');
    expect(failing.setChat).toHaveBeenCalled();
  });
});
