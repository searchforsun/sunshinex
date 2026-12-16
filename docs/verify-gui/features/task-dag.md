# task-dag · 智能体团队编排图

驱动器：无（门控 stub——板数据依赖真模型，本页承载门控条件与人工准备路径）。

## 是什么

智能体团队的编排图视图（`gui/src/tabs/TaskDag.tsx`，@xyflow/react + @dagrejs/dagre）：agentTeams 板任务
的 DAG 拓扑渲染——节点=板任务（`task_` id），边=任务依赖，布局经 dagre 自动排布。

## 如何到达（用户 POV）

1. GUI 团队页签（`agentTeams` 门禁开启时显示；关则不注入且隐页签）。
2. 进入有板数据的团队 → 切编排图视图，板任务与依赖关系成 DAG 图。

## 怎么驱动（门控说明与人工准备路径）

**状态：门控**——headless 驱动造不出有意义的板数据。

- **门控条件**：DAG 消费 agentTeams 板态（`src/taskboard/` 域模型），板任务由八件套工具（`create_agent_team`
  / `create_agent_team_task` 等）产生，真实板数据只能经真模型跑团队任务产出（花真金 token）。
- **人工准备路径**：真模型跑一次 `create_agent_team` / `create_agent_team_task` 链留下板态数据域 →
  以该数据域起 daemon（常规 `pnpm cli serve` 指向真实域，或把板态档预注入 `.audit/gui-verify/data` 隔离域
  再 `up`）→ 目视/手动截图核对 DAG 渲染。
- **归属**：交互逻辑（节点渲染/点击/布局）已有 jsdom e2e 覆盖（`gui/src/tabs/TaskDag.test.tsx` 测试族）——
  GUI 手动门只补「真板数据渲染」证据，jsdom 已覆盖面不重复驱动。

## 陷阱（Gotchas）

- 门控本质是数据面而非 UI 面：gui-verify 的「无模型错误路径」在此无用——板数据不会因错误路径产生，
  空板团队的 DAG 是空态合法渲染，验不出拓扑逻辑。
- 拓扑复杂度与 token 花费正相关：人工验最小板态即可——单团队 2-3 任务 1-2 条依赖足以核对布局与边
  渲染，无需大规模板态。
- `agentTeams` 门禁关闭时团队页签整体隐没——先确认门禁开再找落点。
