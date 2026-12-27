import { msg } from '../i18n';
import type { MessageKey } from '../i18n';
import { newId } from '../../../src/ids';
import { channelIdentityKey } from '../../../src/config/channels-schema';
import { CHANNEL_PLATFORMS, platformName } from '../channel-platforms';
import type { ChannelConfigMsg, ChannelHealthRowMsg } from '../connection-api';

/**
 * 通道卡草稿引擎单点（D112 拆分件一，自 ChannelsPane 平迁零行为变化）：卡草稿形态/双源回填
 * （配置行逐字段真值+健康行缺省播种）/mergeDrafts 并集（dirty 卡不覆盖+removed 墓碑+陈旧卡
 * 摘除）/全表写行投影 toMsg/id 生成/展示名与标签 helpers。纯件零 React——ChannelsPane（装配）
 * /ChannelModalForm（表单）/ChannelCard（卡片）三消费面共用。
 */

export type PlatformValue = ChannelConfigMsg['platform'];
export type ModeValue = ChannelConfigMsg['mode'];
export type AllowKind = ChannelConfigMsg['allow']['kind'];

/** 应用名称长度上限(spec §8 终形态:1..80,trim) */
export const NAME_MAX = 80;

/** 应用名称占位随平台（新增下拉可选平台；CHANNEL_PLATFORMS 之外回落通用占位） */
export const NAME_PLACEHOLDERS: Record<string, MessageKey> = {
  feishu: 'channel.placeholder.name.feishu',
  telegram: 'channel.placeholder.name.telegram',
};

/** 聊天命令目录（镜像 serve/channels/model.ts CHANNEL_COMMANDS——
 *  「配置可以给聊天执行的命令,一个下拉多选(每项的命令以及说明)」):label=命令+一句说明 */
export const COMMAND_OPTIONS: ReadonlyArray<{ v: string; labelKey: MessageKey }> = [
  { v: '/help', labelKey: 'channel.command.help' },
  { v: '/stop', labelKey: 'channel.command.stop' },
  { v: '/new', labelKey: 'channel.command.new' },
  { v: '/status', labelKey: 'channel.command.status' },
  { v: '/workspace', labelKey: 'channel.command.workspace' },
  { v: '/model', labelKey: 'channel.command.model' },
  { v: '/effort', labelKey: 'channel.command.effort' },
  { v: '/compact', labelKey: 'channel.command.compact' },
  { v: '/context', labelKey: 'channel.command.context' },
  { v: '/memory', labelKey: 'channel.command.memory' },
  { v: '/memory-rm', labelKey: 'channel.command.memoryRm' },
  { v: '/memory-gc', labelKey: 'channel.command.memoryGc' },
  { v: '/memory-on', labelKey: 'channel.command.memoryOn' },
  { v: '/memory-off', labelKey: 'channel.command.memoryOff' },
  { v: '/skills-list', labelKey: 'channel.command.skillsList' },
  { v: '/agents-list', labelKey: 'channel.command.agentsList' },
  { v: '/teams-list', labelKey: 'channel.command.teamsList' },
];
export const COMMAND_KEYS: readonly string[] = COMMAND_OPTIONS.map((o) => o.v);

/** 权限模式标签单点（ChannelCard 卡体/ChannelModalForm 下拉经本行 helpers,ChannelsPane 无直连;
 *  键复用 settings.permission.* 同文同义一键） */
const MODE_KEYS: Record<ModeValue, MessageKey> = {
  'read-only': 'settings.permission.readOnly',
  acceptEdits: 'settings.permission.acceptEdits',
  'full-access': 'settings.permission.fullAccess',
};
export const modeLabel = (m: ModeValue): string => msg(MODE_KEYS[m]);

export const allowLabel = (d: ChannelDraft): string => {
  if (d.allowKind === 'first-user') return msg('channel.allow.firstUser');
  if (d.allowKind === 'all') return msg('channel.allow.all');
  const n = splitUserIds(d.userIdsText).length;
  return msg('channel.allow.list', { count: n });
};

/** 卡片展示名（「应用名称是飞书1,编辑 feishu-1 是什么」:显示名=应用名称;
 *  缺省回退**平台默认名占位**——「加载飞书名称时,使用 我的飞书机器人 占位,
 *  和默认名称一致」:自动取名在保存后异步回填,回填前卡面显平台默认名(与新增弹窗输入框占位同源),
 *  不再示人内部通道 id;无占位平台(mock 等)仍回退 id） */
export const displayNameOf = (d: ChannelDraft): string => {
  if (d.name !== '') return d.name;
  const ph = NAME_PLACEHOLDERS[d.platform];
  return ph !== undefined ? msg(ph) : d.id;
};

