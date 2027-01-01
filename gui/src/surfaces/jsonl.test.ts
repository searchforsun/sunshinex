import { describe, expect, it } from 'vitest';
import { JsonlLineBuffer } from './jsonl';
import { SURFACE_LIMITS } from './limits';

describe('JsonlLineBuffer', () => {
  it('buffers partial lines across pushes and ignores blank lines', () => {
    const buf = new JsonlLineBuffer();
    expect(buf.push('{"a":').lines).toEqual([]);
    expect(buf.push('1}\n\n{"b":2}\n').lines).toEqual(['{"a":1}', '{"b":2}']);
    expect(buf.finish().lines).toEqual([]);
  });

  it('takeParsableTail only consumes valid complete JSON from draft tail', () => {
    const buf = new JsonlLineBuffer();
    buf.push('{"version":"1.0"');
    expect(buf.takeParsableTail().lines).toEqual([]);
    buf.push('}');
    expect(buf.takeParsableTail().lines).toEqual(['{"version":"1.0"}']);
  });

  it('rejects blocks over byte/line limits', () => {
    const buf = new JsonlLineBuffer();
    const err = buf.push('x'.repeat(SURFACE_LIMITS.maxBlockBytes + 1)).error;
    expect(err?.code).toBe('LIMIT_EXCEEDED');
  });
});
