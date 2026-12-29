/**
 * sunshinex i18n（界面词表查询面，离线）：
 * - --keys=<key,...>：读新语义词库查询索引（src/i18n/generated/catalog.generated.ts），返回稳定
 *   语义 key 的当前语言文本与 description；creator skills 的稳定查询面（spec P0/P4 演进）；
 * - --labels=<English UI label,...>：并查（迁移不掉词）：新目录 en 文本（大小写不敏感）反查——
 *   surface:'label' 词条优先，无 label 命中时其余 surface（button/error/notice 等动作与状态词）同域兜底
 *   （GUI 批次迁移把动作钮词迁成 button 面语义 key，解析域随行否则迁移掉词），旧自动生成 t(en,zh) 目录兜底（P5 清除）。
 */
import { getLanguage, t, type Language } from '../../i18n';
import { I18N_CATALOG, type I18nCatalogEntry } from '../../i18n-catalog.generated';
import { I18N_QUERY_INDEX } from '../../i18n/generated/catalog.generated';
import type { QueryIndexEntry } from '../../i18n/types';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';

export const I18N_FLAG_KEYS: readonly string[] = ['json', 'keys', 'labels'];

export interface LabelLookupResult {
  readonly terms: Record<string, string>;
  readonly descriptions: Record<string, string>;
  readonly missing: string[];
  readonly ambiguous: string[];
}

/**
 * 标签并查纯函数（测试可注入新/旧目录夹具）。逐标签解析序：
 * ① 新目录词条 en 反查（label 面命中优先；仅非 label 面命中时以其为解析域——迁移掉词防护）——
 *   唯一命中（或多命中同值）→ 当前语言 text（有 description 则附）；
 *   多命中异值属真歧义：交旧目录裁决（保持现行为取值），旧目录也无 → ambiguous（可判定，不静默选一个）；
 * ② 新目录未命中 → 旧目录精确匹配（现行为）；③ 都未命中 → missing。
 * terms/descriptions 以命中词条英文原文为键；同值多命中时优先精确大小写命中
 * （真仓存在混合大小写重复组，如 'Agent teams'/'Agent Teams'——键必须随请求大小写，
 * creator skills 按请求原文 terms[<label>] 消费）。
 */
export function lookupLabel(
  labels: string[],
  language: Language,
  index: readonly QueryIndexEntry[] = I18N_QUERY_INDEX,
  legacy: readonly I18nCatalogEntry[] = I18N_CATALOG,
): LabelLookupResult {
  const terms: Record<string, string> = {};
  const descriptions: Record<string, string> = {};
  const missing: string[] = [];
  const ambiguous: string[] = [];
  if (labels.length === 0) {
    for (const e of legacy) {
      if (terms[e.en] === undefined) terms[e.en] = language === 'zh' ? e.zh : e.en;
    }
    return { terms, descriptions, missing, ambiguous };
  }
  for (const raw of labels) {
    const wanted = raw.trim();
    if (wanted === '') continue;
    const wantedLc = wanted.toLowerCase();
    const matched = index.filter((e) => e.text.en.toLowerCase() === wantedLc);
    const labelHits = matched.filter((e) => e.surface === 'label');
    const hits = labelHits.length > 0 ? labelHits : matched;
    if (hits.length === 0) {
      const hit = legacy.find((e) => e.en.toLowerCase() === wantedLc);
      if (hit === undefined) {
        if (!missing.includes(wanted)) missing.push(wanted);
        continue;
      }
      if (terms[hit.en] === undefined) terms[hit.en] = language === 'zh' ? hit.zh : hit.en;
      continue;
    }
    const texts = new Set(hits.map((e) => e.text[language] ?? e.text.en));
    if (texts.size > 1) {
      const legacyHit = legacy.find((e) => e.en === wanted) ?? legacy.find((e) => e.en.toLowerCase() === wantedLc);
      if (legacyHit === undefined) {
        if (!ambiguous.includes(wanted)) ambiguous.push(wanted);
        continue;
      }
      if (terms[legacyHit.en] === undefined) terms[legacyHit.en] = language === 'zh' ? legacyHit.zh : legacyHit.en;
      continue;
    }
    const exact = hits.find((e) => e.text.en === wanted) ?? hits[0];
    const key = exact.text.en;
    if (terms[key] === undefined) terms[key] = exact.text[language] ?? exact.text.en;
    const descs = new Set(hits.map((e) => e.description[language] ?? e.description.en ?? ''));
    if (descs.size === 1) {
      const description = [...descs][0];
      if (description !== '') descriptions[key] = description;
    }
  }
  return { terms, descriptions, missing, ambiguous };
}

