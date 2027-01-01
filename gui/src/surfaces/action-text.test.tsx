import { describe, expect, it, vi } from 'vitest';
import { actionToUserMessage } from './action-text';
import { SURFACE_HOST_DEFAULT, createChatSurfaceHost, hostOfSurface, registerSurfaceHost } from './host-bridge';
import { A2UI_SUPPORTED_CATALOG_IDS, type A2uiActionEnvelope, type SurfaceOrigin } from './protocol';

const origin: SurfaceOrigin = { entryKey: 'e1', blockKey: 'e1:0', sessionId: 's1', viewScope: 'v1' };
const envelope: A2uiActionEnvelope = {
  version: '1.0',
  action: {
    name: 'confirm_booking',
    surfaceId: 'booking',
    sourceComponentId: 'submit_btn',
    timestamp: '2026-12-30T00:00:00.000Z',
    context: { outboundPax: 2 },
    userMessage: 'Confirmed for 2 passengers',
  },
};

describe('A2UI action -> user turn text', () => {
  it('renders userMessage first and embeds standard action JSON in details', () => {
    const text = actionToUserMessage(envelope, { surfaceId: 'booking', dataModel: { outboundPax: 2 } });
    expect(text.startsWith('Confirmed for 2 passengers\n\n<details><summary>UI action details</summary>')).toBe(true);
    expect(text).toContain('```a2ui-action');
    expect(text).toContain('"name": "confirm_booking"');
    expect(text).toContain('```a2ui-data-model');
    expect(text).toContain('"surfaceId": "booking"');
    expect(text).toContain('</details>');
  });

  it('falls back to UI action name and omits data model when absent', () => {
    const text = actionToUserMessage({ version: '1.0', action: { ...envelope.action, userMessage: undefined } });
    expect(text.startsWith('UI action: confirm_booking')).toBe(true);
    expect(text).not.toContain('a2ui-data-model');
  });

  it('chat host bridge routes submitAction through submitText with structured surfaceAction', async () => {
    const submit = vi.fn(async (_text: string, _images?: string[], _surfaceAction?: unknown) => {});
    const bridge = createChatSurfaceHost(submit);
    expect(bridge.readOnly).toBe(false);
    expect(bridge.supportedCatalogIds).toEqual(A2UI_SUPPORTED_CATALOG_IDS);
    await bridge.submitAction({ origin, action: envelope, dataModel: { surfaceId: 'booking', dataModel: { outboundPax: 2 } } });
    expect(submit).toHaveBeenCalledTimes(1);
    const sent = submit.mock.calls[0]![0];
    expect(sent).toContain('Confirmed for 2 passengers');
    expect(sent).toContain('```a2ui-action');
    expect(submit.mock.calls[0]![1]).toBeUndefined();
    expect(submit.mock.calls[0]![2]).toEqual({
      version: '1.0',
      action: {
        name: 'confirm_booking',
        surfaceId: 'booking',
        sourceComponentId: 'submit_btn',
        timestamp: '2026-12-30T00:00:00.000Z',
        context: { outboundPax: 2 },
        userMessage: 'Confirmed for 2 passengers',
      },
      dataModel: { surfaceId: 'booking', dataModel: { outboundPax: 2 } },
    });
  });

  it('default provider is readOnly and rejects submitAction', async () => {
    expect(SURFACE_HOST_DEFAULT.readOnly).toBe(true);
    await expect(SURFACE_HOST_DEFAULT.submitAction({ origin, action: envelope })).rejects.toThrow();
  });

  it('surface host registry maps surface objects', () => {
    const surface = {};
    const off = registerSurfaceHost(surface, SURFACE_HOST_DEFAULT);
    expect(hostOfSurface(surface)).toBe(SURFACE_HOST_DEFAULT);
    off();
    expect(hostOfSurface(surface)).toBeUndefined();
  });
});
