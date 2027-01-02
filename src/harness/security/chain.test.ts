import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SafetyChain } from './chain';
import { SecurityGuard } from './guard';
import { PolicyEngine } from './policy';
import { ProcessSandbox } from './sandbox';
import { configureLandlockLoader, resetLandlockProbe } from './landlock';
import { configureSeatbeltExists, resetSeatbeltProbe } from './seatbelt';
import { DEFAULT_ALLOWED_HOSTS, LOOPBACK_HOSTS } from './net-rules';
import { isWithin } from '../../paths';

/** 平台能力探测：Windows 建 symlink 需管理员或开发者模式，无权限时测试跳过（断言目标与平台无关） */
export function canSymlink(): boolean {
  if (process.platform !== 'win32') return true;
  const probeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-probe-'));
  try {
    fs.symlinkSync(probeRoot, path.join(probeRoot, 'probe'));
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(probeRoot, { recursive: true, force: true });
  }
}

function chain(root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-chain-')), mode: 'acceptEdits' | 'full-access' = 'acceptEdits'): SafetyChain {
  return new SafetyChain(new SecurityGuard(new PolicyEngine(), mode), new ProcessSandbox(), root);
}

test('SafetyChain.evaluate 经 guard 拦截危险命令', () => {
  const p = new PolicyEngine();
  p.add('deny', 'Bash(rm *)');
  const c = chain(process.cwd());
  const d = c.evaluate('Bash', { command: 'rm -rf /' });
  assert.equal(d.allowed, false);
});

test('SafetyChain.run 经沙箱执行 echo', async () => {
  const r = await chain(process.cwd()).run('echo hi');
  assert.equal(r.ok, true);
  if (r.ok) assert.match(r.value.stdout, /hi/);
});

test('evaluate 对 Read 越界相对路径放行（spec 5.1 读分支 D1：域外缺省全放）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-boundary-'));
  const d = chain(root).evaluate('Read', { path: '../outside.txt' });
  assert.equal(d.allowed, true);
});

test('evaluate 对绝对路径越出 root 的 Write 按 full-access 放行（spec 5.1 写分支 D2：root 外写审批化，full-access=放行）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-boundary-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-outside-'));
  const d = chain(root, 'full-access').evaluate('Write', { path: path.join(outside, 'x.txt') });
  assert.equal(d.allowed, true);
  if (d.allowed) assert.equal(d.safePath, path.join(outside, 'x.txt'));
});

test('evaluate 界内路径 allow 并返回绝对 safePath', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-boundary-'));
  const d = chain(root, 'full-access').evaluate('Write', { path: 'sub/a.txt' });
  assert.equal(d.allowed, true);
  if (d.allowed) assert.equal(d.safePath, path.join(root, 'sub', 'a.txt'));
});

test('Glob 与 Bash 不做路径校验且无 safePath', () => {
  const c = chain(process.cwd());
  const g = c.evaluate('Glob', { pattern: '**/*' });
  assert.equal(g.allowed, true);
  if (g.allowed) assert.equal(g.safePath, undefined);
  const b = c.evaluate('Bash', { command: 'echo hi' });
  assert.equal(b.allowed, true);
  if (b.allowed) assert.equal(b.safePath, undefined);
});

test('maskResult 按模式集脱敏 stdout 与 stderr', () => {
  const r = chain(process.cwd()).maskResult('Read', {
    exitCode: 0,
    stdout: ['key sk-abc12345678901234567890', 'Authorization: Bearer abcdefgh12345678', 'aws=AKIAIOSFODNN7EXAMPLE', 'password=hunter2', '"apiKey": "xyz123"'].join('\n'),
    stderr: '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
    timedOut: false,
  });
  assert.ok(!r.stdout.includes('sk-abc12345678901234567890'));
  assert.ok(!r.stdout.includes('Bearer abcdefgh12345678'));
  assert.ok(!r.stdout.includes('AKIAIOSFODNN7EXAMPLE'));
  assert.ok(!r.stdout.includes('hunter2'));
  assert.ok(!r.stdout.includes('"apiKey": "xyz123"'));
  assert.equal(r.stderr, '***');
});

test('maskResult 无命中原样返回', () => {
  const r = chain(process.cwd()).maskResult('Read', { exitCode: 0, stdout: 'plain output 123', stderr: '', timedOut: false });
  assert.equal(r.stdout, 'plain output 123');
});

