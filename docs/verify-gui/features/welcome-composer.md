# welcome-composer · 欢迎页 composer 草稿持久化与发送错误可见态

驱动器：`scripts/gui-verify/features/welcome-composer.mjs`（本文与其同源镜像）。

## 是什么

欢迎页 composer 的两条真实用户路径：goal 草稿经 `localStorage` 持久化（刷新回灌）+ 无 provider 场景的
发送错误可见态（错误路径本身是真实 UI 行为，不依赖真模型回复）。

## 如何到达（用户 POV）

1. 启动 GUI 无会话时恒落欢迎页（`.sx-welcome[aria-label="welcome"]`）；会话页经侧栏「new chat」回去。
2. 输入框 `textarea[aria-label="welcome goal"]` 敲 goal——变更即落档 `localStorage['sx-draft:welcome']`，
   刷新后挂载读回灌入输入框；发送成功才清档。
3. 点 `button.send[aria-label="send"]` 发送：草稿随会话创建接力成首条用户气泡。无 provider 时适配器在
   首次 think 即抛错——composer 级行内错误条（留在欢迎页）或会话级错误行（已进会话页）必见其一。

## 怎么驱动

```bash
node scripts/gui-verify.mjs drive welcome-composer
```

驱动步骤（镜像驱动器代码）：

1. 视口钉 1440×900。
2. 落欢迎页：`.sx-welcome` 判在场，不在则点 `new chat` 回去（可重入）。
3. 清草稿三键（`sx-draft:welcome` / `:refs` / `:entities`）+ reload（前次半程遗留归零）→ 等空 composer
   （15s）。
4. 输入 TEST 草稿（`HTMLTextAreaElement.prototype` 原型 setter + `input` 事件冒泡，回读断言 React 态接住）
   → 轮询断言 `sx-draft:welcome` 落档且与输入逐字节相等。
5. **reload → 轮询断言 textarea 值=刷新前输入（持久化回灌，本特性核心断言）**→ settlePaint（等 composer
   镶边选项条在场 + 双 rAF，防拍到启动中间帧）→ 截图 `draft-restored`。
6. 等发送钮可用（默认工作区锚回源是异步链，落位前 disabled）→ 点发送。
7. **双失败面轮询至其一显形（90s 富余；不等也不依赖模型回复）**：
   - composer 级：`.sx-welcome .proj-hint[role="alert"]` 非空（newSession 本身失败，留在欢迎页）；
   - 会话级：已进会话页（`.sx-welcome` 卸载）后 `.entry-error` 非空（建会话成功、首次 think 模型适配器
     抛 not-configured 错）。
   双面 90s 皆空 → throw。显形后错误文案上屏留证；副证据（软断言只记日志）：`.entry-user` 气泡含草稿
   前缀（goal 接力成功）→ 截图 `send-error`。

证据产物（`.audit/gui-verify/`）：`*-welcome-composer-draft-restored.png`（欢迎壳整帧 + composer 回灌
草稿）+ `-send-error.png`（用户气泡 + 错误行可见态）各一张；PASS 声明=`drive welcome-composer: PASS`。

## 陷阱（Gotchas）

- **本驱动器依赖 lib.mjs 的凭据 env 剥除**：隔离 HOME 钉扎令 settings providers 恒空后，`process.env`
  直兜底（`SUNSHINEX_API_KEY` 三槽 + `EMBEDDING_` 同族三槽 + `SUNSHINEX_BING_API_KEY` websearch 槽）是
  唯一凭据源——daemon 注入组剥七槽后，**导出真钥的 runner 上跑本驱动器仍走确定错误路径**（适配器报
  not configured，零真实网络调用、不花 token），哨兵实证在案。剥离在场的证据=daemon.log 首行隔离横幅的
  `credentialEnvSlots=stripped(7)`。
- **仓库项目层 settings 在场即拒起**：`<REPO>/.sunshinex/settings.json`（gitignored、可含真实 providers）
  经 cwd 装载链绕过家目录钉扎重新武装凭据——`up` 预检 fail-fast 拒起（移走或临时改名后重试）。本页与
  手册的「served providers 恒空 / 零真实 API 调用」保证均以此为前提。
- 错误文案断言只锚「非空」不锁语向：错误行文案带双语前缀（`错误: / Error: `）；本机实测文案=
  `SUNSHINEX_API_KEY is not configured`（模型面英文恒定）。
- 发送钮在默认工作区锚落位前 `disabled`——先轮询可用再点，否则点击无效。
- reload 期 `Runtime.evaluate` 暂态报错是正常态（导航中执行环境未就绪）——轮询吞掉继续，#root 回来即过。
- 截图前必须 settle：DOM 断言已过但合成器可能还在出上一帧，`captureScreenshot` 取最近呈现帧——
  `settlePaint`（选项条在场 + 双 rAF）后就近拍。
- 隔离会话 served providers 恒空是**设计态**而非故障：send-error 断言面依赖这一点（见隔离会话说明）；
  前提=仓库项目层 settings 不在场（在场则 `up` 预检拒起，见上方 Gotcha）。
