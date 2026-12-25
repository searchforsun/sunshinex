import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadSpecFile } from './spec-file';
import { parseSubArgs } from './parse-sub-args';
import { emitError } from './json-out';

test('parseSubArgs：value/multi/bool 三形 + 位置参数', () => {
  const r = parseSubArgs(['add', 'demo', '--name=n', '--arg', 'a', '--arg=b', '--verbose'], {
    value: ['name'], multi: ['arg'], bool: ['verbose'],
  });
  assert.equal(r.bad, false);
  assert.equal(r.positional[0], 'add');
  assert.equal(r.positional[1], 'demo');
  assert.equal(r.flags.name, 'n');
  assert.deepEqual(r.flags.arg, ['a', 'b']);
  assert.equal(r.flags.verbose, true);
});

test('parseSubArgs：未知旗标/缺值/布尔带值 → bad', () => {
  assert.equal(parseSubArgs(['x', '--nope=1'], {}).bad, true);
  assert.equal(parseSubArgs(['x', '--name'], { value: ['name'] }).bad, true);
  assert.equal(parseSubArgs(['x', '--verbose=false'], { bool: ['verbose'] }).bad, true);
});

test('loadSpecFile：解析对象、未知键拒绝、consume 删除、非法 JSON/超限拒绝', () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'specfile-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try {
    const dir = path.join(cfg, 'tmp'); fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, 'ok.json');
    fs.writeFileSync(p, JSON.stringify({ name: 'demo', count: 2 }));
    assert.deepEqual(loadSpecFile(p, false, ['name', 'count']), { ok: true, spec: { name: 'demo', count: 2 } });
    assert.equal((loadSpecFile(p, false, ['name']) as { code: string }).code, 'SPEC_INVALID');
    const p2 = path.join(dir, 'consume.json'); fs.writeFileSync(p2, '{"name":"x"}');
    assert.equal(loadSpecFile(p2, true, ['name']).ok, true);
    assert.equal(fs.existsSync(p2), false);
    const bad = path.join(dir, 'bad.json'); fs.writeFileSync(bad, '[1]');
    assert.equal((loadSpecFile(bad, false) as { code: string }).code, 'SPEC_INVALID');
    const big = path.join(dir, 'big.json'); fs.writeFileSync(big, '{"x":"' + 'a'.repeat(1024 * 1024) + '"}');
    assert.equal((loadSpecFile(big, false) as { code: string }).code, 'SPEC_INVALID');
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});

test('emitError --json 输出错误信封并返回 1', () => {
  const chunks: string[] = [];
  const orig = console.log; console.log = (s?: unknown) => { chunks.push(String(s)); };
  try { assert.equal(emitError('NOT_FOUND', 'missing', true), 1); } finally { console.log = orig; }
  assert.deepEqual(JSON.parse(chunks.join('')), { ok: false, code: 'NOT_FOUND', error: 'missing' });
});