test('evaluate 对 root 内符号链接指向 root 外目标的 Read 放行（D1 读分支：域外缺省全放）', { skip: !canSymlink() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-out-'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOPSECRET');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
  const d = chain(root).evaluate('Read', { path: 'link.txt' });
  assert.equal(d.allowed, true);
  if (d.allowed) assert.match(d.safePath ?? '', /secret\.txt/);
});

test('evaluate 对符号链接父目录下的 Write 放行（acceptEdits=ask 且 askDir 记链接目标目录）', { skip: !canSymlink() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-out-'));
  fs.symlinkSync(outside, path.join(root, 'escdir'));
  const d = chain(root, 'full-access').evaluate('Write', { path: 'escdir/x.txt', content: 'pwn' });
  assert.equal(d.allowed, true);
  const acceptEdits = chain(root, 'acceptEdits').evaluate('Write', { path: 'escdir/x.txt', content: 'pwn' });
  assert.ok(!acceptEdits.allowed && acceptEdits.ask === true);
  if (!acceptEdits.allowed) assert.equal(acceptEdits.askDir, outside);
});

test('evaluate 对指向 root 内目标的符号链接路径放行（反向场景）', { skip: !canSymlink() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-out-'));
  fs.writeFileSync(path.join(root, 'in.txt'), 'x');
  fs.symlinkSync(path.join(root, 'in.txt'), path.join(outside, 'alias.txt'));
  const d = chain(root).evaluate('Read', { path: path.join(outside, 'alias.txt') });
  assert.equal(d.allowed, true);
});

test('evaluate 对多级新建路径的 Write 放行（逐级上溯回归）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-'));
  const d = chain(root, 'full-access').evaluate('Write', { path: 'a/b/c.txt', content: 'x' });
  assert.equal(d.allowed, true);
  if (d.allowed) assert.equal(d.safePath, path.join(root, 'a/b/c.txt'));
});

test('evaluate 以 rootReal 为基准：root 经符号链接传入时判界仍正确（safePath 归一；域外读按 D1 缺省全放）', { skip: !canSymlink() }, () => {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-root-'));
  const ws = path.join(outer, 'ws');
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, 'a.txt'), 'x');
  fs.symlinkSync(ws, path.join(outer, 'link'));
  const c = chain(path.join(outer, 'link'));
  const inside = c.evaluate('Read', { path: 'a.txt' });
  assert.equal(inside.allowed, true);
  // 判界基准锚 rootReal（符号链接目标真身）：safePath 为归一真实路径，而非链接面相对拼接
  if (inside.allowed) assert.equal(inside.safePath, path.join(ws, 'a.txt'));
  // D1 读分支：域外缺省全放（既有 deny 断言随行为变更二退役）；越界事实以归一 safePath 表达
  const escaped = c.evaluate('Read', { path: '../sibling.txt' });
  assert.equal(escaped.allowed, true);
  if (escaped.allowed) assert.ok(!isWithin(ws, String(escaped.safePath)), 'safePath 已逃出 rootReal 子树（域外读缺省全放）');
});

test('resolveSafe 判界异常按拒绝处理（spec 2.1 兜底条款）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sym-'));
  fs.writeFileSync(path.join(root, 'a.txt'), 'x');
  const fsRaw = require('fs') as { realpathSync: unknown };
  const orig = fsRaw.realpathSync;
  fsRaw.realpathSync = () => { throw new Error('EACCES: permission denied (simulated)'); };
  try {
    const d = chain(root).evaluate('Read', { path: 'a.txt' });
    assert.equal(d.allowed, false);
    if (!d.allowed) assert.match(d.reason, /path boundary check failed/);
  } finally {
    fsRaw.realpathSync = orig;
  }
});

