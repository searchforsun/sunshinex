/**
 * 远程 server main 测试(spec 2026-11-24 远程工作区 SSH §5/§6):进程内 spawn 编译产物
 * main.js(tsc rootDir=src 保形,main.test.js 与 main.js 同目录落 dist,__dirname 锚定),
 * stdio pipe 写帧读帧断言——hello 先行 / ping→pong / exec.start 回显产 exec.data+exec.exit /
 * exec.kill 中止(进程树收割)/ 未知方法归一化错误 / 坏 JSON 整体 fail / cwd+env 透传 /
 * stdin EOF 即 exit(0)(生命周期挂连接)。server 的 shell 解析按其自身 process.platform,
 * 测试与 server 同机同平台,测试命令面按平台分支(win32 cmd 语法 / POSIX sh 语法,均不用
 * 引号包参——cmd /s /c 外层引号下嵌套引号在 win32 不可靠)。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { encodeFrame, FrameParser, type RemoteEvtFrame, type RemoteFrame, type RemoteResFrame } from '../protocol';

/** 编译产物相邻锚:main.test.js 与 main.js 同目录(同源 main.ts 编译),spawn 直跑。 */
const MAIN_JS = path.join(__dirname, 'main.js');

/** server 子进程句柄:stdout 帧队列(FrameParser 同源解析)+ 定向等待 + stderr 留痕。 */
interface ServerHandle {
  child: ChildProcess;
  /** 写一帧协议请求(stdin) */
  write(frame: RemoteFrame): void;
  /** 写裸行(坏 JSON 用例) */
  raw(line: string): void;
  /** 关 stdin(EOF → 生命周期挂连接语义) */
  end(): void;
  /** 取下一帧(超时抛,带 server stderr 便于诊断) */
  next(timeoutMs?: number): Promise<RemoteFrame>;
  stderrText(): string;
  exit: Promise<{ code: number | null; signal: string | null }>;
}

function startServer(envOverrides?: Record<string, string>): ServerHandle {
  const child = spawn(process.execPath, [MAIN_JS], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, SUNSHINEX_REMOTE_VERSION: '4.0.0-test', ...envOverrides },
  });
  const parser = new FrameParser();
  const queue: RemoteFrame[] = [];
  const waiters: Array<{ deliver: (f: RemoteFrame) => void; timer: NodeJS.Timeout }> = [];
  let stderr = '';
  child.stderr!.on('data', (c: Buffer) => {
    stderr += c.toString('utf8');
  });
  child.stdout!.on('data', (c: Buffer) => {
    let frames: RemoteFrame[];
    try {
      frames = parser.push(c.toString('utf8'));
    } catch {
      return; // server 侧协议错误已在 server 自身断言(退出码/stderr),测试侧解析面不重复消费
    }
    for (const f of frames) {
      const w = waiters.shift();
      if (w !== undefined) {
        clearTimeout(w.timer);
        w.deliver(f);
      } else {
        queue.push(f);
      }
    }
  });
  const exit = new Promise<{ code: number | null; signal: string | null }>((ok) => {
    child.on('exit', (code, signal) => ok({ code, signal }));
  });
  return {
    child,
    write(frame) {
      child.stdin!.write(encodeFrame(frame));
    },
    raw(line) {
      child.stdin!.write(line);
    },
    end() {
      child.stdin!.end();
    },
    next(timeoutMs = 5000) {
      return new Promise<RemoteFrame>((ok, no) => {
        const q = queue.shift();
        if (q !== undefined) return ok(q);
        const timer = setTimeout(() => {
          const i = waiters.findIndex((w) => w.timer === timer);
          if (i >= 0) waiters.splice(i, 1);
          no(new Error(`等帧超时(${timeoutMs}ms);server stderr=${JSON.stringify(stderr)}`));
        }, timeoutMs);
        waiters.push({ deliver: ok, timer });
      });
    },
    stderrText: () => stderr,
    exit,
  };
}

/** 兜底收割:测试体未收尾时杀掉 server,防悬挂拖死整批 node --test。 */
async function stop(s: ServerHandle): Promise<void> {
  if (s.child.exitCode === null && s.child.signalCode === null) s.child.kill();
  await s.exit;
}

/** 逐帧等到匹配的事件帧(跳过中途 res/其他事件)。 */
async function untilEvt(s: ServerHandle, event: string): Promise<RemoteEvtFrame> {
  for (;;) {
    const f = await s.next();
    if (f.kind === 'evt' && f.event === event) return f as RemoteEvtFrame;
  }
}

/** 长跑命令(平台分支,不用引号包参):杀通道路径与 EOF 收割路径共用。 */
const LONG_CMD = process.platform === 'win32' ? 'ping -n 30 127.0.0.1' : 'sleep 30';

test('hello 先行(version 取环境变量注入)+ ping→pong(id 对应)+ EOF 即 exit(0)', async () => {
  const s = startServer({ SUNSHINEX_REMOTE_VERSION: '9.9.9-probe' });
  try {
    assert.deepEqual(await s.next(), { kind: 'hello', version: '9.9.9-probe', protocol: 1, node: process.version });
    s.write({ id: 'r1', kind: 'req', method: 'ping', params: {} });
    const res = (await s.next()) as RemoteResFrame;
    assert.deepEqual(res, { id: 'r1', kind: 'res', ok: true, result: { pong: true } });
    s.end();
    assert.equal((await s.exit).code, 0, 'stdin EOF → 生命周期挂连接,自杀 exit(0)');
  } finally {
    await stop(s);
  }
});

