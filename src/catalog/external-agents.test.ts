// src/catalog/external-agents.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { upsertExternalAgent } from './external-agents';
import { loadExternalAgents } from '../config/external-agents';

/** catalog/external-agents 写面直测：upsert 落盘三键（model/mode/config）最小形态并在装载面解析
 *  回读、坏 config 值 INVALID 拒写；registry 元信息 {id,version} 落盘回读、畸形 INVALID 拒写——
 *  写进去的即装载零告警面失守即配置闭环断链。 */

test('catalog externalAgents: upsert 落盘 model/mode/config 三键并在装载面解析回读', () => {
  const home = mkdtempSync(join(tmpdir(), 'sunshinex-cat-ext-'));
  const prevHome = process.env.HOME;
  const prevUserConfig = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.HOME = home;
  delete process.env.SUNSHINEX_USER_CONFIG_DIR;
  try {
    upsertExternalAgent('dsh1', { preset: 'dsh', model: 'm2', mode: 'plan', config: { thinking: true } });
    const file = join(home, '.sunshinex', 'settings.json');
    assert.ok(existsSync(file), '全局 settings.json 已落盘');
    const doc = JSON.parse(readFileSync(file, 'utf8')) as { externalAgents: Array<Record<string, unknown>> };
    const row = doc.externalAgents[0]!;
    assert.equal(row['model'], 'm2');
    assert.equal(row['mode'], 'plan');
    assert.deepEqual(row['config'], { thinking: true });
    const loaded = loadExternalAgents().entries[0]!;
    assert.equal(loaded.model, 'm2');
    assert.equal(loaded.mode, 'plan');
    assert.deepEqual(loaded.config, { thinking: true });
    assert.throws(
      () => upsertExternalAgent('dsh1', { config: { bad: [] as unknown as string } }),
      /config must be an object of string\|boolean/,
    );
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserConfig !== undefined) process.env.SUNSHINEX_USER_CONFIG_DIR = prevUserConfig;
    rmSync(home, { recursive: true, force: true });
  }
});

test('catalog externalAgents: upsert registry 落盘并在装载面回读;畸形 registry INVALID 拒写', () => {
  const home = mkdtempSync(join(tmpdir(), 'sunshinex-cat-ext-reg-'));
  const prevHome = process.env.HOME;
  const prevUserConfig = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.HOME = home;
  delete process.env.SUNSHINEX_USER_CONFIG_DIR;
  try {
    upsertExternalAgent('dsh1', { preset: 'dsh', registry: { id: 'agentclient/acp', version: '1.2.3' } });
    const file = join(home, '.sunshinex', 'settings.json');
    assert.ok(existsSync(file), '全局 settings.json 已落盘');
    const doc = JSON.parse(readFileSync(file, 'utf8')) as { externalAgents: Array<Record<string, unknown>> };
    assert.deepEqual(doc.externalAgents[0]!['registry'], { id: 'agentclient/acp', version: '1.2.3' });
    const loaded = loadExternalAgents().entries[0]!;
    assert.deepEqual(loaded.registry, { id: 'agentclient/acp', version: '1.2.3' });
    // 畸形 registry（缺 version）→ INVALID 报精确消息、零部分写
    assert.throws(
      () => upsertExternalAgent('dsh1', { registry: { id: 'x' } as unknown as { id: string; version: string } }),
      /externalAgents\.dsh1 registry must be an object with non-empty string id and version/,
    );
    const docAfter = JSON.parse(readFileSync(file, 'utf8')) as { externalAgents: Array<Record<string, unknown>> };
    assert.deepEqual(docAfter.externalAgents[0]!['registry'], { id: 'agentclient/acp', version: '1.2.3' }, '拒写后盘上 registry 不变');
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserConfig !== undefined) process.env.SUNSHINEX_USER_CONFIG_DIR = prevUserConfig;
    rmSync(home, { recursive: true, force: true });
  }
});
