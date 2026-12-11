/**
 * /app/tree 本地分支测试（2026-12-09「侧栏本地和远程的目录都能打开」）：root 寻址不绑会话——
 * root 显式路径/缺省 homedir、rel 绝对覆盖（path.resolve 语义）、行携带 abs 绝对路径、响应回带
 * base、?query= 命中面路径=绝对（宿主机开签直用）。直接驱动 handleAppTree（假 io 面,沿
 * file-handlers.test 假 io 通式）；远程臂在 file-handlers.remote.test.ts（helper 同文件在册）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { handleAppTree } from './file-handlers';

function fakeIo(): { io: Parameters<typeof handleAppTree>[0]; sent: Array<{ status: number; body: Record<string, unknown> }> } {
  const sent: Array<{ status: number; body: Record<string, unknown> }> = [];
  return {
    io: {
      send: (_res: http.ServerResponse, status: number, body: object) => {
        sent.push({ status, body: body as Record<string, unknown> });
      },
      sessionFor: () => undefined,
    },
    sent,
  };
}

function appReq(query: string): http.IncomingMessage {
  return { url: `/app/tree${query}` } as unknown as http.IncomingMessage;
}

const fakeRes = {} as http.ServerResponse;

test('/app/tree 本地：root 显式路径单层列举、行携带 abs、响应回带 base', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-tree-'));
  fs.mkdirSync(path.join(root, 'sub'));
  fs.writeFileSync(path.join(root, 'a.ts'), 'x');
  fs.writeFileSync(path.join(root, 'sub', 'b.ts'), 'y');
  const { io, sent } = fakeIo();
  try {
    await handleAppTree(io, appReq(`?root=${encodeURIComponent(root)}`), fakeRes);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.status, 200);
    const body = sent[0]!.body as { base: string; entries: Array<{ name: string; kind: string; abs: string }>; truncated?: boolean };
    assert.equal(body.base, root, '响应回带解析基目录');
    const names = body.entries.map((e) => `${e.name}:${e.kind}`).sort();
    assert.deepEqual(names, ['a.ts:file', 'sub:dir']);
    for (const e of body.entries) assert.equal(e.abs, path.join(root, e.name), '行 abs=绝对路径');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('/app/tree 本地：root 缺省=homedir（/dirpicker 同款浏览缺省）；深层 rel 绝对覆盖 base', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-tree-deep-'));
  fs.mkdirSync(path.join(root, 'sub'));
  fs.writeFileSync(path.join(root, 'sub', 'b.ts'), 'y');
  const { io, sent } = fakeIo();
  try {
    await handleAppTree(io, appReq(''), fakeRes);
    const body = sent[sent.length - 1]!.body as { base: string; entries: unknown[] };
    assert.equal(body.base, os.homedir(), 'root 缺省=homedir');
    // 深层:rel 绝对覆盖 base(path.resolve 语义——此电脑树开签的绝对寻址通道)
    await handleAppTree(io, appReq(`?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path.resolve(root, 'sub'))}`), fakeRes);
    const deep = sent[sent.length - 1]!.body as { base: string; entries: Array<{ name: string; abs: string }> };
    assert.equal(deep.base, path.resolve(root, 'sub'));
    assert.ok(deep.entries.some((e) => e.name === 'b.ts'), '深层 rel 绝对命中 sub 目录');
    assert.equal(deep.entries[0]!.abs, path.join(path.resolve(root, 'sub'), deep.entries[0]!.name));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('/app/tree 本地 ?query= 命中面路径=绝对（宿主机开签直用,免二次拼接）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-tree-q-'));
  fs.writeFileSync(path.join(root, 'target.ts'), 'x');
  const { io, sent } = fakeIo();
  try {
    await handleAppTree(io, appReq(`?root=${encodeURIComponent(root)}&query=${encodeURIComponent('target')}&refresh=1`), fakeRes);
    const body = sent[sent.length - 1]!.body as { results: Array<{ path: string }> };
    assert.ok(body.results.length >= 1);
    for (const h of body.results) assert.ok(path.isAbsolute(h.path), `命中路径须绝对: ${h.path}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
