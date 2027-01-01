import { useEffect, useMemo, useState } from 'react';
import { FileText, Globe, Terminal } from 'lucide-react';
import { msg } from '../i18n';
import { artifactKey, artifactKindLabel, artifactTitleOf, type Artifact, type ArtifactRow } from '../artifacts';
import type { Connection } from '../connection';
import { TAB_ICONS, tabEntry } from './registry';
import { buildNewTabGroups, collectRecentArtifacts, collectRecentFiles, collectRecentWeb } from './newtab-catalog';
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
  /** 当前会话产物库数据源(缺省/欢迎页不拉;最近产物分组) */
  readonly conn?: Connection;
  readonly sessionId?: string;
  /** 刷新信号(打开页签/面板刷新 nonce) */
  readonly refreshNonce?: number;
  readonly onOpenType: (type: TabTypeId) => void;
  readonly onOpenWeb: (url: string) => void;
  readonly onOpenFile: (path: string) => void;
  /** 最近产物直达打开(按 kind 打开文件/网页/终端,不跳产物页签) */
  readonly onOpenArtifact?: (a: Artifact) => void;
}

export function NewTabPage(props: NewTabPageProps): JSX.Element {
  const { isWelcome, dev, hiddenTabIds, tabs, recentClosed, conn, sessionId, refreshNonce, onOpenType, onOpenWeb, onOpenFile, onOpenArtifact } = props;
  const groups = useMemo(
    () => buildNewTabGroups({ isWelcome, dev, hiddenTabIds }, (id) => tabEntry(id).title({})),
    [isWelcome, dev, hiddenTabIds],
  );
  const recentWeb = useMemo(() => collectRecentWeb(tabs, recentClosed), [tabs, recentClosed]);
  const recentFiles = useMemo(() => collectRecentFiles(tabs, recentClosed), [tabs, recentClosed]);
  const [artifactRows, setArtifactRows] = useState<ArtifactRow[]>([]);
  useEffect(() => {
    if (conn === undefined || sessionId === undefined || sessionId === '') {
      setArtifactRows([]);
      return;
    }
    let alive = true;
    conn.artifacts(sessionId).then(
      (r) => {
        if (alive) setArtifactRows(r.items);
      },
      () => {
        if (alive) setArtifactRows([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, sessionId, refreshNonce]);
  const recentArtifacts = useMemo(() => collectRecentArtifacts(artifactRows), [artifactRows]);

  return (
    <div className="sx-newtab">
      <div className="sx-newtab-inner">
        <section className="sx-newtab-section" aria-label={msg('common.action.open')}>
          <h2 className="sx-newtab-heading">{msg('common.action.open')}</h2>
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
                        {msg('common.action.open')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
        {(recentWeb.length > 0 || recentFiles.length > 0 || recentArtifacts.length > 0) && (
          <section className="sx-newtab-section sx-newtab-recents" aria-label={msg('tabs.newtab.recent')}>
            <h2 className="sx-newtab-heading">{msg('tabs.newtab.recent')}</h2>
            {recentWeb.length > 0 && (
              <div className="sx-newtab-group">
                <h3 className="sx-newtab-group-title">{msg('tabs.newtab.recentWeb')}</h3>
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
                <h3 className="sx-newtab-group-title">{msg('tabs.newtab.recentFiles')}</h3>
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
            {recentArtifacts.length > 0 && (
              <div className="sx-newtab-group">
                <h3 className="sx-newtab-group-title">{msg('tabs.newtab.recentArtifacts')}</h3>
                <div className="sx-newtab-grid">
                  {recentArtifacts.map((a) => {
                    const name = artifactTitleOf(a);
                    const full = a.kind === 'file' ? a.path : a.kind === 'url' ? a.url : a.command;
                    const Icon = a.kind === 'file' ? FileText : a.kind === 'url' ? Globe : Terminal;
                    return (
                      <button
                        key={artifactKey(a)}
                        type="button"
                        className="sx-newtab-recent-card"
                        data-recent-kind="artifact"
                        data-artifact-kind={a.kind}
                        aria-label={name}
                        data-tip={`${artifactKindLabel(a)}\n${full}`}
                        onClick={() => onOpenArtifact?.(a)}
                      >
                        <span className="sx-newtab-silhouette sx-newtab-sil-artifact" aria-hidden="true">
                          <span className="sx-newtab-sil-head">
                            <Icon size={15} strokeWidth={1.75} />
                            <span className="sx-newtab-sil-line" />
                          </span>
                          <span className="sx-newtab-sil-line" />
                          <span className="sx-newtab-sil-line sx-newtab-sil-mid" />
                        </span>
                        <span className="sx-newtab-recent-title">
                          <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
                          <span className="sx-newtab-recent-name">{name}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
