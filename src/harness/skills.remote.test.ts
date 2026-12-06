/**
 * Task 8 远程降级面测试(spec 2026-11-24 远程工作区 SSH §7):skills 项目五根显式跳过——
 * 远程 root 下 `.cursor/.codex/.claude/.agents/.sunshinex` 五根是**远端机**目录,本地
 * path.join(root,…) 产杂交串再 existsSync 是垃圾探测(spec §3 禁本地 path API);显式降级为
 * 空清单(现状核证:杂交串探测 existsSync 恒 false 本就静默空,本任务显式化+头注登记)。
 * 断言:优先级链无 ssh:// 杂交串、learned 根(本地数据目录)保留、user 级技能照常装载。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createSkillsFacade, learnedSkillsDir, loadSkills, priorityChain } from './skills';

const REMOTE_ROOT = 'ssh://t1/home/u/proj';

/** user 级技能根环境隔离样板(skills.test.ts 同针法) */
function withUserSkills(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skills-remote-'));
  const prev = process.env.SUNSHINEX_USER_SKILLS_DIR;
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'user-skills');
  fs.mkdirSync(process.env.SUNSHINEX_USER_SKILLS_DIR, { recursive: true });
  fs.mkdirSync(path.join(process.env.SUNSHINEX_USER_SKILLS_DIR, 'remote-user-skill'), { recursive: true });
  fs.writeFileSync(path.join(process.env.SUNSHINEX_USER_SKILLS_DIR, 'remote-user-skill', 'SKILL.md'), '---\nname: remote-user-skill\ndescription: user level only\n---\nbody', 'utf8');
  try {
    fn(dir);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;
    else process.env.SUNSHINEX_USER_SKILLS_DIR = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('priorityChain 远程 root:项目五根显式跳过——链上无 ssh:// 杂交串,user/learned 根保留', () => {
  withUserSkills(() => {
    const chain = priorityChain(REMOTE_ROOT);
    for (const d of chain) {
      // 远程五根若未跳过,path.join 杂交串必含 'ssh:'(win32 形态 `ssh:\\host\path\.cursor\skills`)——
      // 杂交串缺席即「五根早退」的直接证据(user 级四兼容根 ~/.claude/skills 等是合法链员,不得误伤)
      assert.ok(!d.includes('ssh:'), `链上不得出现远程杂交串:${d}`);
    }
    assert.ok(chain.includes(learnedSkillsDir(REMOTE_ROOT)), 'learned 根(本地数据目录)仍在链上');
    assert.ok(chain.some((d) => d.startsWith(process.env.SUNSHINEX_USER_SKILLS_DIR!)), 'user 级根在链上');
  });
});

test('loadSkills/createSkillsFacade 远程 root 只装 user 级(user 夹具技能照常出清单)', () => {
  withUserSkills(() => {
    const skills = loadSkills(REMOTE_ROOT);
    assert.ok(skills.some((s) => s.id === 'remote-user-skill'), 'user 级技能装载');
    const facade = createSkillsFacade(REMOTE_ROOT);
    assert.ok(facade.list().some((s) => s.id === 'remote-user-skill'), 'facade.list 同面');
    assert.equal(facade.get('remote-user-skill')?.id, 'remote-user-skill');
    const r = facade.resolve('remote-user-skill');
    assert.ok(r.ok, `resolve 沿链命中:${JSON.stringify(r)}`);
  });
});
