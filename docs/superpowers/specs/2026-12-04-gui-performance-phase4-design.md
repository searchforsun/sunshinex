# GUI 与全链路性能优化四期工程设计（流式热路径 / 长会话增量 / 后台隔离与内存治理）

- 日期：2026-12-04
- 状态：设计已确认（brainstorming 产出，用户裁定全量优化写入单份总 spec，按 Phase 4A → 4B → 4C 分期独立实施与验收）
- 范围：`gui/`（全局观测器、Markdown 流式切分与渲染、Chat/MessageList 派生与 memo、右栏服务解耦、WebTabPool/缓存治理、性能探针）+ `src/session/`（内核快速路径、journal 异步批量落盘与异步扫盘）+ `src/serve/`（路径索引异步化、环窗 $O(1)$ 化、WS 合帧合并与活跃会话过滤、可选事件循环探针）
- 前置关系：
  - 一期（`2026-10-24-gui-performance-optimization-design.md`）：daemon 30ms 合帧、映射缓存、组级 memo、App 帧隔离。
  - 二期+三期（`2026-10-26-gui-performance-phase2-3-design.md`）：registry 分包懒加载、Freeze keep-alive、首屏尾窗 200 + 后台自动分段补全、chatMem LRU-4 + 60min TTL。
  - 本期（四期）：围绕「空载/窄窗掉帧、流式输出卡顿、千轮长会话线性变慢、后台任务拖垮全局」四类实测症状，分三波彻底治理。
- 关键裁定（2026-12-04 用户确认）：
  1. **落盘契约不变（Phase 4A–4C）**：`SessionJournal.log` 先改为内存缓冲 + 异步批量写，`.jsonl` 逐 token shadow 行内容与 TUI/GUI 回放契约保持零变更；内容瘦身列为触发式升级门 M1。
  2. **daemon 保留在 Electron 主进程**：把已知主进程阻塞源（journal 写盘、`walkTreeBounded`、`listSessions`、重型 `nudgeEcho`）异步化/轻量化；迁入 Electron `utilityProcess` 列为触发式升级门 M2。
  3. **视觉与内置浏览器红线**：保留 `shell/src/main.ts` 的 `disable-gpu-rasterization`（保低 DPR 超椭圆抗锯齿）；`WebTabPool` 加 LRU 上限（默认 6）并豁免活跃及 CDP/agent 操作中的 guest；超过 300 行的代码块默认折叠支持一键展开；所有 Phase 4A–4B 改动严格保持现有界面表现与交互逻辑不变。

---

## 1. 背景与实测根因

在一/二/三期落地后，`MessageList` 已具备分块虚拟窗口（overscan 900px + 滞回切片 + 高度缓存）、`WeakMap` 视图缓存与输入隔离，但代码级审计定位出四条仍在持续造成卡顿的真实链路：

### 1.1 全局底噪：60fps 强制重排死循环
- `gui/src/main.tsx:184-258` 在 `document.body` 上挂了 3 个全树 `MutationObserver`：弹层钳位 `mo`（无防抖全量 `querySelectorAll`）、面板观测 `mo2`（无防抖全量 `querySelectorAll`）、以及 `pills-tight` 自适应 `mo`（含 `characterData: true`）。
- 当 `.sx-composer-foot` 处于 `pills-tight` 折叠态且展开仍溢出时，`expandedOverflows()`（`main.tsx:212-221`）执行 `cloneNode` → `appendChild` → 读 `clone.scrollWidth`（强制同步重排）→ `clone.remove()`，且未更新 `lastToggle`。该 DOM 增删立即再次触发上述 3 个 `MutationObserver` → 预约下一帧 rAF，形成**永久 60fps 克隆 + 重排 + 全文档遍历死循环**；流式输出时 `characterData` 进一步放大该开销。

### 1.2 流式输出：节流死代码 + $O(B \cdot n)$ 扫描 + 3 处 Memo 击穿
- **节流恒假死代码**：`gui/src/pages/chat/EntryViews.tsx:776, 784` 定义 `mermaidDraft = streaming && hasUnclosedFence(tailMd)`，随后 `fenceDraft = streaming && hasUnclosedFence(tailMd) && !mermaidDraft`（逻辑恒等 `A && !A === false`），导致代码围栏的 120ms 节流从未生效，每个 32ms 批次都在全量重解析 Markdown 与 `hljs` 语法高亮。
- **$O(B \cdot n)$ 切分与 $O(n^2)$ 长尾解析**：`gui/src/pages/chat/stream-md.ts:10-43` 对每个 `\n\n` 回溯并调用 `hasUnclosedFence(head)`（整段 `split('\n')` + 逐行正则），长未闭合代码围栏内含 $B$ 个空行时每批扫描 $B$ 遍全文；长无空行表格/列表则每 32ms 走完整 unified + KaTeX 管线。
- **3 处 `React.memo` 击穿**：
  1. `gui/src/pages/chat/chat-transcript.tsx:103-106` 内联箭头 `onOpenTodos` 击穿视口内全部 `ToolEntryView`；
  2. `gui/src/pages/chat/MessageList.tsx:549-559, 1108` 的 `liveRunSegs` 每批返回新 `Set` 并进入 `renderUnit` 依赖，击穿视口内全部 `UnitView`；
  3. `gui/src/pages/Chat.tsx:643-654, 663` 的 `turnLatestByPath` Context 每批换新 `Map`，击穿全部 `RunChangesBar`（且 `gui/src/pages/chat/RunFooter.tsx:85, 94` 在条件 `return null` 后调用 `useTurnLatest()`，违反 React Hooks 规则）。