export const platformLabel = (v: string): string => {
  const p = CHANNEL_PLATFORMS.find((x) => x.v === v);
  return p === undefined ? v : platformName(v);
};

/** 卡草稿(卡片显示 + 弹窗回填种子;id 运行期自动生成 platform-<序>)。secret=密钥内联(
 *  裁定,回显已存值);rootText=''=聊天专属工作区(auto);appId=飞书 App ID(ident.appId);dirty=
 *  用户已改写——配置读面晚到回填时只替换未改写卡;model/ident=raw 配置既有值原样携带回写 */
export interface ChannelDraft {
  readonly id: string;
  platform: PlatformValue;
  /** 应用名称;'' = 未命名(卡片回退平台名,落盘省 name 键) */
  name: string;
  enabled: boolean;
  /** 通道密钥(内联可回显);'' = 未配置 */
  secret: string;
  /** '' = 聊天专属工作区(auto);其余 = 已注册项目 root */
  rootText: string;
  mode: ModeValue;
  /** '' = 跟随全局默认(raw 配置既有值原样携带) */
  model: string;
  /** '' = 跟随全局默认(「可以选择默认的模型和强度」) */
  effort: string;
  /** 飞书 App ID(ident.appId);'' = 未配置 */
  appId: string;
  /** 平台其余非密钥标识(raw 配置既有值原样携带,编辑不丢) */
  ident?: Record<string, string>;
  /** 会话模式(「普通会话还是 Sunx」)：'sunx'=各聊天建 Sunx 编排会话 */
  sessionKind: 'standard' | 'sunx';
  /** Sunx 品性原文(/new 仅品性复用);'' = 未配置 */
  charter: string;
  /** 开放的聊天命令(命令配置化):子集;落盘=全选省键(absent=全部开放) */
  commands: string[];
  allowKind: AllowKind;
  /** 白名单粘贴原文(空格/逗号/分号/换行分隔),提交时切分去重 */
  userIdsText: string;
  dirty: boolean;
}

/** 健康行 → 卡草稿播种(配置读面缺位/失败时的回退种子) */
const seedDraft = (row: ChannelHealthRowMsg): ChannelDraft => ({
  id: row.id,
  platform: row.platform as PlatformValue,
  name: '',
  enabled: row.enabled,
  secret: '',
  rootText: '',
  mode: 'read-only',
  model: '',
  effort: '',
  appId: '',
  ident: undefined,
  sessionKind: 'standard',
  charter: '',
  commands: [...COMMAND_KEYS],
  allowKind: 'first-user',
  userIdsText: '',
  dirty: false,
});

/** 配置读面行 → 卡草稿:已有通道细粒度字段逐字段回填真值;userIds 数组粘回分隔原文;
 *  commands 缺席(旧档)=全开放 */
const seedFromConfig = (cfg: ChannelConfigMsg): ChannelDraft => ({
  id: cfg.id,
  platform: cfg.platform,
  name: cfg.name ?? '',
  enabled: cfg.enabled,
  secret: cfg.secret ?? '',
  rootText: cfg.root === 'auto' ? '' : cfg.root,
  mode: cfg.mode,
  model: cfg.model ?? '',
  effort: cfg.effort ?? '',
  appId: cfg.ident?.appId ?? '',
  ident: cfg.ident,
  sessionKind: cfg.sessionKind === 'sunx' ? 'sunx' : 'standard',
  charter: cfg.charter ?? '',
  commands: cfg.commands ?? [...COMMAND_KEYS],
  allowKind: cfg.allow.kind,
  userIdsText: (cfg.allow.userIds ?? []).join(' '),
  dirty: false,
});

/** 读面两源 → 本地草稿并集单点:配置读面行优先回填真值,健康行补位缺省播种;dirty 卡不覆盖;
 *  removed=本会话已删 id 墓碑;两源均无且未改写的陈旧卡摘除 */
export function mergeDrafts(
  prev: ChannelDraft[],
  healthRows: ChannelHealthRowMsg[],
  cfgRows: ChannelConfigMsg[],
  removed: ReadonlySet<string>,
): ChannelDraft[] {
  const seeds = new Map<string, ChannelDraft>();
  for (const c of cfgRows) {
    if (!removed.has(c.id)) seeds.set(c.id, seedFromConfig(c));
  }
  for (const r of healthRows) {
    if (!seeds.has(r.id) && !removed.has(r.id)) seeds.set(r.id, seedDraft(r));
  }
  const out: ChannelDraft[] = [];
  const have = new Set<string>();
  for (const d of prev) {
    if (d.dirty) {
      out.push(d);
      have.add(d.id);
      continue;
    }
    const s = seeds.get(d.id);
    if (s !== undefined) {
      out.push(s);
      have.add(d.id);
    }
  }
  for (const [id, s] of seeds) {
    if (!have.has(id)) out.push(s);
  }
  return out;
}

