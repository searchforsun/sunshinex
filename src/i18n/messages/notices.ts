import { defineMessages } from '../define';

export const noticeMessages = defineMessages({
  'notice.chat.cleared': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Chat command /clear finished; count is the number of queued messages removed',
    plural: true,
  },
});
