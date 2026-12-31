import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MdBlockDraftContext, MdBlockScopeContext } from '../../pages/chat/md-blocks';
import { mdComponentsPlain, renderMdCached } from '../../pages/chat/md-render';
import { registerA2uiBlock } from './register';
import { resetSurfaceBlockStoreForTest } from '../runtime-store';
import { A2UI_BASIC_CATALOG_ID } from '../protocol';
import { setLanguage } from '../../i18n';

setLanguage('en');

const surface = (text: string): string => [
  '```a2ui',
  JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } }),
  JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text }] } }),
  '```',
].join('\n');

function renderMd(md: string, draft = false) {
  return render(
    <MdBlockScopeContext.Provider value={{ entryKey: 'e1', viewScope: 'v1' }}>
      <MdBlockDraftContext.Provider value={draft}>
        {renderMdCached(md, mdComponentsPlain)}
      </MdBlockDraftContext.Provider>
    </MdBlockScopeContext.Provider>,
  );
}

afterEach(() => resetSurfaceBlockStoreForTest());

describe('A2uiBlock', () => {
  it('renders an a2ui fence through the generic block registry', async () => {
    registerA2uiBlock();
    renderMd(surface('Hello from A2UI'));
    expect(await screen.findByText('Hello from A2UI')).toBeDefined();
  });

  it('shows a skeleton while draft has no surface yet and renders after complete lines', async () => {
    registerA2uiBlock();
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } });
    const { container, rerender } = render(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached('```a2ui\n', mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    await waitFor(() => expect(container.querySelector('.sx-a2ui-skeleton')).not.toBeNull());
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'e2', viewScope: 'v1' }}>
        <MdBlockDraftContext.Provider value={true}>
          {renderMdCached(`\`\`\`a2ui\n${create}\n`, mdComponentsPlain)}
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    // 有 surface 后不再显示骨架（即使内容为空）
    await waitFor(() => expect(container.querySelector('.sx-a2ui-block')).not.toBeNull());
  });

  it('falls back to code block + localized error on malformed final JSON', async () => {
    registerA2uiBlock();
    const { container } = renderMd('```a2ui\nnot-json\n```', false);
    await waitFor(() => expect(container.querySelector('.sx-a2ui-error')).not.toBeNull());
    expect(container.querySelector('pre code')?.textContent).toContain('not-json');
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
});
