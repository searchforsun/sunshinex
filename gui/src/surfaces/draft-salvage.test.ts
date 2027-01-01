import { describe, expect, it } from 'vitest';
import { salvageUpdateComponents } from './draft-salvage';

describe('draft JSONL updateComponents salvage', () => {
  it('extracts only complete component objects from an incomplete updateComponents line', () => {
    const line = '{"version":"1.0","updateComponents":{"surfaceId":"s","components":[{"id":"root","component":"Column","children":["a","b"]},{"id":"a","component":"Text","text":"A"},{"id":"b","component":"Text","text":"B';
    expect(salvageUpdateComponents(line)).toEqual({
      surfaceId: 's',
      components: [
        { id: 'root', component: 'Column', children: ['a', 'b'] },
        { id: 'a', component: 'Text', text: 'A' },
      ],
    });
  });

  it('handles braces/brackets inside JSON strings and stops before an incomplete trailing object', () => {
    const line = '{"version":"1.0","updateComponents":{"surfaceId":"main","components":[{"id":"t","component":"Text","text":"a } ] \\"quoted\\" ["},{"id":"u","component":"Text","text":{"@path":"/x"';
    expect(salvageUpdateComponents(line)).toEqual({
      surfaceId: 'main',
      components: [{ id: 't', component: 'Text', text: 'a } ] "quoted" [' }],
    });
  });

  it('builds a partial Table component with complete columns and rows while rows are still streaming', () => {
    const line = '{"version":"1.0","updateComponents":{"surfaceId":"s","components":[{"id":"root","component":"Column","children":["t"]},{"id":"t","component":"Table","caption":"Cost","columns":[{"key":"name","label":"Name"}],"rows":[{"name":"A"},{"name":"B"},{"name":"C';
    expect(salvageUpdateComponents(line)).toEqual({
      surfaceId: 's',
      components: [{ id: 'root', component: 'Column', children: ['t'] }],
      partial: {
        id: 't',
        component: 'Table',
        caption: 'Cost',
        columns: [{ key: 'name', label: 'Name' }],
        rows: [{ name: 'A' }, { name: 'B' }],
      },
    });
  });

  it('builds a partial Chart component with completed categories and numeric points while values stream', () => {
    const line = '{"version":"1.0","updateComponents":{"surfaceId":"s","components":[{"id":"c","component":"Chart","title":"Sales","chartType":"bar","categories":["Q1","Q2","Q3"],"series":[{"name":"A","values":[1,2,3';
    expect(salvageUpdateComponents(line)).toEqual({
      surfaceId: 's',
      components: [],
      partial: {
        id: 'c',
        component: 'Chart',
        title: 'Sales',
        chartType: 'bar',
        categories: ['Q1', 'Q2', 'Q3'],
        series: [{ name: 'A', values: [1, 2] }],
      },
    });
  });

  it('skips incomplete strings/numbers and leaves non-Table/Chart partial components untouched', () => {
    const chart = '{"version":"1.0","updateComponents":{"surfaceId":"s","components":[{"id":"c","component":"Chart","categories":["Q1"],"series":[{"name":"A","values":[1';
    expect(salvageUpdateComponents(chart)).toBeNull();
    const table = '{"version":"1.0","updateComponents":{"surfaceId":"s","components":[{"id":"t","component":"Table","columns":[{"key":"name"}],"rows":[{"name":"A"}]},{"id":"x","component":"Text","text":"still writ';
    const salvaged = salvageUpdateComponents(table);
    expect(salvaged?.partial).toBeUndefined();
    expect(salvaged?.components.map((c) => c.id)).toEqual(['t']);
  });

  it('returns null before surfaceId/components are readable or for other envelopes', () => {
    expect(salvageUpdateComponents('{"version":"1.0","updateComponents":')).toBeNull();
    expect(salvageUpdateComponents('{"version":"1.0","createSurface":{"surfaceId":"s"}}')).toBeNull();
    expect(salvageUpdateComponents('{"version":"1.0","updateDataModel":{"surfaceId":"s","path":"/x","value":1}}')).toBeNull();
  });
});
