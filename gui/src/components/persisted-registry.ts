/**
 * localStorage 持久化注册表壳单点（entity-ref 实体注册表与 mention 片段内容注册表同构收敛）：
 * 模块加载回灌（档损坏即弃）+ 延迟落盘（setTimeout(0) 合并写）+ 上限截条（Map 插入序=铸造序,
 * 弃最老）+ 配额/隐私模式写失败即弃（内存注册表仍支撑本会话）。值形状由 parseValue 裁决
 * （非法值回 undefined 即跳过），容量与存储键随消费方注入。
 */
export function createPersistedRegistry<T>(
  storageKey: string,
  cap: number,
  parseValue: (raw: unknown) => T | undefined,
): { registry: Map<string, T>; register: (token: string, value: T) => void; persist: () => void } {
  const registry = new Map<string, T>();
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved !== null) {
      const arr = JSON.parse(saved) as unknown;
      if (Array.isArray(arr)) {
        for (const pair of arr) {
          if (Array.isArray(pair) && typeof pair[0] === 'string') {
            const v = parseValue(pair[1]);
            if (v !== undefined) registry.set(pair[0], v);
          }
        }
      }
    }
  } catch {
    // 档损坏即弃:只丢跨 launch 兜底,主链路不受影响
  }
  let queued = false;
  const flush = (): void => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      try {
        localStorage.setItem(storageKey, JSON.stringify([...registry].slice(-cap)));
      } catch {
        // 配额/隐私模式写失败即弃:内存注册表仍支撑本会话
      }
    }, 0);
  };
  const register = (token: string, value: T): void => {
    registry.set(token, value);
    flush();
  };
  return { registry, register, persist: flush };
}
