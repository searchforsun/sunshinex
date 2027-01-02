import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SafetyChain } from './chain';
import { SecurityGuard } from './guard';
import { PolicyEngine } from './policy';
import { ProcessSandbox } from './sandbox';
import { READONLY_DENY } from './modes';
import { remoteRootOf } from '../../config/root-scheme';

/**
 * 远程会话 host:'local' 写判定（spec 2026-12-25-creator-skills-cli §4.2/§4.4）：
 * - 白名单面占 ~/.sunshinex 七面白名单（含新增 tmp/** 创造暂存区）；
 * - 硬边界恒拒（settings.json/.git/数据域/白名单外应用档），不借档位放行、用户 allow 不可放宽；
 * - 用户规则 allow 放宽非硬边界域外路径，deny 优先；
 * - 域外按档位：acceptEdits ask（askDir/safePath）、full-access 放行、read-only 拒；
 * - 相对路径拒绝；additionalDirs 视为本机信任目录。
 * HOME 重定向隔离真实用户目录；SUNSHINEX_USER_CONFIG_DIR 与白名单根覆盖槽（SUNSHINEX_USER_SKILLS_DIR/
 * SUNSHINEX_SUNX_DIR——skills/sunx 两面随 config 单点带 env 覆盖派生，全量 runner 预载按文件钉槽）
 * 清空中和 runner 继承；SUNSHINEX_DATA_DIR 钉会话数据域。
 */

interface HostLocalFixture {
  chain: SafetyChain;
  guard: SecurityGuard;
  cfg: string;
  dataDir: string;
  proj: string;
  outside: string;
}

/** 与链同法的真实路径预期值（存在锚点 realpathSync，缺失段拼接） */
function realOf(p: string): string {
  const abs = path.resolve(p);
  let anchor = abs;
  while (!fs.existsSync(anchor)) anchor = path.dirname(anchor);
  return fs.realpathSync(anchor) + abs.slice(anchor.length);
}

