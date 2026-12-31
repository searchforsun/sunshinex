import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sunshinexBasicCatalog, sunshinexCatalog } from './catalog-registry';
import { A2UI_BASIC_CATALOG_ID, A2UI_SUNSHINE_CATALOG_ID } from './protocol';

const skill = readFileSync(resolve(process.cwd(), '../plugins/sunshinex/skills/a2ui/SKILL.md'), 'utf8'); // vitest root=gui

describe('a2ui skill parity', () => {
  it('documents every registered component and function in both catalogs', () => {
    for (const name of new Set([...sunshinexBasicCatalog.components.keys(), ...sunshinexCatalog.components.keys()])) {
      expect(skill).toContain(name);
    }
    for (const name of new Set([...sunshinexBasicCatalog.functions.keys(), ...sunshinexCatalog.functions.keys()])) {
      expect(skill).toContain(name);
    }
  });

  it('documents both catalog ids', () => {
    expect(skill).toContain(A2UI_BASIC_CATALOG_ID);
    expect(skill).toContain(A2UI_SUNSHINE_CATALOG_ID);
  });

  it('is English-only and mentions the a2ui fence and a2ui-action response block', () => {
    expect(/[\u4e00-\u9fff]/.test(skill)).toBe(false);
    expect(skill).toContain('```a2ui');
    expect(skill).toContain('a2ui-action');
  });
});
