/**
 * 部署器测试(spec 2026-11-24 远程工作区 SSH §5):假 conn 访问器 + 内存 SFTP 表,零真 sshd。
 * 覆盖:首装上传(.new 先落 → mv 原子换装 → sha256 读回复核 → version 档补写)/ 版本档一致
 * 秒级跳过(零上传零 mv)/ sha256 不符自动重传一次(仍不符整体报错)/ node 缺失与版本过低
 * 归一化连接错误含安装指引(en 规范串)/ protocol 档不符重部署 / 幂等(二次调用同结果)。部署发生在协议
 * 会话建立前,conn 只依赖裸访问器 {exec, sftpRead, sftpWrite, sftpStat}(鸡生蛋解耦,简报
 * Interfaces 钉死),不经 RemoteChannel;并发单飞归池侧(Task 6),本测只锚 deployer 自身幂等。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ensureDeployed, type DeployConn, type RemoteServerArchive } from './deployer';

/** sha256(hex,deployer 期望值口径同源)。 */
function sha256Of(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** 假远程机:内存文件表 + exec 按命令形态分发(node --version 探测 / mv 换装),记录调用序
 *  供「.new 先写后换装」顺序断言。sftpWrite 可注损坏(countCorruptWrites 次写坏内容)模拟
 *  传输面损坏,逼 sha256 复核-重传路径。 */
interface FakeRemote {
  files: Map<string, Buffer>;
  execCalls: string[];
  sftpWrites: string[];
}

function fakeConn(opts: { probe?: { code: number; stdout: string; stderr: string }; corruptWrites?: number } = {}): { conn: DeployConn; remote: FakeRemote } {
  const remote: FakeRemote = { files: new Map(), execCalls: [], sftpWrites: [] };
  let corruptLeft = opts.corruptWrites ?? 0;
  const conn: DeployConn = {
    async exec(cmd) {
      remote.execCalls.push(cmd);
      if (cmd.includes('node --version')) {
        // 缺省探测输出带 SUNX_HOME= marker(deployer 按前缀提取,审查 I-1 契约)
        return opts.probe ?? { code: 0, stdout: 'SUNX_HOME=/home/t\nv24.3.0\n', stderr: '' };
      }
      if (cmd.startsWith('mv -f ')) {
        const m = /^mv -f '(.*)' '(.*)'$/.exec(cmd);
        if (m === null) return { code: 2, stdout: '', stderr: 'usage error' };
        const src = remote.files.get(m[1]!);
        if (src === undefined) return { code: 1, stdout: '', stderr: `mv: cannot stat '${m[1]}'` };
        remote.files.delete(m[1]!);
        remote.files.set(m[2]!, Buffer.from(src));
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    },
    async sftpRead(p) {
      const f = remote.files.get(p);
      if (f === undefined) throw new Error(`no such file: ${p}`);
      return Buffer.from(f);
    },
    async sftpWrite(p, content) {
      remote.sftpWrites.push(p);
      // 路径若已在父目录面缺失也照写(假件无目录语义;deployer 不做 mkdir,归池侧访问器)
      if (corruptLeft > 0) {
        corruptLeft--;
        remote.files.set(p, Buffer.concat([content, Buffer.from('CORRUPTED')]));
        return;
      }
      remote.files.set(p, Buffer.from(content));
    },
    async sftpStat(p) {
      return remote.files.has(p) ? { isDirectory: false } : null;
    },
  };
  return { conn, remote };
}

/** 本地 bundle 夹具:临时目录落 server.cjs + 期望档三元组(与 bundle 脚本产物同形状)。 */
interface ArchiveFixture {
  archive: RemoteServerArchive;
  bundle: Buffer;
  cleanup(): void;
}
function archiveFixture(content = 'REMOTE_SERVER_BUNDLE_V1'): ArchiveFixture {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-deploy-'));
  const bundle = Buffer.from(content, 'utf8');
  const bundlePath = path.join(dir, 'server.cjs');
  fs.writeFileSync(bundlePath, bundle);
  return {
    archive: { bundlePath, version: '0.8.0', sha256: sha256Of(bundle) },
    bundle,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

const SERVER_PATH = '/home/t/.sunshinex/remote/server.cjs';
const NEW_PATH = '/home/t/.sunshinex/remote/server.cjs.new';
const VERSION_PATH = '/home/t/.sunshinex/remote/version';

test('首装:探测→上传 .new→mv 原子换装→sha256 复核→补写 version 档,launched=true', async () => {
  const fx = archiveFixture();
  const { conn, remote } = fakeConn();
  try {
    const r = await ensureDeployed(conn, fx.archive);
    assert.deepEqual(r, { version: '0.8.0', launched: true });
    // 落地内容逐字一致;.new 已被换装消费(不残留);HOME 经探测注入路径
    assert.deepEqual(remote.files.get(SERVER_PATH), fx.bundle);
    assert.equal(remote.files.has(NEW_PATH), false, '原子换装后 .new 不残留');
    // 顺序:.new 先写,后 mv(写入序与 exec 序)
    assert.deepEqual(remote.sftpWrites.slice(0, 1), [NEW_PATH], '先写 .new 暂居档');
    const mv = remote.execCalls.find((c) => c.startsWith('mv -f '));
    assert.ok(mv !== undefined, '换装经 mv');
    assert.equal(mv, `mv -f '${NEW_PATH}' '${SERVER_PATH}'`, 'mv -f .new → 正装(同 fs rename 原子语义)');
    // version 档在复核通过后补写,形状对齐 bundle 脚本产物
    const versionRaw = remote.files.get(VERSION_PATH);
    assert.ok(versionRaw !== undefined, 'version 档已补写');
    assert.deepEqual(JSON.parse(versionRaw.toString('utf8')), { version: '0.8.0', sha256: fx.archive.sha256, protocol: 1 });
    // 幂等:同档案二次调用 → 秒级跳过
    const r2 = await ensureDeployed(conn, fx.archive);
    assert.deepEqual(r2, { version: '0.8.0', launched: false });
  } finally {
    fx.cleanup();
  }
});

test('版本档一致(version+sha256+protocol 全对齐)→ 秒级跳过:零上传零 mv', async () => {
  const fx = archiveFixture();
  const { conn, remote } = fakeConn();
  try {
    remote.files.set(SERVER_PATH, Buffer.from(fx.bundle));
    remote.files.set(VERSION_PATH, Buffer.from(JSON.stringify({ version: '0.8.0', sha256: fx.archive.sha256, protocol: 1 }), 'utf8'));
    const r = await ensureDeployed(conn, fx.archive);
    assert.deepEqual(r, { version: '0.8.0', launched: false });
    assert.deepEqual(remote.sftpWrites, [], '一致跳过不写任何文件');
    assert.deepEqual(remote.execCalls.filter((c) => c.startsWith('mv -f ')), [], '一致跳过不换装');
    assert.deepEqual(remote.files.get(SERVER_PATH), fx.bundle);
  } finally {
    fx.cleanup();
  }
});

test('版本档三键任一不符即重部署:version 旧值 / protocol 漂移均触发上传换装', async () => {
  const fx = archiveFixture();
  const { conn, remote } = fakeConn();
  try {
    remote.files.set(SERVER_PATH, Buffer.from(fx.bundle));
    remote.files.set(VERSION_PATH, Buffer.from(JSON.stringify({ version: '0.7.0', sha256: fx.archive.sha256, protocol: 1 }), 'utf8'));
    const r1 = await ensureDeployed(conn, fx.archive);
    assert.equal(r1.launched, true, 'version 旧 → 重部署');
    remote.files.set(VERSION_PATH, Buffer.from(JSON.stringify({ version: '0.8.0', sha256: fx.archive.sha256, protocol: 2 }), 'utf8'));
    const r2 = await ensureDeployed(conn, fx.archive);
    assert.equal(r2.launched, true, 'protocol 漂移 → 重部署');
    // 坏档(非 JSON)按不符处理,不炸
    remote.files.set(VERSION_PATH, Buffer.from('garbage', 'utf8'));
    const r3 = await ensureDeployed(conn, fx.archive);
    assert.equal(r3.launched, true);
  } finally {
    fx.cleanup();
  }
});

test('sha256 不符自动重传一次:首写损坏被复核拦下,重传后过;双次损坏整体报错', async () => {
  const fx = archiveFixture();
  const { conn, remote } = fakeConn({ corruptWrites: 1 });
  try {
    const r = await ensureDeployed(conn, fx.archive);
    assert.deepEqual(r, { version: '0.8.0', launched: true }, '单次损坏由复核-重传自愈');
    const newWrites = remote.sftpWrites.filter((p) => p === NEW_PATH);
    assert.equal(newWrites.length, 2, '.new 恰写两次(首写损坏 + 重传)');
    assert.deepEqual(remote.files.get(SERVER_PATH), fx.bundle, '终态内容正确');
  } finally {
    fx.cleanup();
  }
  // 双次损坏:复核-重传后仍不符 → 归一化报错(期望/实得都在文案里)
  const fx2 = archiveFixture();
  const { conn: conn2, remote: remote2 } = fakeConn({ corruptWrites: 99 });
  try {
    await assert.rejects(ensureDeployed(conn2, fx2.archive), /sha256 mismatch/);
    await assert.rejects(ensureDeployed(conn2, fx2.archive), new RegExp(fx2.archive.sha256.slice(0, 8)), '报错含期望 sha 前缀');
    assert.deepEqual(
      remote2.files.get(SERVER_PATH)!.subarray(-9),
      Buffer.from('CORRUPTED'),
      '复核走 mv 后(简报流程序),两传皆坏则正装暂为坏内容——version 档不写,自愈靠下次重连重部署',
    );
    assert.equal(remote2.sftpWrites.includes(VERSION_PATH), false, '复核不过不写 version 档(档=已验证凭证)');
  } finally {
    fx2.cleanup();
  }
});

test('node 缺失 / 版本过低 / bash 缺失(autoNode=false 钉死报错臂):归一化连接错误含安装指引', async () => {
  const fx = archiveFixture();
  try {
    // node 缺失(exec 非 0;stdout 带 marker=home 可提取,autoNode=false 下不触发自动安装)
    const { conn } = fakeConn({ probe: { code: 127, stdout: 'SUNX_HOME=/home/t\n', stderr: 'bash: node: command not found' } });
    await assert.rejects(ensureDeployed(conn, fx.archive, { autoNode: false }), /node >= 22/, '错误须含版本要求');
    await assert.rejects(ensureDeployed(conn, fx.archive, { autoNode: false }), /install Node\.js/, '错误须含安装指引');
    // node 过低(探测成功但 major < 22;marker 在,版本行旧)
    const { conn: c2 } = fakeConn({ probe: { code: 0, stdout: 'SUNX_HOME=/home/t\nv18.19.0\n', stderr: '' } });
    await assert.rejects(ensureDeployed(c2, fx.archive, { autoNode: false }), /too old/);
    await assert.rejects(ensureDeployed(c2, fx.archive, { autoNode: false }), /v18\.19\.0/, '错误带实探版本');
    // bash 缺失(127 + bash 线索;marker 无 → home 缺,即便 autoNode=true 也不装(home 落点未知))
    const { conn: c3 } = fakeConn({ probe: { code: 127, stdout: '', stderr: 'bash: command not found' } });
    await assert.rejects(ensureDeployed(c3, fx.archive), /bash/);
    // 探测输出异常(无 HOME 无版本)
    const { conn: c4 } = fakeConn({ probe: { code: 0, stdout: '', stderr: '' } });
    await assert.rejects(ensureDeployed(c4, fx.archive), /node >= 22/);
  } finally {
    fx.cleanup();
  }
});

test('自动安装(2026-12-08 用户裁定「初次连接提供一个初始化的过程」):node 缺失→下载→上传→解包→重探→部署走通', async () => {
  const fx = archiveFixture();
  const { conn, remote } = fakeConn({ probe: { code: 127, stdout: 'SUNX_HOME=/home/t\n', stderr: 'bash: node: command not found' } });
  // 假件:uname -s/-m 探测;解包命令视为「安装成功」→ 后续 node --version 探测转自装版本
  const untarCmds: string[] = [];
  const origExec = conn.exec.bind(conn);
  let installed = false;
  (conn as { exec: typeof conn.exec }).exec = async (cmd) => {
    if (cmd === 'uname -s') return { code: 0, stdout: 'Linux\n', stderr: '' };
    if (cmd === 'uname -m') return { code: 0, stdout: 'x86_64\n', stderr: '' };
    if (cmd.includes('tar -xzf')) {
      untarCmds.push(cmd);
      installed = true;
      return { code: 0, stdout: '', stderr: '' };
    }
    if (installed && cmd.includes('node --version')) return { code: 0, stdout: 'SUNX_HOME=/home/t\nv22.14.0\n', stderr: '' };
    return origExec(cmd);
  };
  try {
    const progress: string[] = [];
    const r = await ensureDeployed(conn, fx.archive, {
      fetchTarball: async (url) => {
        assert.ok(url.includes('node-'), '下载 url=发行包形态');
        return Buffer.from('NODE_TARBALL_BYTES');
      },
      onStage: (level, m) => progress.push(`${level}:${m}`),
    });
    assert.deepEqual(r, { version: '0.8.0', launched: true }, '安装后部署走通');
    assert.ok(progress.some((p) => p.startsWith('run:Downloading Node.js')), '阶段含下载步骤');
    assert.ok(progress.some((p) => p.startsWith('ok:Node.js')), '阶段含安装完成');
    // tarball 上传到远程暂居位 + 解包命令(落自装目录,strip-components=1,后清理)
    assert.ok(remote.sftpWrites.includes('/home/t/.sunshinex/node.tar.gz'), 'tarball 先 SFTP 上传');
    assert.equal(untarCmds.length, 1, '解包恰一次');
    assert.ok(untarCmds[0]!.includes("mkdir -p '/home/t/.sunshinex/node'"), '解包落自装目录');
    assert.ok(untarCmds[0]!.includes('--strip-components=1'), '自带目录布局剥壳');
    assert.ok(untarCmds[0]!.includes("rm -f '/home/t/.sunshinex/node.tar.gz'"), '解包后清理 tarball');
    assert.ok(progress.length > 0, '进度回调有步骤');
    // 拉起命令含 PATH 前置守卫(自装 node 优先)
    assert.ok(remote.execCalls.some((c) => c.includes('.sunshinex/node/bin')), '探测/验证命令带自装目录 PATH 前置');
  } finally {
    fx.cleanup();
  }
});

test('自动安装不可治愈臂不装:bash 缺失/架构不支持落手动指引;解包失败报归一化错误', async () => {
  const fx = archiveFixture();
  try {
    // bash 缺失(marker 无 → home 缺 → 即便缺 node 也不安装)
    const { conn } = fakeConn({ probe: { code: 127, stdout: '', stderr: 'bash: command not found' } });
    await assert.rejects(ensureDeployed(conn, fx.archive), /bash: command not found/);
    // 架构不支持(uname -m 未知;探测臂仍回 127 缺 node 让流程走到 uname)
    const { conn: c2 } = fakeConn({ probe: { code: 127, stdout: 'SUNX_HOME=/home/t\n', stderr: 'bash: node: command not found' } });
    (c2 as { exec: typeof c2.exec }).exec = async (cmd) => {
      if (cmd.includes('node --version')) return { code: 127, stdout: 'SUNX_HOME=/home/t\n', stderr: 'bash: node: command not found' };
      if (cmd === 'uname -s') return { code: 0, stdout: 'Linux\n', stderr: '' };
      if (cmd === 'uname -m') return { code: 0, stdout: 'mips\n', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };
    await assert.rejects(ensureDeployed(c2, fx.archive), /does not support this remote architecture/);
    // 解包失败(tar 非 0;探测臂同样回 127 缺 node 让流程走到 tar)
    const { conn: c3 } = fakeConn({ probe: { code: 127, stdout: 'SUNX_HOME=/home/t\n', stderr: 'bash: node: command not found' } });
    (c3 as { exec: typeof c3.exec }).exec = async (cmd) => {
      if (cmd.includes('node --version')) return { code: 127, stdout: 'SUNX_HOME=/home/t\n', stderr: 'bash: node: command not found' };
      if (cmd === 'uname -s') return { code: 0, stdout: 'Linux\n', stderr: '' };
      if (cmd === 'uname -m') return { code: 0, stdout: 'x86_64\n', stderr: '' };
      if (cmd.includes('tar -xzf')) return { code: 2, stdout: '', stderr: 'tar: something bad' };
      return { code: 0, stdout: '', stderr: '' };
    };
    await assert.rejects(ensureDeployed(c3, fx.archive, { fetchTarball: async () => Buffer.from('X') }), /Failed to unpack Node\.js/);
  } finally {
    fx.cleanup();
  }
});

test('profile 噪音防线(审查 I-1):banner/new mail/nvm 警告先吐不污染 HOME,marker 行提取真 HOME', async () => {
  const fx = archiveFixture();
  const { conn, remote } = fakeConn({
    probe: {
      code: 0,
      stdout: 'Welcome to Ubuntu 22.04.3 LTS\nYou have new mail.\nnvm: warning: not switching shells\nSUNX_HOME=/home/t\nv24.3.0\n',
      stderr: '',
    },
  });
  try {
    const r = await ensureDeployed(conn, fx.archive);
    assert.deepEqual(r, { version: '0.8.0', launched: true }, '噪音存在不阻断部署');
    // 换装命令路径须落真 HOME(~/.sunshinex/remote),不得是噪音首行
    const mv = remote.execCalls.find((c) => c.startsWith('mv -f '));
    assert.equal(mv, `mv -f '${NEW_PATH}' '${SERVER_PATH}'`, 'HOME 取 marker 行,部署落 ~/.sunshinex/remote');
    assert.deepEqual(remote.files.get(SERVER_PATH), fx.bundle);
  } finally {
    fx.cleanup();
  }
  // 噪音存在但 marker 缺失:归一化报错,绝不拿噪音行凑 HOME(防静默落垃圾目录)
  const { conn: c2 } = fakeConn({ probe: { code: 0, stdout: 'Welcome to Ubuntu 22.04.3 LTS\nv24.3.0\n', stderr: '' } });
  await assert.rejects(ensureDeployed(c2, fx.archive), /unexpected probe output/);
  fx.cleanup();
});

test('mv 换装失败(远端 mv 报错)→ 归一化报错,不写 version 档', async () => {
  const fx = archiveFixture();
  const { conn, remote } = fakeConn();
  try {
    // 假件里 .new 未落(sftpWrite 被上层拦?)——直接构造:mv 前源文件缺失 → 假件 mv 返回非 0
    const origWrite = conn.sftpWrite.bind(conn);
    conn.sftpWrite = async (p, content) => {
      if (p === NEW_PATH) return; // 静默丢写,逼 mv cannot stat
      return origWrite(p, content);
    };
    await assert.rejects(ensureDeployed(conn, fx.archive), /swap failed/);
    assert.equal(remote.sftpWrites.includes(VERSION_PATH), false);
  } finally {
    fx.cleanup();
  }
});
