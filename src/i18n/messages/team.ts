import { defineMessages } from '../define';

export const teamMessages = defineMessages({
  'team.action.new': {
    params: {},
    surface: 'button',
    context: 'Teams pane toolbar button that opens the blank new-team form',
  },
  'team.aria.addMember': {
    params: {},
    surface: 'label',
    context: 'Teams form member picker trigger accessible name',
  },
  'team.aria.delete': {
    params: { id: 'string', scope: 'string' },
    surface: 'label',
    context: 'Teams pane accessible name for deleting the team named {id} in the {scope} scope tag',
  },
  'team.aria.edit': {
    params: { id: 'string', scope: 'string' },
    surface: 'label',
    context: 'Teams pane accessible name for opening the team named {id} in the {scope} scope tag for editing',
  },
  'team.aria.remove': {
    params: { id: 'string' },
    surface: 'label',
    context: 'Teams form accessible name for removing the member id {id} from the team',
  },
  'team.field.charter': {
    params: {},
    surface: 'label',
    context: 'Teams form label for the charter field of this team',
    needsDescription: true,
  },
  'team.field.charterLabel': {
    params: {},
    surface: 'label',
    context: 'Teams form label and editor modal title for the bare charter field (the needsDescription charter key carries the longer "Team charter" text)',
  },
  'team.field.id': {
    params: {},
    surface: 'label',
    context: 'Teams form label for the team id field',
  },
  'team.field.lead': {
    params: {},
    surface: 'label',
    context: 'Teams form label for the team leader select field',
  },
  'team.hint.bodyLoadFailed': {
    params: { error: 'string' },
    surface: 'error',
    context: 'Teams form inline error when loading the full charter body failed and the preview was kept',
  },
  'team.hint.bodyTruncated': {
    params: { cap: 'number', id: 'string' },
    surface: 'error',
    context:
      'Teams form guard error when saving an unchanged charter that may be preview-truncated; cap is the preview character cap and id the team directory name',
  },
  'team.hint.charterPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Teams form charter textarea placeholder describing the expected charter content',
  },
  'team.hint.chooseFromExisting': {
    params: {},
    surface: 'label',
    context: 'Teams form members field hint directing the user to pick from registered agents',
  },
  'team.hint.descriptionPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Teams form description input placeholder',
  },
  'team.hint.idFormat': {
    params: {},
    surface: 'error',
    context: 'Teams form validation error when a new team id does not match the strict kebab directory-name pattern',
  },
  'team.hint.membersRequired': {
    params: {},
    surface: 'error',
    context: 'Teams form validation error when the merged member list is empty',
  },
  'team.placeholder.filterMembers': {
    params: {},
    surface: 'label',
    context: 'Teams form member picker filter input accessible name and placeholder',
  },
  'team.placeholder.selectAgent': {
    params: {},
    surface: 'label',
    context: 'Teams form member picker trigger text when no agent is selected',
  },
  'team.search.placeholder': {
    params: {},
    surface: 'label',
    context: 'Teams pane toolbar search input placeholder',
  },
  'team.status.empty': {
    params: {},
    surface: 'notice',
    context: 'Teams pane empty state when no teams exist',
  },
  'team.status.loading': {
    params: {},
    surface: 'notice',
    context: 'Teams pane empty state shown while the team list is loading',
  },
  'team.status.noKnownAgents': {
    params: {},
    surface: 'notice',
    context: 'Teams form hint when no registered agents exist to pick members from',
  },
  'team.status.noMatchingAgents': {
    params: {},
    surface: 'notice',
    context: 'Teams form member picker empty state when the filter matches no agent',
  },
});