async function withHostLocal(
  fn: (f: HostLocalFixture) => Promise<void> | void,
  mode: 'acceptEdits' | 'full-access' | 'read-only' = 'acceptEdits',
): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-hl-home-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-hl-proj-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-hl-outside-'));
  const prevHome = process.env.HOME;
  const prevCfg = process.env.SUNSHINEX_USER_CONFIG_DIR;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
  const prevSkills = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevSunx = process.env.SUNSHINEX_SUNX_DIR;
  process.env.HOME = home;
  delete process.env.SUNSHINEX_USER_CONFIG_DIR;
  delete process.env.SUNSHINEX_PROJECTS_DIR;
  delete process.env.SUNSHINEX_USER_SKILLS_DIR;
  delete process.env.SUNSHINEX_SUNX_DIR;
  const cfg = path.join(home, '.sunshinex');
  fs.mkdirSync(cfg, { recursive: true });
  const dataDir = path.join(home, 'sx-data');
  fs.mkdirSync(dataDir, { recursive: true });
  process.env.SUNSHINEX_DATA_DIR = dataDir;
  try {
    const guard = new SecurityGuard(new PolicyEngine(), mode);
    const chain = new SafetyChain(guard, new ProcessSandbox(), remoteRootOf('host_1', '/remote/proj'), undefined, undefined, new ProcessSandbox());
    await fn({ chain, guard, cfg, dataDir, proj, outside });
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevCfg === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR;
    else process.env.SUNSHINEX_USER_CONFIG_DIR = prevCfg;
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR;
    else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
    if (prevSkills === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;
    else process.env.SUNSHINEX_USER_SKILLS_DIR = prevSkills;
    if (prevSunx === undefined) delete process.env.SUNSHINEX_SUNX_DIR;
    else process.env.SUNSHINEX_SUNX_DIR = prevSunx;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(proj, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
}

test('host-local 白名单面放行：skills/** 与 tmp/**（规格文件/插件草稿）', async () => {
  await withHostLocal(async ({ chain, cfg }) => {
    for (const rel of ['skills/x/SKILL.md', 'tmp/spec.json', 'tmp/plugin-draft-1/server.js']) {
      const target = path.join(cfg, rel);
      const d = await chain.evaluateAsync('Write', { path: target, content: 'x', host: 'local' });
      assert.equal(d.allowed, true, `${rel} 应放行：${d.allowed ? '' : d.reason}`);
      if (d.allowed) assert.equal(d.safePath, realOf(target), `${rel} safePath 应为归一真实路径`);
    }
  });
});

test('host-local 硬边界拒：settings.json/mcp.json/plugins/serve-token/项目 settings/.git/数据域', async () => {
  await withHostLocal(async ({ chain, cfg, dataDir, proj }) => {
    const cases: Array<{ target: string; reasonPart: string; label: string }> = [
      { target: path.join(cfg, 'settings.json'), reasonPart: 'settings.json is protected', label: '全局 settings.json' },
      { target: path.join(cfg, 'mcp.json'), reasonPart: 'write-fenced', label: '全局 mcp.json' },
      { target: path.join(cfg, 'plugins', 'x', 'plugin.json'), reasonPart: 'write-fenced', label: '全局 plugins' },
      { target: path.join(cfg, 'serve-token'), reasonPart: 'write-fenced', label: '全局 serve-token' },
      { target: path.join(proj, '.sunshinex', 'settings.json'), reasonPart: 'settings.json is protected', label: '本机项目 settings.json' },
      { target: path.join(proj, '.git', 'config'), reasonPart: '.git is protected', label: '.git 内部' },
      { target: path.join(dataDir, 'sessions', 'x.jsonl'), reasonPart: 'data directory is read-only', label: '会话数据域' },
    ];
    for (const c of cases) {
      const d = await chain.evaluateAsync('Write', { path: c.target, content: 'x', host: 'local' });
      assert.equal(d.allowed, false, `${c.label} 应拒绝`);
      assert.ok(!d.allowed && d.ask === undefined, `${c.label} 硬边界不得审批化`);
      assert.ok(!d.allowed && d.reason.includes(c.reasonPart), `${c.label} 拒绝文案应含 ${c.reasonPart}：${!d.allowed ? d.reason : ''}`);
    }
  });
});

test('host-local 域外档位：acceptEdits ask 带 askDir/safePath；full-access 放行且硬边界不放宽；read-only 拒', async () => {
  await withHostLocal(async ({ chain, outside }) => {
    const target = path.join(outside, 'a.txt');
    const d = await chain.evaluateAsync('Write', { path: target, content: 'x', host: 'local' });
    assert.equal(d.allowed, false, 'acceptEdits 域外写应进入审批而非直放');
    if (!d.allowed) {
      assert.equal(d.ask, true, 'acceptEdits 域外写应标记 ask');
      assert.equal(d.askDir, realOf(outside), 'askDir 应为真实目录');
      assert.equal(d.safePath, realOf(target), 'safePath 应为归一真实路径');
      assert.ok(d.reason.includes('requires approval'), `拒绝文案应表明需审批：${d.reason}`);
    }
  }, 'acceptEdits');

  await withHostLocal(async ({ chain, cfg, dataDir, outside }) => {
    const target = path.join(outside, 'a.txt');
    const d = await chain.evaluateAsync('Write', { path: target, content: 'x', host: 'local' });
    assert.equal(d.allowed, true, `full-access 域外写应放行：${d.allowed ? '' : d.reason}`);
    if (d.allowed) assert.equal(d.safePath, realOf(target));
    // full-access 不放宽硬边界
    const settings = await chain.evaluateAsync('Write', { path: path.join(cfg, 'settings.json'), content: 'x', host: 'local' });
    assert.equal(settings.allowed, false, 'full-access 下 settings.json 仍拒');
    const mcp = await chain.evaluateAsync('Write', { path: path.join(cfg, 'mcp.json'), content: 'x', host: 'local' });
    assert.equal(mcp.allowed, false, 'full-access 下白名单外应用档仍拒');
    const data = await chain.evaluateAsync('Write', { path: path.join(dataDir, 'sessions', 'x.jsonl'), content: 'x', host: 'local' });
    assert.equal(data.allowed, false, 'full-access 下数据域仍拒');
  }, 'full-access');

  await withHostLocal(async ({ chain, outside }) => {
    const target = path.join(outside, 'a.txt');
    const d = await chain.evaluateAsync('Write', { path: target, content: 'x', host: 'local' });
    assert.equal(d.allowed, false, 'read-only 域外写应拒');
    if (!d.allowed) assert.equal(d.reason, READONLY_DENY, 'read-only 拒绝文案走单点常量');
  }, 'read-only');
});

test('host-local 相对路径拒绝（reason 含 absolute，不审批化）', async () => {
  await withHostLocal(async ({ chain }) => {
    for (const rel of ['a.txt', path.join('rel', 'a.txt'), '']) {
      const d = await chain.evaluateAsync('Write', { path: rel, content: 'x', host: 'local' });
      assert.equal(d.allowed, false, `相对/空路径应拒：${JSON.stringify(rel)}`);
      assert.ok(!d.allowed && d.ask === undefined, '形态拒绝不审批化');
      assert.ok(!d.allowed && d.reason.includes('absolute'), `拒绝文案应含 absolute：${!d.allowed ? d.reason : ''}`);
    }
  });
});

test('host-local read-only 前置闸门：白名单/用户 allow/本机信任目录/本机会话目录/域外/硬边界一律 READONLY_DENY', async () => {
  const trusted = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-hl-ro-trusted-'));
  try {
    await withHostLocal(async ({ chain, guard, cfg, outside }) => {
      guard.allowSessionDir(realOf(outside), 'local');
      chain.setPermissions({ allow: ['Write(**/allow.txt)'], deny: [], additionalDirs: [], additionalHosts: [] });
      chain.setAdditionalDirs([trusted]);
      const targets: Array<{ target: string; label: string }> = [
        { target: path.join(cfg, 'skills', 'x', 'SKILL.md'), label: '白名单 skills/**' },
        { target: path.join(cfg, 'tmp', 'spec.json'), label: '白名单 tmp/**' },
        { target: path.join(cfg, 'AGENTS.md'), label: '白名单 AGENTS.md' },
        { target: path.join(outside, 'allow.txt'), label: '用户 allow 规则' },
        { target: path.join(trusted, 'f.txt'), label: 'additionalDirs 本机信任目录' },
        { target: path.join(outside, 'session.txt'), label: '本机会话放行目录' },
        { target: path.join(outside, 'a.txt'), label: '域外路径' },
        { target: path.join(cfg, 'settings.json'), label: '硬边界 settings.json' },
      ];
      for (const t of targets) {
        const d = await chain.evaluateAsync('Write', { path: t.target, content: 'x', host: 'local' });
        assert.equal(d.allowed, false, `${t.label} read-only 下应拒`);
        assert.ok(!d.allowed && d.ask === undefined, `${t.label} read-only 拒绝不审批化`);
        assert.ok(!d.allowed && d.reason === READONLY_DENY, `${t.label} 拒绝文案应为 READONLY_DENY：${!d.allowed ? d.reason : ''}`);
      }
    }, 'read-only');
  } finally {
    fs.rmSync(trusted, { recursive: true, force: true });
  }
});

test('host-local 用户规则：allow 放宽非硬边界域外，deny 优先，allow 不可放宽硬边界', async () => {
  await withHostLocal(async ({ chain, cfg, dataDir, proj, outside }) => {
    const basePosix = realOf(outside).split(path.sep).join('/');
    chain.setPermissions({
      allow: [
        `Write(${basePosix}/**)`,
        'Write(**/allow.txt)',
        'Write(other.txt)',
        'Write(**/settings.json)',
        'Write(**/mcp.json)',
        'Write(**/.git/**)',
        'Write(**/sessions/**)',
      ],
      deny: ['Write(**/denied.txt)'],
      additionalDirs: [],
      additionalHosts: [],
    });
    // 前斜杠绝对模式放宽域外
    const relaxed = path.join(outside, 'relaxed', 'file.txt');
    const d1 = await chain.evaluateAsync('Write', { path: relaxed, content: 'x', host: 'local' });
    assert.equal(d1.allowed, true, `allow 绝对前斜杠模式应放宽：${d1.allowed ? '' : d1.reason}`);
    if (d1.allowed) assert.equal(d1.safePath, realOf(relaxed));
    // `**/name` 命中无前导斜杠 specifier
    const allowFile = path.join(outside, 'glob', 'allow.txt');
    const d2 = await chain.evaluateAsync('Write', { path: allowFile, content: 'x', host: 'local' });
    assert.equal(d2.allowed, true, `**/allow.txt 应命中：${d2.allowed ? '' : d2.reason}`);
    // 无 `/` 模式命中 basename specifier
    const bareName = path.join(outside, 'sub', 'other.txt');
    const d3 = await chain.evaluateAsync('Write', { path: bareName, content: 'x', host: 'local' });
    assert.equal(d3.allowed, true, `basename 规则 other.txt 应命中：${d3.allowed ? '' : d3.reason}`);
    // deny 优先于 allow（覆盖同一目录）
    const deniedFile = path.join(outside, 'glob', 'denied.txt');
    const d4 = await chain.evaluateAsync('Write', { path: deniedFile, content: 'x', host: 'local' });
    assert.equal(d4.allowed, false, 'deny 规则应先于 allow 拒绝');
    assert.ok(!d4.allowed && d4.reason.includes('denied by user permissions rule'));
    // allow 不能放宽硬边界（下列 allow 规则本身命中目标路径，拒绝即证明硬边界先于用户规则）
    const guarded: Array<{ target: string; reasonPart: string; label: string }> = [
      { target: path.join(cfg, 'settings.json'), reasonPart: 'settings.json is protected', label: 'settings.json' },
      { target: path.join(cfg, 'mcp.json'), reasonPart: 'write-fenced', label: '~/.sunshinex 白名单外应用档' },
      { target: path.join(proj, '.git', 'config'), reasonPart: '.git is protected', label: '.git' },
      { target: path.join(dataDir, 'sessions', 'x.jsonl'), reasonPart: 'data directory is read-only', label: '数据域' },
    ];
    for (const g of guarded) {
      const d = await chain.evaluateAsync('Write', { path: g.target, content: 'x', host: 'local' });
      assert.equal(d.allowed, false, `allow 不可放宽 ${g.label} 硬边界`);
      assert.ok(!d.allowed && d.reason.includes(g.reasonPart), `${g.label} 拒绝文案应含 ${g.reasonPart}：${!d.allowed ? d.reason : ''}`);
    }
  });
});

test('host-local 缺失盘符锚点安全拒绝（Windows 无存在锚点不挂死）', async () => {
  if (process.platform !== 'win32') return;
  const missingRoot = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(90 - i)}:\\`).find((root) => !fs.existsSync(root));
  assert.ok(missingRoot !== undefined, '应存在至少一个缺失盘符');
  await withHostLocal(async ({ chain }) => {
    const target = path.join(missingRoot, 'sx-hl-no-such-dir', 'x.txt');
    const d = await chain.evaluateAsync('Write', { path: target, content: 'x', host: 'local' });
    assert.equal(d.allowed, false, '缺失盘符路径应安全拒绝');
    assert.ok(!d.allowed && d.ask === undefined, '锚点失败不审批化');
    assert.ok(!d.allowed && d.reason.includes('path boundary check failed'), `拒绝文案应可辨识：${!d.allowed ? d.reason : ''}`);
  });
});

test('host-local ~/.sunshinex 非白名单文件恒拒（tmp 外与 tmp 前缀混淆）', async () => {
  await withHostLocal(async ({ chain, cfg }) => {
    for (const target of [path.join(cfg, 'other.json'), path.join(cfg, 'tmpx', 'a.json')]) {
      const d = await chain.evaluateAsync('Write', { path: target, content: 'x', host: 'local' });
      assert.equal(d.allowed, false, `${target} 应恒拒`);
      assert.ok(!d.allowed && d.ask === undefined, '白名单外恒拒不得审批化');
      assert.ok(!d.allowed && d.reason.includes('write-fenced'), `拒绝文案应含 write-fenced：${!d.allowed ? d.reason : ''}`);
      assert.ok(!d.allowed && d.reason.includes('tmp/**'), `fence 文案应列出 tmp/**：${!d.allowed ? d.reason : ''}`);
    }
  });
});

test('host-local additionalDirs 本机信任目录放行', async () => {
  const trusted = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-hl-trusted-'));
  try {
    await withHostLocal(async ({ chain }) => {
      chain.setAdditionalDirs([trusted]);
      const target = path.join(trusted, 'f.txt');
      const d = await chain.evaluateAsync('Write', { path: target, content: 'x', host: 'local' });
      assert.equal(d.allowed, true, `本机信任目录应放行：${d.allowed ? '' : d.reason}`);
      if (d.allowed) assert.equal(d.safePath, realOf(target));
    });
  } finally {
    fs.rmSync(trusted, { recursive: true, force: true });
  }
});

test('host-local 写审批 ask 带 host=local；always 仅登记本机目录不跨 host', async () => {
  await withHostLocal(async ({ chain, guard, outside }) => {
    const seen: Array<{ kind: string; subject: string; host?: string }> = [];
    guard.setAsker(async (req) => {
      seen.push({ kind: req.kind, subject: req.subject, host: req.host });
      return 'always';
    });
    const d1 = await chain.evaluateAsync('Write', { path: path.join(outside, 'a.txt'), content: 'x', host: 'local' });
    assert.equal(d1.allowed, true);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.host, 'local');
    assert.equal(seen[0]?.kind, 'write');
    assert.equal(seen[0]?.subject, path.join(outside, 'a.txt'));
    const d2 = await chain.evaluateAsync('Write', { path: path.join(outside, 'b.txt'), content: 'y', host: 'local' });
    assert.equal(d2.allowed, true);
    assert.equal(seen.length, 1, '同目录本机 always 后再写不应再问');
    assert.equal(guard.sessionDirAllowed(realOf(path.join(outside, 'b.txt')), 'local'), true);
    assert.equal(guard.sessionDirAllowed(realOf(path.join(outside, 'b.txt'))), false, '本机 always 不登记缺省集合');
    assert.deepEqual(guard.sessionDirList(), [], '本机登记不进会话目录清单（landlock 根）');
    const before = seen.length;
    const remote = await chain.evaluateAsync('Write', { path: '/etc/probe.txt', content: 'x' });
    assert.equal(seen.length, before + 1, '非 host 写走远端判定，不被本机 always 豁免');
    assert.equal(seen[before]?.host, undefined);
    assert.equal(remote.allowed, true, 'asker 返回 always 后远端写放行');
  });
});
