import { SURFACE_LIMITS } from './limits';
import type { SurfaceErrorInfo } from './protocol';

export interface JsonlFeedResult {
  lines: string[];
  error?: SurfaceErrorInfo;
}

/** 按行切分 A2UI JSONL；半行留缓冲，空行忽略；字节/消息数超限即报错。 */
export class JsonlLineBuffer {
  private buffer = '';
  private bytes = 0;
  private lines = 0;

  push(chunk: string): JsonlFeedResult {
    if (this.bytes + chunk.length > SURFACE_LIMITS.maxBlockBytes) {
      return { lines: [], error: { code: 'LIMIT_EXCEEDED', message: `UI source exceeds ${SURFACE_LIMITS.maxBlockBytes} bytes` } };
    }
    this.bytes += chunk.length;
    this.buffer += chunk;
    const out: string[] = [];
    let idx = this.buffer.indexOf('\n');
    while (idx >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (line !== '') {
        this.lines += 1;
        if (this.lines > SURFACE_LIMITS.maxMessagesPerBlock) {
          return { lines: out, error: { code: 'LIMIT_EXCEEDED', message: `More than ${SURFACE_LIMITS.maxMessagesPerBlock} UI messages in one block` } };
        }
        out.push(line);
      }
      idx = this.buffer.indexOf('\n');
    }
    return { lines: out };
  }

  finish(): JsonlFeedResult {
    const line = this.buffer.trim();
    this.buffer = '';
    if (line === '') return { lines: [] };
    this.lines += 1;
    if (this.lines > SURFACE_LIMITS.maxMessagesPerBlock) {
      return { lines: [], error: { code: 'LIMIT_EXCEEDED', message: `More than ${SURFACE_LIMITS.maxMessagesPerBlock} UI messages in one block` } };
    }
    return { lines: [line] };
  }

  /** 草稿态尝试消费无换行结尾的完整 JSON 行；不完整则保留在缓冲。 */
  takeParsableTail(): JsonlFeedResult {
    const line = this.buffer.trim();
    if (line === '') return { lines: [] };
    try {
      JSON.parse(line);
    } catch {
      return { lines: [] };
    }
    this.buffer = '';
    this.lines += 1;
    if (this.lines > SURFACE_LIMITS.maxMessagesPerBlock) {
      return { lines: [], error: { code: 'LIMIT_EXCEEDED', message: `More than ${SURFACE_LIMITS.maxMessagesPerBlock} UI messages in one block` } };
    }
    return { lines: [line] };
  }

  get messageCount(): number {
    return this.lines;
  }

  /** 当前未以换行结束的尾行（草稿态局部抢救用）。 */
  pending(): string {
    return this.buffer.trim();
  }

  reset(): void {
    this.buffer = '';
    this.bytes = 0;
    this.lines = 0;
  }
}
