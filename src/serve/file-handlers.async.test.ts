import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { walkTreeBounded, walkTreeEntriesAsync } from './file-handlers';

/**
 * 4B-2 walkTreeEntriesAsync 异步化钉测（daemon 阻塞源异步化——/tree ?query= 路径索引构建）：
 * - 与同步 walkTreeBounded 输出集合/字段 deep-equal：真 git 仓库 + .gitignore 判忽略面（与
 *   daemon.test ⑫c 同一真 git 口径；git 缺席两版同归空集,parity 断言不弱化）；
 * - 含截断分支、>200 目录让点（setImmediate）不丢条目、非仓库优雅空集档；
 * - per-root 单飞：并发 5 次调用共享同一 in-flight Promise——底层 fs.promises.readdir 扫描恰
 *   单次基线轮次（计数缝）；
 * - 10s TTL：缓存窗内第二次调用零扫描；refresh 选项强制重建（GUI 刷新钮语义）。
 */

function tmpTree(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** git 可用性（daemon.test ⑫c 同口径真 git 依赖）：缺席=两版忽略集空集（parity 仍成立） */
let gitOk = true;
try {
  execFileSync('git', ['--version'], { windowsHide: true, stdio: 'ignore' });
} catch {
  gitOk = false;
}

/** 嵌套夹具：正常分支（a/b/c 深层）+ git 忽略面（ignored.txt / ignored-dir/）+ .gitignore 本体
 *  （不在忽略名集内=被索引的普通文件，两版同列）。extraDirs>200 时验证异步版让点
 *  （setImmediate）不丢/不重排条目。gitOk 时初始化仓库——check-ignore 读工作区 .gitignore 即判 */
function buildTree(root: string, extraDirs = 0): void {
  fs.mkdirSync(path.join(root, 'a', 'b', 'c'), { recursive: true });
  fs.writeFileSync(path.join(root, 'a', 'file1.txt'), 'x', 'utf8');
  fs.writeFileSync(path.join(root, 'a', 'b', 'file2.txt'), 'x', 'utf8');
  fs.writeFileSync(path.join(root, 'a', 'b', 'c', 'file3.txt'), 'x', 'utf8');
  fs.writeFileSync(path.join(root, 'ignored.txt'), 'x', 'utf8');
  fs.mkdirSync(path.join(root, 'ignored-dir'), { recursive: true });
  fs.writeFileSync(path.join(root, 'ignored-dir', 'deep.txt'), 'x', 'utf8');
  fs.writeFileSync(path.join(root, '.gitignore'), 'ign*\n', 'utf8');
  for (let i = 0; i < extraDirs; i += 1) fs.mkdirSync(path.join(root, `d${String(i).padStart(3, '0')}`), { recursive: true });
  if (gitOk) execFileSync('git', ['-C', root, 'init'], { windowsHide: true, stdio: 'ignore' });
}

/** fs.promises.readdir 计数缝：底层扫描轮次的直接量（单飞/TTL 断言的消费面）。
 *  fs.promises 是普通对象（属性可覆写,与 journal.buffered.test 补丁 fs.appendFileSync 同口径） */
let readdirCalls = 0;
function installReaddirCounter(): void {
  const orig = fs.promises.readdir.bind(fs.promises);
  (fs.promises as unknown as { readdir: unknown }).readdir = (...args: unknown[]) => {
    readdirCalls += 1;
    return (orig as (...a: unknown[]) => Promise<unknown>)(...args);
  };
}
function resetReaddirCounter(): void {
  readdirCalls = 0;
}

test('walkTreeEntriesAsync:输出集合/字段与同步 walkTreeBounded deep-equal(含 git 忽略面)', async () => {
  const root = tmpTree('walk-async-parity-');
  try {
    buildTree(root);
    const sync = walkTreeBounded(root, 10_000, 10_000);
    const asyncr = await walkTreeEntriesAsync(root);
    assert.deepEqual(asyncr.entries, sync.entries, '条目集(含顺序)两版逐项一致');
    assert.equal(asyncr.truncated, sync.truncated);
    assert.deepEqual([...asyncr.gitIgnored].sort(), [...sync.gitIgnored].sort(), 'git 忽略集一致');
    assert.ok(sync.entries.some((e) => e.path === 'a/b/c/file3.txt'), '前置:深层正常文件入索引');
    if (gitOk) {
      assert.ok(sync.gitIgnored.has('ignored.txt') && sync.gitIgnored.has('ignored-dir'), '前置:check-ignore 判得忽略项');
      assert.ok(!sync.entries.some((e) => e.path.startsWith('ignored-dir/')), '前置:忽略目录内容不入索引(只留本行)');
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('walkTreeEntriesAsync:截断分支与非仓库优雅空集与同步版一致;>200 目录让点不丢条目', async () => {
  const root = tmpTree('walk-async-trunc-');
  try {
    buildTree(root);
    // 截断档:同参注入,两版 truncated/entries 逐项一致
    const sync = walkTreeBounded(root, 5, 4);
    const asyncr = await walkTreeEntriesAsync(root, { maxDirs: 5, maxEntries: 4 });
    assert.equal(asyncr.truncated, true);
    assert.deepEqual(asyncr.entries, sync.entries);
    assert.equal(asyncr.truncated, sync.truncated);
    // 让点路径:220 目录(>200 让点阈值)结果与同步版全等(零丢失零重排)
    const big = tmpTree('walk-async-yield-');
    try {
      buildTree(big, 220);
      const syncBig = walkTreeBounded(big, 10_000, 10_000);
      const asyncBig = await walkTreeEntriesAsync(big);
      assert.deepEqual(asyncBig.entries, syncBig.entries);
      assert.equal(asyncBig.entries.length, 229, '前置:220 目录+深层夹具全量入索引');
    } finally {
      fs.rmSync(big, { recursive: true, force: true });
    }
    // 非仓库不存在根:两版同形(空集不抛)
    const missing = path.join(root, 'no-such-dir');
    const syncMissing = walkTreeBounded(missing, 100, 100);
    const asyncMissing = await walkTreeEntriesAsync(missing);
    assert.deepEqual(asyncMissing.entries, syncMissing.entries);
    assert.equal(asyncMissing.truncated, false);
    assert.equal(asyncMissing.gitIgnored.size, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('walkTreeEntriesAsync:并发 5 次单飞仅 1 轮底层扫描;TTL 内零扫描;refresh 强制重建', async () => {
  installReaddirCounter();
  const root = tmpTree('walk-async-flight-');
  try {
    buildTree(root, 220); // >200 目录:扫描轮次量足够大,单飞破约即 5 倍可见
    // 基线:单次调用的扫描轮次
    const one = await walkTreeEntriesAsync(root);
    const singleScan = readdirCalls;
    assert.ok(singleScan >= 221, `前置:单次扫描 ≥221 轮 readdir,实得 ${singleScan}`);
    // TTL:缓存窗内第二次调用零扫描
    resetReaddirCounter();
    const again = await walkTreeEntriesAsync(root);
    assert.equal(readdirCalls, 0, 'TTL 内第二次调用零底层扫描');
    assert.deepEqual(again.entries, one.entries);
    // 单飞:换新根,并发 5 次——底层扫描恰 1 轮(与单次基线同量,非 5 倍)
    const root2 = tmpTree('walk-async-flight2-');
    try {
      buildTree(root2, 220);
      resetReaddirCounter();
      const five = await Promise.all(Array.from({ length: 5 }, () => walkTreeEntriesAsync(root2)));
      const concurrentScans = readdirCalls;
      assert.equal(concurrentScans, singleScan, `并发 5 次底层扫描轮次=单次基线(实得 ${concurrentScans},基线 ${singleScan})`);
      for (const r of five) assert.deepEqual(r.entries, five[0]!.entries, '五路结果同源同集');
      assert.equal(five[0]!.truncated, false);
      // refresh:强制重建(扫描发生且结果一致)
      resetReaddirCounter();
      const refreshed = await walkTreeEntriesAsync(root2, { refresh: true });
      assert.ok(readdirCalls >= singleScan, 'refresh=1 强制重建(扫描再发生)');
      assert.equal(refreshed.truncated, false);
    } finally {
      fs.rmSync(root2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
