#!/usr/bin/env node
/**
 * P4d 批J 防复发守卫（双扫描面）——挂接 scripts/i18n-sweep-coverage.mjs --check 单命令面。
 *
 * 守卫① 禁词上屏扫描：扫 src/i18n/locales/*.ts 的「值」字符串（text / description / 复数形态；
 *   键名与源注释不扫）。词表 = spec §4.2.6 内部名（daemon、snapshot、slot、chain、steer、
 *   env 行、config-changed、slug；spec 字段名属语义面无固定词形，按人工评审）+ Task 4 裁定
 *   术语（快照/压缩块/会话链/系统段/SUNX/姓名/槽位；「快照」覆盖旧术语 指令快照/技能快照）。
 *   匹配前剥除 {param} 插值占位符（运行期替换、不上屏）；CLI 用法里的 <slot>/<槽位>/<slug>
 *   元变量是可见文本，计入命中。命中须逐条登记于 BANNED_EXEMPTIONS（key + 词 + locale + 理由，
 *   显式闭合、禁通配），否则 sweep --check 红。
 *
 * 守卫② gui/src 裸双语字面量扫描：扫 gui/src 非 test 源里双侧为字符串字面量的
 *   `{ en: '…', zh: '…' }` 对象（词库取值构造形态如 `{ en: texts?.text.en ?? key, … }` 及带
 *   插值模板串不算）。阈值 = GUI_LITERAL_BASELINE（只许降不许升；基线 0 = 任何新增即红）。
 *   CTX_LABELS 类 [en, zh] 元组不在 { en, zh } 字面量形态内（i18n-notice.ts 整文件 P5 退役）。
 *
 * 导出供测试与 sweep --check 消费：BANNED_TERMS / BANNED_EXEMPTIONS / GUI_LITERAL_BASELINE /
 *   scanLocaleBannedTerms(repoRoot) / scanGuiBilingualLiterals(repoRoot) / runGuards(repoRoot)。
 * 本模块不单独提供 CLI 入口——唯一命令面是 `node scripts/i18n-sweep-coverage.mjs --check`。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES_DIR = path.join('src', 'i18n', 'locales');
const GUI_SRC = path.join('gui', 'src');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-gui', 'build', '.git', '__tests__']);
const SKIP_FILE = /\.test\.(ts|tsx)$|\.d\.ts$/;
const PLACEHOLDER_RE = /\{[A-Za-z0-9_]+\}/g;

/** 禁词表：拉丁词按值内词边界（大小写不敏感），汉字词按子串；SUNX 为旧品牌写法（区分大小写 + 词边界，避开 SUNX_DIR 类常量）。 */
export const BANNED_TERMS = [
  // spec §4.2.6 内部名（英文）
  { id: 'daemon', re: /\bdaemon\b/i },
  { id: 'snapshot', re: /\bsnapshots?\b/i },
  { id: 'slot', re: /\bslots?\b/i },
  { id: 'chain', re: /\bchains?\b/i },
  { id: 'steer', re: /\bsteer(?:s|ed|ing)?\b/i },
  { id: 'config-changed', re: /\bconfig-changed\b/i },
  { id: 'env line', re: /\benv lines?\b/i },
  { id: 'slug', re: /\bslugs?\b/i },
  // Task 4 裁定旧术语（中文）
  { id: '快照', re: /快照/ },
  { id: '槽位', re: /槽位/ },
  { id: '压缩块', re: /压缩块/ },
  { id: '会话链', re: /会话链/ },
  { id: '系统段', re: /系统段/ },
  { id: '姓名', re: /姓名/ },
  { id: 'env 行', re: /env\s*行/ },
  // 旧品牌写法（Task 4 裁定）
  { id: 'SUNX', re: /\bSUNX\b/ },
];

/**
 * 禁词豁免清单：显式闭合数组，逐条 key + term + locale + reason（禁通配）。
 * 每条对应一个实测命中；命中不在表内即 sweep --check 红。
 */
