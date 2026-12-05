/**
 * Task 8 远程降级面测试(spec 2026-11-24 远程工作区 SSH §7):builtin 工具面图片直读走 backend——
 * 现状核证:read 图片分支 fs.readFileSync(abs) 为 **Buffer 二进制读**(readFile 的 utf8 串装不下,
 * 2026-12-05 异步化裁定未覆盖此点),远程 root 下 statSync/readFileSync 打的是本地杂交路径,恒
 * 落文本路径读出 mojibake。修法(最小面裁定):ToolBackend 新增可选 readFileBuffer(二进制整量读),
 * ProcessSandbox=fs.readFileSync(行为逐字节等价)、SshBackend=通道 sftpRead;缺档经 SshBackend
 * 归一 code:'ENOENT'(T5 审查携带:edit 的 ENOENT 特判依赖 err.code)。
 * 断言:远程图片 read dataURL 字节精确(本地 utf8 面做不到)、超帽文本指引、edit 缺档引导文案、
 * read 缺档原始错误保留。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToolRegistry, CodedToolError } from '../tools';
import { SecurityGuard } from '../security/guard';
import { SafetyChain } from '../security/chain';
import { SshBackend } from '../security/ssh-sandbox';
import { builtinTools } from './builtin';
import type { RemoteChannel, PtyStreamHandle } from '../../serve/remote/connection-pool';

/** 最小 PNG 字节(builtin.read-image.test 同款:魔数+占位,读取面只按扩展名分流) */
const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 7)]);

/** 远程通道假件(内存文件表,二进制承载;daemon.remote.test 假件同形) */
function fakeChannel(files: Record<string, Buffer>): RemoteChannel {
  const table = new Map<string, Buffer>(Object.entries(files));
  return {
    async execStart() {
      return { execId: 'x-1' };
    },
    async execWait() {
      return { exitCode: 0 };
    },
    async execKill() {},
    async sftpRead(p: string) {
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

function remoteRegistry(files: Record<string, Buffer>): { registry: ToolRegistry; safety: SafetyChain } {
  const backend = new SshBackend(fakeChannel(files));
  const safety = new SafetyChain(new SecurityGuard(undefined, 'full-access'), backend, 'ssh://t1/home/u/proj');
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, 'ssh://t1/home/u/proj')) registry.register(t);
  return { registry, safety };
}

test('read 远程图片:readFileBuffer 字节精确 dataURL(本地旧面 utf8 读做不到)', async () => {
  const { registry, safety } = remoteRegistry({ '/home/u/proj/shot.png': PNG_BYTES });
  const r = await registry.execute('read', { path: 'shot.png' }, safety);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.value.images, [`data:image/png;base64,${PNG_BYTES.toString('base64')}`], '字节级往返(二进制不经 utf8 串)');
  assert.match(r.value.stdout, /^\[image\] shot\.png \(image\/png, \d+ KB\) — content attached as image/);
});

test('read 远程超帽图片:不内联,文本指引(读后验帽,文案与本地同式)', async () => {
  const { registry, safety } = remoteRegistry({ '/home/u/proj/big.png': Buffer.alloc(21 * 1024 * 1024, 1) });
  const r = await registry.execute('read', { path: 'big.png' }, safety);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.value.images, undefined);
  assert.match(r.value.stdout, /exceeds the 20 MB inline cap/);
});

test('edit 远程缺档:ENOENT 归一后引导去 write(非原始通道错误)', async () => {
  const { registry } = remoteRegistry({});
  await assert.rejects(
    () => registry.get('edit')!.executor({ path: 'ghost.txt', oldString: 'a', newString: 'b', replaceAll: false }),
    (e: unknown) => e instanceof CodedToolError && (e as CodedToolError).code === 'INVALID_ARG' && /file not found: \/home\/u\/proj\/ghost\.txt.*use write to create/.test((e as CodedToolError).message),
  );
});

test('read 远程缺档:原始通道错误如实上抛(builtin「backend.readFile 抛原始错误」契约同形)', async () => {
  const { registry } = remoteRegistry({});
  await assert.rejects(
    () => registry.get('read')!.executor({ path: 'ghost.txt' }),
    /远程读文件失败/,
  );
});
