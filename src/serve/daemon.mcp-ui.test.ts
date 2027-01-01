import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';

test('MCP UI HTTP 端点：沙箱 origin 独立、资源读取与工具调用代理', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-mcp-ui-'));
  const prev = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  const daemon = new GuiDaemon({ model: new ScriptedAdapter([]), staticRoot: path.join(tmp, 'absent') });
  let close: (() => Promise<void>) | undefined;
  try {
    const s = await daemon.start({ port: 0, token: 'test-token' });
    close = s.close;
    const http = `http://127.0.0.1:${s.port}`;
    const H = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;
    const nr = await fetch(`${http}/session/new`, { method: 'POST', headers: H, body: JSON.stringify({ root: tmp }) });
    const sid = ((await nr.json()) as { sessionId: string }).sessionId;

    const sandbox = (await (await fetch(`${http}/mcp-ui/sandbox`, { headers: H })).json()) as { origin: string };
    assert.match(sandbox.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.notEqual(sandbox.origin, http, '沙箱代理为独立端口/不同源');
    const proxy = await fetch(`${sandbox.origin}/sandbox-proxy.html?nonce=n`);
    assert.equal(proxy.status, 200);
    assert.match(proxy.headers.get('content-security-policy') ?? '', /connect-src 'none'/);

    const badUri = await fetch(`${http}/session/${sid}/mcp-ui?server=srv&uri=file:///etc/passwd`, { headers: H });
    assert.equal(badUri.status, 400, '非 ui:// 拒绝');

    const harness = daemon.get(sid)!.runtime.harness as unknown as {
      readMcpResource: (server: string, uri: string) => Promise<unknown>;
      callMcpTool: (server: string, tool: string, args: Record<string, unknown>) => Promise<unknown>;
    };
    harness.readMcpResource = async (_server, uri) => ({
      ok: true,
      value: { uri, mimeType: 'text/html;profile=mcp-app', html: '<html>ok</html>', csp: { resourceDomains: ['https://cdn.example.com'] }, preferredSize: { height: 480 } },
    });
    const res = await fetch(`${http}/session/${sid}/mcp-ui?server=srv&uri=${encodeURIComponent('ui://demo/app')}`, { headers: H });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { uri: string; html: string; sandboxOrigin: string; preferredSize: { height: number } };
    assert.equal(body.uri, 'ui://demo/app');
    assert.equal(body.html, '<html>ok</html>');
    assert.equal(body.sandboxOrigin, sandbox.origin);
    assert.equal(body.preferredSize.height, 480);

    harness.callMcpTool = async (server, tool, args) => ({
      ok: true,
      value: { stdout: `called ${server}/${tool} ${String(args.x)}`, images: ['data:image/png;base64,QQ=='], ui: { server, resourceUri: 'ui://demo/app' } },
    });
    const call = await fetch(`${http}/session/${sid}/mcp-ui/tool-call`, { method: 'POST', headers: H, body: JSON.stringify({ server: 'srv', tool: 'do', args: { x: 1 } }) });
    assert.equal(call.status, 200);
    const cb = (await call.json()) as { ok: boolean; result: { content: Array<Record<string, unknown>>; ui?: { resourceUri: string } } };
    assert.equal(cb.ok, true);
    assert.deepEqual(cb.result.content[0], { type: 'text', text: 'called srv/do 1' });
    assert.deepEqual(cb.result.content[1], { type: 'image', mimeType: 'image/png', data: 'QQ==' });
    assert.deepEqual(cb.result.ui, { server: 'srv', resourceUri: 'ui://demo/app' });

    harness.callMcpTool = async () => ({ ok: false, error: { code: 'COMMAND_DENIED', message: 'denied by policy' } });
    const denied = await fetch(`${http}/session/${sid}/mcp-ui/tool-call`, { method: 'POST', headers: H, body: JSON.stringify({ server: 'srv', tool: 'do', args: {} }) });
    assert.equal(denied.status, 200);
    assert.deepEqual(await denied.json(), { ok: false, error: { code: 'COMMAND_DENIED', message: 'denied by policy' } });
    const badBody = await fetch(`${http}/session/${sid}/mcp-ui/tool-call`, { method: 'POST', headers: H, body: JSON.stringify({ server: '', tool: 'do', args: {} }) });
    assert.equal(badBody.status, 400);
  } finally {
    await close?.();
    if (prev === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prev;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 cleanup best effort
    }
  }
});
