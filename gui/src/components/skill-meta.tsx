import type { SkillResultMeta } from '../pages/chat/tool-entry-data';

/** 技能元数据块（skill 工具展开体 / 设置页技能预览共用）：name/id/version + description +
 *  落盘目录；纯呈现，description 为空时整行不渲染（旧档无 Description 行仍显其余字段）。 */
export function SkillMeta({
  name,
  id,
  version,
  description,
  directory,
}: SkillResultMeta): JSX.Element | null {
  const hasHead = (name !== undefined && name !== '') || (id !== undefined && id !== '') || (version !== undefined && version !== '');
  const desc = description !== undefined ? description.trim() : '';
  const dir = directory !== undefined ? directory.trim() : '';
  if (!hasHead && desc === '' && dir === '') return null;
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
    </div>
  );
}