/** userIds 粘贴文本切分单点:空白/逗号/分号(含全角)分隔,trim 去空去重保首现 */
export function splitUserIds(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,;，；]+/)) {
    const id = raw.trim();
    if (id !== '' && !out.includes(id)) out.push(id);
  }
  return out;
}

/** 草稿 → ChannelConfigMsg(全表写行):name 空=未命名省键;secret 空=未配置省键;rootText 空=auto;
 *  ident:appId 合并进既有 ident(非空覆写,空删键);allow list 携切分 userIds */
export const toMsg = (d: ChannelDraft): ChannelConfigMsg => {
  const ident: Record<string, string> = { ...(d.ident ?? {}) };
  if (d.appId !== '') ident.appId = d.appId;
  else delete ident.appId;
  // commands:全选=省键(absent=全部开放,后端缺省语义);子集/空数组=显式落键
  const commands = [...d.commands];
  const allSelected = COMMAND_KEYS.every((k) => commands.includes(k)) && commands.length === COMMAND_KEYS.length;
  return {
    id: d.id,
    platform: d.platform,
    enabled: d.enabled,
    ...(d.name !== '' ? { name: d.name } : {}),
    ...(d.secret !== '' ? { secret: d.secret } : {}),
    root: d.rootText === '' ? 'auto' : d.rootText,
    mode: d.mode,
    ...(d.model !== '' ? { model: d.model } : {}),
    ...(d.effort !== '' ? { effort: d.effort } : {}),
    // Sunx 三键(「普通会话还是 Sunx」):sunx=落 sessionKind(charter 空省键);
    // 普通=双键全省(后端缺席=普通会话,旧档零迁移)
    ...(d.sessionKind === 'sunx' ? { sessionKind: 'sunx' as const } : {}),
    ...(d.sessionKind === 'sunx' && d.charter !== '' ? { charter: d.charter } : {}),
    ...(Object.keys(ident).length > 0 ? { ident } : {}),
    ...(allSelected ? {} : { commands }),
    allow: d.allowKind === 'list' ? { kind: 'list', userIds: splitUserIds(d.userIdsText) } : { kind: d.allowKind },
  };
};

/** 新卡 id 生成（「所有随机 id 统一 前缀_UUIDv4」）：
 *  `<平台>_<uuid>`——平台即前缀（feishu/telegram/mock/dingtalk/wecom 全小写 slug）,碰撞重掷
 *  （同批草稿查重）。旧「<平台>-5 位无混淆字符」随统一退役 */
export function newChannelId(platform: string, drafts: ChannelDraft[]): string {
  for (;;) {
    const id = newId(platform);
    if (!drafts.some((d) => d.id === id)) return id;
  }
}

/** 通道唯一标识（「添加通道时,根据 AppID 去重,其他应用也根据唯一标识
 *  去重」）：feishu=App ID、telegram=Bot Token(密钥即身份)；mock 无唯一标识=不去重(测试夹具)；
 *  undefined=该平台无标识可比（身份键经共享 channelIdentityKey 单点派生） */
export const identityOf = (platform: string, appId: string, secret: string): string | undefined => {
  if (platform === 'feishu') return appId !== '' ? channelIdentityKey({ platform: 'feishu', ident: { appId } }) : undefined;
  if (platform === 'telegram') return secret !== '' ? channelIdentityKey({ platform: 'telegram', secret }) : undefined;
  return undefined;
};

/** 弹窗表单(新增/编辑;平台新增可选、编辑锁定) */
export interface ChannelForm {
  platform: string;
  name: string;
  secret: string;
  appId: string;
  rootText: string;
  mode: ModeValue;
  model: string;
  effort: string;
  sessionKind: 'standard' | 'sunx';
  charter: string;
  commands: string[];
  allowKind: AllowKind;
  userIdsText: string;
}

export const EMPTY_FORM: ChannelForm = { platform: 'feishu', name: '', secret: '', appId: '', rootText: '', mode: 'read-only', model: '', effort: '', sessionKind: 'standard', charter: '', commands: [...COMMAND_KEYS], allowKind: 'first-user', userIdsText: '' }; // 平台缺省飞书;模式缺省普通会话;命令缺省全开放

/** 弹窗开合态:add=新增(平台待选);edit=编辑(锁定 original id) */
export interface ChannelModal {
  mode: 'add' | 'edit';
  id?: string;
}
