import * as fs from 'node:fs';
import * as path from 'node:path';
import { isWithin } from '../paths';
import { userConfigDir } from './env';

const SPEC_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$/;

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
