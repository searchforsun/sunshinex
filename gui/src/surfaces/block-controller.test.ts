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
    ctrl.feed('{"version":"1.0","createSurface":{"surfaceId":"s1","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}\n', true);
    expect(ctrl.getSnapshot().surfaces).toHaveLength(1);
    ctrl.feed(JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: 'Hi' }] } }), true);
    expect(ctrl.getSnapshot().surfaces[0]!.componentsModel.size).toBe(1);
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
