// P4a Task 5：群控制回执 + 远程 stages 的 sidecar 旁车（HTTP 增量字段）端到端钉。
// 两通道均非 pump 事件面，走「结构化行 + i18n 增量字段」：
// ① 群控制（runGroupControl）→ 房间命令行 RoomMsgLine.i18n → GET /sunx/groups/:id/messages →
//    GUI 群视图 localizeNotice(md, msg.i18n)——本测钉 mint 形（text=词库 en 通道串逐字+i18n 深）
//    与房间行往返（appendRoomCommand → readRoom 深等存活；旧形态零 i18n 键）；
// ② 远程阶段（deployer/connection-pool）→ RemoteTestStage.i18n → stateOf → hostView →
//    GET /remote/hosts JSON → GUI RemoteHostsPane localizeNoticeProgress——本测钉 deployer
//    全链逐阶段行（进行中 run 行=词库 en 串+进度省略号后缀；ok/终态行=词库 en 串逐字）+
//    HTTP host list 投影面 i18n 增量字段透传。zh 渲染经 renderNoticeText 命中词库。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { ensureDeployed, type DeployConn, type RemoteServerArchive } from './remote/deployer';
import { appendRoomCommand, createGroup, readRoom } from './sunx-groups';
import { runGroupControl } from './groups-fanout';
import { handleHostsList, type RemoteHostsHandlerIo } from './remote/handlers';
import type { HostStore, RemoteHost } from './remote/host-store';
import type { I18nSidecar } from '../types';
import type { PoolEntryState, RemoteTestStage } from './remote/connection-pool';
import { renderNoticeText, setLanguage, getLanguage } from '../i18n';

/** 群域重定向（appendRoomCommand 落盘面;sunx-groups.test 同形） */
const prevSunx = process.env.SUNSHINEX_SUNX_DIR;
const sunxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-stage-sidecar-'));
process.env.SUNSHINEX_SUNX_DIR = path.join(sunxRoot, 'sunx');
test.after(() => {
  if (prevSunx === undefined) delete process.env.SUNSHINEX_SUNX_DIR;
  else process.env.SUNSHINEX_SUNX_DIR = prevSunx;
  fs.rmSync(sunxRoot, { recursive: true, force: true });
});

/** zh 渲染断言（sidecar 优先,legacy 注入原样透传——legacy 表已清零,词库通道即唯一映射面） */
function assertZhRendering(text: string, i18n: I18nSidecar | undefined, zh: string): void {
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(renderNoticeText(text, i18n, (md) => md), zh, 'zh 渲染经 renderNoticeText 命中词库');
    setLanguage('en');
    assert.equal(renderNoticeText(text, i18n, (md) => md), text, 'en 渲染=词库 en 通道与铸造英文逐字节同源');
  } finally {
    setLanguage(prev);
  }
}

// ——————————————————————————————————————————————————————————————————————————————
// 群控制回执：runGroupControl mint 形 + 房间行往返
// ——————————————————————————————————————————————————————————————————————————————

/** SessionRuntime 控制面桩（runGroupControl 只触 interrupt/queuePause/clearSteer/queueResume 四点） */
function stubRt(cleared: number): Parameters<typeof runGroupControl>[0] {
  return {
    interrupt: () => {
      throw new Error('idle: no run');
    },
    queuePause: () => undefined,
    clearSteer: () => cleared,
    queueResume: () => undefined,
  } as unknown as Parameters<typeof runGroupControl>[0];
}

test('群控制回执 mint：三命令 text=词库 en 通道串逐字 + i18n 旁车正确 + zh 渲染命中词库', () => {
  const stop = runGroupControl(stubRt(0), '/stop');
  assert.equal(stop.text, 'Execution paused', '/stop 回执与现行英文串逐字节一致');
  assert.deepEqual(stop.i18n, { key: 'notice.group.paused' }, '无参 key 铸造零 params 字段');
  assertZhRendering(stop.text, stop.i18n, '已暂停执行');

  // 铸造恒取 other 形态固定不变形模板（render.ts 铸造裁定,en 屈折归 P5）：n=1 与 n=3 同形串
  const clear1 = runGroupControl(stubRt(1), '/clear');
  assert.equal(clear1.text, 'Cleared 1 queued messages', '/clear n=1 恒 other 形态（固定不变形模板字节保真）');
  assert.deepEqual(clear1.i18n, { key: 'notice.group.cleared', params: { count: 1 } }, 'count 参数旁车值正确');
  assertZhRendering(clear1.text, clear1.i18n, '已清理 1 条排队消息');
  const clear3 = runGroupControl(stubRt(3), '/clear');
  assert.equal(clear3.text, 'Cleared 3 queued messages', '/clear n=3 与现行英文串逐字节一致');
  assert.deepEqual(clear3.i18n, { key: 'notice.group.cleared', params: { count: 3 } }, 'count 参数旁车值正确');
  assertZhRendering(clear3.text, clear3.i18n, '已清理 3 条排队消息');

  const resume = runGroupControl(stubRt(0), '/continue');
  assert.equal(resume.text, 'Queue resumed', '/continue 回执与现行英文串逐字节一致');
  assert.deepEqual(resume.i18n, { key: 'notice.group.resumed' }, '无参 key 铸造零 params 字段');
  assertZhRendering(resume.text, resume.i18n, '已恢复排队');

  assert.throws(() => runGroupControl(stubRt(0), '/nope'), /unsupported command/, '非控制命令沿既有抛错通道');
});

