/**
 * LruMap(4C-1 有界内存治理):基于 JS Map 插入序的最小 LRU 封装——命中 delete+set 移尾,
 * set 后超帽删首项(最旧),彻底替代「达到上限 .clear() 整表雪崩」的缓存悬崖
 * (mdHastCache/hlCache/svgCache/md 图片座位桶/images-cache memo/seenPids 同一消费口径)。
 *
 * 契约(容量 cap ≥ 1,构造即校验):
 * - `get(k)`:命中即提升到尾(最近使用);缺失返回 undefined;
 * - `set(k,v)`:写入(既有键=值更新+移尾),随后若超过 cap 则从首项(最旧)逐个淘汰,
 *   每淘汰一项回调一次 `onEvict(k,v)`(可选);
 * - `has/delete/clear/size`:Map 语义透传。注意口径:显式 `delete`/`clear` **不算淘汰**,
 *   不触发 onEvict(onEvict 只在容量淘汰面触发——调用方主动清理自会成对清理关联结构);
 * - `firstKey()`:首项键(最旧;字节帽循环/诊断用);
 * - `keys()/entries()`:插入序(LRU 序,首=最旧)透传迭代器。
 *
 * 不继承 Map(封死绕过记账的原生 set/get 通道);get 缺失值与「存了 undefined」用 has 区分。
 */
export class LruMap<K, V> {
  private readonly map = new Map<K, V>();

  constructor(readonly cap: number, private readonly onEvict?: (k: K, v: V) => void) {
    if (!Number.isFinite(cap) || cap < 1 || !Number.isInteger(cap)) throw new RangeError(`LruMap cap must be an integer >= 1, got ${String(cap)}`);
  }

  get size(): number {
    return this.map.size;
  }

  /** 命中即移尾(promote——LRU 的「使用」面) */
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const v = this.map.get(key) as V;
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  /** 写入+超帽淘汰最旧(每淘汰一项回调 onEvict(k,v)) */
  set(key: K, value: V): this {
    if (this.map.has(key)) this.map.delete(key); // 既有键:删旧位再写=移尾
    this.map.set(key, value);
    while (this.map.size > this.cap) {
      const oldest = this.map.keys().next().value as K;
      const v = this.map.get(oldest) as V;
      this.map.delete(oldest);
      this.onEvict?.(oldest, v);
    }
    return this;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  /** 显式删除(非淘汰:不触发 onEvict) */
  delete(key: K): boolean {
    return this.map.delete(key);
  }

  /** 整表清空(非淘汰:不触发 onEvict) */
  clear(): void {
    this.map.clear();
  }

  /** 首项键=最旧(空表 undefined)——字节帽「淘汰到双帽成立」循环消费 */
  firstKey(): K | undefined {
    return this.map.keys().next().value;
  }

  /** 非提升读(不改变 LRU 序;取值面同 get)——淘汰循环读最旧项值专用 */
  peek(key: K): V | undefined {
    return this.map.get(key);
  }

  keys(): IterableIterator<K> {
    return this.map.keys();
  }

  entries(): IterableIterator<[K, V]> {
    return this.map.entries();
  }
}