// ═══════════ userConfigDir 白名单围栏（2026-11-21 channels spec §5.3 / Task 14；Task 17 扩容）═══════════
// 写族路径 ∈ ~/.sunshinex/：白名单七面（skills/**、agents/**、teams/**、prompts/**、
// sunx/<模板id>/sunx.md、tmp/**、AGENTS.md）放行，
// 其余恒拒——应用档（mcp.json/serve-token/schedules.json/plugins/gui）与三容器 data
// （projects/sunx/channels）只读；自 dataDir 子树交给记忆+技能两窄口；自 root/活动树豁免；
// 用户 allow 不可放宽。读族零影响。范式对齐 chain.settings-protect.test.ts：
// HOME 重定向隔离真实用户目录（env.ts homeDir 单点），SUNSHINEX_DATA_DIR 钉缺省 projects 形态。

interface FenceFixture { chain: SafetyChain; root: string; home: string; userCfg: string; dataDir: string }

function withFenceChain(fn: (f: FenceFixture) => void, mode: 'acceptEdits' | 'full-access' = 'acceptEdits'): void {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-chain-fence-home-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-chain-fence-root-'));
  const prevHome = process.env.HOME;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevLearned = process.env.SUNSHINEX_LEARNED_SKILLS;
  const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
  const prevSkills = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevSunx = process.env.SUNSHINEX_SUNX_DIR;
  process.env.HOME = home;
  delete process.env.SUNSHINEX_PROJECTS_DIR; // 缺省全局形态：数据目录落 ~/.sunshinex/projects/<slug>/data（钉掉机器级覆盖）
  delete process.env.SUNSHINEX_LEARNED_SKILLS; // 技能窄口总开关取缺省 on
  delete process.env.SUNSHINEX_USER_SKILLS_DIR; // 白名单 skills/sunx 两面随 config 单点带 env 覆盖派生——全量 runner 预载按文件钉槽（test-env.cjs），携变量即把面锚离 HOME 桩（围栏⑱⑲用例内自钉不受影响）
  delete process.env.SUNSHINEX_SUNX_DIR;
  const userCfg = path.join(home, '.sunshinex');
  fs.mkdirSync(userCfg, { recursive: true });
  const dataDir = path.join(userCfg, 'projects', 'p', 'data'); // 本工作区数据目录钉点（缺省布局形态，同 chain.settings-protect.test.ts）
  process.env.SUNSHINEX_DATA_DIR = dataDir;
  const c = new SafetyChain(new SecurityGuard(new PolicyEngine(), mode), new ProcessSandbox(), root);
  try {
    fn({ chain: c, root, home, userCfg, dataDir });
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR; else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevLearned === undefined) delete process.env.SUNSHINEX_LEARNED_SKILLS; else process.env.SUNSHINEX_LEARNED_SKILLS = prevLearned;
    if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR; else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
    if (prevSkills === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR; else process.env.SUNSHINEX_USER_SKILLS_DIR = prevSkills;
    if (prevSunx === undefined) delete process.env.SUNSHINEX_SUNX_DIR; else process.env.SUNSHINEX_SUNX_DIR = prevSunx;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** 恒拒断言单点：不许放行、不带 ask（硬底线非审批化）、文案带只读定性与路径 */
function assertHardDeny(d: ReturnType<SafetyChain['evaluate']>, target: string, label: string): void {
  assert.equal(d.allowed, false, `${label} 应恒拒：${d.allowed ? 'unexpected allow' : ''}`);
  assert.ok(!d.allowed && d.ask === undefined, `${label} 恒拒不得审批化（ask 不出现）：${!d.allowed && d.ask !== undefined ? 'unexpected ask' : ''}`);
  if (!d.allowed) {
    assert.match(d.reason, /read-only/, `${label} 拒绝文案应带只读定性：${d.reason}`);
    assert.ok(d.reason.includes(target), `${label} 拒绝文案应带路径：${d.reason}`);
  }
}

/** 窄口/白名单放行断言单点：acceptEdits 档下 allowed=true 即定论放行（写分支档位只会给 ask=拒形态，
 *  不可能给出 allowed=true——能放行只可能是硬底线区窄口/白名单短路，断言成立即证明判定位置正确） */
function assertGateAllow(d: ReturnType<SafetyChain['evaluate']>, target: string, label: string): void {
  assert.equal(d.allowed, true, `${label} 应定论放行（acceptEdits 档下放行只能是窄口/白名单短路）：${!d.allowed ? d.reason : ''}`);
  if (d.allowed) assert.equal(d.safePath, target, `${label} safePath 应为归一真实路径`);
}

test('围栏①：写其它项目 data 恒拒（三容器只读·projects）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'projects', 'other-ws', 'data', 'x.md');
    assertHardDeny(chain.evaluate('Write', { path: target }), target, '其它项目 data');
  });
});

