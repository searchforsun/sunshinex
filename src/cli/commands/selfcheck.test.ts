import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * selfcheck 骨架行验收（Task 7）：isolation 上屏 + permissions 装配告警通道。
 * 缝位说明：landlock usable() 为进程级探测缓存且真实内核探针不入库——本文件经子进程直跑
 * dist 产物，用 --require 预载脚本在模块装载前 configureLandlockLoader 注入 fake，
 * 把「探测可用/不可用」钉成确定性输入（父测试进程态零污染）。
 * net-policy 姿态行（路线 3 §5.5）同缝位：seatbeltUsable() 探测缓存经 configureSeatbeltExists
 * 注入折叠平台位（本机 win32 亦可将 usable 钉真/钉假，seatbelt.test.ts 同款先例）——policy on
 * 两腿各用一份 landlock+seatbelt 合流预载；既有用例预载零触碰（seatbelt 钉真会翻转 auto 隔离判定）。
 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

interface Fixture {
  home: string;
  root: string;
}

function makeFixture(tag: string): Fixture {
  return {
    home: fs.mkdtempSync(path.join(os.tmpdir(), `selfcheck-${tag}-home-`)),
    root: fs.mkdtempSync(path.join(os.tmpdir(), `selfcheck-${tag}-root-`)),
  };
}

function cleanup(f: Fixture): void {
  fs.rmSync(f.home, { recursive: true, force: true });
  fs.rmSync(f.root, { recursive: true, force: true });
}

/** 生成预载脚本（.cjs 走 --require，require 已编译的 CommonJS landlock 模块单例，注入即生效） */
function writePreload(dir: string, probe: string): string {
  const p = path.join(dir, 'preload-landlock.cjs');
  const landlockDist = path.join(REPO_ROOT, 'dist', 'harness', 'security', 'landlock.js');
  fs.writeFileSync(
    p,
    [
      `// selfcheck 测试预载：真实内核探针不入库，loader 注入 fake（probe=${probe}）`,
      `const { configureLandlockLoader, resetLandlockProbe } = require(${JSON.stringify(landlockDist)});`,
      'configureLandlockLoader(async () => ({',
      "  launcherPath: () => '/fake/landlock-launcher',",
      `  probe: () => ${JSON.stringify(probe)},`,
      '  grantArgs: () => [],',
      '}));',
      'resetLandlockProbe();',
      '',
    ].join('\n'),
  );
  return p;
}

function runSelfcheck(f: Fixture, preload: string, extraEnv: Record<string, string>): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, ['--require', preload, path.join(REPO_ROOT, 'dist', 'cli', 'index.js'), 'selfcheck'], {
    cwd: f.root,
    timeout: 60_000,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: f.home,
      SUNSHINEX_DATA_DIR: path.join(f.home, 'data'),
      SUNSHINEX_USER_SKILLS_DIR: path.join(f.home, 'user-skills'),
      SUNSHINEX_GLOBAL_AGENTS: f.home,
      ...extraEnv,
    },
  });
}

test('selfcheck：isolation 行上屏——auto 探测可用 → landlock，紧随 shell 行，sandbox off 带标注', () => {
  const f = makeFixture('ok');
  try {
    const r = runSelfcheck(f, writePreload(f.home, 'ok'), {
      SUNSHINEX_SANDBOX: 'off',
      // 显式清空继承面：auto 语义（显式声明优先于探测，见 resolveIsolation 判定序）
      SUNSHINEX_ISOLATION: '',
    });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    const shellAt = out.indexOf('shell   :');
    const isoAt = out.indexOf('isolation :');
    assert.ok(shellAt >= 0, 'shell 行在位（isolation 与既有行同构的锚点）');
    assert.ok(isoAt > shellAt, 'isolation 行在 shell 行之后上屏（简报位次）');
    // auto 探测在 fake loader（writePreload 注入）下全平台可用——平台门已归位真实装载器缝（landlock.ts），接线不分叉
    const expected = 'isolation : landlock (sandbox off)';
    assert.ok(out.includes(expected), `期望「${expected}」未上屏，实际片段：${JSON.stringify(out.slice(Math.max(0, isoAt - 40), isoAt + 80))}`);
  } finally {
    cleanup(f);
  }
});

