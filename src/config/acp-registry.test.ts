import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fetchRegistry, installRegistryAgent, type AcpRegistryAgent } from './acp-registry';

/**
 * AcpRegistrySource（fetch/宽容解析/install）直测：解析面以真实抓样夹具钉形（Step 0 实测
 * cdn.agentclientprotocol.com registry.json v1：顶层 {version, agents, extensions}，agent 分布
 * npx/uvx（package+args+env）与 binary（平台键 → archive/cmd/sha256）三形）；安装面 npx/uvx 零落盘、
 * binary 下载 sha256 校验好/坏/缺台 + 真解包/可执行定位 e2e（真 tar.gz 物料，系统 tar 打包——
 * 与产线解包同形）——网络全注入，零真实出网。
 */

/** 夹具在 src/config（源树），测试编译后跑在 dist/config——经 __dirname 回源树取 */
const FIXTURE_PATH = path.resolve(__dirname, '..', '..', 'src', 'config', 'acp-registry.fixture.json');

const fixtureText = (): string => fs.readFileSync(FIXTURE_PATH, 'utf8');

const tmpdir = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'acp-registry-test-'));

/** 注入 fetch（文本面）：registry fetch 用 */
const textFetch = (body: string, status = 200): typeof fetch =>
  (async () => ({ ok: status >= 200 && status < 300, status, text: async () => body })) as unknown as typeof fetch;

/** 注入 fetch（字节面）：binary 下载用 */
const bytesFetch = (bytes: Uint8Array, status = 200): typeof fetch =>
  (async () => ({ ok: status >= 200 && status < 300, status, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer })) as unknown as typeof fetch;

/** 从夹具按 id 取 agent 条目（经 fetchRegistry 全量解析后取，保持「先过解析面」的同一路径） */
async function fixtureAgent(id: string): Promise<AcpRegistryAgent> {
  const r = await fetchRegistry({ fetch: textFetch(fixtureText()) });
  assert.equal(r.ok, true, `fixture parse failed: ${r.ok ? '' : r.error.message}`);
  if (!r.ok) throw new Error('unreachable');
  const found = r.value.find((a) => a.id === id);
  assert.ok(found, `fixture missing agent ${id}`);
  return found;
}

test('fetchRegistry：解析真实抓样夹具（4 条、净化掉 repository/authors/license 等未登记键）', async () => {
  const r = await fetchRegistry({ fetch: textFetch(fixtureText()) });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.value.map((a) => a.id), ['amp-acp', 'auggie', 'codex-acp', 'fast-agent']);
  for (const agent of r.value) {
    assert.deepEqual(Object.keys(agent).sort(), ['description', 'id', 'install', 'name', 'version']);
    assert.ok(!('repository' in agent) && !('authors' in agent) && !('license' in agent));
  }
  const amp = r.value.find((a) => a.id === 'amp-acp')!;
  assert.equal(amp.name, 'Amp');
  assert.equal(amp.version, '0.14.0');
  assert.equal(amp.description, 'ACP wrapper for Amp - the frontier coding agent');
});

test('fetchRegistry：binary 分布净化为平台键 → {archive,cmd,sha256}', async () => {
  const amp = await fixtureAgent('amp-acp');
  assert.equal(amp.install?.kind, 'binary');
  if (amp.install?.kind !== 'binary') return;
  const platforms = Object.keys(amp.install.platforms).sort();
  assert.deepEqual(platforms, ['darwin-aarch64', 'darwin-x86_64', 'linux-aarch64', 'linux-x86_64', 'windows-x86_64']);
  const win = amp.install.platforms['windows-x86_64']!;
  assert.equal(win.archive, 'https://github.com/tao12345666333/amp-acp/releases/download/v0.14.0/amp-acp-windows-x86_64.zip');
  assert.equal(win.cmd, 'amp-acp.exe');
  assert.equal(win.sha256, '7a7c3b058ab9744bd1575afad91ad9bac9865062f69efa8bf1154e2a685481fe');
});

test('fetchRegistry：npx/uvx 分布净化为 {kind,package,args?}（env 键不进解析产物——返回契约无 env 面）', async () => {
  const auggie = await fixtureAgent('auggie');
  assert.deepEqual(auggie.install, { kind: 'npx', package: '@augmentcode/auggie@1.3.1', args: ['--acp'] });
  const codex = await fixtureAgent('codex-acp');
  assert.deepEqual(codex.install, { kind: 'npx', package: '@agentclientprotocol/codex-acp@2.18.0' });
  const fast = await fixtureAgent('fast-agent');
  assert.deepEqual(fast.install, { kind: 'uvx', package: 'fast-agent-acp==0.10.66', args: ['-x'] });
});

