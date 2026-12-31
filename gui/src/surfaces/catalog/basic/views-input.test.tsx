import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { A2uiSurface } from '@a2ui/react';
import { BASIC_FUNCTIONS, MessageProcessor, basicCatalog } from '@a2ui/web_core/v1_0';
import { SUNSHINE_BASIC_COMPONENTS } from './index';
import { SurfaceHostProvider, SurfaceInteractionProvider, type SurfaceHostBridge } from '../../host-bridge';

function renderInput(
  components: unknown[],
  dataModel: Record<string, unknown>,
  opts?: { bridge?: SurfaceHostBridge; onAction?: (action: unknown) => void },
) {
  const catalog = basicCatalog.withEntries([...SUNSHINE_BASIC_COMPONENTS] as never, BASIC_FUNCTIONS);
  const processor = new MessageProcessor([catalog as never], opts?.onAction as never, { version: '1.0', reportErrorsOnly: true });
  processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 'f', catalogId: catalog.id, components, dataModel } }] as never);
  const surface = processor.getSurface('f');
  if (surface === undefined) throw new Error('surface not created');
  const tree = <A2uiSurface surface={surface as never} />;
  const bridge = opts?.bridge;
  render(
    bridge === undefined
      ? tree
      : (
        <SurfaceHostProvider value={bridge}>
          <SurfaceInteractionProvider value={{ pending: false, readOnly: bridge.readOnly }}>
            {tree}
          </SurfaceInteractionProvider>
        </SurfaceHostProvider>
      ),
  );
}

function interactiveBridge(): SurfaceHostBridge {
  return { readOnly: false, supportedCatalogIds: [], submitAction: vi.fn(async () => {}), openUrl: vi.fn() };
}

describe('Basic Catalog input views', () => {
  it('TextField two-way binding updates local data model and derived Text without host action', () => {
    const submit = vi.fn(async () => {});
    const bridge: SurfaceHostBridge = { readOnly: false, supportedCatalogIds: [], submitAction: submit, openUrl: vi.fn() };
    renderInput([
      { id: 'root', component: 'Column', children: ['name', 'greeting'] },
      { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/name' } },
      { id: 'greeting', component: 'Text', text: { '@call': 'formatString', args: { value: 'Hello ${/name}' } } },
    ], { name: 'Ada' }, { bridge });
    expect(screen.getByText('Hello Ada')).toBeDefined();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Grace' } });
    expect(screen.getByText('Hello Grace')).toBeDefined();
    expect(submit).not.toHaveBeenCalled();
  });

  it('Button dispatches a standard action payload once', async () => {
    const received: unknown[] = [];
    renderInput([
      { id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', userMessage: 'Go' } } },
      { id: 'label', component: 'Text', text: 'Run' },
    ], {}, { bridge: interactiveBridge(), onAction: (action) => received.push(action) });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toMatchObject({ name: 'go', userMessage: 'Go' });
  });

  it('disables Button when @checks fails', () => {
    renderInput([
      { id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', userMessage: 'Go' } }, '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Required' }] },
      { id: 'label', component: 'Text', text: 'Run' },
    ], { name: '' }, { bridge: interactiveBridge() });
    expect((screen.getByRole('button', { name: 'Run' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('disables action Button in read-only host with data-tip explanation', () => {
    const readOnlyBridge: SurfaceHostBridge = { readOnly: true, supportedCatalogIds: [], submitAction: vi.fn(async () => {}), openUrl: vi.fn() };
    renderInput([
      { id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', userMessage: 'Go' } } },
      { id: 'label', component: 'Text', text: 'Run' },
    ], {}, { bridge: readOnlyBridge });
    const button = screen.getByRole('button', { name: 'Run' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const wrap = button.closest('.sx-a2ui-button-wrap');
    expect(wrap?.getAttribute('data-tip')).toBe('Actions are unavailable in read-only view');
  });
});