test('selfcheck：isolation 行 auto 探测不可用 → 非 landlock 口径（进程级缓存固化的既成事实原样上屏，无 off 标注）', () => {
  const f = makeFixture('unusable');
  try {
    const r = runSelfcheck(f, writePreload(f.home, 'unusable'), { SUNSHINEX_ISOLATION: '', SUNSHINEX_SANDBOX: 'on' });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    // auto 判定序（spec 5.5）：探测不可用 → 容器标记（/.dockerenv）→ host；期望值按本机标记计算（探针不入库，环境事实即输入）
    const expected = fs.existsSync('/.dockerenv') ? 'isolation : container' : 'isolation : host';
    assert.ok(out.includes(expected), `期望「${expected}」未上屏：${JSON.stringify(out.slice(-400))}`);
    assert.equal(out.includes('(sandbox off)'), false, '缺省 sandbox on，不得带 off 标注');
  } finally {
    cleanup(f);
  }
});

test('selfcheck：isolation 行四态格式兼容——显式 seatbelt 探测可用时原样上屏（既有 indexOf 位次锚不破坏）', () => {
  const f = makeFixture('seatbelt');
  try {
    // 显式声明须探测可用才生效（诚实回落逻辑）：注入 seatbelt exists 真模拟 darwin 围栏在座
    const r = runSelfcheck(f, writePreloadWithSeatbelt(f.home, true), { SUNSHINEX_ISOLATION: 'seatbelt', SUNSHINEX_SANDBOX: 'on' });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    const shellAt = out.indexOf('shell   :');
    const isoAt = out.indexOf('isolation :');
    assert.ok(shellAt >= 0, 'shell 行在位（与既有两例同构的锚点）');
    assert.ok(isoAt > shellAt, 'isolation 行在 shell 行之后上屏（位次锚与三态时代一致）');
    const expected = 'isolation : seatbelt';
    assert.ok(out.includes(expected), `期望「${expected}」未上屏，实际片段：${JSON.stringify(out.slice(Math.max(0, isoAt - 40), isoAt + 80))}`);
  } finally {
    cleanup(f);
  }
});

test('selfcheck：显式 host 覆盖可用探测 → isolation : host（设置项真正参与生效判定）', () => {
  const f = makeFixture('host');
  try {
    const r = runSelfcheck(f, writePreload(f.home, 'ok'), { SUNSHINEX_ISOLATION: 'host', SUNSHINEX_SANDBOX: 'on' });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    assert.match(out, /^isolation : host$/m, `显式 host 应覆盖可用 landlock 探测：${JSON.stringify(out.slice(-400))}`);
  } finally {
    cleanup(f);
  }
});

test('selfcheck：显式后端探测不可用 → 诚实回落 host（不谎报未生效围栏）', () => {
  const f = makeFixture('fallback');
  try {
    const r = runSelfcheck(f, writePreload(f.home, 'unusable'), { SUNSHINEX_ISOLATION: 'landlock', SUNSHINEX_SANDBOX: 'on' });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    assert.match(out, /^isolation : host$/m, `显式 landlock 不可用应回落 host：${JSON.stringify(out.slice(-400))}`);
  } finally {
    cleanup(f);
  }
});

test('selfcheck：permissions 装配告警上屏——形状非法走 warnings 通道（permissions warn: 行）', () => {
  const f = makeFixture('warn');
  try {
    // 单级形状非法 → 该级整键忽略 + 告警（与 assembly.permissions.test.ts 同款夹具语义）
    fs.mkdirSync(path.join(f.home, '.sunshinex'), { recursive: true });
    fs.writeFileSync(path.join(f.home, '.sunshinex', 'settings.json'), JSON.stringify({ permissions: 'oops' }));
    const r = runSelfcheck(f, writePreload(f.home, 'ok'), {});
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    assert.ok(/^permissions warn: .+$/m.test(out), `期望「permissions warn:」行未上屏，stdout 尾部：${JSON.stringify(out.slice(-400))}`);
  } finally {
    cleanup(f);
  }
});

// ── kb 就绪行真实化（D18/S1）：就绪行必须反映真实装配而非 env 解析推断 ────────────────
process.env.SUNSHINEX_LANGUAGE = 'en'; // selfcheck 输出文案走 t——钉 en 断英文行（G14.104 缺省 zh 后）

