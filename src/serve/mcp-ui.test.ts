import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMcpAppCsp, sanitizeCspDomains } from './mcp-ui';
import { startMcpSandboxProxy } from './mcp-sandbox';
import { McpHost } from '../harness/mcp/client';
import { ToolRegistry } from '../harness/tools';

test('CSP 生成：仅白名单域名，未声明域名默认拒绝，注入字符被过滤', () => {
  assert.deepEqual(sanitizeCspDomains(['https://cdn.example.com', 'bad; script-src *', "'unsafe-eval'", 'localhost:3000']), ['https://cdn.example.com', 'localhost:3000']);
  const csp = buildMcpAppCsp({
    resourceDomains: ['https://cdn.example.com'],
    connectDomains: ['https://api.example.com'],
  });
  assert.match(csp, /^default-src 'none'; /);
  assert.match(csp, /script-src 'unsafe-inline' https:\/\/cdn\.example\.com/);
  assert.match(csp, /connect-src https:\/\/api\.example\.com/);
  assert.match(csp, /frame-src 'none'/);
  assert.match(csp, /form-action 'none'/);
  assert.ok(!csp.includes('evil.example.com'));
  const bare = buildMcpAppCsp();
  assert.match(bare, /img-src data: blob:;/);
  assert.match(bare, /connect-src 'none'/);
});

test('沙箱代理：独立 loopback 端口/严格响应头/双 iframe 代理页', async () => {
  const proxy = await startMcpSandboxProxy();
  try {
    const r = await fetch(`${proxy.origin}/sandbox-proxy.html?nonce=n1`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy') ?? '', /connect-src 'none'/);
    const html = await r.text();
    assert.match(html, /sandbox', 'allow-scripts'/);
    assert.match(html, /srcdoc/);
    assert.match(html, /mcp-proxy/);
    const nf = await fetch(`${proxy.origin}/api/session`);
    assert.equal(nf.status, 404);
    assert.match(proxy.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  } finally {
    await proxy.close();
  }
});

test('McpHost UI 资源读取：ui:// 限制、2MB 上限、缓存、_meta 解析与工具 _meta.ui 元数据', async () => {
  const registry = new ToolRegistry();
  const host = new McpHost([{ name: 'srv', command: 'node' }], registry);
  const conns = (host as unknown as { conns: Map<string, unknown> }).conns;
  let reads = 0;
  conns.set('srv', {
    config: { name: 'srv', command: 'node' },
    client: {
      readResource: async (req: { uri: string }) => {
        reads += 1;
        return {
          contents: [{
            uri: req.uri,
            mimeType: 'text/html;profile=mcp-app',
            text: '<html><body>hello</body></html>',
            _meta: { csp: { connectDomains: ['https://api.example.com'] }, preferredSize: { height: 500 } },
          }],
        };
      },
      callTool: async () => ({ content: [{ type: 'text', text: 'ui tool ok' }] }),
    },
  });
  const r1 = await host.readUiResource('srv', 'ui://demo/app.html');
  assert.equal(r1.ok, true);
  assert.equal(r1.value?.html, '<html><body>hello</body></html>');
  assert.deepEqual(r1.value?.csp, { connectDomains: ['https://api.example.com'] });
  assert.deepEqual(r1.value?.preferredSize, { height: 500 });
  const r2 = await host.readUiResource('srv', 'ui://demo/app.html');
  assert.equal(r2.ok, true);
  assert.equal(reads, 1, '相同资源命中缓存');
  const badUri = await host.readUiResource('srv', 'file:///etc/passwd');
  assert.equal(badUri.ok, false);
  assert.equal(badUri.error?.code, 'INVALID_ARG');

  (host as unknown as { registerListedTools: (s: string, listed: unknown) => number }).registerListedTools('srv', {
    tools: [{ name: 'open', description: 'open app', inputSchema: { type: 'object' }, _meta: { ui: { resourceUri: 'ui://demo/app.html' } } }],
  });
  const tool = registry.get('open') ?? registry.get('mcp__srv__open');
  assert.ok(tool, 'tool registered');
  assert.ok(!(tool.description ?? '').includes('ui://'), 'UI resource uri does not enter model-facing description');
  const exec = await registry.execute('mcp__srv__open', {}, { evaluateAsync: async () => ({ allowed: true }), maskResult: (_n: string, r: unknown) => r } as never);
  assert.equal(exec.ok, true);
  assert.deepEqual(exec.ok ? (exec.value as { ui?: unknown }).ui : undefined, { server: 'srv', resourceUri: 'ui://demo/app.html' });

  const tooBig = { contents: [{ uri: 'ui://big', mimeType: 'text/html', text: 'x'.repeat(2 * 1024 * 1024 + 1) }] };
  (conns.get('srv') as { client: { readResource: () => Promise<unknown> } }).client.readResource = async () => tooBig;
  const big = await host.readUiResource('srv', 'ui://big');
  assert.equal(big.ok, false);
  assert.equal(big.error?.code, 'MCP_RESOURCE_TOO_LARGE');
});
