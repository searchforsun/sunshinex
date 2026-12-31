import { afterEach, describe, expect, it, vi } from 'vitest';
import { basicCatalog } from '@a2ui/web_core/v1_0';
import { SurfaceBlockController } from './block-controller';
import { acquireSurfaceBlock, resetSurfaceBlockStoreForTest, surfaceBlockStoreSize } from './runtime-store';
import type { A2uiActionEnvelope, SurfaceOrigin } from './protocol';

const origin: SurfaceOrigin = { entryKey: 'k1', blockKey: 'k1:0', sessionId: 's', viewScope: 'v' };
const bridge = {
  readOnly: false,
  supportedCatalogIds: [basicCatalog.id],
  submitAction: vi.fn(async (_input: { origin: SurfaceOrigin; action: A2uiActionEnvelope }) => {}),
  openUrl: vi.fn(),
};
const opts = { catalogs: [basicCatalog], origin, bridge };

afterEach(() => {
  resetSurfaceBlockStoreForTest();
  vi.clearAllMocks();
});

describe('SurfaceBlockController', () => {
  it('processes incremental JSONL lines and keeps trailing line buffered', () => {
    const ctrl = new SurfaceBlockController(opts);
    const create = '{"version":"1.0","createSurface":{"surfaceId":"s1","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}\n';
    ctrl.feed(create, true);
    expect(ctrl.getSnapshot().surfaces).toHaveLength(1);
    ctrl.feed(create + JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: 'Hi' }] } }), true);
    expect(ctrl.getSnapshot().surfaces[0]!.componentsModel.size).toBe(1);
    ctrl.dispose();
  });

  it('salvages complete components from an incomplete draft updateComponents line and reconciles when the line completes', () => {
    const ctrl = new SurfaceBlockController(opts);
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's1', catalogId: basicCatalog.id } });
    const head = '{"version":"1.0","updateComponents":{"surfaceId":"s1","components":[{"id":"root","component":"Column","children":["a","b"]},{"id":"a","component":"Text","text":"A"},{"id":"b","component":"Text","text":"B';
    ctrl.feed(`${create}\n${head}`, true);
    let snap = ctrl.getSnapshot();
    expect(snap.errors).toEqual([]);
    expect(snap.surfaces[0]!.componentsModel.size).toBe(2);
    const full = `${head}eta"}]}}`;
    ctrl.feed(`${create}\n${full}\n`, true);
    snap = ctrl.getSnapshot();
    expect(snap.errors).toEqual([]);
    expect(snap.surfaces[0]!.componentsModel.size).toBe(3);
    expect(snap.surfaces[0]!.componentsModel.has('b')).toBe(true);
    ctrl.dispose();
  });

  it('resets runtime and line buffer when full source is replaced without shared prefix', () => {
    const ctrl = new SurfaceBlockController(opts);
    const s1 = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's1', catalogId: basicCatalog.id } }) + '\n';
    const s2 = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's2', catalogId: basicCatalog.id } });
    ctrl.feed(s1, true);
    expect(ctrl.getSnapshot().surfaces.map((s) => s.id)).toEqual(['s1']);
    ctrl.feed(s2, false);
    const snap = ctrl.getSnapshot();
    expect(snap.surfaces.map((s) => s.id)).toEqual(['s2']);
    expect(snap.errors).toEqual([]);
    expect(snap.source).toBe(s2);
    ctrl.dispose();
  });

  it('replaces same-length divergent source from scratch instead of appending', () => {
    const ctrl = new SurfaceBlockController(opts);
    ctrl.feed('AB', true);
    ctrl.feed('AC', true);
    expect(ctrl.getSnapshot().source).toBe('AC');
    ctrl.feed('AC', false);
    expect(ctrl.getSnapshot().fatal).toBe(true);
    expect(ctrl.getSnapshot().errors).toHaveLength(1);
    ctrl.dispose();
  });

  it('finalizes trailing line and reports malformed JSON as fatal', () => {
    const ctrl = new SurfaceBlockController(opts);
    ctrl.feed('not json', false);
    const snap = ctrl.getSnapshot();
    expect(snap.fatal).toBe(true);
    expect(snap.errors[0]?.code).toBe('INVALID_JSON');
    ctrl.dispose();
  });

  it('treats unsupported envelopes as nonfatal warnings and keeps existing surfaces usable', () => {
    const ctrl = new SurfaceBlockController(opts);
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's1', catalogId: basicCatalog.id } });
    const components = JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: 'Hi' }] } });
    const unsupported = JSON.stringify({ version: '1.0', callRendererFunction: { functionCallId: 'f', callFunction: { '@call': 'x' } } });
    ctrl.feed([create, unsupported, components].join('\n'), false);
    const snap = ctrl.getSnapshot();
    expect(snap.fatal).toBe(false);
    expect(snap.errors.map((e) => e.code)).toContain('UNSUPPORTED_MESSAGE');
    expect(snap.surfaces).toHaveLength(1);
    expect(snap.surfaces[0]!.componentsModel.size).toBe(1);
    ctrl.dispose();
  });

  it('keeps consuming after a nonfatal unsupported envelope during streaming', () => {
    const ctrl = new SurfaceBlockController(opts);
    const unsupported = JSON.stringify({ version: '1.0', agentFunctionResponse: { functionCallId: 'f', result: {} } });
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's1', catalogId: basicCatalog.id } });
    ctrl.feed(`${unsupported}\n${create}`, true);
    const snap = ctrl.getSnapshot();
    expect(snap.fatal).toBe(false);
    expect(snap.errors.map((e) => e.code)).toContain('UNSUPPORTED_MESSAGE');
    expect(snap.surfaces).toHaveLength(1);
    ctrl.dispose();
  });

  it('invokes bridge.submitAction for actions and toggles pendingAction', async () => {
    let resolve!: () => void;
    const submit = vi.fn(() => new Promise<void>((r) => { resolve = r; }));
    const ctrl = new SurfaceBlockController({ ...opts, bridge: { ...bridge, submitAction: submit } });
    const call = ctrl.handleAction({
      name: 'go', surfaceId: 's1', sourceComponentId: 'btn', timestamp: 't', context: { x: 1 }, userMessage: 'Go',
    });
    expect(ctrl.getSnapshot().pendingAction).toBe(true);
    await Promise.resolve();
    expect(submit).toHaveBeenCalledTimes(1);
    resolve();
    await call;
    expect(ctrl.getSnapshot().pendingAction).toBe(false);
    ctrl.dispose();
  });

  it('stores controllers in a bounded LRU and disposes on eviction', () => {
    const first = acquireSurfaceBlock('key-a', opts);
    expect(surfaceBlockStoreSize()).toBe(1);
    for (let i = 0; i < 32; i += 1) acquireSurfaceBlock(`key-${i}`, opts);
    expect(surfaceBlockStoreSize()).toBe(32);
    expect(first.getSnapshot().fatal).toBe(false);
    // 证明 key-a 已被淘汰：再次 acquire 为新实例
    expect(acquireSurfaceBlock('key-a', opts)).not.toBe(first);
  });
});
