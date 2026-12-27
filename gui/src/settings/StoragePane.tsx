import { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { CacheClearResp, CacheStatusResp, SettingsKeyRow, SettingsView } from '../connection-types';
import { describe, msg } from '../i18n';
import type { MessageKey } from '../i18n';
import { errText, fmtBytes, relTime } from '../ui-util';
import { swrGet, swrSet } from '../swr-cache';
import { cacheClearResultText, clearCacheAll } from '../cache-clear';
import { useAutoToast } from '../use-auto-toast';
import { BusyContent } from '../components/busy';

/**
 * 存储面板(归档保留期/缓存清理 spec §7.1):两卡——①归档会话保留天数(语义键
 * archiveRetentionDays,读写走 settings/putSettings,引擎语义同 SettingsForm 自动保存轮;
 * 行锚 data-setting-key=键名)②缓存清点(GET /cache 逐类体积+单独清理钮;主按钮=一键清 safe
 * 全档+壳侧浏览器 HTTP 缓存;images-cache 引用型带警示、行内二次确认(3.5s 内再点执行))。
 * 分类双语标签本表单点,id 与 daemon CACHE_CATEGORIES 人工同源;http-cache=壳侧伪行
 * (sunshinexWindow 缺席即省略——浏览器态无 Chromium 缓存面)。
 */

export interface StoragePaneConn {
  settings(root?: string): Promise<SettingsView>;
  putSettings(scope: 'project' | 'global', root: string | undefined, updates: Record<string, string | number | null>): Promise<void>;
  cacheStatus(): Promise<CacheStatusResp>;
  clearCache(categories?: string[]): Promise<CacheClearResp>;
}

/** 分类词库键映射(id 稳定,storage.cache.<id>.label/.desc;desc=行内说明;http-cache=壳侧伪行) */
const CACHE_LABELS: Record<string, { label: MessageKey; desc: MessageKey }> = {
  'pty-replay': { label: 'storage.cache.pty-replay.label', desc: 'storage.cache.pty-replay.desc' },
  'editor-icons': { label: 'storage.cache.editor-icons.label', desc: 'storage.cache.editor-icons.desc' },
  'compaction-archives': { label: 'storage.cache.compaction-archives.label', desc: 'storage.cache.compaction-archives.desc' },
  'tool-outputs': { label: 'storage.cache.tool-outputs.label', desc: 'storage.cache.tool-outputs.desc' },
  'plugin-logs': { label: 'storage.cache.plugin-logs.label', desc: 'storage.cache.plugin-logs.desc' },
  'computer-use-screenshots': { label: 'storage.cache.computer-use-screenshots.label', desc: 'storage.cache.computer-use-screenshots.desc' },
  'http-cache': { label: 'storage.cache.http-cache.label', desc: 'storage.cache.http-cache.desc' },
  'images-cache': { label: 'storage.cache.images-cache.label', desc: 'storage.cache.images-cache.desc' },
};

/** 引用型单清二次确认窗口(首点置确认态,窗口内再点才执行) */
const CONFIRM_WINDOW_MS = 3_500;

export function StoragePane({ conn, root }: { conn: StoragePaneConn; root: string }): JSX.Element {
  const cachedRow = swrGet<SettingsView>(conn, `settings:view:${root}`)?.keys.find((x) => x.key === 'archiveRetentionDays') ?? null;
  /** 保留天数行(GET /settings 中该键行;null=旧 daemon 缺键/加载中) */
  const [row, setRow] = useState<SettingsKeyRow | null>(() => cachedRow);
  const [value, setValue] = useState(() => cachedRow?.value ?? '');
  const [cache, setCache] = useState<CacheStatusResp | null>(() => swrGet<CacheStatusResp>(conn, 'settings:cacheStatus') ?? null);
  const [busyKey, setBusyKey] = useState('');
  const busy = busyKey !== '';
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');
  /** toast 3s 自隐（useAutoToast 单点，D113）；引用型单清确认计时器独立（确认窗口 3.5s 语义不同） */
  const { toast, showToast: bumpToast } = useAutoToast<string>();
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    },
    [],
  );

  const load = useCallback((): void => {
    const r = root === '' ? undefined : root;
    conn.settings(r).then(
      (view) => {
        swrSet(conn, `settings:view:${root}`, view);
        const k = view.keys.find((x) => x.key === 'archiveRetentionDays');
        if (k !== undefined) {
          setRow(k);
          setValue(k.value ?? '');
        }
      },
      () => setRow((prev) => prev),
    );
    conn.cacheStatus().then(
      (c) => {
        swrSet(conn, 'settings:cacheStatus', c);
        setCache(c);
      },
      () => setCache((prev) => prev),
    );
  }, [conn, root]);
  useEffect(() => {
    load();
  }, [load]);

  /** 保留天数保存(引擎语义同 SettingsForm.persistField:变更才写/按行 source 归桶/失败行内示出) */
  const persistRetention = (raw: string): void => {
    const k = row;
    if (k === null || k.envOverride) return;
    if (raw === (k.value ?? '')) return;
    if (raw === '') {
      // 清空=删键回落缺省 30 天(引擎同款 null 语义)
      void (k.source === 'project' && root !== '' ? conn.putSettings('project', root, { archiveRetentionDays: null }) : conn.putSettings('global', undefined, { archiveRetentionDays: null }))
        .then(() => {
          bumpToast(msg('storage.status.applied'));
          load();
        })
        .catch((err: unknown) => setSaveError(errText(err)));
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    const v = Math.max(0, Math.floor(n));
    const isProject = k.source === 'project';
    setSaveError('');
    const put =
      isProject && root === ''
        ? Promise.reject(new Error(msg('settings.form.projectScopeRequired')))
        : isProject
          ? conn.putSettings('project', root, { archiveRetentionDays: v })
          : conn.putSettings('global', undefined, { archiveRetentionDays: v });
    void put
      .then(() => {
        bumpToast(msg('storage.status.applied'));
        load();
      })
      .catch((err: unknown) => setSaveError(errText(err)));
  };

  /** 缓存清理:ids 缺省=safe 全档(主按钮,附壳侧 http-cache);显式 ids=行级单独清
   *  ——并行组合与文案走 cache-clear 共享单点(与 App.clearCacheNow 同源) */
  const clear = (ids: string[] | undefined): void => {
    if (busy) return;
    setBusyKey(ids === undefined ? 'all' : ids.join(','));
    setConfirmId(null);
    clearCacheAll(conn, ids)
      .then(async (r) => {
        bumpToast(cacheClearResultText(r));
        load();
      })
      .catch((err: unknown) => setSaveError(errText(err)))
      .finally(() => setBusyKey(''));
  };

  /** 引用型单清二次确认:首点置确认态(3.5s 复位),再点执行 */
  const clearWithConfirm = (id: string): void => {
    if (confirmId !== id) {
      setConfirmId(id);
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirmId(null), CONFIRM_WINDOW_MS);
      return;
    }
    if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    clear([id]);
  };

  /** 浏览器 HTTP 缓存行(壳桥在场才显;单独清=只调壳桥) */
  const hasHttpCache = typeof window !== 'undefined' && window.sunshinexWindow?.clearHttpCache !== undefined;
  const desc = describe('settings.key.archiveRetentionDays');
  const retention = cache?.retention;
  const categories = cache?.categories ?? [];

  return (
    <section className="sx-settings-form sx-settings-body" aria-label="settings pane storage">
      <h2>{msg('settings.nav.storage')}</h2>
      <div className="sx-card sx-settings-card">
        <div className="sx-card-head">
          <span className="sx-card-title">{msg('storage.card.archivedSessions')}</span>
        </div>
        <div className="sx-card-rows">
          <div className="sx-setting-row" data-setting-key="archiveRetentionDays">
            <div className="sx-setting-main">
              <div className="sx-setting-title">
                <span className="sx-setting-label" data-tip="archiveRetentionDays">
                  {msg('settings.key.archiveRetentionDays')}
                </span>
              </div>
              {desc !== undefined && <p className="sx-setting-desc">{desc}</p>}
            </div>
            <div className="sx-setting-ctl">
              <input
                type="number"
                className="sx-setting-input"
                aria-label="archiveRetentionDays"
                min={0}
                step={1}
                value={value}
                placeholder={msg('storage.placeholder.retention')}
                disabled={row?.envOverride === true}
                data-tip={row?.envOverride === true ? msg('settings.form.envOverrideTip') : undefined}
                onChange={(e) => setValue(e.target.value)}
                onBlur={(e) => {
                  const trimmed = e.target.value.trim();
                  const normalized = trimmed === '' ? '' : String(Math.max(0, Math.trunc(Number.isFinite(Number(trimmed)) ? Number(trimmed) : 0)));
                  setValue(normalized);
                  persistRetention(normalized);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
              />
            </div>
          </div>
          <div className="sx-setting-row">
            <div className="sx-setting-main">
              <div className="sx-setting-title">
                <span className="sx-setting-label">{msg('storage.label.lastAutoClean')}</span>
              </div>
              <p className="sx-setting-desc">
                {retention === undefined
                  ? msg('common.status.loading')
                  : retention.days <= 0
                    ? msg('storage.status.autoCleanOff')
                    : retention.lastRunAt === null
                      ? msg('storage.status.notRunYet')
                      : msg('storage.status.lastRun', { rel: relTime(retention.lastRunAt), count: retention.lastPurged })}
              </p>
            </div>
          </div>
        </div>
      </div>
      <div className="sx-card sx-settings-card">
        <div className="sx-card-head">
          <span className="sx-card-title" data-setting-key="cache">
            {msg('storage.card.cache')}
          </span>
          {/* 总占用随卡头右侧:「总量 + 清理缓存」一组贴右缘,不另立行 */}
          <div className="sx-storage-headctl">
            {cache !== null && <span className="sx-storage-size">{fmtBytes(cache.total)}</span>}
            <button
              type="button"
              className="sx-storage-btn sx-storage-head-btn"
              disabled={busy}
              aria-busy={busyKey === 'all'}
              data-tip={msg('storage.hint.clearAll')}
              onClick={() => clear(undefined)}
            >
              <BusyContent busy={busyKey === 'all'}>
                <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                {msg('shell.tray.clearCache')}
              </BusyContent>
            </button>
          </div>
        </div>
        <div className="sx-card-rows">
          {categories.map((c) => {
            const l = CACHE_LABELS[c.id];
            return (
              <div key={c.id} className="sx-setting-row sx-storage-row" data-setting-key={`cache:${c.id}`}>
                <div className="sx-setting-main">
                  <div className="sx-setting-title">
                    <span className="sx-setting-label">{l !== undefined ? msg(l.label) : c.id}</span>
                  </div>
                  {l !== undefined && <p className="sx-setting-desc">{msg(l.desc)}</p>}
                </div>
                <div className="sx-setting-ctl sx-storage-rowctl">
                  <span className="sx-storage-size">{fmtBytes(c.size)}</span>
                  {/* 行级清理统一「图标+文字」胶囊,控件组贴右缘对齐;引用型保行内二次确认态 */}
                  <button
                    type="button"
                    className={`sx-storage-btn${confirmId === c.id ? ' danger' : ''}`}
                    aria-label={`clear ${c.id}`}
                    data-tip={c.safe || confirmId === c.id ? undefined : msg('storage.hint.confirmClear')}
                    disabled={busy}
                    aria-busy={busyKey === c.id}
                    onClick={() => (c.safe ? clear([c.id]) : clearWithConfirm(c.id))}
                  >
                    <BusyContent busy={busyKey === c.id}>
                      <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                      {confirmId === c.id ? msg('storage.action.confirmClear') : msg('storage.action.clearRow')}
                    </BusyContent>
                  </button>
                </div>
              </div>
            );
          })}
          {hasHttpCache && (
            <div className="sx-setting-row sx-storage-row" data-setting-key="cache:http-cache">
              <div className="sx-setting-main">
                <div className="sx-setting-title">
                  <span className="sx-setting-label">{msg(CACHE_LABELS['http-cache']!.label)}</span>
                </div>
                <p className="sx-setting-desc">{msg(CACHE_LABELS['http-cache']!.desc)}</p>
              </div>
              <div className="sx-setting-ctl sx-storage-rowctl">
                <span className="sx-storage-size" />
                <button
                  type="button"
                  className="sx-storage-btn"
                  aria-label="clear http-cache"
                  disabled={busy}
                  aria-busy={busyKey === 'http-cache'}
                  onClick={() => {
                    setBusyKey('http-cache');
                    void (window.sunshinexWindow?.clearHttpCache?.() ?? Promise.resolve({ ok: true }))
                      .catch(() => undefined)
                      .finally(() => {
                        setBusyKey('');
                        bumpToast(msg('storage.status.browserCleared'));
                      });
                  }}
                >
                  <BusyContent busy={busyKey === 'http-cache'}>
                    <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                    {msg('storage.action.clearRow')}
                  </BusyContent>
                </button>
              </div>
            </div>
          )}
          {cache === null && <p className="home-loading">{msg('storage.status.loadingCache')}</p>}
        </div>
      </div>
      {saveError !== '' && (
        <p className="home-error" role="alert">
          {saveError}
        </p>
      )}
      {toast !== null && (
        <div className="sx-toast" role="status">
          {toast}
        </div>
      )}
    </section>
  );
}
