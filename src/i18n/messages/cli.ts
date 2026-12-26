import { defineMessages } from '../define';

/** CLI 帮助与 flag 校验错误族：usage 块单键双语全文（--language 行以 {languages} 占位符参数化，
 *  注册表驱动——新增语言注册进 LOCALES 即自动更新该行，usageText 调用时求值）；
 *  flag 非法值 fail-fast 报错随附 help 指引（{keys} 为违规旗标原值逗号清单）。 */
export const cliMessages = defineMessages({
  'cli.error.invalidFlag': {
    params: { keys: 'string' },
    surface: 'cli',
    context: 'Fail-fast error thrown by assertValidFlagValues when a session flag has an invalid value; keys is the comma-joined list of offending flags with their raw values',
  },
  'cli.usage.text': {
    params: { languages: 'string' },
    surface: 'cli',
    context: 'Full CLI usage block printed by sunshinex help and on unrecognized bare words; languages is the pipe-joined list of registered UI languages shown on the --language flag line',
  },
});
