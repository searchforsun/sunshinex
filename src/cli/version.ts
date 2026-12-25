import { readFileSync } from 'node:fs';
import path from 'node:path';

declare const __SUNSHINEX_CLI_VERSION__: string | undefined;

export function cliVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version?: string };
    if (typeof pkg.version === 'string' && pkg.version !== '') return pkg.version;
  } catch { /* packaged bundle: no package.json beside dist */ }
  return typeof __SUNSHINEX_CLI_VERSION__ === 'string' ? __SUNSHINEX_CLI_VERSION__ : 'unknown';
}