test('群控制回执沿实际通路：房间命令行 i18n 增量字段往返存活 + 旧形态行零 i18n 键', () => {
  const made = createGroup('旁车群');
  assert.ok(made.ok, '群在座');
  if (!made.ok) return;
  const gid = made.group.id;
  const owner = { id: gid, name: '群主', kind: 'group' as const };
  const member = { id: 'jid_m', name: 'A', kind: 'sunx' as const };
  const receipt = runGroupControl(stubRt(2), '/clear');
  appendRoomCommand(gid, { from: member, to: owner, text: receipt.text, command: '/clear', i18n: receipt.i18n });
  appendRoomCommand(gid, { from: member, to: owner, text: 'session idle', command: '/status' }); // 旧形态对照
  const msgs = readRoom(gid).messages.filter((m) => m.kind === 'command');
  const carried = msgs.find((m) => m.command === '/clear');
  assert.ok(carried !== undefined, '/clear 回执行在档');
  assert.equal(carried.text, 'Cleared 2 queued messages', '写档英文逐字节不变');
  assert.deepEqual(carried.i18n, { key: 'notice.group.cleared', params: { count: 2 } }, '房间行往返 i18n 深等存活');
  const legacy = msgs.find((m) => m.command === '/status');
  assert.ok(legacy !== undefined, '旧形态行在档');
  assert.equal(legacy.i18n, undefined, '旧形态行零旁车');
  assert.equal('i18n' in legacy, false, '旧形态行零 i18n 键（无值不携带,HTTP JSON 纯增量）');
});

// ——————————————————————————————————————————————————————————————————————————————
// 远程阶段：deployer 全链逐阶段行 mint + HTTP host list 投影面透传
// ——————————————————————————————————————————————————————————————————————————————

