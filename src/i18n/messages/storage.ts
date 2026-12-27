import { defineMessages } from '../define';

/**
 * 存储域（P4b 批7）：设置页存储面板（StoragePane——归档保留期行/缓存清点卡）的用户可见文案，
 * 含 CACHE 分类标签/说明表退役后的逐类键（id 与 daemon CACHE_CATEGORIES 人工同源）。
 * 值逐字搬运自 gui/src 迁移源（值保真守卫对账）；加载中串复用 common.status.loading。
 */
export const storageMessages = defineMessages({
  'storage.action.clearAll': {
    params: {},
    surface: 'button',
    context: 'Card-head button that clears all safe caches plus the browser HTTP cache',
  },
  'storage.action.clearRow': {
    params: {},
    surface: 'button',
    context: 'Per-category row button that clears a single cache category',
  },
  'storage.action.confirmClear': {
    params: {},
    surface: 'button',
    context: 'Row button label in its armed state for confirm-within-window clearing of a reference-bearing cache',
  },
  'storage.cache.compaction-archives.desc': {
    params: {},
    surface: 'description',
    context: 'Compaction archive mirrors cache row description',
  },
  'storage.cache.compaction-archives.label': {
    params: {},
    surface: 'label',
    context: 'Compaction archive mirrors cache row label',
  },
  'storage.cache.computer-use-screenshots.desc': {
    params: {},
    surface: 'description',
    context: 'Computer-use screenshots cache row description',
  },
  'storage.cache.computer-use-screenshots.label': {
    params: {},
    surface: 'label',
    context: 'Computer-use screenshots cache row label',
  },
  'storage.cache.editor-icons.desc': {
    params: {},
    surface: 'description',
    context: 'Editor icon cache row description',
  },
  'storage.cache.editor-icons.label': {
    params: {},
    surface: 'label',
    context: 'Editor icon cache row label',
  },
  'storage.cache.http-cache.desc': {
    params: {},
    surface: 'description',
    context: 'Shell-side browser HTTP cache pseudo-row description',
  },
  'storage.cache.http-cache.label': {
    params: {},
    surface: 'label',
    context: 'Shell-side browser HTTP cache pseudo-row label',
  },
  'storage.cache.images-cache.desc': {
    params: {},
    surface: 'description',
    context: 'Image attachment originals cache row description',
  },
  'storage.cache.images-cache.label': {
    params: {},
    surface: 'label',
    context: 'Image attachment originals cache row label',
  },
  'storage.cache.plugin-logs.desc': {
    params: {},
    surface: 'description',
    context: 'Plugin host logs cache row description',
  },
  'storage.cache.plugin-logs.label': {
    params: {},
    surface: 'label',
    context: 'Plugin host logs cache row label',
  },
  'storage.cache.tool-outputs.desc': {
    params: {},
    surface: 'description',
    context: 'Oversized tool outputs archive row description',
  },
  'storage.cache.tool-outputs.label': {
    params: {},
    surface: 'label',
    context: 'Oversized tool outputs archive row label',
  },
  'storage.cache.pty-replay.desc': {
    params: {},
    surface: 'description',
    context: 'Terminal replay buffers cache row description',
  },
  'storage.cache.pty-replay.label': {
    params: {},
    surface: 'label',
    context: 'Terminal replay buffers cache row label',
  },
  'storage.card.archivedSessions': {
    params: {},
    surface: 'label',
    context: 'Card title for the archived-sessions retention card',
  },
  'storage.card.cache': {
    params: {},
    surface: 'label',
    context: 'Card title for the cache inventory card',
  },
  'storage.error.projectContextRequired': {
    params: {},
    surface: 'error',
    context: 'Rejected retention save when a project-scoped row is edited outside a project',
  },
  'storage.hint.clearAll': {
    params: {},
    surface: 'label',
    context: 'Card-head clear-all button tooltip',
  },
  'storage.hint.confirmClear': {
    params: {},
    surface: 'label',
    context: 'Reference-bearing row button tooltip in its waiting state, telling the user to click again within 3.5s',
  },
  'storage.hint.envOverride': {
    params: {},
    surface: 'label',
    context: 'Retention input tooltip while the key is overridden by an env slot and read-only',
  },
  'storage.label.lastAutoClean': {
    params: {},
    surface: 'label',
    context: 'Row label for the last automatic cache-clean run',
  },
  'storage.placeholder.retention': {
    params: {},
    surface: 'label',
    context: 'Retention-days input placeholder explaining zero keeps forever',
  },
  'storage.status.applied': {
    params: {},
    surface: 'notice',
    context: 'Toast shown after the retention change takes effect',
  },
  'storage.status.autoCleanOff': {
    params: {},
    surface: 'notice',
    context: 'Last-auto-clean description when automatic cleaning is off',
  },
  'storage.status.browserCleared': {
    params: {},
    surface: 'notice',
    context: 'Toast shown after the shell-side browser HTTP cache clear succeeds',
  },
  'storage.status.lastRun': {
    params: { rel: 'string', count: 'number' },
    surface: 'notice',
    context: 'Last-auto-clean description with the relative run time {rel} and purged session count {count}',
  },
  'storage.status.loadingCache': {
    params: {},
    surface: 'notice',
    context: 'Loading text under the cache card while inventory is being fetched',
  },
  'storage.status.notRunYet': {
    params: {},
    surface: 'notice',
    context: 'Last-auto-clean description when the job has never run',
  },
  'storage.title.pane': {
    params: {},
    surface: 'label',
    context: 'Storage settings pane heading',
  },
});
