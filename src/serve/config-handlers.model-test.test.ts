/** POST /settings/providers/model-test 处理器直测（2026-12-11 用户裁定「每个模型测试模型名/上下文大小/
 *  JSON 配置/图片多模态,首个异常进 toast」）：handler 纯函数形 + io 全 fake；出网点用本机临时 HTTP
 *  服务端替身（真 fetch 往返,断言请求体/鉴权头与首错回执），不起真 daemon。
 *  覆盖：配置校验先于网络（上下文/最大输出关系/非整数）→ 模型名实发（params 并入,请求同适配器形）→
 *  图片多模态补发（声明 supportsImages 才发,端点拒收=stage image）→ 未知源/模型 404。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { handleProvidersModelTest } from './config-handlers.providers';
import type { ConfigHandlerIo } from './config-handlers';

function fakeIo(body: unknown): { io: ConfigHandlerIo; sends: Array<{ status: number; body: Record<string, unknown> }> } {
  const sends: Array<{ status: number; body: Record<string, unknown> }> = [];
  const io: ConfigHandlerIo = {
    send: (_res, status, b) => sends.push({ status, body: b as Record<string, unknown> }),
    readJson: async () => ({ ok: true, body }),
    reloadSettingsChain: () => undefined,
  };
  return { io, sends };
}

const dummyRes = {} as http.ServerResponse;

async function withFakeHome(fn: (home: string) => Promise<void>): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-model-test-handlers-'));
  const prevHome = process.env.HOME;
  const prevProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    await fn(home);
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevProfile;
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

interface SeenCall {
  url: string;
  auth: string | undefined;
  body: Record<string, unknown>;
}

interface ProviderReply {
  status: number;
  json: unknown;
}

/** 本机替身 provider：逐请求记录（url/鉴权头/body），应答由 responder 按请求内容编程 */
async function withProvider(
  responder: (call: SeenCall, index: number) => ProviderReply,
  fn: (baseUrl: string, calls: SeenCall[]) => Promise<void>,
): Promise<void> {
  const calls: SeenCall[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      const call: SeenCall = { url: req.url ?? '', auth: req.headers.authorization, body };
      calls.push(call);
      const reply = responder(call, calls.length - 1);
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}/v1`, calls);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** 全局 settings 造档：源级 contextWindow + 模型行 params/能力位,写面校验前的文件形态（手写面） */
function writeProviders(home: string, baseUrl: string, models: unknown[], extra: Record<string, unknown> = {}): void {
  const dir = path.join(home, '.sunshinex');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    version: 1,
    providers: [{ name: 'p1', baseUrl, apiKey: 'sk-test', contextWindow: 128000, models, ...extra }],
  }));
}

async function modelTest(body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const { io, sends } = fakeIo(body);
  await handleProvidersModelTest(io, {} as http.IncomingMessage, dummyRes);
  assert.equal(sends.length, 1, 'model-test 恰一次回执');
  return sends[0]!;
}

const OK_CHOICES = { choices: [{ message: { role: 'assistant', content: 'ok' } }] };

test('模型名实发成功:params 并入请求体,鉴权头带条目密钥,回执带上下文/图片未测', async () => {
  await withFakeHome(async (home) => {
    await withProvider(
      () => ({ status: 200, json: OK_CHOICES }),
      async (baseUrl, calls) => {
        writeProviders(home, baseUrl, [{ model: 'm1', params: { temperature: 0.2 } }]);
        const r = await modelTest({ name: 'p1', model: 'm1' });
        assert.deepEqual(r, { status: 200, body: { ok: true, contextWindow: 128000, image: 'untested' } });
        assert.equal(calls.length, 1, '无图片声明=单发模型名请求');
        assert.equal(calls[0]!.url, '/v1/chat/completions');
        assert.equal(calls[0]!.auth, 'Bearer sk-test');
        assert.deepEqual(calls[0]!.body, {
          temperature: 0.2,
          model: 'm1',
          messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
          tool_choice: 'auto',
        }, '自定义参数先铺、协议字段同适配器 chat 形');
      },
    );
  });
});

test('模型名异常:端点 400 首个错误消息原样回 stage=model', async () => {
  await withFakeHome(async (home) => {
    await withProvider(
      () => ({ status: 400, json: { error: { message: 'model not found: m1', type: 'invalid_request_error' } } }),
      async (baseUrl) => {
        writeProviders(home, baseUrl, [{ model: 'm1' }]);
        const r = await modelTest({ name: 'p1', model: 'm1' });
        assert.deepEqual(r.body, { ok: false, stage: 'model', error: 'model not found: m1', status: 400 });
      },
    );
  });
});

test('图片多模态:声明 supportsImages 才补发 32×32 PNG,两发全成=image ok', async () => {
  await withFakeHome(async (home) => {
    await withProvider(
      () => ({ status: 200, json: OK_CHOICES }),
      async (baseUrl, calls) => {
        writeProviders(home, baseUrl, [{ model: 'm2', supportsImages: true }]);
        const r = await modelTest({ name: 'p1', model: 'm2' });
        assert.deepEqual(r.body, { ok: true, contextWindow: 128000, image: 'ok' });
        assert.equal(calls.length, 2, '模型名 + 图片各一发');
        const content = (calls[1]!.body['messages'] as Array<{ content: Array<Record<string, unknown>> }>)[0]!.content;
        const image = content.find((c) => c['type'] === 'image_url') as { image_url: { url: string } };
        assert.ok(image.image_url.url.startsWith('data:image/png;base64,'), '图片以 dataURL 内容块下发');
      },
    );
  });
});

test('图片多模态拒收:第二发失败只回图片阶段首错', async () => {
  await withFakeHome(async (home) => {
    await withProvider(
      (_call, index) => index === 0 ? { status: 200, json: OK_CHOICES } : { status: 400, json: { error: { message: 'image input is not supported by this model' } } },
      async (baseUrl) => {
        writeProviders(home, baseUrl, [{ model: 'm3', supportsImages: true }]);
        const r = await modelTest({ name: 'p1', model: 'm3' });
        assert.deepEqual(r.body, { ok: false, stage: 'image', error: 'image input is not supported by this model', status: 400 });
      },
    );
  });
});

test('本地配置先于网络:最大输出 ≥ 上下文 → stage=config 且零请求;非整数上下文同拒', async () => {
  await withFakeHome(async (home) => {
    await withProvider(
      () => ({ status: 200, json: OK_CHOICES }),
      async (baseUrl, calls) => {
        writeProviders(home, baseUrl, [{ model: 'm1', maxOutputTokens: 128000 }]);
        const over = await modelTest({ name: 'p1', model: 'm1' });
        assert.equal(over.body['ok'], false);
        assert.equal(over.body['stage'], 'config');
        assert.match(String(over.body['error']), /must be smaller than the context window/);
        writeProviders(home, baseUrl, [{ model: 'm1', contextWindow: 1.5 }]);
        const fractional = await modelTest({ name: 'p1', model: 'm1' });
        assert.equal(fractional.body['stage'], 'config');
        assert.match(String(fractional.body['error']), /integer/);
        assert.equal(calls.length, 0, '配置错误不发网络请求');
      },
    );
  });
});

test('请求形状与定位:缺名 400、未知源 404、未知模型 404', async () => {
  await withFakeHome(async (home) => {
    await withProvider(
      () => ({ status: 200, json: OK_CHOICES }),
      async (baseUrl) => {
        writeProviders(home, baseUrl, [{ model: 'm1' }]);
        const missing = await modelTest({ name: '', model: '' });
        assert.equal(missing.status, 400);
        const provider = await modelTest({ name: 'nope', model: 'm1' });
        assert.equal(provider.status, 404);
        const model = await modelTest({ name: 'p1', model: 'nope' });
        assert.equal(model.status, 404);
      },
    );
  });
});
