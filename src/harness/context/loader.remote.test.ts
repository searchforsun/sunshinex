/**
 * Task 8 远程降级面测试(spec 2026-11-24 远程工作区 SSH §7):SUNSHINE.md 通道化——
 * 远程 root 的项目层指令装载经 backend.readFile(SFTP 通道)预取后回放,断言:
 * - warmRemote 预取走通道(sftpRead 调用留痕,路径为远端 POSIX 拼接,非本地 path.join 杂交串)
 * - 预取后 load()/readSunshinex() 回放通道内容(指令行逐行进上下文,@import 递归展开同经通道)
 * - 缺档 warmRemote=false、load() 零项目条目、readSunshinex()=null(缺档 null 语义不变)
 * - 本地对照:默认构造(不注入 read 缝)行为逐字节不变(全局层/项目层同一读法)
 * 裁定注:装配链(createSessionIn→new Harness→new ContextManager)全同步,SFTP 异步面只能在
 * 异步点预取——loader 以注入式 read 缝 + warmRemote 预取缓存承载,生产接线在 Harness mcpReady
 * 的 run 入口 await 点(harness/index.ts,头注同记)。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ContextLoader } from './loader';
import { SshBackend } from '../security/ssh-sandbox';
import type { RemoteChannel, PtyStreamHandle } from '../../serve/remote/connection-pool';

/** 远程通道假件:内存文件表 + sftpRead 调用留痕(断言「确经通道读」,而非本地 fs) */
function fakeChannel(files: Record<string, string>): RemoteChannel & { reads: string[] } {
  const table = new Map<string, Buffer>(Object.entries(files).map(([p, s]) => [p, Buffer.from(s, 'utf8')]));
  const reads: string[] = [];
  return {
    reads,
    async execStart() {
      return { execId: 'x-1' };
    },
    async execWait() {
      return { exitCode: 0 };
    },
    async execKill() {},
    async sftpRead(p: string) {
      reads.push(p);
      const f = table.get(p);
      if (f === undefined) throw new Error(`远程读文件失败(${p}):no such file`);
      return f;
    },
    async sftpWrite() {},
    async sftpStat() {
      return null;
    },
    async sftpReaddir() {
      return [];
    },
    async sftpUnlink() {},
    async openPty(_opts: { cwd: string; cols: number; rows: number }): Promise<PtyStreamHandle> {
      throw new Error('夹具不实现 pty');
    },
    close() {},
  };
}

const REMOTE_ROOT = 'ssh://t1/home/u/proj';
const NO_GLOBAL = path.join(os.tmpdir(), 'sunshinex-loader-remote-nonexistent', 'GLOBAL.md');

test('warmRemote 预取走通道:root/SUNSHINE.md 与 @import 同经 sftpRead(远端 POSIX 拼接路径)', async () => {
  const ch = fakeChannel({
    '/home/u/proj/SUNSHINE.md': '# P\nrule one\n@docs/extra.md\n',
    '/home/u/proj/docs/extra.md': 'extra line\n',
  });
  const loader = new ContextLoader(REMOTE_ROOT, NO_GLOBAL);
  const warmed = await loader.warmRemote(new SshBackend(ch));
  assert.equal(warmed, true, '有档可读即 warmed');
  assert.deepEqual(ch.reads, ['/home/u/proj/SUNSHINE.md', '/home/u/proj/docs/extra.md'], '根档+import 逐次通道读');
  // 内容回放:项目层指令行逐行进上下文(全局层空)
  const items = loader.load();
  assert.ok(items.some((i) => i.kind === 'instruction' && i.content === 'rule one'), '根档行回放');
  assert.ok(items.some((i) => i.kind === 'instruction' && i.content === 'extra line'), '@import 行经通道展开');
  assert.equal(loader.readSunshinex(), '# P\nrule one\n@docs/extra.md\n', '漂移检测基线读同源');
});

test('warmRemote 缺档:false + load() 零项目条目 + readSunshinex()=null(null 语义不变)', async () => {
  const ch = fakeChannel({});
  const loader = new ContextLoader(REMOTE_ROOT, NO_GLOBAL);
  const warmed = await loader.warmRemote(new SshBackend(ch));
  assert.equal(warmed, false);
  assert.deepEqual(loader.load(), []);
  assert.equal(loader.readSunshinex(), null);
});

test('warmRemote 本地 root no-op(零通道调用、零行为变化)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-loader-local-'));
  fs.writeFileSync(path.join(tmp, 'SUNSHINE.md'), 'local line\n', 'utf8');
  try {
    const ch = fakeChannel({});
    const loader = new ContextLoader(tmp, NO_GLOBAL);
    const warmed = await loader.warmRemote(new SshBackend(ch));
    assert.equal(warmed, false, '本地形态不预热');
    assert.deepEqual(ch.reads, [], '零通道调用');
    assert.deepEqual(loader.load().filter((i) => i.content === 'local line').length, 1, '本地读法逐字节不变');
    assert.equal(loader.readSunshinex(), 'local line\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
