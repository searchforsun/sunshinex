import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { countLocatedSkills, installPlugin, installSkillsFromDir, locateSkillDirs, hasSkillFile, readManifestId, removePlugin, resolvePluginName } from './skills-install';
import { setPluginEnabled } from '../../catalog/plugins';
import { listSkills } from '../../catalog/skills';
import { loadSkills } from '../../harness/skills';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

function runSkillsCli(home: string, args: string[], extra: Record<string, string> = {}) {
  return spawnSync(process.execPath, [CLI, 'skills', ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'),
      SUNSHINEX_DATA_DIR: path.join(home, 'data'),
      SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'),
      SUNSHINEX_GLOBAL_AGENTS: home,
      SUNSHINEX_LANGUAGE: 'en',
      SUNSHINEX_CLI_SHIM: 'off',
      ...extra,
    },
  });
}

/** 离线单测只覆盖纯函数面（目录定位 + 拷贝安装）；git 克隆与 CLI 出入口由 pnpm selfcheck 与探针覆盖 */

function makeSource(): string {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skills-src-'));
  fs.mkdirSync(path.join(src, 'skills', 'alpha'), { recursive: true });
  fs.mkdirSync(path.join(src, 'skills', 'not-a-skill'), { recursive: true });
  fs.mkdirSync(path.join(src, 'skills', 'bad id'), { recursive: true });
  fs.writeFileSync(path.join(src, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: demo\nversion: 0.1.0\n---\nbody\n');
  fs.writeFileSync(path.join(src, 'skills', 'not-a-skill', 'README.md'), 'no skill file\n');
  fs.writeFileSync(path.join(src, 'skills', 'bad id', 'SKILL.md'), '---\nname: x\ndescription: x\nversion: 0.1.0\n---\nx\n');
  return src;
}

test('locateSkillDirs：skills/ 候选目录命中优先于整仓平铺判定', () => {
  const src = makeSource();
  try {
    const r = locateSkillDirs(src);
    assert.equal(r.layout, 'candidate');
    assert.deepEqual(r.dirs, [path.join(src, 'skills')]);
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
  }
});

test('locateSkillDirs：无候选目录且根下直接含 {id}/SKILL.md 时整仓即技能集', () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skills-flat-'));
  try {
    fs.mkdirSync(path.join(src, 'solo'));
    fs.writeFileSync(path.join(src, 'solo', 'SKILL.md'), '---\nname: solo\ndescription: s\nversion: 0.1.0\n---\nb\n');
    const r = locateSkillDirs(src);
    assert.equal(r.layout, 'flat-root');
    assert.deepEqual(r.dirs, [src]);
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
  }
});

test('locateSkillDirs：空仓返回空清单（调用方报错不静默）', () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skills-empty-'));
  try {
    const r = locateSkillDirs(src);
    assert.deepEqual(r.dirs, []);
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
  }
});

