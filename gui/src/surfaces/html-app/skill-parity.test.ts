import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const skill = readFileSync(resolve(process.cwd(), '../plugins/sunshinex/skills/html-app/SKILL.md'), 'utf8');
const a2uiSkill = readFileSync(resolve(process.cwd(), '../plugins/sunshinex/skills/a2ui/SKILL.md'), 'utf8');

describe('html-app skill parity', () => {
  it('is English-only and documents the fence, bridge API, and sandbox limits', () => {
    expect(skill).toContain('name: html-app');
    expect(skill).toContain('```html-app');
    expect(skill).toContain('window.sunshinexHtmlApp.sendMessage');
    expect(skill).toContain('confirmation');
    expect(skill).toContain('No external');
    expect(/[\u4e00-\u9fff]/.test(skill)).toBe(false);
  });

  it('routes custom interactive HTML pages from A2UI skill to html-app', () => {
    expect(a2uiSkill).toContain('html-app');
  });
});
