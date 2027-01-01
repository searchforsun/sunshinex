#!/usr/bin/env node
/**
 * 产品语言语料生成器（P0）：
 * 读取 src/i18n/messages/*.ts 与 src/i18n/locales/*.ts（TypeScript 源），做结构/占位符/复数/
 * needsDescription 校验，并生成：
 *   - src/i18n/generated/catalog.generated.ts  （sunshinex i18n --keys 查询索引）
 *   - src/i18n/generated/shell-catalog.json    （Electron 壳构建期语料 artifact）
 * 用法：node scripts/i18n-build.mjs [--root <dir>] [--check]
 *   --check：只比较生成物与源是否一致，陈旧即退出码 1（pnpm arch-check 消费）
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGV = process.argv.slice(2);
const ROOT_IDX = ARGV.indexOf('--root');
const ROOT = ROOT_IDX >= 0 && ARGV[ROOT_IDX + 1] !== undefined ? path.resolve(ARGV[ROOT_IDX + 1]) : REPO;
const CHECK = ARGV.includes('--check');
const MESSAGE_DIR = path.join(ROOT, 'src', 'i18n', 'messages');
const LOCALE_DIR = path.join(ROOT, 'src', 'i18n', 'locales');
const OUT_TS = path.join(ROOT, 'src', 'i18n', 'generated', 'catalog.generated.ts');
const OUT_JSON = path.join(ROOT, 'src', 'i18n', 'generated', 'shell-catalog.json');

// key 语法与 src/i18n/define.ts 同源：段内允许驼峰与连字子段（settings.agent.crossSessionMemory、settings.nav.external-agents）
const KEY_RE = /^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*(?:-[a-zA-Z0-9]+)*){2,}$/;
const SURFACES = new Set(['label', 'description', 'button', 'error', 'notice', 'cli', 'tui', 'shell']);
const PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g;

function parseTs(file) {
  const source = fs.readFileSync(file, 'utf8');
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function propName(prop) {
  if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) return prop.name.text;
  return undefined;
}

function unwrap(node) {
  let cur = node;
  while (
    cur !== undefined &&
    (ts.isSatisfiesExpression(cur) || ts.isAsExpression(cur) || ts.isParenthesizedExpression(cur))
  ) {
    cur = cur.expression;
  }
  return cur;
}

function stringLiteral(node) {
  const n = unwrap(node);
  return n !== undefined && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;
}

function booleanLiteral(node) {
  const n = unwrap(node);
  if (n === undefined) return undefined;
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

function objectLiteral(node) {
  const n = unwrap(node);
  return n !== undefined && ts.isObjectLiteralExpression(n) ? n : undefined;
}

function propertiesOf(obj) {
  const out = new Map();
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const name = propName(prop);
    if (name !== undefined) out.set(name, prop.initializer);
  }
  return out;
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function readMessages() {
  if (!fs.existsSync(MESSAGE_DIR)) throw new Error(`missing message directory: ${MESSAGE_DIR}`);
  const files = fs
    .readdirSync(MESSAGE_DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'index.ts')
    .sort();
  const defs = new Map();
  for (const file of files) {
    const sf = parseTs(path.join(MESSAGE_DIR, file));
    walk(sf, (node) => {
      if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'defineMessages') return;
      const obj = objectLiteral(node.arguments[0]);
      if (obj === undefined) throw new Error(`${file}: defineMessages expects an object literal`);
      for (const [key, init] of propertiesOf(obj)) {
        if (defs.has(key)) throw new Error(`duplicate message key: ${key}`);
        const defObj = objectLiteral(init);
        if (defObj === undefined) throw new Error(`${file}: ${key} definition must be an object literal`);
        const props = propertiesOf(defObj);
        const paramsInit = props.get('params');
        if (paramsInit === undefined) throw new Error(`${file}: ${key} missing params`);
        const paramsObj = objectLiteral(paramsInit);
        if (paramsObj === undefined) throw new Error(`${file}: ${key}.params must be an object literal`);
        const params = {};
        for (const [name, pInit] of propertiesOf(paramsObj)) {
          const type = stringLiteral(pInit);
          if (type !== 'string' && type !== 'number') throw new Error(`${key}: param ${name} must be "string" or "number"`);
          params[name] = type;
        }
        const def = {
          params,
          surface: stringLiteral(props.get('surface')),
          context: stringLiteral(props.get('context')),
        };
        if (props.has('constraints')) {
          const cObj = objectLiteral(props.get('constraints'));
          if (cObj !== undefined) {
            const maxLen = unwrap(propertiesOf(cObj).get('maxLength'));
            if (maxLen !== undefined && ts.isNumericLiteral(maxLen)) def.constraints = { maxLength: Number(maxLen.text) };
          }
        }
        if (booleanLiteral(props.get('needsDescription')) === true) def.needsDescription = true;
        if (booleanLiteral(props.get('plural')) === true) def.plural = true;
        const pluralParam = stringLiteral(props.get('pluralParam'));
        if (pluralParam !== undefined) def.pluralParam = pluralParam;
        defs.set(key, def);
      }
    });
  }
  return defs;
}

function resolveObjectNode(node, sf) {
  const n = unwrap(node);
  const direct = objectLiteral(n);
  if (direct !== undefined) return direct;
  if (n === undefined || !ts.isIdentifier(n)) return undefined;
  let found;
  walk(sf, (child) => {
    if (found !== undefined) return;
    if (
      ts.isVariableDeclaration(child) &&
      ts.isIdentifier(child.name) &&
      child.name.text === n.text &&
      child.initializer !== undefined
    ) {
      const obj = objectLiteral(child.initializer);
      if (obj !== undefined) found = obj;
    }
  });
  return found;
}

function readLocales() {
  if (!fs.existsSync(LOCALE_DIR)) throw new Error(`missing locale directory: ${LOCALE_DIR}`);
  const files = fs
    .readdirSync(LOCALE_DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'index.ts')
    .sort();
  const locales = new Map();
  for (const file of files) {
    const code = file.slice(0, -3);
    const sf = parseTs(path.join(LOCALE_DIR, file));
    let table;
    walk(sf, (node) => {
      if (!ts.isExportAssignment(node) || node.isExportEquals) return;
      const obj = resolveObjectNode(node.expression, sf);
      if (obj !== undefined) table = obj;
    });
    if (table === undefined) throw new Error(`${file}: expected export default object literal`);
    const entries = new Map();
    for (const [key, init] of propertiesOf(table)) {
      if (entries.has(key)) throw new Error(`${code}: duplicate key ${key}`);
      const direct = stringLiteral(init);
      if (direct !== undefined) {
        entries.set(key, { kind: 'text', text: direct });
        continue;
      }
      const obj = objectLiteral(init);
      if (obj === undefined) throw new Error(`${code}: ${key} must be a string or object literal`);
      const props = propertiesOf(obj);
      if (props.has('text')) {
        const text = stringLiteral(props.get('text'));
        if (text === undefined) throw new Error(`${code}: ${key}.text must be a string`);
        const description = stringLiteral(props.get('description'));
        entries.set(key, {
          kind: 'text',
          text,
          ...(description !== undefined ? { description } : {}),
        });
      } else if (props.has('other')) {
        if (props.has('description')) throw new Error(`${code}: ${key} plural entry cannot have description`);
        const forms = {};
        for (const [form, fInit] of props) {
          const fText = stringLiteral(fInit);
          if (fText === undefined) throw new Error(`${code}: ${key}.${form} must be a string`);
          forms[form] = fText;
        }
        entries.set(key, { kind: 'plural', forms });
      } else {
        throw new Error(`${code}: ${key} must have text or other`);
      }
    }
    locales.set(code, entries);
  }
  return locales;
}

function placeholders(text) {
  const found = new Set();
  for (const match of text.matchAll(PLACEHOLDER_RE)) found.add(match[1]);
  return [...found].sort();
}

function sameList(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function validate(defs, locales) {
  const issues = [];
  for (const [key, def] of defs) {
    if (!KEY_RE.test(key)) issues.push(`${key}: invalid key format`);
    if (!SURFACES.has(def.surface)) issues.push(`${key}: invalid or missing surface`);
    if (typeof def.context !== 'string' || def.context.trim() === '') issues.push(`${key}: missing context`);
    for (const [param, type] of Object.entries(def.params)) {
      if (type !== 'string' && type !== 'number') issues.push(`${key}: invalid param type for ${param}`);
    }
    if (def.plural === true) {
      const numbers = Object.entries(def.params)
        .filter(([, type]) => type === 'number')
        .map(([name]) => name);
      if (numbers.length === 0) issues.push(`${key}: plural message needs a number param`);
      if (def.pluralParam !== undefined && !numbers.includes(def.pluralParam)) {
        issues.push(`${key}: pluralParam ${def.pluralParam} is not a number param`);
      }
    }
  }
  for (const [code, entries] of locales) {
    for (const key of entries.keys()) {
      if (!defs.has(key)) issues.push(`${code}: unknown key ${key}`);
    }
    for (const [key, def] of defs) {
      const entry = entries.get(key);
      if (entry === undefined) {
        issues.push(`${code}: missing key ${key}`);
        continue;
      }
      const declared = Object.keys(def.params).sort();
      if (def.plural === true) {
        if (entry.kind !== 'plural') {
          issues.push(`${code}: ${key} must provide plural forms`);
          continue;
        }
        const required = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
        for (const category of required) {
          const text = entry.forms[category];
          if (typeof text !== 'string' || text.trim() === '') issues.push(`${code}: ${key} missing plural form ${category}`);
        }
        for (const [form, text] of Object.entries(entry.forms)) {
          if (typeof text !== 'string' || text === '') issues.push(`${code}: ${key}.${form} must be non-empty`);
          else if (!sameList(placeholders(text), declared)) issues.push(`${code}: ${key}.${form} placeholders mismatch`);
        }
      } else {
        if (entry.kind !== 'text') {
          issues.push(`${code}: ${key} must not use plural forms`);
          continue;
        }
        if (entry.text.trim() === '') issues.push(`${code}: ${key} text must be non-empty`);
        else if (!sameList(placeholders(entry.text), declared)) issues.push(`${code}: ${key} placeholders mismatch`);
        if (def.needsDescription === true && (typeof entry.description !== 'string' || entry.description.trim() === '')) {
          issues.push(`${code}: ${key} missing description`);
        }
        if (entry.description !== undefined) {
          if (entry.description.trim() === '') issues.push(`${code}: ${key} description must be non-empty`);
          else if (!sameList(placeholders(entry.description), declared)) issues.push(`${code}: ${key} description placeholders mismatch`);
        }
      }
    }
  }
  if (issues.length > 0) throw new Error(`catalog validation failed:\n  - ${issues.join('\n  - ')}`);
}

function toShellEntry(entry) {
  if (entry.kind === 'plural') return { ...entry.forms };
  return { text: entry.text, ...(entry.description !== undefined ? { description: entry.description } : {}) };
}

function buildArtifacts(defs, locales) {
  const localeCodes = [...locales.keys()].sort();
  const keys = [...defs.keys()].sort();
  const entries = keys.map((key) => {
    const def = defs.get(key);
    const params = Object.fromEntries(
      Object.entries(def.params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    const text = {};
    const description = {};
    for (const code of localeCodes) {
      const entry = locales.get(code).get(key);
      if (entry.kind === 'plural') text[code] = entry.forms.other;
      else {
        text[code] = entry.text;
        if (entry.description !== undefined && entry.description !== '') description[code] = entry.description;
      }
    }
    return {
      key,
      params,
      surface: def.surface,
      ...(def.needsDescription === true ? { needsDescription: true } : {}),
      ...(def.plural === true ? { plural: true } : {}),
      text,
      description,
    };
  });
  const shell = {
    version: 1,
    locales: localeCodes,
    messages: Object.fromEntries(
      keys.map((key) => [
        key,
        Object.fromEntries(localeCodes.map((code) => [code, toShellEntry(locales.get(code).get(key))])),
      ]),
    ),
  };
  return { localeCodes, entries, shell };
}

function collectReferencedKeys(keys) {
  const keySet = new Set(keys);
  const refs = new Set();
  // 调用点 key 语法与 KEY_RE 同源（define.ts 纪律：扫描/校验面须与本语法同源，段内允许驼峰与连字子段）；
  // callee 面=具名导入 key 消费口的本地名全集：msg/describe/userNotice（userNotice=§14 sidecar 铸造
  // 单源，首参同形 MessageKey——漏收即 sidecar 活键误判 unused）、`msg as x` 等别名（如 serve 域 cmsg）
  const KEY_SRC = '([a-z][a-z0-9]*(?:\\.[a-z][a-zA-Z0-9]*(?:-[a-zA-Z0-9]+)*){2,})';
  const IMPORT_RE = /import\s*\{([^}]+)\}\s*from\s*['"][^'"]*['"]/g;
  const refRegexOf = (src) => {
    const callees = new Set(['msg', 'describe', 'userNotice']);
    for (const m of src.matchAll(IMPORT_RE)) {
      for (const part of m[1].split(',')) {
        const a = part.trim().match(/^(msg|userNotice|describe)(?:\s+as\s+(\w+))?$/);
        if (a) callees.add(a[2] ?? a[1]);
      }
    }
    return new RegExp(`\\b(?:${[...callees].join('|')})\\s*\\(\\s*['"]${KEY_SRC}['"]`, 'g');
  };
  const walkDir = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name.startsWith('.')) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walkDir(p);
      else if (/\.(ts|tsx)$/.test(ent.name) && !/\.test\.(ts|tsx)$/.test(ent.name)) {
        const src = fs.readFileSync(p, 'utf8');
        for (const m of src.matchAll(refRegexOf(src))) {
          if (keySet.has(m[1])) refs.add(m[1]);
        }
      }
    }
  };
  walkDir(path.join(ROOT, 'src'));
  walkDir(path.join(ROOT, 'gui', 'src'));
  return refs;
}

function renderTs(localeCodes, entries) {
  // 千位级对象字面量并集的 subtype 归约复杂度超 TS 检查器上限（TS2590，语料 2300 键即触发）——
  // 分片常量各带 QueryIndexEntry 注解，把每次并集合成的规模钉在 CHUNK_SIZE，语料增长与检查器上限解耦；
  // 入口行仍逐行一个 `{`（scripts/i18n-sweep-coverage.mjs 的 indexPairSet 逐行解析不感知分片）。
  const CHUNK_SIZE = 800;
  const chunks = [];
  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    chunks.push(
      [
        `const INDEX_CHUNK_${chunks.length}: readonly QueryIndexEntry[] = [`,
        ...entries.slice(i, i + CHUNK_SIZE).map((entry) => `  ${JSON.stringify(entry)},`),
        '];',
      ].join('\n'),
    );
  }
  return [
    '// AUTO-GENERATED by scripts/i18n-build.mjs — do not edit by hand; run `pnpm gen:i18n`.',
    '// Source: src/i18n/messages/*.ts and src/i18n/locales/*.ts.',
    '// Keep one entry per line — scripts/i18n-sweep-coverage.mjs parses entries line-wise.',
    "import type { QueryIndexEntry } from '../types';",
    '',
    `export const I18N_LOCALES: readonly string[] = ${JSON.stringify(localeCodes)};`,
    '',
    ...chunks,
    '',
    `export const I18N_QUERY_INDEX: readonly QueryIndexEntry[] = [${chunks.map((_, i) => `...INDEX_CHUNK_${i}`).join(', ')}];`,
    '',
  ].join('\n');
}

function main() {
  const defs = readMessages();
  const locales = readLocales();
  validate(defs, locales);
  const { localeCodes, entries, shell } = buildArtifacts(defs, locales);
  const tsOut = renderTs(localeCodes, entries);
  const jsonOut = `${JSON.stringify(shell, null, 2)}\n`;
  if (CHECK) {
    const prevTs = fs.existsSync(OUT_TS) ? fs.readFileSync(OUT_TS, 'utf8') : '';
    const prevJson = fs.existsSync(OUT_JSON) ? fs.readFileSync(OUT_JSON, 'utf8') : '';
    if (prevTs !== tsOut || prevJson !== jsonOut) {
      console.error('i18n catalog artifacts are stale — run `pnpm gen:i18n` and commit src/i18n/generated/');
      process.exit(1);
    }
    console.log(`i18n catalog ok (${entries.length} keys, ${localeCodes.length} locales)`);
    return;
  }
  fs.mkdirSync(path.dirname(OUT_TS), { recursive: true });
  const changed = [OUT_TS, OUT_JSON].filter((file, index) => {
    const expected = index === 0 ? tsOut : jsonOut;
    return !fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== expected;
  });
  fs.writeFileSync(OUT_TS, tsOut, 'utf8');
  fs.writeFileSync(OUT_JSON, jsonOut, 'utf8');
  const refs = collectReferencedKeys([...defs.keys()]);
  const unused = [...defs.keys()].filter((key) => !refs.has(key)).sort();
  console.log(
    `i18n catalog ${changed.length > 0 ? 'written' : 'unchanged'} (${entries.length} keys, ${localeCodes.length} locales)` +
      (unused.length > 0 ? `; unused keys (migration backlog): ${unused.join(', ')}` : '; unused keys: none'),
  );
  // 同值键对提示（P4d 批E 裁定）：双语值对 (en, zh) 跨键全等的键组——canonical 共享键为正，
  // 认可域孪生为例外须逐组登记 p4d-inputs §二 终态清单；提示行非门禁、不阻断、不进 --check 语义。
  const byValuePair = new Map();
  for (const entry of entries) {
    const pairKey = JSON.stringify([entry.text.en, entry.text.zh]);
    const list = byValuePair.get(pairKey);
    if (list === undefined) byValuePair.set(pairKey, [entry]);
    else list.push(entry);
  }
  let sameValueGroups = 0;
  for (const list of byValuePair.values()) if (list.length >= 2) sameValueGroups++;
  console.log(`same-value key pairs: ${sameValueGroups} (see p4d-inputs §二)`);
}

try {
  main();
} catch (err) {
  console.error(`i18n build failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
