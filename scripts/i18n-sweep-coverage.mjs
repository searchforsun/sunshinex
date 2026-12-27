#!/usr/bin/env node
/**
 * P4b GUI sweep accounting: site-count allowlist + per-file value-fidelity coverage.
 *
 * Sweep domain: gui/src non-test .ts/.tsx files. The gui i18n runtime facade files
 * (i18n.ts, i18n-notice.ts) are out of domain: i18n.ts carries `\bt\(` mentions in its
 * doc comment only (zero call sites; it defines msg/describe/entryTexts over the main-repo
 * facade) and i18n-notice.ts has zero matches — neither is a migration surface.
 *
 * Usage:
 *   node scripts/i18n-sweep-coverage.mjs --sites
 *       JSON { "<repo-relative path>": <\bt\( count> } over the sweep domain (count-0 files omitted).
 *   node scripts/i18n-sweep-coverage.mjs --pairs --file <path>
 *       JSON (en, zh) pair array for one file (accepts repo-relative `gui/src/x.tsx` or
 *       gui/src-relative `src/x.tsx`), extracted by the shared TS AST scanner from i18n-catalog.mjs.
 *   node scripts/i18n-sweep-coverage.mjs --coverage
 *       Per-file value-fidelity report: every extracted pair is COVERED when some
 *       I18N_QUERY_INDEX entry has the exact same (text.en, text.zh); uncovered pairs are
 *       listed. Mid-sweep uncovered pairs are expected; batches assert per-file all-covered.
 *   node scripts/i18n-sweep-coverage.mjs --check
 *       Asserts src/i18n/sweep-manifest.json `files` counts equal the measured --sites counts
 *       exactly (two-way) and the manifest schema is valid; exit 1 with a diff-style report.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanFile } from './i18n-catalog.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUI_SRC = path.join(REPO, 'gui', 'src');
const MANIFEST = path.join(REPO, 'src', 'i18n', 'sweep-manifest.json');
const QUERY_INDEX_TS = path.join(REPO, 'src', 'i18n', 'generated', 'catalog.generated.ts');
const SITE_RE = /\bt\(/g;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-gui', 'build', '.git', '__tests__']);
const SKIP_FILE = /\.test\.(ts|tsx)$|\.d\.ts$/;
const OUT_OF_DOMAIN = new Set(['gui/src/i18n.ts', 'gui/src/i18n-notice.ts']);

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

/** Sweep domain files keyed repo-relatively (POSIX), sorted. */
function domainFiles() {
  return walk(GUI_SRC)
    .map((p) => toPosix(path.relative(REPO, p)))
    .filter((rel) => !OUT_OF_DOMAIN.has(rel))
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

/** Resolve a --file argument (repo-relative `gui/src/x` or gui/src-relative `x`) into the sweep domain. */
function resolveGuiFile(arg) {
  const candidates = arg.startsWith('gui/') ? [arg] : [`gui/src/${arg}`];
  for (const rel of candidates) {
    const relPosix = toPosix(rel);
    const abs = path.join(REPO, relPosix);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile() && abs.startsWith(GUI_SRC)) return relPosix;
  }
  console.error(`--file must resolve to a gui/src source file (repo-relative "gui/src/<path>" or gui/src-relative "<path>"); got: ${arg}`);
  process.exit(1);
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

function coverageReport() {
  const coveredPairs = indexPairSet();
  const files = {};
  const summary = { files: 0, pairs: 0, covered: 0, uncovered: 0 };
  for (const rel of domainFiles()) {
    const pairs = scanFile(path.join(REPO, rel));
    if (pairs.length === 0) continue;
    const uncovered = pairs.filter((p) => !coveredPairs.has(`${p.en}\u0000${p.zh}`));
    files[rel] = { pairs: pairs.length, covered: pairs.length - uncovered.length, uncovered };
    summary.files += 1;
    summary.pairs += pairs.length;
    summary.covered += pairs.length - uncovered.length;
    summary.uncovered += uncovered.length;
  }
  return { files, summary };
}

function readManifest() {
  let raw;
  try {
    raw = fs.readFileSync(MANIFEST, 'utf8');
  } catch {
    console.error(`sweep manifest missing: ${toPosix(path.relative(REPO, MANIFEST))}`);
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
    return [...violations, 'manifest.files must be an object of "<gui/src path>": <count>'];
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
  const argv = process.argv.slice(2);
  if (argv.includes('--sites')) {
    console.log(JSON.stringify(siteCounts(), null, 2));
    return;
  }
  const fileFlag = argv.indexOf('--file');
  if (argv.includes('--pairs')) {
    const arg = fileFlag >= 0 ? argv[fileFlag + 1] : undefined;
    if (!arg) {
      console.error('--pairs requires --file <path>');
      process.exit(1);
    }
    const rel = resolveGuiFile(arg);
    console.log(JSON.stringify(scanFile(path.join(REPO, rel)), null, 1));
    return;
  }
  if (argv.includes('--coverage')) {
    console.log(JSON.stringify(coverageReport(), null, 1));
    return;
  }
  if (argv.includes('--check')) {
    const violations = manifestViolations(readManifest(), siteCounts());
    if (violations.length > 0) {
      console.error(`sweep manifest does not match measured gui/src \\bt\\( sites (${violations.length} violation(s)):`);
      for (const v of violations) console.error(`  ${v}`);
      console.error('sweep manifest is shrink-only: update counts after each migrated batch, never add sites.');
      process.exit(1);
    }
    const counts = siteCounts();
    const files = Object.keys(counts).length;
    const sites = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(`sweep sites ok (${files} files, ${sites} sites; manifest two-way equal)`);
    return;
  }
  console.error('usage: i18n-sweep-coverage.mjs --sites | --pairs --file <path> | --coverage | --check');
  process.exit(1);
}

main();
