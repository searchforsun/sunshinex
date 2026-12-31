import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import { configureLandlockLoader, resetLandlockProbe } from './landlock';
import { configureSeatbeltExists, resetSeatbeltProbe as resetSeatbeltProbeCache } from './seatbelt';
import { isolationCapabilities, isolationOptionsFor, resolveIsolation, resolveIsolationFrom } from './sandbox';

/**
 * 隔离口径验收（spec 5.5 分级探测承载）：显式后端仅在真实探测可用时生效（否则诚实回落 host）；
 * auto = landlock 探测 → seatbelt 探测 → /.dockerenv 容器标记 → host。设置面能力面按实际 OS 过滤
 * 可用选项（Windows 仅 自动/宿主机；Linux 含 Landlock；macOS 含 Seatbelt；容器非可选后端）。
 * 两级围栏探测皆经注入缝钉成确定性输入（landlock loader / seatbelt exists；探测缓存成功固化——
 * 每例先 reset 复位）。selfcheck 上屏格式回归另见 src/cli/commands/selfcheck.test.ts。
 */

const fakeModule = {
  launcherPath: () => '/fake/landlock-launcher',
  probe: (_launcher: string) => 'ok',
  grantArgs: () => [] as string[],
};

/** 进程继承值存档（模块装载即取，先于任何用例改写）——用例设置的显式声明只在本用例内生效 */
const inheritedIsolation = process.env.SUNSHINEX_ISOLATION;

/** 每例共用收尾：缝隙还原真实判定 + 探测缓存复位 + 显式声明条件恢复（仅用例改写过才回写/清除，不丢进程继承值） */
function restoreSeams(): void {
  configureLandlockLoader(null);
  configureSeatbeltExists(null);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  if (process.env.SUNSHINEX_ISOLATION !== inheritedIsolation) {
    if (inheritedIsolation === undefined) delete process.env.SUNSHINEX_ISOLATION;
    else process.env.SUNSHINEX_ISOLATION = inheritedIsolation;
  }
}

// ── 纯函数口径（探测结果可注入，跨平台确定性断言） ──

test('resolveIsolationFrom：显式后端须探测可用才生效——不可用诚实回落 host；auto 按 landlock→seatbelt→container→host', () => {
  const all = { landlock: true, seatbelt: true, container: true };
  const none = { landlock: false, seatbelt: false, container: false };
  // 显式声明
  assert.equal(resolveIsolationFrom('host', all), 'host', 'host 覆盖一切可用探测');
  assert.equal(resolveIsolationFrom('landlock', all), 'landlock');
  assert.equal(resolveIsolationFrom('landlock', { ...all, landlock: false }), 'host', '显式 landlock 不可用 → host（不谎报）');
  assert.equal(resolveIsolationFrom('seatbelt', all), 'seatbelt');
  assert.equal(resolveIsolationFrom('seatbelt', { ...all, seatbelt: false }), 'host', '显式 seatbelt 不可用 → host');
  assert.equal(resolveIsolationFrom('container', all), 'container');
  assert.equal(resolveIsolationFrom('container', { ...all, container: false }), 'host', '显式 container 缺标记 → host');
  // auto 优先序
  assert.equal(resolveIsolationFrom('auto', all), 'landlock');
  assert.equal(resolveIsolationFrom('auto', { landlock: false, seatbelt: true, container: true }), 'seatbelt');
  assert.equal(resolveIsolationFrom('auto', { landlock: false, seatbelt: false, container: true }), 'container');
  assert.equal(resolveIsolationFrom('auto', none), 'host');
  assert.equal(resolveIsolationFrom(undefined, all), 'landlock', '缺席按 auto');
  assert.equal(resolveIsolationFrom('bogus', all), 'landlock', '闭集外值按 auto');
});

test('isolationOptionsFor：按实际操作系统 + 可用性给出下拉选项（容器永不作可选后端）', () => {
  assert.deepEqual(isolationOptionsFor('win32', true, true), ['auto', 'host'], 'Windows 无原生后端，仅自动/宿主机');
  assert.deepEqual(isolationOptionsFor('linux', true, false), ['auto', 'landlock', 'host']);
  assert.deepEqual(isolationOptionsFor('linux', false, true), ['auto', 'host'], 'landlock 不可用时不列');
  assert.deepEqual(isolationOptionsFor('darwin', false, true), ['auto', 'seatbelt', 'host']);
  assert.deepEqual(isolationOptionsFor('darwin', true, false), ['auto', 'host'], 'seatbelt 不可用时不列');
  assert.deepEqual(isolationOptionsFor('freebsd', true, true), ['auto', 'host']);
});

// ── resolveIsolation 注入缝集成 ──

test('显式声明：探测可用时按声明生效，席位互不遮蔽（landlock/seatbelt/host）', async () => {
  configureLandlockLoader(async () => fakeModule);
  configureSeatbeltExists(() => true);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    process.env.SUNSHINEX_ISOLATION = 'host';
    assert.equal(await resolveIsolation(), 'host', '显式 host 覆盖全部可用探测');
    process.env.SUNSHINEX_ISOLATION = 'landlock';
    assert.equal(await resolveIsolation(), 'landlock');
    process.env.SUNSHINEX_ISOLATION = 'seatbelt';
    assert.equal(await resolveIsolation(), 'seatbelt', '显式 seatbelt 不被 landlock 可用遮蔽');
  } finally {
    restoreSeams();
  }
});

