import { AgentRole, ExternalSessionOptions, GraphDeps, GraphNodeOutput } from '../types';
import { GraphNode } from './engine';
import { AgentRegistry, SubagentRunner, rolePreset } from '../harness/subagent';
import { reactorMaxStepsEnv, subagentTokenCapEnv } from '../config/termination-config';

interface RoleAgentOpts {
  maxSteps?: number;
  /** 上游依赖节点 id（编排接线用） */
  deps?: string[];
  /** 外置 ACP 会话本轮前的动态参数（仅 external 节点消费；内置 fork 忽略） */
  sessionOptions?: ExternalSessionOptions;
  /** 本节点执行墙钟上限（ms，正整数；dynamic 入参，与 graph termination deadline 取较早者）；缺席=继承 */
  timeoutMs?: number;
}

/** Runner 回退装配（deps.runner 未注入的装配面/测试用）：生产三处装配（Harness/CLI/TUI）一律注入；
 * 回退仅收敛内建预设面（角色 agent_id 恒命中内建，无需目录加载） */
function ensureRunner(deps: GraphDeps): SubagentRunner {
  if (deps.runner) return deps.runner;
  const agents = new AgentRegistry();
  agents.registerBuiltins();
  return new SubagentRunner(
    {
      registry: deps.registry,
      safety: deps.safety,
      context: deps.context,
      model: deps.model,
      ...(deps.root ? { root: deps.root } : {}),
      ...(deps.router ? { router: deps.router } : {}),
      ...(deps.ledger ? { ledger: deps.ledger } : {}),
      ...(deps.onEvent ? { onEvent: deps.onEvent } : {}),
    },
    agents,
  );
}

/** 多角色子智能体：薄入口收敛（Runner 单一权威——fork 组装/终态回写/护栏全在 Runner 单点，防两处拼装漂移）；
 * agent_id 直取预设角色、任务行 = 当前指令行（与 spawn 通道同模板）、token 硬顶只认 SUNSHINEX_SUBAGENT_TOKEN_CAP
 * （与 spawn 通道同口径，缺省不设——预算是兜底不是限制）、done→pass，未完成→failed 交错误局部化接管（补丁行由 Runner 回写） */
export function makeRoleAgent(role: AgentRole, deps: GraphDeps, opts: RoleAgentOpts = {}): GraphNode {
  const preset = rolePreset(role);
  const runner = ensureRunner(deps);
  const tokenCap = subagentTokenCapEnv();
  return {
    id: role,
    kind: 'agent',
    deps: opts.deps ?? [],
    run: async (ctx): Promise<GraphNodeOutput> => {
      const goalLabel = String(ctx.state.goal ?? '');
      const r = await runner.runSubagent(
        { agent_id: role, label: preset.label, ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}) },
        {
          taskLine: `Current instruction: ${goalLabel}`,
          budget: {
            maxSteps: opts.maxSteps ?? reactorMaxStepsEnv() ?? 400,
            ...(tokenCap !== undefined ? { tokenCap } : {}),
            deadlineAt: ctx.startedAt + ctx.termination.timeoutMs,
            ...(deps.tier ? { tier: deps.tier } : {}),
          },
        },
      );
      if (r.ok) {
        return { nodeId: role, status: 'pass', reply: r.value.reply, tokens: r.value.tokens };
      }
      return { nodeId: role, status: 'failed', tokens: 0 };
    },
  };
}

/** 外置智能体节点：零 fork 分流（简报原文直投外部进程，无会话快照/无本会话工具，终报即工具观察）；
 * 不传 agent_id——external 不解析注册表角色（agent.md 框定前缀只在 agent_id 在场时生效），
 * 预算/termination 与 makeRoleAgent 同源同口径；done→pass，失败→failed 交错误局部化接管 */
export function makeExternalAgent(externalId: string, label: string, deps: GraphDeps, opts: RoleAgentOpts = {}): GraphNode {
  const runner = ensureRunner(deps);
  const tokenCap = subagentTokenCapEnv();
  return {
    id: label,
    kind: 'agent',
    deps: opts.deps ?? [],
    run: async (ctx): Promise<GraphNodeOutput> => {
      const goalLabel = String(ctx.state.goal ?? '');
      const r = await runner.runSubagent(
        {
          external: externalId,
          label,
          ...(opts.sessionOptions !== undefined ? { sessionOptions: opts.sessionOptions } : {}),
          ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
        },
        {
          taskLine: `Current instruction: ${goalLabel}`,
          budget: {
            maxSteps: opts.maxSteps ?? reactorMaxStepsEnv() ?? 400,
            ...(tokenCap !== undefined ? { tokenCap } : {}),
            deadlineAt: ctx.startedAt + ctx.termination.timeoutMs,
            ...(deps.tier ? { tier: deps.tier } : {}),
          },
        },
      );
      if (r.ok) {
        return { nodeId: label, status: 'pass', reply: r.value.reply, tokens: r.value.tokens };
      }
      return { nodeId: label, status: 'failed', tokens: 0 };
    },
  };
}
