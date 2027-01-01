import { defineMessages } from '../define';

/**
 * 产物域（P4b 批12）：产物库页签（gui/src/pages/Artifacts）与轮末产物卡区（ArtifactsStrip）
 * 的空态/动作面,与产物类目词（gui/src/artifacts.ts 扩展名→类目查表）。Image 复用
 * provider.capability.image、Command 复用 common.field.command、Open/Copy command/Show more/
 * Collapse 复用 common.action.* 与 sidebar.group.*、tabs.common.copyCommand,本域不重复登记。
 */
export const artifactsMessages = defineMessages({
  'artifacts.kind.document': {
    params: {},
    surface: 'label',
    context: 'Artifact category label for text document extensions',
  },
  'artifacts.kind.file': {
    params: {},
    surface: 'label',
    context: 'Artifact category label for files without a known extension (artifactKindLabel fallback)',
  },
  'artifacts.kind.spreadsheet': {
    params: {},
    surface: 'label',
    context: 'Artifact category label for spreadsheet extensions',
  },
  'artifacts.kind.slides': {
    params: {},
    surface: 'label',
    context: 'Artifact category label for slide deck extensions',
  },
  'artifacts.kind.data': {
    params: {},
    surface: 'label',
    context: 'Artifact category label for structured data extensions',
  },
  'artifacts.kind.website': {
    params: {},
    surface: 'label',
    context: 'Artifact category label for url artifacts',
  },
  'artifacts.page.empty': {
    params: {},
    surface: 'notice',
    context: 'Empty title of the artifacts library tab',
  },
  'artifacts.page.emptyHint': {
    params: {},
    surface: 'description',
    context: 'Empty hint of the artifacts library tab',
  },
  'artifacts.page.noMatch': {
    params: {},
    surface: 'notice',
    context: 'Empty state when the artifacts search matches nothing (artifacts library tab and sidebar search artifacts section share the wording)',
  },
  'artifacts.page.search': {
    params: {},
    surface: 'label',
    context: 'Placeholder and accessible name of the search field on the artifacts library tab',
  },
  'artifacts.strip.all': {
    params: {},
    surface: 'button',
    context: 'Strip link that opens the artifacts library tab',
  },
  'artifacts.strip.systemBrowser': {
    params: {},
    surface: 'label',
    context: 'Open-split item that opens a url artifact in the system browser',
  },
  'artifacts.strip.openInTerminal': {
    params: {},
    surface: 'label',
    context: 'Open-split main action that opens a command artifact in a terminal tab',
  },
});
