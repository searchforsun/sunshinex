import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';

const zh = {
  'common.action.cancel': '取消',
  'common.action.close': '关闭',
  'common.action.save': '保存',
  'common.field.name': '名称',
  'common.status.loading': '加载中…',
  'error.channel.duplicate': '已有名为「{name}」的通道。请编辑已有通道，或换一个名称。',
  'notice.chat.cleared': {
    other: '已清理 {count} 条排队消息',
  },
  'settings.agent.crossSessionMemory': {
    text: '跨会话记忆',
    description: '让这个智能体跨会话保留自己的记忆。',
  },
  'settings.agent.isolatedWorkspace': {
    text: '独立工作区',
    description: '在单独的 Git 工作树中运行。',
  },
} satisfies MessageTable<MessageKey>;

export default zh;
