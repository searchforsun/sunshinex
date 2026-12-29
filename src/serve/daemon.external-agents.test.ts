/** external-agents serve 面钉（Task 11，spec §7）：GET /settings externalAgents 块（entries/presets/
 *  warnings 回显，codex preset 在场）+ op 写端点全链（add→update→setEnabled→remove 逐写读盘断言；
 *  注释档 409 引流 raw / 坏形状 400 / 手编重复 id 409 'duplicate external agent id'）+ probe 状态
 *  闭集（cli 条目 command 指 tmp fake 脚本 → ok+version；缺席命令 → not_installed；未知 id 404）
 *  + acp initialize 握手核心单测（fake sandbox 注入——daemon 级无法假 execInteractive，探测核心
 *  probeExternalAgent 导出即为此缝）。夹具沿 daemon.config-changed.test 惯例：HOME 改道 tmp（全局档
 *  钉 tmpHome/.sunshinex）、SUNSHINEX_DATA_DIR 钉 tmp，结束全量复位 + tmp 清理。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import { EXTERNAL_AGENT_PRESETS } from '../config/external-agents';
import { probeExternalAgent } from './config-handlers.external-agents';
import { ok } from '../result';
import type { ToolBackend } from '../types';

interface Ctx {
  http: string;
  H: Record<string, string>;
  /** 全局 settings.json 落位（tmpHome/.sunshinex/settings.json——写断言直读盘） */
  settingsPath: string;
  readDoc(): Record<string, unknown>;
}

/** 装配样板（daemon.config-changed.test withConfigDaemon 同款）：tmp HOME + SUNSHINEX_DATA_DIR，
 *  token 固定 test-token、port 0；收口序 daemon close → env 复位 → tmp 清理。
 *  opts.registryFetch（P5 Task 12 测试缝）：透传 GuiDaemonOpts.registryFetch——registry 列表/
 *  安装端点的上游取数注入面（缺席=真产线全局 fetch） */
