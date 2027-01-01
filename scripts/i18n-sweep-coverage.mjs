#!/usr/bin/env node
/**
 * P4c sweep accounting: site-count allowlist + per-file value-fidelity coverage.
 *
 * Sweep domain: an EXPLICIT LIST — the gui/src, src/tui and src/cli trees plus the
 * enumerated src-root files in SRC_ROOT_FILES. NO blanket src/ walk: src/harness/prompts,
 * src/serve, src/session etc. are prompt/chain/daemon faces (AGENTS.md §14 — chain output
 * is English monolingual) and must never enter the scan domain; extend SRC_ROOT_FILES
 * explicitly, never widen the walk. The i18n runtime faces (src/i18n/** — locales/messages/
 * generated catalogs, validate/format/render helpers) are out of domain too: they define or
 * generate the runtime, none is a migration surface.
 *
 * Usage:
 *   node scripts/i18n-sweep-coverage.mjs --sites
 *       JSON { "<repo-relative path>": <\bt\( count> } over the sweep domain (count-0 files omitted).
 *   node scripts/i18n-sweep-coverage.mjs --pairs --file <path>
 *       JSON (en, zh) pair array for one file (accepts repo-relative `gui/src/x.tsx`,
 *       `src/tui/x.ts`, `src/cli/x.ts` or a listed src-root file, or a domain-relative
 *       shorthand), extracted by this script's own TS AST scanner.
 *   node scripts/i18n-sweep-coverage.mjs --coverage [--file <path>]... [--manifest <path>]
 *       Per-file value-fidelity report over the sweep domain, or only over the --file files
 *       when given (repeatable): every extracted pair is EXEMPT when its file is listed in
 *       the manifest `exempt` map, else COVERED when some I18N_QUERY_INDEX entry has the
 *       exact same (text.en, text.zh), else UNCOVERED and listed. Global mid-sweep uncovered
 *       pairs are expected; a batch runs --coverage --file <its files> and asserts zero
 *       uncovered on them. --manifest reads the exempt map from a manifest copy (default:
 *       the committed src/i18n/sweep-manifest.json).
 *   node scripts/i18n-sweep-coverage.mjs --check [--manifest <path>]
 *       Asserts the manifest (default: src/i18n/sweep-manifest.json) `files` counts equal
 *       the measured --sites counts exactly (two-way) and the manifest schema is valid;
 *       exit 1 with a diff-style report. --check is also the single command surface for
 *       the two P4d 批J recurrence guards (scripts/i18n-guards.mjs): ① locale-value
 *       ban-word scan (explicit key+term+locale+reason exemption ledger, two-way equal:
 *       unlisted hit or unused exemption both fail) and ② gui/src bare bilingual literal
 *       `{ en, zh }` scan (threshold = shrink-only baseline 0); guard violations also
 *       exit 1 after the manifest line.
 */
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGuards } from './i18n-guards.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUI_SRC = path.join(REPO, 'gui', 'src');
const TUI_DIR = path.join(REPO, 'src', 'tui');
const CLI_DIR = path.join(REPO, 'src', 'cli');
const MANIFEST = path.join(REPO, 'src', 'i18n', 'sweep-manifest.json');
const QUERY_INDEX_TS = path.join(REPO, 'src', 'i18n', 'generated', 'catalog.generated.ts');
const SITE_RE = /\bt\(/g;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-gui', 'build', '.git', '__tests__']);
const SKIP_FILE = /\.test\.(ts|tsx)$|\.d\.ts$/;
/**
 * Enumerated src-root engine/display faces swept alongside the three walked trees.
 * Extension point for batches: add files here explicitly — a blanket src/ walk is
 * forbidden (prompt/chain/daemon faces must never enter the scan domain, AGENTS.md §14).
 */
const SRC_ROOT_FILES = [
  'src/catalog/providers.ts',
  'src/catalog/io.ts',
  'src/catalog/permissions.ts',
  'src/loop/engine.ts',
  'src/graph/engine.ts',
  'src/graph/nodes.ts',
  'src/graph/templates.ts',
  'src/harness/guardrail.ts',
  'src/harness/reactor.ts',
  'src/config/settings.ts',
  'src/model/adapter.ts',
];
/** Out-of-domain faces: exact repo-relative paths, or 'dir/' prefixes. The i18n runtime
 *  facade set can never be walked in (explicit-list domain) but doubles as the
 *  resolveSweepFile rejection guard, so a --file pointing at it fails with a domain
 *  message instead of a miss. */
const OUT_OF_DOMAIN = new Set([
  'gui/src/i18n.ts',
  'src/i18n/index.ts',
  'src/i18n/validate.ts',
  'src/i18n/format.ts',
  'src/i18n/catalog.ts',
  'src/i18n/render.ts',
  'src/i18n/define.ts',
  'src/i18n/sweep-manifest.json',
  'src/i18n/locales/',
  'src/i18n/messages/',
  'src/i18n/generated/',
]);
const USAGE = 'usage: i18n-sweep-coverage.mjs --sites | --pairs --file <path> | --coverage [--file <path>]... [--manifest <path>] | --check [--manifest <path>]';

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(ent.name) && !SKIP_FILE.test(ent.name)) out.push(p);
  }
  return out;
}

