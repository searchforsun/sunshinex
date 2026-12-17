import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseVoiceModelsSpec, loadVoiceModels, activeBatchVoiceModel, activeStreamVoiceModel } from './voice-models';

/** voiceModels 解析/装载直测（2026-12-17 语音模型配置轮）：mode 缺省流式（用户裁定）、形状宽容
 *  跳条目、params 保留键剔除、两级整键遮蔽、active 解析零默认回退——任一失守即语音输入配置面失真。 */

const tmpdir = (prefix: string): string => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('parseVoiceModelsSpec：合法清单归一（mode 缺省 stream/enabled 缺省 true/trim/params 透传）', () => {
  const r = parseVoiceModelsSpec([
    { name: ' glm ', baseUrl: ' https://gw.example/v1 ', model: ' glm-asr-2512 ' },
    { name: 'rt', baseUrl: 'https://oai/v1', model: 'gpt-4o-mini-transcribe', mode: 'stream', params: { language: 'zh' } },
    { name: 'batch', baseUrl: 'https://b/v4', model: 'glm-asr-2512', mode: 'batch', apiKey: ' sk-1 ', enabled: false },
  ], 'test.json');
  assert.deepEqual(r.warnings, []);
  assert.equal(r.entries.length, 3);
  const glm = r.entries[0]!;
  assert.equal(glm.name, 'glm');
  assert.equal(glm.baseUrl, 'https://gw.example/v1');
  assert.equal(glm.model, 'glm-asr-2512');
  assert.equal(glm.mode, 'stream'); // 缺省流式（用户裁定「默认支持流式」）
  assert.equal(glm.enabled, true);
  assert.equal(glm.apiKey, undefined);
  const rt = r.entries[1]!;
  assert.deepEqual(rt.params, { language: 'zh' });
  const batch = r.entries[2]!;
  assert.equal(batch.mode, 'batch');
  assert.equal(batch.apiKey, 'sk-1');
  assert.equal(batch.enabled, false);
});

test('parseVoiceModelsSpec：mode 非法告警归缺省 stream；enabled 非布尔告警归 true；同名重复保留首条', () => {
  const r = parseVoiceModelsSpec([
    { name: 'a', baseUrl: 'https://a', model: 'm', mode: 'weird', enabled: 'yes' },
    { name: 'dup', baseUrl: 'https://d1', model: 'm1' },
    { name: 'dup', baseUrl: 'https://d2', model: 'm2' },
  ], 'test.json');
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[0]!.mode, 'stream');
  assert.equal(r.entries[0]!.enabled, true);
  assert.equal(r.entries[1]!.baseUrl, 'https://d1'); // 首条保留
  assert.equal(r.warnings.length, 3);
  assert.ok(r.warnings.some((w) => w.includes('mode')));
  assert.ok(r.warnings.some((w) => w.includes('enabled')));
  assert.ok(r.warnings.some((w) => w.includes('同名重复')));
});

test('parseVoiceModelsSpec：形状坏逐类跳条目（非数组/非对象/缺 name/缺 baseUrl/缺 model）', () => {
  const r = parseVoiceModelsSpec([
    'string-entry',
    { baseUrl: 'https://x', model: 'm' },
    { name: 'n1', model: 'm' },
    { name: 'n2', baseUrl: 'https://x' },
    { name: 'ok', baseUrl: 'https://x', model: 'm' },
  ], 'test.json');
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0]!.name, 'ok');
  assert.equal(r.warnings.length, 4);
});

test('parseVoiceModelsSpec：apiKey 收口（trim/空串=缺席/非串·超 2000 warning 跳字段）', () => {
  const r = parseVoiceModelsSpec([
    { name: 'inline', baseUrl: 'https://i', model: 'm', apiKey: '  sk-1  ' },
    { name: 'empty', baseUrl: 'https://e', model: 'm', apiKey: '   ' },
    { name: 'badtype', baseUrl: 'https://b', model: 'm', apiKey: 42 },
    { name: 'toolong', baseUrl: 'https://t', model: 'm', apiKey: 'x'.repeat(2001) },
  ], 'test.json');
  assert.equal(r.entries[0]!.apiKey, 'sk-1');
  assert.equal(r.entries[1]!.apiKey, undefined);
  assert.equal(r.entries[2]!.apiKey, undefined);
  assert.equal(r.entries[3]!.apiKey, undefined);
  assert.equal(r.warnings.length, 2);
});