### 1.3 大量轮次（长会话）：服务端每 token $O(N)$ 空转 + 前端十余遍 $O(N)$ 全扫
- **服务端内核每 token 重建全表 Map 却零输出**：主链每个 `token`/`reasoning`（未合批，30–60 次/秒）经 `src/session/entry.ts:392-415` 做 `findIndex` + `replaceAt` 全数组拷贝；随后 `src/session/kernel.ts:119-137` 因 `prev.entries !== this.state.entries` 执行 `new Map(prev.entries.map((x) => [x.seq, x]))` 并全表遍历，最终因 `openSeg` 尚未闭合而发出 0 个事件。
- **前端每 32ms 执行十余遍全量扫描**：`chat-reducer.ts` 逐事件调用 `applyEvent`（$k \times O(N)$）+ 视图重映射双数组分配 + `mergeSplitThinking`；`Chat.tsx` / `use-chat-dyn-blocks.ts` 每批重算 `turnLatestByPath`/`entryTexts`/`commandRunning`/`hasRunChanges`/`runFooterMapOfStable`/`[...entries].reverse().find(...)`；`MessageList.tsx` 重算 `dayGroups`/`units`/`unitIndexByKey`/`unitIndexOfEntry`/`userUnitIdx`/`liveRunUnitKeys`/`liveRunSegs`/`prefixOffsets`；`ChatRail` 未 memo 每批重建全部刻度按钮。

### 1.4 后台任务与长时驻留：主进程同步 I/O + 10Hz 拖累右栏 + 内存无界
- **Electron 主进程同步写盘风暴**：daemon 运行于 Electron 主进程（`shell/src/daemon.ts:20-27`）。子智能体每个 `token`/`reasoning` 均携带 `payload.subagent`，命中 `isShadowEvent`（`src/session/kernel.ts:8-14, 83-85`），直接走 `kernelEventRows` → `j.log(row)` → `fs.appendFileSync`（`src/session/journal.ts:1150-1154`）。3 个并发子智能体即造成 ~120 次/秒主进程同步磁盘写，直接阻塞窗口拖拽（10ms `setInterval`）、IPC 与 WS 推帧。
- **其余主进程同步阻塞源**：`src/serve/file-handlers.ts:65, 90-105` 的 `walkTreeBounded` 全同步 BFS `readdirSync` + `execFileSync('git', ['check-ignore', '--stdin'])`；`src/session/journal.ts:702-739` 的 `listSessions` 同步扫盘；`use-live-changes.ts` 每 10s 触发大仓 689–745ms 的 `/changes`；`nudgeEcho`（900ms）无条件拉取 `tail=2000` 全量快照。
- **10Hz 刷新全右栏 + 子智能体误刷侧栏**：`agentActivitiesBySession` 挂在 `App` 顶层，100ms 刷新驱动 `use-app-services.ts:124-153` 重建 `services`，拖累 `app-shell-panes.tsx` 所有已挂载右栏页签 10Hz 重渲；`use-connection-wiring.ts:132` 的 `setRecentVersion` 位于 `subFrame` 过滤之前，子智能体每次起止均触发侧栏 GET 瀑布与 daemon 扫盘。
- **WS 全会话广播与无界内存**：`daemon-ws.ts` 向所有客户端广播全部会话的逐 token 帧并在重连时回放 $N_{\text{sessions}} \times 512$ 帧；群聊页双 1.5s 轮询每轮全量 `JSON.stringify(detail)`；`WebTabPool` 跨会话无限保留离屏 `<webview>`（且关闭后台节流）；`images-cache.ts` 无容量帽；`mdHastCache`/`hlCache`/`svgCache` 满额整表清空；超长代码块无折叠限制。

---

## 2. 总体目标、量化门禁与红线

### 2.1 量化验收目标

| 场景 | 现状基线 | 验收目标（对应阶段收口后） | 所属阶段 |
|---|---|---|---|
| 空载 / 窄窗（开右栏） | 60fps `pills-tight` 克隆重排 + MO 风暴 | 静止期零 `MutationObserver` 回调、零 longtask（>50ms） | Phase 4A |
| 流式输出（长代码/长表格） | 围栏节流死代码 + $O(B \cdot n)$ 切分 + 3 处 memo 击穿 | 长代码块/表格节流生效（120ms）；单批流式不重渲视口内历史 `ToolEntryView`/`UnitView`/`RunChangesBar`；200KB 未闭合围栏切分线性完成 | Phase 4A |
| 多后台任务并行（3 子智能体） | 主进程 ~120 次/秒同步写盘 + 10Hz 全右栏重渲 + 侧栏 GET 瀑布 | 同步 `appendFileSync` 降为 0（运行中全异步批量写）；非 Agent 页签 0 次被动重渲；子智能体起止 0 次递增 `recentVersion` | Phase 4A |
| 长会话（1500+ 条目 / 100+ 轮） | 服务端每 token $O(N)$ Map + 前端每批 ~15 遍 $O(N)$ 扫 | 服务端增量 token 归约 $O(1)$（零 Map 重建）；前端非流式派生在增量 token 期 0 次全量重建 | Phase 4A + 4B |
| 大仓交互 + 多会话 WS | 同步 BFS/git 阻塞数百 ms；WS 全会话逐 token 广播 | `walkTreeBounded`/`listSessions` 全异步零主线程同步阻塞；WS 同批连续 delta 合并；非 focus 会话不推逐 token 帧 | Phase 4B |
| 长时驻留与极端单块 DOM | `WebTabPool`/`images-cache` 无界；5000 行代码一次性挂载数万节点 | `WebTabPool` ≤ 6 活跃 guest；`images-cache` ≤ 80 张且 ≤ 24MB；解析缓存真 LRU；>300 行代码块默认折叠（80 行预览） | Phase 4C |

