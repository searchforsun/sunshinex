// 发送方滑动窗限流闸（2026-12-07 用户裁定「成员互发要加上限流和循环检测」——sunx 对等消息与
// 智能体团队消息共用一闸）：按发送方键滑动窗口计数——缺省 60s 窗口/5 条；超限返回英文可读错误
// （进工具错误=模型面可读，模型据此停止重发并转报用户），未超限记账放行。懒剪枝零定时器（无句柄
// 泄漏）；时钟/参数注入（测试钉小值构造边界）。状态面由宿主单实例持有跨会话聚合（刷屏/重发是
// 发送方行为——按发送方维度成形）；逃生通道（向用户/主 agent 汇报）由调用方在检查点之前放行，
// 限流只拦平级互发。
/** 缺省窗口 ms（分钟窗对齐「每分钟提醒」类人感节流；与 WAKE 合批秒级窗口异量级） */
const DEFAULT_WINDOW_MS = 60_000;
/** 缺省窗口内上限（2026-12-07 用户裁定「每分钟10条也太多了」：10→5——成员互发是协调不是聊天流，
 *  正常多成员结果同步一至数条/分，5 条留足合法突发；连环对话靠接收侧护栏兜底） */
const DEFAULT_MAX_PER_WINDOW = 5;

export class RateGuard {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly windowMs: number = DEFAULT_WINDOW_MS,
    private readonly maxPerWindow: number = DEFAULT_MAX_PER_WINDOW,
  ) {}

  /** 记一次并判定：超限返回错误文案（本次**不**记账——被拒发送不占窗口，窗口自然过期即恢复）；
   *  未超限落账返回 undefined（放行）。键=发送方标识（journalId / 成员名[+队]），调用方自行保证
   *  命名空间唯一。escapeHint=宿主各自的逃生通道指引（sunx=用户会话/群主房间；团队=leader）——
   *  写进错误模型面可见，止损路径永远畅通 */
  check(senderKey: string, escapeHint?: string): string | undefined {
    const nowTs = this.now();
    const cut = nowTs - this.windowMs;
    const recent = (this.hits.get(senderKey) ?? []).filter((t) => t > cut);
    if (recent.length >= this.maxPerWindow) {
      const hint = escapeHint !== undefined && escapeHint !== '' ? ` ${escapeHint}` : '';
      return `messaging rate limited: ${recent.length} messages sent in the last ${Math.round(this.windowMs / 1000)}s (cap ${this.maxPerWindow}) - stop messaging peers;${hint} the cap clears when the window passes`;
    }
    recent.push(nowTs);
    this.hits.set(senderKey, recent);
    return undefined;
  }
}
