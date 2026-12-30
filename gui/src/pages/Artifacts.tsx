import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArtifactCardView } from './chat/ArtifactsStrip';
import { artifactKey, artifactKindLabel, artifactTitleOf, type ArtifactRow } from '../artifacts';
import { t } from '../i18n';
import { withMinSpin } from '../ui-util';
import type { Connection } from '../connection';
import { BoardEmptyState, TabRefreshButton } from '../tabs/tab-bits';
import { groupByDate, ListSearchInput, matchesQuery } from '../tabs/time-list';

/** 产物库页签(spec §6;kind 化):会话级聚合(GET /session/:id/artifacts,
 *  跨 run 按 artifactKey 去重保留最新,含子 run);行卡复用轮末 ArtifactCardView 三分支
 *  (file=侧栏预览+外部菜单/url=右栏 Web 页签+系统浏览器/command=复制);点行名=file 侧栏预览。
 *  onOpError=外部打开失败浮出——页签装配面(registry Package)暂无错误回传面,prop 可选缺省不接线 */
export function ArtifactsTab({ conn, sessionId, root, refreshNonce, onOpenFile, onOpenWeb, onRunInTerminal, onOpError }: {
  conn: Connection;
  sessionId: string;
  root?: string;
  refreshNonce?: number;
  onOpenFile?: (p: string) => void;
  onOpenWeb?: (url: string) => void;
  onRunInTerminal?: (command: string) => void;
  onOpError?: (err: unknown) => void;
}): JSX.Element {
  const [items, setItems] = useState<ArtifactRow[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback((): Promise<void> => {
    if (sessionId === '') {
      setItems([]);
      setError('');
      return Promise.resolve();
    }
    return conn
      .artifacts(sessionId)
      .then((r) => {
        setItems(r.items);
        setError('');
      }, (err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      // 错误已在 then 第二参落态;尾随 catch 仅防 setError/then 链本身抛错外溢
      .catch(() => {});
  }, [conn, sessionId]);
  const refresh = (): void => {
    if (refreshing) return;
    setRefreshing(true);
    void withMinSpin(load()).finally(() => setRefreshing(false));
  };
  useEffect(() => {
    void load();
  }, [load, refreshNonce]);

  const [query, setQuery] = useState('');
  const filtered = useMemo(() => (items ?? []).filter((a) => {
    const full = a.kind === 'file' ? a.path : a.kind === 'url' ? a.url : a.command;
    return matchesQuery(query, [artifactTitleOf(a), a.desc, artifactKindLabel(a), full]);
  }), [items, query]);
  const dateGroups = useMemo(() => groupByDate(filtered, (a) => a.endedTs ?? 0), [filtered]);
  const empty = items !== null && items.length === 0;
  return (
    <div className="sx-artifacts-page">
      <div className="insight-bar">
        <TabRefreshButton onClick={refresh} fetching={refreshing} />
        <ListSearchInput value={query} onChange={setQuery} placeholder={t('Search artifacts...', '搜索产物...')} ariaLabel={t('Search artifacts', '搜索产物')} />
      </div>
      {error !== '' && <div className="sx-artifacts-empty">{error}</div>}
      {error === '' && items === null && <div className="sx-artifacts-empty">{t('Loading...', '加载中...')}</div>}
      {empty && (
        <BoardEmptyState
          title={t('No artifacts yet', '暂无产物')}
          hint={t('Files and links the assistant produces will appear here.', '助手产出的文件和链接会显示在这里。')}
        />
      )}
      {items !== null && items.length > 0 && filtered.length === 0 && (
        <BoardEmptyState title={t('No matching artifacts', '无匹配产物')} />
      )}
      {dateGroups.length > 0 && (
        <div className="sx-date-groups">
          {dateGroups.map((g) => (
            <section key={g.key} className="sx-date-group" data-date-group={g.key}>
              <h3 className="sx-date-heading">{g.label}</h3>
              <div className="sx-artifacts-grid">
                {g.items.map((a) => (
                  <ArtifactCardView
                    key={`${artifactKey(a)}:${a.runSeq}`}
                    a={a}
                    conn={conn}
                    root={root}
                    variant="library"
                    actions={{
                      onOpenFile,
                      onOpenWeb,
                      onRunInTerminal,
                      onOpError,
                    }}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
