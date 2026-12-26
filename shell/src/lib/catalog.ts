import { readFileSync } from 'node:fs';

/** catalog 单条目形状（宽容口径）：text 类目带 text/description，复数类目带 other/one。 */
export interface ShellCatalogEntry {
  readonly text?: string;
  readonly description?: string;
  readonly other?: string;
  readonly one?: string;
}

/**
 * 壳文案 catalog artifact 的运行时形状（主仓构建期生成 src/i18n/generated/shell-catalog.json，
 * 打包经 electron-builder extraResources 平拷贝落 resourcesPath/i18n/）。version 契约恒 1。
 */
export interface ShellCatalog {
  readonly version: number;
  readonly locales: readonly string[];
  readonly messages: Readonly<Record<string, Readonly<Record<string, ShellCatalogEntry>>>>;
}

/**
 * 读壳文案 catalog artifact。壳侧读取零抛出，artifact 缺失/损坏回退调用方兜底：
 * 缺文件 / 坏 JSON / version 非 1 一律 undefined，查询点（托盘/对话框）回落现役英文表。
 */
export function loadCatalog(catalogPath: string): ShellCatalog | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(catalogPath, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const raw = parsed as { version?: unknown; locales?: unknown; messages?: unknown };
    if (raw.version !== 1) return undefined;
    if (!Array.isArray(raw.locales) || typeof raw.messages !== 'object' || raw.messages === null) {
      return undefined;
    }
    return parsed as ShellCatalog;
  } catch {
    return undefined;
  }
}

/** 取文案：text 类目取 text，复数类目取 other；未知 key/locale → undefined（调用方兜底）。 */
export function catalogText(catalog: ShellCatalog, key: string, lang: string): string | undefined {
  const entry = catalog.messages[key]?.[lang];
  if (!entry) return undefined;
  return entry.text ?? entry.other;
}
