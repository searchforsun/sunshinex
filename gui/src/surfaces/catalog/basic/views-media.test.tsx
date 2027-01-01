import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { A2uiSurface } from '@a2ui/react';
import { BASIC_FUNCTIONS, MessageProcessor, basicCatalog } from '@a2ui/web_core/v1_0';
import { SUNSHINE_MEDIA_COMPONENTS } from './views-media';
import { SUNSHINE_LAYOUT_COMPONENTS } from './views-layout';

function renderMedia(components: unknown[]) {
  const catalog = basicCatalog.withEntries([...SUNSHINE_MEDIA_COMPONENTS, ...SUNSHINE_LAYOUT_COMPONENTS] as never, BASIC_FUNCTIONS);
  const processor = new MessageProcessor([catalog as never], undefined, { version: '1.0', reportErrorsOnly: true });
  processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 'm', catalogId: catalog.id, components } }] as never);
  const surface = processor.getSurface('m');
  if (surface === undefined) throw new Error('surface not created');
  render(<A2uiSurface surface={surface as never} />);
}

describe('Basic Catalog media views', () => {
  it('renders Text markdown and escapes HTML scripts', () => {
    renderMedia([{ id: 'root', component: 'Text', text: 'Hello **world** <script>alert(1)</script>' }]);
    expect(screen.getByText('world')).toBeDefined();
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('.sx-a2ui-text')).not.toBeNull();
  });

  it('rejects non-http media URLs and renders Icon whitelist', () => {
    renderMedia([
      { id: 'root', component: 'Column', children: ['icon', 'video'] },
      { id: 'icon', component: 'Icon', name: 'check' },
      { id: 'video', component: 'Video', url: 'javascript:alert(1)' },
    ]);
    expect(document.querySelector('.sx-a2ui-icon')).not.toBeNull();
    expect(document.querySelector('.sx-a2ui-media-error')).not.toBeNull();
  });
});
