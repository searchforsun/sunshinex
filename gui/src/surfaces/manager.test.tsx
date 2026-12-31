import { afterEach, describe, expect, it } from 'vitest';
import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MdBlockDraftContext, MdBlockScopeContext } from '../pages/chat/md-blocks';
import { mdComponentsPlain, renderMdCached } from '../pages/chat/md-render';
import { registerA2uiBlock } from './blocks/register';
import { resetSurfaceBlockStoreForTest } from './runtime-store';
import { acquireSurfaceManager, resetSurfaceManagerStoreForTest, surfaceManagerStoreKey, surfaceManagerStoreSize } from './manager';
import { replaySurfaceTranscript } from './replay';
import { SURFACE_CATALOGS } from './catalog-registry';
import { A2UI_BASIC_CATALOG_ID } from './protocol';
import { setLanguage } from '../i18n';
import { ChatEntryView } from '../pages/chat/EntryViews';

configure({ asyncUtilTimeout: 5000 });
setLanguage('en');

const fence = (lines: object[]): string => ['```a2ui', ...lines.map((l) => JSON.stringify(l)), '```'].join('\n');
const create = (surfaceId: string): object => ({ version: '1.0', createSurface: { surfaceId, catalogId: A2UI_BASIC_CATALOG_ID } });
const updateComponents = (surfaceId: string, components: object[]): object => ({ version: '1.0', updateComponents: { surfaceId, components } });
const updateData = (surfaceId: string, path: string, value: unknown): object => ({ version: '1.0', updateDataModel: { surfaceId, path, value } });

function renderBlock(md: string, entryKey: string, opts: { sessionKey?: string; viewScope?: string; sessionId?: string } = {}) {
  return render(
    <MdBlockScopeContext.Provider value={{ entryKey, sessionId: opts.sessionId ?? 'runtime-1', sessionKey: opts.sessionKey ?? 'journal-1', viewScope: opts.viewScope ?? 'v1' }}>
      <MdBlockDraftContext.Provider value={false}>
        {renderMdCached(md, mdComponentsPlain)}
      </MdBlockDraftContext.Provider>
    </MdBlockScopeContext.Provider>,
  );
}

afterEach(() => {
  resetSurfaceBlockStoreForTest();
  resetSurfaceManagerStoreForTest();
});

