import { defineMessages } from '../define';

export const errorMessages = defineMessages({
  'error.context.overflow': {
    params: {},
    surface: 'error',
    context: 'Endpoint rejected the model call as context overflow; the reactor compacts reactively and retries the step once',
  },
});
