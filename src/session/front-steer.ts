import type { PromoteGate } from '../types';

/** 插入发送（front 置首）让路门：会话层置首成功后 request() 广播，工具执行期订阅/轮询 pending。
 *  pending 由会话层给出（现读内核队列——换内核不悬空）；只有置首动作触发广播（普通入队不触发）。 */
export class FrontSteerGate implements PromoteGate {
  private readonly listeners = new Set<() => void>();

  constructor(private readonly isPending: () => boolean) {}

  pending(): boolean {
    return this.isPending();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 置首成功后调用：有待注入 front 条目即通知在途订阅者让路 */
  request(): void {
    if (!this.pending()) return;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        /* 订阅者失败不影响队列动作 */
      }
    }
  }
}
