import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { createComponentImplementation } from '@a2ui/react';
import { BASIC_FUNCTIONS, TextApi, basicCatalog } from '@a2ui/web_core/v1_0';
import { SurfaceHost } from './SurfaceHost';
import { createSurfaceRuntime } from '../runtime';
import { setLanguage } from '../../i18n';

setLanguage('en');

const ThrowingText = createComponentImplementation(TextApi, ({ props }) => {
  const p = props as unknown as { text?: unknown };
  if (p.text === 'boom') throw new Error('render exploded');
  return <span>{String(p.text ?? '')}</span>;
});

describe('SurfaceHost error boundary', () => {
  it('shows inline error with source fallback and recovers when source identity changes', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const catalog = basicCatalog.withEntries([ThrowingText] as never, BASIC_FUNCTIONS);
    const runtime = createSurfaceRuntime({ catalogs: [catalog as never] });
    const create = JSON.stringify({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id } });
    const update = (text: string): string => JSON.stringify({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text }] } });
    const source = `${create}\n${update('boom')}`;
    runtime.applyLine(create);
    runtime.applyLine(update('boom'));

    const { container, rerender } = render(<SurfaceHost runtime={runtime} pending={false} source={source} />);
    await waitFor(() => expect(container.querySelector('.sx-a2ui-error')).not.toBeNull());
    expect(container.querySelector('.sx-a2ui-error')?.textContent).toContain('Unable to render this interface.');
    expect(container.querySelector('.code-block pre code')).not.toBeNull();

    act(() => {
      runtime.applyLine(update('recovered'));
    });
    rerender(<SurfaceHost runtime={runtime} pending={false} source={`${source}\n${update('recovered')}`} />);
    await waitFor(() => expect(screen.getByText('recovered')).toBeDefined());
    expect(container.querySelector('.sx-a2ui-error')).toBeNull();
    runtime.dispose();
    consoleError.mockRestore();
  });
});