test('fetchRegistry：非 200 → EXTERNAL 带状态码', async () => {
  const r = await fetchRegistry({ fetch: textFetch('gone', 404) });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /404/);
});

test('fetchRegistry：畸形 JSON → EXTERNAL', async () => {
  const r = await fetchRegistry({ fetch: textFetch('not-json{{{') });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /JSON/i);
});

test('fetchRegistry：顶层 agents 缺席/非数组/顶层数组 → EXTERNAL', async () => {
  for (const body of ['{"version":"1.0.0"}', '{"agents":"nope"}']) {
    const r = await fetchRegistry({ fetch: textFetch(body) });
    assert.equal(r.ok, false, body);
    if (r.ok) continue;
    assert.equal(r.error.code, 'EXTERNAL');
    assert.match(r.error.message, /agents/);
  }
  const topLevelArray = await fetchRegistry({ fetch: textFetch('[]') });
  assert.equal(topLevelArray.ok, false);
  if (topLevelArray.ok) return;
  assert.equal(topLevelArray.error.code, 'EXTERNAL');
  assert.match(topLevelArray.error.message, /JSON object/);
});

test('fetchRegistry：缺 id/缺 name/id 词法非法（路径穿越）条目跳过，好条目保留', async () => {
  const body = JSON.stringify({
    agents: [
      { id: 'good-one', name: 'Good', version: '1.0.0' },
      { name: 'NoId' },
      { id: 'no-name' },
      { id: '', name: 'EmptyId' },
      { id: '../evil', name: 'Traversal' },
      { id: 42, name: 'NumericId' },
      'plain-string',
    ],
  });
  const r = await fetchRegistry({ fetch: textFetch(body) });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.value.length, 1);
  assert.equal(r.value[0]!.id, 'good-one');
});

test('installRegistryAgent：npx 形返回 { command:npx, args:[-y, pkg@ver, ...declared] }，零落盘', async () => {
  const auggie = await fixtureAgent('auggie');
  const dataDir = tmpdir();
  const r = await installRegistryAgent(auggie, { dataDir });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.value, { command: 'npx', args: ['-y', '@augmentcode/auggie@1.3.1', '--acp'] });
  assert.equal(r.value.installDir, undefined);
  assert.equal(fs.readdirSync(dataDir).length, 0, 'npx install must not touch disk');
});

test('installRegistryAgent：npx 形 package-only（无声明 args）恒以 -y + 包名起步', async () => {
  const codex = await fixtureAgent('codex-acp');
  const r = await installRegistryAgent(codex, { dataDir: tmpdir() });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.value, { command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp@2.18.0'] });
});

test('installRegistryAgent：uvx 形返回 { command:uvx, args:[pkg==ver, ...declared] }，零落盘', async () => {
  const fast = await fixtureAgent('fast-agent');
  const dataDir = tmpdir();
  const r = await installRegistryAgent(fast, { dataDir });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.value, { command: 'uvx', args: ['fast-agent-acp==0.10.66', '-x'] });
  assert.equal(fs.readdirSync(dataDir).length, 0, 'uvx install must not touch disk');
});

test('installRegistryAgent：无可用 install 信息 → EXTERNAL', async () => {
  const r = await installRegistryAgent({ id: 'bare', name: 'Bare' }, { dataDir: tmpdir() });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
});

/* ---------- binary 安装补全 e2e（Task 14）：真 tar.gz 下载+校验+解包+cmd 定位 ---------- */

/** 运行时对应的 registry 平台键（与 runtimePlatformKey 派生同式，测试显式钉定） */
const RUNTIME_PLATFORM = process.platform === 'win32' ? 'windows-x86_64' : 'linux-x86_64';

/** 包内可执行文件名（win32 走 .cmd 批处理，posix 走 shell 脚本——真可拉起物料） */
const EXE_NAME = process.platform === 'win32' ? 'agent.cmd' : 'agent';

/** binary e2e 物料：真 tar.gz（系统 tar 打包——与产线解包同形）。布局二选一：
 *  'wrapped'=顶层 pkg/ 目录包 exe（cmd 包根直连布局）；'nested'=顶层单目录 only-top/ 包 exe
 *  （GitHub release 常见单顶层目录包装，cmd 相对该目录 → 唯一子目录回退布局） */
