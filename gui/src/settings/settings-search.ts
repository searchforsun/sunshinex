import { KEY_DESCRIPTIONS, SETTINGS_PANES } from './SettingsForm';
import { SETTINGS_GROUPS } from './settings-groups';
import { SHORTCUT_DEFS, STATIC_SHORTCUT_GROUPS, comboParts } from '../shortcuts/registry';
import { entryTexts } from '../i18n';
import type { MessageKey } from '../i18n';

/**
 * 设置面搜索索引(「还有一些设置页的项等等......不用单独点击设置页」):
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

/** 外观类特殊行(非 settings 键,settings-rows.tsx 行组件同源词库键;palette 正文按亮/暗分
 *  描述,检索面另立中性键 settings.search.paletteDesc) */
const SPECIAL_ROW_KEYS: Record<string, { label: MessageKey | BiText; desc?: MessageKey | BiText }> = {
  theme: { label: 'settings.row.theme' },
  zoom: { label: 'settings.row.zoom' },
  palette: { label: 'settings.row.palette', desc: 'settings.search.paletteDesc' },
  font: { label: 'settings.row.font' },
  codefont: { label: 'settings.row.codeFont' },
  bubbletheme: { label: 'settings.row.bubbleTheme' },
  codetheme: { label: 'settings.row.codeTheme' },
  appbackground: { label: 'settings.row.appBackground' },
  // 运行中样式行(dev1 新增):词库暂无键,保留原样双语待补迁批迁入
  spinner: {
    label: { en: 'Running indicator', zh: '运行中样式' },
    desc: { en: 'Animation shown for running tasks and sessions', zh: '任务与会话运行中状态显示的动画样式' },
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

/** 特殊行标签/说明双语对:词库键直读,未键化行(待补迁)直用内联双语 */
const toBiText = (v: MessageKey | BiText): BiText => (typeof v === 'string' ? biTextOf(v) : v);
const specialRowTextsOf = (label: MessageKey | BiText, desc: MessageKey | BiText | undefined): { label: BiText; desc?: BiText } => {
  if (typeof label === 'string') {
    const rt = rowTextsOf(label);
    return { label: rt.label, desc: desc === undefined ? rt.desc : toBiText(desc) };
  }
  return { label, ...(desc !== undefined ? { desc: toBiText(desc) } : {}) };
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
        [group.spinnerRow, 'spinner'],
      ] as const) {
        if (flag !== true) continue;
        const s = SPECIAL_ROW_KEYS[key]!;
        const rt = specialRowTextsOf(s.label, s.desc);
        out.push({ id: `row:${pane.id}:${key}`, pane: pane.id, paneTitle, row: key, label: rt.label, desc: rt.desc });
      }
    }
  }
  // ②b 存储页行(StoragePane 自绘行,非 SETTINGS_PANES 字段;锚=data-setting-key)
  const storageTitle = PANE_TITLES.get('storage') ?? biTextOf('settings.nav.storage');
  const rd = rowTextsOf('settings.key.archiveRetentionDays');
  out.push({ id: 'row:storage:archiveRetentionDays', pane: 'storage', paneTitle: storageTitle, row: 'archiveRetentionDays', label: rd.label, desc: rd.desc });
  out.push({
    id: 'row:storage:cache',
    pane: 'storage',
    paneTitle: storageTitle,
    row: 'cache',
    label: biTextOf('shell.tray.clearCache'),
    desc: biTextOf('settings.search.cacheDesc'),
  });
  // ②b' 安全与权限页安全围栏行(PermissionsPane 内 SecurityFences 自绘行,非 SETTINGS_PANES 字段;
  //   锚=data-setting-key;隔离方式等按 OS 隐藏仅影响渲染,搜索索引全量可寻)
  const permsTitle = PANE_TITLES.get('permissions') ?? { en: 'Security & permissions', zh: '安全与权限' };
  for (const key of ['readFence', 'sandbox', 'isolation', 'networkPolicy'] as const) {
    const d = KEY_DESCRIPTIONS[key];
    if (d === undefined) continue;
    out.push({ id: `row:permissions:${key}`, pane: 'permissions', paneTitle: permsTitle, row: key, label: d.label, desc: { en: d.en, zh: d.zh } });
  }
  // ②c 通道行撤除:通道管理面迁远程访问弹窗右列,设置搜索不再索引该 pane
  // ②d 远程主机行(remote-workspace-ssh Task 13):管理面无 settings 语义键——面板级条目已随
  //   SETTINGS_GROUPS 同源入索引(①);「添加远程主机」行锚工具栏钮(data-setting-key=remote.add)
  const remoteTitle = PANE_TITLES.get('remote') ?? biTextOf('settings.nav.remote');
  out.push({
    id: 'row:remote:add',
    pane: 'remote',
    paneTitle: remoteTitle,
    row: 'remote.add',
    label: biTextOf('remote.host.title.add'),
    desc: biTextOf('settings.search.remoteAddDesc'),
  });
  // ③ 快捷键行(注册表轮:动作行自 shortcuts 注册表,键位显**默认档**——索引
  // 模块级只读构造一次,改键后的生效档以设置页为准;静态说明行自 STATIC_SHORTCUT_GROUPS;
  // 行锚与 ShortcutsPane data-setting-key 同串,点击开快捷键页并滚到该行)
  const shortcutsTitle = PANE_TITLES.get('shortcuts') ?? biTextOf('settings.nav.shortcuts');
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