test('exec.start 回显 echo hi:res{execId} 先行 + exec.data(stdout 含 hi)+ exec.exit{exitCode:0}', async () => {
  const s = startServer();
  try {
    await s.next(); // hello
    s.write({ id: 'e1', kind: 'req', method: 'exec.start', params: { cmd: 'echo hi', cwd: '' } });
    const res = (await s.next()) as RemoteResFrame;
    assert.equal(res.kind, 'res');
    assert.equal(res.ok, true);
    const execId = (res.result as { execId: string }).execId;
    assert.match(execId, /^e-\d+$/, 'execId 单调形态');
    let sawData = false;
    for (;;) {
      const f = (await s.next()) as RemoteEvtFrame;
      assert.equal(f.kind, 'evt');
      const p = f.params as { execId?: string; stream?: string; chunk?: string; exitCode?: number };
      if (f.event === 'exec.data') {
        assert.equal(p.execId, execId, 'data 事件带回同一 execId');
        if (p.stream === 'stdout' && String(p.chunk).includes('hi')) sawData = true;
      }
      if (f.event === 'exec.exit') {
        assert.equal(p.execId, execId);
        assert.equal(p.exitCode, 0);
        break;
      }
    }
    assert.ok(sawData, 'stdout 流应含 echo hi 回显');
    s.end();
    assert.equal((await s.exit).code, 0);
  } finally {
    await stop(s);
  }
});

test('exec.start 透传 cwd 与 env(合并 server 自身环境):回显标记与工作目录', async () => {
  const s = startServer();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-srv-'));
  try {
    await s.next(); // hello
    const win = process.platform === 'win32';
    const cmd = win ? 'echo %SUNX_T4_MARKER% && cd' : 'echo $SUNX_T4_MARKER && pwd';
    s.write({ id: 'v1', kind: 'req', method: 'exec.start', params: { cmd, cwd: tmp, env: { SUNX_T4_MARKER: 'zz9' } } });
    const res = (await s.next()) as RemoteResFrame;
    assert.equal(res.ok, true);
    let marker = false;
    let dir = false;
    for (;;) {
      const f = (await s.next()) as RemoteEvtFrame;
      const p = f.kind === 'evt' ? (f.params as { chunk?: string; event?: string }) : {};
      const chunk = String(p.chunk ?? '').toLowerCase();
      if (f.kind === 'evt' && f.event === 'exec.data') {
        if (chunk.includes('zz9')) marker = true;
        if (chunk.includes(tmp.toLowerCase())) dir = true;
      }
      if (f.kind === 'evt' && f.event === 'exec.exit') break;
    }
    assert.ok(marker, 'env 应合并进子进程环境');
    assert.ok(dir, 'cwd 应作为子进程工作目录');
  } finally {
    await stop(s);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('exec.kill 中止长跑进程:res{} + exec.exit 带 aborted 非 0 退出码;未知 execId 幂等回 {}', async () => {
  const s = startServer();
  try {
    await s.next(); // hello
    s.write({ id: 'k1', kind: 'req', method: 'exec.start', params: { cmd: LONG_CMD, cwd: '' } });
    const res = (await s.next()) as RemoteResFrame;
    assert.equal(res.ok, true);
    const execId = (res.result as { execId: string }).execId;
    s.write({ id: 'k2', kind: 'req', method: 'exec.kill', params: { execId } });
    const kres = (await s.next()) as RemoteResFrame;
    assert.deepEqual([kres.ok, kres.result], [true, {}], 'kill 回 {}(spec §6)');
    const exitEvt = await untilEvt(s, 'exec.exit');
    const p = exitEvt.params as { execId?: string; exitCode?: number; aborted?: boolean };
    assert.equal(p.execId, execId);
    assert.equal(p.aborted, true, '被 kill 的 exec 须带 aborted 标记');
    assert.notEqual(p.exitCode, 0, '中止非成功退出');
    // 未知 execId:幂等回 {},不炸连接
    s.write({ id: 'k3', kind: 'req', method: 'exec.kill', params: { execId: 'nope' } });
    const ures = (await s.next()) as RemoteResFrame;
    assert.deepEqual([ures.ok, ures.result], [true, {}]);
    s.end();
    assert.equal((await s.exit).code, 0);
  } finally {
    await stop(s);
  }
});

test('未知方法 → res ok=false 归一化中文错误', async () => {
  const s = startServer();
  try {
    await s.next(); // hello
    s.write({ id: 'u1', kind: 'req', method: 'fs.read', params: {} });
    const res = (await s.next()) as RemoteResFrame;
    assert.equal(res.id, 'u1');
    assert.equal(res.ok, false);
    assert.match(String(res.error), /未知方法/);
  } finally {
    await stop(s);
  }
});

test('坏 JSON 行 → 协议整体 fail 拆链:非零退出 + stderr 中文说明', async () => {
  const s = startServer();
  try {
    await s.next(); // hello
    s.raw('not-json\n');
    const ex = await s.exit;
    assert.notEqual(ex.code, 0, '解析器抛后整体 fail(T2 裁定:不可续,拆链)');
    assert.match(s.stderrText(), /协议/);
  } finally {
    await stop(s);
  }
});

test('stdin EOF 即自杀且收割活 exec:server 秒级 exit(0),不等待长跑子进程', async () => {
  const s = startServer();
  try {
    await s.next(); // hello
    s.write({ id: 'b1', kind: 'req', method: 'exec.start', params: { cmd: LONG_CMD, cwd: '' } });
    const res = (await s.next()) as RemoteResFrame;
    assert.equal(res.ok, true);
    const t0 = Date.now();
    s.end();
    const ex = await s.exit;
    assert.equal(ex.code, 0);
    assert.ok(Date.now() - t0 < 5000, `EOF 后应即时退出(实耗 ${Date.now() - t0}ms)`);
  } finally {
    await stop(s);
  }
});
