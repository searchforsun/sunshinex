import * as fs from 'node:fs';
import * as path from 'node:path';
import { userConfigDir } from './env';

export function shimDir(): string { return path.join(userConfigDir(), 'bin'); }
function shQuote(s: string): string { return `'${s.replace(/'/g, `'\\''`)}'`; }
export function ensureCliShim(opts: { execPath: string; cliScript: string; electron: boolean }): void {
  const dir = shimDir();
  fs.mkdirSync(dir, { recursive: true });
  const shContent = `#!/bin/sh\n${opts.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : ''}exec ${shQuote(opts.execPath)} ${shQuote(opts.cliScript)} "$@"\n`;
  const shFile = path.join(dir, 'sunshinex');
  if (!fs.existsSync(shFile) || fs.readFileSync(shFile, 'utf8') !== shContent) fs.writeFileSync(shFile, shContent, 'utf8');
  if (process.platform !== 'win32') { try { fs.chmodSync(shFile, 0o755); } catch { /* ignore */ } }
  const cmdContent = `@echo off\r\n${opts.electron ? 'set ELECTRON_RUN_AS_NODE=1\r\n' : ''}"${opts.execPath}" "${opts.cliScript}" %*\r\n`;
  const cmdFile = path.join(dir, 'sunshinex.cmd');
  if (!fs.existsSync(cmdFile) || fs.readFileSync(cmdFile, 'utf8') !== cmdContent) fs.writeFileSync(cmdFile, cmdContent, 'utf8');
}
export function prependShimPath(env: NodeJS.ProcessEnv): void {
  const key = process.platform === 'win32' ? Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH' : 'PATH';
  const cur = env[key] ?? '';
  const dir = shimDir();
  if (cur.split(path.delimiter).includes(dir)) return;
  env[key] = cur === '' ? dir : `${dir}${path.delimiter}${cur}`;
}
