import { defineMessages } from '../define';

/**
 * 输入卡域（P4b 批11）：composer 装配面（gui/src/composer、gui/src/effort-slider、
 * gui/src/model-menu）与会话输入 dock 家族（gui/src/pages/chat 的 chat-composer-dock/
 * edit-composer/ComposerPills/side-chat-composer 经 tabs 草稿复用）的用户可见文案——
 * composer.plus（+ 附加面板分区/筛选/空态/脚行）、composer.mention（@ 文件面板与 $# 引用
 * 面板组头/分段/片段标签）、composer.dock（输入占位分档/图片提示）、composer.edit（编辑卡）、
 * composer.card（附件图条）。模型弹层词汇归 model 域、队列/挂起卡/权限档/回退确认归 chat 域；
 * Loading…/Cancel/Send/Delete/Remove/Scroll to bottom/Add context/No matching entry/
 * 空态与分区头（Sessions/Files/Commands 区头同文）等复用 common、welcome、sidebar、tabs、
 * settings、approval 各域既有键，本域不重复登记。
 */
export const composerMessages = defineMessages({
  'composer.card.imageAlt': {
    params: {},
    surface: 'label',
    context: 'Alt text of an attached image thumbnail in the composer strip',
  },
  'composer.card.imagesAria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the attached-image strip above the composer input',
  },
  'composer.card.imgLoading': {
    params: {},
    surface: 'label',
    context: 'Accessible name of an attached image thumbnail in the composer strip while it is loading',
  },
  'composer.card.removeImage': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the remove button on an attached image thumbnail',
  },
  'composer.card.tabAccept': {
    params: {},
    surface: 'label',
    context: 'Hint next to the inline ghost suggestion in the composer input telling the user to press Tab to accept',
  },
  'composer.dock.imgUnsupported': {
    params: {},
    surface: 'notice',
    context: 'Inline hint under the input when images are attached but the current model cannot read them',
  },
  'composer.dock.unknownRefs': {
    params: { tokens: 'string' },
    surface: 'notice',
    context: 'Transient send hint listing $/# tokens that match no registered entry; the raw text is sent as-is (main chat and group chat share the wording)',
  },
  'composer.dock.phContinue': {
    params: {},
    surface: 'label',
    context: 'Input placeholder of a session that already has entries',
  },
  'composer.dock.phEmpty': {
    params: {},
    surface: 'label',
    context: 'Input placeholder of a session with no entries yet',
  },
  'composer.dock.phPlan': {
    params: {},
    surface: 'label',
    context: 'Input placeholder while the session is in plan mode',
  },
  'composer.dock.phReadOnly': {
    params: {},
    surface: 'label',
    context: 'Input placeholder while the session is in read-only mode',
  },
  'composer.dock.phRunning': {
    params: {},
    surface: 'label',
    context: 'Input placeholder while a turn is running',
  },
  'composer.dock.phSide': {
    params: {},
    surface: 'label',
    context: 'Input placeholder of side-chat surfaces (dock variant and draft tab) where questions do not affect the main task',
  },
  'composer.dock.phSunx': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Input placeholder of a Sunx orchestrator session, addressed to the orchestrator display name',
  },
  'composer.edit.placeholder': {
    params: {},
    surface: 'label',
    context: 'Input placeholder of the user-bubble edit composer',
  },
  'composer.mention.filesAria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the @ file palette listbox',
  },
  'composer.mention.headBoard': {
    params: {},
    surface: 'label',
    context: 'Group head of the @ palette for board tasks',
  },
  'composer.mention.headRemote': {
    params: {},
    surface: 'label',
    context: 'Group head of the @ palette for remote workspace projects',
  },
  'composer.mention.noFiles': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the @ palette when neither entities nor files match the query',
  },
  'composer.mention.refsAria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the $/# reference palette listbox',
  },
  'composer.mention.secCatalogAgents': {
    params: {},
    surface: 'label',
    context: 'Section head of the $ palette for catalog agent definitions',
  },
  'composer.mention.secCatalogTeams': {
    params: {},
    surface: 'label',
    context: 'Section head of the # palette for catalog team definitions',
  },
  'composer.mention.secLiveMembers': {
    params: {},
    surface: 'label',
    context: 'Section head of the $ palette for members live in this session',
  },
  'composer.mention.secLiveTasks': {
    params: {},
    surface: 'label',
    context: 'Section head of the # palette for board tasks live in this session',
  },
  'composer.mention.secLiveTeams': {
    params: {},
    surface: 'label',
    context: 'Section head of the # palette for teams live in this session',
  },
  'composer.mention.snippetBody': {
    params: {},
    surface: 'label',
    context: 'Display label of a body-selection snippet ref chip',
  },
  'composer.mention.snippetTerm': {
    params: {},
    surface: 'label',
    context: 'Display label of a terminal-selection snippet ref chip',
  },
  'composer.mention.snippetText': {
    params: {},
    surface: 'label',
    context: 'Display label of a text snippet ref chip',
  },
  'composer.mention.waiting': {
    params: {},
    surface: 'label',
    context: 'Status note on a reference palette row whose team or task is waiting',
  },
  'composer.mention.web': {
    params: {},
    surface: 'label',
    context: 'Display label prefix of a browser-element ref chip before the element id',
  },
  'composer.mention.webElement': {
    params: {},
    surface: 'label',
    context: 'Display label of a browser-element ref chip without an extractable tab id',
  },
  'composer.plus.addFile': {
    params: {},
    surface: 'label',
    context: 'Section header of the file area in the plus panel',
  },
  'composer.plus.attach': {
    params: {},
    surface: 'label',
    context: 'Section header of the image-attach area at the top of the plus panel',
  },
  'composer.plus.browseTools': {
    params: {},
    surface: 'button',
    context: 'Collapsed-state row that expands the commands and skills groups of the plus panel',
  },
  'composer.plus.commands': {
    params: {},
    surface: 'label',
    context: 'Section header of the commands group in the plus panel',
  },
  'composer.plus.filterBgCommands': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-section filter input for the background-commands group',
  },
  'composer.plus.filterBgCommandsPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the background-commands group filter input',
  },
  'composer.plus.filterCommands': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-section filter input for the commands group',
  },
  'composer.plus.filterCommandsPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the commands group filter input',
  },
  'composer.plus.filterFiles': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-section filter input for the files group',
  },
  'composer.plus.filterFilesPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the files group filter input',
  },
  'composer.plus.filterSessions': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-section filter input for the sessions group',
  },
  'composer.plus.filterSessionsPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the sessions group filter input',
  },
  'composer.plus.filterSkills': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-section filter input for the skills group',
  },
  'composer.plus.filterSkillsPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the skills group filter input',
  },
  'composer.plus.filterSubagentDefs': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-section filter input for the sub-agent definitions group',
  },
  'composer.plus.filterSubagentDefsPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the sub-agent definitions group filter input',
  },
  'composer.plus.filterSubagents': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-section filter input for the runtime sub-agents group',
  },
  'composer.plus.filterSubagentsPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the runtime sub-agents group filter input',
  },
  'composer.plus.filterTeams': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-section filter input for the teams group',
  },
  'composer.plus.filterTeamsPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the teams group filter input',
  },
  'composer.plus.hideTools': {
    params: {},
    surface: 'button',
    context: 'Expanded-state row that collapses the commands and skills groups of the plus panel',
  },
  'composer.plus.noCommands': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the plus-panel commands group',
  },
  'composer.plus.noSkills': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the plus-panel skills group',
  },
  'composer.plus.noSubagentDefs': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the plus-panel sub-agent definitions group',
  },
  'composer.plus.noTeams': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the plus-panel teams group',
  },
  'composer.plus.panelAria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the plus attach panel opened by the composer + button',
  },
  'composer.plus.pasteImage': {
    params: {},
    surface: 'label',
    context: 'Footer hint row telling Ctrl+V pastes an image into the composer',
  },
  'composer.plus.pickCmdOrSkill': {
    params: {},
    surface: 'label',
    context: 'Footer hint row telling / picks a command or skill',
  },
  'composer.plus.pickImages': {
    params: {},
    surface: 'button',
    context: 'Plus-panel attach row opening the system file picker for up to 8 images',
  },
  'composer.plus.pickImagesTip': {
    params: {},
    surface: 'description',
    context: 'Tooltip of the plus-panel image picker row',
  },
  'composer.plus.subagents': {
    params: {},
    surface: 'label',
    context: 'Section header of the runtime sub-agents group; also the $ footer hint and the @-palette group head for sub-agents',
  },
  'composer.plus.truncated': {
    params: {},
    surface: 'notice',
    context: 'Tail note of the plus-panel file browser when the directory listing was cut off',
  },
});
