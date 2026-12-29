import { defineMessages } from '../define';

/**
 * graph 引擎回执域（P4c 批G）：src/graph/engine.ts collect() 汇总 reply 与 src/graph/nodes.ts
 * gate 节点终态 reply、src/graph/templates.ts 交付确认 gate 标签。B3 双语钉面（receipts.i18n.test）
 * 裁定的「写死字面量、零写链、只上屏」死用户显示——生产消费面=离线引擎测试面/selfcheck 冒烟。
 * gate 三动词归 graph.gate.*（非 approval.* 复用）：值与审批卡动词族不同文（值逐字红线），
 * 语境是 gate 节点终态回执而非审批卡按钮。
 */
export const graphMessages = defineMessages({
  'graph.collect.allCompleted': {
    params: {},
    surface: 'notice',
    context: 'Graph done terminal reply when every node passed',
  },
  'graph.collect.awaitingApproval': {
    params: { gates: 'string' },
    surface: 'notice',
    context: 'Graph paused terminal reply while gate nodes await human approval; gates is the comma-joined pending gate node ids',
  },
  'graph.collect.failedNodes': {
    params: { nodes: 'string' },
    surface: 'error',
    context: 'Graph failed terminal reply; nodes is the comma-joined failed node ids',
  },
  'graph.gate.approved': {
    params: { label: 'string' },
    surface: 'notice',
    context: 'Gate node pass reply after approval; label is the gate prompt text',
  },
  'graph.gate.deliveryPrompt': {
    params: {},
    surface: 'label',
    context: 'Software pipeline delivery-gate prompt label shown to the human approver',
  },
  'graph.gate.rejected': {
    params: { label: 'string' },
    surface: 'error',
    context: 'Gate node failed reply after rejection; label is the gate prompt text',
  },
  'graph.gate.waitingApproval': {
    params: { label: 'string' },
    surface: 'notice',
    context: 'Gate node paused reply while awaiting approval; label is the gate prompt text',
  },
});
