/** POSIX 信号 → 128+n 惯例退出码表(connection-pool signalExitCode 与 server exec.exit 同表;
 *  落本单点免双写——server bundle 与池侧逐字同源)。 */
export const SIGNAL_NUMBERS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15 };

/**
 * sunx-remote 帧协议编解码单点(spec 2026-11-24 远程工作区 SSH §6):daemon 与远程 server 之间
 * 跑在 SSH exec 通道 stdio 上的 JSON-lines 协议(stdout = 帧流,\n 分界;stderr 是日志不入协议)。
 * 连接池(task-3)与远程 server 入口(task-4)双向共享本模块,故必须零依赖——不 import 任何
 * 模块(Buffer 为 Node 全局),task-4 的 server.cjs 单文件也能逐字抄走同一套编解码。
 * 裁定:
 * - 上限按 UTF-8 字节计(Buffer.byteLength),非 JS 字符数——线上真值是字节,1MB 是传输面预算
 *   而非字符面预算(多字节字符按字节计才是对等口径)。
 * - 「单帧 1MB 上限即整体 fail」:超限行抛 Error 后连接不可续,调用方(池/server)收到异常必须
 *   拆链重来,不得跳帧续跑——跳帧会让后续帧对不上号,比断链更危险。
 * - 未分界缓冲也按上限抛(不等 \n):防恶意/失控对端发无界行撑爆内存;分界完整帧超限同样抛。
 * - 吐帧时机(2026-11-24 控制器裁定:行刷新语义;计划简报锚「分界后仍欠 → []」系计划文本错误):
 *   缓冲内见行界 \n 即刻吐出该帧,不等块尾恰落在行界——SSH 流分块任意,块中完整帧若滞留,
 *   会与对端请求-响应互等死锁;粘包块一次吐多帧,残余未分界半包照旧滞留(半包不吐)。
 * - 解码不校验帧形状(不验 kind/必填字段):校验是消费方(分发器)的职责,编解码只负责
 *   「行 ↔ 对象」单点转换;半包锚测试的 `{"kind":"hello","version":"1"}` 缺字段也须照吐。
 * - 不用流式/正则拆行,indexOf('\n') 手撸:JSON-lines 无转义换行(JSON.stringify 保证),
 *   行内不会出现裸 \n,手撸即完备。
 */

/** 协议版本(hello.protocol 取此值;协议面不兼容时升版,server/daemon 各自拒绝不认识的版本)。 */
export const PROTOCOL_VERSION = 1;

/** 单帧字节上限:1MB(§6 传输面预算,含 JSON 全文,不含分界 \n)。 */
const MAX_FRAME_BYTES = 1024 * 1024;

/** server 启动首行:宣告版本/协议/远端 node 版本。 */
export interface RemoteHelloFrame {
  kind: 'hello';
  version: string;
  protocol: number;
  node: string;
}

/** daemon → server 请求。 */
export interface RemoteReqFrame {
  id: string;
  kind: 'req';
  method: string;
  params: unknown;
}

/** server → daemon 响应(id 对应请求;ok=false 时 error 必带,result 缺省)。 */
export interface RemoteResFrame {
  id: string;
  kind: 'res';
  ok: boolean;
  result?: unknown;
  error?: string;
}

/** server → daemon 事件(exec.data / exec.exit 等)。 */
export interface RemoteEvtFrame {
  kind: 'evt';
  event: string;
  params: unknown;
}

export type RemoteFrame = RemoteHelloFrame | RemoteReqFrame | RemoteResFrame | RemoteEvtFrame;

/** 编码一帧:JSON 序列化 + 尾 \n(写入 exec 通道 stdin 的即此返回值,勿再补换行)。 */
export function encodeFrame(frame: RemoteFrame): string {
  return JSON.stringify(frame) + '\n';
}

/** 解码单行(已去 \n):超限抛、坏 JSON 抛(SyntaxError 亦是 Error,统一按协议错误处理)。 */
function decodeLine(line: string): RemoteFrame {
  if (Buffer.byteLength(line, 'utf8') > MAX_FRAME_BYTES) {
    throw new Error(`sunx-remote frame exceeds ${MAX_FRAME_BYTES} bytes limit`);
  }
  return JSON.parse(line) as RemoteFrame;
}

/** 行缓冲解码器:喂 stdin 流的字符串块,吐齐了的帧。行刷新语义(头注裁定):见行界即吐,
 *  半包滞留、粘包一次吐齐、坏 JSON/超限抛。抛出后本实例状态不可信(整体 fail),调用方应
 *  弃用实例并拆链。 */
export class FrameParser {
  private buf = '';

  push(chunk: string): RemoteFrame[] {
    this.buf += chunk;
    const frames: RemoteFrame[] = [];
    let nl = this.buf.indexOf('\n');
    while (nl >= 0) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      frames.push(decodeLine(line));
      nl = this.buf.indexOf('\n');
    }
    // 尾部未分界残余超限即抛(防无界行内存膨胀;分界帧的超限已在 decodeLine 拦截)
    if (Buffer.byteLength(this.buf, 'utf8') > MAX_FRAME_BYTES) {
      throw new Error(`sunx-remote undelimited buffer exceeds ${MAX_FRAME_BYTES} bytes limit`);
    }
    return frames;
  }
}