function lookupKeys(
  keys: string[],
  language: Language,
): { terms: Record<string, string>; descriptions: Record<string, string>; missing: string[] } {
  const byKey = new Map(I18N_QUERY_INDEX.map((entry) => [entry.key, entry]));
  const terms: Record<string, string> = {};
  const descriptions: Record<string, string> = {};
  const missing: string[] = [];
  const wanted = keys.length === 0 ? I18N_QUERY_INDEX.map((entry) => entry.key) : keys;
  for (const raw of wanted) {
    const key = raw.trim();
    if (key === '') continue;
    const entry = byKey.get(key);
    if (entry === undefined) {
      if (!missing.includes(key)) missing.push(key);
      continue;
    }
    terms[key] = entry.text[language] ?? entry.text.en ?? key;
    const description = entry.description[language] ?? entry.description.en;
    if (description !== undefined && description !== '') descriptions[key] = description;
  }
  return { terms, descriptions, missing };
}

export function runI18n(args: string[]): number {
  const p = parseSubArgs(args, { value: ['labels', 'keys'], bool: ['json'] });
  const json = p.flags.json === true;
  const hasLabels = typeof p.flags.labels === 'string';
  const hasKeys = typeof p.flags.keys === 'string';
  if (p.bad || p.positional.length > 0 || (hasLabels && hasKeys)) {
    return emitError('INVALID_ARG', 'usage: sunshinex i18n [--keys=<key,...>] [--labels=<English UI label,...>] [--json]', json);
  }
  const language = getLanguage();
  if (hasKeys) {
    const rawKeys = p.flags.keys as string;
    const keys = rawKeys === '' ? [] : rawKeys.split(',').map((s) => s.trim()).filter((s) => s !== '');
    const { terms, descriptions, missing } = lookupKeys(keys, language);
    if (json) {
      emitJson({
        ok: true,
        language,
        terms,
        ...(Object.keys(descriptions).length > 0 ? { descriptions } : {}),
        ...(missing.length > 0 ? { missing } : {}),
      });
    } else {
      for (const [key, text] of Object.entries(terms)) console.log(`${key} = ${text}`);
      for (const [key, description] of Object.entries(descriptions)) console.log(`${key}.description = ${description}`);
      // 键清单连接符语言相关（en ', ' / zh '、'），词库单键单参数集无法逐字承载双形态——本位点暂留迁移期
      // 双语兼容桥，待词库支持语言相关参数渲染后迁入词库（sweep 计数保留，i18n.ts 三处同根因）
      if (missing.length > 0) console.error(t(`unknown keys: ${missing.join(', ')}`, `未知键：${missing.join('、')}`));
    }
    return 0;
  }
  const rawLabels = typeof p.flags.labels === 'string' ? p.flags.labels : '';
  const labels = rawLabels === '' ? [] : rawLabels.split(',').map((s) => s.trim()).filter((s) => s !== '');
  const { terms, descriptions, missing, ambiguous } = lookupLabel(labels, language);
  if (json) {
    emitJson({
      ok: true,
      language,
      terms,
      ...(Object.keys(descriptions).length > 0 ? { descriptions } : {}),
      ...(missing.length > 0 ? { missing } : {}),
      ...(ambiguous.length > 0 ? { ambiguous } : {}),
    });
  } else {
    for (const [en, localized] of Object.entries(terms)) console.log(`${en} = ${localized}`);
    // 标签/歧义清单连接符语言相关（en ', ' / zh '、'）——与上方 unknown keys 同根因，暂留迁移期双语兼容桥
    if (missing.length > 0) console.error(t(`unknown labels: ${missing.join(', ')}`, `未知标签：${missing.join('、')}`));
    if (ambiguous.length > 0) console.error(t(`ambiguous labels: ${ambiguous.join(', ')}`, `歧义标签：${ambiguous.join('、')}`));
  }
  return 0;
}
