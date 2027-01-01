import { afterEach, describe, expect, it, vi } from 'vitest';
import { configure, render, screen } from '@testing-library/react';
import { basicCatalog } from '@a2ui/web_core/v1_0';
import type { Catalog as CatalogType, ComponentApi, FunctionApi, FunctionImplementation } from '@a2ui/web_core';
import { SURFACE_CATALOGS } from './catalog-registry';
import { createSurfaceRuntime } from './runtime';
import { acquireSurfaceManager, resetSurfaceManagerStoreForTest, surfaceManagerStoreKey } from './manager';
import { handleGuiSurfaceRpc } from './rpc-bridge';
import { SurfaceHost } from './render/SurfaceHost';
import { registerA2uiBlock } from './blocks/register';
import { resetSurfaceBlockStoreForTest } from './runtime-store';
import { setLanguage } from '../i18n';

configure({ asyncUtilTimeout: 5000 });
setLanguage('en');

const baseFn = basicCatalog.functions.get('formatString')!;

function variant(name: string, allowedCallers: 'rendererOnly' | 'agentOnly' | 'rendererOrAgent', requiresUserActivation?: boolean): FunctionImplementation {
  const fn = Object.create(baseFn) as object;
  Object.defineProperties(fn, {
    name: { value: name, enumerable: true },
    allowedCallers: { value: allowedCallers, enumerable: true },
    ...(requiresUserActivation !== undefined ? { requiresUserActivation: { value: requiresUserActivation, enumerable: true } } : {}),
    execute: { value: (args: Record<string, unknown>) => `ok:${String(args.value ?? '')}` },
  });
  return fn as FunctionImplementation;
}

const agentEchoApi: FunctionApi = {
  name: 'agentEcho',
  returnType: 'string',
  schema: (baseFn as unknown as { schema: FunctionApi['schema'] }).schema,
  description: 'Schema-only function routed to the agent side',
};

const baseCatalog = SURFACE_CATALOGS[0];
const testCatalog = baseCatalog.withEntries(
  [...baseCatalog.components.values()],
  [...baseCatalog.functions.values(), variant('rag', 'rendererOrAgent'), variant('ro', 'rendererOnly'), variant('ao', 'agentOnly'), variant('act', 'rendererOrAgent', true), agentEchoApi as never],
) as unknown as CatalogType<ComponentApi, FunctionImplementation>;

const CATALOG_ID = testCatalog.id;

const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID } });
const updateText = (text: unknown): string => JSON.stringify({
  version: '1.0',
  updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text }] },
});

afterEach(() => {
  resetSurfaceManagerStoreForTest();
  resetSurfaceBlockStoreForTest();
});

describe('A2UI runtime RPC', () => {
  it('enforces renderer function permission matrix for agent-initiated calls', async () => {
    const rt = createSurfaceRuntime({ catalogs: [testCatalog] });
    rt.applyLine(create);
    rt.applyLine(updateText('Hi'));
    expect(await rt.executeRendererFunction('s', { callFunction: 'rag', args: { value: 'x' } })).toEqual({ ok: true, value: 'ok:x' });
    expect(await rt.executeRendererFunction('s', { callFunction: 'ao', args: { value: 'y' } })).toEqual({ ok: true, value: 'ok:y' });
    expect(await rt.executeRendererFunction('s', { callFunction: 'ro', args: { value: 'z' } })).toMatchObject({ ok: false, error: { code: 'INVALID_FUNCTION_CALL' } });
    expect(await rt.executeRendererFunction('s', { callFunction: 'act', args: { value: 'z' } })).toMatchObject({ ok: false, error: { code: 'INVALID_FUNCTION_CALL' } });
    expect(await rt.executeRendererFunction('s', { callFunction: 'missing', args: {} })).toMatchObject({ ok: false, error: { code: 'INVALID_FUNCTION_CALL' } });
    expect(await rt.executeRendererFunction('ghost', { callFunction: 'rag', args: {} })).toMatchObject({ ok: false, error: { code: 'INVALID_FUNCTION_CALL' } });
    rt.dispose();
  });

  it('routes schema-only renderer calls through manager to bridge.callAgentFunction and back', async () => {
    registerA2uiBlock();
    const callAgentFunction = vi.fn(async (_input: { requestId: string; surfaceId: string; callFunction: { '@call': string; catalogId: string; args: Record<string, unknown> } }) => ({ ok: true as const, value: 'AGENT_OK' }));
    const manager = acquireSurfaceManager(surfaceManagerStoreKey('journal-a', 'v1'), {
      catalogs: [testCatalog],
      origin: { sessionId: 'runtime-a', viewScope: 'v1' },
      bridge: { readOnly: false, submitAction: async () => {}, callAgentFunction },
    });
    const code = [create, updateText({ '@call': 'agentEcho', args: { value: 'hi' } })].join('\n');
    manager.feedBlock('e1:p0', 'e1', code, false);
    render(<SurfaceHost runtime={manager.getRuntime()} pending={false} source={code} />);
    expect(await screen.findByText('AGENT_OK')).toBeDefined();
    expect(callAgentFunction).toHaveBeenCalledTimes(1);
    const call = callAgentFunction.mock.calls[0]![0];
    expect(call.surfaceId).toBe('s');
    expect(call.callFunction).toEqual({ '@call': 'agentEcho', catalogId: CATALOG_ID, args: { value: 'hi' } });
  });

  it('handleGuiSurfaceRpc routes WS frame to the matching session manager and returns result', async () => {
    const manager = acquireSurfaceManager(surfaceManagerStoreKey('journal-b', 'v2'), {
      catalogs: [testCatalog],
      origin: { sessionId: 'runtime-b', viewScope: 'v2' },
      bridge: { readOnly: false, submitAction: async () => {} },
    });
    manager.feedBlock('e1:p0', 'e1', [create, updateText('Hi')].join('\n'), false);
    const r = await handleGuiSurfaceRpc({
      kind: 'surface-rpc',
      requestId: 'r1',
      sessionId: 'runtime-b',
      surfaceId: 's',
      callFunction: { '@call': 'rag', args: { value: 'Z' } },
      timeoutMs: 1000,
    });
    expect(r).toEqual({ ok: true, value: 'ok:Z' });

    const missing = await handleGuiSurfaceRpc({
      kind: 'surface-rpc',
      requestId: 'r2',
      sessionId: 'runtime-none',
      surfaceId: 's',
      callFunction: { '@call': 'rag', args: {} },
      timeoutMs: 1000,
    });
    expect(missing).toMatchObject({ ok: false, error: { code: 'SURFACE_UNAVAILABLE' } });
  });
});
