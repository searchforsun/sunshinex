import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';

/**
 * 虚拟窗换界会卸载滚出挂载窗的条目行,行内展开态(工具行详情/思考全文/用户气泡展开/
 * 轮尾变更列表)随组件本地 state 丢失——滚回重挂即折回「前面展开某行,滑动后自己折叠」。
 * 这里按 会话 scope + 行键 记进程内 LRU,组件重挂续态;段块级展开态(简洁折叠体/聚合组)
 * 在 ToolGroups 同口径持久。
 */
let viewScopeSeq = 0;

/** 视图实例作用域(会话 id 仅作可读前缀):同一次 Chat/转录页挂载生成的子行共享此域,
 *  虚拟窗重挂续态;不同测试/会话实例互不串态 */
export function useViewScope(sessionId: string): string {
  const [scope] = useState(() => {
    viewScopeSeq += 1;
    return `${sessionId}${viewScopeSeq}`;
  });
  return scope;
}

const CAP = 4000;
const flags = new Map<string, boolean>();
const stringSets = new Map<string, ReadonlySet<string>>();
const numberSets = new Map<string, ReadonlySet<number>>();
const storeKeyOf = (scope: string | undefined, key: string): string | null =>
  scope !== undefined && scope !== '' && key !== '' ? `${scope}\u0000${key}` : null;
function touch<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > CAP) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** 展开态布尔记忆(scope 缺席退化普通 useState 语义) */
export function useOpenMemory(
  scope: string | undefined,
  key: string,
  initial = false,
): [boolean, Dispatch<SetStateAction<boolean>>] {
  const storeKey = storeKeyOf(scope, key);
  const [open, setOpen] = useState<boolean>(() => {
    if (storeKey === null) return initial;
    return flags.get(storeKey) ?? initial;
  });
  useEffect(() => {
    if (storeKey !== null) touch(flags, storeKey, open);
  }, [storeKey, open]);
  return [open, setOpen];
}

/** 展开项集合记忆(字符串键:段内聚合组展开集) */
function useKeySetMemory<T extends string | number>(
  scope: string | undefined,
  key: string,
  store: Map<string, ReadonlySet<T>>,
): [ReadonlySet<T>, Dispatch<SetStateAction<ReadonlySet<T>>>] {
  const storeKey = storeKeyOf(scope, key);
  const [set, setSet] = useState<ReadonlySet<T>>(() => {
    const saved = storeKey === null ? undefined : store.get(storeKey);
    return saved === undefined ? new Set<T>() : new Set(saved);
  });
  useEffect(() => {
    if (storeKey !== null) touch(store, storeKey, set);
  }, [store, storeKey, set]);
  return [set, setSet];
}

/** 聚合组展开集记忆(字符键) */
export function useStringSetMemory(
  scope: string | undefined,
  key: string,
): [ReadonlySet<string>, Dispatch<SetStateAction<ReadonlySet<string>>>] {
  return useKeySetMemory(scope, key, stringSets);
}

/** 展开项序号集记忆(task_wait 逐目标行) */
export function useNumberSetMemory(
  scope: string | undefined,
  key: string,
): [ReadonlySet<number>, Dispatch<SetStateAction<ReadonlySet<number>>>] {
  return useKeySetMemory(scope, key, numberSets);
}
