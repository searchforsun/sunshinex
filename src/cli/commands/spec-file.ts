import * as fs from 'node:fs';
import { consumeSpecFile, resolveSpecFile } from '../../config/spec-dir';

const MAX_SPEC_BYTES = 1024 * 1024;

export function loadSpecFile(
  rawPath: string,
  consume: boolean,
  allowedKeys?: readonly string[],
): { ok: true; spec: Record<string, unknown> } | { ok: false; code: string; error: string } {
  const resolved = resolveSpecFile(rawPath);
  if (!resolved.ok) return resolved;
  let text: string;
  try {
    const size = fs.statSync(resolved.file).size;
    if (size > MAX_SPEC_BYTES) return { ok: false, code: 'SPEC_INVALID', error: `spec file exceeds ${MAX_SPEC_BYTES} bytes` };
    text = fs.readFileSync(resolved.file, 'utf8');
  } catch (e) {
    return { ok: false, code: 'SPEC_INVALID', error: e instanceof Error ? e.message : String(e) };
  }
  if (consume) consumeSpecFile(resolved.file);
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { ok: false, code: 'SPEC_INVALID', error: 'spec file is not valid JSON' }; }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'SPEC_INVALID', error: 'spec must be a JSON object' };
  }
  const spec = parsed as Record<string, unknown>;
  if (allowedKeys !== undefined) {
    const bad = Object.keys(spec).find((k) => !allowedKeys.includes(k));
    if (bad !== undefined) return { ok: false, code: 'SPEC_INVALID', error: `unknown spec field: ${bad}` };
  }
  return { ok: true, spec };
}