function makeArchiveBytes(layout: 'wrapped' | 'nested'): Buffer {
  const work = tmpdir();
  const src = path.join(work, 'src');
  const top = layout === 'wrapped' ? 'pkg' : 'only-top';
  fs.mkdirSync(path.join(src, top), { recursive: true });
  fs.writeFileSync(path.join(src, top, EXE_NAME), process.platform === 'win32' ? '@echo ok\r\n' : '#!/bin/sh\necho ok\n', { mode: 0o755 });
  const archive = path.join(work, 'fixture.tar.gz');
  // cwd=work + 相对名：GNU tar（Git Bash usr/bin）把 argv 里的 'C:\...' 盘符当远程主机
  //（'Cannot connect to C: resolve failed'），盘符不进 argv 即绕开
  const tared = spawnSync(process.platform === 'win32' ? 'tar.exe' : 'tar', ['czf', 'fixture.tar.gz', '-C', 'src', top], { cwd: work, encoding: 'utf8', windowsHide: true });
  assert.equal(tared.status, 0, `test fixture tar czf failed: ${tared.stderr}`);
  return fs.readFileSync(archive);
}

test('installRegistryAgent：binary 形 e2e——下载+sha256+真解包 → command=包内 cmd 直连可执行（posix 补执行位）', async () => {
  const bytes = makeArchiveBytes('wrapped');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const agent: AcpRegistryAgent = {
    id: 'bin-agent',
    name: 'Bin Agent',
    version: '1.2.3',
    install: {
      kind: 'binary',
      platforms: {
        [RUNTIME_PLATFORM]: { archive: 'https://example.test/download/v1.2.3/bin-agent-1.2.3.tar.gz', cmd: `pkg/${EXE_NAME}`, sha256: sha },
      },
    },
  };
  const dataDir = tmpdir();
  const r = await installRegistryAgent(agent, { dataDir, fetch: bytesFetch(bytes), platform: RUNTIME_PLATFORM });
  assert.equal(r.ok, true, r.ok ? '' : r.error.message);
  if (!r.ok) return;
  const installDir = path.join(dataDir, 'external-agents', 'bin-agent', '1.2.3');
  assert.equal(r.value.installDir, installDir);
  assert.equal(r.value.command, path.join(installDir, 'pkg', EXE_NAME), 'cmd 包根直连命中');
  assert.ok(fs.existsSync(r.value.command), 'resolved exe must exist on disk');
  assert.deepEqual(r.value.args, []);
  assert.deepEqual(fs.readFileSync(path.join(installDir, 'bin-agent-1.2.3.tar.gz')), bytes, 'raw archive bytes kept on disk');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(r.value.command).mode & 0o111, 0o111, 'posix exe must carry the executable bit');
  }
});

test('installRegistryAgent：binary 形单顶层目录布局 + cmd 相对该目录 → 唯一子目录回退定位（version 缺席落 latest）', async () => {
  const bytes = makeArchiveBytes('nested');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const agent: AcpRegistryAgent = {
    id: 'bin-agent',
    name: 'Bin Agent',
    install: {
      kind: 'binary',
      platforms: { [RUNTIME_PLATFORM]: { archive: 'https://example.test/b.tar.gz', cmd: EXE_NAME, sha256: sha } },
    },
  };
  const dataDir = tmpdir();
  const r = await installRegistryAgent(agent, { dataDir, fetch: bytesFetch(bytes), platform: RUNTIME_PLATFORM });
  assert.equal(r.ok, true, r.ok ? '' : r.error.message);
  if (!r.ok) return;
  assert.equal(r.value.command, path.join(dataDir, 'external-agents', 'bin-agent', 'latest', 'only-top', EXE_NAME), '唯一顶层子目录回退命中');
  assert.ok(fs.existsSync(r.value.command), 'resolved exe must exist on disk');
});

test('installRegistryAgent：binary 形解包后 cmd 不在场 → EXTERNAL resolved cmd not found', async () => {
  const bytes = makeArchiveBytes('wrapped'); // 包内只有 pkg/<exe>——cmd 指向别处
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const agent: AcpRegistryAgent = {
    id: 'bin-agent',
    name: 'Bin Agent',
    install: {
      kind: 'binary',
      platforms: { [RUNTIME_PLATFORM]: { archive: 'https://example.test/b.tar.gz', cmd: 'pkg/no-such-exe', sha256: sha } },
    },
  };
  const r = await installRegistryAgent(agent, { dataDir: tmpdir(), fetch: bytesFetch(bytes), platform: RUNTIME_PLATFORM });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.ok(r.error.message.includes('resolved cmd not found after extraction: pkg/no-such-exe'), r.error.message);
});

