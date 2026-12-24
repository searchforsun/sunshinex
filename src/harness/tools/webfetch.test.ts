import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { ToolRegistry } from '../tools';
import { SecurityGuard } from '../security/guard';
import { PolicyEngine } from '../security/policy';
import { ProcessSandbox } from '../security/sandbox';
import { SafetyChain } from '../security/chain';
import { builtinTools } from './builtin';
import { createToolOutputArchive } from './output-archive';
import { TOOL_OUTPUT_PREVIEW_DEFAULT } from '../../config/tool-output-limits';
import { Harness } from '../index';

/** 本地随机端口 mock server：不发真实外网 */
function startServer(body: string): Promise<{ url: string; close: () => void }> {
  return new Promise((resolve) => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(body);
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${addr.port}/`, close: () => srv.close() });
    });
  });
}

function registryFor(): { registry: ToolRegistry; safety: SafetyChain; root: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-webfetch-'));
  const safety = new SafetyChain(
    new SecurityGuard(new PolicyEngine(), 'full-access'),
    new ProcessSandbox(),
    root,
  );
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, root)) registry.register(t);
  return { registry, safety, root };
}

function safetyFor(root: string): SafetyChain {
  return new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), root);
}

test('webfetch 描述如实：原始 HTML 在结果里提取，不指向不存在的 saved file', () => {
  const { registry } = registryFor();
  const desc = registry.get('webfetch')?.description ?? '';
  assert.match(desc, /raw HTML markup/);
  assert.match(desc, /if truncated, read the saved-file path shown in the result/i, '仅截断时提示落盘路径');
  assert.equal(/use grep\/read on the saved file/i.test(desc), false, '不默认要求找 saved file');
});

test('webfetch：http 端点抓取成功', async () => {
  const srv = await startServer('hello sunshine');
  try {
    const { registry, safety } = registryFor();
    const r = await registry.execute('webfetch', { url: srv.url }, safety);
    assert.ok(r.ok);
    assert.equal(r.value.stdout, 'hello sunshine');
  } finally {
    srv.close();
  }
});

test('webfetch：正文超出口预算截断落盘（统一预算取代旧 100k slice，需注册 archive）', async () => {
  const srv = await startServer('x'.repeat(150_000));
  try {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-webfetch-'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-webfetch-arch-'));
    const archive = createToolOutputArchive(() => dir);
    const registry = new ToolRegistry();
    for (const t of builtinTools(safetyFor(root), root, { archive })) registry.register(t);
    const r = await registry.execute('webfetch', { url: srv.url }, safetyFor(root));
    assert.ok(r.ok);
    assert.ok(r.value.stdout.startsWith('x'.repeat(TOOL_OUTPUT_PREVIEW_DEFAULT)));
    const m = r.value.stdout.match(/\[truncated · full output: (.+)\]/);
    assert.ok(m, '含落盘路径提示');
    assert.equal(fs.readFileSync(m![1], 'utf8').length, 150_000);
  } finally {
    srv.close();
  }
});

test('webfetch：未注册 archive 保持无预算行为（旧桩语义不变）', async () => {
  const srv = await startServer('y'.repeat(150_000));
  try {
    const { registry, safety } = registryFor();
    const r = await registry.execute('webfetch', { url: srv.url }, safety);
    assert.ok(r.ok);
    assert.equal(r.value.stdout.length, 150_000);
  } finally {
    srv.close();
  }
});

test('webfetch：非法 scheme 在 guard 拒绝', async () => {
  const { registry, safety } = registryFor();
  const r = await registry.execute('webfetch', { url: 'ftp://example.com/x' }, safety);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.error.code, 'COMMAND_DENIED');
});

test('webfetch：URL 非法拒绝', async () => {
  const { registry, safety } = registryFor();
  const r = await registry.execute('webfetch', { url: 'not-a-url' }, safety);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.error.code, 'COMMAND_DENIED');
});

test('Harness 装配：无 AGENTS.md 时 webfetch 开箱可用', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-harness-nowl-'));
  const srv = await startServer('ok-data');
  try {
    const h = new Harness({ root, mode: 'full-access' });
    const r = await h.tools.execute('webfetch', { url: srv.url }, h.safety);
    assert.ok(r.ok);
    assert.equal(r.value.stdout, 'ok-data');
  } finally {
    srv.close();
  }
});

// ---------- O1 网络护栏（HARNESS-BACKLOG P1）：超时 + 下载量上限 ----------

test('webfetch O1:慢端点按旋钮超时失败（换回裸 fetch 无 signal 恒挂死,本例即红）', async () => {
  // 不回包的 server:连接受理后挂住——无护栏时 executor 永等
  const srv = await new Promise<{ url: string; close: () => void }>((resolve) => {
    const s = http.createServer(() => {}); // 有意不 end 响应
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${addr.port}/`, close: () => s.close() });
    });
  });
  const prev = process.env.SUNSHINEX_WEBFETCH_TIMEOUT_MS;
  process.env.SUNSHINEX_WEBFETCH_TIMEOUT_MS = '300';
  try {
    const { registry, safety } = registryFor();
    const r = await registry.execute('webfetch', { url: srv.url }, safety);
    assert.ok(!r.ok, '超时必须失败而非挂死');
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_WEBFETCH_TIMEOUT_MS;
    else process.env.SUNSHINEX_WEBFETCH_TIMEOUT_MS = prev;
    srv.close();
  }
});

test('webfetch O1:下载量 2MB 上限流式截断(3MB 端点早断,不再全量读入)', async () => {
  const srv = await startServer('z'.repeat(3 * 1024 * 1024));
  try {
    const { registry, safety } = registryFor();
    const started = Date.now();
    const r = await registry.execute('webfetch', { url: srv.url }, safety);
    assert.ok(r.ok);
    // 截断点=累计字节 ≥2MB 的那个 chunk 边界:文本长在 [2MB, 2MB+64K chunk 余量] 窗内
    const len = r.value.stdout.length;
    assert.ok(len >= 2 * 1024 * 1024, `截断在 2MB 之后(实长 ${len})`);
    assert.ok(len < 3 * 1024 * 1024, '3MB 端点必须早断,不落全量');
    assert.ok(Date.now() - started < 30_000, '截断路径秒级返回');
  } finally {
    srv.close();
  }
});