// 无 KB env（CI/门禁口径）：exit 0 + 未配置降级文案
test('selfcheck：无 KB env → knowledge 行「未配置→调用时降级」且 exit 0', () => {
  const f = makeFixture('kb-off');
  try {
    const r = runSelfcheck(f, writePreload(f.home, 'ok'), {
      // 显式清空继承面：EMBEDDING_* 与回退源 SUNSHINEX_* 主键一并置空（空串等价未配置），钉死「无 KB env」口径
      SUNSHINEX_EMBEDDING_BASE_URL: '', SUNSHINEX_EMBEDDING_API_KEY: '', SUNSHINEX_EMBEDDING_MODEL: '',
      SUNSHINEX_BASE_URL: '', SUNSHINEX_API_KEY: '', SUNSHINEX_MODEL: '', SUNSHINEX_KB_DATA_DIR: '',
    });
    assert.equal(r.status, 0, `无 KB env 的机器（CI/门禁）必须 exit 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    assert.ok(/knowledge: not configured/.test(out), `期望「knowledge: not configured」未上屏：${JSON.stringify(out.slice(-500))}`);
  } finally {
    cleanup(f);
  }
});

// 配置齐全（嵌入端点/密钥/模型，数据目录钉夹具区）：装配冒烟（构造+load）成功 → ready 行带真实 backend/embedding/索引量
test('selfcheck：KB env 配置齐全 → knowledge 行 kb_search ready（真实装配态 + 索引量）', () => {
  const f = makeFixture('kb-on');
  try {
    const r = runSelfcheck(f, writePreload(f.home, 'ok'), {
      SUNSHINEX_EMBEDDING_BASE_URL: 'http://127.0.0.1:9/v1',
      SUNSHINEX_EMBEDDING_API_KEY: 'k-test',
      SUNSHINEX_EMBEDDING_MODEL: 'embed-m',
      SUNSHINEX_KB_DATA_DIR: path.join(f.home, 'kb-data'),
    });
    assert.equal(r.status, 0, `装配冒烟（构造+load，零 embedding 调用）应 exit 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    assert.ok(
      /knowledge: kb_search ready \(backend=local-json, embedding=embed-m, index=0 chunks\)/.test(out),
      `期望真实装配态 ready 行未上屏：${JSON.stringify(out.slice(-500))}`,
    );
  } finally {
    cleanup(f);
  }
});

// 显式误配（未注册后端名）：如实报错并 exit 1（禁静默回退，观测面与装配实况一致）
test('selfcheck：KB 后端名误配 → knowledge 行 assembly failed 且 exit 1', () => {
  const f = makeFixture('kb-bad');
  try {
    const r = runSelfcheck(f, writePreload(f.home, 'ok'), {
      SUNSHINEX_EMBEDDING_BASE_URL: 'http://127.0.0.1:9/v1',
      SUNSHINEX_EMBEDDING_API_KEY: 'k-test',
      SUNSHINEX_EMBEDDING_MODEL: 'embed-m',
      SUNSHINEX_KB_BACKEND: 'no-such-backend',
      SUNSHINEX_KB_DATA_DIR: path.join(f.home, 'kb-data'),
    });
    assert.notEqual(r.status, 0, '显式误配必须 exit 非 0');
    assert.ok(/assembly failed: Unregistered vector backend/.test(r.stderr ?? ''), `期望 stderr 含装配失败原因：${JSON.stringify(r.stderr)}`);
  } finally {
    cleanup(f);
  }
});

// ── net-policy 姿态行（隔离路线 3 §5.5 强制力上屏）：三态 = off | on (advisory) | on (enforced: seatbelt) ──

/** landlock+seatbelt 合流预载（policy on 两腿专用）：landlock 钉 ok（auto 隔离判定在此短路，不触 seatbelt），
 *  seatbelt exists 注入按腿钉真/钉假——探针缓存 reset 后自本次装载即生效 */
function writePreloadWithSeatbelt(dir: string, seatbeltExists: boolean): string {
  const p = path.join(dir, 'preload-net-policy.cjs');
  const landlockDist = path.join(REPO_ROOT, 'dist', 'harness', 'security', 'landlock.js');
  const seatbeltDist = path.join(REPO_ROOT, 'dist', 'harness', 'security', 'seatbelt.js');
  fs.writeFileSync(
    p,
    [
      `// selfcheck 测试预载：landlock fake(ok) + seatbelt exists=${seatbeltExists} 注入（注入口折叠平台位）`,
      `const { configureLandlockLoader, resetLandlockProbe } = require(${JSON.stringify(landlockDist)});`,
      'configureLandlockLoader(async () => ({',
      "  launcherPath: () => '/fake/landlock-launcher',",
      "  probe: () => 'ok',",
      '  grantArgs: () => [],',
      '}));',
      'resetLandlockProbe();',
      `const { configureSeatbeltExists, resetSeatbeltProbe } = require(${JSON.stringify(seatbeltDist)});`,
      `configureSeatbeltExists(() => ${seatbeltExists});`,
      'resetSeatbeltProbe();',
      '',
    ].join('\n'),
  );
  return p;
}

test('selfcheck：net-policy 行缺省 off——opt-in 红线（策略缺席=关），位次在 env-strip 行后', () => {
  const f = makeFixture('np-off');
  try {
    // 显式清空继承面：严格 'on' 才启用（chain reader 单点），空串等价未配置
    const r = runSelfcheck(f, writePreload(f.home, 'ok'), { SUNSHINEX_NETWORK_POLICY: '' });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    const envAt = out.indexOf('env-strip :');
    const npAt = out.indexOf('net-policy :');
    assert.ok(envAt >= 0, 'env-strip 行在位（net-policy 位次锚）');
    assert.ok(npAt > envAt, 'net-policy 行在 env-strip 行之后上屏（简报位次：isolation/env-strip 行后追加）');
    assert.match(out, /^net-policy : off$/m, `期望「net-policy : off」整行上屏：${JSON.stringify(out.slice(npAt - 80, npAt + 80))}`);
  } finally {
    cleanup(f);
  }
});

test('selfcheck：net-policy 行 on + seatbelt 探测未命中 → advisory（§5.5 引导级如实标注，不冒充强制）', () => {
  const f = makeFixture('np-advisory');
  try {
    const r = runSelfcheck(f, writePreloadWithSeatbelt(f.home, false), { SUNSHINEX_NETWORK_POLICY: 'on' });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    const npAt = out.indexOf('net-policy :');
    assert.match(out, /^net-policy : on \(advisory\)$/m, `期望「net-policy : on (advisory)」整行上屏：${JSON.stringify(out.slice(Math.max(0, npAt - 80), npAt + 80))}`);
  } finally {
    cleanup(f);
  }
});

test('selfcheck：net-policy 行 on + seatbelt 探测命中 → enforced（内核强制档；注入口折叠平台位，win32 亦可钉真）', () => {
  const f = makeFixture('np-enforced');
  try {
    const r = runSelfcheck(f, writePreloadWithSeatbelt(f.home, true), { SUNSHINEX_NETWORK_POLICY: 'on' });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    const npAt = out.indexOf('net-policy :');
    assert.match(out, /^net-policy : on \(enforced: seatbelt\)$/m, `期望「net-policy : on (enforced: seatbelt)」整行上屏：${JSON.stringify(out.slice(Math.max(0, npAt - 80), npAt + 80))}`);
  } finally {
    cleanup(f);
  }
});

test('selfcheck：net-policy 行 on + seatbelt 可用但总闸关（SUNSHINEX_SANDBOX=off）→ advisory（wrap 被总闸拦，强制面不在即不冒充 enforced）', () => {
  const f = makeFixture('np-sandbox-off');
  try {
    const r = runSelfcheck(f, writePreloadWithSeatbelt(f.home, true), { SUNSHINEX_NETWORK_POLICY: 'on', SUNSHINEX_SANDBOX: 'off' });
    assert.equal(r.status, 0, `selfcheck 退出码非 0，stderr：${r.stderr}`);
    const out = r.stdout ?? '';
    const npAt = out.indexOf('net-policy :');
    assert.match(out, /^net-policy : on \(advisory\)$/m, `期望总闸关时回落「net-policy : on (advisory)」整行上屏：${JSON.stringify(out.slice(Math.max(0, npAt - 80), npAt + 80))}`);
    assert.doesNotMatch(out, /enforced/, '总闸关时不得出现任何 enforced 分级字样');
  } finally {
    cleanup(f);
  }
});
