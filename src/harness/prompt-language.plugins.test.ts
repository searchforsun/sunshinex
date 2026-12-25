import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO = path.resolve(__dirname, '..', '..');
const CJK = /[\u4e00-\u9fff]/;

test('plugin skills are English-only (SKILL.md + frontmatter)', () => {
  const roots = ['sunshinex', 'browser-use', 'computer-use'];
  const hits: string[] = [];
  for (const plugin of roots) {
    const dir = path.join(REPO, 'plugins', plugin, 'skills');
    if (!fs.existsSync(dir)) continue;
    for (const id of fs.readdirSync(dir)) {
      const file = path.join(dir, id, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      if (CJK.test(text)) hits.push(`${plugin}/${id}`);
    }
  }
  assert.deepEqual(hits, [], `CJK found in plugin skills: ${hits.join(', ')}`);
});
