/** 通道运行期域模型（配置形状与 parseChannelsKey 已下沉 config/channels-schema 消除 config→serve
 *  反向依赖，本件原路径再导出保消费面零改动；运行期绑定/入出站消息/投递能力留座）。 */
export {
  CHANNEL_COMMANDS,
  parseChannelsKey,
  type AllowKind,
  type ChannelAccessMode,
  type ChannelAllowConfig,
  type ChannelConfig,
  type ChannelPlatform,
} from '../../config/channels-schema';

export interface Binding {
  key: string;
  sessionId: string;
  journalId?: string;
  lockedUserId?: string;
  /** 绑定工作区切换覆盖（spec §4 schema rootOverride 列）：聊天信息条写入，下次 /new 生效；
   *  仅类型层存在，不经 parseChannelsKey 解析（bindings 不走 channels 键） */
  rootOverride?: string;
  /** 聊天形态（spec §9.3 单聊/群聊标）：首绑定时自入站消息取，聊天信息条单聊/群聊标消费；
   *  绑定元数据，/new 重绑保留语义同 lockedUserId/rootOverride */
  chatKind?: 'direct' | 'group';
  /** 聊天名称（2026-11-24 用户裁定「hover 显示聊天名称,单聊=聊天人名称,群聊=群聊名称」）：
   *  首绑定时自入站取（chatTitle 优先,单聊回落发送者姓名），绑定元数据 /new 重绑保留同 chatKind;
   *  侧栏悬浮卡显示面（handlers 行透出） */
  chatTitle?: string;
  updatedAt: number;
}

export interface InboundMessage {
  channel: string;
  chatId: string;
  chatKind: 'direct' | 'group';
  userId: string;
  /** 发送者展示名（平台昵称），缺省回退 userId */
  userDisplay?: string;
  /** 聊天名称（2026-11-24 用户裁定「hover 显示聊天名称」）：群聊=群名（聊天信息 API）,单聊=
   *  对方名;平台尽力富化,缺席由调用方回落（单聊回落发送者姓名） */
  chatTitle?: string;
  msgId: string;
  text?: string;
  images?: string[];
  atBot?: boolean;
  raw?: unknown;
}

export interface OutboundMessage {
  text: string;
  markdown?: boolean;
  /** 定向提及（2026-11-22 用户裁定：@ 人是群聊语义，单聊回执式回复天然指向本人不加 @）——
   *  引擎按 lastSender.chatKind==='group' 注入，适配器按平台语法渲染（feishu `<at>` 标签
   *  服务端渲人名）；caps.mention!==true 的适配器由引擎退化为文本前缀 @<display> */
  mention?: { userId: string; display?: string };
}

export interface DeliveryCaps {
  streaming: boolean;
  markdown: boolean;
  card: boolean;
  maxTextLength: number;
  /** 平台原生提及支持（feishu `<at user_id>` 标签=服务端渲人名）：缺席=引擎文本前缀退化 */
  mention?: boolean;
}

/** 平台消息文本长度帽单点：feishu/telegram caps、mock 缺省档与 reply FALLBACK_CAPS 兜底同值 */
export const CHANNEL_MAX_TEXT_LENGTH = 4000;

export function bindingKey(channelId: string, chatId: string): string {
  return `${channelId}:${chatId}`;
}

/** 入站提交文本（⑫ 群聊注入单点,router 提交与 engine drain 回显匹配共用）：群聊
 *  `[From 名字 (用户id)]: ` 前缀+正文,单聊原文——run 起源移动按「提交文本===回显帧文本」回配。 */
export function inboundSubmitText(msg: InboundMessage): string {
  const body = msg.text ?? '';
  if (msg.chatKind !== 'group') return body;
  const display = msg.userDisplay ?? msg.userId;
  const at = display !== msg.userId && msg.userId !== '' ? ` (${msg.userId})` : '';
  return `[From ${display}${at}]: ${body}`;
}
