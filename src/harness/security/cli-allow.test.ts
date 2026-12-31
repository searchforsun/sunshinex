import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as os from 'node:os';
import * as path from 'node:path';
import { isSafeCreatorCliCommand } from './cli-allow';

test('允许首方 CLI 白名单子命令与简单参数', () => {
  for (const cmd of [
    'sunshinex paths --json',
    'sunshinex agents add reviewer --name=Reviewer --model=deepseek-chat --effort=high --json',
    "sunshinex channels quick-create begin --spec-file='/tmp/spec.json' --json",
    'sunshinex sunx create --name=Repo --json',
    'sunshinex --version',
  ]) assert.equal(isSafeCreatorCliCommand(cmd), true, cmd);
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = path.join(os.tmpdir(), 'cfg-shim');
  try {
    const shim = path.join(process.env.SUNSHINEX_USER_CONFIG_DIR, 'bin', 'sunshinex.cmd');
    assert.equal(isSafeCreatorCliCommand(`${shim} teams list --json`), true);
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
  }
});

test('拒绝 shell 控制/展开、非白名单子命令、非首方可执行名', () => {
  for (const cmd of ['', 'sunshinex', 'sunshinex serve', 'sunshinex run /x']) {
    assert.equal(isSafeCreatorCliCommand(cmd), false, cmd);
  }
  for (const cmd of [
    'sunshinex agents list && rm -rf /',
    'sunshinex agents list | cat',
    'sunshinex agents list > out.txt',
    'sunshinex agents list $(whoami)',
    'sunshinex agents list `whoami`',
    'sunshinex agents list; echo x',
    'sunshinex agents\nlist',
    'curl http://127.0.0.1:7788/settings',
    '/tmp/evil/sunshinex agents list',
    'npx sunshinex agents list',
  ]) assert.equal(isSafeCreatorCliCommand(cmd), false, cmd);
});

test('白名单家族全集、help/version 单独形态与引号参数边界', () => {
  for (const family of [
    'agents', 'teams', 'mcp', 'plugins', 'providers', 'voice-models', 'external-agents',
    'prompts', 'rules', 'permissions', 'skills', 'settings', 'sunx', 'projects', 'remote-hosts', 'channels', 'expose', 'paths', 'i18n',
  ]) {
    assert.equal(isSafeCreatorCliCommand(`sunshinex ${family} list --json`), true, family);
  }
  for (const flag of ['--help', '-h', '--version']) {
    assert.equal(isSafeCreatorCliCommand(`sunshinex ${flag}`), true, flag);
    assert.equal(isSafeCreatorCliCommand(`sunshinex ${flag} extra`), false, `${flag} extra`);
  }
  assert.equal(isSafeCreatorCliCommand('sunshinex "paths" --json'), true);
  assert.equal(isSafeCreatorCliCommand('sunshinex agents add x --name="My Agent"'), true);
  assert.equal(isSafeCreatorCliCommand('sunshinex.exe paths --json'), true);
  assert.equal(isSafeCreatorCliCommand('sunshinex.cmd paths --json'), true);
  assert.equal(isSafeCreatorCliCommand('  sunshinex paths --json  '), true);
});

test('拒绝其余元字符、非白名单命令面与越界可执行路径', () => {
  for (const cmd of [
    'sunshinex paths %PATH%',
    'sunshinex paths ^ed',
    'sunshinex paths !x',
    'sunshinex paths (x)',
    'sunshinex paths < in.txt',
    'sunshinex paths $HOME',
    'sunshinex paths --json\r',
    'sunshinex paths --json\0',
    'sunshinex help',
    'sunshinex pipeline',
    'sunshinex selfcheck',
    'sunshinex kb-index',
    './sunshinex paths --json',
    '/usr/local/bin/sunshinex paths --json',
    'C:\\evil\\sunshinex.cmd paths --json',
  ]) assert.equal(isSafeCreatorCliCommand(cmd), false, cmd);
});
