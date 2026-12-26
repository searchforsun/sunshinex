import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { entryTexts } from './index';

/**
 * 壳兜底表 ↔ 词库同源漂移守卫（P3 Task 3 fix round 1）。
 *
 * 背景：壳测试受零耦合红线约束（shell/src 不 import 主仓源码/生成产物），lifecycle.test.ts 的
 * SAME 注入物只能钉住「注入物 = lifecycle 兜底」，词库（locales）一侧的漂移机械上不可见。
 * 本守卫在根侧补上另一半：以**文本**读取 shell/src/lib/lifecycle.ts（沿读源文件系测试既有形态，
 * 零编译耦合），正则提取三处兜底字面量——TRAY_LABELS 六组、DAEMON_START_FAILED_FALLBACK 与
 * untitledSession 各一组（en/zh）——逐一与 entryTexts（直读 locales 词库）比对：
 * **兜底表与词库任一侧改文案即红**，使 lifecycle.test.ts「同源断言锚」注释成为机械事实。
 * 词库 → artifact 一侧另由 i18n-build.mjs --check 新鲜度门（generator.test / arch-check）钉住。
 *
 * 提取失败（壳源表结构/字面量形态变化）同样红，报「shell 源形态变化」指明守卫需同步更新。
 */

const LIFECYCLE_SRC = path.resolve(__dirname, '..', '..', 'shell', 'src', 'lib', 'lifecycle.ts');

const src = fs.readFileSync(LIFECYCLE_SRC, 'utf8');

/** 定位 `const <name> ... = { ... };` 表体；找不到 = 壳源形态变化（守卫需更新） */
function tableBody(name: string): string {
  const m = new RegExp(`const ${name}\\b[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`).exec(src);
  if (m === null) throw new Error(`shell 源形态变化:未定位 ${name} 表——漂移守卫提取器需同步更新`);
  return m[1];
}

/** 表体内定位 `en: { ... }` / `zh: { ... }` 行块 */
function langBlock(body: string, lang: 'en' | 'zh'): string {
  const m = new RegExp(`\\b${lang}: \\{([^}]*)\\}`).exec(body);
  if (m === null) throw new Error(`shell 源形态变化:未定位 ${lang} 行块——漂移守卫提取器需同步更新`);
  return m[1];
}

/** 行块内提取 `<field>: '<literal>'` 单引号字面量（容忍 \\ 转义形态） */
function pickLiteral(section: string, field: string): string {
  const m = new RegExp(`${field}: '((?:[^'\\\\]|\\\\.)*)'`).exec(section);
  if (m === null) throw new Error(`shell 源形态变化:未定位字面量 ${field}——漂移守卫提取器需同步更新`);
  return m[1];
}

/** 兜底字面量 ↔ 词库逐字比对（entryTexts 直读 locales，任一侧漂移即红） */
function assertPair(key: Parameters<typeof entryTexts>[0], en: string, zh: string): void {
  const texts = entryTexts(key)?.text;
  assert.ok(texts !== undefined, `词库缺条目: ${key}`);
  assert.equal(texts.en, en, `en 漂移:词库 ${key} ≠ lifecycle 兜底表`);
  assert.equal(texts.zh, zh, `zh 漂移:词库 ${key} ≠ lifecycle 兜底表`);
}

test('TRAY_LABELS 六组兜底字面量与词库逐字同源', () => {
  const body = tableBody('TRAY_LABELS');
  const en = langBlock(body, 'en');
  const zh = langBlock(body, 'zh');
  const fields = [
    ['newChat', 'shell.tray.newChat'],
    ['settings', 'shell.tray.settings'],
    ['shortcuts', 'shell.tray.shortcuts'],
    ['clearCache', 'shell.tray.clearCache'],
    ['show', 'shell.tray.show'],
    ['quit', 'shell.tray.quit'],
  ] as const;
  for (const [field, key] of fields) assertPair(key, pickLiteral(en, field), pickLiteral(zh, field));
});

test('untitledSession 兜底字面量与词库逐字同源', () => {
  const m = /untitledSession[\s\S]*?lang === 'zh' \? '((?:[^'\\]|\\.)*)' : '((?:[^'\\]|\\.)*)'/.exec(src);
  if (m === null) throw new Error('shell 源形态变化:未定位 untitledSession 兜底字面量——漂移守卫提取器需同步更新');
  assertPair('shell.session.untitled', m[2], m[1]);
});

test('DAEMON_START_FAILED_FALLBACK 双语兜底与词库逐字同源', () => {
  const body = tableBody('DAEMON_START_FAILED_FALLBACK');
  assertPair('shell.dialog.daemonStartFailed', pickLiteral(body, 'en'), pickLiteral(body, 'zh'));
});
