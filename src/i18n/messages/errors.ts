import { defineMessages } from '../define';

export const errorMessages = defineMessages({
  'error.context.overflow': {
    params: {},
    surface: 'error',
    context: 'Endpoint rejected the model call as context overflow; the reactor compacts reactively and retries the step once',
  },
  'error.channel.duplicate': {
    params: { name: 'string' },
    surface: 'error',
    context: 'Creating or renaming a channel collides with an existing channel; name is the channel display name',
  },
});
