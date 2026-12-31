import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { A2uiSurface } from '@a2ui/react';
import { BASIC_FUNCTIONS, MessageProcessor, basicCatalog } from '@a2ui/web_core/v1_0';
import { SUNSHINE_LAYOUT_COMPONENTS } from './views-layout';
import { SUNSHINE_MEDIA_COMPONENTS } from './views-media';

function renderSurface(components: unknown[], dataModel: Record<string, unknown> = {}, catalogId?: string) {
  const catalog = basicCatalog.withEntries([...SUNSHINE_LAYOUT_COMPONENTS, ...SUNSHINE_MEDIA_COMPONENTS] as never, BASIC_FUNCTIONS);
  const processor = new MessageProcessor([catalog as never], undefined, { version: '1.0', reportErrorsOnly: true });
  processor.processMessages([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'test',
        catalogId: catalogId ?? catalog.id,
        components,
        dataModel,
      },
    },
  ] as never);
  const surface = processor.getSurface('test');
  if (surface === undefined) throw new Error('surface not created');
  render(<A2uiSurface surface={surface as never} />);
}

describe('Basic Catalog layout views', () => {
  it('renders Card > Column > [Text, Divider]', () => {
    renderSurface([
      { id: 'root', component: 'Card', child: 'col' },
      { id: 'col', component: 'Column', children: ['title', 'div'] },
      { id: 'title', component: 'Text', text: 'Title' },
      { id: 'div', component: 'Divider' },
    ]);
    expect(screen.getByText('Title')).toBeDefined();
    expect(document.querySelector('.sx-a2ui-card')).not.toBeNull();
    expect(document.querySelector('.sx-a2ui-divider')).not.toBeNull();
  });

  it('renders Tabs with local active tab state', () => {
    renderSurface([
      { id: 'root', component: 'Tabs', tabs: [{ title: 'One', child: 'a' }, { title: 'Two', child: 'b' }] },
      { id: 'a', component: 'Text', text: 'Tab A' },
      { id: 'b', component: 'Text', text: 'Tab B' },
    ]);
    expect(screen.getByText('Tab A')).toBeDefined();
    expect(screen.queryByText('Tab B')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Two' }));
    expect(screen.getByText('Tab B')).toBeDefined();
  });

  it('opens Modal from an accessible keyboard trigger (Enter and Space)', () => {
    renderSurface([
      { id: 'root', component: 'Column', children: ['modal'] },
      { id: 'modal', component: 'Modal', trigger: 'open', content: 'body' },
      { id: 'open', component: 'Text', text: 'Open details' },
      { id: 'body', component: 'Text', text: 'Modal body' },
    ]);
    const trigger = screen.getByRole('button', { name: 'Open details' });
    expect(trigger.getAttribute('tabindex')).toBe('0');
    expect(screen.queryByText('Modal body')).toBeNull();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getByText('Modal body')).toBeDefined();
  });

  it('opens Modal with Space key on the trigger', () => {
    renderSurface([
      { id: 'root', component: 'Column', children: ['modal'] },
      { id: 'modal', component: 'Modal', trigger: 'open', content: 'body' },
      { id: 'open', component: 'Text', text: 'Open details' },
      { id: 'body', component: 'Text', text: 'Modal body' },
    ]);
    const trigger = screen.getByRole('button', { name: 'Open details' });
    fireEvent.keyDown(trigger, { key: ' ' });
    expect(screen.getByText('Modal body')).toBeDefined();
  });
});
