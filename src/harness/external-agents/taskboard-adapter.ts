import type { ExternalExecutorLike } from '../../taskboard/executors/external-cli';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { SessionEvent } from '../../types';
import type { ExternalAgentRunner } from './runner';

/**
 * 团队板 legacy `executor: "external-cli"` 任务 → 统一 ExternalAgentRunner 薄适配器（收编）：
 * 旧 `ExternalCliExecutor` 硬编码 `claude -p <spec> --output-format stream-json`（缺 `--verbose`）
 * 且绕过 settings.externalAgents 条目；本适配器按已启用条目挑 Claude stream-json 实例（优先
 * command==='claude'），命令行/方言/审批/并发全走统一 runner。板任务已指派给外置成员时由
 * TaskBoard.executeOne 直接走 Teammate→runner，不经过本适配器（成员路径优先）。
 */
export function makeExternalRunnerExecutor(
  runner: ExternalAgentRunner,
  opts: { onEvent?: (e: SessionEvent) => void } = {},
): ExternalExecutorLike {
  const stops = new Map<string, () => void>();
  const legacySpec = (): ExternalAgentSpec | undefined => {
    const specs = runner
      .enabledIds()
      .map((id) => runner.resolve(id))
      .filter((s): s is ExternalAgentSpec => s !== undefined);
    return specs.find((s) => s.dialect === 'claude-stream-json' && s.command === 'claude')
      ?? specs.find((s) => s.dialect === 'claude-stream-json');
  };
  return {
    run: async (task, budget) => {
      const spec = legacySpec();
      if (spec === undefined) {
        return {
          ok: false,
          reply: 'legacy external-cli task requires a configured Claude Code external agent (dialect claude-stream-json); configure one in Settings → External agents, or create an external teammate via create_agent_teammate(external: ...) and assign the task to it',
          tokens: 0,
        };
      }
      const ac = new AbortController();
      stops.set(task.id, () => ac.abort());
      try {
        const r = await runner.run({
          id: spec.id,
          label: `external-${task.id}`,
          prompt: `Task ${task.id}: ${task.title}\n${task.spec}`,
          deadlineAt: budget.deadlineAt,
          signal: ac.signal,
          ...(opts.onEvent !== undefined ? { onEvent: opts.onEvent } : {}),
        });
        return r.ok ? { ok: true, reply: r.value.reply, tokens: r.value.tokens } : { ok: false, reply: r.error.message, tokens: 0 };
      } finally {
        stops.delete(task.id);
      }
    },
    stop: (taskId) => {
      stops.get(taskId)?.();
    },
  };
}
