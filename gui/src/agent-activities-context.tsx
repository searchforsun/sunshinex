import { createContext, useContext } from 'react';
import type { AgentActivities } from './tabs/agent-activity';

/** 4A-5 子智能体活动上下文缺省空桶(无 Provider 的旧装配/测试桩=零活动,零害) */
const EMPTY_AGENT_ACTIVITIES: AgentActivities = {};

/**
 * 4A-5 子智能体活动 Context(G8d 聚合的第三条下发通道):agentActivities 自 TabServices 解耦——
 * App 壳以 Provider 下发 mergedAgentActivities,仅 'agent' 转录页签(AgentTabConnected)订阅。
 * 高频活动帧不经 services 引用整替下发(那会破 TabPaneSlot memo,全部页签体跟拍重渲染);
 * Context 订阅面把重渲染 blast radius 收口到订阅页签自身。
 */
export const AgentActivitiesContext = createContext<AgentActivities>(EMPTY_AGENT_ACTIVITIES);

export function useAgentActivities(): AgentActivities {
  return useContext(AgentActivitiesContext);
}
