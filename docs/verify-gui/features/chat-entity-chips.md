# chat-entity-chips · 会话流实体芯片引用（skill-chip 路径）

驱动器：`scripts/gui-verify/features/chat-entity-chips.mjs`（本文与其同源镜像）。

## 是什么

composer 的实体引用面板与插入芯片：`/` 技能面板、`$` agents、`#` teams、`@` 文件四类引用——面板插入
`⟦` 芯片 token 到输入框，实体账本落 `localStorage['sx-draft:welcome:entities']`（`:refs` 同族键），随
发送接力进会话流渲染成实体芯片。本驱动器覆盖 **skill-chip 路径**（`/` 面板选技能 → 芯片插入 → 发送
气泡芯片全链）——数据源是 live 目录（内置插件空间技能清单经 daemon 连接拉取），不依赖既有会话数据，
隔离实例可无模型驱动。

## 如何到达（用户 POV）

1. 欢迎页 composer（或会话页 composer）内敲 `/` → 技能选择面板（name+description 清单）→ 选条目 →
   芯片 token 插入输入框；`$` / `#` 同法引 agents / teams 注册表。
2. 敲 `@` → 文件面板列当前工作区文件索引 → 选文件 → 文件芯片插入。
3. 发送后会话流中实体芯片渲染、点击可跳转对应实体面。

## 怎么驱动

```bash
node scripts/gui-verify.mjs drive chat-entity-chips
```

驱动步骤（镜像驱动器代码）：

1. 视口钉 1440×900。
2. 落欢迎页：`.sx-welcome` 判在场，不在则点 `new chat` 回去（可重入）。
3. 清草稿三键（`sx-draft:welcome` / `:refs` / `:entities`）+ 实体全局注册表
   （`sunshinex:entity-ref-registry`——残留会让 mintEntityToken 复用旧键/改 `·2` 名）+ reload →
   等空 composer（15s）。
4. 输入 `/bro`（原型 setter + `input` 事件冒泡；onChange 同拍触发技能清单惰性拉取——内置插件空间
   技能是隔离实例的技能索引来源）→ 等技能面板 `.cmd-palette` 出现（20s）→ settle → 截图
   `palette-open`。
5. 点选 `/bro` 行（`.cmd-name` 文本精确匹配；`bro` 不撞任何内置命令名，面板行恒为技能行）→ 断言：
   - `/query` 区间被替换为 `⟦   bro⟧ ` 芯片 token（三空格占位+尾随空格，textarea 值逐字节比对）；
   - 面板收起；
   - 账本 `sx-draft:welcome:entities` 含 `{kind:'skill', label:'bro'}` 条目，实体 id 从账本读回
     （`sunshinex:bro`——插件空间技能 id=「空间:叶」，不硬编码命名空间）；
   - composer 高亮层实体芯片 `.sx-composer-highlight .hn-entity-chip[data-entity-kind="skill"]
     [data-entity-id="sunshinex:bro"]` 在场 → settle → 截图 `typed-chip`。
6. 等发送钮可用（默认工作区锚落位前 disabled）→ 点发送（芯片即整条消息——发送期 expandEntityRefs
   展开为 `[bro](skill:sunshinex:bro)` mdlink 接力进会话）。
7. **发送后气泡芯片断言（本驱动器核心）**：composer 级错误条（newSession 失败=没到「已发送」态，
   throw）与 `.entry-user` 气泡内 EntityLinkChip（`.entity-link[data-entity-kind="skill"]
   [data-entity-id="sunshinex:bro"]`，显示名比对 `bro`）双面轮询至其一；无 provider 适配器确定抛错，
   错误行文案上屏留证（非断言面）→ settle → 截图 `sent-bubble`。

证据产物（`.audit/gui-verify/`）：`*-chat-entity-chips-palette-open.png`（技能面板 `/bro` 行在）+
`-typed-chip.png`（composer 输入区 `✨bro` 芯片）+ `-sent-bubble.png`（首条用户气泡 `✨ bro` 芯片 +
标题卡展开 mdlink）各一张；PASS 声明=`drive chat-entity-chips: PASS`。

## 陷阱（Gotchas）

- **弱门控如实标注**：本驱动器只走 skill-chip 路径；`@file` 芯片需非空工作区文件索引，隔离数据域
  默认锚是空 scratch 目录——`@file` 面空列表是合法态，验文件芯片须先做 workspace 注册准备
  （预先把含文件的目录登记进 `.audit/gui-verify/data` 的 workspace 注册表再 `up`，或临时以
  `GUI_VERIFY_AUDIT_DIR` 指向预置域）。弱门控保留，未在本驱动器覆盖。
- **技能索引来源**：隔离 HOME 钉扎下 user/learned 技能恒空——面板技能行来自**内置插件空间**
  （`plugins/*/skills/`，builtin 根随包分发、不进钉扎域），`bro` 即 `plugins/sunshinex/skills/bro/`。
  若仓内插件技能改名/移除，驱动器在「技能面板行不在场」报错并列出现有行——锚点随仓内容同步修。
- `waitNode` 求值只回布尔——账本实体 id 须另行一次求值读回（驱动器步骤 5 两段式），拿布尔当 id
  会拼出 `data-entity-id="true"` 的假选择器（首轮实跑踩过，已修）。
- 芯片账本键随 composer 草稿同槽族：清残留时三键+实体全局注册表一起清（`:entities`/注册表漏清会
  污染下跑断言或让 token 铸造改 `·2` 名）。
- 发送后错误行显形时序慢于气泡（本跑实测气泡芯片先在，`.entry-error` 轮询时点未检出）——错误行是
  错误路径的留证面，非本驱动器断言面；无 provider 的确定错误由 welcome-composer 驱动器断言。
- reload 期 `Runtime.evaluate` 暂态报错是正常态（导航中执行环境未就绪）——轮询吞掉继续，#root 回来即过。
