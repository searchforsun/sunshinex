import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { sandboxEnabled } from './landlock';
import { configureSeatbeltExists, resetSeatbeltProbe, seatbeltProfile, seatbeltUsable, seatbeltWrap } from './seatbelt';

// profile 为纯函数（string in → string out），根串为任意字面量、不经 fs——跨平台可断言。
// 断言口径：split('\n') 后整行精确匹配，不用宽松正则。
test('profile 基础段：version 1 + allow default + deny network*；proxyPort null 时 network-outbound 两行缺席（纯文件围栏形态）', () => {
  const profile = seatbeltProfile(['/w'], null);
  const lines = profile.split('\n');
  assert.equal(lines[0], '(version 1)');
  assert.ok(lines.includes('(allow default)'));
  assert.ok(lines.includes('(deny network*)'));
  assert.equal(profile.includes('network-outbound'), false, 'proxyPort=null 时不得出现任何 network-outbound 放行行');
});

test('profile 网络段：proxyPort 给定时恰含 127.0.0.1 与 ::1 两行 loopback 放行', () => {
  const lines = seatbeltProfile(['/w'], 8080).split('\n');
  assert.ok(lines.includes('(allow network-outbound (to ip * 127.0.0.1 8080))'));
  assert.ok(lines.includes('(allow network-outbound (to ip * ::1 8080))'));
  // 仅代理端口例外：非该端口的放行行不得出现
  const outbound = lines.filter((l) => l.includes('network-outbound'));
  assert.deepEqual(outbound, [
    '(allow network-outbound (to ip * 127.0.0.1 8080))',
    '(allow network-outbound (to ip * ::1 8080))',
  ]);
});

test('profile 写围栏段：deny file-write* + 每可写根一行 subpath + /dev/null 运行面', () => {
  const lines = seatbeltProfile(['/w1', '/w2'], null).split('\n');
  assert.ok(lines.includes('(deny file-write*)'));
  assert.ok(lines.includes('(allow file-write* (subpath "/w1"))'));
  assert.ok(lines.includes('(allow file-write* (subpath "/w2"))'));
  assert.ok(lines.includes('(allow file-write* (subpath "/dev/null"))'));
  const subpaths = lines.filter((l) => l.includes('subpath'));
  assert.equal(subpaths.length, 3, 'subpath 行恰为两根 + /dev/null');
});

// ─── Task 9 对抗扩组（brief ⑤补面）：纯文本对抗断言 ───
// 拒/放主形态已由前三组钉死；本组补两个对抗角：scoped 放行不削弱全局拒（有代理端口时 deny network*
// 仍在场、出网端口全文恰为代理端口）、前缀碰撞多根逐根在册不漏不串。
test('profile 对抗：proxyPort 给定时 deny network* 仍在场（scoped 例外不削弱全局拒）+ 出网端口全文恰为代理端口', () => {
  const profile = seatbeltProfile(['/w'], 8080);
  const lines = profile.split('\n');
  assert.ok(lines.includes('(deny network*)'), 'scoped loopback 放行不得削弱 deny network* 全局拒');
  const outboundPorts = lines
    .filter((l) => l.includes('network-outbound'))
    .map((l) => l.match(/\(to ip \* \S+ (\d+)\)\)$/)?.[1]);
  assert.deepEqual(outboundPorts, ['8080', '8080'], 'network-outbound 语境端口恰为代理端口×2（loopback 双行），零旁端口漏放');
  assert.ok(!profile.includes('8079') && !profile.includes('8081'), '代理端口邻位零出现（不出现端口范围漂移）');
});

test('profile 对抗：多可写根逐根在册——前缀碰撞根各得本名一行（不漏不串），恰 N 根 + /dev/null', () => {
  const lines = seatbeltProfile(['/w', '/w2', '/w/sub'], null).split('\n');
  assert.ok(lines.includes('(allow file-write* (subpath "/w"))'));
  assert.ok(lines.includes('(allow file-write* (subpath "/w2"))'));
  assert.ok(lines.includes('(allow file-write* (subpath "/w/sub"))'));
  const subpaths = lines.filter((l) => l.includes('subpath'));
  assert.equal(subpaths.length, 4, 'subpath 行恰为三根 + /dev/null（前缀碰撞根不折叠）');
});

