import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeFrame,
  FrameParser,
  PROTOCOL_VERSION,
  type RemoteEvtFrame,
  type RemoteHelloFrame,
  type RemoteReqFrame,
  type RemoteResFrame,
} from './protocol';

const MB = 1024 * 1024;

test('四锚(2026-11-24 控制器裁定:行刷新语义):半包不吐 / 见行界即吐·半包滞留 / 粘包一次吐多帧 / 坏 JSON 抛', () => {
  // 行刷新裁定:缓冲见行界 \n 即刻吐帧,不等块尾恰落在行界(SSH 分块任意,滞留会请求-响应互等死锁);
  // 计划简报锚「分界后仍欠 → []」系计划文本错误,以控制器裁定为准
  const p = new FrameParser();
  assert.deepEqual(p.push('{"kind":"hello",'), []); // 半包不吐
  // 块内行界到 → 即刻吐 hello;块尾 `{"kind":"evt"` 未分界,滞留半包
  assert.deepEqual(p.push('"version":"1"}\n{"kind":"evt"'), [{ kind: 'hello', version: '1' }]);
  // 粘包块一次吐多帧:先补齐滞留半包 evt{x},同块内第二整行 evt{y} 随后即吐
  const frames = p.push(',"event":"x","params":{}}\n{"kind":"evt","event":"y","params":{}}\n');
  assert.deepEqual(frames, [
    { kind: 'evt', event: 'x', params: {} },
    { kind: 'evt', event: 'y', params: {} },
  ]);
  assert.throws(() => p.push('not-json\n')); // 坏 JSON 抛
});

test('单帧超 1MB 抛:带分界与未分界都整体 fail,限内帧正常吐出', () => {
  // 超限帧(带尾 \n):解码面抛
  const over = encodeFrame({ kind: 'evt', event: 'x', params: { blob: 'a'.repeat(MB + 1) } });
  assert.throws(() => new FrameParser().push(over));
  // 未分界超限(无 \n 无界行):缓冲超限即抛,不等分界——防恶意对端内存膨胀
  assert.throws(() => new FrameParser().push('x'.repeat(MB + 1)));
  // 限内帧正常:1MB-64B 载荷可过(抛后实例整体 fail 不可信,各断言独立新实例)
  const under = encodeFrame({ kind: 'evt', event: 'y', params: { blob: 'b'.repeat(MB - 64) } });
  assert.equal(new FrameParser().push(under).length, 1);
});

test('encodeFrame 返回 JSON+尾 \\n,经 FrameParser roundtrip 逐字还原', () => {
  const f: RemoteEvtFrame = { kind: 'evt', event: 'exec.exit', params: { execId: 'e1', exitCode: 0 } };
  const line = encodeFrame(f);
  assert.ok(line.endsWith('\n'));
  assert.deepEqual(new FrameParser().push(line), [f]);
});

test('四帧类型面 + PROTOCOL_VERSION=1(hello.protocol 取常量)', () => {
  assert.equal(PROTOCOL_VERSION, 1);
  const hello: RemoteHelloFrame = { kind: 'hello', version: '0.1.0', protocol: PROTOCOL_VERSION, node: process.version };
  const req: RemoteReqFrame = { id: 'r1', kind: 'req', method: 'ping', params: {} };
  const res: RemoteResFrame = { id: 'r1', kind: 'res', ok: true, result: { pong: true } };
  const evt: RemoteEvtFrame = { kind: 'evt', event: 'exec.data', params: { execId: 'e1', stream: 'stdout', chunk: 'hi' } };
  const frames = new FrameParser().push(encodeFrame(hello) + encodeFrame(req) + encodeFrame(res) + encodeFrame(evt));
  assert.deepEqual(frames, [hello, req, res, evt]);
});
