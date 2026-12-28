import { KEY_DESCRIPTIONS, SETTINGS_PANES } from './SettingsForm';
import { SETTINGS_GROUPS } from './settings-groups';
import { SHORTCUT_DEFS, STATIC_SHORTCUT_GROUPS, comboParts } from '../shortcuts/registry';
import { entryTexts } from '../i18n';
import type { MessageKey } from '../i18n';

/**
 * 设置面搜索索引(「还有一些设置页的项等等……不用单独点击设置页」):
 * 管理面所有可定位项 = 设置页签条目 + 设置行(键/双语标签/双语说明) + 快捷键说明行。
 * 纯数据;设置行/页签标题经 entryTexts 直读词库双语(en+zh 全进索引,语言无关检索——
 * 中文页搜英文标签、英文页搜中文标签均命中);点击由宿主开设置并滚到对应行(data-setting-key 锚)。
 */

interface BiText {
  readonly en: string;
  readonly zh: string;
}

export interface SettingsSearchItem {
  readonly id: string;
  /** 目标设置面板 id(SettingsShell SETTINGS_GROUPS 同源) */
  readonly pane: string;
  readonly paneTitle: BiText;
  /** 目标行锚(设置行 data-setting-key;缺省=只开面板不滚行) */
  readonly row?: string;
  readonly label: BiText;
  readonly desc?: BiText;
  /** 快捷键行的键位(显示在行尾:Alt + ←) */
  readonly keys?: readonly string[];
}

/** 外观类特殊行(非 settings 键,标签/说明与 settings-rows.tsx 同文) */
const SPECIAL_ROWS: Record<string, { label: BiText; desc: BiText }> = {
  theme: {
    label: { en: 'Interface theme', zh: '界面主题' },
    desc: { en: 'App theme color scheme: follow system / light / dark', zh: '应用界面的主题配色' },
  },
  zoom: {
    label: { en: 'UI zoom', zh: '界面放缩' },
    desc: { en: 'Global zoom for fonts / icons / layout', zh: '全局放缩字体/图标/布局' },
  },
  palette: {
    label: { en: 'Color theme', zh: '配色主题' },
    desc: { en: 'Colors of the interface', zh: '界面配色' },
  },
  font: {
    label: { en: 'UI font', zh: '界面字体' },
    desc: { en: 'Font family and typography rhythm for interface text', zh: '界面文字的字族与排版节奏' },
  },
  codefont: {
    label: { en: 'Code font', zh: '代码字体' },
    desc: { en: 'Monospace font family for code blocks, previews and terminal', zh: '代码块、预览与终端的等宽字族' },
  },
  bubbletheme: {
    label: { en: 'Bubble theme', zh: '气泡主题' },
    desc: { en: 'User message bubble style (follows light/dark interface theme)', zh: '用户消息气泡主题（跟随界面主题自动切换）' },
  },
  codetheme: {
    label: { en: 'Code theme', zh: '代码主题' },
    desc: { en: 'Code block and diff colors (follows light/dark interface theme)', zh: '代码块与 diff 配色（跟随界面主题自动切换）' },
  },
  appbackground: {
    label: { en: 'Background image', zh: '背景图片' },
    desc: { en: 'Global bottom background image with adjustable opacity; presets or custom upload', zh: '全局底层背景图片，可调节透明度；支持预置图与自定义上传' },
  },
};

/** 词库 key → 双语对(entryTexts 直读注册表,不随当前语言;缺条目回落 key 自身) */
const biTextOf = (key: MessageKey): BiText => {
  const texts = entryTexts(key);
  return { en: texts?.text.en ?? key, zh: texts?.text.zh ?? key };
};

/** 设置行词库 key → 标签/说明双语对(description 仅非空收录) */
const rowTextsOf = (key: MessageKey): { label: BiText; desc?: BiText } => {
  const texts = entryTexts(key);
  if (texts === undefined) return { label: { en: key, zh: key } };
  const enDesc = texts.description.en;
  const zhDesc = texts.description.zh;
  return {
    label: { en: texts.text.en ?? key, zh: texts.text.zh ?? key },
    desc: enDesc !== undefined || zhDesc !== undefined ? { en: enDesc ?? '', zh: zhDesc ?? '' } : undefined,
  };
};

/** 面板标题 = 设置导航同源(SETTINGS_GROUPS 单点);缺失回落面板自身标题 */
const PANE_TITLES = new Map<string, BiText>(
  SETTINGS_GROUPS.flatMap((g) => g.items.map((it) => [it.id, biTextOf(it.title)] as const)),
);

