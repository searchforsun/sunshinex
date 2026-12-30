import { useMemo } from 'react';
import { FileText, Globe } from 'lucide-react';
import { t } from '../i18n';
import { TAB_ICONS, tabEntry } from './registry';
import { buildNewTabGroups, collectRecentFiles, collectRecentWeb } from './newtab-catalog';
import type { ClosedTab, TabInstance, TabTypeId } from './tab-state';

/**
 * 新标签页(「+」打开 / 空侧栏直显):上面按分组展示各类页签(图标 名称 简短描述 打开,
 * 最多两列/有最大宽度/过窄一列),下面展示最近打开网页与文件的剪影卡片(每类有上限);
 * 点击任意项由宿主原地把新标签页变成对应页签(空侧栏直显态则常规开签)。
 * 欢迎页按可见性单点收窄(浏览器恒可、终端仅开发者);最近记录取自当前座的打开中+最近关闭页签。
 */
export interface NewTabPageProps {
  readonly isWelcome: boolean;
  readonly dev: boolean;
  readonly hiddenTabIds?: ReadonlySet<string>;
  readonly tabs: readonly TabInstance[];
  readonly recentClosed: readonly ClosedTab[];
  readonly onOpenType: (type: TabTypeId) => void;
  readonly onOpenWeb: (url: string) => void;
  readonly onOpenFile: (path: string) => void;
}

export function NewTabPage(props: NewTabPageProps): JSX.Element {
  const { isWelcome, dev, hiddenTabIds, tabs, recentClosed, onOpenType, onOpenWeb, onOpenFile } = props;
  const groups = useMemo(
    () => buildNewTabGroups({ isWelcome, dev, hiddenTabIds }, (id) => tabEntry(id).title({})),
    [isWelcome, dev, hiddenTabIds],
  );
  const recentWeb = useMemo(() => collectRecentWeb(tabs, recentClosed), [tabs, recentClosed]);
  const recentFiles = useMemo(() => collectRecentFiles(tabs, recentClosed), [tabs, recentClosed]);

  return (
    <div className="sx-newtab">
      <div className="sx-newtab-inner">
        <section className="sx-newtab-section" aria-label={t('Open', '打开')}>
          <h2 className="sx-newtab-heading">{t('Open', '打开')}</h2>
          {groups.map((group) => (
            <div className="sx-newtab-group" key={group.id}>
              <h3 className="sx-newtab-group-title">{group.title}</h3>
              <div className="sx-newtab-grid">
                {group.items.map((item) => {
                  const Icon = TAB_ICONS[item.id] ?? FileText;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="sx-newtab-card"
                      data-tab-type={item.id}
                      aria-label={item.title}
                      onClick={() => onOpenType(item.id)}
                    >
                      <span className="sx-newtab-card-icon" aria-hidden="true">
                        <Icon size={18} strokeWidth={1.75} />
                      </span>
                      <span className="sx-newtab-card-body">
                        <span className="sx-newtab-card-name">{item.title}</span>
                        <span className="sx-newtab-card-desc" data-tip={item.description}>
                          {item.description}
                        </span>
                      </span>
                      <span className="sx-newtab-open" aria-hidden="true">
                        {t('Open', '打开')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
        {(recentWeb.length > 0 || recentFiles.length > 0) && (
          <section className="sx-newtab-section sx-newtab-recents" aria-label={t('Recent', '最近打开')}>
            <h2 className="sx-newtab-heading">{t('Recent', '最近打开')}</h2>
            {recentWeb.length > 0 && (
              <div className="sx-newtab-group">
                <h3 className="sx-newtab-group-title">{t('Web pages', '最近网页')}</h3>
                <div className="sx-newtab-grid">
                  {recentWeb.map((item) => (
                    <button
                      key={item.url}
                      type="button"
                      className="sx-newtab-recent-card"
                      data-recent-kind="web"
                      aria-label={item.title}
                      data-tip={item.url}
                      onClick={() => onOpenWeb(item.url)}
                    >
                      <span className="sx-newtab-silhouette sx-newtab-sil-web" aria-hidden="true">
                        <span className="sx-newtab-sil-bar">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span className="sx-newtab-sil-line" />
                        <span className="sx-newtab-sil-line sx-newtab-sil-mid" />
                        <span className="sx-newtab-sil-line sx-newtab-sil-short" />
                      </span>
                      <span className="sx-newtab-recent-title">
                        {item.icon !== undefined ? (
                          <img className="sx-newtab-recent-fav" src={item.icon} alt="" aria-hidden="true" />
                        ) : (
                          <Globe size={14} strokeWidth={1.75} aria-hidden="true" />
                        )}
                        <span className="sx-newtab-recent-name">{item.title}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {recentFiles.length > 0 && (
              <div className="sx-newtab-group">
                <h3 className="sx-newtab-group-title">{t('Files', '最近文件')}</h3>
                <div className="sx-newtab-grid">
                  {recentFiles.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      className="sx-newtab-recent-card"
                      data-recent-kind="file"
                      aria-label={item.title}
                      data-tip={item.path}
                      onClick={() => onOpenFile(item.path)}
                    >
                      <span className="sx-newtab-silhouette sx-newtab-sil-file" aria-hidden="true">
                        <span className="sx-newtab-sil-line sx-newtab-sil-short" />
                        <span className="sx-newtab-sil-line" />
                        <span className="sx-newtab-sil-line sx-newtab-sil-mid" />
                        <span className="sx-newtab-sil-line sx-newtab-sil-short" />
                      </span>
                      <span className="sx-newtab-recent-title">
                        <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
                        <span className="sx-newtab-recent-name">{item.title}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
