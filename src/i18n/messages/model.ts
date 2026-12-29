import { defineMessages } from '../define';

/**
 * 模型域（P4b 批11）：模型弹层（gui/src/model-menu——会话模型 pill、欢迎页与定时任务配置
 * 共用）的用户可见文案。思考强度档位名（effort-slider EFFORT_LABEL_KEYS 查表）按同文复用
 * settings.effort.* 与 settings.value.effort.none，本域不重复登记。
 * P4c 批G 收纳 model.stub.label（src/model/adapter.ts StubAdapter 展示标签——banner/状态栏
 * 外观面；错误与答复经 model-error 通道进链仍英文单语，不在词库）。
 */
export const modelMessages = defineMessages({
  'model.stub.label': {
    params: {},
    surface: 'label',
    context: 'StubAdapter display label for the banner/status bar when no real model is wired',
  },
  'model.menu.manage': {
    params: {},
    surface: 'label',
    context: 'Accessible name and tooltip of the model-management entry button in the model menu',
  },
  'model.menu.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the model menu when no model matches the search query',
  },
  'model.menu.providerFallback': {
    params: {},
    surface: 'label',
    context: 'Provider group head fallback when a model choice carries no provider source',
  },
  'model.menu.searchAria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the model menu search input',
  },
  'model.menu.searchPh': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the model menu search input',
  },
});
