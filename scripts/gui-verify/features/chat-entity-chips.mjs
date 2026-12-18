/**
 * 会话流实体芯片驱动器——skill-chip 路径（人读镜像 docs/verify-gui/features/chat-entity-chips.md）。
 * 真实用户路径：欢迎页 composer 敲 `/bro` → 技能面板（内置插件空间技能，live 目录数据源——不依赖
 * 既有会话数据，隔离实例可驱）→ 点选行 → `⟦   bro⟧` 芯片 token 插入输入框（composer 高亮层实体芯片
 * 渲染 + `sx-draft:welcome:entities` 账本落档）→ 点发送 → 无 provider 确定错误路径下芯片随发送展开
 * mdlink 进首条用户气泡（EntityLinkChip 渲染）。
 * 弱门控如实标注（P1 缓议裁定）：本驱动器只覆盖 skill-chip 路径——`@file` 芯片需非空工作区文件索引
 * （隔离数据域默认空 scratch），不在覆盖面。
 * 锚点（源码核实）：textarea[aria-label="welcome goal"]（ComposerCard.tsx label 即 aria-label，恒英）/
 * 面板 .cmd-palette 行 button.cmd-item（CommandPalette.tsx，.cmd-name=/<leaf> 字面量零语言分叉）/
 * composer 高亮层 .sx-composer-highlight .hn-entity-chip[data-entity-kind][data-entity-id]
 * （mention-palette.tsx renderMentionSpans composer 分支）/ 账本键 localStorage 'sx-draft:welcome:entities'
 * （use-welcome-persisted.ts，goal 含 ⟦ 即落档）/ 气泡芯片 .entry-user .entity-link[data-entity-kind]
 * （mention-palette.tsx mdlink 分支 EntityLinkChip）/ button.send[aria-label=send]（WelcomeComposer.tsx）。
 * 每步 DOM 断言失败即 throw（drive 路由 catch 后非零退出）；palette-open/typed-chip/sent-bubble 三态
 * 截图证据落 .audit/gui-verify/。
 */
export const id = 'chat-entity-chips';
export const description = '实体芯片：/ 技能面板选条→⟦⟧芯片插入 composer+账本落档+发送气泡芯片渲染（skill-chip 路径；@file 需非空工作区=弱门控未覆盖）';

const SKILL_ROW = '/bro'; // 内置插件 sunshinex 空间的 bro 技能（plugins/sunshinex/skills/bro/，repo 内容锚点）
// 草稿三键（welcome-composer 同族）+ 实体全局注册表（entity-ref.tsx ENTITY_REG_KEY）——
// 注册表残留会让 mintEntityToken 复用旧键/改 ·2 名，清掉保 token 铸造逐轮确定
const CLEAR_KEYS = ['sx-draft:welcome', 'sx-draft:welcome:refs', 'sx-draft:welcome:entities', 'sunshinex:entity-ref-registry'];

/** 等待出现：expr 求值非空即过，页内轮询（awaitPromise 单往返），超时 throw */
const waitNode = (evalJs, expr, timeoutMs, label) =>
  evalJs(
    '(async () => {' +
      'const t0 = Date.now();' +
      'for (;;) {' +
        'let n = null; try { n = (' + expr + '); } catch { n = null; }' +
        'if (n) return true;' +
        'if (Date.now() - t0 > ' + timeoutMs + ') throw new Error(' + JSON.stringify(`等待出现超时（${timeoutMs}ms）：${label}`) + ');' +
        'await new Promise((r) => setTimeout(r, 120));' +
      '}' +
    '})()',
  );

/** 等待消失：expr 求值恒空即过（面板收起断言） */
const waitGone = (evalJs, expr, timeoutMs, label) =>
  evalJs(
    '(async () => {' +
      'const t0 = Date.now();' +
      'for (;;) {' +
        'let n = null; try { n = (' + expr + '); } catch { n = null; }' +
        'if (!n) return true;' +
        'if (Date.now() - t0 > ' + timeoutMs + ') throw new Error(' + JSON.stringify(`等待消失超时（${timeoutMs}ms）：${label}`) + ');' +
        'await new Promise((r) => setTimeout(r, 120));' +
      '}' +
    '})()',
  );

/** 按 aria-label 精确匹配点钮（labels=en/zh 双语候选；welcome goal/send/new chat 为恒英字面量） */
const clickAria = async (evalJs, labels, what) => {
  const ok = await evalJs(
    '(() => {' +
      'const btn = [...document.querySelectorAll("button")].find((b) => ' +
        JSON.stringify(labels) + '.includes((b.getAttribute("aria-label") || "").trim()));' +
      'if (!btn) return false;' +
      'btn.click(); return true;' +
    '})()',
  );
  if (!ok) throw new Error(`按钮不在场：${what}（aria-label 候选：${labels.join(' | ')}）`);
};

