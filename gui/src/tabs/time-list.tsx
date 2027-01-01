import { Search, X } from 'lucide-react';
import { msg } from '../i18n';

/**
 * 侧栏列表页共用件：日期分组 / 搜索过滤 / 搜索输入框。
 * 分组按本地日期（今天、昨天、YYYY-MM-DD；缺时标归「未标注日期」）；组内按时间倒序，
 * 同刻保持源顺序稳定。各列表页仅消费各自的时间字段与过滤文本，不重复实现日期口径。
 */

const p2 = (n: number): string => String(n).padStart(2, '0');
const keyOfDate = (d: Date): string => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

export interface DateGroup<T> {
  readonly key: string;
  readonly label: string;
  readonly items: readonly T[];
}

/** 记忆 modified 等字段兼容：number 毫秒 / ISO 串 / YYYY-MM-DD(按本地日解析)；非法或缺省=0 */
export function parseStampMs(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : 0;
  if (typeof raw !== 'string') return 0;
  const s = raw.trim();
  if (s === '') return 0;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (dateOnly !== null) {
    const d = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    return Number.isFinite(d.getTime()) && d.getTime() > 0 ? d.getTime() : 0;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** 搜索词命中：大小写不敏感；空格分词时要求全部词项命中。空查询恒真 */
export function matchesQuery(query: string, fields: ReadonlyArray<string | undefined | null>): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  const hay = fields.filter((f): f is string => typeof f === 'string' && f !== '').join('\n').toLowerCase();
  return needle.split(/\s+/).every((part) => hay.includes(part));
}

/** 按本地日期分组并按时间倒序；空时标归「未标注日期」置尾 */
export function groupByDate<T>(items: readonly T[], tsOf: (item: T) => number, now = Date.now()): DateGroup<T>[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const todayKey = keyOfDate(today);
  const yesterdayKey = keyOfDate(yesterday);
  const rows = items
    .map((item, index) => ({ item, index, ts: tsOf(item) }))
    .sort((a, b) => (a.ts === b.ts ? a.index - b.index : b.ts - a.ts));
  const buckets = new Map<string, { key: string; label: string; sort: number; items: T[] }>();
  for (const row of rows) {
    let key = 'undated';
    let label = msg('tabs.time.undated');
    let sort = -Infinity;
    if (Number.isFinite(row.ts) && row.ts > 0) {
      const d = new Date(row.ts);
      if (!Number.isNaN(d.getTime())) {
        key = keyOfDate(d);
        label = key === todayKey ? msg('tabs.time.today') : key === yesterdayKey ? msg('tabs.time.yesterday') : key;
        sort = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      }
    }
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = { key, label, sort, items: [] };
      buckets.set(key, bucket);
    }
    bucket.items.push(row.item);
  }
  return [...buckets.values()].sort((a, b) => b.sort - a.sort).map(({ key, label, items: groupItems }) => ({ key, label, items: groupItems }));
}

/** 列表页顶部搜索过滤框（复用查询群消息同款 .sx-search-input-wrap 皮肤与高度；Esc/清除钮清空） */
export function ListSearchInput({ value, onChange, placeholder, ariaLabel }: {
  readonly value: string;
  readonly onChange: (v: string) => void;
  readonly placeholder: string;
  readonly ariaLabel: string;
}): JSX.Element {
  return (
    <div className="sx-list-search">
      <div className="sx-search-input-wrap">
        <Search size={14} strokeWidth={1.75} aria-hidden="true" className="sx-search-glyph" />
        <input
          aria-label={ariaLabel}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onChange('');
          }}
        />
        {value !== '' && (
          <button type="button" aria-label={msg('tabs.common.clearSearch')} onClick={() => onChange('')}>
            <X size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>
    </div>
  );
}
