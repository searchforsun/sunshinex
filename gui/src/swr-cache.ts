/**
 * 连接级 SWR 缓存（按 conn 实例 WeakMap 隔离，跨测试零串态、换连接自动 GC）：
 * 用于左栏菜单抽屉与设置页各面板的「首帧秒出 + 后台静默刷新」——卸载重挂不回退 null 闪屏，
 * 挂载后照常后台发请求对齐最新服务端状态（配合 listShallowEqual / config-changed 实时更新）。
 */

const store = new WeakMap<object, Map<string, unknown>>();

function bucketOf(conn: object): Map<string, unknown> {
  let b = store.get(conn);
  if (b === undefined) {
    b = new Map();
    store.set(conn, b);
  }
  return b;
}

export function swrGet<T>(conn: object | null | undefined, key: string): T | undefined {
  if (conn === null || conn === undefined) return undefined;
  return store.get(conn)?.get(key) as T | undefined;
}

export function swrSet<T>(conn: object | null | undefined, key: string, value: T): void {
  if (conn === null || conn === undefined) return;
  bucketOf(conn).set(key, value);
}
