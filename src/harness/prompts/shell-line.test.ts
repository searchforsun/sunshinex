import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stableSegmentOf } from './shared';

test('stableSegmentOf: shell 路径事实行仅在传入 shell 时出现，位于工作目录行之后；相邻调用逐字节稳定', () => {
  const base = stableSegmentOf({ contextRoot: '/x' });
  assert.ok(!base.includes('Command shell:'), '缺席=旧基线零 shell 行');

  const shell = 'C:/Users/sunshine/AppData/Local/Microsoft/WindowsApps/pwsh.exe';
  const withShell = stableSegmentOf({ contextRoot: '/x', shell });
  const lines = withShell.split('\n');
  const workIdx = lines.indexOf('Current working directory (project root): /x');
  const shellIdx = lines.indexOf(`Command shell: ${shell}`);
  assert.ok(workIdx >= 0, '工作目录行在座');
  assert.ok(shellIdx === workIdx + 1, 'shell 路径行紧随工作目录行（只声明完整路径，不解释 shell 特性）');
  assert.equal(stableSegmentOf({ contextRoot: '/x', shell }), withShell, '相邻帧稳定段逐字节冻结');

  const withData = stableSegmentOf({ contextRoot: '/x', shell, dataDir: '/data' });
  const dataLines = withData.split('\n');
  assert.equal(dataLines[shellIdx], `Command shell: ${shell}`, '未插入动态内容：shell 行槽位稳定');
  assert.ok(dataLines[shellIdx + 1]!.includes('session data directory: /data'), '数据域行紧随其后');
});