test('installRegistryAgent：binary 形字节非压缩包（sha256 相符）→ EXTERNAL extraction failed', async () => {
  const bytes = Buffer.from('this is definitely not a tar or zip archive payload');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const agent: AcpRegistryAgent = {
    id: 'bin-agent',
    name: 'Bin Agent',
    install: {
      kind: 'binary',
      platforms: { [RUNTIME_PLATFORM]: { archive: 'https://example.test/b.tar.gz', cmd: 'pkg/x', sha256: sha } },
    },
  };
  const r = await installRegistryAgent(agent, { dataDir: tmpdir(), fetch: bytesFetch(bytes), platform: RUNTIME_PLATFORM });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /extraction failed/);
});

test('installRegistryAgent：binary 形 sha256 不符 → EXTERNAL checksum mismatch + 残留清除（含陈旧文件）', async () => {
  const bytes = Buffer.from('tampered-payload');
  const declared = crypto.createHash('sha256').update(Buffer.from('original-payload')).digest('hex');
  const agent: AcpRegistryAgent = {
    id: 'bin-agent',
    name: 'Bin Agent',
    version: '1.2.3',
    install: {
      kind: 'binary',
      platforms: { 'linux-x86_64': { archive: 'https://example.test/bin-agent-1.2.3.tar.gz', cmd: './bin-agent', sha256: declared } },
    },
  };
  const dataDir = tmpdir();
  const stale = path.join(dataDir, 'external-agents', 'bin-agent', '1.2.3', 'bin-agent-1.2.3.tar.gz');
  fs.mkdirSync(path.dirname(stale), { recursive: true });
  fs.writeFileSync(stale, 'stale-residue');
  const r = await installRegistryAgent(agent, { dataDir, fetch: bytesFetch(bytes), platform: 'linux-x86_64' });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /checksum mismatch/i);
  assert.equal(fs.existsSync(stale), false, 'stale/partial residue must be removed on mismatch');
});

test('installRegistryAgent：binary 形请求平台无产物 → EXTERNAL（列出台阶）', async () => {
  const bytes = Buffer.from('unused');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const agent: AcpRegistryAgent = {
    id: 'bin-agent',
    name: 'Bin Agent',
    install: {
      kind: 'binary',
      platforms: { 'linux-x86_64': { archive: 'https://example.test/b.tar.gz', cmd: './b', sha256: sha } },
    },
  };
  const r = await installRegistryAgent(agent, { dataDir: tmpdir(), fetch: bytesFetch(bytes), platform: 'windows-x86_64' });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /windows-x86_64/);
  assert.match(r.error.message, /linux-x86_64/);
});

test('installRegistryAgent：binary 形下载非 200 → EXTERNAL', async () => {
  const sha = crypto.createHash('sha256').update(Buffer.from('unused')).digest('hex');
  const agent: AcpRegistryAgent = {
    id: 'bin-agent',
    name: 'Bin Agent',
    version: '9.9.9',
    install: {
      kind: 'binary',
      platforms: { 'linux-x86_64': { archive: 'https://example.test/b.tar.gz', cmd: './b', sha256: sha } },
    },
  };
  const dataDir = tmpdir();
  const r = await installRegistryAgent(agent, { dataDir, fetch: bytesFetch(Buffer.from('unused'), 500), platform: 'linux-x86_64' });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /500/);
  assert.equal(fs.existsSync(path.join(dataDir, 'external-agents')), false, 'failed download must not create dirs');
});

test('installRegistryAgent：binary 形落盘 fs 失败（dataDir 父级是文件）→ EXTERNAL 结果不外抛', async () => {
  const bytes = Buffer.from('payload-under-blocked-dir');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const agent: AcpRegistryAgent = {
    id: 'bin-agent',
    name: 'Bin Agent',
    version: '1.0.0',
    install: {
      kind: 'binary',
      platforms: { 'linux-x86_64': { archive: 'https://example.test/bin-agent-1.0.0.tar.gz', cmd: './bin-agent', sha256: sha } },
    },
  };
  const base = tmpdir();
  const blocker = path.join(base, 'blocker-file');
  fs.writeFileSync(blocker, 'i am a file, not a directory');
  const dataDir = path.join(blocker, 'sub'); // mkdir 祖先含文件 → fs 失败
  const r = await installRegistryAgent(agent, { dataDir, fetch: bytesFetch(bytes), platform: 'linux-x86_64' });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /install write failed/);
});

test('fetchRegistry：超时（注入 fetch 永不落定 + timeoutMs）→ EXTERNAL', async () => {
  const neverFetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
  const started = Date.now();
  const r = await fetchRegistry({ fetch: neverFetch, timeoutMs: 50 });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /timed out/i);
  assert.ok(Date.now() - started < 5000, 'timeout race must fire at timeoutMs, not at default 5s');
});
