/**
 * sunshinex i18n（界面词表查询面，离线）：
 * --keys=<key,...>：读语义词库查询索引（src/i18n/generated/catalog.generated.ts），返回稳定语义
 * key 的当前语言文本与 description；缺省清单（含 --keys=）列举全量键。creator skills 的稳定查询面。
 * --json：机器可读信封（ok/language/terms/descriptions/missing）。
 */
import { formatList, getLanguage, msg, type Language } from '../../i18n';
import { I18N_QUERY_INDEX } from '../../i18n/generated/catalog.generated';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';

export const I18N_FLAG_KEYS: readonly string[] = ['json', 'keys'];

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
  const p = parseSubArgs(args, { value: ['keys'], bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) {
    return emitError('INVALID_ARG', 'usage: sunshinex i18n [--keys=<key,...>] [--json]', json);
  }
  const language = getLanguage();
  const rawKeys = typeof p.flags.keys === 'string' ? p.flags.keys : '';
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
    if (missing.length > 0) console.error(msg('cli.i18n.unknownKeys', { list: formatList(missing) }));
  }
  return 0;
}
