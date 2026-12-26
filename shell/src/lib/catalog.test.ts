import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { catalogText, loadCatalog } from './catalog';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-shell-catalog-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const artifact = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    version: 1,
    locales: ['en', 'zh'],
    messages: {
      'tray.label.open': {
        en: { text: 'Open Sunshinex' },
        zh: { text: '打开 Sunshinex' },
      },
      'tray.label.quit': {
        en: { one: 'Quit', other: 'Quit Sunshinex' },
        zh: { one: '退出', other: '退出 Sunshinex' },
      },
    },
    ...overrides,
  });

describe('loadCatalog', () => {
  it('真 artifact 载入：version/locales/messages 原形保留', () => {
    const file = path.join(dir, 'shell-catalog.json');
    fs.writeFileSync(file, artifact());
    const catalog = loadCatalog(file);
    expect(catalog).toBeDefined();
    expect(catalog?.version).toBe(1);
    expect(catalog?.locales).toEqual(['en', 'zh']);
    expect(Object.keys(catalog?.messages ?? {})).toEqual(
      ['tray.label.open', 'tray.label.quit'].sort(),
    );
  });

  it('坏 JSON → undefined（零抛出）', () => {
    const file = path.join(dir, 'shell-catalog.json');
    fs.writeFileSync(file, '{bad json');
    expect(loadCatalog(file)).toBeUndefined();
  });

  it('缺文件 → undefined（零抛出）', () => {
    expect(loadCatalog(path.join(dir, 'missing.json'))).toBeUndefined();
  });

  it('version 非 1 → undefined（契约不认）', () => {
    const file = path.join(dir, 'shell-catalog.json');
    fs.writeFileSync(file, artifact({ version: 2 }));
    expect(loadCatalog(file)).toBeUndefined();
  });
});

describe('catalogText', () => {
  const file = path.join(os.tmpdir(), 'sx-shell-catalog-fixture.json');
  let catalog: NonNullable<ReturnType<typeof loadCatalog>>;

  beforeEach(() => {
    fs.writeFileSync(file, artifact());
    catalog = loadCatalog(file) as NonNullable<ReturnType<typeof loadCatalog>>;
  });
  afterEach(() => {
    fs.rmSync(file, { force: true });
  });

  it('text 类目按语言取 text：en/zh 各归其文', () => {
    expect(catalogText(catalog, 'tray.label.open', 'en')).toBe('Open Sunshinex');
    expect(catalogText(catalog, 'tray.label.open', 'zh')).toBe('打开 Sunshinex');
  });

  it('复数类目取 other（壳侧无计数选形，恒走 other 足文）', () => {
    expect(catalogText(catalog, 'tray.label.quit', 'en')).toBe('Quit Sunshinex');
    expect(catalogText(catalog, 'tray.label.quit', 'zh')).toBe('退出 Sunshinex');
  });

  it('未知 key / 未知 locale → undefined（调用方兜底）', () => {
    expect(catalogText(catalog, 'tray.label.nope', 'en')).toBeUndefined();
    expect(catalogText(catalog, 'tray.label.open', 'fr')).toBeUndefined();
  });
});
