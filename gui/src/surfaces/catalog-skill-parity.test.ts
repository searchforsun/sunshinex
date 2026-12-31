import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sunshinexBasicCatalog } from './catalog-registry';

const skill = readFileSync(resolve(process.cwd(), '../plugins/sunshinex/skills/a2ui/SKILL.md'), 'utf8'); // vitest root=gui

describe('a2ui skill parity', () => {
  it('documents every registered Basic Catalog component and function', () => {
    for (const name of sunshinexBasicCatalog.components.keys()) {
      expect(skill).toContain(name);
    }
    for (const name of ['formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize', 'required', 'regex', 'length', 'numeric', 'email', 'openUrl', 'and', 'or', 'not']) {
      expect(skill).toContain(name);
    }
  });

  it('is English-only and mentions the a2ui fence and a2ui-action response block', () => {
    expect(/[\u4e00-\u9fff]/.test(skill)).toBe(false);
    expect(skill).toContain('```a2ui');
    expect(skill).toContain('a2ui-action');
  });
});