### 2.2 红线（所有阶段严格遵守）
1. **一/二/三期成果零回归**：虚拟窗口、overscan 滞回、贴底锚定、分包懒加载与 Freeze 保活、首屏尾窗 200 + 后台自动补全、chatMem LRU-4 + 60min TTL 均不得退化。
2. **数据与持久化契约零破坏**：`.jsonl` 行格式、逐 token shadow 行内容、`.transcript.md` 镜像内容、模型上下文恢复、TUI/GUI 回放语义完全一致；关键边界（user 提交、run 结束、seal、truncate、进程退出）确保落盘不丢。
3. **视觉与内置浏览器红线**：保留 `shell/src/main.ts:30` 的 `disable-gpu-rasterization`；`WebTabPool` 严禁驱逐当前活跃页签或正在被 agent/CDP 操作中的 guest；Phase 4A–4B 不改变任何现有视觉样式与业务交互。
4. **全量验证门禁**：每个阶段合入前均须通过 `pnpm test`、`pnpm --dir gui run test`、前后端 typecheck 以及该阶段新增的复杂度/调用计数型性能回归单测（不依赖脆弱墙钟断言）。

---

## 3. Phase 4A 详细设计（止血快赢：6 大高频热路径）

Phase 4A 零协议变更、零落盘格式变更，6 个子单元边界清晰，可按顺序独立合入并验证。

### 3.1 4A-1：斩断 `gui/src/main.tsx` 60fps `pills-tight` 死循环与全局 MO 风暴
- **目标文件**：`gui/src/main.tsx`（抽离可单测的 `gui/src/pills-tight.ts` 与 `gui/src/pop-clamp.ts` 模块供 `main.tsx` 装配）
- **设计**：
  1. **收窄 `pills-tight` 观测域**：移除对 `document.body` 的 `characterData: true` 监听。对每个 `.sx-composer-foot` 仅挂接自身 `ResizeObserver` 与局部子树的 `MutationObserver`（监听模型名/语言等子节点变化，不包含对话转录区）。
  2. **防回环锁与溢出宽度缓存**：为每个 foot 维护 `{ lastOverflowWidth: number; probeLocked: boolean; lastToggle: number }`。
     - 调用 `expandedOverflows(el)` 前置 `probeLocked = true` 并断开自身局部 MO，移除克隆节点后于微任务边界恢复；
     - 若测得展开态仍溢出，将 `lastOverflowWidth = el.clientWidth` 且更新 `lastToggle = Date.now()`。此后只要 `el.clientWidth <= lastOverflowWidth` 且 foot 子节点未变化，直接跳过克隆测宽；当 foot 变宽（`clientWidth > lastOverflowWidth`）或子节点文本变更时才清空 `lastOverflowWidth` 重新判定。
  3. **精准过滤 `mo` / `mo2`**：弹层钳位 `mo` 与主面板 `mo2` 不再在每次回调无条件执行全局 `querySelectorAll`。回调内先遍历 `MutationRecord.addedNodes`（仅元素节点），确认包含匹配 `.sx-menu-pop, .pill-pop, .proj-pop`（或 `.sx-main, .sx-sidebar`）的节点或其容器后，经单一 rAF 合并再执行 `clampPop` / `ro.observe`。流式正文字符更新期间两观测器回调均零开销早退。
- **边界与错误处理**：元素从 DOM 卸载时依赖 `WeakMap` 自动释放状态，`ResizeObserver` 同步 `unobserve` 防泄漏。
- **单元测试**：jsdom 下模拟窄宽折叠态 foot，触发 50 次外部正文文本/节点变更，断言 `expandedOverflows` 执行次数 ≤ 1、零自我递归触发；再模拟容器拉宽与子文本变更，断言正确摘除 `pills-tight`。

### 3.2 4A-2：修复 `EntryViews.tsx` 节流死代码 + `stream-md.ts` 线性化切分
- **目标文件**：`gui/src/pages/chat/stream-md.ts`、`gui/src/pages/chat/EntryViews.tsx`
- **设计**：
  1. **单遍正向状态机切分（$O(n)$）**：重写 `streamMdCut(md)`，单次按 `\n` 游标扫描全串（避免 `md.split('\n')` 分配大数组，直接用 `indexOf('\n', pos)` 逐行推进），同步维护 `{ inFence, fenceChar, fenceLen, fenceLang }`。每当在 `!inFence` 状态下遇到空行边界（连续两个 `\n`），记录该位置为 `lastSafeCut`。扫描结束直接以 `lastSafeCut` 切片，时间复杂度严格 $O(n)$、空间零多余行数组。
  2. **准确区分围栏语言**：导出 `unclosedFenceLang(md): string | null`（复用同一围栏状态机；闭合返回 `null`，未闭合返回去空白后的首词小写语言名，如 `'mermaid'`、`'typescript'` 或 `''`）。`hasUnclosedFence(md)` 实现为 `unclosedFenceLang(md) !== null`。
  3. **修复 `EntryViews.tsx:776-785` 死代码并覆盖长尾块**：
     - `const openLang = streaming ? unclosedFenceLang(tailMd) : null;`
     - `const mermaidDraft = openLang === 'mermaid';`
     - `const longTailDraft = streaming && !mermaidDraft && (openLang !== null || tailMd.length >= STREAM_LONG_TAIL_CHARS);`（`STREAM_LONG_TAIL_CHARS = 2048`）
     - `const tailShown = useThrottledValue(tailMd, longTailDraft ? STREAM_FENCE_TAIL_MS : 0);`
     - 当围栏闭合且尾段短于阈值、或 `streaming` 变为 `false` 时，节流时间立即切回 `0`，`tailShown` 同步追平，不丢失尾字。
