import { createContext, useContext } from 'react';
import type { AgentActivities } from './tabs/agent-activity';

/** 4A-5 子智能体活动上下文缺省空桶(无 Provider 的旧装配/测试桩=零活动,零害) */
const EMPTY_AGENT_ACTIVITIES: AgentActivities = {};

/**
 * 4A-5 子智能体活动 Context(G8d 聚合的第三条下发通道):agentActivities 自 TabServices 解耦——
 * App 壳以 Provider 下发 mergedAgentActivities,仅 'agent' 转录页签(AgentTabConnected)订阅。
 * 背景:子智能体帧经 100ms 折叠后仍高频整替 merged 桶,旧实现挂在 TabServices 里=每个活动帧
 * 整替 services 引用,TabPaneSlot memo 比较必然失效,全部页签体跟拍重渲染;Context 下发后
 * 重渲染 blast radius 收口到订阅页签自身。
 */
export const AgentActivitiesContext = createContext<AgentActivities>(EMPTY_AGENT_ACTIVITIES);

export function useAgentActivities(): AgentActivities {
  return useContext(AgentActivitiesContext);
}