test('围栏②：写 sunx 域 data 恒拒（三容器只读·sunx）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'sunx', 'j-1', 'data', 'memory', 'main.md');
    assertHardDeny(chain.evaluate('Write', { path: target }), target, 'sunx 域 data');
  });
});

test('围栏③：写 channels 域 data 恒拒（三容器只读·channels）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'channels', 'im-foo-bar', 'data', 'ledger.json');
    assertHardDeny(chain.evaluate('Write', { path: target }), target, 'channels 域 data');
  });
});

test('围栏④：应用档采样各拒（mcp.json/serve-token/schedules.json/plugins/gui）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const targets = [
      path.join(userCfg, 'mcp.json'),
      path.join(userCfg, 'serve-token'),
      path.join(userCfg, 'schedules.json'),
      path.join(userCfg, 'plugins', 'demo', 'plugin.js'),
      path.join(userCfg, 'gui', 'assets', 'app.js'),
    ];
    for (const target of targets) assertHardDeny(chain.evaluate('Write', { path: target }), target, `应用档 ${path.basename(target)}`);
  });
});

test('围栏⑤：写 ~/.sunshinex/skills/** 放行（白名单·acceptEdits 直放不 ask）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'skills', 'demo', 'SKILL.md');
    assertGateAllow(chain.evaluate('Write', { path: target }), target, '用户级技能根写');
  });
});

test('围栏⑥：写 ~/.sunshinex/agents/** 与 teams/**（team.md）放行（白名单）', () => {
  withFenceChain(({ chain, userCfg }) => {
    for (const target of [path.join(userCfg, 'agents', 'helper', 'AGENT.md'), path.join(userCfg, 'teams', 'support', 'team.md')]) {
      assertGateAllow(chain.evaluate('Write', { path: target }), target, `白名单 ${path.basename(path.dirname(target))}`);
    }
  });
});

test('围栏⑦：写 ~/.sunshinex/AGENTS.md 放行（白名单单档）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'AGENTS.md');
    assertGateAllow(chain.evaluate('Write', { path: target }), target, '用户级 AGENTS.md');
  });
});

test('围栏⑧：写自 <dataDir>/skills/** 与 <dataDir>/memory/** 放行（两窄口回归锚）', () => {
  withFenceChain(({ chain, dataDir }) => {
    for (const target of [path.join(dataDir, 'skills', 'learned-x', 'SKILL.md'), path.join(dataDir, 'memory', 'main.md')]) {
      assertGateAllow(chain.evaluate('Write', { path: target }), target, '本域窄口写');
    }
  });
});

test('围栏⑨：写自 <dataDir>/sessions/** 与 <dataDir>/teams/**（板面运行态）恒拒', () => {
  withFenceChain(({ chain, dataDir }) => {
    for (const target of [path.join(dataDir, 'sessions', 's-1', 'turns.jsonl'), path.join(dataDir, 'teams', 'j-1', 'board.md')]) {
      assertHardDeny(chain.evaluate('Write', { path: target }), target, `本域数据目录 ${path.basename(path.dirname(target))}`);
    }
  });
});

test('围栏⑩：root 落 dataDir 子树布局写自己 root 内文件放行（自 root 豁免不误伤）', () => {
  withFenceChain(({ dataDir }) => {
    const nestedRoot = path.join(dataDir, 'ws'); // root = dataDir 子目录（SUNSHINEX_DATA_DIR 重定向形态）
    fs.mkdirSync(nestedRoot, { recursive: true });
    const c = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'acceptEdits'), new ProcessSandbox(), nestedRoot);
    const inside = path.join(nestedRoot, 'a.txt');
    const d = c.evaluate('Write', { path: inside });
    assert.equal(d.allowed, true, `自 root 内写应放行（白名单豁免不误伤）：${d.allowed ? '' : d.reason}`);
    // 对照：同布局下 dataDir 内 root 外路径仍拒（豁免不放大写面）
    const outside = path.join(dataDir, 'outside-ws.txt');
    assertHardDeny(c.evaluate('Write', { path: outside }), outside, 'root 外 dataDir 残余');
  });
});