- **单元测试**：覆盖普通代码块（`longTailDraft=true` 且 `mermaidDraft=false`）、mermaid 围栏（`mermaidDraft=true`）、≥2048 字符无空行表格/列表（触发 120ms 节流）、闭合瞬间零延迟追平、以及 200KB 含 500 空行未闭合围栏的切分正确性与单次线性扫描。

### 3.3 4A-3：`SessionKernel` 增量快速路径 + 前端合批预合并连续 delta
- **目标文件**：`src/session/entry.ts`、`src/session/kernel.ts`、`gui/src/pages/chat/use-session-events.ts`
- **设计**：
  1. **`entry.ts` 尾部 $O(1)$ 快查**：在 `applyEvent` 的 `token` 与 `reasoning` 分支（`src/session/entry.ts:392-415`），定位 `state.openSeg` 时先检查末尾元素 `entries[entries.length - 1]?.seq === state.openSeg`，命中即 $O(1)$ 返回索引；仅未命中时倒序查找。
  2. **`kernel.ts` 增量早退路径**：在 `SessionKernel.pump(e)`（`src/session/kernel.ts:119` 前），若 `e.type === 'token' || e.type === 'reasoning'` 且 `prev.openSeg >= 0 && prev.openSeg === this.state.openSeg && prev.entries.length === this.state.entries.length`（说明既未开新段也未闭旧段、仅向既有开启段追加文本），直接 `return`，完全跳过 `new Map(prev.entries.map(...))` 与全量 `for` 差分循环。
  3. **前端流式合批先拼接连续同类 delta**：在 `gui/src/pages/chat/use-session-events.ts` 的 32ms 流式 flush 消费 `queue` 前，新增纯函数 `coalesceStreamBatch(batch)`：线性扫描批内事件，将相邻且同为 `token`（或同为 `reasoning`）且均无 `payload.subagent` 的帧合并为单条事件（拼接 `text`，取末帧 `ts` 与 `seq`），再喂给 `chat-reducer`，把每批 $k$ 次 `applyEvent` 压成 1 次。
- **单元测试**：
  - 后端单测：2000 条目会话连续泵入 100 个 `token` 与 `reasoning`，断言 `onKernelEvent` 产出序列与原实现完全等价、开启段/闭合段/工具段事件零遗漏；
  - 前端单测：`coalesceStreamBatch` 混合 `token`/`reasoning`/`tool-call`/`subagent` 帧时，仅合并相邻同类主链文本帧，不打乱事件顺序，归约后最终 `ChatState` 与逐帧归约逐字段一致。

### 3.4 4A-4：`SessionJournal` 有界缓冲异步批量落盘（契约零变更）
- **目标文件**：`src/session/journal.ts`、`src/serve/session.ts`、`src/serve/daemon.ts`
- **设计**：
  1. **双缓冲异步批量写**：`SessionJournal` 内部维护两段字符串缓冲 `jsonlBuf: string[]`（记录字节估算 `jsonlBytes`）与 `mirrorBuf: string[]`。`log(event)` 将序列化行推入缓冲，立即返回不阻塞主线程；随后调度单一 40ms 定时器（`FLUSH_INTERVAL_MS = 40`），若 `jsonlBytes >= 65536`（64KB）则取消定时器立即触发异步冲刷。
  2. **严格串行保序写链**：所有异步写共用单条 `writeChain: Promise<void>`，每次冲刷时先原子切出当前缓冲（`const chunk = this.jsonlBuf.join(''); this.jsonlBuf = []; this.jsonlBytes = 0;`），再在 `writeChain` 尾部执行 `fs.promises.appendFile(filePath, chunk, 'utf8')`。同一文件绝不发生并发乱序写。
  3. **关键边界强制刷盘（防丢失）**：
     - 暴露 `flush(): Promise<void>`（等待当前缓冲与在途 `writeChain` 全部落盘）与 `flushSync(): void`（取消定时器，同步 `fs.appendFileSync` 刷出全部未落盘缓冲）。
     - 触发策略：`seg-close` 随 40ms 批量周期落盘；在 `user` 事件、`seal` 快照、`truncate` 截断、以及 `SessionRuntime` run 收尾（`done`/`error`）时触发立即 `flush()`；`daemon.close()` 与进程退出钩子（`before-quit`）调用 `flushSync()` 兜底。
     - `startId()` 建档建目录仍走同步，保证首行 header 在任何异步 append 之前已落盘；`read`/`replay` 读盘前若存在未落盘缓冲先 `flushSync()` 保证读写一致性。
  4. **错误处理**：若某次 `fs.promises.appendFile` 失败，将失败 `chunk` 重新插回缓冲头部（设置最大重试/防无限膨胀上限 8MB，超限记录错误并丢弃最旧防 OOM），在下一冲刷周期重试，不阻断运行面。
- **单元测试**：高频连写 200 条子智能体 `token` 事件，断言运行期间 0 次 `appendFileSync`、`appendFile` 调用次数远小于 200 且最终 `.jsonl` 逐行内容与旧版字节完全一致；验证 `flush()`/`flushSync()`、写后立刻读回一致性、以及单次写失败重试恢复。

