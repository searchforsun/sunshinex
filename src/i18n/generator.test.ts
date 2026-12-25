import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'i18n-build.mjs');

const MESSAGES_TS = `import { defineMessages } from '../define';
export const demoMessages = defineMessages({
  'demo.field.name': {
    params: {},
    surface: 'label',
    context: 'Demo field label',
    needsDescription: true,
  },
  'demo.notice.count': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Demo plural notice',
    plural: true,
  },
});
`;

const EN_TS = `import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';
const en = {
  'demo.field.name': { text: 'Name', description: 'Name of the item.' },
  'demo.notice.count': { one: '{count} item', other: '{count} items' },
} satisfies MessageTable<MessageKey>;
export default en;
`;

const ZH_TS = `import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';
const zh = {
  'demo.field.name': { text: '名称', description: '项的名称。' },
  'demo.notice.count': { other: '{count} 项' },
} satisfies MessageTable<MessageKey>;
export default zh;
`;

function fixture(overrides: Record<string, string> = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-build-'));
  const files: Record<string, string> = {
    'src/i18n/messages/demo.ts': MESSAGES_TS,
    'src/i18n/locales/en.ts': EN_TS,
    'src/i18n/locales/zh.ts': ZH_TS,
    ...overrides,
  };
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body, 'utf8');
  }
  return root;
}

function run(root?: string, extra: string[] = []): { status: number | null; out: string } {
  const args = root === undefined ? [SCRIPT, ...extra] : [SCRIPT, '--root', root, ...extra];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('generates query index and shell catalog; --check detects stale output', () => {
  const root = fixture();
  try {
    const first = run(root);
    assert.equal(first.status, 0, first.out);
    const tsOut = fs.readFileSync(path.join(root, 'src/i18n/generated/catalog.generated.ts'), 'utf8');
    assert.match(tsOut, /"key":"demo\.field\.name"/);
    assert.match(tsOut, /"description":\{"en":"Name of the item\.","zh":"项的名称。"\}/);
    const shell = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/generated/shell-catalog.json'), 'utf8')) as {
      version: number;
      locales: string[];
      messages: Record<string, Record<string, unknown>>;
    };
    assert.equal(shell.version, 1);
    assert.deepEqual(shell.locales, ['en', 'zh']);
    assert.deepEqual(shell.messages['demo.field.name']?.en, { text: 'Name', description: 'Name of the item.' });
    assert.deepEqual(shell.messages['demo.notice.count']?.zh, { other: '{count} 项' });

    const check = run(root, ['--check']);
    assert.equal(check.status, 0, check.out);

    fs.writeFileSync(path.join(root, 'src/i18n/locales/en.ts'), EN_TS.replace('Name of the item.', 'Item name.'), 'utf8');
    const stale = run(root, ['--check']);
    assert.notEqual(stale.status, 0);
    assert.match(stale.out, /stale/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects placeholder mismatch with a clear error', () => {
  const root = fixture({
    'src/i18n/locales/en.ts': EN_TS.replace('{count} items', '{total} items'),
  });
  try {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /placeholders mismatch/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('committed catalog artifacts are fresh', () => {
  const r = run(undefined, ['--check']);
  assert.equal(r.status, 0, r.out);
});
