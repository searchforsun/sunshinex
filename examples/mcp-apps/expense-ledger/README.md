# expense-ledger：本地费用报销台账 MCP 服务（MCP Apps）

一个有真实业务含义的本地 MCP 服务：管理费用报销申请、审批流与审计记录，并通过 MCP Apps
提供的 HTML 看板在 Sunshinex 正文中直接交互。

## 业务场景

财务/行政/团队成员在 Sunshinex 中直接操作费用报销台账：

- 查看全部报销单、待审批、草稿、已通过、已驳回；
- 按分类、提交人、日期范围、关键字筛选；
- 新建报销单（保存草稿或直接提交审批）；
- 修改草稿金额/分类/日期/备注；
- 提交、审批通过、驳回（驳回必须填写原因）；
- 查看每一张单据的完整审计时间线。

模型通过 MCP tools 调用同一个服务；用户也可以直接在 HTML 看板里点击操作。看板内部所有按钮
最终都走 MCP `tools/call` 回到同一个服务端，不绕过 Sunshinex 的 MCP 安全链。

## 生产级设计

- **持久化**：SQLite（`node:sqlite`，WAL、外键、busy_timeout、事务），默认数据库
  `~/.sunshinex/mcp-data/expense-ledger.db`，可用 `EXPENSE_LEDGER_DB` 覆盖。
- **金额精确性**：所有金额以整数分为单位存储；对外接受 CNY 两位小数字符串；拒绝浮点
  `number`、负数、超过 2 位小数及超过 1,000,000.00 的金额。
- **状态机与审计**：`draft → submitted → approved` 或 `submitted → rejected`；驳回后可
  修改并重新提交（`rejected → submitted`）。每次创建/修改/提交/通过/驳回都在
  `expense_events` 表追加一条不可变审计记录。
- **严格输入校验**：每个工具拒绝未知字段、校验枚举/日期/长度/类型，错误以
  `{ isError: true }` 返回并带稳定错误码（`VALIDATION_ERROR` / `NOT_FOUND` /
  `INVALID_TRANSITION`）。
- **业务编号**：`EXP-YYYY-NNNN`，按年事务递增，不依赖随机 UUID。
- **查询安全**：全部查询使用参数化 SQL；排序字段走白名单；LIKE 通配符转义；分页上限
  100 条。
- **无外部依赖、无网络访问**：不引用 CDN/外部字体/外部图片；UI 所需资源全部内联。
- **HTML 沙箱**：资源通过 `resources/read` 返回 `text/html;profile=mcp-app`，声明
  `preferredSize` 与空 CSP 域名白名单；HTML 中不信任任何存储字段，全部输出做转义。
- **可测试性**：领域层与 MCP 传输分离；自动化测试覆盖 SQLite 持久化、状态机、校验、
  查询/汇总、MCP `tools/list` 的 `_meta.ui`、`resources/read`、工具调用与错误回退。

## 工具清单

| 工具 | 说明 | 只读 |
| --- | --- | --- |
| `expense_list` | 查询报销单并携带交互式看板 UI（`_meta.ui.resourceUri`） | 是 |
| `expense_get` | 获取单张报销单及审计时间线 | 是 |
| `expense_summary` | 按状态/分类汇总数量与金额 | 是 |
| `expense_create` | 新建报销单（草稿或直接提交） | 否 |
| `expense_update` | 修改草稿字段 | 否 |
| `expense_submit` | 提交草稿/驳回单重新审批 | 否 |
| `expense_approve` | 审批通过 | 否 |
| `expense_reject` | 审批驳回（原因必填） | 否 |

工具描述、错误消息为英文单语（进入模型上下文）；HTML 看板文案为中文（用户界面呈现）。

## 快速开始

### 1. 初始化示例数据（可选）

首次使用可以直接运行种子脚本，写入 8 条跨状态/分类的示例报销单；脚本幂等，已有数据时不覆盖：

```bash
node examples/mcp-apps/expense-ledger/seed-sample.mjs
```

指定数据库路径：

```bash
node examples/mcp-apps/expense-ledger/seed-sample.mjs --db D:/data/expense-ledger.db
```

### 2. 注册到 Sunshinex

在 `~/.sunshinex/mcp.json` 中加入（Windows 路径示例，按本机仓库位置调整）：

```json
{
  "mcpServers": {
    "expense-ledger": {
      "command": "D:\\MyWorkStation\\nodejs\\node.exe",
      "args": [
        "D:\\MyWorkStation\\Java\\program\\sunshinex\\examples\\mcp-apps\\expense-ledger\\server.mjs"
      ]
    }
  }
}
```

重启 Sunshinex 后，在设置 → MCP 应能看到 `expense-ledger` 连接正常，工具数 8。

### 3. 在对话中使用

- 「打开费用报销台账，展示当前报销单列表和汇总情况。」
- 「帮我审批 EXP-2027-0005 和 EXP-2027-0008 这两单待审批的报销单。」
- 「新建一笔差旅报销：上海客户现场差旅费 1860.50 元，提交人张伟，销售部，直接提交审批。」
- 「把状态为草稿的报销单金额改成 720 元并提交。」
- 「汇总本月软件订阅类费用，看看已通过和待审批各多少。」

`expense_list` 的调用结果会触发正文中的 MCP Apps 看板；看板内可筛选、搜索、翻页、新建/编辑
草稿、提交、审批通过/驳回并查看审计时间线。

## 目录结构

```text
server.mjs          # MCP stdio 服务：工具 schema、资源、错误边界
store.mjs           # SQLite 领域层：schema、校验、状态机、事务、查询、汇总
app-html.mjs        # MCP Apps HTML 看板（内联 CSS/JS，无外部资源）
seed-sample.mjs     # 幂等示例数据脚本
test/               # 领域层 + MCP stdio 集成测试
README.md
```

## 测试

```bash
node --test examples/mcp-apps/expense-ledger/test/expense-ledger.test.mjs
```

## 数据与限制

- 这是单机 stdio 服务：并发由 SQLite 事务与单进程串行请求保证；多人/远程部署需换用远程
  MCP 传输、鉴权与独立数据库服务。
- `actor` / `approver` / `submitter` 为业务姓名文本，不做身份认证；接入生产权限体系时应在
  宿主侧或服务侧追加认证与授权。
- `expense_create`、`expense_update` 的金额参数使用字符串（如 `"1280.50"`），避免浮点误差。
