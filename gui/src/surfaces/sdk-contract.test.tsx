import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { A2uiSurface, createComponentImplementation } from '@a2ui/react';
import { BASIC_FUNCTIONS, MessageProcessor, TextApi, basicCatalog } from '@a2ui/web_core/v1_0';

const TextProbe = createComponentImplementation(TextApi, ({ props }) => {
  const p = props as unknown as { text?: unknown };
  return <span data-testid="probe">{String(p.text ?? '')}</span>;
});

describe('A2UI SDK contract', () => {
  it('basicCatalog v1.0 exposes standard id, 18 components and standard functions', () => {
    expect(basicCatalog.id).toBe('https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json');
    expect(basicCatalog.protocolVersion).toBe('1.0');
    expect(basicCatalog.components.size).toBe(18);
    for (const name of ['formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize', 'required', 'regex', 'length', 'numeric', 'email', 'openUrl', 'and', 'or', 'not']) {
      expect(basicCatalog.functions.has(name)).toBe(true);
    }
  });

  it('withEntries accepts React implementations and A2uiSurface renders a v1.0 surface', () => {
    const custom = basicCatalog.withEntries([TextProbe] as never, BASIC_FUNCTIONS);
    const processor = new MessageProcessor([custom as never], undefined, { version: '1.0', reportErrorsOnly: true });
    processor.processMessages([
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'probe-surface',
          catalogId: custom.id,
          components: [{ id: 'root', component: 'Text', text: 'Hello A2UI' }],
        },
      },
    ] as never);
    const surface = processor.getSurface('probe-surface');
    expect(surface).toBeDefined();
    render(<A2uiSurface surface={surface as never} />);
    expect(screen.getByTestId('probe').textContent).toBe('Hello A2UI');
  });
});