/** sha256(hex,deployer 期望值口径同源)。 */
function sha256Of(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

interface FakeRemote {
  files: Map<string, Buffer>;
  execCalls: string[];
}


function fakeConn(opts: { probe?: { code: number; stdout: string; stderr: string } } = {}): { conn: DeployConn; remote: FakeRemote } {
  const remote: FakeRemote = { files: new Map(), execCalls: [] };
  const conn: DeployConn = {
    async exec(cmd) {
      remote.execCalls.push(cmd);
      if (cmd.includes('node --version')) {
        return opts.probe ?? { code: 0, stdout: 'SUNX_HOME=/home/t\nv24.3.0\n', stderr: '' };
      }
      if (cmd === 'uname -s') return { code: 0, stdout: 'Linux\n', stderr: '' };
      if (cmd === 'uname -m') return { code: 0, stdout: 'x86_64\n', stderr: '' };
      if (cmd.startsWith('mv -f ')) {
        const m = /^mv -f '(.*)' '(.*)'$/.exec(cmd);
        if (m === null) return { code: 2, stdout: '', stderr: 'usage error' };
        const src = remote.files.get(m[1]!);
        if (src === undefined) return { code: 1, stdout: '', stderr: `mv: cannot stat '${m[1]}'` };
        remote.files.delete(m[1]!);
        remote.files.set(m[2]!, Buffer.from(src));
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    },
    async sftpRead(p) {
      const f = remote.files.get(p);
      if (f === undefined) throw new Error(`no such file: ${p}`);
      return Buffer.from(f);
    },
    async sftpWrite(p, content) {
      remote.files.set(p, Buffer.from(content));
    },
    async sftpStat(p) {
      return remote.files.has(p) ? { isDirectory: false } : null;
    },
  };
  return { conn, remote };
}

function archiveFixture(content = 'REMOTE_SERVER_BUNDLE_STAGE_SIDECAR'): { archive: RemoteServerArchive; cleanup(): void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-stage-sidecar-'));
  const bundle = Buffer.from(content, 'utf8');
  const bundlePath = path.join(dir, 'server.cjs');
  fs.writeFileSync(bundlePath, bundle);
  return { archive: { bundlePath, version: '0.8.0', sha256: sha256Of(bundle) }, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

type StageRow = { level: string; msg: string; i18n?: I18nSidecar };

/** 阶段收集器（deployer.test onStage 同缝,i18n 第三参全量捕获） */
function stageCapture(): { rows: StageRow[]; onStage: (level: 'ok' | 'run' | 'err', msg: string, i18n?: I18nSidecar) => void } {
  const rows: StageRow[] = [];
  return { rows, onStage: (level, msg, i18n) => rows.push({ level, msg, ...(i18n !== undefined ? { i18n } : {}) }) };
}

function rowOf(rows: StageRow[], re: RegExp): StageRow {
  const hit = rows.find((r) => re.test(r.msg));
  assert.ok(hit !== undefined, `阶段行在档: ${re.source}（实际: ${rows.map((r) => r.msg).join(' | ')}）`);
  return hit;
}

test('远程阶段 mint（探测成功秒级跳过链）：probeComplete/serverReady 行 text 逐字 + i18n 旁车 + zh 词库渲染', async () => {
  const fx = archiveFixture();
  const { conn, remote } = fakeConn();
  const cap = stageCapture();
  try {
    remote.files.set('/home/t/.sunshinex/remote/version', Buffer.from(JSON.stringify({ version: '0.8.0', sha256: fx.archive.sha256, protocol: 1 }), 'utf8'));
    const r = await ensureDeployed(conn, fx.archive, { onStage: cap.onStage });
    assert.deepEqual(r, { version: '0.8.0', launched: false }, '三键对齐秒级跳过');
    const probe = rowOf(cap.rows, /^Environment probe complete — node v24\.3\.0$/);
    assert.equal(probe.level, 'ok');
    assert.deepEqual(probe.i18n, { key: 'notice.remote.probeComplete', params: { version: 'v24.3.0' } }, 'probeComplete 旁车值正确');
    assertZhRendering(probe.msg, probe.i18n, '环境探测完成,node v24.3.0');
    const ready = rowOf(cap.rows, /^Remote server ready — version matches$/);
    assert.deepEqual(ready.i18n, { key: 'notice.remote.serverReady' }, 'serverReady 无参铸造零 params 字段');
    assertZhRendering(ready.msg, ready.i18n, '远程 server 已就绪,版本一致');
    assert.equal(cap.rows.some((x) => x.msg.endsWith('...')), false, '跳过链零进行中行');
  } finally {
    fx.cleanup();
  }
});

test('远程阶段 mint（首装链）：deploying run 行=词库 en 串+进度省略号 + ready 终行由池侧铸造（本测零池侧钩）', async () => {
  const fx = archiveFixture();
  const { conn } = fakeConn();
  const cap = stageCapture();
  try {
    const r = await ensureDeployed(conn, fx.archive, { onStage: cap.onStage });
    assert.deepEqual(r, { version: '0.8.0', launched: true }, '首装走通');
    const probe = rowOf(cap.rows, /^Environment probe complete — node v24\.3\.0$/);
    assert.deepEqual(probe.i18n, { key: 'notice.remote.probeComplete', params: { version: 'v24.3.0' } }, 'probeComplete 旁车值正确');
    const deploying = rowOf(cap.rows, /^Deploying remote server...$/);
    assert.equal(deploying.level, 'run');
    assert.deepEqual(deploying.i18n, { key: 'notice.remote.deploying' }, 'deploying 无参铸造零 params 字段');
    // 进行中行=词库基形+显示层省略号:两态同键同值（GUI localizeNoticeProgress 按原始行尾态补回）
    assertZhRendering('Deploying remote server', deploying.i18n, '部署远程 server');
  } finally {
    fx.cleanup();
  }
});

test('远程阶段 mint（自动安装链,含参数代表 downloading）：逐行 text 逐字 + i18n 旁车 + zh 词库渲染', async () => {
  const fx = archiveFixture();
  const { conn } = fakeConn({ probe: { code: 127, stdout: 'SUNX_HOME=/home/t\n', stderr: 'bash: node: command not found' } });
  let installed = false;
  const origExec = conn.exec.bind(conn);
  (conn as { exec: typeof conn.exec }).exec = async (cmd) => {
    if (installed && cmd.includes('node --version')) return { code: 0, stdout: 'SUNX_HOME=/home/t\nv22.14.0\n', stderr: '' };
    if (cmd.includes('tar -xzf')) {
      installed = true;
      return { code: 0, stdout: '', stderr: '' };
    }
    return origExec(cmd);
  };
  const cap = stageCapture();
  try {
    const r = await ensureDeployed(conn, fx.archive, {
      fetchTarball: async () => Buffer.from('NODE_TARBALL_BYTES'),
      onStage: cap.onStage,
    });
    assert.deepEqual(r, { version: '0.8.0', launched: true }, '安装后部署走通');
    const auto = rowOf(cap.rows, /^Auto-installing Node\.js v22\.14\.0\.\.\.$/);
    assert.deepEqual(auto.i18n, { key: 'notice.remote.autoInstalling', params: { version: 'v22.14.0' } }, 'autoInstalling 旁车值正确');
    const checking = rowOf(cap.rows, /^Checking remote environment...$/);
    assert.deepEqual(checking.i18n, { key: 'notice.remote.checking' }, 'checking 无参铸造零 params 字段');
    const downloading = rowOf(cap.rows, /^Downloading Node\.js v22\.14\.0 x64\.\.\.$/);
    assert.equal(downloading.level, 'run');
    assert.deepEqual(downloading.i18n, { key: 'notice.remote.downloading', params: { version: 'v22.14.0', asset: 'x64' } }, 'downloading 双参数旁车值正确');
    // 进度省略号属显示层补回（GUI localizeNoticeProgress）——renderNoticeText 解析序只出词库基形,
    // 进行(run 行原始带 …)/收口(剥尾)两态同键同值,en 门=词库 en 通道与铸造英文逐字节同源
    assertZhRendering('Downloading Node.js v22.14.0 x64', downloading.i18n, '下载 Node.js v22.14.0 x64 发行包');
    const uploading = rowOf(cap.rows, /^Uploading to remote host...$/);
    assert.deepEqual(uploading.i18n, { key: 'notice.remote.uploading' }, 'uploading 无参铸造零 params 字段');
    const installedRow = rowOf(cap.rows, /^Node\.js v22\.14\.0 installed$/);
    assert.deepEqual(installedRow.i18n, { key: 'notice.remote.nodeInstalled', params: { version: 'v22.14.0' } }, 'nodeInstalled 旁车值正确');
    assertZhRendering(installedRow.msg, installedRow.i18n, 'Node.js v22.14.0 安装完成');
  } finally {
    fx.cleanup();
  }
});

test('HTTP host list 投影面：stages 行 i18n 增量字段透传 JSON,无旁车行零键（旧档形态不变）', () => {
  const stages: RemoteTestStage[] = [
    { msg: 'Downloading Node.js v22.14.0 x64…', level: 'run', ts: 1, i18n: { key: 'notice.remote.downloading', params: { version: 'v22.14.0', asset: 'x64' } } },
    { msg: 'SSH host key 指纹未能获取', level: 'err', ts: 2 }, // err/动态文本零旁车
  ];
  const state: PoolEntryState = { hostId: 'h1', state: 'error', refs: 0, stages };
  const hosts: Pick<HostStore, 'list'> = {
    list: (): RemoteHost[] => [{ id: 'h1', name: 'web-01', host: 'ops@10.0.0.8', auth: 'agent', enabled: true } as RemoteHost],
  };
  const io: RemoteHostsHandlerIo = {
    send: (_res, _status, body) => {
      const host = (body as { hosts: Array<{ stages?: RemoteTestStage[] }> }).hosts[0]!;
      assert.ok(host.stages !== undefined && host.stages.length === 2, 'stages 投影在档');
      assert.deepEqual(host.stages[0]!.i18n, { key: 'notice.remote.downloading', params: { version: 'v22.14.0', asset: 'x64' } }, 'i18n 增量字段随 JSON 透传');
      assert.equal('i18n' in host.stages[1]!, false, '无旁车行零 i18n 键（HTTP JSON 纯增量,旧档/错误行形态不变）');
    },
    readJson: async () => ({ ok: true as const, body: {} }),
    hosts: hosts as HostStore,
    pool: { isReady: () => false, channelIfReady: () => undefined, stateOf: () => state },
  };
  assert.doesNotThrow(() => handleHostsList(io, {} as http.ServerResponse), 'hostView 投影面直跑收口');
});
