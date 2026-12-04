/**
 * 内存 ssh2 server 夹具测试(spec §6「ssh2 库 server 模式起内存 SSH server」):起真 ssh2
 * Client 连接夹具,验 exec 按 script 顺序回放(stdout/stderr/exit)与多 client 并发连接。
 * SFTP 不实现(Task 5 的 SFTP 测试走 sftpFactory 假件缝)。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ssh2 from 'ssh2';
import { startMemorySshServer } from './memory-ssh-server';

/** 起 ssh2 Client 并 ready(简报 Step 5 同款连法;夹具认证全收,任意凭据可过)。 */
async function connect(port: number): Promise<ssh2.Client> {
  const conn = new ssh2.Client();
  await new Promise<void>((ok, no) => {
    conn.on('ready', () => ok()).on('error', no)
      .connect({ host: '127.0.0.1', port, username: 't', password: 't', readyTimeout: 5000 });
  });
  return conn;
}

/** 单次 exec 收 stdout(简报锚形态)。 */
async function execOut(conn: ssh2.Client, cmd: string): Promise<string> {
  return new Promise<string>((ok, no) => {
    let buf = '';
    conn.exec(cmd, (err, stream) => {
      if (err) return no(err);
      stream.on('close', () => ok(buf)).on('data', (c: Buffer) => (buf += c.toString('utf8')));
    });
  });
}

test('exec 按 script 顺序回放:echo hi → stdout hi\\n exit 0(简报 Step 5 锚)', async () => {
  const srv = await startMemorySshServer([{ stdout: 'hi\n', exit: 0 }]);
  try {
    const conn = await connect(srv.port);
    const out = await execOut(conn, 'echo hi');
    assert.equal(out, 'hi\n');
    assert.deepEqual(srv.execs.map((e) => e.command), ['echo hi'], '夹具记录被 exec 的命令行');
    conn.end();
  } finally {
    await srv.close();
  }
});

test('script 三段回放:stdout/stderr/exit 逐次消费,exit 码透传', async () => {
  const srv = await startMemorySshServer([
    { stdout: 'one\n', exit: 0 },
    { stdout: 'two\n', stderr: 'boom\n', exit: 3 },
    { exit: 7 },
  ]);
  try {
    const conn = await connect(srv.port);
    const first = await execOut(conn, 'cmd1');
    assert.equal(first, 'one\n');
    // 第二段:stdout+stderr+exit 3
    const second = await new Promise<{ out: string; err: string; code: number | null }>((ok, no) => {
      let out = ''; let err = ''; let code: number | null = null;
      conn.exec('cmd2', (e, stream) => {
        if (e) return no(e);
        stream.on('data', (c: Buffer) => (out += c.toString('utf8')));
        stream.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
        stream.on('exit', (c: number | null) => (code = c));
        stream.on('close', () => ok({ out, err, code }));
      });
    });
    assert.deepEqual(second, { out: 'two\n', err: 'boom\n', code: 3 });
    // 第三段:只 exit 不写流
    const third = await new Promise<number | null>((ok, no) => {
      conn.exec('cmd3', (e, stream) => {
        if (e) return no(e);
        stream.on('exit', (c: number | null) => ok(c));
        stream.on('close', () => { /* exit 先于 close 或同拍 */ });
      });
    });
    assert.equal(third, 7);
    conn.end();
  } finally {
    await srv.close();
  }
});

test('多 client 并发连共享同一 script FIFO;缺省密码认证全收', async () => {
  const srv = await startMemorySshServer([
    { stdout: 'a\n', exit: 0 },
    { stdout: 'b\n', exit: 0 },
  ]);
  try {
    const [c1, c2] = await Promise.all([connect(srv.port), connect(srv.port)]);
    // 两个连接并发 exec,各消费一步(script 全局 FIFO;两个回放值合计对上)
    const outs = await Promise.all([execOut(c1, 'x'), execOut(c2, 'y')]);
    assert.deepEqual(outs.slice().sort(), ['a\n', 'b\n']);
    c1.end();
    c2.end();
  } finally {
    await srv.close();
  }
});

test('close 后端口不再接受连接', async () => {
  const srv = await startMemorySshServer([]);
  const port = srv.port;
  await srv.close();
  const conn = new ssh2.Client();
  await assert.rejects(new Promise<void>((ok, no) => {
    conn.on('ready', () => ok()).on('error', no)
      .connect({ host: '127.0.0.1', port, username: 't', password: 't', readyTimeout: 3000 });
  }), '关闭后连接应失败');
  conn.end();
});

test('固定 host key:两次起服指纹一致(便于 TOFU 断言)', async () => {
  const srv1 = await startMemorySshServer([{ stdout: 'k\n', exit: 0 }]);
  const srv2 = await startMemorySshServer([{ stdout: 'k\n', exit: 0 }]);
  try {
    const fp = async (port: number): Promise<string> => {
      const conn = new ssh2.Client();
      let got = '';
      await new Promise<void>((ok, no) => {
        conn.on('ready', () => ok()).on('error', no)
          .connect({
            host: '127.0.0.1', port, username: 't', password: 't', readyTimeout: 5000,
            hostVerifier: (key: Buffer) => { got = key.toString('base64'); return true; },
          });
      });
      conn.end();
      return got;
    };
    assert.equal(await fp(srv1.port), await fp(srv2.port), '夹具 host key 跨实例固定');
  } finally {
    await srv1.close();
    await srv2.close();
  }
});
