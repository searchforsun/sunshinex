/** PUT /settings/voice-models/op + GET /settings voiceModels 回显 处理器直测（2026-12-17 语音模型
 *  配置轮；config-handlers.providers-op.test 同款桩：handler 纯函数形 req/res+io，io 全 fake）。
 *  覆盖：op 四值正例（add/update/remove/setEnabled）+ apiKey 三态（undefined=保留/''=清空/值=设置）
 *  + INVALID/COMMENTS 409 + 请求形状 400 + GET /settings voiceModels 回显（entries/activeBatch/
 *  activeStream/apiKeyPresent/warnings）+ 密钥随条目回显且改动仅落 settings.json。 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { handleVoiceModelsOp } from './config-handlers.voice-models';
import { handleSettingsGet, type ConfigHandlerIo } from './config-handlers';
import { getSelfFilledSlots, resetSelfFilledSlots } from '../config/settings';

function fakeIo(body: unknown): { io: ConfigHandlerIo; sends: Array<{ status: number; body: Record<string, unknown> }>; reloads: Array<string | undefined> } {
  const sends: Array<{ status: number; body: Record<string, unknown> }> = [];
  const reloads: Array<string | undefined> = [];
  const io: ConfigHandlerIo = {
    send: (_res, status, b) => sends.push({ status, body: b as Record<string, unknown> }),
    readJson: async () => ({ ok: true, body }),
    reloadSettingsChain: (root) => {
      reloads.push(root);
      for (const slot of getSelfFilledSlots()) delete process.env[slot];
      resetSelfFilledSlots();
    },
  };
  return { io, sends, reloads };
}

const dummyReq = (url = '/settings') => ({ url, headers: {} }) as unknown as Parameters<typeof handleSettingsGet>[1];
const dummyRes = {} as Parameters<typeof handleSettingsGet>[2];

async function withFakeHome(fn: (home: string) => Promise<void>): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-voice-op-'));
  const prevHome = process.env.HOME;
  const prevProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    await fn(home);
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevProfile;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const settingsPath = (home: string): string => path.join(home, '.sunshinex', 'settings.json');
const readDoc = (home: string): Record<string, unknown> => JSON.parse(fs.readFileSync(settingsPath(home), 'utf8')) as Record<string, unknown>;

test('add → update（apiKey 三态）→ setEnabled → remove 全链落盘 + reload 触发；GET 回显 entries/active 解析', async () => {
  await withFakeHome(async (home) => {
    // add（stream 缺省形态：mode 不入盘=absent=stream 缺省语义）
    const add = fakeIo({ op: 'add', scope: 'global', name: 'rt', entry: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe', apiKey: 'sk-1' } });
    await handleVoiceModelsOp(add.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(add.sends[0]!.status, 200);
    assert.equal(add.reloads.length, 1, 'add 成功触发链重载');
    let doc = readDoc(home);
    const arr = doc['voiceModels'] as Array<Record<string, unknown>>;
    assert.equal(arr.length, 1);
    assert.equal(arr[0]!['name'], 'rt');
    assert.equal(arr[0]!['mode'], undefined, 'stream=缺省语义删键最小化');

    // GET /settings 回显：entries/apiKeyPresent/activeStream/activeBatch
    const get = fakeIo(null);
    await handleSettingsGet(get.io, dummyReq('/settings'), dummyRes);
    const vm = get.sends[0]!.body['voiceModels'] as {
      entries: Array<Record<string, unknown>>;
      activeBatch: string | null;
      activeStream: string | null;
      warnings: string[];
    };
    assert.equal(vm.entries.length, 1);
    assert.equal(vm.entries[0]!['apiKey'], 'sk-1', '密钥随条目回显(内联裁定)');
    assert.equal(vm.entries[0]!['apiKeyPresent'], true);
    assert.equal(vm.activeStream, 'rt');
    assert.equal(vm.activeBatch, null);

    // add batch 条目 → activeBatch 命中（首个 enabled batch）
    const addBatch = fakeIo({ op: 'add', scope: 'global', name: 'glm', entry: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-asr-2512', mode: 'batch' } });
    await handleVoiceModelsOp(addBatch.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(addBatch.sends[0]!.status, 200);
    const get2 = fakeIo(null);
    await handleSettingsGet(get2.io, dummyReq('/settings'), dummyRes);
    const vm2 = get2.sends[0]!.body['voiceModels'] as { activeBatch: string | null; activeStream: string | null };
    assert.equal(vm2.activeBatch, 'glm');
    assert.equal(vm2.activeStream, 'rt');

    // update：apiKey='' 清空、apiKey 缺省=保留、mode 切 batch 落盘
    const clearKey = fakeIo({ op: 'update', scope: 'global', name: 'rt', entry: { apiKey: '' } });
    await handleVoiceModelsOp(clearKey.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(clearKey.sends[0]!.status, 200);
    doc = readDoc(home);
    const rt = (doc['voiceModels'] as Array<Record<string, unknown>>).find((e) => e['name'] === 'rt')!;
    assert.equal(rt['apiKey'], undefined, '空串=清空');
    const keep = fakeIo({ op: 'update', scope: 'global', name: 'glm', entry: { model: 'glm-asr-2512' } });
    await handleVoiceModelsOp(keep.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal((readDoc(home)['voiceModels'] as unknown[]).length, 2, 'update 未提字段不动，apiKey 缺省=保留');

    // setEnabled false → active 解析跳过该条（rt 成 stream 无 → null）
    const disable = fakeIo({ op: 'setEnabled', scope: 'global', name: 'rt', enabled: false });
    await handleVoiceModelsOp(disable.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    const get3 = fakeIo(null);
    await handleSettingsGet(get3.io, dummyReq('/settings'), dummyRes);
    assert.equal((get3.sends[0]!.body['voiceModels'] as { activeStream: string | null }).activeStream, null);

    // remove → 数组空
    const remove = fakeIo({ op: 'remove', scope: 'global', name: 'rt' });
    await handleVoiceModelsOp(remove.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(remove.sends[0]!.status, 200);
    doc = readDoc(home);
    assert.equal((doc['voiceModels'] as unknown[]).length, 1);
  });
});

test('params 清空/保留键拒绝 + apiKey 写面归一（trim/2000 上限）', async () => {
  await withFakeHome(async (home) => {
    const add = fakeIo({ op: 'add', scope: 'global', name: 'p', entry: { baseUrl: 'https://gw.example/v1', model: 'm', params: { language: 'zh' } } });
    await handleVoiceModelsOp(add.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(add.sends[0]!.status, 200);
    let entry = (readDoc(home)['voiceModels'] as Array<Record<string, unknown>>)[0]!;
    assert.deepEqual(entry['params'], { language: 'zh' });

    // params:{} = 删键归默认（用户清空配置）
    const clear = fakeIo({ op: 'update', scope: 'global', name: 'p', entry: { params: {} } });
    await handleVoiceModelsOp(clear.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(clear.sends[0]!.status, 200);
    entry = (readDoc(home)['voiceModels'] as Array<Record<string, unknown>>)[0]!;
    assert.equal(entry['params'], undefined, '空对象删键归默认');

    // 表单保留键 file 写面同样拒收（与解析面同源）
    const reserved = fakeIo({ op: 'update', scope: 'global', name: 'p', entry: { params: { file: 'x' } } });
    await handleVoiceModelsOp(reserved.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(reserved.sends[0]!.status, 409);
    assert.ok(String(reserved.sends[0]!.body['error']).includes('params.file'));

    // apiKey 写面 trim；超 2000 拒收
    const padded = fakeIo({ op: 'update', scope: 'global', name: 'p', entry: { apiKey: '  sk-trim  ' } });
    await handleVoiceModelsOp(padded.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    entry = (readDoc(home)['voiceModels'] as Array<Record<string, unknown>>)[0]!;
    assert.equal(entry['apiKey'], 'sk-trim');
    const tooLong = fakeIo({ op: 'update', scope: 'global', name: 'p', entry: { apiKey: 'x'.repeat(2001) } });
    await handleVoiceModelsOp(tooLong.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(tooLong.sends[0]!.status, 409);
  });
});

test('请求形状 400（坏 op/缺 name/project 缺 root/entry 非对象/setEnabled 非布尔）+ INVALID 409（add 缺 baseUrl/model）+ COMMENTS 409', async () => {
  await withFakeHome(async (home) => {
    for (const [body, needle] of [
      [{ op: 'bogus', scope: 'global', name: 'a' }, 'op must be'],
      [{ op: 'add', scope: 'global', name: '' }, 'name required'],
      [{ op: 'add', scope: 'project', name: 'a', entry: { baseUrl: 'https://x', model: 'm' } }, 'root required'],
      [{ op: 'add', scope: 'global', name: 'a' }, 'entry must be an object'],
      [{ op: 'setEnabled', scope: 'global', name: 'a', enabled: 'yes' }, 'enabled must be a boolean'],
    ] as Array<[Record<string, unknown>, string]>) {
      const h = fakeIo(body);
      await handleVoiceModelsOp(h.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
      assert.equal(h.sends[0]!.status, 400, `400 for ${JSON.stringify(body)}`);
      assert.ok(String(h.sends[0]!.body['error']).includes(needle));
      assert.equal(h.reloads.length, 0, '400 零重载');
    }
    // INVALID 409:add 缺 baseUrl / 缺 model
    const noBase = fakeIo({ op: 'add', scope: 'global', name: 'a', entry: { model: 'm' } });
    await handleVoiceModelsOp(noBase.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(noBase.sends[0]!.status, 409);
    const noModel = fakeIo({ op: 'add', scope: 'global', name: 'a', entry: { baseUrl: 'https://x' } });
    await handleVoiceModelsOp(noModel.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(noModel.sends[0]!.status, 409);
    // COMMENTS 409:目标 settings.json 含 JSONC 注释 → 结构化写引流 raw
    fs.mkdirSync(path.join(home, '.sunshinex'), { recursive: true });
    fs.writeFileSync(settingsPath(home), '{\n  // user note\n  "version": 1\n}\n', 'utf8');
    const commented = fakeIo({ op: 'add', scope: 'global', name: 'a', entry: { baseUrl: 'https://x', model: 'm' } });
    await handleVoiceModelsOp(commented.io, {} as Parameters<typeof handleVoiceModelsOp>[1], dummyRes);
    assert.equal(commented.sends[0]!.status, 409);
    assert.ok(String(commented.sends[0]!.body['hint'] ?? '').length > 0, 'COMMENTS hint 引流 raw');
  });
});