### 3.5 4A-5：隔离后台子智能体刷新面（侧栏 GET 瀑布 + 右栏 10Hz 重渲染）
- **目标文件**：`gui/src/use-connection-wiring.ts`、`gui/src/use-app-services.ts`、`gui/src/app-shell-panes.tsx`、`gui/src/tabs/`（消费 `agentActivities` 的页签）
- **设计**：
  1. **`recentVersion` 仅认主链帧**：`gui/src/use-connection-wiring.ts:132` 移至第 138 行 `const subFrame = typeof e.payload?.subagent === 'string'` 之后，改为 `if ((e.type === 'model-start' || e.type === 'done') && !subFrame) setRecentVersion((v) => v + 1)`，彻底消除子智能体起止引发的侧栏 `recentSessions`/`workspaces`/`sessionsOf` GET 瀑布与 daemon 扫盘。
  2. **从 `TabServices` 剥离 `agentActivities`**：
     - 新增独立上下文 `AgentActivitiesContext`（提供当前打开会话合并 side 后的 `agentActivities` 映射），由 `App` 层单独包裹右栏区域；
     - `use-app-services.ts` 的 `services` `useMemo` 移除 `agentActivitiesBySession` 依赖，不再每 100ms 重建整包 `services`（同时避免每 100ms 重复执行 `mergeTodoBatches`）；
     - 仅真正展示子智能体活动流的页签组件（如 `AgentsTab`、及需要时 `TaskBoardTab` 内局部子组件）通过 `useAgentActivities()` 消费该 Context；
     - 在 `app-shell-panes.tsx` 中将每个右栏页签渲染单元抽为 `React.memo` 包装组件 `TabPaneSlot`，按 `(tab, active, services, sessionProps)` 比较——后台子智能体以 10Hz 持续推送时，Diff/Files/Terminal/Directory/Memory 等无关页签保持 **0 次被动重渲染**。
- **单元测试**：
  - 连接层单测：派发带 `payload.subagent` 的 `model-start`/`done`，断言 `recentVersion` 不递增；主链 `model-start`/`done` 正常递增；
  - 右栏隔离单测：挂载 Mock DiffTab + AgentsTab，连续推送 20 批 subagent 帧，断言 DiffTab 渲染计数保持 1（仅首挂），AgentsTab 正常更新。

### 3.6 4A-6：修复 Chat 内部 3 处 `React.memo` 击穿与 Hooks 顺序违规
- **目标文件**：`gui/src/pages/chat/chat-transcript.tsx`、`gui/src/pages/chat/MessageList.tsx`、`gui/src/pages/Chat.tsx`、`gui/src/pages/chat/RunFooter.tsx`
- **设计**：
  1. **`onOpenTodos` 与 `callIdOf` 稳定化（`chat-transcript.tsx`）**：`callIdOf` 提升为模块级纯函数（无闭包依赖）；`onOpenTodos` 通过 `useRef` 持有最新 `onOpenTab`/`onTodoLocate` 并用空依赖 `useCallback` 暴露恒定引用，恢复全部已挂载 `ToolEntryView` 的 `React.memo` 命中。
  2. **`liveRunSegs` 稳定化（`MessageList.tsx`）**：新增模块级 `const EMPTY_STRING_SET: ReadonlySet<string> = new Set()`。当 `liveRunKey === undefined || !liveRunFolded` 时直接返回 `EMPTY_STRING_SET`；同时使用 `liveRunSegsRef` 供 `renderUnit` 在渲染时读取，仅当 `liveRunFolded` 或集合内容真正变化（通过内容浅等保留旧引用）时才更新依赖，消除流式每批对全部 `UnitView` 的击穿。
  3. **`turnLatestByPath` 冻结 + `RunFooter` Hooks 修正（`Chat.tsx`、`RunFooter.tsx`）**：
     - `Chat.tsx:643-654` 的 `turnLatestByPath` 改用 `entriesRef` 读取，依赖收窄为 `[chat.structureVersion, chat.seedGen, chat.running]`（文件改动 `turn` 仅在工具/轮次结构变动或轮结束时变化，普通 token 追加不重建 Map）；
     - 将 `RunFooter.tsx:94` 的 `const latestByPath = useTurnLatest()` 移到第 85 行条件 `return null` 之前，符合 React Hooks 无条件调用规范。
- **单元测试**：构建含 10 条历史工具行 + 2 条历史 `RunChangesBar` + 1 条流式正文的转录测试，连续推进 10 批 `token` 更新，断言历史 `ToolEntryView`、`UnitView`、`RunChangesBar` 渲染次数均保持不变，且 `RunFooter` 在整轮已撤销切换时不触发 React Hooks 告警。

---

## 4. Phase 4B 详细设计（长会话增量投影 + daemon 阻塞源异步化 + WS 协议瘦身）

Phase 4B 在 4A 止血基础上，解决 1500+ 条目长会话的线性退化、daemon 同步重活对 Electron 主进程的抢占、以及多会话 WS 流量洪泛。所有改动对用户表现形式与交互逻辑零破坏。