/** 导航就绪轮询（reload 期 Runtime.evaluate 会暂态报错——吞掉继续轮，#root 回来即过） */
const waitReloaded = async (evalJs, timeoutMs) => {
  const t0 = Date.now();
  for (;;) {
    try {
      if (await evalJs(`document.readyState === 'complete' && !!document.querySelector('#root')`)) return;
    } catch { /* 导航中暂态 */ }
    if (Date.now() - t0 > timeoutMs) throw new Error(`页面重载就绪超时（${timeoutMs}ms）`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

const reload = async (evalJs) => {
  await evalJs(`setTimeout(() => location.reload(), 0)`);
  await waitReloaded(evalJs, 20_000);
};

/** 截图前沉淀：欢迎页等 composer 镶边（选项条在场=壳整帧成形）；会话页无选项条，只双 rAF。
 *  双 rAF=合成器出帧后截，防拍到启动中间帧（DOM 断言已过但最近呈现帧可能是上一态） */
const settlePaint = async (evalJs, welcome) => {
  if (welcome) await waitNode(evalJs, `document.querySelector('.welcome-options-bar')`, 10_000, 'composer 镶边（选项条）');
  await evalJs(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
};

/** 受控 textarea 填值（React 受控件：原生 value 原型 setter + input 事件冒泡），回读断言 React 态真接住。
 *  onChange 里 `v.includes('/')` 即触发技能清单惰性拉取（use-welcome-slash fetchWelcomeSkills） */
const typeSlashQuery = async (evalJs, value) => {
  const filled = await evalJs(
    '(() => {' +
      'const el = document.querySelector(\'textarea[aria-label="welcome goal"]\');' +
      'if (!el) throw new Error("textarea[aria-label=welcome goal] 不在场");' +
      'const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;' +
      'setter.call(el, ' + JSON.stringify(value) + ');' +
      'el.dispatchEvent(new Event("input", { bubbles: true }));' +
      'return el.value;' +
    '})()',
  );
  if (filled !== value) throw new Error(`/ 查询输入回读不符：期望 ${value} 实得 ${filled}`);
};

/** 点技能面板目标行（.cmd-name 文本精确匹配），返回命中的行名（/leaf） */
const clickSkillRow = async (evalJs, rowName) => {
  const picked = await evalJs(
    '(() => {' +
      'const rows = [...document.querySelectorAll(".cmd-palette button.cmd-item")];' +
      'const row = rows.find((r) => ((r.querySelector(".cmd-name") || {}).textContent || "").trim() === ' + JSON.stringify(rowName) + ');' +
      'if (!row) return null;' +
      'row.click();' +
      'return ((row.querySelector(".cmd-name") || {}).textContent || "").trim();' +
    '})()',
  );
  if (picked === null) {
    const have = await evalJs(
      '[...document.querySelectorAll(".cmd-palette button.cmd-item .cmd-name")].map((n) => (n.textContent || "").trim()).join(", ")',
    ).catch(() => '');
    throw new Error(`技能面板行不在场：${rowName}（现有行：${have || '面板未开'}）`);
  }
  return picked;
};

export async function drive(ctx) {
  const { send, evalJs, shot, log } = ctx;

  // 0. 稳定视口 1440x900：宽布局常量（窄窗会进抽屉侧栏/选项条隐现态，锚点面分叉）——快照前覆写
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  // 1. 落欢迎页（前次半程停在会话页则走侧栏「new chat」回去；page 态 reload 恒落 welcome）
  const onWelcome = await evalJs(`!!document.querySelector('.sx-welcome[aria-label="welcome"]')`);
  if (!onWelcome) {
    await clickAria(evalJs, ['new chat'], '侧栏新对话钮');
    await waitNode(evalJs, `document.querySelector('.sx-welcome[aria-label="welcome"]')`, 8000, '欢迎页');
  }

  // 2. 清草稿三键 + 实体注册表并 reload：前次半程遗留芯片/账本归零，本跑从空态开始（可重入）。
  //    注册表残留会让 mintEntityToken 复用旧键或改 ·2 名——token 铸造确定性的前提
  await evalJs(
    `(() => { for (const k of ${JSON.stringify(CLEAR_KEYS)}) localStorage.removeItem(k); return true; })()`,
  );
  await reload(evalJs);
  await waitNode(
    evalJs,
    `(() => { const el = document.querySelector('textarea[aria-label="welcome goal"]'); return el && el.value === '' ? el : null; })()`,
    15_000,
    '空 composer（清槽后）',
  );

  // 3. 敲 `/bro`：行首 /token 触发命令+技能面板（slashTokenAt atStart）；onChange 同拍触发技能清单
  //    惰性拉取（内置插件空间技能——隔离实例的技能索引来源）。面板出现=清单已达且 query 命中
  //    （'bro' 不撞任何内置命令名，面板行恒为技能行）
  await typeSlashQuery(evalJs, SKILL_ROW);
  await waitNode(evalJs, `document.querySelector('.cmd-palette')`, 20_000, `技能面板（${SKILL_ROW} 行可达）`);
  await settlePaint(evalJs, true);
  await shot('palette-open');
  const rowName = await clickSkillRow(evalJs, SKILL_ROW);
  const leaf = rowName.slice(1); // 面板行显 /leaf；插入 token 的显示名=叶（skillEntityRef label）
  log(`技能面板行已点选：${rowName}`);

  // 4. 芯片插入断言：/query 区间被替换为 `⟦   leaf⟧ `（mintEntityToken 三空格占位+尾随空格，即终态）
  const token = `⟦   ${leaf}⟧ `;
  await waitNode(
    evalJs,
    `(() => { const el = document.querySelector('textarea[aria-label="welcome goal"]'); return el && el.value === ${JSON.stringify(token)} ? el : null; })()`,
    8000,
    '芯片 token 插入输入框（/query 区间替换为 ⟦leaf⟧+尾随空格）',
  );
  await waitGone(evalJs, `document.querySelector('.cmd-palette')`, 5000, '点选后面板收起');

  // 5. 账本落档断言：sx-draft:welcome:entities 含 {kind:'skill', label:leaf} 条目，实体 id 从账本读回
  //    （插件空间技能 id=「空间:叶」——不硬编码命名空间，以 live 账本为判据。
  //    waitNode 只回布尔，id 另发一次求值读回）
  const ledgerHit =
    '(() => {' +
      'try { const raw = localStorage.getItem("sx-draft:welcome:entities"); if (raw === null) return null;' +
      'for (const [, v] of JSON.parse(raw)) { if (v && v.kind === "skill" && v.label === ' + JSON.stringify(leaf) + ') return v.id; }' +
      '} catch { return null; } return null;' +
    '})()';
  await waitNode(evalJs, `(() => { const id = ${ledgerHit}; return typeof id === 'string' && id !== '' ? id : null; })()`, 8000, `实体账本落档（sx-draft:welcome:entities 含 ${leaf} 条目）`);
  const entId = await evalJs(ledgerHit);
  if (typeof entId !== 'string' || entId === '') throw new Error(`实体账本 id 读回异常：${JSON.stringify(entId)}`);
  log(`实体账本 id：${entId}`);

  // 6. composer 高亮层芯片断言：renderMentionSpans composer 分支的实体芯片（data 属性=判据，非文本）
  const chipSel = `.sx-composer-highlight .hn-entity-chip[data-entity-kind="skill"][data-entity-id="${entId}"]`;
  await waitNode(evalJs, `document.querySelector(${JSON.stringify(chipSel)})`, 8000, 'composer 高亮层实体芯片');
  await settlePaint(evalJs, true);
  await shot('typed-chip');

  // 7. 发送：等发送钮可用（默认工作区锚回源是异步链，落位前 disabled）→ 点发送。芯片即整条消息——
  //    发送期 expandEntityRefs 展开为 [leaf](skill:id) mdlink 接力进会话
  await waitNode(
    evalJs,
    `(() => { const b = document.querySelector('button.send[aria-label="send"]'); return b && !b.disabled ? b : null; })()`,
    15_000,
    '发送钮可用（芯片草稿非空+工作区已选）',
  );
  await clickAria(evalJs, ['send'], '发送钮');

  // 8. 发送后芯片进气泡断言（本驱动器核心）：建会话成功后芯片随首条用户消息接力，无 provider 下
  //    适配器确定抛错（错误行是错误路径证据，芯片渲染是本特性证据）——双面轮询：
  //    A. composer 级错误条（newSession 本身失败=根本没到「已发送」态，核心断言不可达 → throw）；
  //    B. 会话页（welcome 卸载）→ .entry-user 气泡内 EntityLinkChip（data-entity-kind/id 判据）
  const t0 = Date.now();
  let errText = '';
  for (;;) {
    const composerErr = await evalJs(
      `(() => { const el = document.querySelector('.sx-welcome .proj-hint[role="alert"]'); return el && el.textContent.trim() !== '' ? el.textContent.trim() : null; })()`,
    ).catch(() => null);
    if (composerErr !== null) {
      throw new Error(`newSession 失败（${composerErr.slice(0, 200)}）——未达「已发送」态，气泡芯片断言不可达`);
    }
    const leftWelcome = await evalJs(`!document.querySelector('.sx-welcome')`).catch(() => false);
    if (leftWelcome) {
      const bubbleChip = await evalJs(
        `(() => { const c = document.querySelector('.entry-user .entity-link[data-entity-kind="skill"][data-entity-id="${entId}"]');` +
          ` return c ? ((c.querySelector(".file-link-name") || {}).textContent || "").trim() : null; })()`,
      ).catch(() => null);
      if (bubbleChip !== null) {
        if (bubbleChip !== leaf) throw new Error(`气泡芯片显示名不符：期望 ${leaf} 实得 ${bubbleChip}`);
        errText = await evalJs(
          `(() => { const el = document.querySelector('.entry-error'); return el ? el.textContent.trim() : ''; })()`,
        ).catch(() => '');
        log(`气泡芯片在场（${leaf} → ${entId}）；会话错误行（无 provider 确定路径）：${errText.slice(0, 160) || '（未检出——错误行可能稍后显形，非本驱动器断言面）'}`);
        break;
      }
    }
    if (Date.now() - t0 > 90_000) {
      throw new Error(`发送后气泡芯片 90s 未检出（.entry-user .entity-link[data-entity-id=${entId}]）`);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  await settlePaint(evalJs, false);
  await shot('sent-bubble');
}
