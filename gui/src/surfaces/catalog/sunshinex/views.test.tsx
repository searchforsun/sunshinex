import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { A2uiSurface } from '@a2ui/react';
import { MessageProcessor } from '@a2ui/web_core';
import { sunshinexCatalog } from '../../catalog-registry';
import { A2UI_SUNSHINE_CATALOG_ID } from '../../protocol';

function renderSurface(components: unknown[], dataModel: Record<string, unknown> = {}): void {
  const processor = new MessageProcessor([sunshinexCatalog as never], undefined, { version: '1.0', reportErrorsOnly: true });
  const errors = processor.processMessagesWithErrors([{
    version: '1.0',
    createSurface: { surfaceId: 's', catalogId: A2UI_SUNSHINE_CATALOG_ID, components, dataModel },
  }] as never);
  expect(errors).toEqual([]);
  const surface = processor.getSurface('s');
  expect(surface).toBeDefined();
  render(<A2uiSurface surface={surface as never} />);
}

describe('Sunshinex domain catalog views', () => {
  it('renders Chart (bar) and Table from bound data model arrays', () => {
    renderSurface([
      { id: 'root', component: 'Column', children: ['chart', 'table'] },
      {
        id: 'chart',
        component: 'Chart',
        title: 'Quarterly sales',
        chartType: 'bar',
        categories: { '@path': '/labels' },
        series: [
          { name: 'A', values: { '@path': '/a' } },
          { name: 'B', values: { '@path': '/b' } },
        ],
      },
      {
        id: 'table',
        component: 'Table',
        caption: 'Details',
        columns: [{ key: 'name', label: 'Name' }, { key: 'total' }],
        rows: { '@path': '/rows' },
      },
    ], {
      labels: ['Q1', 'Q2'],
      a: [1, 2],
      b: [3, 4],
      rows: [{ name: 'Ada', total: 10 }],
    });
    expect(screen.getByText('Quarterly sales')).toBeDefined();
    expect(screen.getByText('A')).toBeDefined();
    expect(screen.getByText('B')).toBeDefined();
    expect(screen.getByText('Details')).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'total' })).toBeDefined();
    expect(screen.getByText('Ada')).toBeDefined();
    expect(screen.getByText('10')).toBeDefined();
    expect(document.querySelector('svg[role="img"]')).not.toBeNull();
    expect(document.querySelectorAll('.sx-a2ui-chart-bar').length).toBeGreaterThanOrEqual(4);
    expect(document.querySelector('.sx-a2ui-table-el')).not.toBeNull();
  });

  it('renders Chart line and empty-state table safely', () => {
    renderSurface([
      { id: 'root', component: 'Column', children: ['chart', 'table'] },
      {
        id: 'chart',
        component: 'Chart',
        categories: ['One', 'Two', 'Three'],
        series: [{ name: 'S', values: [5, 9, 7] }],
      },
      { id: 'table', component: 'Table', columns: [{ key: 'k', label: 'K' }], rows: [] },
    ]);
    expect(document.querySelectorAll('.sx-a2ui-chart-line').length).toBe(1);
    expect(document.querySelectorAll('.sx-a2ui-chart-dot').length).toBe(3);
    expect(screen.getByText('No rows')).toBeDefined();
    // 文本内容经 React 转义，模型数据不产生 HTML 节点
    expect(document.querySelector('script')).toBeNull();
  });
});
