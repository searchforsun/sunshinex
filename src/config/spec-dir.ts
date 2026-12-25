import * as fs from 'node:fs';
import * as path from 'node:path';
import { isWithin } from '../paths';
import { userConfigDir } from './env';

const SPEC_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$/;
export const SPEC_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function specDir(): string { return path.join(userConfigDir(), 'tmp'); }
export function specFileNameOk(name: string): boolean { return SPEC_NAME_RE.test(name); }
export function ensureSpecDir(): string {
  const dir = specDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
function realOrResolved(p: string): string {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}
export function resolveSpecFile(raw: string): { ok: true; file: string } | { ok: false; code: 'SPEC_FILE_FORBIDDEN' | 'INVALID_ARG'; error: string } {
  const dir = specDir();
  const file = path.resolve(raw);
  if (!isWithin(path.resolve(dir), file) || path.dirname(file) !== path.resolve(dir) || !specFileNameOk(path.basename(file))) {
    return { ok: false, code: 'SPEC_FILE_FORBIDDEN', error: `spec file must be a direct .json child of ${dir}` };
  }
  if (!fs.existsSync(file)) return { ok: false, code: 'INVALID_ARG', error: `spec file not found: ${file}` };
  const st = fs.lstatSync(file);
  if (st.isSymbolicLink() || !st.isFile()) return { ok: false, code: 'SPEC_FILE_FORBIDDEN', error: `spec file must be a regular file: ${file}` };
  if (!isWithin(realOrResolved(dir), realOrResolved(file))) return { ok: false, code: 'SPEC_FILE_FORBIDDEN', error: `spec file resolves outside ${dir}` };
  return { ok: true, file };
}
export function consumeSpecFile(file: string): void {
  try { fs.unlinkSync(file); } catch { /* best effort */ }
}

/** 递归删除单条目：符号链接只删链接本身（unlink），绝不跟入目标目录；子项失败忽略、父目录清理继续 */
function removeEntryNoFollow(full: string): boolean {
  const st = fs.lstatSync(full);
  if (!st.isDirectory() || st.isSymbolicLink()) {
    fs.unlinkSync(full);
    return true;
  }
  for (const name of fs.readdirSync(full)) {
    try { removeEntryNoFollow(path.join(full, name)); } catch { /* ignore per-child failures */ }
  }
  fs.rmdirSync(full);
  return true;
}

/** specDir 残留清理（spec §2.2）：删除直接子项中 mtime 超过 maxAgeMs 的文件/插件草稿目录（递归）；
 *  尽力非致命（读不到目录/单项失败一律忽略），符号链接仅删链接不跟入；只作用于 specDir 直接子项。 */
export function sweepSpecDir(maxAgeMs: number = SPEC_MAX_AGE_MS): number {
  const dir = specDir();
  let entries: fs.Dirent[];
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) return 0;
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      const st = fs.lstatSync(full);
      if (st.mtimeMs >= cutoff) continue;
      if (removeEntryNoFollow(full)) removed++;
    } catch {
      /* best effort: 单项失败不阻断其余清理 */
    }
  }
  return removed;
}
