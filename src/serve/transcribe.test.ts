import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import { handleTranscribeRequest } from './transcribe';

/** POST /transcribe 核心直测（2026-12-05 桌面语音输入）：deps 全注入（env/providers/密钥/fetch），
 *  零真出站。判别力：指名条目缺失 404 / 未配置 503 / 密钥缺 503 / multipart 出站形状（url、
 *  文件名扩展、模型字段）/ 上游非 ok 502 透 detail——任一失守即桌面语音输入链断。 */

interface Sent {
  status: number;
  body: Record<string, unknown>;
}

function harness(deps: Parameters<typeof handleTranscribeRequest>[3] | undefined, body: unknown): { sent: Sent[]; run: () => Promise<void> } {
  const sent: Sent[] = [];
  const res = {} as http.ServerResponse;
  const run = async (): Promise<void> => {
    await handleTranscribeRequest((_r, status, payload) => sent.push({ status, body: payload as Record<string, unknown> }), res, body, deps);
  };
  return { sent, run };
}

const okFetch = (asserts?: (url: string, init: RequestInit) => void): typeof fetch => {
  const fn = (async (url: unknown, init?: RequestInit) => {
    asserts?.(String(url), init ?? {});
    return {
      ok: true,
      status: 200,
      json: async () => ({ text: '你好世界' }),
    } as unknown as Response;
  }) as typeof fetch;
  return fn;
};

const ON = { SUNSHINEX_VOICE_INPUT: 'on' };

test('总开关缺省/关 → 503 voice-input-disabled(裁定「默认不开启」;GUI 面按钮已隐,此处兜底旁路)', async () => {
  for (const env of [{}, { SUNSHINEX_VOICE_INPUT: 'off' }]) {
    const { sent, run } = harness({ providers: [{ name: 'a', baseUrl: 'https://x' }], resolveKey: () => 'k', env }, { audio: 'aGk=' });
    await run();
    assert.equal(sent[0]!.status, 503);
    assert.equal(sent[0]!.body['error'], 'voice-input-disabled');
  }
});

test('audio 缺/非串 → 400', async () => {
  for (const body of [{}, { audio: 123 }, { mime: 'audio/wav' }]) {
    const { sent, run } = harness({ env: ON }, body);
    await run();
    assert.equal(sent[0]!.status, 400);
    assert.ok(String(sent[0]!.body['error']).includes('audio required'));
  }
});

test('指名条目不存在 → 404;存在但密钥缺 → 503 provider-key-missing', async () => {
  const providers = [{ name: 'a', baseUrl: 'https://x/v1' }];
  const missing = harness({ providers, resolveKey: () => undefined, env: { ...ON, SUNSHINEX_TRANSCRIBE_PROVIDER: 'ghost' } }, { audio: 'aGk=' });
  await missing.run();
  assert.equal(missing.sent[0]!.status, 404);
  assert.ok(String(missing.sent[0]!.body['error']).includes('ghost'));

  const nokey = harness({ providers, resolveKey: () => undefined, env: { ...ON, SUNSHINEX_TRANSCRIBE_PROVIDER: 'a' } }, { audio: 'aGk=' });
  await nokey.run();
  assert.equal(nokey.sent[0]!.status, 503);
  assert.equal(nokey.sent[0]!.body['error'], 'transcribe-provider-key-missing');
});

test('零条目/无持密钥条目 → 503 transcribe-not-configured', async () => {
  const none = harness({ providers: [], env: ON }, { audio: 'aGk=' });
  await none.run();
  assert.equal(none.sent[0]!.status, 503);
  assert.equal(none.sent[0]!.body['error'], 'transcribe-not-configured');

  const unkeyed = harness({ providers: [{ name: 'a', baseUrl: 'https://x/v1' }], resolveKey: () => undefined, env: ON }, { audio: 'aGk=' });
  await unkeyed.run();
  assert.equal(unkeyed.sent[0]!.status, 503);
  assert.equal(unkeyed.sent[0]!.body['error'], 'transcribe-not-configured');
});

test('出站形状:baseUrl 去尾斜杠拼 /audio/transcriptions、Bearer 密钥、wav 扩展名、模型字段(env 覆盖>缺省)', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = okFetch((url, init) => seen.push({ url, init }));
  const providers = [
    { name: 'nokey', baseUrl: 'https://ignored/v1' },
    { name: 'main', baseUrl: 'https://gw.example/v1/' },
  ];
  const { sent, run } = harness(
    { providers, resolveKey: (n) => (n === 'main' ? 'sk-test' : undefined), env: { ...ON, SUNSHINEX_TRANSCRIBE_MODEL: 'SenseVoiceSmall' }, fetchImpl },
    { audio: 'aGk=', mime: 'audio/wav' },
  );
  await run();
  assert.equal(seen.length, 1); // 无密钥条目被跳过,选中首个持密钥者
  assert.equal(seen[0]!.url, 'https://gw.example/v1/audio/transcriptions');
  assert.equal((seen[0]!.init.headers as Record<string, string>)['authorization'], 'Bearer sk-test');
  const form = seen[0]!.init.body as FormData;
  const file = form.get('file') as File;
  assert.equal(file.name, 'audio.wav');
  assert.equal(form.get('model'), 'SenseVoiceSmall');
  assert.equal(sent[0]!.status, 200);
  assert.equal(sent[0]!.body['text'], '你好世界');
  assert.equal(sent[0]!.body['provider'], 'main');
});

test('模型缺省 whisper-1;上游非 ok → 502 透 status/detail', async () => {
  const bad: typeof fetch = (async () =>
    ({ ok: false, status: 422, text: async () => 'unsupported model' }) as unknown as Response) as typeof fetch;
  const { sent, run } = harness({ providers: [{ name: 'a', baseUrl: 'https://x' }], resolveKey: () => 'k', env: ON, fetchImpl: bad }, { audio: 'aGk=' });
  await run();
  assert.equal(sent[0]!.status, 502);
  assert.ok(String(sent[0]!.body['error']).includes('422'));
  assert.equal(sent[0]!.body['detail'], 'unsupported model');
});

test('上游不可达(fetch 掷) → 502 unreachable', async () => {
  const boom: typeof fetch = (async () => {
    throw new Error('ECONNREFUSED');
  }) as typeof fetch;
  const { sent, run } = harness({ providers: [{ name: 'a', baseUrl: 'https://x' }], resolveKey: () => 'k', env: ON, fetchImpl: boom }, { audio: 'aGk=' });
  await run();
  assert.equal(sent[0]!.status, 502);
  assert.equal(sent[0]!.body['error'], 'transcription upstream unreachable');
  assert.ok(String(sent[0]!.body['detail']).includes('ECONNREFUSED'));
});
