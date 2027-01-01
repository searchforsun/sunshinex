import { describe, expect, it } from 'vitest';
import { appendUserMessage, applyChatEvent, initialChatState, seedChatFromSnapshot } from './chat-reducer';
import type { SurfaceActionPayload } from '../../src/types';

const ACTION: SurfaceActionPayload = {
  version: '1.0',
  action: {
    name: 'order',
    surfaceId: 'quote',
    sourceComponentId: 'submit',
    timestamp: '2026-12-31T00:00:00.000Z',
    context: { qty: 2 },
    userMessage: 'Order this quote',
  },
  dataModel: { surfaceId: 'quote', dataModel: { qty: 2 } },
};

describe('surfaceAction metadata in GUI chat projection', () => {
  it('keeps surfaceAction on local echo entries', () => {
    const s = appendUserMessage(initialChatState(), 'Order this quote', 1, undefined, ACTION);
    expect(s.entries[0]?.surfaceAction).toEqual(ACTION);
  });

  it('keeps surfaceAction from live user events', () => {
    const s = applyChatEvent(initialChatState(), { type: 'user', text: 'Order this quote', ts: 2, surfaceAction: ACTION });
    expect(s.entries[0]?.surfaceAction).toEqual(ACTION);
  });

  it('keeps surfaceAction through snapshot seed', () => {
    const s = seedChatFromSnapshot([{ seq: 1, ts: 1, kind: 'user', md: 'Order this quote', surfaceAction: ACTION }], { openRun: -1, openSeg: -1 });
    expect(s.entries[0]?.surfaceAction).toEqual(ACTION);
  });
});
