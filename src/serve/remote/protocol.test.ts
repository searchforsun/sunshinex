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

test('半包不吐 / 分界后仍欠 / 粘包补齐 / 坏 JSON 抛(task-2 简报 Step 1 四锚逐字)', () => {
  // 吐帧时机裁定(以本锚断言为准):第二推块内 hello 行已跨分界仍须吐 [],第三推行界到齐一次吐 2 帧
  const p = new FrameParser();
  assert.deepEqual(p.push('{"kind":"hello",'), []); // 半包不吐
  assert.deepEqual(p.push('"version":"1"}\n{"kind":"evt"'), []); // 分界后仍欠
  const frames = p.push(',"event":"x","params":{}}\n'); // 粘包补齐
  assert.equal(frames.length, 2);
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
