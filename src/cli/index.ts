#!/usr/bin/env node
import { runCli } from './headless';
// arch-check-allow(R1): 入口分发边——CLI 交互模式经 runTui 进 TUI（AGENTS.md §3：cli/tui 双入口共用 entry-shared；互引禁约束的是共享代码放置，非入口分发）
import { runTui } from '../tui/entry';
export { assertValidFlagValues, parseArgs, resolveInvocation, usageText } from './invoke';
export type { CliArgs } from '../entry-shared';
export { flagList } from '../entry-shared';
export { isPathForm, resolveCommandDir, resolveDirArg } from './dir-arg';

if (require.main === module) {
  runCli(process.argv.slice(2), { runTui }).catch((e) => {
    console.error('CLI-ERROR', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
