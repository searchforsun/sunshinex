/**
 * 统一随机标识单点（2026-12-08 用户裁定「所有生成的随机 id 全局统一格式,只是前缀拼接可能不同;
 * 破坏性更新,旧档不迁移不删除」）：形态 `前缀_` + UUID v4——`sess_bd942f07-532b-4d59-a417-9885f70f0207`。
 * 此前 15+ 处生成点七种写法（Math.random base36 / randomBytes 各种长度 / Date.now 拼接 / randomUUID）
 * 普遍太短（sch-+8hex、通道 5 位尾）、防撞弱、格式漂移；实体只在本单点选前缀（小写 [a-z0-9-]+,
 * `_` 为分隔符）。纯模块（零 node 内建）：主仓与 GUI 两侧共引同一实现（images/entry 运行时共引先例）,
 * 防 idstamp 两方言逐字漂移旧辙。v4 手写自 getRandomValues（单一代码路径）：crypto.randomUUID 在
 * 非 secure context（LAN IP/expose 直连的 http 面）缺席,getRandomValues Node≥22 与浏览器全域在。
 */

/** UUID v4 形态（idstamp 先例：多消费方形态断言同源,漂移即测试红） */
export const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 统一标识形态（前缀_ + UUID v4）：测试钉形与消费方校验共用 */
export const UNIFIED_ID_RE = /^[a-z0-9-]+_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** UUID v4（36 字符 8-4-4-4-12 小写 hex）：16 字节 CSPRNG,第 7 字节高 4 位置 4（version）、
 *  第 9 字节高 2 位置 10（variant）,其余逐位原样 */
export function randomUuid(): string {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 统一标识铸造：`前缀_UUIDv4`。前缀约定小写 [a-z0-9-]+——实体方言
 *  （sess/task/team/sched/run/grp/msg/host/cons/平台名）+ 进程内 nonce 方言（term/cmsg/mmd/proc 等） */
export function newId(prefix: string): string {
  return `${prefix}_${randomUuid()}`;
}
