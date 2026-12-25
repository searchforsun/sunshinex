/**
 * sunshinex i18n（界面词表查询面，离线）：
 * - --keys=<key,...>：读新语义词库查询索引（src/i18n/generated/catalog.generated.ts），返回稳定
 *   语义 key 的当前语言文本与 description；creator skills 的稳定查询面（spec P0/P4 演进）；
 * - --labels=<English UI label,...>：迁移期兼容旧自动生成 t(en,zh) 目录（P5 清除）；
 * - 两者数据源独立：P0 阶段 --labels 结果保持零变化，--keys 走新词库。
 */
import { getLanguage, t, type Language } from '../../i18n';
import { I18N_CATALOG } from '../../i18n-catalog.generated';
import { I18N_QUERY_INDEX } from '../../i18n/generated/catalog.generated';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';

export const I18N_FLAG_KEYS: readonly string[] = ['json', 'keys', 'labels'];

function lookupTerms(labels: string[], language: Language): { terms: Record<string, string>; missing: string[] } {
  const terms: Record<string, string> = {};
  const missing: string[] = [];
  if (labels.length === 0) {
    for (const e of I18N_CATALOG) {
      if (terms[e.en] === undefined) terms[e.en] = language === 'zh' ? e.zh : e.en;
    }
    return { terms, missing };
  }
  for (const raw of labels) {
    const wanted = raw.trim();
    if (wanted === '') continue;
    const wantedLc = wanted.toLowerCase();
    const hit = I18N_CATALOG.find((e) => e.en.toLowerCase() === wantedLc);
    if (hit === undefined) {
      if (!missing.includes(wanted)) missing.push(wanted);
      continue;
    }
    if (terms[hit.en] === undefined) terms[hit.en] = language === 'zh' ? hit.zh : hit.en;
  }
  return { terms, missing };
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
      if (missing.length > 0) console.error(t(`unknown keys: ${missing.join(', ')}`, `未知键：${missing.join('、')}`));
    }
    return 0;
  }
  const rawLabels = typeof p.flags.labels === 'string' ? p.flags.labels : '';
  const labels = rawLabels === '' ? [] : rawLabels.split(',').map((s) => s.trim()).filter((s) => s !== '');
  const { terms, missing } = lookupTerms(labels, language);
  if (json) {
    emitJson({ ok: true, language, terms, ...(missing.length > 0 ? { missing } : {}) });
  } else {
    for (const [en, localized] of Object.entries(terms)) console.log(`${en} = ${localized}`);
    if (missing.length > 0) console.error(t(`unknown labels: ${missing.join(', ')}`, `未知标签：${missing.join('、')}`));
  }
  return 0;
}
