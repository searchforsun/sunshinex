import { describe, expect, expectTypeOf, it } from 'vitest';
import { daemonStartFailedText, pickTrayRecents, QUIT_STEPS, resolveUiLang, resolveUiLangFromSetting, SHOW_ACCELERATOR, shouldHideOnClose, TRAY_RECENT_LIMIT, trayLabel, trayMenu, untitledSession } from './lifecycle';
import type { ShellCatalog } from './catalog';
import type { TrayRecent } from './lifecycle';

describe('shouldHideOnClose', () => {
  it('非退出态关窗 → 驻留:隐藏而非真关闭', () => {
    expect(shouldHideOnClose(false)).toBe(true);
  });

  it('退出流程中 → 放行真关闭:不再隐藏', () => {
    expect(shouldHideOnClose(true)).toBe(false);
  });
});

describe('resolveUiLang', () => {
  it('locale 归一:zh 前缀系全归 zh,余者 en 兜底', () => {
    expect(resolveUiLang('zh-CN')).toBe('zh');
    expect(resolveUiLang('zh_TW')).toBe('zh');
    expect(resolveUiLang('zh')).toBe('zh');
    expect(resolveUiLang('en-US')).toBe('en');
    expect(resolveUiLang('de-DE')).toBe('en');
    expect(resolveUiLang('')).toBe('en');
  });
});

describe('resolveUiLangFromSetting(2026-10-23 托盘菜单跟应用语言设置)', () => {
  it('SUNSHINEX_LANGUAGE 槽值:zh/en 前缀归一,大小写与首尾空白容忍', () => {
    expect(resolveUiLangFromSetting('zh')).toBe('zh');
    expect(resolveUiLangFromSetting('en')).toBe('en');
    expect(resolveUiLangFromSetting('ZH')).toBe('zh');
    expect(resolveUiLangFromSetting(' en ')).toBe('en');
    expect(resolveUiLangFromSetting('zh-CN')).toBe('zh');
  });

  it('未设/空串/异形值 → undefined(调用方回落 OS locale),不误判 en', () => {
    expect(resolveUiLangFromSetting(undefined)).toBeUndefined();
    expect(resolveUiLangFromSetting('')).toBeUndefined();
    expect(resolveUiLangFromSetting('  ')).toBeUndefined();
    expect(resolveUiLangFromSetting('fr')).toBeUndefined();
    expect(resolveUiLangFromSetting('jp')).toBeUndefined();
  });
});

const recent = (journalId: string, updatedAt: number, label = journalId, root = '/w/a'): TrayRecent => ({ journalId, root, label, updatedAt });

describe('trayMenu(2026-11-07 三组+细线;2026-11-21 ②组增清理缓存)', () => {
  it('zh 态无最近会话:会话组连同分隔线省略,余两组', () => {
    expect(trayMenu('zh')).toEqual([
      { type: 'action', label: '新对话', action: { kind: 'new-chat' } },
      { type: 'action', label: '设置', action: { kind: 'settings' } },
      { type: 'action', label: '快捷键', action: { kind: 'shortcuts' } },
      { type: 'action', label: '清理缓存', action: { kind: 'clear-cache' } },
      { type: 'separator' },
      { type: 'show', label: '打开 Sunshinex', accelerator: SHOW_ACCELERATOR },
      { type: 'quit', label: '退出' },
    ]);
  });

  it('有最近会话:首组为会话(开会话动作带 root/journalId),组间分隔', () => {
    const items = trayMenu('en', [recent('j1', 2, 'Fix login', '/w/p'), recent('j2', 1, 'Refactor')]);
    expect(items.map((i) => (i.type === 'separator' ? '—' : i.label))).toEqual([
      'Fix login', 'Refactor', '—', 'New chat', 'Settings', 'Keyboard shortcuts', 'Clear cache', '—', 'Open Sunshinex', 'Quit',
    ]);
    expect(items[0]).toEqual({ type: 'action', label: 'Fix login', action: { kind: 'open-session', root: '/w/p', journalId: 'j1' } });
    expect(items[6]).toEqual({ type: 'action', label: 'Clear cache', action: { kind: 'clear-cache' } });
  });
});

describe('pickTrayRecents', () => {
  it('跨工作区按活跃度降序取前 5,同 journal 去重,不足不补', () => {
    const rows = [recent('a', 1), recent('b', 7), recent('c', 3), recent('b', 7), recent('d', 9), recent('e', 5), recent('f', 2)];
    expect(pickTrayRecents(rows).map((r) => r.journalId)).toEqual(['d', 'b', 'e', 'c', 'f']);
    expect(pickTrayRecents([recent('x', 1)])).toHaveLength(1);
    expect(TRAY_RECENT_LIMIT).toBe(5);
  });
});

describe('trayLabel', () => {
  it('单行化+超长截断+& 转义(防 Windows 助记符)', () => {
    expect(trayLabel('  修复\n登录   bug ')).toBe('修复 登录 bug');
    expect(trayLabel('a'.repeat(40))).toBe(`${'a'.repeat(28)}…`);
    expect(trayLabel('A & B')).toBe('A && B');
  });
});

