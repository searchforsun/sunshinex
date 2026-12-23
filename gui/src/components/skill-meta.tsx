import type { SkillResultMeta } from '../pages/chat/tool-entry-data';

/** frontmatter 值展示格式：标量原样、列表逗号分隔、递归映射逐行 `key: value`（缩进子级） */
function formatMetaValue(v: unknown, depth = 0): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    return v
      .map((x) => {
        if (x !== null && typeof x === 'object') return formatMetaValue(x, depth);
        return typeof x === 'string' ? x : JSON.stringify(x);
      })
      .join('\n');
  }
  if (v !== null && typeof v === 'object') {
    const pad = '  '.repeat(depth);
    return Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => {
        if (x !== null && typeof x === 'object') {
          const child = formatMetaValue(x, depth + 1);
          return child.includes('\n') ? `${pad}${k}:\n${child}` : `${pad}${k}:\n${pad}  ${child}`;
        }
        return `${pad}${k}: ${typeof x === 'string' ? x : JSON.stringify(x)}`;
      })
      .join('\n');
  }
  return v === undefined ? '' : JSON.stringify(v);
}

/** 技能元数据块（skill 工具展开体 / 设置页技能预览共用）：name/id/version + description +
 *  落盘目录 + frontmatter 余下全量元数据（kind/params/自定义键全显，不丢非标准字段）。 */
export function SkillMeta({
  name,
  id,
  version,
  description,
  directory,
  metadata,
}: SkillResultMeta): JSX.Element | null {
  const hasHead = (name !== undefined && name !== '') || (id !== undefined && id !== '') || (version !== undefined && version !== '');
  const desc = description !== undefined ? description.trim() : '';
  const dir = directory !== undefined ? directory.trim() : '';
  /** 余下元数据：剔除已由头行/描述/目录承载的标准键，其余按原始序全显 */
  const extraRows: Array<[string, string]> = [];
  if (metadata !== undefined) {
    for (const [k, v] of Object.entries(metadata)) {
      // 只跳过已由头行/描述承载且值相同的标准键；同名字段不同值/其余自定义键一律全显
      if (k === 'name' && v === name) continue;
      if (k === 'description' && typeof v === 'string' && v.trim() === desc) continue;
      if (k === 'version' && v === version) continue;
      const text = formatMetaValue(v).trim();
      if (text !== '') extraRows.push([k, text]);
    }
  }
  if (!hasHead && desc === '' && dir === '' && extraRows.length === 0) return null;
  return (
    <div className="sx-skill-meta">
      {hasHead && (
        <div className="sx-skill-meta-head">
          {name !== undefined && name !== '' && <span className="sx-skill-meta-name">{name}</span>}
          {id !== undefined && id !== '' && id !== name && <span className="sx-skill-meta-id">{id}</span>}
          {version !== undefined && version !== '' && (
            <span className="sx-skill-meta-ver">{version.startsWith('v') ? version : `v${version}`}</span>
          )}
        </div>
      )}
      {desc !== '' && <p className="sx-skill-meta-desc">{desc}</p>}
      {dir !== '' && <div className="sx-skill-meta-dir">{dir}</div>}
      {extraRows.length > 0 && (
        <dl className="sx-skill-meta-extra">
          {extraRows.map(([k, v]) => (
            <div key={k} className="sx-skill-meta-row">
              <dt className="sx-skill-meta-key">{k}</dt>
              <dd className="sx-skill-meta-val">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
