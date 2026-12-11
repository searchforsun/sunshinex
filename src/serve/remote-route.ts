/**
 * serve 层路由判定单点(Task 9,spec 2026-11-24 远程工作区 SSH §8「file/tree/git 按工作区形态
 * 分发」):remoteChannelOf(root)——root 为 `ssh://` 远程形态**且**连接池已有该主机 ready 通道时
 * 返回通道;本地 root 恒 undefined 走原路径,远程未连接/池通道不在同样 undefined(T8「session-changes
 * 族静默空」降级形态,本任务清偿后仍保留为连接断开时的优雅降级)。session-changes.ts(git 全家桶)
 * 与 file-handlers.ts(file/tree)全族共用本单点,禁止各自再摸 isRemoteRoot+pool 自行判定。
 *
 * 注入缝:daemon 构造期 setRemoteChannelResolver 闭包注入(pool.channelIfReady 同步取值,沿 T7
 * remoteHost/remoteStat io 访问器先例)——handlers 不 import pool 单例;测试以假池注入同缝。
 * 解析器缺席(undefined)= 未装配(直构 session-changes/file-handlers 单测的本地形态)恒走本地。
 *
 * 附带远端路径面(§3 裁定「daemon 不对远程路径跑本地 path API」,serve 路由消费的纯串运算):
 * - remoteJoin:POSIX resolve 语义拼装(rel 以 / 开头=远端绝对;. / .. 段折叠;结果恒 / 开头)。
 * - remoteWithin:判界(abs 与 base 等值或在其下)——本地 path.resolve+startsWith 的远端镜像。
 * - posixDirname(Task 10):POSIX dirname 手拆(dirpicker 的 parent 面,禁本地 path API)。
 * - shq:单引号安全引用单点(pool/deployer/launcher 的 cd/env 组合同源消费,2026-12-08 收敛);
 */
import { isRemoteRoot } from '../config/root-scheme';
import type { RemoteChannel } from '../types';

/** 池通道解析器(daemon 构造期注入):root → ready 通道或 undefined */
type RemoteChannelResolver = (root: string) => RemoteChannel | undefined;
/** 按需建连解析器(daemon 构造期注入):ready 命中直接回,未连走 pool.ensure 等连接生效。
 *  2026-12-10 用户实测「一重启远程文件都不可达,切换会话才显示」根修:重启后 GUI 恢复的文件页签
 *  在 SSH 自动重连落成前就读——sync 单点拿不到 ready 通道,handleFile/Tree 当时按本地路径处理
 *  ssh:// root,必然 404「文件不存在」且无人重试。读面等 ensure 落成即首帧就显示,免切会话。 */
type RemoteChannelEnsureResolver = (root: string) => Promise<RemoteChannel | undefined>;

let resolver: RemoteChannelResolver | undefined;
let ensureResolver: RemoteChannelEnsureResolver | undefined;

/** 注入/撤销路由解析器(daemon 构造期一行;测试假池同缝)。传 undefined=撤销(测试清场用)。 */
export function setRemoteChannelResolver(fn: RemoteChannelResolver | undefined): void {
  resolver = fn;
}

/** 注入/撤销按需建连解析器(同上构造期一行;缺席=未连时读面 503,不做等待)。 */
export function setRemoteChannelEnsureResolver(fn: RemoteChannelEnsureResolver | undefined): void {
  ensureResolver = fn;
}

/** 路由判定单点(头注):远程形态且池通道在 → 通道;否则 undefined 走本地原路径。畸形 URI
 *  (isRemoteRoot 真 but 无 hostId/path 分隔)交解析器内部兜底——本函数不解析,只判形态。 */
export function remoteChannelOf(root: string): RemoteChannel | undefined {
  if (!isRemoteRoot(root)) return undefined;
  return resolver?.(root);
}

/** 读面判定单点(2026-12-10 用户实测根修):远程形态 → ready 通道,未连则等 pool.ensure 落成
 *  (SSH 自动重连/按需重连完成后首帧即可读);ensure 失败/解析器缺席 → undefined(调用面 503)。
 *  本地 root 恒 undefined(走本地原路径,零行为变化)。 */
export async function remoteChannelReadyOf(root: string): Promise<RemoteChannel | undefined> {
  if (!isRemoteRoot(root)) return undefined;
  const ready = resolver?.(root);
  if (ready !== undefined) return ready;
  return ensureResolver === undefined ? undefined : await ensureResolver(root);
}

/** 远端 POSIX 路径拼装(base 远端绝对路径,rel 任意形态):/ 开头的 rel 视为远端绝对(镜像
 *  path.resolve 的绝对覆盖语义);. / .. 段折叠,空段(//)收敛;结果恒 / 开头无尾斜杠。 */
export function remoteJoin(base: string, rel: string): string {
  const segments: string[] = [];
  const absorb = (p: string): void => {
    for (const seg of p.split('/')) {
      if (seg === '' || seg === '.') continue;
      if (seg === '..') {
        segments.pop();
        continue;
      }
      segments.push(seg);
    }
  };
  if (rel.startsWith('/')) absorb(rel);
  else {
    absorb(base);
    absorb(rel);
  }
  return `/${segments.join('/')}`;
}

/** 远端 POSIX dirname(Task 10 dirpicker parent 面,§3 裁定手拆禁本地 path API):'/home/u' →
 *  '/home';'/a' → '/'(无更上层,根自父);'/' → '/';尾斜杠先归一('/home/u/' → '/home')。 */
export function posixDirname(p: string): string {
  if (p === '' || p === '/') return '/';
  const noTrail = p.endsWith('/') ? p.slice(0, -1) : p;
  const i = noTrail.lastIndexOf('/');
  return i <= 0 ? '/' : noTrail.slice(0, i);
}

/** 远端判界:abs 恰为 base 或在其直接之下(base 先归一去尾斜杠)——本地 startsWith(base+sep)
 *  同语义的远端镜像;不越根返回 true。base='/'(远端根工作区,`ssh://host/` 可注册形态)恒
 *  within——根即远端文件系统全域,remoteJoin 的 .. 段折叠已在根钳制,无域外形态(I-1 审查修复:
 *  原实现 base='/' 时 startsWith('//') 恒假,changeContent/safeRels/restoreChange 对一切路径
 *  误判 CHANGES_PATH 400)。 */
export function remoteWithin(base: string, abs: string): boolean {
  if (base === '/') return true;
  const b = base.length > 1 ? base.replace(/\/+$/, '') : base;
  return abs === b || abs.startsWith(`${b}/`);
}

/** 单引号安全引用(' → '\'' 惯例;composeRemoteCommand 同款)。 */
export function shq(v: string): string {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

/** 协议 exec 参数是否可裸形(不加引号)下达:白名单字符集(字母数字与 git 旗标/引用常用符)且非空
 *  ——旗标(--porcelain=v1)、git 引用(HEAD:a.txt)保持与本地 argv 序一致的可读命令形态;含空格/
 *  引号/消息类参数(如 commit -m 的 message)一律 shq 引用。安全位:整串匹配白名单才裸形,否则引用。 */
export function shellSafeArg(a: string): string {
  return a !== '' && /^[A-Za-z0-9%_+=:,@./-]+$/.test(a) ? a : shq(a);
}
