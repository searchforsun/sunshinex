import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shellCommandLine, shellCommandPrefix, shellDialectOf, shellQuote } from './shellquote';

test('shellQuote 按方言转义：POSIX/PowerShell/cmd 各自引号规则', () => {
  assert.equal(shellQuote("it's"), "'it'\\''s'", 'POSIX 单引号转义');
  assert.equal(shellQuote("it's", 'powershell'), "'it''s'", 'PowerShell 单引号内单引号翻倍');
  assert.equal(shellQuote('a"b', 'cmd'), '"a""b"', 'cmd 双引号内双引号翻倍');
});

test('shellCommandLine 首 token：PowerShell 前置 &，POSIX/cmd 不加', () => {
  assert.equal(shellDialectOf('C:/Users/u/AppData/Local/Microsoft/WindowsApps/pwsh.exe'), 'powershell');
  assert.equal(shellDialectOf('/usr/bin/powershell'), 'powershell');
  assert.equal(shellDialectOf('C:/Windows/System32/cmd.exe'), 'cmd');
  assert.equal(shellDialectOf('/bin/bash'), 'posix');
  assert.equal(shellCommandPrefix('powershell'), '& ');
  assert.equal(shellCommandPrefix('posix'), '');
  assert.equal(shellCommandLine(['codex', '--version'], 'powershell'), "& 'codex' '--version'");
  assert.equal(shellCommandLine(['codex', '--version'], 'posix'), "'codex' '--version'");
});
