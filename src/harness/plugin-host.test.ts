import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { browserHostMode, hostedPluginServer, useSystemBrowserPreferred } from './plugin-host';

const pluginDir = path.resolve(__dirname, '../../plugins/browser-use');
const hostBuilt = fs.existsSync(path.join(pluginDir, 'server', 'host.js'));

test('浏览器形态按运行环境定:serve=默认浏览器,其余非桌面=无头', () => {
  const prev = process.env.SUNSHINEX_HOST;
  try {
    delete process.env.SUNSHINEX_HOST;
    assert.equal(browserHostMode(), 'headless');
    process.env.SUNSHINEX_HOST = 'serve';
    assert.equal(browserHostMode(), 'default');
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_HOST;
    else process.env.SUNSHINEX_HOST = prev;
  }
});

test('「使用系统浏览器」开关读取(2026-11-30):全局 settings plugins.browser-use.config.useSystemBrowser=true 置位;缺档/形状不符/别的插件/畸形档=未设', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sysbrowser-home-'));
  const prevHome = process.env.HOME;
  process.env.HOME = home;
  try {
    fs.mkdirSync(path.join(home, '.sunshinex'), { recursive: true });
    const settingsPath = path.join(home, '.sunshinex', 'settings.json');
    assert.equal(useSystemBrowserPreferred(), false, '缺档=未设');
    fs.writeFileSync(settingsPath, '{"version":1,"plugins":{"browser-use":{"config":{"useSystemBrowser":true}}}}');
    assert.equal(useSystemBrowserPreferred(), true);
    fs.writeFileSync(settingsPath, '{"version":1,"plugins":{"browser-use":{"config":{"useSystemBrowser":false}}}}');
    assert.equal(useSystemBrowserPreferred(), false);
    fs.writeFileSync(settingsPath, '{"version":1,"plugins":{"other":{"config":{"useSystemBrowser":true}}}}');
    assert.equal(useSystemBrowserPreferred(), false, '别的插件不计数');
    fs.writeFileSync(settingsPath, '{ not json');
    assert.equal(useSystemBrowserPreferred(), false, '畸形档容错=视同未设');
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('浏览器宿主:一进程服务多会话——同一宿主端口,URL 携带各自会话键/数据目录;MCP 握手出浏览器工具', { skip: !hostBuilt && 'plugins/browser-use/server/host.js 未构建(node plugins/browser-use/build.mjs)' }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-test-'));
  const placeholder = { name: 'browser-use', command: 'node', args: ['server/host.js'], cwd: pluginDir };
  try {
    const a = await hostedPluginServer(placeholder, { key: 'jid-a', seat: 'sun-1' }, dataDir);
    const b = await hostedPluginServer(placeholder, { key: 'jid-b', seat: 'sun-2' }, dataDir);
    assert.equal(a.transport, 'http');
    assert.equal(new URL(a.url!).port, new URL(b.url!).port, '同一宿主');
    assert.equal(new URL(a.url!).searchParams.get('key'), 'jid-a');
    assert.equal(new URL(b.url!).searchParams.get('key'), 'jid-b');
    const c = new Client({ name: 't', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(a.url!), { requestInit: { headers: a.headers! } }));
    const tools = await c.listTools();
    assert.ok(tools.tools.some((t) => t.name === 'browser_navigate'));
    assert.ok(tools.tools.some((t) => t.name === 'browser_verify_text_visible'), 'testing 能力组常开');
    await c.close();
    const noAuth = await fetch(a.url!, { method: 'POST', body: '{}' });
    assert.equal(noAuth.status, 401);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('computer-use 单进程宿主:两会话同一宿主端口,URL 各带会话键;握手出桌面工具', { skip: process.platform !== 'win32' || !fs.existsSync(path.resolve(__dirname, '../../plugins/computer-use/server/index.js')) }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-host-test-'));
  const placeholder = { name: 'computer-use', command: 'node', args: ['server/index.js'], cwd: path.resolve(__dirname, '../../plugins/computer-use') };
  try {
    const a = await hostedPluginServer(placeholder, { key: 'jid-a', seat: '' }, dataDir);
    const b = await hostedPluginServer(placeholder, { key: 'jid-b', seat: '' }, dataDir);
    assert.equal(new URL(a.url!).port, new URL(b.url!).port, '同一宿主');
    const c = new Client({ name: 't', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(a.url!), { requestInit: { headers: a.headers! } }));
    const tools = await c.listTools();
    assert.ok(tools.tools.some((t) => t.name === 'screenshot'));
    await c.close();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