### 4.1 4B-1：长会话前端非流式 $O(N)$ 派生冻结与增量更新
- **目标文件**：`gui/src/chat-reducer.ts`、`gui/src/pages/Chat.tsx`、`gui/src/pages/chat/use-chat-dyn-blocks.ts`、`gui/src/pages/chat/use-chat-changes.ts`、`gui/src/pages/chat/use-chat-session-info.ts`、`gui/src/pages/chat/MessageList.tsx`、`gui/src/pages/chat/ChatRail.tsx`、`gui/src/pages/chat/chat-composer-dock.tsx`
- **设计**：
  1. **`chat-reducer.ts` 尾部单槽快路径**：在 `applySubagentChatEvent` 中检测 `prev.kernel.entries.length === nextKernel.entries.length` 且 `nextKernel.openSeg >= 0` 且仅 `openSeg` 所在单槽（通常在数组末尾）对象引用变化、且该条目 `kind === 'assistant'`（或非跨条合并边界的 `thinking`）时，直接浅拷 `prev.entries` 并仅更新对应单个视图条目，跳过全表 `mapEntries` 双数组分配与全量 `mergeSplitThinking` 扫描。`structureVersion` 保持不变。
  2. **`Chat.tsx` 与配套 Hook 非流式派生冻结**：
     - `entryTexts`（`Chat.tsx:384`）、`hasRunChanges`（`use-chat-changes.ts:21`）、`runCount`（`use-chat-session-info.ts:64`）、`commandRunning`（`Chat.tsx:362`）、`runFooterMapOfStable`（`Chat.tsx:303`）统一按 `[structureVersion, seedGen]`（或按需加 `running`）计算，普通 `token`/`reasoning` 追加不重扫全量 `entries`；
     - `use-chat-dyn-blocks.ts:98` 的 `[...entries].reverse().find(...)` 改为倒序 `for` 循环零拷贝查找；`dynBlocks` 返回值加浅比较缓存（内容各项 `{ kind, count, done, state }` 相等时返回上一引用），停止无变化时重渲 `ChatTopbar`；
     - `ChatRail` 与 `ChatComposerDock` 加上 `React.memo`，`ChatRail` 的 `rows` 依赖收窄为 `[structureVersion, seedGen]`（经 `entriesRef` 读取，流式期间 0 次重建刻度按钮）。
  3. **`MessageList.tsx` 两层结构/增量分离**：
     - **结构层**：`dayGroups` 骨架、`unitIndexByKey`、`unitIndexOfEntry`、`userUnitIdx` 仅依赖 `[structureVersion, seedGen, hiddenKeys, collapsedRuns]`；
     - **增量层**：当结构键未变、仅 `entries` 引用前进时，检查变更条目的 `seq`（流式期仅末条），定位其在 `units` 中的唯一索引 `uIdx`，仅生成该单个更新后的 `UnitSpan` 并浅替换 `units[uIdx]`；`prefixOffsets` 从 `uIdx` 往后局部重算（流式末尾时循环长度 = 1，彻底降为 $O(1)$）。若结构键变化或检测到多于 1 个非尾块变更，则自动回落既有全量计算路径保证绝对正确。
- **单元测试**：1500 条目长会话连续注入 30 批流式 token，使用计数 spy 断言 `dayGroups` 全量分组、`unitIndexOfEntry` 重建、`ChatRail` rows 重算、`entryTexts` 重算次数均为 0；同时对结构变化（新增工具条/折叠/切会话/prepend 老历史）验证完整触发重算且渲染结果与基线一致。

### 4.2 4B-2：daemon 阻塞源异步化与重播种瘦身（保留在 Electron 主进程）
- **目标文件**：`src/serve/file-handlers.ts`、`src/session/journal.ts`、`src/serve/sessions-list-handlers.ts`、`src/serve/session.ts`、`gui/src/pages/chat/use-session-events.ts`、`gui/src/pages/chat/use-live-changes.ts`
- **设计**：
  1. **`walkTreeBounded` 异步化（`src/serve/file-handlers.ts`）**：
     - 将同步 `readdirSync` BFS（上限 20k 目录 / 50k 条目）改为 `fs.promises.readdir` 异步分批遍历，每处理 200 个目录通过 `setImmediate` 让出事件循环；
     - 将 `execFileSync('git', ['check-ignore', '--stdin'])` 改为异步 `spawn`/`execFile` + stdin 管道分批过滤；
     - 保留 10s TTL 缓存，并增加按 `root` 维度的单飞 `inFlight` Map（并发请求复用同一构建 Promise，防雪崩）。
  2. **`listSessionsAsync` 异步扫盘（`src/session/journal.ts`）**：
     - 新增 `listSessionsAsync(dir, opts)`，使用 `fs.promises.readdir` + 并发度上限 16 的 `fs.promises.stat` 与异步文件头读取，复用既有 `sessionHeadCache`（按 `(filePath, mtimeMs, size)` 命中，同时为 `sessionHeadCache` 增加 5000 条上限防跨年无界增长）；
     - `sessions-list-handlers.ts` 的 `/sessions` 与 `/sessions/recent` 路由切换至 `listSessionsAsync`；原同步 `listSessions` 保留以兼容 CLI 与既有单测。
  3. **轻量化 `nudgeEcho` 与 $O(1)$ 环窗**：
     - `gui/src/pages/chat/use-session-events.ts:312-319` 的 900ms 命令回显对账 `nudgeEcho`，在触发前检查 `pendingCmdEchoRef` 是否已被实时帧核销；若已核销直接跳过；若仍未核销，仅拉取 `tail=20` 小尾窗合入缺失命令气泡/结果，取消无条件 `tail=2000` 全量快照拉取。
     - `src/serve/session.ts:1140-1141` 的 `frames` 512 环窗由 `Array.shift()` 改为定长环形缓冲（`ringHead`/`ringCount` 游标），写入 $O(1)$。
  4. **`/changes` 轮询自适应退避（`gui/src/pages/chat/use-live-changes.ts`）**：
     - 统计最近一次 `/changes` HTTP 耗时：耗时 > 300ms 时逐步将轮询周期由 10s 退避至 20s → 30s（上限）；收到新一轮文件改动事件或页面重新获得焦点时立即复位为 10s 并刷新一次；页面 `document.hidden` 时暂停轮询。
- **单元测试**：
  - 对比 `walkTreeBoundedAsync` 与同步版在含 `.gitignore` 嵌套目录上的输出集合完全一致，并验证并发 5 次调用仅触发 1 次底层扫描；
  - 验证 `listSessionsAsync` 与同步版排序/字段完全一致；
  - 验证 512 环窗写入 1200 帧后按序回放与 `Array.shift()` 逐帧一致；
  - 验证 `nudgeEcho` 在实时帧已到达时 0 次发起快照请求，未到达时仅请求 `tail=20`。