// ─── 终审修复波 round 2（full-access 零削弱裁定）：'open' 第三形态 ───
// full-access 档 darwin profile 转 file-only：网络段全无（网络全开放——低档反而更受限即倒挂），
// 文件围栏与 landlock 对等保留（landlock 在 full-access 亦包裹文件面）。
test("profile open 形态：全文零 network 字样（deny network* 与 outbound 行全无），proxyPort 在座亦不出现；file-write 段与 deny 形态逐字节一致", () => {
  const open = seatbeltProfile(['/w1', '/w2'], 8080, 'open');
  assert.equal(open.includes('network'), false, 'open 形态全文零 network 字样（含端口在座）');
  const openLines = open.split('\n');
  assert.ok(openLines.includes('(deny file-write*)'));
  assert.ok(openLines.includes('(allow file-write* (subpath "/w1"))'));
  assert.ok(openLines.includes('(allow file-write* (subpath "/w2"))'));
  assert.ok(openLines.includes('(allow file-write* (subpath "/dev/null"))'));
  const subpaths = openLines.filter((l) => l.includes('subpath'));
  assert.equal(subpaths.length, 3, 'subpath 行恰为两根 + /dev/null');
  // 文件围栏段与 deny 形态逐字节一致（网络段之外的行同序同文）
  const denyProfile = seatbeltProfile(['/w1', '/w2'], null).split('\n');
  const fileSeg = (ls: string[]): string[] => ls.filter((l) => l.includes('file-write'));
  assert.deepEqual(fileSeg(openLines), fileSeg(denyProfile), 'open 与 deny 形态的 file-write 段逐字节一致');
  // 缺省参 = 'deny'：两参调用与显式 'deny' 同文（既有两形态零漂移）
  assert.equal(seatbeltProfile(['/w1'], 8080), seatbeltProfile(['/w1'], 8080, 'deny'), '缺省 networkMode 与显式 deny 同文（既有形态逐字节保真）');
});

test('wrap open 形态透传：networkMode=open 经 seatbeltWrap 落 argv profile', async () => {
  configureSeatbeltExists(() => true);
  resetSeatbeltProbe();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'seatbelt-fixture-open-'));
  try {
    const root = path.join(base, 'r');
    fs.mkdirSync(root);
    const wrap = await seatbeltWrap([root], 8080, 'open');
    assert.notEqual(wrap, null);
    assert.equal(wrap!.file, '/usr/bin/sandbox-exec');
    assert.deepEqual(wrap!.args, ['-p', seatbeltProfile([root], 8080, 'open')], 'networkMode 透传 seatbeltProfile');
  } finally {
    configureSeatbeltExists(null);
    resetSeatbeltProbe();
    fs.rmSync(base, { recursive: true, force: true });
  }
});

// 偏差说明：简报字面根 /a 在本环境不存在，会被 seatbeltWrap 的 fs.existsSync 过滤剔除
// （landlock.test.ts 同款先例）。改用运行期 mkdtemp 自建存在路径，断言语义不变。
test('wrap 成功形态：darwin+exists 真 → sandbox-exec -p profile（args 恰为 [-p, profile]）', async () => {
  configureSeatbeltExists(() => true);
  resetSeatbeltProbe();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'seatbelt-fixture-'));
  try {
    const root = path.join(base, 'r');
    fs.mkdirSync(root);
    const wrap = await seatbeltWrap([root, root], 8080);
    assert.notEqual(wrap, null);
    assert.equal(wrap!.file, '/usr/bin/sandbox-exec');
    assert.deepEqual(wrap!.args, ['-p', seatbeltProfile([root], 8080)]);
  } finally {
    configureSeatbeltExists(null);
    resetSeatbeltProbe();
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('wrap 不可用降级：sandbox-exec 缺席（linux 形态注入）→ null；空根防线：根全不存在 → null', async () => {
  configureSeatbeltExists(() => false);
  resetSeatbeltProbe();
  assert.equal(await seatbeltWrap(['/a'], null), null);
  assert.equal(await seatbeltUsable(), false);
  configureSeatbeltExists(() => true);
  resetSeatbeltProbe();
  assert.equal(await seatbeltWrap(['/definitely-not-exist-xyz'], null), null);
});

test('SUNSHINEX_SANDBOX=off 一键关（seam 可用亦不包装），env finally 还原', async () => {
  configureSeatbeltExists(() => true);
  resetSeatbeltProbe();
  process.env.SUNSHINEX_SANDBOX = 'off';
  try {
    assert.equal(await seatbeltWrap(['/a'], null), null);
    assert.equal(sandboxEnabled(), false);
  } finally {
    delete process.env.SUNSHINEX_SANDBOX;
  }
  assert.equal(sandboxEnabled(), true);
});

test('探测缓存契约：成功固化（exists 只探一次）、失败不缓存可重探、resetSeatbeltProbe 复位', async () => {
  let okCalls = 0;
  configureSeatbeltExists(() => {
    okCalls++;
    return true;
  });
  resetSeatbeltProbe();
  try {
    assert.equal(await seatbeltUsable(), true);
    assert.equal(await seatbeltUsable(), true);
    assert.equal(okCalls, 1, '成功结果 Promise 常驻固化——第二次不再调 exists');

    let failCalls = 0;
    configureSeatbeltExists(() => {
      failCalls++;
      return false;
    });
    resetSeatbeltProbe();
    assert.equal(await seatbeltUsable(), false);
    assert.equal(await seatbeltUsable(), false);
    assert.equal(failCalls, 2, '失败结果不落缓存——每轮重探');

    let resetCalls = 0;
    configureSeatbeltExists(() => {
      resetCalls++;
      return true;
    });
    resetSeatbeltProbe();
    await seatbeltUsable();
    await seatbeltUsable();
    assert.equal(resetCalls, 1);
    resetSeatbeltProbe();
    await seatbeltUsable();
    assert.equal(resetCalls, 2, 'resetSeatbeltProbe 清缓存——复位后重探');
  } finally {
    configureSeatbeltExists(null);
    resetSeatbeltProbe();
  }
});
