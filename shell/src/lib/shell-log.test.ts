import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installShellLog } from './shell-log';

describe('installShellLog', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('console 通道落盘到 userData/shell.log（幂等安装，含时间戳与级别）', () => {
    dir = mkdtempSync(join(tmpdir(), 'sx-shell-log-'));
    const file = installShellLog(dir);
    console.log('probe-info', 42);
    console.error('probe-error');
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('probe-info 42');
    expect(text).toContain('[error] probe-error');
    expect(text).toMatch(/^\[\d{4}-\d{2}-\d{2}T/gm);
  });
});