test('围栏⑪：用户 allow 一条 data 路径后仍拒（硬底线·allow 不可放宽白名单）', () => {
  withFenceChain(({ chain, userCfg }) => {
    chain.setPermissions({ deny: [], allow: ['Write(**/data/**)'], additionalDirs: [], additionalHosts: [] });
    const target = path.join(userCfg, 'projects', 'other-ws', 'data', 'x.md');
    const d = chain.evaluate('Write', { path: target });
    assert.equal(d.allowed, false, `allow 规则不得放宽白名单恒拒：${d.allowed ? 'unexpected allow' : d.reason}`);
    assert.ok(!d.allowed && d.reason.includes(target));
  });
});

test('围栏⑫：读族不受影响（settings.json/serve-token/三容器 data 读全放行）', () => {
  withFenceChain(({ chain, userCfg }) => {
    for (const target of [
      path.join(userCfg, 'settings.json'),
      path.join(userCfg, 'serve-token'),
      path.join(userCfg, 'projects', 'other-ws', 'data', 'x.md'),
    ]) {
      const d = chain.evaluate('Read', { path: target });
      assert.equal(d.allowed, true, `读族应放行 ${target}：${d.allowed ? '' : d.reason}`);
    }
    const g = chain.evaluate('Grep', { path: path.join(userCfg, 'sunx', 'j-1', 'data') });
    assert.equal(g.allowed, true, `Grep 域外读按 D1 缺省全放：${g.allowed ? '' : g.reason}`);
  });
});

// ═══════════ 白名单扩容（2026-12-14 dynamic-prompt-slots Task 17）═══════════
// 新增两面：prompts/**（提示词槽位覆写档）与 sunx/<模板id>/sunx.md（Sunx 章程模板窄口）。
// 模板窄口数据容器防漏：~/.sunshinex/sunx/<journalId>/data/** 是运行态只读域——journalId
// 走 sess_ 前缀且含下划线，kebab 正则自然排除；模板 id 形态=kebab + depth2 + 精确 basename。

test('围栏⑬：写 ~/.sunshinex/prompts/** 放行（白名单扩容·Task 17）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'prompts', 'x.md');
    assertGateAllow(chain.evaluate('Write', { path: target }), target, '用户级 prompts 写');
  });
});

test('围栏⑭：写 ~/.sunshinex/sunx/<模板id>/sunx.md 放行（sunx 模板窄口·kebab id·depth2）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'sunx', 'my-agent', 'sunx.md');
    assertGateAllow(chain.evaluate('Write', { path: target }), target, 'sunx 模板窄口写');
  });
});

test('围栏⑮：写 ~/.sunshinex/sunx/sess_abc/data/foo.md 恒拒（实例持久化域 data 只读·数据容器防漏）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'sunx', 'sess_abc', 'data', 'foo.md');
    assertHardDeny(chain.evaluate('Write', { path: target }), target, 'sunx 会话域 data');
  });
});

test('围栏⑯：写 ~/.sunshinex/sunx/sess_abc/sunx.md 恒拒（sess_ journalId 含下划线非 kebab 模板 id）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'sunx', 'sess_abc', 'sunx.md');
    assertHardDeny(chain.evaluate('Write', { path: target }), target, 'sunx 会话域 sunx.md');
  });
});

test('围栏⑰：写 ~/.sunshinex/sunx/Other/sunx.md 恒拒（大写非 kebab 模板 id）', () => {
  withFenceChain(({ chain, userCfg }) => {
    const target = path.join(userCfg, 'sunx', 'Other', 'sunx.md');
    assertHardDeny(chain.evaluate('Write', { path: target }), target, 'sunx 模板大写 id');
  });
});

// 白名单面锚定 config 单点（userSkillsDir/sunxContainerDir）非字面拼接（2027-01-02 技术债续轮）：
// 带 env 覆盖派生的面随根移动——覆盖根在 userConfigDir 辖域内时按移动后的面判（换回字面
// join(cfgReal,'skills') 实现，面不随覆盖移动、该路径恒拒，本两钉即红）。

