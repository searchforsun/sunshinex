import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { readStaticAsset } from './daemon-static';
import { listSessions, sessionsDir } from '../session/journal';

describe('daemon-static & listSessions perf optimizations (2026-12-01)', () => {
  it('readStaticAsset 对 ≥1KB 可压缩资源返回有效 gzip 并按 mtime/size 缓存，变更后自动失效', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-static-'));
    const jsFile = path.join(dir, 'bundle.js');
    const content1 = 'console.log("sunshinex-payload");\n'.repeat(200);
    fs.writeFileSync(jsFile, content1, 'utf8');

    const raw = await readStaticAsset(jsFile, false);
    assert.ok(raw !== null);
    assert.equal(raw.gzipped, false);
    assert.equal(raw.body.toString('utf8'), content1);

    const gz1 = await readStaticAsset(jsFile, true);
    assert.ok(gz1 !== null);
    assert.equal(gz1.gzipped, true);
    assert.ok(gz1.body.length < raw.body.length, 'gzip 后体积显著缩小');
    assert.equal(zlib.gunzipSync(gz1.body).toString('utf8'), content1);

    // 二次读取命中缓存
    const gz2 = await readStaticAsset(jsFile, true);
    assert.ok(gz2 !== null && gz2.body === gz1.body, '未变更文件直接命中 gzip 缓存引用');

    // 文件内容变更后缓存失效返回新压缩体
    const content2 = 'console.log("updated-bundle");\n'.repeat(260);
    fs.writeFileSync(jsFile, content2, 'utf8');
    const gz3 = await readStaticAsset(jsFile, true);
    assert.ok(gz3 !== null && gz3.gzipped);
    assert.equal(zlib.gunzipSync(gz3.body).toString('utf8'), content2);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('listSessions 只读头部即可解析超大 jsonl 摘要，并在文件追加变更后按 (mtimeMs,size) 自动更新缓存', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-list-'));
    const sdir = sessionsDir(dataDir);
    fs.mkdirSync(sdir, { recursive: true });
    const file = path.join(sdir, 's-big.jsonl');
    const pad = 'x'.repeat(200_000);
    const lines = [
      JSON.stringify({ t: 'header', version: 1, sessionId: 's-big', createdAt: '2026-12-01T00:00:00.000Z' }),
      JSON.stringify({ t: 'user', text: 'first-goal-summary', ts: 1 }),
      JSON.stringify({ t: 'assistant', text: pad, ts: 2 }),
    ].join('\n') + '\n';
    fs.writeFileSync(file, lines, 'utf8');

    const r1 = listSessions(dataDir);
    assert.equal(r1.length, 1);
    assert.equal(r1[0]!.firstUser, 'first-goal-summary');
    assert.equal(r1[0]!.createdAt, '2026-12-01T00:00:00.000Z');

    // 第二次走 (mtimeMs, size) 缓存结果一致
    const r2 = listSessions(dataDir);
    assert.equal(r2[0]!.firstUser, 'first-goal-summary');

    // 重写首行变更 size，缓存应失效并反映新摘要
    const updated = [
      JSON.stringify({ t: 'header', version: 1, sessionId: 's-big', createdAt: '2026-12-01T00:00:00.000Z' }),
      JSON.stringify({ t: 'user', text: 'updated-goal-summary-v2', ts: 3 }),
      JSON.stringify({ t: 'assistant', text: pad + 'more', ts: 4 }),
    ].join('\n') + '\n';
    fs.writeFileSync(file, updated, 'utf8');
    const r3 = listSessions(dataDir);
    assert.equal(r3[0]!.firstUser, 'updated-goal-summary-v2');
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});
