import { defineMessages } from '../define';

/**
 * 命令面板域（P4b 批14）：内置 slash 命令描述双语表（原 CommandPalette CMD_DESC 内联表收编）。
 * 键尾段 = 去斜杠命令词（连字子段镜像命令名），与 src/tui/slash-commands.ts 同源口径；
 * 未登记命令在渲染层回落 daemon 原文。
 */
export const commandMessages = defineMessages({
  'cmd.desc.add-dir': {
    params: {},
    surface: 'label',
    context: 'Slash-command /add-dir: extend trusted directories',
  },
  'cmd.desc.add-host': {
    params: {},
    surface: 'label',
    context: 'Slash-command /add-host description in the command palette',
  },
  'cmd.desc.agent-team': {
    params: {},
    surface: 'label',
    context: 'Slash-command /agent-team description in the command palette',
  },
  'cmd.desc.agents': {
    params: {},
    surface: 'label',
    context: 'Slash-command /agents: sub-agent panel (list/enable-disable)',
  },
  'cmd.desc.archive': {
    params: {},
    surface: 'label',
    context: 'Slash-command /archive: archive the current session (move out of the main list)',
  },
  'cmd.desc.btw': {
    params: {},
    surface: 'label',
    context: 'Slash-command /btw: side Q&A (fork bypass, not in main chain)',
  },
  'cmd.desc.clear': {
    params: {},
    surface: 'label',
    context: 'Slash-command /clear: clear queued messages of the mentioned Sunx',
  },
  'cmd.desc.compact': {
    params: {},
    surface: 'label',
    context: 'Slash-command /compact: compact the context',
  },
  'cmd.desc.context': {
    params: {},
    surface: 'label',
    context: 'Slash-command /context: context segment usage and sizes',
  },
  'cmd.desc.continue': {
    params: {},
    surface: 'label',
    context: 'Slash-command /continue: resume the mentioned Sunx queue',
  },
  'cmd.desc.delete': {
    params: {},
    surface: 'label',
    context: 'Slash-command /delete: delete the current session (archive first)',
  },
  'cmd.desc.fork': {
    params: {},
    surface: 'label',
    context: 'Slash-command /fork: fork into a parallel session',
  },
  'cmd.desc.goal': {
    params: {},
    surface: 'label',
    context: 'Slash-command /goal: run the full acceptance-fix loop',
  },
  'cmd.desc.help': {
    params: {},
    surface: 'label',
    context: 'Slash-command /help: show available commands',
  },
  'cmd.desc.init': {
    params: {},
    surface: 'label',
    context: 'Slash-command /init: analyze and generate/refine AGENTS.md',
  },
  'cmd.desc.kb-index': {
    params: {},
    surface: 'label',
    context: 'Slash-command /kb-index: build the knowledge-base index',
  },
  'cmd.desc.mcp': {
    params: {},
    surface: 'label',
    context: 'Slash-command /mcp: MCP server panel (list/start-stop/approve/deny)',
  },
  'cmd.desc.memory': {
    params: {},
    surface: 'label',
    context: 'Slash-command /memory: list persistent memories',
  },
  'cmd.desc.memory-add': {
    params: {},
    surface: 'label',
    context: 'Slash-command /memory-add: add a memory',
  },
  'cmd.desc.memory-gc': {
    params: {},
    surface: 'label',
    context: 'Slash-command /memory-gc: consolidate memories now',
  },
  'cmd.desc.memory-off': {
    params: {},
    surface: 'label',
    context: 'Slash-command /memory-off: disable persistent memory for this session',
  },
  'cmd.desc.memory-on': {
    params: {},
    surface: 'label',
    context: 'Slash-command /memory-on: enable persistent memory for this session',
  },
  'cmd.desc.memory-rm': {
    params: {},
    surface: 'label',
    context: 'Slash-command /memory-rm: remove memories (multi-select cards)',
  },
  'cmd.desc.model': {
    params: {},
    surface: 'label',
    context: 'Slash-command /model: switch model (multi-source list)',
  },
  'cmd.desc.model-effort': {
    params: {},
    surface: 'label',
    context: 'Slash-command /model-effort: switch reasoning effort',
  },
  'cmd.desc.model-tier': {
    params: {},
    surface: 'label',
    context: 'Slash-command /model-tier: switch model tier',
  },
  'cmd.desc.new': {
    params: {},
    surface: 'label',
    context: 'Slash-command /new: new session (soft reset)',
  },
  'cmd.desc.plan': {
    params: {},
    surface: 'label',
    context: 'Slash-command /plan: plan first, then execute',
  },
  'cmd.desc.plugins': {
    params: {},
    surface: 'label',
    context: 'Slash-command /plugins: plugin panel (list/start-stop)',
  },
  'cmd.desc.providers': {
    params: {},
    surface: 'label',
    context: 'Slash-command /providers: model provider panel (read-only list)',
  },
  'cmd.desc.resume': {
    params: {},
    surface: 'label',
    context: 'Slash-command /resume: resume a saved session',
  },
  'cmd.desc.rewind': {
    params: {},
    surface: 'label',
    context: 'Slash-command /rewind: rewind to an earlier turn',
  },
  'cmd.desc.scheduler': {
    params: {},
    surface: 'label',
    context: 'Slash-command /scheduler description in the command palette',
  },
  'cmd.desc.side': {
    params: {},
    surface: 'label',
    context: 'Slash-command /side: side Q&A (alias of /btw)',
  },
  'cmd.desc.skill': {
    params: {},
    surface: 'label',
    context: 'Slash-command /skill: load a skill into context',
  },
  'cmd.desc.status': {
    params: {},
    surface: 'label',
    context: 'Slash-command /status: session and ledger summary',
  },
  'cmd.desc.stop': {
    params: {},
    surface: 'label',
    context: 'Slash-command /stop: pause the mentioned Sunx (interrupt + pause queue)',
  },
  'cmd.desc.swarm': {
    params: {},
    surface: 'label',
    context: 'Slash-command /swarm description in the command palette',
  },
  'cmd.desc.tasks': {
    params: {},
    surface: 'label',
    context: 'Slash-command /tasks: list background tasks',
  },
  'cmd.desc.teams': {
    params: {},
    surface: 'label',
    context: 'Slash-command /teams description in the command palette',
  },
  'cmd.desc.terminal-setup': {
    params: {},
    surface: 'label',
    context: 'Slash-command /terminal-setup: configure terminal keybindings (Shift+Enter newline, Windows Terminal)',
  },
  'cmd.desc.unarchive': {
    params: {},
    surface: 'label',
    context: 'Slash-command /unarchive: unarchive (pick a card)',
  },
});
