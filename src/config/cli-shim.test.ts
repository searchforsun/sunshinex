import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ensureCliShim, prependShimPath, shimDir } from './cli-shim';

function withCfg(fn: (cfg: string) => void): void {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'clishim-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try { fn(cfg); } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
}

test('ensureCliShim 生成 sh 与 cmd 启动器（electron 模式带 ELECTRON_RUN_AS_NODE）', () => {
  withCfg(() => {
    ensureCliShim({ execPath: '/Applications/Sunshinex.app/Contents/MacOS/Sunshinex', cliScript: '/res/app-dist/cli.cjs', electron: true });
    ensureCliShim({ execPath: '/Applications/Sunshinex.app/Contents/MacOS/Sunshinex', cliScript: '/res/app-dist/cli.cjs', electron: true }); // 幂等
    const sh = fs.readFileSync(path.join(shimDir(), 'sunshinex'), 'utf8');
    assert.ok(sh.includes('ELECTRON_RUN_AS_NODE=1'));
    assert.ok(sh.includes('/res/app-dist/cli.cjs'));
    const cmd = fs.readFileSync(path.join(shimDir(), 'sunshinex.cmd'), 'utf8');
    assert.ok(cmd.includes('setlocal'));
    assert.ok(cmd.includes('set "ELECTRON_RUN_AS_NODE=1"'));
    assert.ok(cmd.includes('endlocal & exit /b %SX_EXIT%'));
    assert.equal(/\r\nset ELECTRON_RUN_AS_NODE=1\r\n/.test(cmd), false, 'set 不得脱离 setlocal 作用域泄漏给调用方');
    assert.ok(cmd.includes('cli.cjs'));
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    prependShimPath(env);
    assert.equal(env.PATH, `${shimDir()}${path.delimiter}/usr/bin`);
  });
});

test('ensureCliShim 非 electron 模式直起 node；sh 单引号转义；内容变化重写', () => {
  withCfg(() => {
    const exe = "/opt/it's/node";
    ensureCliShim({ execPath: exe, cliScript: '/home/u/app/dist/cli/index.js', electron: false });
    const sh = fs.readFileSync(path.join(shimDir(), 'sunshinex'), 'utf8');
    assert.equal(sh, `#!/bin/sh\nexec '/opt/it'\\''s/node' '/home/u/app/dist/cli/index.js' "$@"\n`);
    assert.equal(sh.includes('ELECTRON_RUN_AS_NODE'), false);
    const cmd = fs.readFileSync(path.join(shimDir(), 'sunshinex.cmd'), 'utf8');
    assert.equal(cmd, `@echo off\r\n"${exe}" "/home/u/app/dist/cli/index.js" %*\r\n`);

    ensureCliShim({ execPath: exe, cliScript: '/home/u/app/dist/cli/index.js', electron: true });
    const sh2 = fs.readFileSync(path.join(shimDir(), 'sunshinex'), 'utf8');
    assert.ok(sh2.startsWith('#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '));
    const cmd2 = fs.readFileSync(path.join(shimDir(), 'sunshinex.cmd'), 'utf8');
    assert.equal(cmd2, `@echo off\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${exe}" "/home/u/app/dist/cli/index.js" %*\r\nset "SX_EXIT=%ERRORLEVEL%"\r\nendlocal & exit /b %SX_EXIT%\r\n`);
  });
});

test('prependShimPath 不重复前置、空环境处理、Windows Path 大小写兼容', () => {
  withCfg(() => {
    const dir = shimDir();
    // 空环境：直接置 dir
    const empty: NodeJS.ProcessEnv = {};
    prependShimPath(empty);
    const key = process.platform === 'win32' ? Object.keys(empty).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH' : 'PATH';
    assert.equal(empty[key], dir);

    // 已含 shimDir：幂等不重复
    const already: NodeJS.ProcessEnv = { PATH: `${dir}${path.delimiter}/usr/bin` };
    prependShimPath(already);
    assert.equal(already.PATH, `${dir}${path.delimiter}/usr/bin`);

    if (process.platform === 'win32') {
      // Windows 大小写不敏感：已有 Path 键时在其上前置，不新建 PATH 双键
      const winEnv: NodeJS.ProcessEnv = { Path: 'C:\\Windows' };
      prependShimPath(winEnv);
      assert.equal(winEnv.Path, `${dir}${path.delimiter}C:\\Windows`);
      assert.equal(winEnv.PATH, undefined);
    }
  });
});
