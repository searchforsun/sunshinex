import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import { configureLandlockLoader, resetLandlockProbe } from './landlock';
import { configureSeatbeltExists, resetSeatbeltProbe as resetSeatbeltProbeCache } from './seatbelt';
import { resolveIsolation } from './sandbox';

/**
 * resolveIsolation 四态验收（spec 5.5 分级的探测承载）：显式声明闭集优先 → auto = landlock 探测 →
 * seatbelt 探测 → /.dockerenv 容器标记 → host。两级围栏探测皆经注入缝钉成确定性输入
 * （landlock loader / seatbelt exists；探测缓存成功固化——每例先 reset 复位）。
 * 判定逻辑自迁移起收敛 sandbox.ts（§13 平台判别单点）；selfcheck 上屏格式回归另见
 * src/cli/commands/selfcheck.test.ts（spawn 真产物面）。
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

test('显式声明三态（既有语义保留）：landlock/container/host 逐一原样返回，探测可用亦被覆盖', async () => {
  configureLandlockLoader(async () => fakeModule);
  configureSeatbeltExists(() => true);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
    for (const state of ['landlock', 'container', 'host'] as const) {
      process.env.SUNSHINEX_ISOLATION = state;
      assert.equal(await resolveIsolation(), state);
    }
  } finally {
    restoreSeams();
  }
});

test('显式声明新增 seatbelt 态：SUNSHINEX_ISOLATION=seatbelt → seatbelt（landlock 探测可用亦不遮蔽）', async () => {
  configureLandlockLoader(async () => fakeModule);
  resetLandlockProbe();
  try {
    process.env.SUNSHINEX_ISOLATION = 'seatbelt';
    assert.equal(await resolveIsolation(), 'seatbelt');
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
    assert.equal(await resolveIsolation(), 'landlock');
  } finally {
    restoreSeams();
  }
});

test('auto 新态：landlock 不可用 + seatbelt 可用（darwin+exists 真经注入缝）→ seatbelt', async () => {
  configureLandlockLoader(async () => null);
  configureSeatbeltExists(() => true);
  resetLandlockProbe();
  resetSeatbeltProbeCache();
  try {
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
    const expected = fs.existsSync('/.dockerenv') ? 'container' : 'host';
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
    const expected = fs.existsSync('/.dockerenv') ? 'container' : 'host';
    assert.equal(await resolveIsolation(), expected);
  } finally {
    restoreSeams();
  }
});
