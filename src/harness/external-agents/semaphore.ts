/** 外部进程并发帽信号量单点（spec §5.1：帽防失控非限能力——外部进程不经 SUBAGENT_LIMIT 保护）：
 *  acquire/release 逐字沿用 taskboard ExternalCliExecutor 形态（active/waiters/FIFO）。排队等待计入
 *  调用方 deadline（竞速定时器基线在获得槽位后才取，排队超预算自然短促失败）。收编动机：taskboard
 *  外部执行体与 external-agents runner 两消费方共用同一限流语义，后续 taskboard 改引此单点。 */
export class Semaphore {
  private active = 0;
  private waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  /** 槽位获取:有空位即占(active+1);满则入队挂起,被唤醒者自增——释放方 release 已先减一,
   *  唤醒补占恰一次(勿双计:release 不代唤醒者加计数) */
  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => { this.waiters.push(resolve); });
    this.active += 1; // 被唤醒:槽位由释放方让出,此处补占
  }

  /** 槽位释放:active-1 后唤醒队首(无等待者即纯减计数) */
  release(): void {
    this.active -= 1;
    this.waiters.shift()?.();
  }
}
