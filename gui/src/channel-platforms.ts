/**
 * 通道平台目录单点（中性叶,续轮八 Q 收敛：注册表此前安家 sidebar/use-menu-channels,而消费面
 * 横跨 sidebar/settings/schedules/pages 五域 12 文件——域件安家一侧即产生 settings→sidebar 增量
 * 跨域边（ChannelCard/ChannelModalForm 实证）;落中性叶后五域平级直连,目录级互引对消解）。
 * supports=「新增通道」平台下拉可选；mock=daemon 测试夹具（e2e 用），生产下拉不可选；
 * 钉钉/企微「即将支持」占位。未知/缺席平台=中性「通道」回落。
 * 叶子兼承载通道域跨组件信号（变更事件）：设置页写面 dispatch、侧栏组监听——信号常量安家
 * use-menu-channels 时 settings→sidebar 跨域边同款成因，随平台目录一同归中性叶。
 */
import type { LucideIcon } from 'lucide-react';
import { Bot, Feather, MessageCircle, MessageSquare, MessagesSquare, Send } from 'lucide-react';

/** 平台目录单点（图标 + 双语名 + 新增可选）：侧栏行 / Chat 信息条 / ChannelsPane 下拉 / 调度卡/
 *  运行记录/群聊信息条多面共用——此前 ChannelsPane PLATFORMS 与 sidebar 两张注册表并行维护
 *  （钉钉/企微启用须双改，已收敛单点） */
export const CHANNEL_PLATFORMS: ReadonlyArray<{ v: string; Icon: LucideIcon; en: string; zh: string; supports: boolean; permissionsCheck?: boolean }> = [
  { v: 'feishu', Icon: Feather, en: 'Feishu', zh: '飞书', supports: true, permissionsCheck: true },
  { v: 'telegram', Icon: Send, en: 'Telegram', zh: 'Telegram', supports: true },
  { v: 'mock', Icon: Bot, en: 'Mock', zh: 'Mock', supports: false },
  { v: 'dingtalk', Icon: MessageCircle, en: 'DingTalk', zh: '钉钉', supports: false },
  { v: 'wecom', Icon: MessagesSquare, en: 'WeCom', zh: '企业微信', supports: false },
];

/** 权限自检能力闸（2026-11-25 裁定飞书先落：探测/弹窗说明仅实装适配器在座；新平台实现时在此行开闸） */
export function supportsPermissionCheck(platform: string): boolean {
  return CHANNEL_PLATFORMS.find((p) => p.v === platform)?.permissionsCheck === true;
}

/** 平台元数据反查（图标+双语名）：未知/缺席=中性「通道」回落 */
export function platformMeta(platform?: string): { Icon: LucideIcon; en: string; zh: string } {
  return CHANNEL_PLATFORMS.find((p) => p.v === platform) ?? { Icon: MessageSquare, en: 'Channel', zh: '通道' };
}

/** 通道变更事件（2026-11-25 用户裁定「删除后要立即隐藏对应的通道显示」):设置页删除/保存
 *  成功即广播,ProjectMenu 监听 bump channelReload——通道组立即重拉(容器域/配置双源),不再等
 *  30s tick;窗口事件与 SESSION_ARCHIVE_CHANGED 同款跨组件信号 */
export const CHANNELS_CHANGED_EVENT = 'sunshinex:channels-changed';

export function notifyChannelsChanged(): void {
  window.dispatchEvent(new CustomEvent(CHANNELS_CHANGED_EVENT));
}
