import type { MessageDefinitions } from '../types';
import { commonMessages } from './common';
import { errorMessages } from './errors';
import { noticeMessages } from './notices';
import { settingsMessages } from './settings';

export const MESSAGES = {
  ...commonMessages,
  ...errorMessages,
  ...noticeMessages,
  ...settingsMessages,
} as const satisfies MessageDefinitions;

export type MessageKey = keyof typeof MESSAGES;