function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return undefined;
}

/** Extract static UI pairs from a source file: `{ en: '...', zh: '...' }` literals (the legacy `t(en, zh)` call scan arm remains for --pairs semantics after the P5 t-bridge retirement). */
function scanFile(file) {
  const source = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const pairs = [];
  const add = (en, zh) => {
    if (en !== undefined && zh !== undefined && en !== '' && zh !== '') pairs.push({ en, zh });
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't' && node.arguments.length >= 2) {
      add(literalText(node.arguments[0]), literalText(node.arguments[1]));
    }
    if (ts.isObjectLiteralExpression(node)) {
      let en;
      let zh;
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : undefined;
        if (key === 'en') en = literalText(prop.initializer);
        if (key === 'zh') zh = literalText(prop.initializer);
      }
      add(en, zh);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return pairs;
}

/** Out-of-domain check: exact entry hit or directory-prefix entry ('dir/'). */
function isOutOfDomain(rel) {
  if (OUT_OF_DOMAIN.has(rel)) return true;
  for (const entry of OUT_OF_DOMAIN) {
    if (entry.endsWith('/') && rel.startsWith(entry)) return true;
  }
  return false;
}

/** Sweep-domain membership for a repo-relative POSIX path (mirrors domainFiles()). */
function inSweepDomain(rel) {
  if (isOutOfDomain(rel) || SKIP_FILE.test(rel)) return false;
  return (
    SRC_ROOT_FILES.includes(rel) ||
    rel.startsWith('gui/src/') ||
    rel.startsWith('src/tui/') ||
    rel.startsWith('src/cli/')
  );
}

/** Sweep domain files keyed repo-relatively (POSIX), sorted. Explicit-list domain:
 *  three walked trees + the enumerated src-root files; no blanket src/ walk. */
function domainFiles() {
  const walked = [...walk(GUI_SRC), ...walk(TUI_DIR), ...walk(CLI_DIR)];
  const enumerated = SRC_ROOT_FILES
    .map((rel) => path.join(REPO, rel))
    .filter((p) => fs.existsSync(p) && fs.statSync(p).isFile());
  return [...walked, ...enumerated]
    .map((p) => toPosix(path.relative(REPO, p)))
    .filter((rel) => !isOutOfDomain(rel))
    .sort();
}

function siteCounts() {
  const counts = {};
  for (const rel of domainFiles()) {
    const n = (fs.readFileSync(path.join(REPO, rel), 'utf8').match(SITE_RE) ?? []).length;
    if (n > 0) counts[rel] = n;
  }
  return counts;
}

/** Resolve a --file argument into the sweep domain: repo-relative (`gui/src/x.tsx`,
 *  `src/tui/x.ts`, `src/cli/x.ts`, a listed src-root file) or domain-relative shorthand. */
function resolveSweepFile(arg) {
  const candidates = arg.startsWith('gui/') || arg.startsWith('src/')
    ? [arg]
    : [`gui/src/${arg}`, `src/tui/${arg}`, `src/cli/${arg}`];
  for (const rel of candidates) {
    const abs = path.resolve(REPO, rel);
    const relPosix = toPosix(path.relative(REPO, abs));
    if (!relPosix.startsWith('..') && fs.existsSync(abs) && fs.statSync(abs).isFile() && inSweepDomain(relPosix)) return relPosix;
  }
  console.error(`--file must resolve to a sweep-domain source file (gui/src, src/tui, src/cli or a listed src-root file; repo-relative "src/tui/<path>" or domain-relative "<path>"); got: ${arg}`);
  process.exit(1);
}

