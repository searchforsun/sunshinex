import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EXTERNAL_AGENT_PRESETS, expandExternalAgentEnv, parseExternalAgentsAll, parseSessionOptions, loadExternalAgents, externalAgentsSig } from './external-agents';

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
  assert.match(warnings[0]!, /externalAgents\.dsh1 config\.bad must be a string or boolean/);
  const e = entries[0]!;
  assert.equal(e.model, 'm2');
  assert.equal(e.mode, 'plan');
  assert.deepEqual(e.config, { thinking: true, model: 'm3' });

  const bad = parseExternalAgentsAll([{ id: 'dsh2', preset: 'dsh', model: 5, mode: '  ', config: [] }], 'test');
  assert.equal(bad.entries[0]!.model, undefined);
  assert.equal(bad.entries[0]!.mode, undefined);
  assert.equal(bad.entries[0]!.config, undefined);
  assert.ok(bad.warnings.some((w) => /model must be a non-empty string/.test(w)));
  assert.ok(bad.warnings.some((w) => /mode must be a non-empty string/.test(w)));
  assert.ok(bad.warnings.some((w) => /config must be an object/.test(w)));
});

test('externalAgents registry 键:合法 {id,version} 落条目;畸形(非对象/缺键/空串/非串值/数组)告警丢弃;条目级键与 preset 无交集', () => {
  const { entries, warnings } = parseExternalAgentsAll(
    [{ id: 'dsh1', preset: 'dsh', registry: { id: 'agentclient/acp', version: '1.2.3' } }],
    'test',
  );
  assert.equal(warnings.length, 0);
  assert.deepEqual(entries[0]!.registry, { id: 'agentclient/acp', version: '1.2.3' });

  const bad = parseExternalAgentsAll([
    { id: 'r1', preset: 'dsh', registry: 'agentclient' },             // 非对象
    { id: 'r2', preset: 'dsh', registry: { id: 'x' } },               // 缺 version
    { id: 'r3', preset: 'dsh', registry: { version: '1.0' } },        // 缺 id
    { id: 'r4', preset: 'dsh', registry: { id: '', version: '1.0' } },// 空 id
    { id: 'r5', preset: 'dsh', registry: { id: 'x', version: 2 } },   // 非串 version
    { id: 'r6', preset: 'dsh', registry: [] },                        // 数组
  ], 'test');
  assert.equal(bad.entries.length, 6);
  for (const e of bad.entries) assert.equal(e.registry, undefined);
  assert.equal(bad.warnings.length, 6, '六例各告警一条、registry 无未知键告警');
  for (const w of bad.warnings) assert.match(w, /externalAgents\.r\d registry must be an object with non-empty string id\/version/);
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

/** 13 家 ACP 预置逐键基线（2026-12-25 Registry 快照钉定）：键集全量在场 + 每家 name/command/args/
 *  dialect/transport/loginHint/env 逐键核对——表值即产品缺省，任一键漂移即红。 */
const EXPECTED_ACP_PRESETS: Record<string, { name: string; args: string[]; loginHint: string; env?: Record<string, string> }> = {
  'claude-acp':    { name: 'Claude ACP',   args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'], loginHint: 'claude auth login', env: { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '0' } },
  'codex-acp':     { name: 'Codex ACP',    args: ['-y', '@agentclientprotocol/codex-acp@2.18.0'],         loginHint: 'codex login' },
  'gemini':        { name: 'Gemini CLI',   args: ['-y', '@google/gemini-cli@0.74.1', '--acp'],            loginHint: 'sign in on first run (follow the CLI prompt)' },
  'copilot':       { name: 'GitHub Copilot', args: ['-y', '@github/copilot@1.0.129', '--acp'],            loginHint: 'sign in on first run (follow the CLI prompt)' },
  'qwen-code':     { name: 'Qwen Code',    args: ['-y', '@qwen-code/qwen-code@0.31.1', '--acp'],          loginHint: 'sign in on first run (follow the CLI prompt)' },
  'kimi-code':     { name: 'Kimi Code',    args: ['-y', '@moonshotai/kimi-code@2.11.0', 'acp'],           loginHint: 'sign in on first run (follow the CLI prompt)' },
  'cline':         { name: 'Cline',        args: ['-y', 'cline@3.0.77', '--acp'],                         loginHint: 'sign in on first run (follow the CLI prompt)' },
  'auggie':        { name: 'Auggie',       args: ['-y', '@augmentcode/auggie@1.3.1', '--acp'],            loginHint: 'sign in on first run (follow the CLI prompt)', env: { AUGMENT_DISABLE_AUTO_UPDATE: '1' } },
  'droid':         { name: 'Droid',        args: ['-y', 'droid@1.42.0', 'exec', '--output-format', 'acp-daemon'], loginHint: 'sign in on first run (follow the CLI prompt)', env: { DROID_DISABLE_AUTO_UPDATE: 'true', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' } },
  'kilo':          { name: 'Kilo Code',    args: ['-y', '@kilocode/cli@7.8.32', 'acp'],                   loginHint: 'sign in on first run (follow the CLI prompt)' },
  'qoder':         { name: 'Qoder',        args: ['-y', '@qoder-ai/qodercli@1.2.5', '--acp'],             loginHint: 'sign in on first run (follow the CLI prompt)' },
  'pi-acp':        { name: 'Pi ACP',       args: ['-y', 'pi-acp@0.36.0'],                                 loginHint: 'sign in on first run (follow the CLI prompt)' },
  'minimax-code':  { name: 'MiniMax Code', args: ['-y', '@minimax-ai/code-acp@0.9.2', 'acp'],             loginHint: 'sign in on first run (follow the CLI prompt)' },
};

test('EXTERNAL_AGENT_PRESETS 键集=原 7+新 13(20 家逐一在表);13 家逐键基线核对', () => {
  assert.deepEqual(Object.keys(EXTERNAL_AGENT_PRESETS).sort(), [
    'antigravity', 'auggie', 'claude-acp', 'claude-code', 'cline', 'codex', 'codex-acp', 'copilot',
    'droid', 'dsh', 'gemini', 'glm', 'grok', 'kilo', 'kimi-code', 'minimax-code', 'opencode',
    'pi-acp', 'qoder', 'qwen-code',
  ]);
  for (const [key, want] of Object.entries(EXPECTED_ACP_PRESETS)) {
    const got = EXTERNAL_AGENT_PRESETS[key]!;
    assert.equal(got.name, want.name, `${key} name`);
    assert.equal(got.transport, 'acp', `${key} transport`);
    assert.equal(got.command, 'npx', `${key} command`);
    assert.deepEqual(got.args, want.args, `${key} args`);
    assert.equal(got.dialect, 'acp', `${key} dialect`);
    assert.equal(got.loginHint, want.loginHint, `${key} loginHint`);
    assert.deepEqual(got.env, want.env, `${key} env`);
  }
});

test('preset env 合并:preset 键为缺省、entry 键逐键覆盖;缺席侧原样保留', () => {
  // entry 覆盖 preset 键 + 追加自有键（brief ② 主例）
  const a = parseExternalAgentsAll([{ id: 'cc', preset: 'claude-acp', env: { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '1', EXTRA: 'x' } }], 't');
  assert.deepEqual(a.entries[0]!.env, { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '1', EXTRA: 'x' });
  assert.equal(a.warnings.length, 0);
  // 双 env 键 preset：entry 只覆盖其一，另一键保留（保留侧验证）
  const d = parseExternalAgentsAll([{ id: 'd1', preset: 'droid', env: { DROID_DISABLE_AUTO_UPDATE: 'false' } }], 't');
  assert.deepEqual(d.entries[0]!.env, { DROID_DISABLE_AUTO_UPDATE: 'false', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' });
  // entry 无 env → preset env 原样落 entry.env
  const p = parseExternalAgentsAll([{ id: 'p1', preset: 'claude-acp' }], 't');
  assert.deepEqual(p.entries[0]!.env, { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '0' });
  // 合并产物仍走 spawn 消费面展开（~/$ENV: 原样保留不折叠）
  assert.deepEqual(expandExternalAgentEnv(p.entries[0]!.env!), { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '0' });
});

test('无 preset env 条目 env 行为不变:opencode 无 env → undefined;entry 自填 env 原样+逐键告警口径不变', () => {
  assert.equal(parseExternalAgentsAll([{ id: 'oc', preset: 'opencode' }], 't').entries[0]!.env, undefined);
  const e = parseExternalAgentsAll([{ id: 'oc2', preset: 'opencode', env: { A: '~/x', B: 1 } }], 't');
  assert.deepEqual(e.entries[0]!.env, { A: '~/x' });
  assert.ok(e.warnings.some((w) => w.includes('env.B')), '非串值逐键告警保留');
});

test('13 家 ACP 预置解析抽查:claude-acp/kimi-code/droid/kilo/minimax-code 各自 args/dialect/transport=acp', () => {
  const parse = (preset: string): { args: string[]; dialect: string; transport: string } =>
    parseExternalAgentsAll([{ id: 'x', preset }], 't').entries[0] as unknown as { args: string[]; dialect: string; transport: string };
  assert.deepEqual(parse('claude-acp').args, ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2']);
  assert.deepEqual(parse('kimi-code').args, ['-y', '@moonshotai/kimi-code@2.11.0', 'acp']);
  assert.deepEqual(parse('droid').args, ['-y', 'droid@1.42.0', 'exec', '--output-format', 'acp-daemon']);
  assert.deepEqual(parse('kilo').args, ['-y', '@kilocode/cli@7.8.32', 'acp']);
  assert.deepEqual(parse('minimax-code').args, ['-y', '@minimax-ai/code-acp@0.9.2', 'acp']);
  for (const p of ['claude-acp', 'kimi-code', 'droid', 'kilo', 'minimax-code']) {
    const e = parse(p);
    assert.equal(e.transport, 'acp', `${p} transport`);
    assert.equal(e.dialect, 'acp', `${p} dialect`);
  }
});

test('解析产物 preset 来源键（预置卡片对位）:预设条目携 preset、自填条目缺席;13 家 ACP 预置带 registryId 映射', () => {
  const loaded = parseExternalAgentsAll([
    { id: 'c1', preset: 'codex' },
    { id: 'my', command: 'mycli', args: [] },
  ], 't');
  assert.equal(loaded.entries[0]!.preset, 'codex');
  assert.equal(loaded.entries[1]!.preset, undefined);
  assert.equal(EXTERNAL_AGENT_PRESETS['gemini']!.registryId, 'gemini');
  assert.equal(EXTERNAL_AGENT_PRESETS['droid']!.registryId, 'factory-droid');
  assert.equal(EXTERNAL_AGENT_PRESETS['copilot']!.registryId, 'github-copilot-cli');
  assert.equal(EXTERNAL_AGENT_PRESETS['codex']!.registryId, undefined);
  assert.equal(EXTERNAL_AGENT_PRESETS['claude-code']!.registryId, undefined);
});