export const BANNED_EXEMPTIONS = [
  // A. 同名异义（C 类：产品功能名词，Task 4 裁定）
  { key: 'tool.name.browser-snapshot', term: 'snapshot', locale: 'en', reason: 'C 类同名异义：浏览器页面快照（产品功能名词），非上下文管理快照（Task 4 裁定）' },
  { key: 'tool.name.browser-snapshot', term: '快照', locale: 'zh', reason: 'C 类同名异义：浏览器页面快照（产品功能名词），非上下文管理快照（Task 4 裁定）' },
  { key: 'tool.name.uia-snapshot', term: 'snapshot', locale: 'en', reason: 'C 类同名异义：界面快照（UIA snapshot 产品功能名词），非上下文管理快照（Task 4 裁定）' },
  { key: 'tool.name.uia-snapshot', term: '快照', locale: 'zh', reason: 'C 类同名异义：界面快照（UIA snapshot 产品功能名词），非上下文管理快照（Task 4 裁定）' },

  // B. CLI 用法/帮助/回执及技术组件名（后续文案裁定批处理）
  { key: 'cli.paths.daemon', term: 'daemon', locale: 'en', reason: 'CLI paths 输出的 daemon 目录路径标识（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.paths.daemon', term: 'daemon', locale: 'zh', reason: 'CLI paths 输出的 daemon 目录路径标识（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.usage.text', term: 'daemon', locale: 'en', reason: 'CLI --help 用法文本：daemon 技术组件名（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.usage.text', term: 'daemon', locale: 'zh', reason: 'CLI --help 用法文本：daemon 技术组件名（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.usage.text', term: 'slot', locale: 'en', reason: 'CLI --help 用法文本：prompts <slot> 元变量（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.usage.text', term: '槽位', locale: 'zh', reason: 'CLI --help 用法文本：prompts <槽位> 元变量与「槽位覆盖」技术用语（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.usage.text', term: 'slug', locale: 'en', reason: 'CLI --help 用法文本：projects <slug> 元变量（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.usage.text', term: 'slug', locale: 'zh', reason: 'CLI --help 用法文本：projects <slug> 元变量（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.usage.text', term: 'chain', locale: 'en', reason: 'CLI --help 用法文本：skills list 来源链（source chain）技术说明（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.prompts.usage', term: 'slot', locale: 'en', reason: 'CLI prompts 用法：<slot> 元变量（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.prompts.usage', term: '槽位', locale: 'zh', reason: 'CLI prompts 用法：<槽位> 元变量（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.prompts.deleteOk', term: '槽位', locale: 'zh', reason: 'CLI prompts 回执：提示词槽位覆盖既有技术用语（CLI 回执技术用语，后续文案裁定批处理）' },
  { key: 'cli.prompts.setOk', term: '槽位', locale: 'zh', reason: 'CLI prompts 回执：提示词槽位覆盖既有技术用语（CLI 回执技术用语，后续文案裁定批处理）' },
  { key: 'cli.projects.usage', term: 'slug', locale: 'en', reason: 'CLI projects 用法：<slug> 元变量（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'cli.projects.usage', term: 'slug', locale: 'zh', reason: 'CLI projects 用法：<slug> 元变量（CLI 帮助技术用语，后续文案裁定批处理）' },
  { key: 'shell.dialog.daemonStartFailed', term: 'daemon', locale: 'en', reason: '桌面壳告警：守护进程技术组件名 daemon（启动失败诊断，后续文案裁定批处理）' },
  { key: 'shell.dialog.daemonStartFailed', term: 'daemon', locale: 'zh', reason: '桌面壳告警：守护进程技术组件名 daemon（启动失败诊断，后续文案裁定批处理）' },
  { key: 'settings.permissions.warn.relativeDir', term: 'daemon', locale: 'en', reason: '相对路径解析基准说明中的 daemon 技术组件名（英文臂，后续文案裁定批处理）' },

  // C. 英文显示词留存（Task 4 裁定英文臂不入违规登记 + 值逐字红线；后续文案裁定批处理）
  { key: 'chat.ctx.chain', term: 'chain', locale: 'en', reason: 'Task 4 裁定英文显示词不进违规登记（上下文构成段名 en 臂留存），值逐字红线，后续文案裁定批处理' },
  { key: 'cmd.desc.btw', term: 'chain', locale: 'en', reason: 'fork 架构概念 main chain（Task 4 §4-C 归为架构概念非会话链显示词），英文臂留存' },
  { key: 'tui.help.line.btw', term: 'chain', locale: 'en', reason: 'fork 架构概念 main chain（Task 4 §4-C 归为架构概念非会话链显示词），英文臂留存' },
  { key: 'storage.cache.tool-outputs.desc', term: 'chain', locale: 'en', reason: 'Task 4 裁定英文显示词留存（设置说明英文臂，值逐字红线），后续文案裁定批处理' },
  { key: 'tui.context.note.compacted', term: 'chain', locale: 'en', reason: 'Task 4 裁定英文显示词留存（TUI 上下文注记 chain steps 英文臂），后续文案裁定批处理' },
  { key: 'tui.context.part.chain', term: 'chain', locale: 'en', reason: 'Task 4 §4-C 裁定 TUI 构成段名英文臂留存（session chain），值逐字红线，后续文案裁定批处理' },
  { key: 'tui.goal.resumeHint', term: 'chain', locale: 'en', reason: 'Task 4 裁定英文显示词留存（TUI 提示行英文臂），后续文案裁定批处理' },
  { key: 'tui.interrupt.interrupted', term: 'chain', locale: 'en', reason: 'Task 4 裁定英文显示词留存（TUI 提示行英文臂），后续文案裁定批处理' },
  { key: 'tui.session.sideThinking', term: 'chain', locale: 'en', reason: 'Task 4 裁定英文显示词留存（TUI 状态行英文臂），后续文案裁定批处理' },
  { key: 'tui.session.softReset', term: 'chain', locale: 'en', reason: 'Task 4 裁定英文显示词留存（TUI 横幅英文臂），后续文案裁定批处理' },
];

/** 守卫②阈值：gui/src 裸双语字面量对数基线（Task 3 settings-search 消表后实测 0，只许降不许升）。 */
export const GUI_LITERAL_BASELINE = 0;

function toPosix(p) {
  return p.split(path.sep).join('/');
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

function literalString(node) {
  const n = unwrap(node);
  return n !== undefined && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;
}

function objectLiteral(node) {
  const n = unwrap(node);
  return n !== undefined && ts.isObjectLiteralExpression(n) ? n : undefined;
}

function propName(prop) {
  return ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : undefined;
}

/** Visible text for ban-word matching: interpolation placeholders {param} never render literally. */
function visibleText(value) {
  return value.replace(PLACEHOLDER_RE, ' ');
}

function countMatches(re, text) {
  const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let count = 0;
  while (global.exec(text) !== null) count += 1;
  return count;
}

function resolveLocaleTable(sf) {
  let table;
  const resolve = (node) => {
    const n = unwrap(node);
    const direct = objectLiteral(n);
    if (direct !== undefined) return direct;
    if (n === undefined || !ts.isIdentifier(n)) return undefined;
    let found;
    const scan = (child) => {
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
      ts.forEachChild(child, scan);
    };
    scan(sf);
    return found;
  };
  const visit = (node) => {
    if (ts.isExportAssignment(node) && !node.isExportEquals) {
      const obj = resolve(node.expression);
      if (obj !== undefined) table = obj;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return table;
}

/** Parse one locale module's default export into [{ key, field, value }] (values only, never keys/comments). */
function parseLocaleEntries(file) {
  const source = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const table = resolveLocaleTable(sf);
  if (table === undefined) throw new Error(`locale table not found: ${file}`);
  const entries = [];
  for (const prop of table.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = propName(prop);
    if (key === undefined) continue;
    const direct = literalString(prop.initializer);
    if (direct !== undefined) {
      entries.push({ key, field: 'text', value: direct });
      continue;
    }
    const obj = objectLiteral(prop.initializer);
    if (obj === undefined) continue;
    for (const inner of obj.properties) {
      if (!ts.isPropertyAssignment(inner)) continue;
      const field = propName(inner);
      const value = literalString(inner.initializer);
      if (field !== undefined && value !== undefined) entries.push({ key, field, value });
    }
  }
  return entries;
}

function localeFiles(repoRoot) {
  const dir = path.join(repoRoot, LOCALES_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'index.ts')
    .sort();
}

/**
 * 守卫①扫描：locales 值字符串内的禁词命中（{param} 占位符剥除后匹配）。
 * 返回 { locales, scannedEntries, hits: [{ locale, key, field, term, occurrences, snippet }] }。
 */
export function scanLocaleBannedTerms(repoRoot = REPO) {
  const files = localeFiles(repoRoot);
  const locales = [];
  const hits = [];
  let scannedEntries = 0;
  for (const file of files) {
    const locale = file.slice(0, -3);
    locales.push(locale);
    for (const entry of parseLocaleEntries(path.join(repoRoot, LOCALES_DIR, file))) {
      scannedEntries += 1;
      const visible = visibleText(entry.value);
      for (const term of BANNED_TERMS) {
        const occurrences = countMatches(term.re, visible);
        if (occurrences === 0) continue;
        const snippet = visible.replace(/\s+/g, ' ').trim().slice(0, 96);
        hits.push({ locale, key: entry.key, field: entry.field, term: term.id, occurrences, snippet });
      }
    }
  }
  return { locales, scannedEntries, hits };
}

function walkGuiSrc(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkGuiSrc(p, out);
    else if (/\.(ts|tsx)$/.test(ent.name) && !SKIP_FILE.test(ent.name)) out.push(p);
  }
  return out;
}

/**
 * 守卫②扫描：gui/src 非 test 源里双侧字符串字面量的 `{ en, zh }` 对象。
 * 词库取值构造（`texts?.text.en ?? key`）与带插值模板串不是字面量，不计。
 * 返回 { filesScanned, hits: [{ file, line, en, zh }] }（file 为仓根相对 POSIX 路径）。
 */
export function scanGuiBilingualLiterals(repoRoot = REPO) {
  const files = walkGuiSrc(path.join(repoRoot, GUI_SRC)).sort();
  const hits = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const rel = toPosix(path.relative(repoRoot, file));
    const visit = (node) => {
      if (ts.isObjectLiteralExpression(node)) {
        let en;
        let zh;
        for (const prop of node.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const key = propName(prop);
          if (key === 'en') {
            const value = literalString(prop.initializer);
            if (value !== undefined) en = value;
          }
          if (key === 'zh') {
            const value = literalString(prop.initializer);
            if (value !== undefined) zh = value;
          }
        }
        if (en !== undefined && zh !== undefined) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          hits.push({ file: rel, line: line + 1, en, zh });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { filesScanned: files.length, hits };
}

function validateExemptions() {
  const violations = [];
  const termIds = new Set(BANNED_TERMS.map((t) => t.id));
  const seen = new Set();
  for (const ex of BANNED_EXEMPTIONS) {
    const label = `${ex?.locale ?? '?'}/${ex?.key ?? '?'}/${ex?.term ?? '?'}`;
    if (typeof ex?.key !== 'string' || ex.key.trim() === '') violations.push(`${label}: key must be non-empty`);
    if (typeof ex?.term !== 'string' || !termIds.has(ex.term)) violations.push(`${label}: term must be in BANNED_TERMS`);
    if (typeof ex?.locale !== 'string' || ex.locale.trim() === '') violations.push(`${label}: locale must be non-empty`);
    if (typeof ex?.reason !== 'string' || ex.reason.trim() === '') violations.push(`${label}: reason must be non-empty`);
    const id = `${ex?.locale}\u0000${ex?.key}\u0000${ex?.term}`;
    if (seen.has(id)) violations.push(`${label}: duplicate exemption`);
    seen.add(id);
  }
  return violations;
}

/**
 * 两守卫汇总（sweep --check 消费）：命中对照显式豁免清单，裸字面量对照基线阈值。
 * 返回 { banned, literals, ok }；ok=false 时调用方报红退出。
 */
export function runGuards(repoRoot = REPO) {
  const localeScan = scanLocaleBannedTerms(repoRoot);
  const exemptionViolations = validateExemptions();
  const exemptIds = new Set(BANNED_EXEMPTIONS.map((e) => `${e.locale}\u0000${e.key}\u0000${e.term}`));
  const hitIds = new Set(localeScan.hits.map((h) => `${h.locale}\u0000${h.key}\u0000${h.term}`));
  const exempted = [];
  const violations = [];
  for (const hit of localeScan.hits) {
    const id = `${hit.locale}\u0000${hit.key}\u0000${hit.term}`;
    if (exemptIds.has(id)) exempted.push(hit);
    else violations.push(hit);
  }
  const unusedExemptions = BANNED_EXEMPTIONS.filter(
    (e) => !hitIds.has(`${e.locale}\u0000${e.key}\u0000${e.term}`),
  );
  const literalScan = scanGuiBilingualLiterals(repoRoot);
  const literalViolations = literalScan.hits.length > GUI_LITERAL_BASELINE ? literalScan.hits : [];
  return {
    banned: {
      locales: localeScan.locales,
      scannedEntries: localeScan.scannedEntries,
      hits: localeScan.hits,
      exempted,
      violations,
      unusedExemptions,
      exemptionViolations,
    },
    literals: {
      filesScanned: literalScan.filesScanned,
      baseline: GUI_LITERAL_BASELINE,
      hits: literalScan.hits,
      violations: literalViolations,
    },
    ok: violations.length === 0 && exemptionViolations.length === 0 && literalViolations.length === 0,
  };
}