/** Parse argv: exactly one mode flag; --file/--manifest validated against the chosen mode. */
function parseArgv(argv) {
  const MODES = new Set(['--sites', '--pairs', '--coverage', '--check']);
  const modes = [];
  const files = [];
  let manifest = MANIFEST;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (MODES.has(arg)) {
      modes.push(arg);
    } else if (arg === '--file' || arg === '--manifest') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) {
        console.error(`${arg} requires a value\n${USAGE}`);
        process.exit(1);
      }
      if (arg === '--file') files.push(value);
      else manifest = path.isAbsolute(value) ? value : path.join(REPO, value);
    } else {
      console.error(`unexpected argument "${arg}"\n${USAGE}`);
      process.exit(1);
    }
  }
  if (modes.length !== 1) {
    console.error(`exactly one mode flag is required\n${USAGE}`);
    process.exit(1);
  }
  const mode = modes[0];
  if ((mode === '--sites' || mode === '--check') && files.length > 0) {
    console.error(`--file applies to --pairs/--coverage only\n${USAGE}`);
    process.exit(1);
  }
  if ((mode === '--sites' || mode === '--pairs') && manifest !== MANIFEST) {
    console.error(`--manifest applies to --check/--coverage only\n${USAGE}`);
    process.exit(1);
  }
  if (mode === '--pairs' && files.length !== 1) {
    console.error(`--pairs requires exactly one --file <path>\n${USAGE}`);
    process.exit(1);
  }
  return { mode, files, manifest };
}

/** (en, zh) pairs of I18N_QUERY_INDEX entries in the generated catalog, as a lookup set. */
function indexPairSet() {
  const source = fs.readFileSync(QUERY_INDEX_TS, 'utf8');
  const set = new Set();
  for (const line of source.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    let entry;
    try {
      entry = JSON.parse(trimmed.replace(/,\s*$/, ''));
    } catch {
      console.error(`unreadable I18N_QUERY_INDEX entry in ${toPosix(path.relative(REPO, QUERY_INDEX_TS))}: ${trimmed.slice(0, 80)}`);
      process.exit(1);
    }
    if (entry && entry.text && typeof entry.text.en === 'string' && typeof entry.text.zh === 'string') {
      set.add(`${entry.text.en}\u0000${entry.text.zh}`);
    }
  }
  return set;
}

/**
 * Per-file value-fidelity report. Each pair lands in exactly one bucket:
 * exempt (file in manifest.exempt) → covered (index value hit) → uncovered.
 * Invariant: pairs === covered + exempt + uncovered.length (per file and in summary).
 */
function coverageReport(manifestPath, fileFilter) {
  const manifest = readManifest(manifestPath);
  const exemptFiles = new Set(
    typeof manifest.exempt === 'object' && manifest.exempt !== null ? Object.keys(manifest.exempt) : [],
  );
  const coveredPairs = indexPairSet();
  const scope = fileFilter.length > 0 ? [...new Set(fileFilter.map(resolveSweepFile))].sort() : domainFiles();
  const files = {};
  const summary = { files: 0, pairs: 0, covered: 0, exempt: 0, uncovered: 0 };
  for (const rel of scope) {
    const pairs = scanFile(path.join(REPO, rel));
    if (pairs.length === 0) continue;
    const entry = { pairs: pairs.length, covered: 0, exempt: 0, uncovered: [] };
    if (exemptFiles.has(rel)) {
      entry.exempt = pairs.length;
    } else {
      for (const p of pairs) {
        if (coveredPairs.has(`${p.en}\u0000${p.zh}`)) entry.covered += 1;
        else entry.uncovered.push(p);
      }
    }
    files[rel] = entry;
    summary.files += 1;
    summary.pairs += entry.pairs;
    summary.covered += entry.covered;
    summary.exempt += entry.exempt;
    summary.uncovered += entry.uncovered.length;
  }
  return { files, summary };
}

function readManifest(manifestPath) {
  let raw;
  try {
    raw = fs.readFileSync(manifestPath, 'utf8');
  } catch {
    console.error(`sweep manifest missing: ${toPosix(path.relative(REPO, manifestPath))}`);
    process.exit(1);
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    console.error(`sweep manifest is not valid JSON: ${e.message}`);
    process.exit(1);
  }
}

