/**
 * BackendFactory(Task 6,spec 2026-11-24 远程工作区 SSH §7「BackendFactory」):root scheme →
 * 执行后端的分发单点——`ssh://` 形态解析 hostId 从连接池取 ready 通道造 SshBackend;本地形态
 * 回 ProcessSandbox(旧路径)。消费点=serve 装配链(session-lifecycle createSessionIn 构造期解析,
 * 经 SessionRuntime.assemble 透传 createKernelRuntime → buildHarness → new Harness 的
 * opts.backend),harness 装配点一行分支(`opts.backend ?? new ProcessSandbox()`)兑现。
 * 裁定:
 * - **同步面**:会话装配链(createSessionIn → new SessionRuntime → assemble → new Harness)全同步,
 *   pool.ensure 是异步面进不来——本工厂按简报语义取「isReady 校验(未连 fail 中文错误)→ ready
 *   通道」:isReady 门 + pool.channelIfReady(池 T3 加的同步取值面,即 ensure 的 ready 分支产出)。
 *   引用计数(ensure/release 挂会话生死)归 serve 路由任务接线,远程连接当前随 daemon 生命周期
 *   存活(pool.close 收口)。
 * - pool 形参收窄为结构最小面(RemoteBackendPool:isReady + channelIfReady)——测试注假件免构造
 *   HostStore/ssh2,ConnectionPool 结构性满足。
 * - 未连接即抛中文错误(「远程主机未连接」):装配期确定失败,不静默回退本地执行(静默回退=命令
 *   在错机器上跑,危害最大)。
 * - 本地形态返回 ProcessSandbox 新实例(单测锚 name==='process');serve 链只对 isRemoteRoot 调本
 *   工厂(缺席=undefined → Harness 缺省,本地装配逐字节不变)。
 */
import { ProcessSandbox } from '../../harness/security/sandbox';
import { SshBackend } from '../../harness/security/ssh-sandbox';
import type { ToolBackend } from '../../types';
import type { PoolEntryState, RemoteChannel } from './connection-pool';
import { isRemoteRoot, parseRemoteRoot, remoteRootPathStrict } from '../../config/root-scheme';

/** 连接池结构最小面(ConnectionPool 满足;测试注假件)。Task 7 扩可选引用计数面:注册面
 *  (workspace-handlers 远程分支)的一次性 stat 走 ensure/release 配对(短暂 +1,stat 后即还);
 *  缺席(既有假池测试)=daemon 侧回 channelIfReady 同步取值兜底(T6 偏差 2 同语义:refs 恒 0,
 *  无 idle-close 副作用)。挂会话生死的全生命周期引用归 serve 路由任务,不经本面。
 *  Task 10 扩可选运维面:discard(DELETE 主机后立即拆线,不等闲置窗)/stateOf(GET /remote/hosts
 *  列表带池状态,spec §4)——均缺席降级(假池无状态面按 idle,无 discard 不拆线)。 */
export interface RemoteBackendPool {
  isReady(hostId: string): boolean;
  channelIfReady(hostId: string): RemoteChannel | undefined;
  /** 取连接(引用计数 +1;失败抛归一化中文错误,含「档案不存在/已禁用」前置门) */
  ensure?(hostId: string): Promise<RemoteChannel>;
  /** 释放一个引用(ensure 配对) */
  release?(hostId: string): void;
  /** 单主机拆线(Task 10):DELETE 主机档案后立即收线;假池可缺席 */
  discard?(hostId: string): void;
  /** 池状态外窥(spec §4 hosts 列表带 state;缺席=假池无状态面,调用方按 idle 兜底) */
  stateOf?(hostId: string): PoolEntryState;
}

/** root scheme → 执行后端(见头注):`ssh://` → SshBackend(ready 通道);本地 → ProcessSandbox;
 *  远程未连接 → 抛中文错误(装配期确定失败)。 */
export function backendForRoot(root: string, pool: RemoteBackendPool): ToolBackend {
  if (!isRemoteRoot(root)) return new ProcessSandbox();
  const { hostId } = parseRemoteRoot(root);
  // 严格形态门(审查 C-1⑤):远程 path 段必须 '/' 开头绝对路径,~ 不展开——装配期确定失败
  // (归一化中文错误→HTTP 400),不等到首条 exec 才在翻译处炸
  remoteRootPathStrict(root);
  if (!pool.isReady(hostId)) {
    throw new Error(`远程主机未连接(${hostId}):请先连接该远程主机(设置 → 远程主机 → 连接测试通过)后再打开远程工作区`);
  }
  const channel = pool.channelIfReady(hostId);
  if (channel === undefined) {
    // isReady 与取值间的窄竞态窗口:连接恰在此刻断——同文案确定失败,不猜
    throw new Error(`远程主机未连接(${hostId}):请先连接该远程主机(设置 → 远程主机 → 连接测试通过)后再打开远程工作区`);
  }
  return new SshBackend(channel);
}
