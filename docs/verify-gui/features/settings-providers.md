# settings-providers · 设置·供应商面板 CRUD

驱动器：`scripts/gui-verify/features/settings-providers.mjs`（本文与其同源镜像）。

## 是什么

设置壳「模型与提供方」面板：provider 条目的新增 / 保存 / 编辑 / 删除全生命周期 CRUD 与空表单校验态——
GUI 侧对 providers 全局 settings 的读写面。

## 如何到达（用户 POV）

1. 侧栏底栏齿轮钮（`aria-label="open settings"`）打开设置壳。
2. 左侧导航点「Models & providers / 模型与提供方」页签，右侧落供应商面板（`section.sx-providers`）。
3. 工具栏「新增提供方」胶囊钮弹出编辑弹窗（Name / Base URL / API key 三字段 + 保存钮）。
4. 保存后条目成行卡：标题=名称、副标题=Base URL、操作簇=删除·测试·编辑·开关。
5. 删除为两段式原地确认：首击武装（按钮换确认段），再击确认才删。

## 怎么驱动

```bash
node scripts/gui-verify.mjs drive settings-providers
```

驱动步骤（镜像驱动器代码）：

1. 视口钉 1440×900（宽布局常量——窄窗进抽屉侧栏/导航收图标态，锚点面分叉）。
2. 幂等开设置：`ul.sx-settings-nav` 判壳在场（在场跳过入口点击），否则点 `open settings` 等壳导航（8s）。
3. 切页签：导航项文本精确匹配（en/zh 双语）→ 等 `section.sx-providers` → 截图 `pane`。
4. 残留清理（可重入）：循环找 `/^TEST-provider-1/` 行，按真实两段式删除路径清掉，本跑从空态开始。
5. 校验态：点新增钮 → 等弹窗 → **空表单直接点保存** → 弹窗内校验错误条在场（`.sx-error-banner`，弹窗
   不关）→ 截图 `validation`。
6. 新增：三输入受控件填值（Name=`TEST-provider-1`、Base URL=`https://TEST.example.invalid`、
   API key=`TEST-key`）→ 保存 → 弹窗关 → 行在断言 + 行副标题===Base URL → 面板无错误条 → 截图 `added`。
7. 编辑：点 `Edit TEST-provider-1` → 弹窗内 Name 改 `TEST-provider-1-renamed` → 保存 → 旧名行灭 +
   新名行在 → 无错误条 → 截图 `edited`。
8. 删除：点删除钮 → 等武装段 `button.sx-del-confirm` 出现 → 再击确认 → 行灭回空态 → 无错误条 →
   截图 `deleted`。

证据产物（`.audit/gui-verify/`）：`*-settings-providers-pane.png` / `-validation.png` / `-added.png` /
`-edited.png` / `-deleted.png` 五态各一张；PASS 声明=`drive settings-providers: PASS` 输出行 + 五图在档。

## 陷阱（Gotchas）

- **双语锚是必要条件**：headless 首访无 localStorage，GUI 语言随浏览器 `navigator.language`（中文环境实测
  渲染中文）——文案锚 en/zh 双语并匹配（精确等值），删掉任一语向候选在另一语言环境即挂。
- **两段式删除不可同拍双击**：首击武装段是 React 重渲染产物——同拍双击两段都读旧闭包 `armed=false`，
  必须等 `sx-del-confirm` class 出现再击第二段。
- **受控输入必须走 native setter**：`HTMLInputElement.prototype` 的 value setter + `input` 事件冒泡，
  并回读断言 + 轮询确认 React 态接住（直接改 `el.value` 会被下一次重渲染弹回）。
- **aria-label 前缀撞名**：匹配恒精确等值（`Delete TEST-provider-1` ≠ `Delete TEST-provider-1-renamed`），
  改名场景全靠这一点不误击。
- 写路径全落钉扎域：验证会话的 providers 写进 `.audit/gui-verify/home/.sunshinex/settings.json`，真实
  `~/.sunshinex/settings.json` 零触碰（隔离横幅可回查）；隔离域 served providers 缺省恒空表，本驱动器的
  TEST 条目跑完即被删除步清掉。
- 错误条断言分域：弹窗内 `.sx-error-banner` =校验态（步骤 5 的**正面**断言）；`section.sx-providers` 内
  =loadError/actionError（各步的**反面**断言，恒不在场）。