test('围栏⑱：SUNSHINEX_USER_SKILLS_DIR 覆盖根（userConfigDir 辖域内）技能写放行（skills 面随单点根移动）', () => {
  const prev = process.env.SUNSHINEX_USER_SKILLS_DIR;
  try {
    withFenceChain(({ chain, userCfg }) => {
      const moved = path.join(userCfg, 'skills-moved');
      process.env.SUNSHINEX_USER_SKILLS_DIR = moved;
      const target = path.join(moved, 'demo', 'SKILL.md');
      assertGateAllow(chain.evaluate('Write', { path: target }), target, '覆盖根内技能写');
    });
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR; else process.env.SUNSHINEX_USER_SKILLS_DIR = prev;
  }
});

test('围栏⑲：SUNSHINEX_SUNX_DIR 覆盖根内模板窄口放行 + 会话域 data 恒拒（sunx 容器根随单点移动）', () => {
  const prev = process.env.SUNSHINEX_SUNX_DIR;
  try {
    withFenceChain(({ chain, userCfg }) => {
      const moved = path.join(userCfg, 'sunx-moved');
      process.env.SUNSHINEX_SUNX_DIR = moved;
      const tpl = path.join(moved, 'my-team', 'sunx.md');
      assertGateAllow(chain.evaluate('Write', { path: tpl }), tpl, '覆盖容器内模板写');
      const sessData = path.join(moved, 'sess_abc', 'data', 'foo.md');
      assertHardDeny(chain.evaluate('Write', { path: sessData }), sessData, '覆盖容器内会话域 data');
    });
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_SUNX_DIR; else process.env.SUNSHINEX_SUNX_DIR = prev;
  }
});

test('chain.run env 剥离：acceptEdits 剥凭据形态进子进程，full-access 豁免继承宿主', async () => {
  process.env.__SX_TEST_TOKEN = 'sekret';
  process.env.__SX_TEST_KEEP = '1';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-chain-envstrip-'));
  const guard = new SecurityGuard(new PolicyEngine(), 'acceptEdits');
  const chain = new SafetyChain(guard, new ProcessSandbox(), root);
  const probe = `node -e "console.log('T='+(process.env.__SX_TEST_TOKEN??'')+'|K='+(process.env.__SX_TEST_KEEP??''))"`;
  try {
    const r1 = await chain.run(probe);
    assert.ok(r1.ok, JSON.stringify(r1));
    assert.match(r1.value.stdout, /T=\|K=1/, 'acceptEdits：凭据形态被剥，普通变量保留');
    guard.setBaseMode('full-access');
    const r2 = await chain.run(probe);
    assert.ok(r2.ok, JSON.stringify(r2));
    assert.match(r2.value.stdout, /T=sekret\|K=1/, 'full-access 豁免：宿主 env 全量继承（零削弱红线）');
  } finally {
    delete process.env.__SX_TEST_TOKEN;
    delete process.env.__SX_TEST_KEEP;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ═══════════ 网络出口策略链面（隔离路线 3 Task 6）：additionalHosts 视图与代理端口 ═══════════

test('additionalHosts 链面：setter/add/视图 + withRoot 克隆携带（克隆共享引用原地生效）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-chain-hosts-'));
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-chain-hosts-tree-'));
  const c = chain(root);
  try {
    // 缺省视图 = loopback 显式 allowlist（复核⑦）∪ 缺省注册表，无附加
    assert.deepEqual([...c.defaultNetHostsView()], [...LOOPBACK_HOSTS, ...DEFAULT_ALLOWED_HOSTS]);
    // setter 归一：trim + 去重 + 去空（域名域无路径归一；大小写原样保留——匹配面归一归 net-rules）
    c.setAdditionalHosts(['  Example.COM  ', 'api.example.com', 'Example.COM', '', 'extra.example.org']);
    assert.deepEqual([...c.additionalHostsView()], ['Example.COM', 'api.example.com', 'extra.example.org']);
    assert.ok(c.defaultNetHostsView().includes('Example.COM'), '附加主机进 defaultNetHostsView 全集');
    // 运行期追加单条（/add-host 通道）
    c.addAdditionalHost('more.example.org');
    assert.ok(c.additionalHostsView().includes('more.example.org'));
    // 克隆族（withRoot 隔离子链）携带：视图与全集同源
    const child = c.withRoot(tree);
    assert.deepEqual([...child.additionalHostsView()], [...c.additionalHostsView()]);
    assert.ok(child.defaultNetHostsView().includes('more.example.org'));
    // 原地变更保引用：克隆后父面追加，子链即见（additionalDirs 同款语义）
    c.addAdditionalHost('late.example.org');
    assert.ok(child.additionalHostsView().includes('late.example.org'), '克隆共享同一实例，父面原地追加子链即见');
    // 代理端口克隆携带（装配期端口**异步**回填——克隆先于端口在座分叉即本用例序）：子链 execEnv
    // 注入同源（隔离子链出网也走代理）
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    try {
      c.setNetworkProxyPort(34567);
      const env = child.execEnvLocal();
      assert.ok(env !== undefined);
      assert.equal(env.HTTP_PROXY, 'http://127.0.0.1:34567', 'withRoot 子链 execEnv 携带代理端口注入');
    } finally {
      delete process.env.SUNSHINEX_NETWORK_POLICY;
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tree, { recursive: true, force: true });
  }
});

