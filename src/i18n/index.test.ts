import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describe as describeMessage,
  entryTexts,
  formatList,
  getLanguage,
  isLanguage,
  msg,
  parseLanguage,
  setLanguage,
  subscribeLanguage,
  SUPPORTED_LANGUAGES,
} from './index';

test('language registry: LOCALES drives Language, parseLanguage and isLanguage', () => {
  assert.deepEqual([...SUPPORTED_LANGUAGES].sort(), ['en', 'zh']);
  assert.equal(isLanguage('en'), true);
  assert.equal(isLanguage('zh'), true);
  assert.equal(isLanguage('fr'), false);
  assert.equal(parseLanguage('en'), 'en');
  assert.equal(parseLanguage('zh'), 'zh');
  assert.equal(parseLanguage(undefined), 'zh');
  assert.equal(parseLanguage(true), 'zh');
  assert.equal(parseLanguage('fr'), 'zh');
});

test('language state: setLanguage notifies subscribers and affects later calls', () => {
  const prev = getLanguage();
  let hits = 0;
  const off = subscribeLanguage(() => {
    hits += 1;
  });
  try {
    setLanguage('en');
    assert.equal(getLanguage(), 'en');
    assert.equal(msg('common.action.save'), 'Save');
    setLanguage('zh');
    assert.equal(getLanguage(), 'zh');
    assert.equal(msg('common.action.save'), '保存');
    assert.ok(hits >= 2);
  } finally {
    off();
    setLanguage(prev);
  }
});

test('msg: interpolates params, pluralizes en, uses other for zh', () => {
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(
      msg('error.channel.duplicate', { name: 'Ops' }),
      'A channel named "Ops" already exists. Edit the existing channel or choose another name.',
    );
    // plural 夹具钉活复数键（批E 并键轮换：notice.chat.cleared 死臂并入非复数的 notice.group.cleared，
    // daemon 恒不变形模板裁定不动——复数形态夹具改钉 sidebar.session.runs）
    assert.equal(msg('sidebar.session.runs', { runs: 1 }), '1 run');
    assert.equal(msg('sidebar.session.runs', { runs: 3 }), '3 runs');
    setLanguage('zh');
    assert.equal(msg('error.channel.duplicate', { name: '运维' }), '已有名为「运维」的通道。请编辑已有通道，或换一个名称。');
    assert.equal(msg('sidebar.session.runs', { runs: 1 }), '1 轮');
    assert.equal(msg('sidebar.session.runs', { runs: 3 }), '3 轮');
  } finally {
    setLanguage(prev);
  }
});

test('msg: params are typed from message metadata at compile time', () => {
  assert.equal(typeof msg('notice.group.cleared', { count: 2 }), 'string');
  // @ts-expect-error count is declared as number
  msg('notice.group.cleared', { count: '2' });
});

test('describe: returns localized descriptions and undefined when absent', () => {
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(
      describeMessage('settings.agent.crossSessionMemory'),
      "Keeps this role's own memory across conversations.",
    );
    assert.equal(describeMessage('settings.agent.isolatedWorkspace'), 'Runs this role in a separate Git worktree.');
    assert.equal(describeMessage('common.action.save'), undefined);
    setLanguage('zh');
    assert.equal(describeMessage('settings.agent.crossSessionMemory'), '让这个智能体跨会话保留自己的记忆。');
    assert.equal(describeMessage('settings.agent.isolatedWorkspace'), '在单独的 Git 工作树中运行。');
  } finally {
    setLanguage(prev);
  }
});

test('msg: unknown key falls back to the key and warns once', () => {
  const prev = getLanguage();
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };
  try {
    setLanguage('en');
    // @ts-expect-error unknown key is rejected by the type system
    assert.equal(msg('no.such.key'), 'no.such.key');
    // @ts-expect-error unknown key is rejected by the type system
    assert.equal(msg('no.such.key'), 'no.such.key');
    assert.equal(warnings.filter((w) => w.includes('no.such.key')).length, 1);
  } finally {
    console.warn = warn;
    setLanguage(prev);
  }
});

test('entryTexts returns both-locale text and description for search indexing', () => {
  const e = entryTexts('settings.agent.crossSessionMemory');
  assert.ok(e);
  assert.equal(e.text.en, 'Cross-session memory');
  assert.equal(e.text.zh, '跨会话记忆');
  assert.equal(e.description.en, "Keeps this role's own memory across conversations.");
  assert.equal(e.description.zh, '让这个智能体跨会话保留自己的记忆。');
  const plain = entryTexts('common.action.save');
  assert.ok(plain);
  assert.deepEqual(plain.description, {});
  // @ts-expect-error unknown key
  assert.equal(entryTexts('no.such.key'), undefined);
});

test('formatList joins items with the language list separator at call time', () => {
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(formatList(['a', 'b']), 'a, b');
    assert.equal(formatList(['a', 'b', 'c']), 'a, b, c');
    assert.equal(formatList(['only']), 'only');
    assert.equal(formatList([]), '');
    setLanguage('zh');
    assert.equal(formatList(['a', 'b']), 'a、b');
    assert.equal(formatList(['a', 'b', 'c']), 'a、b、c');
    assert.equal(formatList(['only']), 'only');
    assert.equal(formatList([]), '');
    // call-time evaluation: switching back flips the separator without re-importing
    setLanguage('en');
    assert.equal(formatList(['a', 'b']), 'a, b');
  } finally {
    setLanguage(prev);
  }
});