test('parseVoiceModelsSpec：params 宽容校验（坏键剔出告警好键保留；file 保留键剔除）', () => {
  const r = parseVoiceModelsSpec([
    { name: 'p', baseUrl: 'https://p', model: 'm', params: { language: 'zh', bad: undefined, file: 'x', hotwords: ['语音'] } },
  ], 'test.json');
  const p = r.entries[0]!;
  assert.deepEqual(p.params, { language: 'zh', hotwords: ['语音'] }); // 坏键/file 剔除,好键保留
  assert.ok(r.warnings.some((w) => w.includes('params.file')));
  assert.ok(r.warnings.some((w) => w.includes('params.bad')));
});

test('activeBatch/activeStream：mode 维度分开解析、enabled 过滤、首个生效条目胜出（零默认回退）', () => {
  const entries = parseVoiceModelsSpec([
    { name: 's1', baseUrl: 'https://s1', model: 'm', mode: 'stream' },
    { name: 'b-off', baseUrl: 'https://b1', model: 'm', mode: 'batch', enabled: false },
    { name: 'b1', baseUrl: 'https://b2', model: 'm', mode: 'batch' },
    { name: 'b2', baseUrl: 'https://b3', model: 'm', mode: 'batch' },
    { name: 's2', baseUrl: 'https://s2', model: 'm' },
  ], 'test.json').entries;
  assert.equal(activeBatchVoiceModel(entries)!.name, 'b1'); // 停用 b-off 跳过,首个 enabled batch
  assert.equal(activeStreamVoiceModel(entries)!.name, 's1'); // 首个 enabled stream
  assert.equal(activeBatchVoiceModel([]), undefined);
  assert.equal(activeStreamVoiceModel([activeBatchVoiceModel(entries)!]), undefined); // 纯 batch 清单无流式
});

test('loadVoiceModels 两级装载：项目键在场整键遮蔽全局（含空数组）；root:null 仅全局', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-models-load-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  try {
    const globalDir = path.join(fakeHome, '.sunshinex');
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(path.join(globalDir, 'settings.json'), JSON.stringify({
      version: 1,
      voiceModels: [{ name: 'g', baseUrl: 'https://g', model: 'gm' }],
    }), 'utf8');
    // root:null → 仅全局
    const globalOnly = loadVoiceModels(null);
    assert.equal(globalOnly.entries.length, 1);
    assert.equal(globalOnly.entries[0]!.name, 'g');

    const proj = tmpdir('voice-models-proj-');
    try {
      const projSettings = path.join(proj, '.sunshinex');
      fs.mkdirSync(projSettings, { recursive: true });
      // 项目清单两条:整键遮蔽(全局 g 不混列)
      fs.writeFileSync(path.join(projSettings, 'settings.json'), JSON.stringify({
        version: 1,
        voiceModels: [
          { name: 'p1', baseUrl: 'https://p1', model: 'm', mode: 'batch' },
          { name: 'p2', baseUrl: 'https://p2', model: 'm' },
        ],
      }), 'utf8');
      const both = loadVoiceModels(proj);
      assert.deepEqual(both.entries.map((e) => e.name), ['p1', 'p2']);
      assert.equal(activeBatchVoiceModel(both.entries)!.name, 'p1');
      // 项目显式空数组=「本项目不用语音模型」,不回退全局
      fs.writeFileSync(path.join(projSettings, 'settings.json'), JSON.stringify({ version: 1, voiceModels: [] }), 'utf8');
      const empty = loadVoiceModels(proj);
      assert.deepEqual(empty.entries, []);
    } finally {
      fs.rmSync(proj, { recursive: true, force: true });
    }
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});