// ═══════════ execWrap 隔离口径接线：isolation 设置驱动后端选择（landlock/seatbelt/host），网络形态随 policy/mode ═══════════

test('execWrap 隔离接线：darwin 自动→seatbelt（policy off=file-only 零网络段 / policy on=deny 一体 + full-access=file-only）；非 darwin→landlock；显式 host 关闭包裹', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-chain-execwrap-'));
  const savedPolicy = process.env.SUNSHINEX_NETWORK_POLICY;
  const savedSandbox = process.env.SUNSHINEX_SANDBOX;
  const savedIsolation = process.env.SUNSHINEX_ISOLATION;
  const platformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
  // 进程继承值存档（isolation.test 同款纪律）：围栏总闸本用例内强制缺省 on/auto
  try {
    delete process.env.SUNSHINEX_SANDBOX;
    delete process.env.SUNSHINEX_NETWORK_POLICY;
    delete process.env.SUNSHINEX_ISOLATION;
    // 注入缝驱动（sandbox.isolation.test 同款）：seatbelt exists 真 + landlock loader null（darwin 常态——landlock 探测必不可用）
    configureSeatbeltExists(() => true);
    configureLandlockLoader(async () => null);
    resetSeatbeltProbe();
    resetLandlockProbe();
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    const c = chain(root);

    // ① policy off（缺省）→ darwin 自动命中 seatbelt，file-only 形态：网络段全无（网络行为与未包裹逐字节一致，
    //    网络策略是独立 opt-in 总闸），文件写围栏默认生效（与 Linux landlock 默认一致）
    const off = await c.execWrap('echo hi');
    assert.ok(off && off.file === '/usr/bin/sandbox-exec', 'policy off：darwin 自动 seatbelt 文件围栏生效（file-only）');
    const offProfile = off.args[1] ?? '';
    assert.ok(!offProfile.includes('network'), 'policy off：profile 零 network 字样（零网络改动）');
    assert.ok(offProfile.includes('(deny file-write*)') && offProfile.includes(`(allow file-write* (subpath "${root}"))`), 'policy off：文件围栏段完整');

    // ② policy on → seatbelt 形态（文件围栏+网络强制一体）：deny network* 段 + 端口在座 loopback 两行
    process.env.SUNSHINEX_NETWORK_POLICY = 'on';
    c.setNetworkProxyPort(34567);
    const on = await c.execWrap('echo hi');
    assert.ok(on, 'policy on：darwin 应返回 seatbelt 形态（假围栏收口锚）');
    assert.equal(on.file, '/usr/bin/sandbox-exec');
    assert.equal(on.args[0], '-p', 'seatbelt 形态 argv[0] = -p（profile 注入形）');
    const onProfile = on.args[1] ?? '';
    assert.ok(onProfile.includes('(deny network*)'), 'profile 恒含 deny network* 段（seatbeltProfile 现契约）');
    assert.ok(onProfile.includes('(allow network-outbound (to ip * 127.0.0.1 34567))'), 'policy on + 端口在座：v4 loopback 放行行');
    assert.ok(onProfile.includes('(allow network-outbound (to ip * ::1 34567))'), 'policy on + 端口在座：v6 loopback 放行行');

    // ②b 端口箱缺席（启动回填窗/远程形态）→ 仍包裹，profile 无放行行 = fail-closed（装配面注登记的接受窗）
    c.setNetworkProxyPort(null);
    const noPort = await c.execWrap('echo hi');
    assert.ok(noPort && noPort.file === '/usr/bin/sandbox-exec', 'policy on 端口箱缺席仍包裹（fail-closed 窗）');
    const noPortProfile = noPort.args[1] ?? '';
    assert.ok(noPortProfile.includes('(deny network*)') && !noPortProfile.includes('network-outbound'), '端口箱缺席窗：deny network* 在座、零放行行（fail-closed）');
    c.setNetworkProxyPort(34567);

    // ②c full-access 零削弱红线（round 2 裁定）：darwin + policy on + full-access → file-only 形态——
    // 网络段全无（无 deny network*/无 outbound 行 = 网络全开放；低档反而更受限即倒挂），
    // 文件围栏保留（landlock 在 full-access 亦包裹文件面对等）
    const fa = chain(root, 'full-access');
    const faWrap = await fa.execWrap('echo hi');
    assert.ok(faWrap && faWrap.file === '/usr/bin/sandbox-exec', 'full-access + policy on 仍包裹文件面（landlock 对等）');
    const faProfile = faWrap.args[1] ?? '';
    assert.ok(!faProfile.includes('network'), 'full-access：profile 零 network 字样（deny network* 与 outbound 行全无——零削弱红线）');
    assert.ok(faProfile.includes('(deny file-write*)') && faProfile.includes('(allow file-write* (subpath "/dev/null"))'), 'full-access：file-write 段完整（deny + /dev/null 恒放行）');
    assert.ok(faProfile.includes(`(allow file-write* (subpath "${root}"))`), 'full-access：信任根 subpath 在册');

    // ②d 显式隔离后端选择生效：host 关闭包裹（即使 seatbelt 探测可用）；显式 seatbelt 与自动同形态
    process.env.SUNSHINEX_ISOLATION = 'host';
    assert.equal(await c.execWrap('echo hi'), null, '显式 host：关闭 OS 围栏');
    process.env.SUNSHINEX_ISOLATION = 'seatbelt';
    const forced = await c.execWrap('echo hi');
    assert.ok(forced && forced.file === '/usr/bin/sandbox-exec', '显式 seatbelt：命中即包裹');
    delete process.env.SUNSHINEX_ISOLATION;

    // ③ 非 darwin → landlock 形态（fake landlock 模块命中 = 走 landlockWrap 路径，launcher file 判别非 seatbelt）。
    // darwin 宿主 skip 护栏（canSymlink 先例形态，查存档真值而非补丁值）：平台还原为真 darwin 后
    // 探测仍由注入缝决定——非 darwin 分支在 darwin 开发机上不可原生成立，不护栏即本地必红
    if (platformDesc?.value !== 'darwin') {
      Object.defineProperty(process, 'platform', { value: platformDesc?.value ?? process.platform, configurable: true });
      configureLandlockLoader(async () => ({ launcherPath: () => '/fake/landlock-launcher', probe: () => 'ok', grantArgs: () => ['--fake-grant'] }));
      resetLandlockProbe();
      const native = await c.execWrap('echo hi');
      assert.ok(native && native.file === '/fake/landlock-launcher', '非 darwin → landlock 形态（fake launcher 判别），不走 seatbelt');
      process.env.SUNSHINEX_ISOLATION = 'host';
      assert.equal(await c.execWrap('echo hi'), null, '非 darwin 显式 host 亦关闭包裹');
    }
  } finally {
    Object.defineProperty(process, 'platform', { value: platformDesc?.value ?? process.platform, configurable: true });
    configureSeatbeltExists(null);
    configureLandlockLoader(null);
    resetSeatbeltProbe();
    resetLandlockProbe();
    if (savedPolicy === undefined) delete process.env.SUNSHINEX_NETWORK_POLICY;
    else process.env.SUNSHINEX_NETWORK_POLICY = savedPolicy;
    if (savedSandbox === undefined) delete process.env.SUNSHINEX_SANDBOX;
    else process.env.SUNSHINEX_SANDBOX = savedSandbox;
    if (savedIsolation === undefined) delete process.env.SUNSHINEX_ISOLATION;
    else process.env.SUNSHINEX_ISOLATION = savedIsolation;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
