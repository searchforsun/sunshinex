# sunx-fleet-groups · Sunx 舰队与群组

驱动器：无（门控 stub——消息流量依赖真模型，本页承载门控条件与人工准备路径）。

## 是什么

Sunx 编排会话域（`sessionKind='sunx'`，容器随语义键 `sunxDir` 独立持久化）：sunx 会话卡、群组房间折叠
（群存储+房间视图）、跨 Sunx 对等投递（`send_sunx_messages` / `list_sunx_peers` 两件，对方视角=用户
气泡、busy 排队）、boot 舰队活跃扫（容器全域 activate:false 后台开座）。

## 如何到达（用户 POV）

1. GUI 的 Sunx 域（`/sunx` 域路由）：新建 Sunx 会话 → sunx 会话页（face 档案表工具面）。
2. 群组页签：群房间列表与消息流；群消息 `msg_` 逐条折叠渲染。
3. 对等面：同群实例人读清单（`list_sunx_peers`）与跨实例投递回执（排队深度、实时旗阻断态）。

## 怎么驱动（门控说明与人工准备路径）

**状态：门控**——有意义的渲染需要消息流量，消息流量依赖真模型。

- **门控条件**：舰队/群组面的有意义渲染（消息流、对等投递回执、群房间折叠）需要 sunx 会话/群消息
  traffic = 真模型产出；跨 Sunx 对等投递还需 ≥2 实例互发。隔离域 `SUNSHINEX_SUNX_DIR`
  （`.audit/gui-verify/sunx`）恒空——boot 舰队扫只激活既有 journal，无数据=空态。
- **免模型可驱的子面**：建 sunx 会话本身免模型（GUI「新建 Sunx」链可驱）；空域 boot 扫=合法空态渲染。
- **人工准备路径**（两选一）：
  1. 真实域目视：既有 sunx 会话/群组的真实 `~/.sunshinex/sunx` 域（非隔离域）起 daemon 目视核对消息流
     与群组折叠；
  2. 预铸档注入：把 sunx journal 档预注入 `.audit/gui-verify/sunx` 再 `up`，验空态渲染与 boot 舰队扫
     激活行为（daemon.log 可查 boot 扫证据）。

## 陷阱（Gotchas）

- 隔离域恒空是设计态而非故障：`up` 后舰队空、群组空都合法——boot 扫空域不报错，验「空态」用隔离域，
  验「流量面」只能走真实域人工目视。
- 对等投递面有三道护栏（发送方限流、连环深度上限、实时旗阻断）——人工验对等时先读装配源
  `src/harness/tools/sunx-peer-tools.ts` 的护栏语义再构造流量，否则容易把护栏触发态误判为故障。
- 多实例对等需 ≥2 个 Sunx 进程互发，单实例只能验投递回执的排队元数据（条数/来源方），验不了内容送达。