function buildIndex(): SettingsSearchItem[] {
  const out: SettingsSearchItem[] = [];
  // ① 面板级条目:搜「快捷键/权限/插件」直接开对应页
  for (const g of SETTINGS_GROUPS) {
    for (const it of g.items) {
      const title = biTextOf(it.title);
      out.push({ id: `pane:${it.id}`, pane: it.id, paneTitle: title, label: title });
    }
  }
  // ② 设置行条目(SettingsForm 四页面板字段;键名/双语标签/双语说明可搜)
  for (const pane of SETTINGS_PANES) {
    const paneTitle = PANE_TITLES.get(pane.id) ?? biTextOf(pane.title);
    for (const group of pane.groups) {
      for (const fd of group.fields) {
        const catalogKey: MessageKey | undefined = KEY_DESCRIPTIONS[fd.key];
        const { label, desc } = catalogKey !== undefined ? rowTextsOf(catalogKey) : { label: { en: fd.key, zh: fd.key }, desc: undefined };
        out.push({
          id: `row:${pane.id}:${fd.key}`,
          pane: pane.id,
          paneTitle,
          row: fd.key,
          label,
          desc,
        });
      }
      // 外观特殊行(theme/zoom/palette/font;设置行锚同 data-setting-key)
      for (const [flag, key] of [
        [group.themeRow, 'theme'],
        [group.zoomRow, 'zoom'],
        [group.paletteRow, 'palette'],
        [group.fontRow, 'font'],
        [group.codeFontRow, 'codefont'],
        [group.bubbleThemeRow, 'bubbletheme'],
        [group.codeThemeRow, 'codetheme'],
        [group.appBackgroundRow, 'appbackground'],
      ] as const) {
        if (flag !== true) continue;
        const s = SPECIAL_ROWS[key]!;
        out.push({ id: `row:${pane.id}:${key}`, pane: pane.id, paneTitle, row: key, label: s.label, desc: s.desc });
      }
    }
  }
  // ②b 存储页行(StoragePane 自绘行,非 SETTINGS_PANES 字段;锚=data-setting-key)
  const storageTitle = PANE_TITLES.get('storage') ?? { en: 'Storage', zh: '存储' };
  const rd = rowTextsOf('settings.key.archiveRetentionDays');
  out.push({ id: 'row:storage:archiveRetentionDays', pane: 'storage', paneTitle: storageTitle, row: 'archiveRetentionDays', label: rd.label, desc: rd.desc });
  out.push({
    id: 'row:storage:cache',
    pane: 'storage',
    paneTitle: storageTitle,
    row: 'cache',
    label: { en: 'Clear cache', zh: '清理缓存' },
    desc: { en: 'Identified cache categories with sizes', zh: '已识别的缓存分类与占用' },
  });
  // ②c 通道行撤除:通道管理面迁远程访问弹窗右列,设置搜索不再索引该 pane
  // ②d 远程主机行(remote-workspace-ssh Task 13):管理面无 settings 语义键——面板级条目已随
  //   SETTINGS_GROUPS 同源入索引(①);「添加远程主机」行锚工具栏钮(data-setting-key=remote.add)
  const remoteTitle = PANE_TITLES.get('remote') ?? { en: 'Remote hosts', zh: '远程主机' };
  out.push({
    id: 'row:remote:add',
    pane: 'remote',
    paneTitle: remoteTitle,
    row: 'remote.add',
    label: { en: 'Add remote host', zh: '添加远程主机' },
    desc: { en: 'Manage SSH hosts for remote workspaces', zh: '管理远程工作区可连接的 SSH 主机' },
  });
  // ③ 快捷键行(注册表轮:动作行自 shortcuts 注册表,键位显**默认档**——索引
  // 模块级只读构造一次,改键后的生效档以设置页为准;静态说明行自 STATIC_SHORTCUT_GROUPS;
  // 行锚与 ShortcutsPane data-setting-key 同串,点击开快捷键页并滚到该行)
  const shortcutsTitle = PANE_TITLES.get('shortcuts') ?? { en: 'Shortcuts', zh: '快捷键' };
  for (const def of SHORTCUT_DEFS) {
    out.push({
      id: `shortcut:${def.id}`,
      pane: 'shortcuts',
      paneTitle: shortcutsTitle,
      row: `shortcut:${def.id}`,
      label: biTextOf(def.label),
      keys: [...comboParts(def.keys)],
    });
  }
  STATIC_SHORTCUT_GROUPS.forEach((group, gi) => {
    group.rows.forEach((r, ri) => {
      out.push({
        id: `shortcut:static:${gi}:${ri}`,
        pane: 'shortcuts',
        paneTitle: shortcutsTitle,
        row: `shortcut:static:${gi}:${ri}`,
        label: biTextOf(r.desc),
        keys: [...r.keys],
      });
    });
  });
  return out;
}

/** 设置搜索索引(模块级只读构造一次:纯数据无 IO) */
export const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = buildIndex();
