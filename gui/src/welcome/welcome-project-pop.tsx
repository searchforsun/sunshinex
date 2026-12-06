import { t } from '../i18n';
import { Folder, Monitor } from 'lucide-react';
import { isRemoteExpose, pathBasename } from '../ui-util';
import { isRemoteRoot } from '../root-scheme';
import { FolderAddIcon } from '../sidebar/ProjectMenu';

/** D62 批E 自 WelcomeComposer 平移的项目弹层(筛选 2026-11-11 用户裁定:与分支弹层同款,仅筛不建):
 *  JSX 与宿主原段逐字等价,清单/选中/提示全经 props 注入零闭包依赖。 */
export function WelcomeProjectPop({
  rows,
  picked,
  query,
  onQuery,
  onPick,
  onBrowse,
  hint,
  projRef,
}: {
  rows: Array<{ slug: string; root?: string }>;
  picked: string;
  query: string;
  onQuery: (v: string) => void;
  onPick: (root: string) => void;
  onBrowse: () => void;
  hint: string;
  projRef: React.Ref<HTMLDivElement>;
}): JSX.Element {
  const baseName = pathBasename;
  const q = query.trim().toLowerCase();
  const projRows =
    q === ''
      ? rows
      : rows.filter((r) => {
          const nm = baseName(r.root ?? r.slug);
          const label = nm === 'default' || nm.startsWith('sunshinex-default') ? t('Default workspace', '默认工作区') : nm;
          return label.toLowerCase().includes(q) || (r.root ?? '').toLowerCase().includes(q);
        });
  return (
    <div className="proj-pop" role="menu" aria-label={t('Projects', '项目')} ref={projRef}>
      {/* 筛选行(2026-11-11 用户裁定:与分支弹层同款,仅筛不建);按项目名/路径包含匹配 */}
      <div className="branch-pop-filter">
        <input
          autoFocus
          value={query}
          aria-label={t('Filter projects', '筛选项目')}
          placeholder={t('Filter projects…', '筛选项目…')}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter=唯一命中即选,多命中选首个,空列表不动作
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const first = projRows[0];
            if (first !== undefined) onPick(first.root ?? '');
          }}
        />
      </div>
      {/* 工作区行滚动区(2026-11-21 用户裁定「最多显示四个,筛选/浏览固定」):仅此层纵向滚动 */}
      <div className="proj-rows-scroll">
      {projRows.map((r) => (
        <button
          key={r.slug}
          type="button"
          role="menuitem"
          className={`sx-menuitem${r.root === picked ? ' active' : ''}`}
          onClick={() => onPick(r.root ?? '')}
        >
          {/* 项目下拉条目前缀文件夹图标(2026-11-11 用户裁定,与分支项分支图标同语言) */}
          <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
          {(() => {
            const nm = baseName(r.root ?? r.slug);
            return nm === 'default' || nm.startsWith('sunshinex-default') ? t('Default workspace', '默认工作区') : nm;
          })()}
          {/* 远程工作区行 🖥 徽标(Task 14,spec §9):root 谓词判定(ssh:// 形态),名尾小屏标+
              悬浮提示;选中后确认链 newSession(root) URI 原样透传(daemon 已支持,零改口) */}
          {r.root !== undefined && isRemoteRoot(r.root) && (
            <span className="proj-remote" data-tip={t('Remote workspace', '远程工作区')}>
              {/* 14px(§13.1 规则 7 icon-min 源码扫描硬门:可点行内图标 <14 即红) */}
              <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />
            </span>
          )}
        </button>
      ))}
      </div>
      {projRows.length === 0 && <div className="proj-empty">{t('No matching project', '无匹配项目')}</div>}
      {!isRemoteExpose() && (
        <button type="button" role="menuitem" className="sx-menuitem proj-browse" onClick={onBrowse}>
          <FolderAddIcon size={14} /> {t('Choose working directory…', '选择工作目录…')}
        </button>
      )}
      {hint !== '' && <div className="proj-hint">{hint}</div>}
    </div>
  );
}
