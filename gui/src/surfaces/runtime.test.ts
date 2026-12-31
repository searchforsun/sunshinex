import { describe, expect, it, vi } from 'vitest';
import { basicCatalog } from '@a2ui/web_core/v1_0';
import { createSurfaceRuntime, toActionEnvelope } from './runtime';

function makeRuntime(onError = vi.fn()) {
  return createSurfaceRuntime({ catalogs: [basicCatalog], onError });
}

describe('SurfaceRuntime (A2UI v1.0 adapter)', () => {
  it('applies createSurface/updateComponents/updateDataModel in order', () => {
    const runtime = makeRuntime();
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's1', catalogId: basicCatalog.id } }))).toBeNull();
    expect(runtime.applyLine(JSON.stringify({
      version: '1.0',
      updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: { '@path': '/title' } }] },
    }))).toBeNull();
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', updateDataModel: { surfaceId: 's1', path: '/title', value: 'Hello' } }))).toBeNull();
    expect(runtime.getSurfaces()).toHaveLength(1);
    expect(runtime.getSurfaces()[0]!.dataModel.get('/title')).toBe('Hello');
    runtime.dispose();
  });

  it('rejects invalid JSON, unsupported envelopes and returns errors', () => {
    const runtime = makeRuntime();
    expect(runtime.applyLine('not-json')?.code).toBe('INVALID_JSON');
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', callRendererFunction: { functionCallId: 'f', callFunction: { '@call': 'x' } } }))?.code).toBe('UNSUPPORTED_MESSAGE');
    const dup = runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id } }));
    expect(dup).toBeNull();
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id } }))).not.toBeNull();
    runtime.dispose();
  });

  it('records unsupported envelopes as nonfatal warnings and keeps applying later lines', () => {
    const onError = vi.fn();
    const runtime = makeRuntime(onError);
    runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id } }));
    const warning = runtime.applyLine(JSON.stringify({ version: '1.0', agentFunctionResponse: { functionCallId: 'f', result: {} } }));
    expect(warning?.code).toBe('UNSUPPORTED_MESSAGE');
    expect(runtime.applyLine(JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text: 'Still here' }] } }))).toBeNull();
    expect(runtime.getSurfaces()).toHaveLength(1);
    expect(runtime.getSurfaces()[0]!.componentsModel.size).toBe(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'UNSUPPORTED_MESSAGE' }));
    runtime.dispose();
  });

  it('returns data model only for sendDataModel surfaces', () => {
    const runtime = makeRuntime();
    runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's1', catalogId: basicCatalog.id, sendDataModel: true, dataModel: { n: 2 } } }));
    expect(runtime.getDataModel('s1')).toEqual({ surfaceId: 's1', dataModel: { n: 2 } });
    runtime.applyLine(JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's2', catalogId: basicCatalog.id } }));
    expect(runtime.getDataModel('s2')).toBeUndefined();
    runtime.dispose();
  });

  it('normalizes ActionPayload to a standard A2UI v1.0 action envelope', () => {
    const envelope = toActionEnvelope({
      name: 'confirm', surfaceId: 's1', sourceComponentId: 'btn', timestamp: '2026-01-01T00:00:00.000Z',
      context: { x: 1 }, userMessage: 'Go', catalogId: basicCatalog.id,
    });
    expect(envelope).toEqual({
      version: '1.0',
      action: { name: 'confirm', surfaceId: 's1', sourceComponentId: 'btn', timestamp: '2026-01-01T00:00:00.000Z', context: { x: 1 }, userMessage: 'Go', catalogId: basicCatalog.id },
    });
  });
});
