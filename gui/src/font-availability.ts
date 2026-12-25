/**
 * 系统字族安装探测：字体预设里无法随包分发的本机字族（CJK 大字体与各平台专属字体）
 * 在下拉里按可用性过滤——缺失即隐藏，避免「选了没反应」（回退到系统字栈与默认无差）。
 * 内置字族不走本探测（app.css @font-face 声明即恒可用）；探测不可用环境（jsdom/老内核）
 * 返回 true 不隐藏任何项。单族结果缓存——字体安装集合运行期不变。
 */
const cache = new Map<string, boolean>();

/** 画布测宽对比通用族：与三基线任一条宽度不同即认定本机存在该字族 */
export function isSystemFontAvailable(family: string): boolean {
  const cached = cache.get(family);
  if (cached !== undefined) return cached;
  let available = true;
  try {
    const Ctor = (globalThis as { OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas }).OffscreenCanvas;
    if (typeof Ctor === 'function') {
      const ctx = new Ctor(8, 8).getContext('2d');
      if (ctx !== null) {
        const probe = 'mmmmmmmmmmlli1WM0@#';
        const bases = ['monospace', 'serif', 'sans-serif'] as const;
        const baseWidths = bases.map((base) => {
          ctx.font = `72px ${base}`;
          return ctx.measureText(probe).width;
        });
        const cleaned = family.replace(/['"\\]/g, '');
        available = bases.some((base, i) => {
          ctx.font = `72px '${cleaned}', ${base}`;
          return ctx.measureText(probe).width !== baseWidths[i];
        });
      }
    }
  } catch {
    available = true;
  }
  cache.set(family, available);
  return available;
}

/** 测试注入口：清缓存（单测替换 OffscreenCanvas 桩时用） */
export function resetSystemFontAvailabilityCache(): void {
  cache.clear();
}
