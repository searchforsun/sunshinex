import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveEffectiveSkill } from './skills';

/** 2026-12-10 用户裁定「保证定位到当前真正生效的文件，可能存在多个相互重名的 skills」：
 *  解析必须与装配面 loadSkills 同一优先级链——高优先根胜出、停用胜者不向下兜底。 */
function writeSkill(dir: string, id: string, file = 'SKILL.md'): string {
  const d = path.join(dir, id);
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, file);
  fs.writeFileSync(f, `---\nname: ${id}\ndescription: probe\n---\nbody\n`);
  return f;
}

test('resolveEffectiveSkill: 同 id 多根重名 → 优先级链高者胜出（.sunshinex > .claude）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skill-effective-'));
  try {
    const win = writeSkill(path.join(root, '.sunshinex', 'skills'), 'zz-resolve-probe');
    writeSkill(path.join(root, '.claude', 'skills'), 'zz-resolve-probe');
    const r = resolveEffectiveSkill(root, 'zz-resolve-probe');
    assert.equal(r.state, 'effective');
    if (r.state === 'effective') {
      assert.equal(r.file, win);
      assert.equal(r.source, 'project');
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveEffectiveSkill: skill.md 小写兜底同样命中', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skill-effective-'));
  try {
    const f = writeSkill(path.join(root, '.sunshinex', 'skills'), 'zz-resolve-lower', 'skill.md');
    const r = resolveEffectiveSkill(root, 'zz-resolve-lower');
    assert.equal(r.state, 'effective');
    if (r.state === 'effective') {
      // win32/macOS 文件系统大小写不敏感：SKILL.md 探测命中同一文件（返回拼写可能不同），
      // 断言目录一致 + 文件真实存在（Linux 上即精确等于 skill.md）
      assert.equal(path.dirname(r.file), path.dirname(f));
      assert.ok(fs.existsSync(r.file));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveEffectiveSkill: 胜者被停用 → disabled，不向下找同名兜底（与 loadSkills 先遮蔽后过滤一致）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skill-effective-'));
  const winDir = path.join(root, '.sunshinex', 'skills', 'zz-resolve-disabled');
  const prev = process.env.SUNSHINEX_DISABLED_SKILLS;
  try {
    writeSkill(path.join(root, '.sunshinex', 'skills'), 'zz-resolve-disabled');
    writeSkill(path.join(root, '.claude', 'skills'), 'zz-resolve-disabled');
    process.env.SUNSHINEX_DISABLED_SKILLS = winDir;
    const r = resolveEffectiveSkill(root, 'zz-resolve-disabled');
    assert.equal(r.state, 'disabled');
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_DISABLED_SKILLS;
    else process.env.SUNSHINEX_DISABLED_SKILLS = prev;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveEffectiveSkill: 未安装/非法 id → missing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skill-effective-'));
  try {
    assert.equal(resolveEffectiveSkill(root, 'zz-not-installed').state, 'missing');
    assert.equal(resolveEffectiveSkill(root, 'Bad Id!').state, 'missing');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