function manifestViolations(manifest, measured) {
  const violations = [];
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    return ['manifest must be a JSON object'];
  }
  const known = new Set(['files', 'exempt']);
  for (const key of Object.keys(manifest)) {
    if (!known.has(key)) violations.push(`unknown manifest key "${key}" (schema: files, exempt)`);
  }
  const files = manifest.files;
  if (typeof files !== 'object' || files === null || Array.isArray(files)) {
    return [...violations, 'manifest.files must be an object of "<sweep-domain path>": <count>'];
  }
  for (const [file, count] of Object.entries(files)) {
    if (!Number.isInteger(count) || count <= 0) violations.push(`manifest.files["${file}"] must be a positive integer, got ${JSON.stringify(count)}`);
  }
  const exempt = manifest.exempt;
  if (typeof exempt !== 'object' || exempt === null || Array.isArray(exempt)) {
    violations.push('manifest.exempt must be an object of "<file>": "<reason>"');
  } else {
    for (const [file, reason] of Object.entries(exempt)) {
      if (typeof reason !== 'string' || reason.trim() === '') violations.push(`manifest.exempt["${file}"] must be a non-empty reason string`);
    }
  }
  const listed = typeof files === 'object' && files !== null ? files : {};
  const keys = new Set([...Object.keys(measured), ...Object.keys(listed)]);
  for (const file of [...keys].sort()) {
    const mine = measured[file];
    const theirs = listed[file];
    if (theirs === undefined) violations.push(`+ ${file}: measured ${mine} sites, absent from manifest.files`);
    else if (mine === undefined) violations.push(`- ${file}: manifest lists ${theirs} sites, file now measures 0 (gone or migrated out of domain)`);
    else if (mine !== theirs) violations.push(`~ ${file}: manifest ${theirs} vs measured ${mine}`);
  }
  return violations;
}

function main() {
  const { mode, files, manifest } = parseArgv(process.argv.slice(2));
  if (mode === '--sites') {
    console.log(JSON.stringify(siteCounts(), null, 2));
    return;
  }
  if (mode === '--pairs') {
    console.log(JSON.stringify(scanFile(path.join(REPO, resolveSweepFile(files[0]))), null, 1));
    return;
  }
  if (mode === '--coverage') {
    console.log(JSON.stringify(coverageReport(manifest, files), null, 1));
    return;
  }
  // --check
  const measured = siteCounts();
  const violations = manifestViolations(readManifest(manifest), measured);
  if (violations.length > 0) {
    console.error(`sweep manifest does not match measured sweep-domain \\bt\\( sites (${violations.length} violation(s)):`);
    for (const v of violations) console.error(`  ${v}`);
    console.error('sweep manifest is shrink-only: update counts after each migrated batch, never add sites.');
    process.exit(1);
  }
  const count = Object.values(measured);
  console.log(`sweep sites ok (${count.length} files, ${count.reduce((a, b) => a + b, 0)} sites; manifest two-way equal)`);

  const guards = runGuards(REPO);
  if (!guards.ok) {
    const lines = [];
    for (const v of guards.banned.exemptionViolations) lines.push(`  ! invalid exemption: ${v}`);
    for (const h of guards.banned.violations) {
      lines.push(`  banned term "${h.term}" in [${h.locale}] ${h.key} [${h.field}] x${h.occurrences}: ${h.snippet}`);
    }
    for (const h of guards.banned.unusedExemptions) {
      lines.push(`  unused exemption: [${h.locale}] ${h.key} "${h.term}" — ${h.reason}`);
    }
    for (const h of guards.literals.violations) {
      lines.push(`  gui literal ${h.file}:${h.line} { en: ${JSON.stringify(h.en)}, zh: ${JSON.stringify(h.zh)} }`);
    }
    console.error(`i18n guards failed (${lines.length} violation(s)):`);
    for (const line of lines) console.error(line);
    console.error(
      'banned-term hits must be fixed in copy or listed explicitly in scripts/i18n-guards.mjs BANNED_EXEMPTIONS (key + term + locale + reason); ' +
        'unused exemptions must be removed from BANNED_EXEMPTIONS; gui/src bare bilingual literals must reference the message catalog.',
    );
    process.exit(1);
  }
  console.log(
    `banned-term guard ok (${guards.banned.scannedEntries} locale entries; ${guards.banned.hits.length} hits: ${guards.banned.exempted.length} exempted, 0 unexempted)`,
  );
  console.log(
    `gui-literal guard ok (${guards.literals.filesScanned} gui/src files; ${guards.literals.hits.length} literal pairs <= baseline ${guards.literals.baseline})`,
  );
}

main();