test('installSkillsFromDir：只拷贝合法技能目录，非法 id 与无技能文件目录跳过', () => {
  const src = makeSource();
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skills-dst-'));
  try {
    const r = installSkillsFromDir(path.join(src, 'skills'), target, false);
    assert.deepEqual(r.installed.sort(), ['alpha']);
    assert.equal(fs.existsSync(path.join(target, 'alpha', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(target, 'not-a-skill')), false);
    assert.equal(fs.existsSync(path.join(target, 'bad id')), false);
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
  }
});

test('installSkillsFromDir：已存在缺省跳过，--force 覆盖', () => {
  const src = makeSource();
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skills-dst-'));
  try {
    installSkillsFromDir(path.join(src, 'skills'), target, false);
    fs.writeFileSync(path.join(src, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: v2\nversion: 0.2.0\n---\nnew\n');
    const skip = installSkillsFromDir(path.join(src, 'skills'), target, false);
    assert.deepEqual(skip.installed, []);
    assert.deepEqual(skip.skipped, ['alpha']);
    assert.equal(fs.readFileSync(path.join(target, 'alpha', 'SKILL.md'), 'utf8').includes('0.1.0'), true, '跳过时旧内容保留');
    const force = installSkillsFromDir(path.join(src, 'skills'), target, true);
    assert.deepEqual(force.installed, ['alpha']);
    assert.equal(fs.readFileSync(path.join(target, 'alpha', 'SKILL.md'), 'utf8').includes('0.2.0'), true, 'force 后内容更新');
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
  }
});

test('hasSkillFile：SKILL.md 优先、skill.md 兜底、皆缺为 false', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skills-has-'));
  try {
    assert.equal(hasSkillFile(dir), false);
    fs.writeFileSync(path.join(dir, 'skill.md'), 'x\n');
    assert.equal(hasSkillFile(dir), true);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), 'x\n');
    assert.equal(hasSkillFile(dir), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── B-P2 插件安装（spec 2026-12-14-dynamic-prompt-slots §9.3）：插件/单体分流、命名解析、
// 装载链全链证据（装→停→删）、内置保留 id 锚

function makeMultiSource(): string {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-coll-src-'));
  fs.mkdirSync(path.join(src, 'skills', 'alpha'), { recursive: true });
  fs.mkdirSync(path.join(src, 'skills', 'beta'), { recursive: true });
  fs.writeFileSync(path.join(src, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: a\nversion: 1.0.0\n---\nA body\n');
  fs.writeFileSync(path.join(src, 'skills', 'beta', 'SKILL.md'), '---\nname: beta\ndescription: b\nversion: 1.0.0\n---\nB body\n');
  return src;
}

test('countLocatedSkills: candidate 多技能=2、单技能=1;flat-root 按根下技能目录计', () => {
  const multi = makeMultiSource();
  const solo = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-solo-src-'));
  fs.mkdirSync(path.join(solo, 'solo'));
  fs.writeFileSync(path.join(solo, 'solo', 'SKILL.md'), '---\nname: solo\n---\nb\n');
  try {
    const multiLoc = locateSkillDirs(multi);
    assert.equal(countLocatedSkills(multi, multiLoc.dirs, multiLoc.layout), 2);
    const soloLoc = locateSkillDirs(solo);
    assert.equal(countLocatedSkills(solo, soloLoc.dirs, soloLoc.layout), 1);
    assert.equal(flatLocLayout(solo), 'flat-root');
  } finally {
    fs.rmSync(multi, { recursive: true, force: true });
    fs.rmSync(solo, { recursive: true, force: true });
  }
});

function flatLocLayout(src: string): string {
  return locateSkillDirs(src).layout;
}

test('resolvePluginName: --as > manifest id > 来源名三级;非法字符与保留 id 抛错', () => {
  const srcRoot = path.join(os.tmpdir(), 'sunshinex-name-root');
  assert.equal(resolvePluginName('x', srcRoot, 'mid', 'as-name'), 'as-name');
  assert.equal(resolvePluginName('x', srcRoot, 'manifest-id', undefined), 'manifest-id');
  assert.equal(resolvePluginName('https://github.com/obj/repo.git', srcRoot, undefined, undefined), 'repo');
  assert.equal(resolvePluginName('obj/repo', srcRoot, undefined, undefined), 'repo');
  assert.equal(resolvePluginName('some/dir/name', path.join(os.tmpdir(), 'name'), undefined, undefined), 'name');
  assert.throws(() => resolvePluginName('x', srcRoot, undefined, 'bad name!'), /Invalid plugin id|--as/);
  assert.throws(() => resolvePluginName('x', srcRoot, undefined, 'Bad_Name'), /Invalid plugin id|--as/, '集名与技能/插件 id 同规范（kebab）');
  assert.throws(() => resolvePluginName('x', srcRoot, undefined, 'sunshinex'), /reserved|保留/);
  fs.rmSync(srcRoot, { recursive: true, force: true });
});

test('installPlugin: 无 manifest 多技能源规范化落 plugins/<名>/skills/ + 合成最小 plugin.json;--force 整目录替换;在座缺省抛错', () => {
  const src = makeMultiSource();
  const pluginsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-plugins-'));
  try {
    const r = installPlugin(src, pluginsDir, 'mycoll', false);
    assert.equal(r.dir, path.join(pluginsDir, 'mycoll'));
    assert.deepEqual(r.skills, ['alpha', 'beta']);
    assert.equal(fs.existsSync(path.join(pluginsDir, 'mycoll', 'skills', 'alpha', 'SKILL.md')), true);
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginsDir, 'mycoll', 'plugin.json'), 'utf8')) as { manifestVersion: number; id: string; skills: string[]; defaultEnabled: boolean };
    assert.equal(manifest.manifestVersion, 1);
    assert.equal(manifest.id, 'mycoll');
    assert.deepEqual(manifest.skills, ['skills']);
    assert.equal(manifest.defaultEnabled, true);
    assert.throws(() => installPlugin(src, pluginsDir, 'mycoll', false), /already installed|--force/);
    const r2 = installPlugin(src, pluginsDir, 'mycoll', true);
    assert.deepEqual(r2.skills, ['alpha', 'beta']);
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
    fs.rmSync(pluginsDir, { recursive: true, force: true });
  }
});

test('installPlugin: 带 plugin.json 源原样整拷(名=manifest id);readManifestId 宽容', () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-plug-src-'));
  const pluginsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-plugins-'));
  try {
    fs.writeFileSync(path.join(src, 'plugin.json'), JSON.stringify({ manifestVersion: 1, id: 'real-id', name: 'Real', skills: ['sk'] }), 'utf8');
    fs.mkdirSync(path.join(src, 'sk', 'one'), { recursive: true });
    fs.writeFileSync(path.join(src, 'sk', 'one', 'SKILL.md'), '---\nname: one\n---\nbody\n');
    assert.equal(readManifestId(src), 'real-id');
    assert.equal(readManifestId(path.join(src, 'sk')), undefined);
    const name = resolvePluginName('x', src, readManifestId(src), undefined);
    assert.equal(name, 'real-id');
    const r = installPlugin(src, pluginsDir, name, false);
    assert.equal(r.dir, path.join(pluginsDir, 'real-id'));
    assert.equal(fs.existsSync(path.join(pluginsDir, 'real-id', 'plugin.json')), true, 'verbatim:manifest 原样保留');
    assert.deepEqual(r.skills, ['one']);
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
    fs.rmSync(pluginsDir, { recursive: true, force: true });
  }
});

test('removePlugin: 内置拒删/缺档报错/manifest id 不匹配拒删/归属确认后删净', () => {
  const pluginsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-rm-'));
  const src = makeMultiSource();
  try {
    assert.throws(() => removePlugin(pluginsDir, 'sunshinex'), /built-in|不可删除/);
    assert.throws(() => removePlugin(pluginsDir, 'nope'), /not installed|未安装/);
    const r = installPlugin(src, pluginsDir, 'mycoll', false);
    fs.writeFileSync(path.join(r.dir, 'plugin.json'), JSON.stringify({ manifestVersion: 1, id: 'other', skills: ['skills'] }), 'utf8');
    assert.throws(() => removePlugin(pluginsDir, 'mycoll'), /does not match|不一致/);
    const r2 = installPlugin(src, pluginsDir, 'mycoll', true);
    removePlugin(pluginsDir, 'mycoll');
    assert.equal(fs.existsSync(r2.dir), false);
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
    fs.rmSync(pluginsDir, { recursive: true, force: true });
  }
});

test('B-P2 全链证据(装→停→删):插件装后 loadSkills 见插件 id 前缀全名;插件停用后 loadSkills 剔除而 listSkills 只读展示 pluginEnabled:false;删除后归零', () => {
  const src = makeMultiSource();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-chain-home-'));
  const proj = path.join(home, 'proj');
  fs.mkdirSync(proj, { recursive: true });
  const prevHome = process.env.HOME;
  process.env.HOME = home;
  try {
    const r = installPlugin(src, path.join(home, '.sunshinex', 'plugins'), 'mycoll', false);
    const ids = loadSkills(proj).map((s) => s.id);
    assert.ok(ids.includes('mycoll:alpha') && ids.includes('mycoll:beta'), '装:插件 id 前缀全名进装载链');
    const rows = listSkills(proj).entries.filter((e) => e.id.startsWith('mycoll:'));
    assert.equal(rows.length, 2);
    assert.ok(rows.every((e) => e.pluginEnabled === true), '启用态列=启用');
    setPluginEnabled(null, 'global', 'mycoll', false);
    assert.ok(!loadSkills(proj).some((s) => s.id.startsWith('mycoll:')), '停:装载链剔除');
    const offRows = listSkills(proj).entries.filter((e) => e.id.startsWith('mycoll:'));
    assert.equal(offRows.length, 2);
    assert.ok(offRows.every((e) => e.pluginEnabled === false), '停:只读展示行 pluginEnabled=false');
    removePlugin(path.join(home, '.sunshinex', 'plugins'), 'mycoll');
    assert.equal(fs.existsSync(r.dir), false);
    assert.equal(listSkills(proj).entries.filter((e) => e.id.startsWith('mycoll:')).length, 0, '删:清单归零');
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('skills remove <plugin-id> 经 CLI 分发可删用户插件', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skillsrm-'));
  try {
    const dir = path.join(home, '.sunshinex', 'plugins', 'demo-pack');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ manifestVersion: 1, id: 'demo-pack', name: 'Demo', version: '0.0.1', description: 'Demo' }));
    const env = {
      ...process.env,
      HOME: home,
      SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'),
      SUNSHINEX_DATA_DIR: path.join(home, 'data'),
      SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'),
      SUNSHINEX_GLOBAL_AGENTS: home,
      SUNSHINEX_LANGUAGE: 'en',
      SUNSHINEX_CLI_SHIM: 'off',
    };
    const r = spawnSync(process.execPath, [CLI, 'skills', 'remove', 'demo-pack'], { cwd: home, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(dir), false, '用户插件目录应被删除');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('skills install --json：单体/插件成功信封、失败英文信封与退出码、零人类 stdout 混入；remove --json 同口径', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skillsjson-'));
  const srcSingle = fs.mkdtempSync(path.join(os.tmpdir(), 'skillsjson-single-'));
  const srcMulti = fs.mkdtempSync(path.join(os.tmpdir(), 'skillsjson-multi-'));
  try {
    // 单体源（skills/ 下仅一个技能）
    fs.mkdirSync(path.join(srcSingle, 'skills', 'solo'), { recursive: true });
    fs.writeFileSync(path.join(srcSingle, 'skills', 'solo', 'SKILL.md'), '---\nname: solo\ndescription: s\nversion: 0.1.0\n---\nb\n');
    // 多技能源 → 插件模式
    for (const id of ['alpha', 'beta']) {
      fs.mkdirSync(path.join(srcMulti, 'skills', id), { recursive: true });
      fs.writeFileSync(path.join(srcMulti, 'skills', id, 'SKILL.md'), `---\nname: ${id}\ndescription: d\nversion: 0.1.0\n---\nb\n`);
    }

    const single = runSkillsCli(home, ['install', srcSingle, '--json']);
    assert.equal(single.status, 0, single.stderr);
    assert.equal(single.stderr, '');
    assert.deepEqual(JSON.parse(single.stdout), {
      ok: true,
      mode: 'skills',
      layout: 'candidate',
      targetDir: path.join(home, 'skills'),
      installed: ['solo'],
      skipped: [],
    });
    assert.ok(fs.existsSync(path.join(home, 'skills', 'solo', 'SKILL.md')));

    const plugin = runSkillsCli(home, ['install', srcMulti, '--as', 'demo-pack', '--json']);
    assert.equal(plugin.status, 0, plugin.stderr);
    assert.equal(plugin.stderr, '');
    const pj = JSON.parse(plugin.stdout) as { ok: boolean; mode: string; id: string; targetDir: string; skills: string[] };
    assert.equal(pj.ok, true);
    assert.equal(pj.mode, 'plugin');
    assert.equal(pj.id, 'demo-pack');
    assert.deepEqual(pj.skills, ['alpha', 'beta']);
    assert.ok(fs.existsSync(path.join(home, '.sunshinex', 'plugins', 'demo-pack', 'plugin.json')));

    // 冲突（已安装无 --force）→ CONFLICT 英文信封，即使 --language=zh
    const conflict = runSkillsCli(home, ['install', srcMulti, '--as', 'demo-pack', '--json'], { SUNSHINEX_LANGUAGE: 'zh' });
    assert.equal(conflict.status, 1);
    assert.equal(conflict.stderr, '');
    const cj = JSON.parse(conflict.stdout) as { ok: boolean; code: string; error: string };
    assert.equal(cj.ok, false);
    assert.equal(cj.code, 'CONFLICT');
    assert.match(cj.error, /^Plugin already installed:/);
    assert.equal(/[\u4e00-\u9fff]/.test(cj.error), false, 'JSON error 必须英文');
    // --force 覆盖成功
    const forced = runSkillsCli(home, ['install', srcMulti, '--as', 'demo-pack', '--force', '--json']);
    assert.equal(forced.status, 0, forced.stderr);
    assert.equal(JSON.parse(forced.stdout).ok, true);

    // 缺来源 / 不存在目录 → 英文错误信封 + exit 1
    const missing = runSkillsCli(home, ['install', '--json'], { SUNSHINEX_LANGUAGE: 'zh' });
    assert.equal(missing.status, 1);
    assert.equal(missing.stderr, '');
    const mj = JSON.parse(missing.stdout) as { ok: boolean; code: string; error: string };
    assert.equal(mj.ok, false);
    assert.equal(mj.code, 'INVALID_ARG');
    assert.match(mj.error, /Missing install source/);
    const notFound = runSkillsCli(home, ['install', path.join(home, 'no-such-dir'), '--json']);
    assert.equal(notFound.status, 1);
    assert.deepEqual(
      { ok: JSON.parse(notFound.stdout).ok, code: JSON.parse(notFound.stdout).code },
      { ok: false, code: 'NOT_FOUND' },
    );

    // skills remove --json：成功信封与 NOT_FOUND 英文信封
    const rm = runSkillsCli(home, ['remove', 'demo-pack', '--json']);
    assert.equal(rm.status, 0, rm.stderr);
    assert.deepEqual(JSON.parse(rm.stdout), { ok: true, id: 'demo-pack' });
    assert.equal(fs.existsSync(path.join(home, '.sunshinex', 'plugins', 'demo-pack')), false);
    const rmAgain = runSkillsCli(home, ['remove', 'demo-pack', '--json']);
    assert.equal(rmAgain.status, 1);
    assert.equal(rmAgain.stderr, '');
    const rj = JSON.parse(rmAgain.stdout) as { ok: boolean; code: string; error: string };
    assert.equal(rj.ok, false);
    assert.equal(rj.code, 'NOT_FOUND');
    assert.match(rj.error, /Plugin not installed/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(srcSingle, { recursive: true, force: true });
    fs.rmSync(srcMulti, { recursive: true, force: true });
  }
});