describe('QUIT_STEPS', () => {
  it('内容与顺序:先关 daemon,后 app 退出', () => {
    expect([...QUIT_STEPS]).toEqual(['daemon-close', 'app-quit']);
    expect(QUIT_STEPS[0]).toBe('daemon-close');
    expect(QUIT_STEPS[1]).toBe('app-quit');
  });

  it('readonly 面:as const 元组类型不可变', () => {
    expectTypeOf(QUIT_STEPS).toEqualTypeOf<
      readonly ['daemon-close', 'app-quit']
    >();
  });
});

/** 与现役表/src/i18n locales 同文的最小 catalog 注入物(同源断言锚:locales 或 lifecycle 现役表
 *  任一侧改文案,此物即与该侧失真变红) */
const SAME: ShellCatalog = {
  version: 1,
  locales: ['en', 'zh'],
  messages: {
    'shell.tray.newChat': { en: { text: 'New chat' }, zh: { text: '新对话' } },
    'shell.tray.settings': { en: { text: 'Settings' }, zh: { text: '设置' } },
    'shell.tray.shortcuts': { en: { text: 'Keyboard shortcuts' }, zh: { text: '快捷键' } },
    'shell.tray.clearCache': { en: { text: 'Clear cache' }, zh: { text: '清理缓存' } },
    'shell.tray.show': { en: { text: 'Open Sunshinex' }, zh: { text: '打开 Sunshinex' } },
    'shell.tray.quit': { en: { text: 'Quit' }, zh: { text: '退出' } },
    'shell.session.untitled': { en: { text: 'New session' }, zh: { text: '新会话' } },
    'shell.dialog.daemonStartFailed': { en: { text: 'daemon failed to start: {message}' }, zh: { text: 'daemon 启动失败: {message}' } },
  },
};

/** 分叉 catalog:覆盖部分 key 且值偏离现役表,其余 key 缺失(验 catalog 优先+缺失回落) */
const DIVERGED: ShellCatalog = {
  version: 1,
  locales: ['en', 'zh'],
  messages: {
    'shell.tray.newChat': { en: { text: 'New chat!' }, zh: { text: '新对话!' } },
    'shell.session.untitled': { en: { text: 'Untitled' }, zh: { text: '未命名会话' } },
    'shell.dialog.daemonStartFailed': { en: { text: 'daemon start failed: {message}' }, zh: { text: 'daemon 启动失败：{message}' } },
  },
};

describe('trayMenu catalog 注入(artifact 优先,现役表兜底)', () => {
  it('catalog 与现役表同文 → 输出与无 catalog 完全一致(同源证明)', () => {
    expect(trayMenu('zh', [], SAME)).toEqual(trayMenu('zh'));
    expect(trayMenu('en', [], SAME)).toEqual(trayMenu('en'));
  });

  it('catalog 分叉 → catalog 值胜出;未覆盖 key 回落现役表', () => {
    const items = trayMenu('en', [], DIVERGED);
    expect(items.map((i) => (i.type === 'separator' ? '—' : i.label))).toEqual([
      'New chat!', 'Settings', 'Keyboard shortcuts', 'Clear cache', '—', 'Open Sunshinex', 'Quit',
    ]);
  });
});

describe('untitledSession(无 catalog=现役字面量;catalog 命中优先)', () => {
  it('无 catalog:zh 新会话/en New session(现行为不变)', () => {
    expect(untitledSession('zh')).toBe('新会话');
    expect(untitledSession('en')).toBe('New session');
  });

  it('catalog 注入:同文同源;分叉值胜出', () => {
    expect(untitledSession('zh', SAME)).toBe('新会话');
    expect(untitledSession('en', SAME)).toBe('New session');
    expect(untitledSession('zh', DIVERGED)).toBe('未命名会话');
    expect(untitledSession('en', DIVERGED)).toBe('Untitled');
  });
});

describe('daemonStartFailedText(main.ts 错误框正文;en 为新写规范串)', () => {
  it('catalog 同文:占位符替换后与现役形态逐字一致(zh 半角冒号+空格)', () => {
    expect(daemonStartFailedText('zh', 'ECONNREFUSED', SAME)).toBe('daemon 启动失败: ECONNREFUSED');
    expect(daemonStartFailedText('en', 'ECONNREFUSED', SAME)).toBe('daemon failed to start: ECONNREFUSED');
  });

  it('无 catalog:zh 回落现行中文逐字,en 落新写规范串', () => {
    expect(daemonStartFailedText('zh', 'boom')).toBe('daemon 启动失败: boom');
    expect(daemonStartFailedText('en', 'boom')).toBe('daemon failed to start: boom');
  });

  it('catalog 分叉:catalog 值胜出(含 zh 全角冒号形态,逐字采用)', () => {
    expect(daemonStartFailedText('zh', 'boom', DIVERGED)).toBe('daemon 启动失败：boom');
    expect(daemonStartFailedText('en', 'boom', DIVERGED)).toBe('daemon start failed: boom');
  });

  it('$ 替换模式不吞字:$&/$$ 等模式串按字面落盘', () => {
    expect(daemonStartFailedText('en', 'a$&b$$c', SAME)).toBe('daemon failed to start: a$&b$$c');
  });
});
