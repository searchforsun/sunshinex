/**
 * sunshinex i18n（creator skills 界面词表查询面，离线）：
 * 读取自动生成的 i18n KV 目录（src/i18n-catalog.generated.ts，源=src/ 与 gui/src/ 的静态
 * t(en, zh) 调用），按当前 CLI/GUI 语言返回「英文界面标签 → 当前语言界面标签」映射。
 * skill 先 `sunshinex i18n --json --labels=Name,Model` 取当前语言术语，再对用户说话——
 * 不再在 skill 正文里硬编码中文说明。
 */
import { getLanguage, t } from '../../i18n';
import { I18N_CATALOG } from '../../i18n-catalog.generated';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';

export const I18N_FLAG_KEYS: readonly string[] = ['json', 'labels'];

/** 精确（忽略大小写）匹配英文界面标签；重复英文键取目录排序首个；未命中进 missing */
function lookupTerms(labels: string[], language: 'en' | 'zh'): { terms: Record<string, string>; missing: string[] } {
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

export function runI18n(args: string[]): number {
  const p = parseSubArgs(args, { value: ['labels'], bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return emitError('INVALID_ARG', 'usage: sunshinex i18n [--labels=<English UI label,...>] [--json]', json);
  const rawLabels = typeof p.flags.labels === 'string' ? p.flags.labels : '';
  const labels = rawLabels === '' ? [] : rawLabels.split(',').map((s) => s.trim()).filter((s) => s !== '');
  const language = getLanguage();
  const { terms, missing } = lookupTerms(labels, language);
  if (json) {
    emitJson({ ok: true, language, terms, ...(missing.length > 0 ? { missing } : {}) });
  } else {
    for (const [en, localized] of Object.entries(terms)) console.log(`${en} = ${localized}`);
    if (missing.length > 0) console.error(t(`unknown labels: ${missing.join(', ')}`, `未知标签：${missing.join('、')}`));
  }
  return 0;
}
