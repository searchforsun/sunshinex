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

  it('returns null before surfaceId/components are readable or for other envelopes', () => {
    expect(salvageUpdateComponents('{"version":"1.0","updateComponents":')).toBeNull();
    expect(salvageUpdateComponents('{"version":"1.0","createSurface":{"surfaceId":"s"}}')).toBeNull();
    expect(salvageUpdateComponents('{"version":"1.0","updateDataModel":{"surfaceId":"s","path":"/x","value":1}}')).toBeNull();
  });
});
