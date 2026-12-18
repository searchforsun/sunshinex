import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseExternalAgentsAll, loadExternalAgents, externalAgentsSig } from './external-agents';

/** externalAgents 解析/装载直测：preset 合并与逐键覆盖、形状坏跳条目、id 词法、同名保首、
 *  ~/$ENV: 展开、approval/enabled 归一、disabled 保留、sig 漂移基线确定性——任一失守即外置智能体配置面失真。 */

const PK = (over: Record<string, unknown>): Record<string, unknown> => ({ id: 'codex', preset: 'codex', ...over });

test('preset 合并:条目只写 id+preset,展开为预置全字段', () => {
  const { entries, warnings } = parseExternalAgentsAll([PK({})], 'test');
  assert.equal(warnings.length, 0);
  const e = entries[0]!;
  assert.equal(e.transport, 'cli');
  assert.equal(e.command, 'codex');
  assert.deepEqual(e.args, ['exec', '--json', '-']);
  assert.equal(e.dialect, 'codex-jsonl');
  assert.equal(e.loginHint, 'codex login');
  assert.equal(e.enabled, true);
});

test('preset 覆盖:显式键逐键压过预置;未知 preset 告警跳条目', () => {
  const a = parseExternalAgentsAll([PK({ command: '/opt/codex' })], 't').entries[0]!;
  assert.equal(a.command, '/opt/codex');
  const b = parseExternalAgentsAll([PK({ preset: 'nope' })], 't');
  assert.equal(b.entries.length, 0);
  assert.match(b.warnings[0]!, /preset.*nope/);
});

test('校验:缺 id/坏词法/同名重复保首/无 preset 无 command 各自告警或跳过', () => {
  const r = parseExternalAgentsAll([
    { preset: 'codex' },                          // 缺 id → 跳
    { id: 'bad id', preset: 'codex' },            // 坏词法 → 跳
    PK({}), PK({}),                               // 同名重复 → 保首
    { id: 'x' },                                  // 无 preset 无 command → 跳
  ], 't');
  assert.deepEqual(r.entries.map((e) => e.id), ['codex']);
  assert.ok(r.warnings.length >= 3);
});

test('env 展开:~ 与 $ENV:VAR;enabled/approval 非法值告警归缺省;disabled 保留', () => {
  process.env.__EXT_TEST_VAR = 'hello';
  const { entries, warnings } = parseExternalAgentsAll([
    PK({ env: { A: '~/sub', B: '$ENV:__EXT_TEST_VAR', C: '$ENV:__EXT_MISSING__' } }),
    PK({ id: 'claude-code', preset: 'claude-code', enabled: false, enabledNote: 1 }),
    // 同名保首钉死 codex 归首条,approval 归一律用独立 id 验证(brief 原稿此处复用 id 'codex' 会被保首规则跳条目)
    PK({ id: 'reviewer', approval: 'sometimes' }),
  ], 't');
  assert.equal(entries[0]!.env!['A'], `${(process.env.HOME ?? process.env.USERPROFILE)}/sub`);
  assert.equal(entries[0]!.env!['B'], 'hello');
  assert.equal(entries[0]!.env!['C'], '');
  assert.ok(warnings.some((w) => w.includes('__EXT_MISSING__')));
  assert.equal(entries[1]!.enabled, false);
  assert.ok(warnings.some((w) => w.includes('enabled')));
  assert.equal(entries[2]!.approval, 'ask');            // 非法值归缺省
  assert.equal(parseExternalAgentsAll([PK({ approval: 'deny' })], 't').entries[0]!.approval, 'deny');
});

test('externalAgentsSig:enabled-only/id 排序/三元 JSON 行(skills 漂移族同形),逐字节确定(漂移基线)', () => {
  const fakeConfig = fs.mkdtempSync(path.join(os.tmpdir(), 'external-agents-sig-'));
  const prevConfigDir = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = fakeConfig;
  try {
    // 全局档缺席=空 sig(零条目零告警,read-try-catch 缺文件按未配置)
    assert.deepEqual(loadExternalAgents(), { entries: [], warnings: [] });
    assert.equal(externalAgentsSig(), '');
    fs.writeFileSync(path.join(fakeConfig, 'settings.json'), JSON.stringify({
      version: 1,
      externalAgents: [
        { id: 'bb', preset: 'codex', enabled: false },                // disabled:装载保留,sig 剔除
        { id: 'aa', preset: 'codex' },                                // 无 description → 空串三元
        { id: 'cc', preset: 'codex', description: 'runs review' },    // 有 description → 第三元承载
      ],
    }), 'utf8');
    const loaded = loadExternalAgents();
    assert.deepEqual(loaded.entries.map((e) => e.id), ['bb', 'aa', 'cc']); // disabled 条目保留,装载序=文件序
    const sig = externalAgentsSig();
    assert.equal(sig, [JSON.stringify(['aa', 'Codex', '']), JSON.stringify(['cc', 'Codex', 'runs review'])].join('\n')); // id 排序:aa<cc;bb 停用剔除
    assert.equal(externalAgentsSig(), sig);                                 // 两次调用逐字节一致
  } finally {
    if (prevConfigDir === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prevConfigDir;
    fs.rmSync(fakeConfig, { recursive: true, force: true });
  }
});