test('显式后端探测不可用：诚实回落 host（不回落其它可用后端）', async () => {
  configureLandlockLoader(async () => null);
  configureSeatbeltExists(() => true);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    process.env.SUNSHINEX_ISOLATION = 'landlock';
    assert.equal(await resolveIsolation(), 'host', '显式 landlock 不可用不得偷换 seatbelt');
    configureSeatbeltExists(() => false);
    resetSeatbeltProbeCache();
    process.env.SUNSHINEX_ISOLATION = 'seatbelt';
    assert.equal(await resolveIsolation(), 'host');
  } finally {
    restoreSeams();
  }
});

test('显式 container：容器标记为环境事实——有则 container，无则 host', async () => {
  configureLandlockLoader(async () => fakeModule);
  configureSeatbeltExists(() => false);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    process.env.SUNSHINEX_ISOLATION = 'container';
    const expected = process.platform !== 'win32' && fs.existsSync('/.dockerenv') ? 'container' : 'host';
    assert.equal(await resolveIsolation(), expected);
  } finally {
    restoreSeams();
  }
});

test('auto 优先序：landlock 探测可用 → landlock（seatbelt 在场亦不让位）', async () => {
  configureLandlockLoader(async () => fakeModule);
  configureSeatbeltExists(() => true);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    process.env.SUNSHINEX_ISOLATION = 'auto';
    assert.equal(await resolveIsolation(), 'landlock');
  } finally {
    restoreSeams();
  }
});

test('auto 新态：landlock 不可用 + seatbelt 可用 → seatbelt', async () => {
  configureLandlockLoader(async () => null);
  configureSeatbeltExists(() => true);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    process.env.SUNSHINEX_ISOLATION = 'auto';
    assert.equal(await resolveIsolation(), 'seatbelt');
  } finally {
    restoreSeams();
  }
});

test('auto 兜底序：两级围栏皆不可用 → 容器标记（/.dockerenv）→ host（期望按本机环境事实计算）', async () => {
  configureLandlockLoader(async () => null);
  configureSeatbeltExists(() => false);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    process.env.SUNSHINEX_ISOLATION = 'auto';
    const expected = process.platform !== 'win32' && fs.existsSync('/.dockerenv') ? 'container' : 'host';
    assert.equal(await resolveIsolation(), expected);
  } finally {
    restoreSeams();
  }
});

test('显式声明闭集外值落 auto：非四态值不命中显式分支，按探测序解析', async () => {
  configureLandlockLoader(async () => null);
  configureSeatbeltExists(() => false);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    process.env.SUNSHINEX_ISOLATION = 'bogus';
    const expected = process.platform !== 'win32' && fs.existsSync('/.dockerenv') ? 'container' : 'host';
    assert.equal(await resolveIsolation(), expected);
  } finally {
    restoreSeams();
  }
});

// ── isolationCapabilities：GET /settings 能力面（按实际 OS，不走出平台探针） ──

test('isolationCapabilities：Windows 仅 自动/宿主机（即使注入可用 Landlock 亦不列，生成为 host）', async () => {
  configureLandlockLoader(async () => fakeModule);
  configureSeatbeltExists(() => true);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    const cap = await isolationCapabilities({ SUNSHINEX_ISOLATION: 'landlock' }, 'win32');
    assert.deepEqual(cap.available, ['auto', 'host']);
    assert.equal(cap.configured, 'landlock');
    assert.equal(cap.effective, 'host', 'Windows 上显式 landlock 不生效，诚实报 host');
    assert.equal(cap.platform, 'win32');
  } finally {
    restoreSeams();
  }
});

test('isolationCapabilities：Linux 探测到 Landlock 才列出并生效；macOS 探测到 Seatbelt 才列出', async () => {
  configureLandlockLoader(async () => fakeModule);
  configureSeatbeltExists(() => true);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    const linux = await isolationCapabilities({ SUNSHINEX_ISOLATION: 'auto' }, 'linux');
    assert.deepEqual(linux.available, ['auto', 'landlock', 'host']);
    assert.equal(linux.effective, 'landlock');
    const darwin = await isolationCapabilities({ SUNSHINEX_ISOLATION: 'auto' }, 'darwin');
    assert.deepEqual(darwin.available, ['auto', 'seatbelt', 'host']);
    assert.equal(darwin.effective, 'seatbelt');
    configureLandlockLoader(async () => fakeModule);
    resetLandlockProbe();
    // linux 上 landlock 不可用（loader null）→ 选项只留 自动/宿主机
    configureLandlockLoader(async () => null);
    resetLandlockProbe();
    const linuxOff = await isolationCapabilities({ SUNSHINEX_ISOLATION: 'auto' }, 'linux');
    assert.deepEqual(linuxOff.available, ['auto', 'host']);
  } finally {
    restoreSeams();
  }
});
