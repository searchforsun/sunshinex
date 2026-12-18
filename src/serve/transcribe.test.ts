import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import { handleTranscribeRequest } from './transcribe';
import type { LoadedVoiceModels, ParsedVoiceModel } from '../config/voice-models';

/** POST /transcribe 核心直测（2026-12-17 voiceModels 化）：deps 全注入（env/清单/fetch），
 *  零真出站。判别力：总闸 503 / voiceModels 生效面解析（mode 过滤、零默认回退——无「首个持密钥
 *  条目」、无缺省模型）/ 仅 stream 条目分流指引 / multipart 出站形状（url、扩展名、模型字段、
 *  params 三形态并表）/ 上游非 ok 502 透 detail——任一失守即语音输入批量引擎断。 */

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

/** 条目构造器：缺省=合法 batch 条目 */
const entryOf = (over: Partial<ParsedVoiceModel>): ParsedVoiceModel => ({
  name: 'glm',
  baseUrl: 'https://gw.example/v1',
  model: 'glm-asr-2512',
  mode: 'batch',
  enabled: true,
  ...over,
});
const loadedOf = (...entries: ParsedVoiceModel[]): LoadedVoiceModels => ({ entries, warnings: [] });

test('总开关缺省/关 → 503 voice-input-disabled(裁定「默认不开启」;GUI 面按钮已隐,此处兜底旁路)', async () => {
  for (const env of [{}, { SUNSHINEX_VOICE_INPUT: 'off' }]) {
    const { sent, run } = harness({ voiceModels: loadedOf(entryOf({})), env }, { audio: 'aGk=' });
    await run();
    assert.equal(sent[0]!.status, 503);
    assert.equal(sent[0]!.body['error'], 'voice-input-disabled');
  }
});

test('audio 缺/非串 → 400', async () => {
  for (const body of [{}, { audio: 123 }, { mime: 'audio/wav' }]) {
    const { sent, run } = harness({ env: ON, voiceModels: loadedOf(entryOf({})) }, body);
    await run();
    assert.equal(sent[0]!.status, 400);
    assert.ok(String(sent[0]!.body['error']).includes('audio required'));
  }
});

test('零条目/全停用 → 503 transcribe-not-configured(零默认回退——不再找「首个持密钥条目」)', async () => {
  const none = harness({ env: ON, voiceModels: loadedOf() }, { audio: 'aGk=' });
  await none.run();
  assert.equal(none.sent[0]!.status, 503);
  assert.equal(none.sent[0]!.body['error'], 'transcribe-not-configured');

  const disabled = harness({ env: ON, voiceModels: loadedOf(entryOf({ enabled: false })) }, { audio: 'aGk=' });
  await disabled.run();
  assert.equal(disabled.sent[0]!.status, 503);
  assert.equal(disabled.sent[0]!.body['error'], 'transcribe-not-configured');
});

test('仅 stream 条目 → 503 voice-batch-not-configured(分流指引)', async () => {
  const { sent, run } = harness({ env: ON, voiceModels: loadedOf(entryOf({ name: 'rt', mode: 'stream', model: 'gpt-4o-mini-transcribe' })) }, { audio: 'aGk=' });
  await run();
  assert.equal(sent[0]!.status, 503);
  assert.equal(sent[0]!.body['error'], 'voice-batch-not-configured');
});

test('生效面=首个 enabled mode=batch：disabled/靠后的 stream 条目不遮蔽,停用 batch 不生效', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = okFetch((url, init) => seen.push({ url, init }));
  const { sent, run } = harness(
    {
      env: ON,
      voiceModels: loadedOf(
        entryOf({ name: 'off', enabled: false }),
        entryOf({ name: 'rt', mode: 'stream', model: 'gpt-4o-mini-transcribe' }),
        entryOf({ name: 'main', baseUrl: 'https://gw2.example/v4/', model: 'glm-asr-2512' }),
      ),
      fetchImpl,
    },
    { audio: 'aGk=', mime: 'audio/wav' },
  );
  await run();
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.url, 'https://gw2.example/v4/audio/transcriptions');
  assert.equal(sent[0]!.status, 200);
  assert.equal(sent[0]!.body['provider'], 'main');
});

test('出站形状:Bearer 密钥(缺席=无鉴权头)、wav 扩展名、模型字段、params 三形态并表(null 剔除)', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = okFetch((url, init) => seen.push({ url, init }));
  const { sent, run } = harness(
    {
      env: ON,
      voiceModels: loadedOf(entryOf({
        name: 'keyed',
        apiKey: 'sk-test',
        model: 'glm-asr-2512',
        params: { language: 'zh', temperature: 0.2, hotwords: ['语音', '转写'], nested: { a: 1 }, skip: null },
      })),
      fetchImpl,
    },
    { audio: 'aGk=', mime: 'audio/wav' },
  );
  await run();
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.url, 'https://gw.example/v1/audio/transcriptions');
  assert.equal((seen[0]!.init.headers as Record<string, string>)['authorization'], 'Bearer sk-test');
  const form = seen[0]!.init.body as FormData;
  const file = form.get('file') as File;
  assert.equal(file.name, 'audio.wav');
  assert.equal(form.get('model'), 'glm-asr-2512');
  assert.equal(form.get('language'), 'zh');
  assert.equal(form.get('temperature'), '0.2');
  assert.equal(form.get('hotwords'), JSON.stringify(['语音', '转写']));
  assert.equal(form.get('nested'), JSON.stringify({ a: 1 }));
  assert.equal(form.get('skip'), null); // null 剔除
  assert.equal(sent[0]!.status, 200);
  assert.equal(sent[0]!.body['text'], '你好世界');
  assert.equal(sent[0]!.body['provider'], 'keyed');
});

test('无密钥条目=无鉴权头出站(本地 whisper 网关合法形态)', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = okFetch((url, init) => seen.push({ url, init }));
  const { sent, run } = harness({ env: ON, voiceModels: loadedOf(entryOf({ apiKey: undefined })), fetchImpl }, { audio: 'aGk=' });
  await run();
  assert.equal(seen.length, 1);
  assert.equal((seen[0]!.init.headers as Record<string, string>)['authorization'], undefined);
  assert.equal(sent[0]!.status, 200);
});

test('上游非 ok → 502 透 status/detail;不可达(fetch 掷) → 502 unreachable', async () => {
  const bad: typeof fetch = (async () =>
    ({ ok: false, status: 422, text: async () => 'unsupported model' }) as unknown as Response) as typeof fetch;
  const badRun = harness({ env: ON, voiceModels: loadedOf(entryOf({ apiKey: 'k' })), fetchImpl: bad }, { audio: 'aGk=' });
  await badRun.run();
  assert.equal(badRun.sent[0]!.status, 502);
  assert.ok(String(badRun.sent[0]!.body['error']).includes('422'));
  assert.equal(badRun.sent[0]!.body['detail'], 'unsupported model');

  const boom: typeof fetch = (async () => {
    throw new Error('ECONNREFUSED');
  }) as typeof fetch;
  const boomRun = harness({ env: ON, voiceModels: loadedOf(entryOf({ apiKey: 'k' })), fetchImpl: boom }, { audio: 'aGk=' });
  await boomRun.run();
  assert.equal(boomRun.sent[0]!.status, 502);
  assert.equal(boomRun.sent[0]!.body['error'], 'transcription upstream unreachable');
  assert.ok(String(boomRun.sent[0]!.body['detail']).includes('ECONNREFUSED'));
});
