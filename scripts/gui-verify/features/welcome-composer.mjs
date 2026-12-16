/**
 * 欢迎页 composer 驱动器（人读镜像 docs/verify-gui/features/welcome-composer.md）。
 * 真实用户路径：欢迎页输入 goal 草稿 → 刷新页面 → 草稿经 localStorage 持久化回灌 → 点发送 →
 * 无 provider 场景的发送错误可见态（不依赖真模型回复——错误路径本身是真实 UI 行为）。
 * 锚点：.sx-welcome[aria-label=welcome] 欢迎根（app-shell-panes.tsx:682 page==='welcome' 恒渲染）/ textarea
 * [aria-label="welcome goal"]（ComposerCard.tsx:294 label 即 aria-label，恒英字面量）/ button.send[aria-label=send]
 * （WelcomeComposer.tsx:752）/ composer 级错误条 .proj-hint[role=alert]（WelcomeComposer.tsx:653 belowInput）/
 * 会话级错误行 .entry-error（EntryViews.tsx:502 entry-${kind}；模型失败经 reactor emit('error') → 会话 error 帧）。
 * 草稿持久化槽=localStorage 'sx-draft:welcome'（use-welcome-persisted.ts useWelcomeDraft：goal 变更即落档、
 * 挂载读回；发送成功清档）。隔离实例无 provider → 适配器在首次 think 即抛错，错误行秒级可见。
 * 每步 DOM 断言失败即 throw；draft-restored/send-error 双态截图证据落 .audit/gui-verify/。
 */
export const id = 'welcome-composer';
export const description = '欢迎页 composer：草稿持久化回灌 + 无 provider 发送错误可见态（不等模型回复）';

const DRAFT = 'TEST-draft-goal: gui-verify welcome persistence roundtrip';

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

/** 按 aria-label 精确匹配点钮（labels=en/zh 双语候选） */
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

/** 截图前沉淀：等 composer 镶边（选项条在场=欢迎壳整帧成形）+ 双 rAF（合成器出帧后截，防拍到启动中间帧） */
const settlePaint = async (evalJs) => {
  await waitNode(evalJs, `document.querySelector('.welcome-options-bar')`, 10_000, 'composer 镶边（选项条）');
  await evalJs(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
};

/** 受控 textarea 填值（React 受控件：原生 value 原型 setter + input 事件冒泡），回读断言 React 态真接住 */
const typeGoal = async (evalJs, value) => {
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
  if (filled !== value) throw new Error(`草稿输入回读不符：期望 ${value.length} 字 实得 ${filled.length} 字`);
};

export async function drive(ctx) {
  const { send, evalJs, shot, log } = ctx;

  // 0. 稳定视口 1440x900：宽布局常量（窄窗进收图标/选项条隐现态，锚点面分叉）
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  // 1. 落欢迎页（前次半程停在会话页则走侧栏「新对话」回去；page 态 reload 恒落 welcome）
  const onWelcome = await evalJs(`!!document.querySelector('.sx-welcome[aria-label="welcome"]')`);
  if (!onWelcome) {
    await clickAria(evalJs, ['new chat'], '侧栏新对话钮');
    await waitNode(evalJs, `document.querySelector('.sx-welcome[aria-label="welcome"]')`, 8000, '欢迎页');
  }

  // 2. 清草稿槽并 reload：前次半程遗留草稿归零，本跑从空态开始（可重入）。
  //    reload 后 page 恒回 welcome（App.tsx:112 page 初值 welcome，无会话自动重挂）
  await evalJs(
    `(() => { for (const k of ['sx-draft:welcome', 'sx-draft:welcome:refs', 'sx-draft:welcome:entities']) localStorage.removeItem(k); return true; })()`,
  );
  await reload(evalJs);
  await waitNode(
    evalJs,
    `(() => { const el = document.querySelector('textarea[aria-label="welcome goal"]'); return el && el.value === '' ? el : null; })()`,
    15_000,
    '空 composer（清槽后）',
  );

  // 3. 输入 goal 草稿：断言 React 态接住 + 变更即落档（useWelcomeDraft effect 写 localStorage）
  await typeGoal(evalJs, DRAFT);
  const saved = await waitNode(
    evalJs,
    `localStorage.getItem('sx-draft:welcome') === ${JSON.stringify(DRAFT)} ? true : null`,
    5000,
    '草稿落档 sx-draft:welcome',
  );
  if (!saved) throw new Error('草稿未落档（sx-draft:welcome 与输入不符）');
  log(`草稿已输入并落档（${DRAFT.length} 字）`);

  // 4. 刷新页面：草稿经持久化回灌（挂载读档）——本特性的核心断言
  await reload(evalJs);
  await waitNode(
    evalJs,
    `(() => { const el = document.querySelector('textarea[aria-label="welcome goal"]'); return el && el.value === ${JSON.stringify(DRAFT)} ? el : null; })()`,
    15_000,
    '草稿回灌（textarea 值=刷新前输入）',
  );
  await settlePaint(evalJs);
  await shot('draft-restored');

  // 5. 等发送钮可用（picked 工作区回源是异步链：默认锚落位前 disabled）
  await waitNode(
    evalJs,
    `(() => { const b = document.querySelector('button.send[aria-label="send"]'); return b && !b.disabled ? b : null; })()`,
    15_000,
    '发送钮可用（草稿非空+工作区已选）',
  );
  await settlePaint(evalJs);
  await clickAria(evalJs, ['send'], '发送钮');

  // 6. 无 provider 发送错误可见态：两条真实失败面轮询至其一显形（90s 富余；不依赖也不等模型回复）：
  //    A. composer 级（newSession 本身失败：.proj-hint[role=alert] 行内错误条，留在欢迎页）
  //    B. 会话级（建会话成功、首次 think 模型适配器抛错：.entry-error 系统错误行，已进会话页）
  const t0 = Date.now();
  let surface = null;
  let errText = '';
  for (;;) {
    const composerErr = await evalJs(
      `(() => { const el = document.querySelector('.sx-welcome .proj-hint[role="alert"]'); return el && el.textContent.trim() !== '' ? el.textContent.trim() : null; })()`,
    ).catch(() => null);
    if (composerErr !== null) { surface = 'composer-error'; errText = composerErr; break; }
    const leftWelcome = await evalJs(`!document.querySelector('.sx-welcome')`).catch(() => false);
    if (leftWelcome) {
      const chatErr = await evalJs(
        `(() => { const el = document.querySelector('.entry-error'); return el && el.textContent.trim() !== '' ? el.textContent.trim() : null; })()`,
      ).catch(() => null);
      if (chatErr !== null) { surface = 'session-error'; errText = chatErr; break; }
    }
    if (Date.now() - t0 > 90_000) {
      throw new Error('发送错误可见态未出现（composer 错误条与会话错误行 90s 双面皆空）');
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  log(`发送错误可见（${surface}）：${errText.slice(0, 200)}`);
  if (surface === 'session-error') {
    // 副证据：草稿随会话创建接力成首条用户气泡（软断言只记日志，错误行是硬断言）
    const bubble = await evalJs(
      `[...document.querySelectorAll('.entry-user')].some((n) => (n.textContent || '').includes(${JSON.stringify('TEST-draft-goal')}))`,
    ).catch(() => false);
    log(bubble ? '草稿气泡在场（goal 接力成功）' : '草稿气泡未检出（仅记录）');
  }
  await shot('send-error');
}