describe('session-level SurfaceManager', () => {
  it('updates the same surface across blocks and shows a compact status row on update-only blocks', async () => {
    registerA2uiBlock();
    const blockA = fence([
      create('s'),
      updateComponents('s', [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/name' } }]),
      updateData('s', '/name', 'Ada'),
    ]);
    const viewA = renderBlock(blockA, 'e1');
    const input = await screen.findByLabelText('Name');
    expect((input as HTMLInputElement).value).toBe('Ada');

    const blockB = fence([updateData('s', '/name', 'Grace')]);
    const viewB = renderBlock(blockB, 'e2');
    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace'));
    expect(viewB.container.querySelector('.sx-a2ui-updated')?.textContent).toContain('Interface updated');
    expect(viewA.container.querySelectorAll('.sx-a2ui-surface')).toHaveLength(1);
    expect(viewB.container.querySelectorAll('.sx-a2ui-surface')).toHaveLength(0);
  });

  it('keeps surface state across block remount via cached session manager', async () => {
    registerA2uiBlock();
    const md = fence([
      create('s'),
      updateComponents('s', [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/name' } }]),
      updateData('s', '/name', 'Ada'),
    ]);
    const first = renderBlock(md, 'e1');
    const input = await screen.findByLabelText('Name');
    fireEvent.change(input, { target: { value: 'Grace' } });
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
    first.unmount();

    renderBlock(md, 'e1');
    expect((await screen.findByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
  });

  it('replays non-streaming transcript entries in order even when owner block is not mounted', async () => {
    registerA2uiBlock();
    const manager = acquireSurfaceManager(surfaceManagerStoreKey('journal-r', 'v1'), {
      catalogs: [...SURFACE_CATALOGS],
      origin: { sessionId: 'runtime-1', viewScope: 'v1' },
      bridge: { readOnly: true, submitAction: async () => {} },
    });
    const entry1 = `Intro\n\n${fence([create('s'), updateComponents('s', [{ id: 'root', component: 'Text', text: 'First' }])])}`;
    replaySurfaceTranscript([
      { key: 'e1', md: entry1 },
      { key: 'e2', md: fence([updateComponents('s', [{ id: 'root', component: 'Text', text: 'Second' }])]) },
    ], manager);
    render(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e1', sessionId: 'runtime-1', sessionKey: 'journal-r', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={false}>
          {renderMdCached(entry1, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(await screen.findByText('Second')).toBeDefined();
    expect(screen.queryByText('First')).toBeNull();
  });

  it('handles duplicate createSurface as inline integrity warning, deleteSurface removal, and unknown surface update', async () => {
    registerA2uiBlock();
    const blockA = fence([create('s'), updateComponents('s', [{ id: 'root', component: 'Text', text: 'Alive' }])]);
    renderBlock(blockA, 'e1');
    expect(await screen.findByText('Alive')).toBeDefined();

    const dup = renderBlock(fence([create('s')]), 'e2');
    await waitFor(() => expect(dup.container.querySelector('.sx-a2ui-error')?.textContent ?? '').not.toBe(''));
    expect(screen.getByText('Alive')).toBeDefined();

    const del = renderBlock(fence([{ version: '1.0', deleteSurface: { surfaceId: 's' } }]), 'e3');
    await waitFor(() => expect(screen.queryByText('Alive')).toBeNull());
    expect(del.container.querySelector('.sx-a2ui-surface')).toBeNull();

    const unknown = renderBlock(fence([updateComponents('ghost', [{ id: 'root', component: 'Text', text: 'x' }])]), 'e4');
    await waitFor(() => expect(unknown.container.querySelector('.sx-a2ui-error')?.textContent ?? '').not.toBe(''));
  });

  it('routes ChatEntryView with sessionId/journalId through the session manager and survives remount', async () => {
    registerA2uiBlock();
    const md = fence([
      create('s'),
      updateComponents('s', [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/name' } }]),
      updateData('s', '/name', 'Ada'),
    ]);
    const entry = { key: 'entry-manager', kind: 'assistant' as const, md };
    const view = render(<ChatEntryView entry={entry} sessionId="runtime-m" journalId="journal-m" viewScope="scope-m" />);
    const input = await screen.findByLabelText('Name');
    fireEvent.change(input, { target: { value: 'Grace' } });
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
    view.unmount();
    render(<ChatEntryView entry={entry} sessionId="runtime-m" journalId="journal-m" viewScope="scope-m" />);
    expect((await screen.findByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
  });

  it('bounds session managers to 8 (LRU) and surfaces per session to 32', () => {
    const opts = {
      catalogs: [...SURFACE_CATALOGS],
      origin: { sessionId: 'runtime-1', viewScope: 'v1' },
      bridge: { readOnly: true, submitAction: async () => {} },
    };
    const first = acquireSurfaceManager(surfaceManagerStoreKey('k0', 'v'), opts);
    for (let i = 1; i < 8; i += 1) acquireSurfaceManager(surfaceManagerStoreKey(`k${i}`, 'v'), opts);
    expect(surfaceManagerStoreSize()).toBe(8);
    acquireSurfaceManager(surfaceManagerStoreKey('k8', 'v'), opts);
    expect(surfaceManagerStoreSize()).toBe(8);
    expect(acquireSurfaceManager(surfaceManagerStoreKey('k0', 'v'), opts)).not.toBe(first);

    const lines = [];
    for (let i = 0; i < 33; i += 1) lines.push(JSON.stringify(create(`s${i}`)));
    const block = acquireSurfaceManager(surfaceManagerStoreKey('cap', 'v'), opts);
    block.feedBlock('e1:p0', 'e1', lines.join('\n'), false);
    const view = block.getBlock('e1:p0');
    expect(view?.errors.some((e) => e.code === 'LIMIT_EXCEEDED')).toBe(true);
    expect(block.getRuntime().getSurfaces().length).toBe(32);
  });

  it('retains anonymous blocks on the block-scoped controller fallback', async () => {
    registerA2uiBlock();
    const md = fence([create('s'), updateComponents('s', [{ id: 'root', component: 'Text', text: 'Anon' }])]);
    render(
      <MdBlockScopeContext.Provider value={{ entryKey: 'anon', viewScope: 'anon-v1' }}>
        <MdBlockDraftContext.Provider value={false}>
          {renderMdCached(md, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(await screen.findByText('Anon')).toBeDefined();
  });
});
