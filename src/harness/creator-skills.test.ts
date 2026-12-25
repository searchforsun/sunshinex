import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO = path.resolve(__dirname, '..', '..');
const SKILLS = path.join(REPO, 'plugins', 'sunshinex', 'skills');

function read(id: string): string { return fs.readFileSync(path.join(SKILLS, id, 'SKILL.md'), 'utf8'); }

test('plugin-creator: four steps, CLI workflow, no hand-edited settings', () => {
  const s = read('plugin-creator');
  for (const needle of ['sunshinex paths --json', 'plugins validate', 'plugins install', 'plugins enable', 'specDir', 'confirmation']) {
    assert.ok(s.includes(needle), `plugin-creator should mention ${needle}`);
  }
  assert.ok(!/[\u4e00-\u9fff]/.test(s), 'plugin-creator must be English-only');
});
