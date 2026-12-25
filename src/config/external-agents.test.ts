import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expandExternalAgentEnv, parseExternalAgentsAll, parseSessionOptions, loadExternalAgents, externalAgentsSig } from './external-agents';

/** externalAgents 解析/装载直测：preset 合并与逐键覆盖、形状坏跳条目、id 词法、同名保首、
 *  env 原样保留+spawn 消费面展开、approval/enabled 归一、disabled 保留、sig 漂移基线确定性、
 *  会话默认档三键（model/mode/config）与 sessionOptions 净化——任一失守即外置智能体配置面失真。 */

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

test('resumeArgs 预置（§3.3 续跑缺省）:claude-code/codex 两家给,其余五家缺席=不可续跑;覆盖/非法告警同 args 口径', () => {
  const cc = parseExternalAgentsAll([{ id: 'cc', preset: 'claude-code' }], 't').entries[0]!;
  assert.deepEqual(cc.resumeArgs, ['-p', '--resume', '{session}', '--output-format', 'stream-json', '--verbose']);
  const cx = parseExternalAgentsAll([PK({})], 't').entries[0]!;
  assert.deepEqual(cx.resumeArgs, ['exec', 'resume', '{session}', '--json', '-']);
  for (const p of ['opencode', 'dsh', 'antigravity', 'grok', 'glm']) {
    assert.equal(parseExternalAgentsAll([{ id: 'x', preset: p }], 't').entries[0]!.resumeArgs, undefined, `${p} 缺席 resumeArgs(不可续跑)`);
  }
  // 显式覆盖逐键压过预置；自填条目（无 preset）显式 resumeArgs 原样保留
  const over = parseExternalAgentsAll([PK({ resumeArgs: ['resume', '{session}'] })], 't').entries[0]!;
  assert.deepEqual(over.resumeArgs, ['resume', '{session}']);
  const custom = parseExternalAgentsAll([{ id: 'my', transport: 'cli', command: 'my', args: ['--task', '{prompt}'], dialect: 'claude-stream-json', resumeArgs: ['-r', '{session}'] }], 't').entries[0]!;
  assert.deepEqual(custom.resumeArgs, ['-r', '{session}']);
  // 非法形状告警弃值:有 preset 归预置缺省、无 preset 归缺席
  const bad = parseExternalAgentsAll([PK({ resumeArgs: 'exec resume' }), { id: 'y', preset: 'opencode', resumeArgs: [1, 2] }], 't');
  assert.deepEqual(bad.entries[0]!.resumeArgs, ['exec', 'resume', '{session}', '--json', '-']);
  assert.equal(bad.entries[1]!.resumeArgs, undefined);
  assert.ok(bad.warnings.some((w) => w.includes('resumeArgs')));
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

test('env 解析:原样保留(~/$ENV: 不折叠,展开归 spawn 消费面)+缺引用告警;enabled/approval 非法值告警归缺省;disabled 保留', () => {
  process.env.__EXT_TEST_VAR = 'hello';
  try {
    const { entries, warnings } = parseExternalAgentsAll([
      PK({ env: { A: '~/sub', B: '$ENV:__EXT_TEST_VAR', C: '$ENV:__EXT_MISSING__' } }),
      PK({ id: 'claude-code', preset: 'claude-code', enabled: false, enabledNote: 1 }),
      // 同名保首钉死 codex 归首条,approval 归一律用独立 id 验证(brief 原稿此处复用 id 'codex' 会被保首规则跳条目)
      PK({ id: 'reviewer', approval: 'sometimes' }),
    ], 't');
    // 原样保留钉：换回解析面展开旧实现(值被实化/回写实化密钥)即红
    assert.deepEqual(entries[0]!.env, { A: '~/sub', B: '$ENV:__EXT_TEST_VAR', C: '$ENV:__EXT_MISSING__' });
    assert.ok(warnings.some((w) => w.includes('__EXT_MISSING__')));
    // spawn 消费面展开单点：~/$ENV: 注入前展开、缺失按空串
    assert.deepEqual(
      expandExternalAgentEnv(entries[0]!.env!),
      { A: `${(process.env.HOME ?? process.env.USERPROFILE)}/sub`, B: 'hello', C: '' },
    );
    assert.equal(entries[1]!.enabled, false);
    assert.ok(warnings.some((w) => w.includes('enabled')));
    assert.equal(entries[2]!.approval, 'ask');            // 非法值归缺省
    assert.equal(parseExternalAgentsAll([PK({ approval: 'deny' })], 't').entries[0]!.approval, 'deny');
  } finally {
    delete process.env.__EXT_TEST_VAR;
  }
});

test('externalAgents model/mode/config 三键:合法解析、非法值告警丢弃、preset 合并仍有效', () => {
  const { entries, warnings } = parseExternalAgentsAll(
    [{ id: 'dsh1', preset: 'dsh', model: 'm2', mode: 'plan', config: { thinking: true, model: 'm3', bad: 3 } }],
    'test',
  );
  assert.equal(warnings.length, 1, 'config.bad 非 string|boolean 告警丢弃');
  assert.match(warnings[0]!, /externalAgents\.dsh1 config\.bad 须为 string 或 boolean/);
  const e = entries[0]!;
  assert.equal(e.model, 'm2');
  assert.equal(e.mode, 'plan');
  assert.deepEqual(e.config, { thinking: true, model: 'm3' });

  const bad = parseExternalAgentsAll([{ id: 'dsh2', preset: 'dsh', model: 5, mode: '  ', config: [] }], 'test');
  assert.equal(bad.entries[0]!.model, undefined);
  assert.equal(bad.entries[0]!.mode, undefined);
  assert.equal(bad.entries[0]!.config, undefined);
  assert.ok(bad.warnings.some((w) => /model 须为非空字符串/.test(w)));
  assert.ok(bad.warnings.some((w) => /mode 须为非空字符串/.test(w)));
  assert.ok(bad.warnings.some((w) => /config 须为对象/.test(w)));
});

test('parseSessionOptions:null/缺席合法；对象键与值类型校验；返回净化对象', () => {
  assert.deepEqual(parseSessionOptions(undefined), { ok: true });
  assert.deepEqual(parseSessionOptions(null), { ok: true });
  assert.deepEqual(parseSessionOptions({ model: 'm2', mode: null, config: { a: true, b: 'x', c: null } }), {
    ok: true,
    value: { model: 'm2', config: { a: true, b: 'x' } },
  });
  const bad = parseSessionOptions({ model: '', mode: 3, config: { a: [] } });
  assert.equal(bad.ok, false);
  assert.match(bad.ok ? '' : bad.message, /sessionOptions/);
  assert.equal(parseSessionOptions('x').ok, false);
  assert.equal(parseSessionOptions([]).ok, false);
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