async function withDaemon(fn: (ctx: Ctx) => Promise<void>, opts: { registryFetch?: typeof fetch } = {}): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-ext-'));
  const globalDir = path.join(tmp, 'home', '.sunshinex');
  fs.mkdirSync(globalDir, { recursive: true });
  const prevHome = process.env.HOME;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.HOME = path.join(tmp, 'home');
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  try {
    const daemon = new GuiDaemon({ model: new ScriptedAdapter([]), registryFetch: opts.registryFetch });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const settingsPath = path.join(globalDir, 'settings.json');
    try {
      await fn({
        http: `http://127.0.0.1:${s.port}`,
        H: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
        settingsPath,
        readDoc: () => JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>,
      });
    } finally {
      await s.close();
    }
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR; else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const opFetch = async (http: string, H: Record<string, string>, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> => {
  const r = await fetch(`${http}/settings/external-agents/op`, { method: 'PUT', headers: H, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

test('GET /settings externalAgents 块:entries+presets+warnings 回显,codex preset 在场', async () => {
  await withDaemon(async ({ http, H }) => {
    const r = await fetch(`${http}/settings`, { headers: H });
    assert.equal(r.status, 200);
    const body = (await r.json()) as Record<string, unknown>;
    const block = body['externalAgents'] as { entries: unknown[]; presets: Array<Record<string, unknown>>; warnings: string[] };
    assert.ok(block !== undefined && typeof block === 'object', 'externalAgents 块在场');
    assert.deepEqual(block.entries, [], '空档 entries 空');
    assert.deepEqual(block.warnings, []);
    assert.ok(Array.isArray(block.presets) && block.presets.length >= 20, '二十家预置全量在场');
    assert.deepEqual(
      block.presets.find((p) => p['name'] === 'Codex'),
      EXTERNAL_AGENT_PRESETS['codex'],
      'codex preset 与预置表逐键同形',
    );
  });
});

test('op:add→update→setEnabled→remove 全链落盘;注释 409;坏形状 400;手编重复 id 409', async () => {
  await withDaemon(async ({ http, H, settingsPath, readDoc }) => {
    const extArr = (): Array<Record<string, unknown>> => readDoc()['externalAgents'] as Array<Record<string, unknown>>;

    // add（preset 条目：盘上最小键 {id, preset} + 覆盖键——多实例 id 自由命名,spec §3.3）
    let r = await opFetch(http, H, { op: 'add', id: 'claude-work', entry: { preset: 'claude-code', description: 'work account' } });
    assert.equal(r.status, 200);
    assert.deepEqual(extArr(), [{ id: 'claude-work', preset: 'claude-code', description: 'work account' }]);

    // update：增量手术,未提字段不动
    r = await opFetch(http, H, { op: 'update', id: 'claude-work', entry: { env: { CLAUDE_CONFIG_DIR: '~/.claude-work' } } });
    assert.equal(r.status, 200);
    assert.deepEqual(extArr(), [
      { id: 'claude-work', preset: 'claude-code', description: 'work account', env: { CLAUDE_CONFIG_DIR: '~/.claude-work' } },
    ]);

    // setEnabled：false 落盘 / true 删键归缺省
    r = await opFetch(http, H, { op: 'setEnabled', id: 'claude-work', enabled: false });
    assert.equal(r.status, 200);
    assert.equal(extArr()[0]!['enabled'], false);
    r = await opFetch(http, H, { op: 'setEnabled', id: 'claude-work', enabled: true });
    assert.equal(r.status, 200);
    assert.equal(extArr()[0]!['enabled'], undefined, 'enabled=true 删键归默认');

    // add 第二条（自填形态:无 preset 必带 command）
    r = await opFetch(http, H, { op: 'add', id: 'mycli', entry: { command: 'mycli', args: ['run'] } });
    assert.equal(r.status, 200);
    assert.equal(extArr().length, 2);

    // remove → 回单条；remove 缺失 → 409 INVALID
    r = await opFetch(http, H, { op: 'remove', id: 'claude-work' });
    assert.equal(r.status, 200);
    assert.equal(extArr().length, 1);
    assert.equal(extArr()[0]!['id'], 'mycli');
    r = await opFetch(http, H, { op: 'remove', id: 'nope' });
    assert.equal(r.status, 409);

    // 请求形状 400（坏 op / 缺 id / entry 非对象 / setEnabled 非布尔）
    for (const [body, needle] of [
      [{ op: 'bogus', id: 'x' }, 'op must be'],
      [{ op: 'add', id: '' }, 'id required'],
      [{ op: 'add', id: 'x' }, 'entry must be an object'],
      [{ op: 'setEnabled', id: 'x', enabled: 'yes' }, 'enabled must be a boolean'],
    ] as Array<[Record<string, unknown>, string]>) {
      const bad = await opFetch(http, H, body);
      assert.equal(bad.status, 400, `400 for ${JSON.stringify(body)}`);
      assert.ok(String(bad.body['error']).includes(needle));
    }

    // 注释档 → 409 引流 raw（结构化写不毁注释）
    fs.writeFileSync(settingsPath, '{\n  // user note\n  "version": 1\n}\n', 'utf8');
    r = await opFetch(http, H, { op: 'add', id: 'x', entry: { command: 'x' } });
    assert.equal(r.status, 409);
    assert.ok(String(r.body['hint'] ?? '').includes('raw'), 'COMMENTS hint 引流 raw');

    // 手编档两条同 id → 409 'duplicate external agent id'（写面唯一内容校验,spec §3.3）
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ version: 1, externalAgents: [{ id: 'd', command: 'a' }, { id: 'd', command: 'b' }] }) + '\n',
      'utf8',
    );
    r = await opFetch(http, H, { op: 'update', id: 'd', entry: { description: 'x' } });
    assert.equal(r.status, 409);
    assert.equal(r.body['error'], 'duplicate external agent id');
  });
});

test('op update:preset 转档清 stale dialect(patch 未提 dialect 删键归 preset 单源;显式 dialect 保留)', async () => {
  await withDaemon(async ({ http, H, readDoc }) => {
    const extArr = (): Array<Record<string, unknown>> => readDoc()['externalAgents'] as Array<Record<string, unknown>>;
    // 自填条目带显式 text 方言落盘（装载面显式盘键覆盖 preset 缺省——stale 键的病灶形态）
    let r = await opFetch(http, H, { op: 'add', id: 'mycli', entry: { command: 'mycli', dialect: 'text' } });
    assert.equal(r.status, 200);
    assert.equal(extArr()[0]!['dialect'], 'text');
    // 转用 preset（patch 未提 dialect）→ stale 显式 dialect 键删除（codex 预置方言 codex-jsonl 归
    // preset 单源，不被残留 text 静默压住）
    r = await opFetch(http, H, { op: 'update', id: 'mycli', entry: { preset: 'codex' } });
    assert.equal(r.status, 200);
    assert.deepEqual(extArr(), [{ id: 'mycli', command: 'mycli', preset: 'codex' }], 'stale dialect 键已删（preset 即方言单源）');
    // 显式 patch.dialect 在场 → 照常落键（用户显式覆盖仍有效）
    r = await opFetch(http, H, { op: 'update', id: 'mycli', entry: { preset: 'codex', dialect: 'text' } });
    assert.equal(r.status, 200);
    assert.deepEqual(extArr(), [{ id: 'mycli', command: 'mycli', preset: 'codex', dialect: 'text' }], '显式 dialect 保留');
  });
});

test('probe:cli 条目 command 指 fake 脚本 → ok+version;缺席命令 → not_installed;未知 id 404', async () => {
  await withDaemon(async ({ http, H, settingsPath }) => {
    // fake 可执行 = node 跑 tmp 脚本（跨平台确定：PATH 上 node 必在,sh 转义经 shellQuote 单点）
    const fakeJs = path.join(path.dirname(settingsPath), 'fake-agent.js').replace(/\\/g, '/');
    fs.writeFileSync(fakeJs, "console.log('1.2.3');\n", 'utf8');
    let r = await opFetch(http, H, { op: 'add', id: 'fake-cli', entry: { command: 'node', args: [], probeArgs: [fakeJs], dialect: 'text' } });
    assert.equal(r.status, 200);
    r = await opFetch(http, H, { op: 'add', id: 'ghost', entry: { command: 'sunshinex-no-such-probe-cmd' } });
    assert.equal(r.status, 200);

    const probe = async (id: string): Promise<{ status: number; body: Record<string, unknown> }> => {
      const pr = await fetch(`${http}/settings/external-agents/probe`, { method: 'POST', headers: H, body: JSON.stringify({ id }) });
      return { status: pr.status, body: (await pr.json()) as Record<string, unknown> };
    };
    const good = await probe('fake-cli');
    assert.equal(good.status, 200);
    assert.equal(good.body['status'], 'ok');
    assert.equal(good.body['version'], '1.2.3', '版本取 stdout 首行');

    const ghost = await probe('ghost');
    assert.equal(ghost.status, 200);
    assert.equal(ghost.body['status'], 'not_installed');

    const missing = await probe('nobody');
    assert.equal(missing.status, 404);
  });
});

/* ---------- probe 核心单测（fake sandbox 注入缝——acp 握手 daemon 级无法假管道） ---------- */

interface FakeAcpScript {
  /** initialize 帧写出后回的 JSON-RPC 行（正常 result 帧 / error 帧二选一） */
  respond?: string;
  /** 在场 = 不回帧直接退（exit code）→ 握手失败 */
  exit?: number;
}

/** fake sandbox：execInteractive 记住接线并回 {pid:4321, stdin}；stdin 首写（initialize 帧）后按脚本回帧/退出 */
function fakeAcpSandbox(script: FakeAcpScript): {
  backend: ToolBackend;
  killed: number[];
  frames(): string[];
  ended(): boolean;
} {
  let wired: { onData?: (c: string) => void; onExit?: (c: number) => void } | undefined;
  const frames: string[] = [];
  let ended = false;
  const stdin = {
    on: () => {},
    write: (frame: string) => {
      frames.push(frame);
      queueMicrotask(() => {
        if (wired === undefined) return;
        if (script.exit !== undefined) wired.onExit?.(script.exit);
        else wired.onData?.(script.respond + '\n');
      });
      return true;
    },
    end: () => { ended = true; },
  };
  const killed: number[] = [];
  const backend = {
    name: 'fake-acp',
    execInteractive: async (_cmd: string, opts?: { onData?: (c: string) => void; onExit?: (c: number) => void }) => {
      wired = opts;
      return ok({ pid: 4321, stdin: stdin as unknown as NodeJS.WritableStream });
    },
    killBackground: (pid: number) => { killed.push(pid); },
  } as unknown as ToolBackend;
  return { backend, killed, frames: () => frames, ended: () => ended };
}

test('probe acp 握手:initialize 响应→ok+收割(pid+stdin end);先退/错误帧→handshake_failed', async () => {
  const entry = { transport: 'acp' as const, command: 'fake-agent', args: ['acp'], probeArgs: undefined };

  // 正常响应：ok；收割两件套（killBackground(pid) + stdin end）随 finally 收口
  const good = fakeAcpSandbox({ respond: '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}' });
  const goodResult = await probeExternalAgent(entry, good.backend);
  assert.equal(goodResult.status, 'ok');
  assert.deepEqual(good.frames(), ['{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}\n'], '只发 initialize 一帧');
  assert.deepEqual(good.killed, [4321]);
  assert.equal(good.ended(), true);

  // error 帧响应 → handshake_failed
  const errored = fakeAcpSandbox({ respond: '{"jsonrpc":"2.0","id":1,"error":{"code":-32600,"message":"no"}}' });
  const erroredResult = await probeExternalAgent(entry, errored.backend);
  assert.equal(erroredResult.status, 'handshake_failed');

  // 响应前先退 → handshake_failed（detail 带 exit code）
  const exited = fakeAcpSandbox({ exit: 3 });
  const exitedResult = await probeExternalAgent(entry, exited.backend);
  assert.equal(exitedResult.status, 'handshake_failed');
  assert.ok(String(exitedResult.detail).includes('3'));
});

/* ---------- P5 Task 12/14：ACP Registry 列表/安装端点（GuiDaemonOpts.registryFetch 注入缝；
 *  Task 14 binary 形解包安装 + 安装即初始化 probe 信息性回执） ---------- */

/** registry fixture（acp-registry 解析面 distribution 三形代表：npx 带 args / uvx 仅 package /
 *  binary 平台图——单测内联真 JSON，fetchRegistry 的 sanitize 全链真跑） */
const REGISTRY_FIXTURE = {
  version: '2026-01-01',
  agents: [
    { id: 'reg-npx', name: 'Reg Npx', version: '1.2.3', description: 'npx form agent', distribution: { npx: { package: 'reg-npx-pkg@1.2.3', args: ['--acp'] } } },
    { id: 'reg-uvx', name: 'Reg Uvx', distribution: { uvx: { package: 'reg-uvx-pkg', args: ['serve'] } } },
    { id: 'reg-bin', name: 'Reg Bin', version: '9.9.9', description: 'binary form agent', distribution: { binary: { 'windows-x86_64': { archive: 'https://cdn.example.invalid/reg-bin.tgz', cmd: 'bin/reg-bin', sha256: 'a'.repeat(64) } } } },
  ],
};

/** fake fetch：恒回 fixture 200（Response 构造——fetchRegistry 走 res.ok/res.text 真消费面）；
 *  opts.archive（binary 安装下载缝）：archiveUrl 命中 → 回真 tar.gz 字节（installRegistryAgent 的
 *  arrayBuffer 消费面），其余 URL 一律 fixture（registry 清单取数） */
function registryFetchOk(opts: { fixture?: unknown; archiveUrl?: string; archiveBytes?: Buffer } = {}): typeof fetch {
  const fixtureBody = JSON.stringify(opts.fixture ?? REGISTRY_FIXTURE);
  return async (input: RequestInfo | URL) => {
    if (opts.archiveUrl !== undefined && String(input) === opts.archiveUrl) {
      return new Response(opts.archiveBytes as BodyInit, { status: 200 });
    }
    return new Response(fixtureBody, { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

test('GET /settings/external-agents/registry:注入 fetch → 200 agents(installKind 派生面);fetch 失败 → 502', async () => {
  await withDaemon(async ({ http, H }) => {
    const r = await fetch(`${http}/settings/external-agents/registry`, { headers: H });
    assert.equal(r.status, 200);
    const body = (await r.json()) as { agents: Array<Record<string, unknown>> };
    assert.deepEqual(body.agents, [
      { id: 'reg-npx', name: 'Reg Npx', version: '1.2.3', description: 'npx form agent', installKind: 'npx' },
      { id: 'reg-uvx', name: 'Reg Uvx', installKind: 'uvx' },
      { id: 'reg-bin', name: 'Reg Bin', version: '9.9.9', description: 'binary form agent', installKind: 'binary' },
    ]);
  }, { registryFetch: registryFetchOk() });

  await withDaemon(async ({ http, H }) => {
    const r = await fetch(`${http}/settings/external-agents/registry`, { headers: H });
    assert.equal(r.status, 502, '上游 registry 取数失败=EXTERNAL → 502');
    const body = (await r.json()) as { error: string };
    assert.ok(String(body.error).includes('acp registry fetch failed'));
  }, { registryFetch: async () => { throw new Error('boom'); } });
});

/** probe stub PATH 垫片：install-registry 安装即初始化会真拉起 npx/uvx（真出网 npm/PyPI 源、依赖宿主
 *  装没装）——垫片即刻退（exit 1）保测试零出网零宿主依赖。bash/sh 走无扩展名 shebang 脚本（MSYS
 *  noacl 全文件可执行），cmd 兜底 .cmd */
function makeProbeStubDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-probe-stub-'));
  for (const name of ['npx', 'uvx']) {
    fs.writeFileSync(path.join(dir, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, `${name}.cmd`), '@echo off\r\nexit /b 1\r\n');
  }
  return dir;
}

test('op install-registry:npx/uvx → 200+settings 落盘(transport/dialect acp+registry 钉定)+probe 信息性回执;重复 → 409;unknown → 400', async () => {
  const stubDir = makeProbeStubDir();
  const prevPath = process.env.PATH;
  process.env.PATH = `${stubDir}${path.delimiter}${prevPath ?? ''}`;
  try {
    await withDaemon(async ({ http, H, readDoc }) => {
      const extArr = (): Array<Record<string, unknown>> => readDoc()['externalAgents'] as Array<Record<string, unknown>>;

      // npx happy path：条目 id=registry id、command/args=安装决议产物、transport/dialect=acp、registry 元信息
      // 钉定；安装即初始化——probe 信息性回执（stub 即刻退 → 握手不成，安装不回滚 ok 恒真）
      let r = await opFetch(http, H, { op: 'install-registry', registryId: 'reg-npx' });
      assert.equal(r.status, 200);
      assert.equal(r.body['ok'], true);
      assert.equal(r.body['id'], 'reg-npx');
      assert.ok(typeof (r.body['probe'] as Record<string, unknown>)['status'] === 'string', 'install response carries informational probe status');
      assert.deepEqual(extArr(), [{
        id: 'reg-npx',
        name: 'Reg Npx',
        description: 'npx form agent',
        transport: 'acp',
        command: 'npx',
        args: ['-y', 'reg-npx-pkg@1.2.3', '--acp'],
        dialect: 'acp',
        registry: { id: 'reg-npx', version: '1.2.3' },
      }]);

      // 重复安装（同 registry id 条目已在档）→ 409 duplicate external agent id
      r = await opFetch(http, H, { op: 'install-registry', registryId: 'reg-npx' });
      assert.equal(r.status, 409);
      assert.equal(r.body['error'], 'duplicate external agent id');
      assert.equal(extArr().length, 1, '409 零写盘');

      // 未知 registryId → 400
      r = await opFetch(http, H, { op: 'install-registry', registryId: 'nope' });
      assert.equal(r.status, 400);
      assert.equal(r.body['error'], 'registry agent not found: nope');

      // uvx happy path（version 缺席 → registry.version 兜 'unknown'；probe 信息性同 npx 形）
      r = await opFetch(http, H, { op: 'install-registry', registryId: 'reg-uvx' });
      assert.equal(r.status, 200);
      assert.ok(typeof (r.body['probe'] as Record<string, unknown>)['status'] === 'string');
      assert.deepEqual(extArr().find((e) => e['id'] === 'reg-uvx'), {
        id: 'reg-uvx',
        name: 'Reg Uvx',
        transport: 'acp',
        command: 'uvx',
        args: ['reg-uvx-pkg', 'serve'],
        dialect: 'acp',
        registry: { id: 'reg-uvx', version: 'unknown' },
      });

      // registryId 缺失/非串 → 400（请求形状）
      r = await opFetch(http, H, { op: 'install-registry' });
      assert.equal(r.status, 400);
      assert.ok(String(r.body['error']).includes('registryId required'));
    }, { registryFetch: registryFetchOk() });
  } finally {
    if (prevPath === undefined) delete process.env.PATH; else process.env.PATH = prevPath;
    fs.rmSync(stubDir, { recursive: true, force: true });
  }
});

test('op install-registry:binary 形 → 200 真解包落盘+command=可执行(在盘)+probe 信息性;T12 400 拒装闸已废', async () => {
  // 真 tar.gz 物料（acp-registry.test makeArchiveBytes 同构）：包内 pkg/<exe>
  const platformKey = process.platform === 'win32' ? 'windows-x86_64' : 'linux-x86_64';
  const exeName = process.platform === 'win32' ? 'agent.cmd' : 'agent';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-reg-bin-src-'));
  try {
    const src = path.join(work, 'src');
    fs.mkdirSync(path.join(src, 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(src, 'pkg', exeName), process.platform === 'win32' ? '@echo ok\r\n' : '#!/bin/sh\necho ok\n', { mode: 0o755 });
    const archivePath = path.join(work, 'reg-bin.tar.gz');
    // cwd=work 内相对名打包——盘符不进 argv（GNU tar 把 'C:\...' 当远程主机，见 acp-registry.test 同注）
    const tared = spawnSync(process.platform === 'win32' ? 'tar.exe' : 'tar', ['czf', 'reg-bin.tar.gz', '-C', 'src', 'pkg'], { cwd: work, encoding: 'utf8', windowsHide: true });
    assert.equal(tared.status, 0, `test fixture tar czf failed: ${tared.stderr}`);
    const archiveBytes = fs.readFileSync(archivePath);
    const sha = crypto.createHash('sha256').update(archiveBytes).digest('hex');
    const archiveUrl = 'https://cdn.example.invalid/reg-bin-9.9.9.tar.gz';
    const fixture = {
      version: '2026-01-01',
      agents: [{
        id: 'reg-bin',
        name: 'Reg Bin',
        version: '9.9.9',
        description: 'binary form agent',
        distribution: { binary: { [platformKey]: { archive: archiveUrl, cmd: `pkg/${exeName}`, sha256: sha } } },
      }],
    };
    await withDaemon(async ({ http, H, readDoc }) => {
      const r = await opFetch(http, H, { op: 'install-registry', registryId: 'reg-bin' });
      assert.equal(r.status, 200, `binary install must succeed, got ${r.status}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body['ok'], true);
      assert.equal(r.body['id'], 'reg-bin');
      assert.ok(typeof (r.body['probe'] as Record<string, unknown>)['status'] === 'string', 'binary install carries informational probe status');
      const entry = (readDoc()['externalAgents'] as Array<Record<string, unknown>>).find((e) => e['id'] === 'reg-bin') as Record<string, unknown>;
      assert.equal(entry['transport'], 'acp');
      assert.ok(fs.existsSync(String(entry['command'])), 'entry command = resolved executable on disk');
    }, { registryFetch: registryFetchOk({ fixture, archiveUrl, archiveBytes }) });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
