import { afterEach, describe, expect, it } from 'vitest';
import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MdBlockDraftContext, MdBlockScopeContext, type MdBlockScope } from '../../pages/chat/md-blocks';
import { mdComponentsPlain, renderMdCached } from '../../pages/chat/md-render';
import { streamMdBlocks } from '../../pages/chat/stream-md';
import { registerA2uiBlock } from './register';
import { resetSurfaceBlockStoreForTest } from '../runtime-store';
import { A2UI_BASIC_CATALOG_ID, A2UI_SUNSHINE_CATALOG_ID } from '../protocol';
import { setLanguage } from '../../i18n';
import { ChatEntryView } from '../../pages/chat/EntryViews';
import type { ChatEntry } from '../../chat-reducer';

setLanguage('en');
// 全量并行跑时 lazy A2UI chunk 首次导入可能超过默认 1s asyncUtilTimeout；放宽等待而不改断言。
configure({ asyncUtilTimeout: 5000 });

const surface = (text: string): string => [
  '```a2ui',
  JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } }),
  JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text }] } }),
  '```',
].join('\n');

const textFieldFence = (surfaceId: string, initial: string): string => [
  '```a2ui',
  JSON.stringify({ version: '1.0', createSurface: { surfaceId, catalogId: A2UI_BASIC_CATALOG_ID } }),
  JSON.stringify({ version: '1.0', updateComponents: { surfaceId, components: [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/name' } }] } }),
  JSON.stringify({ version: '1.0', updateDataModel: { surfaceId, path: '/name', value: initial } }),
  '```',
].join('\n');

function renderScopedMd(md: string, scope: MdBlockScope, draft = false) {
  return render(
    <MdBlockScopeContext.Provider value={scope}>
      <MdBlockDraftContext.Provider value={draft}>
        {renderMdCached(md, mdComponentsPlain)}
      </MdBlockDraftContext.Provider>
    </MdBlockScopeContext.Provider>,
  );
}

function renderMd(md: string, draft = false) {
  return renderScopedMd(md, { entryKey: 'e1', viewScope: 'v1' }, draft);
}

afterEach(() => resetSurfaceBlockStoreForTest());

describe('A2uiBlock', () => {
  it('renders an a2ui fence through the generic block registry', async () => {
    registerA2uiBlock();
    renderMd(surface('Hello from A2UI'));
    expect(await screen.findByText('Hello from A2UI')).toBeDefined();
  });

  it('shows a Mermaid-like loading placeholder while draft has no root and renders after complete lines', async () => {
    registerA2uiBlock();
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } });
    const update = JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text: 'Ready' }] } });
    const { container, rerender } = render(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached('```a2ui\n', mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    await waitFor(() => expect(container.querySelector('.sx-surface-loading')).not.toBeNull());
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached(`\`\`\`a2ui\n${create}\n`, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    // createSurface 已到但 root 未到：仍需 loading 占位（此前会空白）
    await waitFor(() => expect(container.querySelector('.sx-surface-loading')).not.toBeNull());
    expect(screen.queryByText('Ready')).toBeNull();
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached(`\`\`\`a2ui\n${create}\n${update}`, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(await screen.findByText('Ready')).toBeDefined();
    expect(container.querySelector('.sx-surface-loading')).toBeNull();
  });

  it('renders complete components incrementally while a long updateComponents line is still streaming', async () => {
    registerA2uiBlock();
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } });
    const partialLine = '{"version":"1.0","updateComponents":{"surfaceId":"s","components":[{"id":"root","component":"Column","children":["early","late"]},{"id":"early","component":"Text","text":"Streamed early"},{"id":"late","component":"Text","text":"still writ';
    const { container, rerender } = render(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2b', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached(`\`\`\`a2ui\n${create}\n${partialLine}`, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(await screen.findByText('Streamed early')).toBeDefined();
    expect(container.querySelector('.sx-surface-loading')).toBeNull();
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2b', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached(`\`\`\`a2ui\n${create}\n${partialLine}ing later"}]}}`, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(await screen.findByText('still writing later')).toBeDefined();
    expect(screen.getByText('Streamed early')).toBeDefined();
    expect(container.querySelector('.sx-a2ui-error')).toBeNull();
  });

  it('streams Table rows progressively while its updateComponents line is still open', async () => {
    registerA2uiBlock();
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 'sales', catalogId: A2UI_SUNSHINE_CATALOG_ID } });
    const partialLine = '{"version":"1.0","updateComponents":{"surfaceId":"sales","components":[{"id":"root","component":"Column","children":["table"]},{"id":"table","component":"Table","caption":"Costs","columns":[{"key":"name","label":"Name"}],"rows":[{"name":"Row A"},{"name":"Row B"},{"name":"Row C';
    const { container, rerender } = renderMd(
      `\`\`\`a2ui\n${create}\n${partialLine}`,
      true,
    );
    expect(await screen.findByText('Row A')).toBeDefined();
    expect(screen.getByText('Row B')).toBeDefined();
    expect(screen.queryByText('Row C')).toBeNull();
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e1', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached(`\`\`\`a2ui\n${create}\n${partialLine}"}]}]}}`, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(await screen.findByText('Row C')).toBeDefined();
    expect(container.querySelector('.sx-a2ui-error')).toBeNull();
  });

  it('streams Chart points progressively while its updateComponents line is still open', async () => {
    registerA2uiBlock();
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 'sales', catalogId: A2UI_SUNSHINE_CATALOG_ID } });
    const partialLine = '{"version":"1.0","updateComponents":{"surfaceId":"sales","components":[{"id":"root","component":"Column","children":["chart"]},{"id":"chart","component":"Chart","categories":["Q1","Q2","Q3"],"series":[{"name":"Sales","values":[10,20,30';
    const { container, rerender } = renderMd(
      `\`\`\`a2ui\n${create}\n${partialLine}`,
      true,
    );
    await waitFor(() => expect(container.querySelectorAll('.sx-a2ui-chart-dot')).toHaveLength(2));
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e1', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached(`\`\`\`a2ui\n${create}\n${partialLine}]}]}]}}`, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    await waitFor(() => expect(container.querySelectorAll('.sx-a2ui-chart-dot')).toHaveLength(3));
    expect(container.querySelector('.sx-a2ui-error')).toBeNull();
  });

  it('streams progressively through ChatEntryView while the fence is still open', async () => {
    registerA2uiBlock();
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } });
    const base = `\`\`\`a2ui\n${create}\n`;
    const partial = `${base}{"version":"1.0","updateComponents":{"surfaceId":"s","components":[{"id":"root","component":"Column","children":["early","late"]},{"id":"early","component":"Text","text":"Streamed early"},{"id":"late","component":"Text","text":"still writ`;
    const entry: ChatEntry = { key: 'entry-stream-progressive', kind: 'assistant', md: base, streaming: true };
    const view = render(<ChatEntryView entry={entry} viewScope="scope-progressive" />);
    expect(await screen.findByRole('status')).toBeDefined();
    view.rerender(<ChatEntryView entry={{ ...entry, md: partial }} viewScope="scope-progressive" />);
    expect(await screen.findByText('Streamed early')).toBeDefined();
    view.rerender(<ChatEntryView entry={{ ...entry, md: `${partial}ing later"}]}}` }} viewScope="scope-progressive" />);
    expect(await screen.findByText('still writing later')).toBeDefined();
  });

  it('falls back to code block + localized error on malformed final JSON', async () => {
    registerA2uiBlock();
    const { container } = renderMd('```a2ui\nnot-json\n```', false);
    await waitFor(() => expect(container.querySelector('.sx-a2ui-error')).not.toBeNull());
    expect(container.querySelector('pre code')?.textContent).toContain('not-json');
  });

  it('warns inline on unsupported envelopes and keeps the surface usable', async () => {
    registerA2uiBlock();
    const md = [
      '```a2ui',
      JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } }),
      JSON.stringify({ version: '1.0', callRendererFunction: { functionCallId: 'f', callFunction: { '@call': 'x' } } }),
      JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text: 'Still usable' }] } }),
      '```',
    ].join('\n');
    renderMd(md, false);
    expect(await screen.findByText('Still usable')).toBeDefined();
    expect(document.querySelector('.sx-a2ui-error')?.textContent).toContain('Unsupported A2UI message envelope');
  });

  it('keeps separate state per blockKey and survives remount', async () => {
    registerA2uiBlock();
    const md = [
      '```a2ui',
      JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } }),
      JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/name' } }] } }),
      JSON.stringify({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/name', value: 'Ada' } }),
      '```',
    ].join('\n');
    const { unmount } = renderMd(md);
    const input = await screen.findByLabelText('Name');
    fireEvent.change(input, { target: { value: 'Grace' } });
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
    unmount();
    renderMd(md);
    // 同 entryKey 重挂（store 续态）
    expect((await screen.findByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
  });

  it('retains input state from streaming tail through finished static render and remount with same viewScope', async () => {
    registerA2uiBlock();
    const fence = textFieldFence('s', 'Ada');
    const md = `Intro\n\n${fence}`;
    const split = streamMdBlocks(md);
    expect(split.tail).toBe(fence);
    expect(split.tailStart).toBe(7);

    const streamed = renderScopedMd(split.tail, { entryKey: 'e2', viewScope: 'v2', offsetBase: split.tailStart }, false);
    const input = await screen.findByLabelText('Name');
    fireEvent.change(input, { target: { value: 'Grace' } });
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
    streamed.unmount();

    const finished = renderScopedMd(md, { entryKey: 'e2', viewScope: 'v2' });
    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace'));
    finished.unmount();

    renderScopedMd(md, { entryKey: 'e2', viewScope: 'v2' });
    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace'));
  });

  it('gives distinct keys to two a2ui fences inside one streaming item', async () => {
    registerA2uiBlock();
    const md = `${textFieldFence('s1', 'A')}\n${textFieldFence('s2', 'B')}`;
    const split = streamMdBlocks(md);
    expect(split.blocks).toEqual([]);
    renderScopedMd(split.tail, { entryKey: 'e3', viewScope: 'v3', offsetBase: split.tailStart }, false);
    const inputs = await screen.findAllByLabelText('Name');
    expect(inputs).toHaveLength(2);
    expect((inputs[0] as HTMLInputElement).value).toBe('A');
    expect((inputs[1] as HTMLInputElement).value).toBe('B');
    fireEvent.change(inputs[0]!, { target: { value: 'X' } });
    const after = screen.getAllByLabelText('Name');
    expect((after[0] as HTMLInputElement).value).toBe('X');
    expect((after[1] as HTMLInputElement).value).toBe('B');
  });

  it('keeps state through EntryViews streaming -> finished -> remount with same viewScope', async () => {
    registerA2uiBlock();
    const md = `Intro\n\n${textFieldFence('s', 'Ada')}`;
    const entry: ChatEntry = { key: 'entry-stream-retain', kind: 'assistant', md, streaming: true };
    const view = render(<ChatEntryView entry={entry} viewScope="scope-retain" />);
    const input = await screen.findByLabelText('Name');
    fireEvent.change(input, { target: { value: 'Grace' } });
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
    view.rerender(<ChatEntryView entry={{ ...entry, streaming: false }} viewScope="scope-retain" />);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace');
    view.unmount();

    render(<ChatEntryView entry={{ ...entry, streaming: false }} viewScope="scope-retain" />);
    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Grace'));
  });

  it('keeps two A2UI fences in one streaming item separate through EntryViews', async () => {
    registerA2uiBlock();
    const md = `${textFieldFence('s1', 'A')}\n${textFieldFence('s2', 'B')}`;
    const entry: ChatEntry = { key: 'entry-two-fences', kind: 'assistant', md, streaming: true };
    render(<ChatEntryView entry={entry} viewScope="scope-two" />);
    const inputs = await screen.findAllByLabelText('Name');
    expect(inputs).toHaveLength(2);
    expect((inputs[0] as HTMLInputElement).value).toBe('A');
    expect((inputs[1] as HTMLInputElement).value).toBe('B');
    fireEvent.change(inputs[0]!, { target: { value: 'X' } });
    const after = screen.getAllByLabelText('Name');
    expect((after[0] as HTMLInputElement).value).toBe('X');
    expect((after[1] as HTMLInputElement).value).toBe('B');
  });
});