### 4.3 4B-3：WebSocket 协议瘦身与群聊增量刷新
- **目标文件**：`src/serve/daemon-ws.ts`、`gui/src/connection-transport.ts`、`gui/src/use-connection-wiring.ts`、`gui/src/pages/group/use-group-room.ts`、`src/serve/sunx-groups.ts`、`src/serve/daemon.ts`
- **设计**：
  1. **服务端 30ms 合帧窗内合并连续文本（`src/serve/daemon-ws.ts`）**：
     - 对 `batch=1` 客户端，在 `enqueueBatch` 入队时检查队尾帧：若队尾与新帧的 `sessionId` 相同、`e.type` 相同且为 `'token' | 'reasoning'`、`e.payload?.subagent` 相同且两帧无额外差异 payload 字段，则直接原地拼接 `prev.e.text += next.e.text` 并更新 `seq = next.seq`、`ts = next.ts`。单条事件流语义完全等价，大幅降低 JSON 序列化与前端解析量。
  2. **按活跃会话过滤后台细粒度推帧（向后兼容）**：
     - 协议新增可选客户端上行消息：`{ kind: 'focus', sessionId: string, sideIds?: string[] }`。
     - GUI 在连接建立后、切会话以及辅助会话列表变动时发送最新 `focus`。
     - 服务端维护每个连接的 `focusSet`（`sessionId` + `sideIds`）：
       - 若连接未发过 `focus`（旧客户端/测试工具），保持全量广播零破坏；
       - 若连接已声明 `focus`，对**不在 `focusSet` 内的他会话**跳过 `token` 与 `reasoning` 帧，**照常推送全部状态与结构帧**（`model-start`/`done`/`error`/`approval`/`bg-task`/`catalog-changed`/`task-*`/`delegation-*`/`team-*` 等），确保侧栏运行转圈、审批徽标、后台计数 100% 实时；
       - 断线重连/新连回放：不再无差别冲刷全部会话 × 512 帧，优先只完整回放客户端当前 `focusSet` 会话（若连接 URL 可选携带 `?focus=<sid>` 则首连即精准回放），其余会话仅回放状态边界帧。
  3. **群聊页轻量版本判等（`use-group-room.ts`、`src/serve/sunx-groups.ts`）**：
     - 群详情响应新增单调递增整数版本戳 `rev`（群状态变更时自增），前端 1.5s 轮询直接比对 `rev` 做 $O(1)$ 短路，移除每 1.5s 全量 `JSON.stringify(detail)`；页面隐藏时暂停轮询，切回立刻刷新。
- **单元测试**：
  - WS 服务端单测：30ms 内连续入队 20 个同会话 `token` 合并为 1 帧且 `seq` 取末帧；夹杂 `tool-call` 或不同 `subagent` 不误合并；
  - `focus` 过滤单测：声明 `focus='s1'` 后，`s2` 的 `token`/`reasoning` 不下发，但 `s2` 的 `model-start`/`done`/`approval` 必达；未声明 `focus` 的旧连接全量收到；
  - 群聊单测：相同 `rev` 不触发 `setState` 且不调用 `JSON.stringify`。

---

## 5. Phase 4C 详细设计（有界内存治理、长尾 DOM 控制与触发式升级门）

Phase 4C 治理长时驻留内存增长、单块超大 DOM 卡帧，并正式固化性能度量与后续升级门禁。

### 5.1 4C-1：有界内存治理
- **目标文件**：`gui/src/tabs/WebTabPool.tsx`、`gui/src/use-app-tabs.ts`、`gui/src/images-cache.ts`、`gui/src/pages/chat/md-render.tsx`、`gui/src/highlight.ts`、`gui/src/Mermaid.tsx`、`gui/src/connection-transport.ts`
- **设计**：
  1. **`WebTabPool` LRU 上限（默认 6）**：
     - 维护每个 web 页签实例的 `lastTouch` 与保护态；当池内挂载 `<webview>` 数超过 `WEB_TAB_POOL_MAX = 6` 时，按 `lastTouch` 从旧到新驱逐并卸载 guest 实例。
     - **保护豁免（硬红线）**：① 当前活跃会话下可见或正在聚焦的 web 页签不驱逐；② 处于「agent/CDP 活跃租约」内的页签（所在会话处于 `runningIds` 或最近 60s 内有内置浏览器/CDP 操作信号）不驱逐。若全部超限项均受保护，则临时允许超帽，待保护解除后在下次切换时回收。
     - 被驱逐页签的 `tabState` 元数据（URL/标题/位置）完整保留，用户再次切回该页签时自动重新挂载并导航回原 URL。
  2. **`images-cache` 双上限 LRU（`gui/src/images-cache.ts`）**：
     - 抽出轻量泛型工具 `LruMap<K, V>`（利用 JS `Map` 插入序：命中 `delete + set` 移尾，超限删首项）；
     - `images-cache` 使用 `LruMap` 并增加双上限：`MAX_ENTRIES = 80` 且 `MAX_ESTIMATED_BYTES = 24 * 1024 * 1024`（按 dataURL 字符串长度估算），超任一上限循环淘汰最旧项。
  3. **解析缓存改真 LRU + `seenPids` 有界化**：
     - `mdHastCache`（300）、`hlCache`（400）、`svgCache`（200）及 `md-render.tsx` 的图片座位桶统一替换为 `LruMap`，彻底消除达到上限后 `.clear()` 引发的整表雪崩重解析；
     - `connection-transport.ts` 的 `seenPids` 改为上限 2000 的 FIFO 有界集合，并在 WS `onReset` 时清空重建。
- **单元测试**：覆盖 `LruMap` 热键保活与淘汰序、`images-cache` 条数/字节双帽、`WebTabPool` 超 6 个按 LRU 驱逐且豁免活跃与 CDP 保护页签、驱逐后再切回自动重载。

