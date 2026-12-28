import { useState } from 'react';
import { LruMap } from './lru-map';
import type { Connection } from './connection';

/**
 * images-cache 引用解析(「图片暂存项目数据目录 images-cache,上下文引用文件
 * 地址」GUI 显示面):daemon 档/上下文里的图片附件是文件地址(dataURL/http 之外的本地路径),
 * 气泡/工具行缩略图经既有 /app/file 端点取回 base64 转 dataURL 显示。三态:dataURL/http 原样
 * 直显;本地地址取回成功→dataURL;取回失败(原始图片已删等)→ null=渲染占位图标识(不显破图)。
 * 模块级 memo(键=root+\n+src,内容寻址文件名永不变更):同图跨重渲/跨重挂零重复拉取,
 * 失败结果同样缓存(文件已删不反复打端点)。
 * 4C-1 双帽:条数 ≤ IMAGES_CACHE_MAX_ENTRIES 且估算字节(dataURL 字符串长度)≤
 * IMAGES_CACHE_MAX_BYTES——超任一帽在插入面循环淘汰最旧(LruMap 插入序),长会话大图不再
 * 无界驻留;缓存在解析面透明(命中/淘汰只影响重拉,不改渲染输出)。
 */
/** 条数帽(条) */
export const IMAGES_CACHE_MAX_ENTRIES = 80;
/** 字节估算帽:dataURL 字符串长度(UTF-16 code unit 数)——保守估不低估即可 */
export const IMAGES_CACHE_MAX_BYTES = 24 * 1024 * 1024;
/** memo 在驻估算字节(dataURL/哨兵串 .length):条数帽淘汰经 onEvict 扣账,字节帽淘汰就地扣账 */
let bytes = 0;
/** memo 值恒为串(成功=dataURL;失败=FAILED 哨兵——hook 返回面才以 null 表达) */
const memo = new LruMap<string, string>(IMAGES_CACHE_MAX_ENTRIES, (_k, v) => {
  bytes -= v.length;
});
const inflight = new Set<string>();

/** 4C-1 测试/诊断探针:条数、在驻估算字节、按键在场判定(不改状态) */
export function imagesCacheProbe(): { entries: number; bytes: number; has(key: string): boolean } {
  return { entries: memo.size, bytes, has: (key) => memo.has(key) };
}

/** 插入单点(then/catch 共用):写入后循环淘汰最旧直至双帽同时成立。**保底最新条**:字节帽
 *  循环永不淘汰表内唯一条(=刚插入者)——单条即超 24MB 的病态图允许瞬时越帽驻留,否则自逐 →
 *  in-flight 已释 → 下一次渲染 miss 再拉 → 自逐... 无限重拉/重渲环(Fix Round 1 回归测试实证)。 */
function memoPut(key: string, value: string): void {
  bytes += value.length - (memo.peek(key)?.length ?? 0);
  memo.set(key, value); // 条数帽:超帽淘汰走 onEvict(自动扣字节)
  while (memo.size > 1 && bytes > IMAGES_CACHE_MAX_BYTES) {
    const oldest = memo.firstKey() as string;
    bytes -= (memo.peek(oldest) as string).length;
    memo.delete(oldest); // 字节帽淘汰=显式 delete(不经 onEvict,上方已扣)
  }
}

/** 取回失败哨兵(memo 值;hook 返回面以 null 表达) */
const FAILED = '\u0000failed';

/** 本地图片引用判定:dataURL/http(s) 之外的形态一律按本地文件地址走解析(含 images-cache
 * 绝对地址与任意工作区/数据目录路径) */
export function isLocalImageRef(src: string): boolean {
  return !src.startsWith('data:') && !/^https?:\/\//i.test(src);
}

/** 提交前图片材料化（本地路径引用 → dataURL）：队列/历史编辑回填的缓存路径在提交面统一转 dataURL
 *  （HTTP 提交/steer/重发校验只收 dataURL；已有同图走 memo 命中零重复拉取）。失败明确抛错（不静默丢图）。 */
export async function materializeImageRefs(
  conn: Connection | null,
  root: string | undefined,
  images: readonly string[] | undefined,
): Promise<string[] | undefined> {
  if (images === undefined) return undefined;
  if (images.length === 0) return [];
  const out: string[] = [];
  for (const src of images) {
    if (!isLocalImageRef(src)) {
      out.push(src);
      continue;
    }
    if (conn === null || root === undefined) throw new Error(`image unavailable: ${src}`);
    const key = `${root}\n${src}`;
    const hit = memo.get(key);
    if (hit !== undefined) {
      if (hit === FAILED) throw new Error(`image unavailable: ${src}`);
      out.push(hit);
      continue;
    }
    try {
      const r = await conn.appFile(root, src);
      const val = r.type === 'image' && r.mime !== undefined && r.data !== undefined ? `data:${r.mime};base64,${r.data}` : FAILED;
      memoPut(key, val);
      if (val === FAILED) throw new Error(`image unavailable: ${src}`);
      out.push(val);
    } catch {
      memoPut(key, FAILED);
      throw new Error(`image unavailable: ${src}`);
    }
  }
  return out;
}

/** 图片数组解析 hook:入参原序返回 (string|null)[]——string=可直接进 <img src>(dataURL 或
 * 原样透传形态);null=原始图片不可得(渲染占位);''=解析在途 */
export function useResolvedImages(conn: Connection | null, root: string | undefined, images: readonly string[] | undefined): Array<string | null> {
  const [, setTick] = useState(0);
  const out: Array<string | null> = [];
  for (const src of images ?? []) {
    if (!isLocalImageRef(src) || root === undefined || conn === null) {
      out.push(src);
      continue;
    }
    const key = `${root}\n${src}`;
    const hit = memo.get(key);
    if (hit !== undefined) {
      out.push(hit === FAILED ? null : hit);
      continue;
    }
    if (!inflight.has(key)) {
      inflight.add(key);
      void conn
        .appFile(root, src)
        .then((r) => {
          inflight.delete(key); // settle 即释(Fix Round 1):被双帽淘汰的键可重走 miss → 重拉,
          // 否则 in-flight 幽灵永久占位 → 驱逐图永远 ''(消费面回落裸路径=破图)
          memoPut(key, r.type === 'image' && r.mime !== undefined && r.data !== undefined ? `data:${r.mime};base64,${r.data}` : FAILED);
          setTick((t) => t + 1);
        })
        .catch(() => {
          inflight.delete(key); // settle 即释(失败同样缓存 FAILED,重渲走 memo 命中不再重拉)
          memoPut(key, FAILED); // 缺档/端点失败:占位面(原始图片已删也要有标识)
          setTick((t) => t + 1);
        });
    }
    out.push('');
  }
  return out;
}
