import { defineMessages } from '../define';

export const approvalMessages = defineMessages({
  'approval.action.allow': {
    params: {},
    surface: 'button',
    context: 'Approval card button for allowing the current request once',
  },
  'approval.action.alwaysAllow': {
    params: {},
    surface: 'button',
    context: 'Approval card button for allowing this action without asking again',
  },
  'approval.action.approve': {
    params: {},
    surface: 'button',
    context: 'Approval card button for granting a pending request',
  },
  'approval.action.ask': {
    params: {},
    surface: 'label',
    context: 'Label for the permission posture that asks before each action',
  },
  'approval.action.deny': {
    params: {},
    surface: 'button',
    context: 'Approval card button for rejecting a pending request',
  },
  'approval.status.pendingApproval': {
    params: {},
    surface: 'label',
    context: 'Status line for a request waiting to be approved',
  },
  'approval.status.pendingConfirmation': {
    params: {},
    surface: 'label',
    context: 'Status line for a request waiting to be confirmed',
  },
  'settings.permission.acceptEdits': {
    params: {},
    surface: 'label',
    context: 'Permission mode option that accepts file edits without asking',
  },
  'settings.permission.fullAccess': {
    params: {},
    surface: 'label',
    context: 'Permission mode option that grants full access without asking',
  },
  'settings.permission.mode': {
    params: {},
    surface: 'label',
    context: 'Settings row label for choosing the permission mode',
  },
  'settings.permission.readOnly': {
    params: {},
    surface: 'label',
    context: 'Permission mode option that only reads the workspace',
  },
});