### 5.2 4C-2：长尾 DOM 控制与无损 CSS 减负
- **目标文件**：`gui/src/pages/chat/md-render.tsx`、`gui/src/app.css`
- **设计**：
  1. **超长代码块默认折叠（`CodeBlock`）**：
     - 常量 `CODE_COLLAPSE_THRESHOLD = 300`（行）、`CODE_PREVIEW_LINES = 80`（行）。
     - 当代码块行数 `> 300` 且用户未手动展开时，仅截取前 80 行送入 `highlightFence` 与 DOM 渲染，底部显示折叠条「已折叠，共 N 行 · 展开全部」；点击后切换全量渲染并可再次收起。
     - **语义保真**：代码块顶栏复制按钮始终复制完整源码（不受折叠截断影响）；≤ 300 行的代码块行为与样式 100% 保持原样。
  2. **`exec-shimmer` 无损减负（`gui/src/app.css`）**：
     - 保留 `shell/src/main.ts:30` 的 `disable-gpu-rasterization`（保障超椭圆抗锯齿零退化）；
     - 将 `exec-shimmer` 从每帧触发文本重光栅化的 `background-position` + `background-clip: text` 动画改为纯合成层的文字 `opacity` 柔和呼吸动效（`0.55 ↔ 1`，继续遵守 `prefers-reduced-motion` 关闭动效），零文本重光栅化、零伪元素溢出风险，显著降低流式并发执行期间的 CPU 瓦片重绘。
- **单元测试**：`CodeBlock` 单测验证 300 行不折叠、301 行默认渲染 80 行预览且复制按钮拿到完整 301 行内容、点击展开后渲染完整内容并可收起。

### 5.3 4C-3：可观测性收编与两条「触发式升级门」
- **探针收编**：
  1. 正式保留 `gui/src/freeze-probe.ts`（`localStorage.getItem('sunshinex.freeze-probe') === '1'` 门控，默认关闭零开销），在 `__freezeDump()` 中增加结构化摘要：`{ count, maxMs, p95Ms, totalMs, errors, timeline }`，便于每期前后同脚本对比。
  2. 在 `src/serve/daemon.ts` 新增 `SUNSHINEX_PERF_PROBE === '1'` 门控的 `perf_hooks.monitorEventLoopDelay({ resolution: 20 })`，通过现有内部调试口 `/debug/perf` 暴露 `{ p50Ms, p95Ms, p99Ms, maxMs }` 与 journal 缓冲统计（待写字节/最大批大小）；未开环境变量时零对象创建、零定时器开销。
- **两条触发式升级门（严格按实测数据决定是否开启五期，避免过度设计）**：
  - **升级门 M1（子智能体 `.jsonl` 落盘内容合并）**：
    - **触发条件**：Phase 4A–4C 全部上线后，重度多子智能体会话仍出现单 `.jsonl` 文件体积 > 50MB，或切会话/重连 `shadowEvents` 水合耗时 P95 > 500ms。
    - **升级方向**：参照主链 `seg` 落盘机制，将子智能体高频 `token`/`reasoning` 在 journal 侧合并为段级/周期增量行，同步演进 v3 读取面与 TUI/GUI 回放。
  - **升级门 M2（daemon 迁出 Electron 主进程至 `utilityProcess`）**：
    - **触发条件**：Phase 4A–4C 全部上线后，开启 `SUNSHINEX_PERF_PROBE=1` 在大仓 + 多后台子智能体并发场景下实测 Electron 主进程事件循环延迟 P99 仍 > 100ms，或仍出现肉眼可感知的窗口拖拽/托盘/IPC 卡顿。
    - **升级方向**：将 `shell/src/daemon.ts` 宿主从主进程迁至 Electron `utilityProcess`，主进程仅保留窗口、托盘与轻量 IPC 转发。

---

## 6. 分期实施顺序与依赖关系

```
Phase 4A（止血快赢，最高 ROI）
  ├── 4A-1 main.tsx pills-tight 死循环 & MO 收窄（独立）
  ├── 4A-2 EntryViews 死代码节流 & streamMdCut 线性化（独立）
  ├── 4A-3 SessionKernel O(1) 快速路径 & 前端 delta 合批（独立）
  ├── 4A-4 SessionJournal 有界异步批量写（独立）
  ├── 4A-5 subFrame 隔离 & services 拆出 agentActivities（独立）
  └── 4A-6 Chat 3 处 memo 击穿 & RunFooter Hooks 修复（独立）
        │  [验证门禁：全量测试 + freeze-probe 对比]
        ▼
Phase 4B（架构深化，依赖 4A 的稳定化边界）
  ├── 4B-1 长会话前端非流式 O(N) 冻结 + MessageList 增量更新（依赖 4A-6）
  ├── 4B-2 daemon 阻塞源异步化 + nudgeEcho 瘦身 + 环窗 O(1)（依赖 4A-4）
  └── 4B-3 WS 合并连续 delta + focus 过滤 + 群聊 rev 判等（独立）
        │  [验证门禁：全量测试 + 1500 条目基准 + 主进程延迟采样]
        ▼
Phase 4C（有界内存、长尾 DOM 与度量收口）
  ├── 4C-1 WebTabPool LRU + images-cache 双帽 + LruMap 替换整清（独立）
  ├── 4C-2 CodeBlock >300 行折叠 + exec-shimmer 减负（独立）
  └── 4C-3 探针收编 + 评估升级门 M1 / M2
```

每个阶段完成后独立产出对应实施计划（通过 `writing-plans` 逐期细化），独立发版并跑完真机体感 + 探针复核，再进入下一期。
