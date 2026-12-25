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

test('settings creators (batch 1): required CLI commands and English-only', () => {
  const expectations: Record<string, string[]> = {
    'agent-creator': ['sunshinex agents list', 'providers list', 'sunshinex agents add', '--model', '--effort', 'body'],
    'team-creator': ['sunshinex agents list', 'sunshinex teams add', '--members', '--lead', 'missing'],
    'mcp-creator': ['sunshinex mcp list', 'mcp add', 'mcp approve', 'mcp test'],
    'external-agent-creator': ['external-agents list', 'preset', 'external-agents add', 'external-agents test', 'args', 'env'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});

test('settings creators (batch 2): required CLI commands and English-only', () => {
  const expectations: Record<string, string[]> = {
    'provider-creator': ['sunshinex providers list', 'providers add', 'model add', 'model test', 'providers test', '--api-key'],
    'voice-creator': ['sunshinex voice-models list', 'voice-models add', 'voice-models test', 'voiceInput'],
    'prompt-strategy-creator': ['sunshinex prompts list', 'prompts get', 'prompts set', 'append', 'replace'],
    'global-rules-creator': ['sunshinex rules get', 'rules set', 'AGENTS.md'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});

test('app creators: required CLI commands, option discovery, quick-create link flow, English-only', () => {
  const expectations: Record<string, string[]> = {
    'sunx-creator': ['sunshinex sunx groups list', 'projects list', 'sunx templates list', 'providers list', 'sunx create', '--model', '--effort', '--mode'],
    'project-creator': ['sunshinex projects list', 'remote-hosts list', 'sunshinex projects add', '--name'],
    'remote-host-creator': ['sunshinex remote-hosts list', 'remote-hosts add', 'remote-hosts test', 'auth'],
    'channel-creator': ['channels list', 'projects list', 'providers list', 'quick-create begin', 'quick-create finish', 'verifyUrl', 'channels test', 'channels permissions'],
    'custom-domain-creator': ['sunshinex paths', 'expose status', 'expose config', 'expose enable', 'Cloudflare'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});
