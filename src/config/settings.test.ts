import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { getLanguage, setLanguage } from '../i18n';
import {
  applySettings,
  flattenSettings,
  loadGlobalSettings,
  loadProjectSettings,
  parseSettingsFile,
  SettingsError,
  settingsErrorText,
  SEMANTIC_KEYS,
} from './settings';

/** 捕获 parseSettingsFile 抛出的结构化 SettingsError（非 SettingsError 即断言失败）。 */
function captureSettingsError(fn: () => unknown): SettingsError {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof SettingsError, '期望抛出 SettingsError');
    return err;
  }
  assert.fail('期望抛出 SettingsError');
}

/** 子进程跑 loadSettingsChain（其 catch 内 process.exit(1) 不可杀测试进程）：捕获退出码与 stderr。 */
function runLoadSettingsChain(projectRoot: string, configDir: string, language: 'en' | 'zh'): { status: number | null; stderr: string } {
  const script =
    `require(${JSON.stringify(path.resolve(__dirname, '..', 'i18n', 'index.js'))}).setLanguage(${JSON.stringify(language)});` +
    `require(${JSON.stringify(path.resolve(__dirname, 'settings.js'))}).loadSettingsChain(process.argv[1]);`;
  const r = spawnSync(process.execPath, ['-e', script, projectRoot], {
    encoding: 'utf8',
    env: { ...process.env, SUNSHINEX_USER_CONFIG_DIR: configDir, HOME: configDir, USERPROFILE: configDir },
  });
  return { status: r.status, stderr: r.stderr };
}

test('parseSettingsFile：合法文档解析语义键；env 分组退役落未知键告警面；version 缺省视为 1 可载', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-ok-'));
  try {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({
      version: 1,
      model: 'glm-5.3-flash',
      tier: 'medium',
      env: { SUNSHINEX_API_KEY: 'sk-legacy' },
    }));
    const doc = parseSettingsFile(file);
    assert.ok(doc, '合法文档应解析出结果');
    assert.equal(doc.semantic['model'], 'glm-5.3-flash');
    assert.equal(doc.semantic['tier'], 'medium');
    // env 透传分组退役（2026-11-22 裁定）：无特判——落 semantic 面作未知键，flattenSettings
    // 走通用「未知语义键」告警（2026-10-29 撤退役键专属指引先例），不落任何槽
    assert.ok(doc.semantic['env'], 'env 落未知键面（告警可见）');
    const flat = flattenSettings(doc);
    assert.ok(flat.warnings.some((w) => w.includes('"env"')), 'flatten 告警点名 env');
    assert.equal(flat.slots['SUNSHINEX_API_KEY'], undefined, 'env 块不落槽');

    const noVersion = path.join(dir, 'settings-noversion.json');
    fs.writeFileSync(noVersion, JSON.stringify({ model: 'glm-5.3-flash' }));
    const docNoVersion = parseSettingsFile(noVersion);
    assert.ok(docNoVersion, 'version 字段缺省视为 1，可载（D8）');
    assert.equal(docNoVersion.semantic['model'], 'glm-5.3-flash');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseSettingsFile：文件缺失返回 null 不抛错（D7 静默跳过，对齐 loadEnv）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-missing-'));
  try {
    assert.equal(parseSettingsFile(path.join(dir, 'settings.json')), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseSettingsFile：畸形 JSON 抛错且 message 同时含文件路径与解析错误原文（D7 fail-fast）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-badjson-'));
  try {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, '{"model": "x",}');
    assert.throws(() => parseSettingsFile(file), (err: unknown) => {
      assert.ok(err instanceof Error, '抛出 Error');
      assert.ok(err.message.includes(file), 'message 含文件路径');
      assert.ok(err.message.includes('JSON'), 'message 含解析错误原文');
      return true;
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseSettingsFile：根非对象 / version 非 1 拒载抛错且 message 含路径（D7/D8）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-shape-'));
  try {
    const arrFile = path.join(dir, 'settings-array.json');
    fs.writeFileSync(arrFile, '[1, 2, 3]');
    assert.throws(() => parseSettingsFile(arrFile), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(err.message.includes(arrFile), 'message 含文件路径');
      return true;
    });

    const strFile = path.join(dir, 'settings-string.json');
    fs.writeFileSync(strFile, '"just-a-string"');
    assert.throws(() => parseSettingsFile(strFile), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(err.message.includes(strFile), 'message 含文件路径');
      return true;
    });

    const verFile = path.join(dir, 'settings-v.json');
    fs.writeFileSync(verFile, JSON.stringify({ version: 2, model: 'x' }));
    assert.throws(() => parseSettingsFile(verFile), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(err.message.includes(verFile), 'message 含文件路径');
      assert.ok(err.message.includes('version'), 'message 指明版本守卫拒绝');
      return true;
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseSettingsFile：三 throw 点结构化 SettingsError（code+params；message=en 规范串含路径）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-structured-'));
  try {
    const badFile = path.join(dir, 'bad.json');
    fs.writeFileSync(badFile, '{"model": "x",}');
    assert.throws(() => parseSettingsFile(badFile), (err: unknown) => {
      assert.ok(err instanceof SettingsError, '抛 SettingsError');
      assert.ok(err instanceof Error, 'instanceof Error 兼容保持');
      assert.equal(err.code, 'parseFailed');
      assert.equal(err.params['filePath'], badFile);
      assert.ok(typeof err.params['reason'] === 'string' && err.params['reason'].length > 0, 'reason 为解析器原文');
      assert.ok(err.message.includes(badFile), 'message 含文件路径');
      assert.ok(err.message.includes('malformed JSON'), 'message=词库 en 规范串');
      return true;
    });

    const arrFile = path.join(dir, 'arr.json');
    fs.writeFileSync(arrFile, '[1, 2, 3]');
    assert.throws(() => parseSettingsFile(arrFile), (err: unknown) => {
      assert.ok(err instanceof SettingsError);
      assert.equal(err.code, 'rootNotObject');
      assert.deepEqual(err.params, { filePath: arrFile });
      return true;
    });

    const verFile = path.join(dir, 'ver.json');
    fs.writeFileSync(verFile, JSON.stringify({ version: 2 }));
    assert.throws(() => parseSettingsFile(verFile), (err: unknown) => {
      assert.ok(err instanceof SettingsError);
      assert.equal(err.code, 'unsupportedVersion');
      assert.deepEqual(err.params, { filePath: verFile, version: '2' });
      return true;
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('settingsErrorText：三错误码 en/zh 词库渲染（zh=原中文串逐字迁移；en=规范英文）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-error-render-'));
  const prev = getLanguage();
  try {
    const badFile = path.join(dir, 'bad.json');
    fs.writeFileSync(badFile, '{"model": "x",}');
    const parseErr = captureSettingsError(() => parseSettingsFile(badFile));
    const rootFile = path.join(dir, 'arr.json');
    fs.writeFileSync(rootFile, '[1]');
    const rootErr = captureSettingsError(() => parseSettingsFile(rootFile));
    const verFile = path.join(dir, 'ver.json');
    fs.writeFileSync(verFile, JSON.stringify({ version: 2 }));
    const verErr = captureSettingsError(() => parseSettingsFile(verFile));
    const reason = parseErr.params['reason'];

    setLanguage('en');
    assert.equal(
      settingsErrorText(parseErr),
      `Failed to parse settings.json (malformed JSON; comments and BOM are tolerated): ${badFile}: ${reason}`,
    );
    assert.equal(settingsErrorText(rootErr), `settings.json root must be a JSON object: ${rootFile}`);
    assert.equal(
      settingsErrorText(verErr),
      `settings.json version must be 1; got 2 (refused ahead of future schema evolution): ${verFile}`,
    );

    setLanguage('zh');
    assert.equal(
      settingsErrorText(parseErr),
      `settings.json 解析失败（畸形 JSON；注释与 BOM 已容忍）: ${badFile}: ${reason}`,
    );
    assert.equal(settingsErrorText(rootErr), `settings.json 根必须是 JSON 对象: ${rootFile}`);
    assert.equal(
      settingsErrorText(verErr),
      `settings.json version 仅支持 1，收到 2，为未来 schema 演进拒载: ${verFile}`,
    );
  } finally {
    setLanguage(prev);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadSettingsChain：fail-fast 语义不变（畸形 settings→stderr 输出+退出码 1；en/zh 随当前语言渲染）', () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-chain-failfast-'));
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-chain-config-'));
  try {
    const badFile = path.join(proj, '.sunshinex', 'settings.json');
    fs.mkdirSync(path.dirname(badFile), { recursive: true });
    fs.writeFileSync(badFile, '{"model": "x",}');

    const en = runLoadSettingsChain(proj, configDir, 'en');
    assert.equal(en.status, 1, 'fail-fast 退出码 1');
    assert.ok(
      en.stderr.includes(`Failed to parse settings.json (malformed JSON; comments and BOM are tolerated): ${badFile}`),
      'en 按词库 en 值渲染',
    );

    const zh = runLoadSettingsChain(proj, configDir, 'zh');
    assert.equal(zh.status, 1, 'fail-fast 退出码 1');
    assert.ok(
      zh.stderr.includes(`settings.json 解析失败（畸形 JSON；注释与 BOM 已容忍）: ${badFile}`),
      'zh 按词库 zh 值渲染（原中文串逐字）',
    );
  } finally {
    fs.rmSync(proj, { recursive: true, force: true });
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('flattenSettings：语义键→SUNSHINEX_* 槽映射正确（六键抽查）', () => {
  const { slots } = flattenSettings({
    semantic: {
      shell: '/bin/zsh',
      kbBackend: 'local-json',
      tier: 'medium',
      language: 'zh',
      contextWindow: 1000000,
      maxTokens: 2000000,
      subagentTokenCap: 500000,
    },
  });
  assert.equal(slots['SUNSHINEX_SHELL'], '/bin/zsh');
  assert.equal(slots['SUNSHINEX_KB_BACKEND'], 'local-json');
  assert.equal(slots['SUNSHINEX_TIER'], 'medium');
  assert.equal(slots['SUNSHINEX_LANGUAGE'], 'zh', 'language 新槽（D9）');
  assert.equal(slots['SUNSHINEX_CONTEXT_WINDOW'], '1000000');
  assert.equal(slots['SUNSHINEX_MAX_TOKENS'], '2000000', '主链 token 硬顶槽（缺省不设，语义键显式注入）');
  assert.equal(slots['SUNSHINEX_SUBAGENT_TOKEN_CAP'], '500000', '子智能体 token 硬顶槽（独享值）');
});

test('flattenSettings：websearchApiKey/embeddingApiKey 语义键落 BING/EMBEDDING 槽（env 分组退役后的规范载体）', () => {
  const { slots, warnings } = flattenSettings({
    semantic: { websearchApiKey: 'sk-bing', embeddingApiKey: 'sk-embed' },
  });
  assert.equal(slots['SUNSHINEX_BING_API_KEY'], 'sk-bing', 'websearchApiKey → 旧 BING 槽名(下游 process.env 读取零改动)');
  assert.equal(slots['SUNSHINEX_EMBEDDING_API_KEY'], 'sk-embed', 'embeddingApiKey → EMBEDDING 槽');
  assert.deepEqual(warnings, []);
});

test('flattenSettings：contextWindow 数字或数字字符串均 String() 归一', () => {
  const num = flattenSettings({ semantic: { contextWindow: 1000000 } });
  assert.equal(num.slots['SUNSHINEX_CONTEXT_WINDOW'], '1000000');
  const str = flattenSettings({ semantic: { contextWindow: '128000' } });
  assert.equal(str.slots['SUNSHINEX_CONTEXT_WINDOW'], '128000');
});

test('flattenSettings：未知语义键进告警清单且不致命', () => {
  const { slots, warnings } = flattenSettings({
    semantic: { language: 'zh', noSuchKey: 'x' },
  });
  assert.equal(slots['SUNSHINEX_LANGUAGE'], 'zh', '未知键不影响其余键装载');
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]!.includes('noSuchKey'), '告警指明未知键名');
});

test('flattenSettings：值类型非 string/number 告警并忽略', () => {
  const { slots, warnings } = flattenSettings({
    semantic: { language: 'zh', tier: ['medium'] },
  });
  assert.equal(slots['SUNSHINEX_LANGUAGE'], 'zh', '非法值不影响其余键装载');
  assert.equal(slots['SUNSHINEX_TIER'], undefined, '非法值被忽略不落槽');
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]!.includes('tier'), '告警指明非法值键名');
});

test('applySettings：只填缺省——已导出环境变量不被覆盖，返回 loaded 与 warnings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-apply-'));
  const prevLang = process.env.SUNSHINEX_LANGUAGE;
  const prevTier = process.env.SUNSHINEX_TIER;
  const prevKbBackend = process.env.SUNSHINEX_KB_BACKEND;
  try {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({
      language: 'from-settings',
      tier: 'medium',
      kbBackend: 'from-semantic',
    }));
    process.env.SUNSHINEX_LANGUAGE = 'from-shell';
    delete process.env.SUNSHINEX_TIER;
    delete process.env.SUNSHINEX_KB_BACKEND;
    const { loaded, warnings } = applySettings(file);
    assert.equal(process.env.SUNSHINEX_LANGUAGE, 'from-shell', '已导出环境变量不被覆盖（顺序即优先级）');
    assert.equal(process.env.SUNSHINEX_TIER, 'medium', '缺失槽由语义键填充');
    assert.equal(process.env.SUNSHINEX_KB_BACKEND, 'from-semantic', '缺失槽由语义键填充');
    assert.equal(loaded, 2, 'loaded 仅计实际写入的缺失槽(language 被 shell 层占槽不计)');
    assert.deepEqual(warnings, []);
  } finally {
    if (prevLang === undefined) delete process.env.SUNSHINEX_LANGUAGE; else process.env.SUNSHINEX_LANGUAGE = prevLang;
    if (prevTier === undefined) delete process.env.SUNSHINEX_TIER; else process.env.SUNSHINEX_TIER = prevTier;
    if (prevKbBackend === undefined) delete process.env.SUNSHINEX_KB_BACKEND; else process.env.SUNSHINEX_KB_BACKEND = prevKbBackend;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('applySettings：settings.json 缺失静默返回 loaded=0 空告警（D7）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-apply-missing-'));
  try {
    assert.deepEqual(applySettings(path.join(dir, 'settings.json')), { loaded: 0, warnings: [] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadProjectSettings：项目级路径 = <root>/.sunshinex/settings.json', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-proj-'));
  try {
    assert.equal(loadProjectSettings(root), path.join(root, '.sunshinex', 'settings.json'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('loadGlobalSettings：全局路径 = userConfigDir()/settings.json（家目录重定向生效）', () => {
  // HOME 重定向到临时目录：测试不触碰真实用户家目录（os.homedir 在 POSIX 读 $HOME、Windows 读 USERPROFILE）
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-home-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  try {
    assert.equal(loadGlobalSettings(), path.join(fakeHome, '.sunshinex', 'settings.json'));
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('两级 settings 装载·三层优先级链：shell > 项目 settings > 全局 settings（只填缺省，顺序即优先级）', () => {
  // HOME/USERPROFILE 双变量重定向临时家目录：测试不触碰真实用户家目录（win32 data-dir 三失败先例）
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-chain-home-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-chain-proj-'));
  const prev: Record<string, string | undefined> = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    SUNSHINEX_TIER: process.env.SUNSHINEX_TIER,
    SUNSHINEX_LANGUAGE: process.env.SUNSHINEX_LANGUAGE,
    SUNSHINEX_KB_BACKEND: process.env.SUNSHINEX_KB_BACKEND,
  };
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  // 先清空三层相关槽：排除 shell 真实环境/前序用例残留，断言只反映本用例布置
  delete process.env.SUNSHINEX_TIER;
  delete process.env.SUNSHINEX_LANGUAGE;
  delete process.env.SUNSHINEX_KB_BACKEND;
  try {
    // ① shell 层（最高）：预导出变量压过一切文件层
    process.env.SUNSHINEX_TIER = 'shell-top';
    // ② 项目 settings 层：语义键承载 language（与全局层同槽对垒；baseUrl 键 2026-10-28 退役，抽查键换 language）
    fs.mkdirSync(path.join(proj, '.sunshinex'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.sunshinex', 'settings.json'), JSON.stringify({
      language: 'from-project-settings',
    }));
    // ③ 全局 settings 层：同槽兜底 + 未配置槽语义键兜底
    fs.mkdirSync(path.join(fakeHome, '.sunshinex'), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.sunshinex', 'settings.json'), JSON.stringify({
      tier: 'from-global-settings',
      kbBackend: 'from-global-only',
    }));
    // 按入口真实顺序装载（cli/index.ts 与 index.ts 同款）：只填缺省，装载顺序即优先级
    applySettings(loadProjectSettings(proj));
    applySettings(loadGlobalSettings());
    assert.equal(process.env.SUNSHINEX_TIER, 'shell-top', '① shell 预导出最高，settings 语义键不覆盖');
    assert.equal(process.env.SUNSHINEX_LANGUAGE, 'from-project-settings', '② 项目 settings 胜全局 settings');
    assert.equal(process.env.SUNSHINEX_KB_BACKEND, 'from-global-only', '③ 全局 settings 兜底项目未配置槽');
  } finally {
    for (const [key, val] of Object.entries(prev)) {
      if (val === undefined) delete process.env[key]; else process.env[key] = val;
    }
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(proj, { recursive: true, force: true });
  }
});

test('language 槽（D9）：settings language:"zh" 填 SUNSHINEX_LANGUAGE；shell 已导出时不被覆盖', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-lang-'));
  const prevLang = process.env.SUNSHINEX_LANGUAGE;
  try {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ language: 'zh' }));
    delete process.env.SUNSHINEX_LANGUAGE;
    applySettings(file);
    assert.equal(process.env.SUNSHINEX_LANGUAGE, 'zh', '语义键落入 language 新槽');

    process.env.SUNSHINEX_LANGUAGE = 'en';
    applySettings(file);
    assert.equal(process.env.SUNSHINEX_LANGUAGE, 'en', 'shell 已导出时保持（只填缺省语义，回退链由调用点 ?? 承载）');
  } finally {
    if (prevLang === undefined) delete process.env.SUNSHINEX_LANGUAGE; else process.env.SUNSHINEX_LANGUAGE = prevLang;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SEMANTIC_KEYS 全表钉子：46 键、槽名规范、providers/channels 密钥不进表（密钥内联进条目，2026-11-22 推翻 D6）', () => {
  const entries = Object.entries(SEMANTIC_KEYS);
  assert.equal(entries.length, 46, '可配置变量全量语义化：新增/删除键必须同步本表与 MANUAL.md 模板（2026-11-21 增 archiveRetentionDays；2026-11-22 增 embeddingApiKey/websearchApiKey——env 分组退役，非 provider 密钥转正语义键；增 channelsDir——通道持久化容器目录，2026-11-22 用户裁定；2026-12-06 增 voiceInput——桌面语音输入，2026-12-05；2026-12-17 退 transcribeProvider/transcribeModel——voiceModels 结构化键取代；2026-12-17 增 subagentModel/subagentReasoningEffort——子智能体模型与思考强度覆写，留空=跟随主对话；2026-12-21 增 networkPolicy——exec 网络出站策略总闸，opt-in 红线：仅 on 启用，其余含缺席=关；增 maxWakeChain——连续自动唤醒上限，触顶停链 notice「auto-wake limit reached」随 GUI 语言渲染；2026-12-24 增 toolOutputLimit/toolOutputPreview——工具输出截断阈值与预览长度，设置页可调）');
  assert.equal(SEMANTIC_KEYS['toolOutputLimit'], 'SUNSHINEX_TOOL_OUTPUT_LIMIT', '工具输出截断阈值语义键');
  assert.equal(SEMANTIC_KEYS['toolOutputPreview'], 'SUNSHINEX_TOOL_OUTPUT_PREVIEW', '工具输出预览长度语义键');
  assert.equal(SEMANTIC_KEYS['voiceInput'], 'SUNSHINEX_VOICE_INPUT', '桌面语音输入总闸语义键（on 时输入框显语音钮，生效还需 voiceModels 有 enabled 条目，2026-12-05）');
  assert.equal(SEMANTIC_KEYS['transcribeProvider'], undefined, 'transcribeProvider 已退役（2026-12-17）：voiceModels 结构化键取代 providers 条目间接模式');
  assert.equal(SEMANTIC_KEYS['transcribeModel'], undefined, 'transcribeModel 已退役（2026-12-17）：条目 model 字段取代，零缺省模型');
  assert.equal(SEMANTIC_KEYS['voiceModels'], undefined, 'voiceModels 结构化键不经语义键表（形状裁决在 config/voice-models）');
  assert.equal(SEMANTIC_KEYS['archiveRetentionDays'], 'SUNSHINEX_ARCHIVE_RETENTION_DAYS', '归档保留天数语义键（daemon 每日清扫过期归档，0=永不；2026-11-21）');
  assert.equal(SEMANTIC_KEYS['sunxDir'], 'SUNSHINEX_SUNX_DIR', 'Sunx 持久化域容器目录可指定（2026-11-15 sunx P3：一 Sunx 一持久化项目域）');
  assert.equal(SEMANTIC_KEYS['channelsDir'], 'SUNSHINEX_CHANNELS_DIR', '通道持久化容器目录可指定（2026-11-22 用户裁定「路径设置页增加 channels 路径」：一聊天一域，新建域落新容器）');
  for (const [key, slot] of entries) {
    assert.match(slot, /^SUNSHINEX_[A-Z0-9_]+$/, `${key} 槽名须为 SUNSHINEX_* 规范形态`);
  }
  assert.equal(SEMANTIC_KEYS['shell'], 'SUNSHINEX_SHELL');
  assert.equal(SEMANTIC_KEYS['globalAgents'], 'SUNSHINEX_GLOBAL_AGENTS', '全局约定目录语义键（B-P0 3/9：SUNSHINE.md→AGENTS.md 硬切零迁移，2026-12-14）');
  assert.equal('globalSunshine' in SEMANTIC_KEYS, false, '旧键零兼容：globalSunshine 不得残留语义键表');
  assert.equal(SEMANTIC_KEYS['autoMemory'], 'SUNSHINEX_AUTO_MEMORY');
  assert.equal(SEMANTIC_KEYS['agentTeams'], 'SUNSHINEX_AGENT_TEAMS');
  assert.equal(SEMANTIC_KEYS['terminalDock'], 'SUNSHINEX_TERMINAL_DOCK', '终端下栏开关语义键（GUI 主对话 composer 底部终端 dock 显能，2026-11-10）');
  assert.equal(SEMANTIC_KEYS['learnedSkillLimit'], 'SUNSHINEX_LEARNED_SKILL_LIMIT');
  assert.equal(SEMANTIC_KEYS['memoryIdleKickMs'], 'SUNSHINEX_MEMORY_IDLE_KICK_MS');
  assert.equal(SEMANTIC_KEYS['stepDigestTotalChars'], 'SUNSHINEX_MEMORY_STEP_DIGEST_TOTAL_CHARS');
  assert.equal(SEMANTIC_KEYS['projectsDir'], 'SUNSHINEX_PROJECTS_DIR', '项目数据根可指定（数据不必落家目录所在盘）');
  assert.equal(SEMANTIC_KEYS['maxSteps'], 'SUNSHINEX_MAX_STEPS', '长任务终止：Reactor 步数上限');
  assert.equal(SEMANTIC_KEYS['maxLoopIterations'], 'SUNSHINEX_MAX_LOOP_ITERATIONS', '长任务终止：Loop 修正环轮数上限');
  assert.equal(SEMANTIC_KEYS['maxGraphNodes'], 'SUNSHINEX_MAX_GRAPH_NODES', '长任务终止：Graph 节点步上限');
  assert.equal(SEMANTIC_KEYS['maxWakeChain'], 'SUNSHINEX_MAX_WAKE_CHAIN', '长任务终止：连续自动唤醒上限（2026-12-21，触顶停链）');
  assert.equal(SEMANTIC_KEYS['maxTokens'], 'SUNSHINEX_MAX_TOKENS', '长任务终止：主链 token 硬顶（缺省不设，预算是兜底不是限制）');
  assert.equal(SEMANTIC_KEYS['compactionThreshold'], 'SUNSHINEX_COMPACTION_THRESHOLD', '长任务终止：上下文压缩阈值（% 占用，缺省 80，[10,95] 硬限）');
  assert.equal(SEMANTIC_KEYS['subagentTokenCap'], 'SUNSHINEX_SUBAGENT_TOKEN_CAP', '长任务终止：子智能体 token 硬顶（独享值，不继承主链剩余）');
  assert.equal(SEMANTIC_KEYS['teamTokenCap'], 'SUNSHINEX_TEAM_TOKEN_CAP', '长任务终止：团队 token 硬顶（G8c 终审 C）');
  assert.equal(SEMANTIC_KEYS['embeddingApiKey'], 'SUNSHINEX_EMBEDDING_API_KEY', '嵌入密钥语义键（2026-11-22 env 分组退役转正）');
  assert.equal(SEMANTIC_KEYS['websearchApiKey'], 'SUNSHINEX_BING_API_KEY', '网页搜索密钥语义键（槽名沿用旧 BING 名，下游读取零改动）');
  assert.equal(SEMANTIC_KEYS['providers'], undefined, 'providers 结构化键不经语义键表（形状裁决在 config/providers）');
  assert.equal(SEMANTIC_KEYS['channels'], undefined, 'channels 结构化键不经语义键表（形状裁决在 config/channels）');
  assert.equal(SEMANTIC_KEYS['reasoningEffort'], 'SUNSHINEX_REASONING_EFFORT', '思考强度语义键（--effort/--model effort 会话参数链）');
  assert.equal(SEMANTIC_KEYS['subagentModel'], 'SUNSHINEX_SUBAGENT_MODEL', '子智能体模型覆写语义键（留空=跟随主对话）');
  assert.equal(SEMANTIC_KEYS['subagentReasoningEffort'], 'SUNSHINEX_SUBAGENT_REASONING_EFFORT', '子智能体思考强度覆写语义键（留空=跟随主对话）');
  assert.equal(SEMANTIC_KEYS['dataDir'], undefined, 'dataDir 不存在：不隔离的整目录直指口不进用户配置面（只留环境变量给开发与测试）');
  assert.equal(SEMANTIC_KEYS['structuredOutput'], undefined, 'structuredOutput 不存在：function calling 恒开、无结构化输出开关');
  assert.equal(SEMANTIC_KEYS['model'], undefined, 'model 已退役（2026-10-28 spec §15）：providers 列表唯一事实源');
  assert.equal(SEMANTIC_KEYS['baseUrl'], undefined, 'baseUrl 已退役：providers 条目自带 baseUrl');
  assert.equal(SEMANTIC_KEYS['modelSmall'], undefined, 'modelSmall 已退役：models 条目 tier:"small" 标注');
  assert.equal(SEMANTIC_KEYS['modelMedium'], undefined, 'modelMedium 已退役：models 条目 tier:"medium" 标注');
  assert.equal(SEMANTIC_KEYS['modelLarge'], undefined, 'modelLarge 已退役：models 条目 tier:"large" 标注');
  assert.equal(SEMANTIC_KEYS['networkPolicy'], 'SUNSHINEX_NETWORK_POLICY', 'exec 网络出站策略总闸语义键（opt-in 红线：仅 on 启用，其余含缺席=关；隔离路线 3，2026-12-21）');
});

/**
 * 去兼容清理（2026-10-29）：退役键专属指引面（RETIRED_KEYS）整体删除——历史退役键
 * （dataDir/structuredOutput/model 系五键）与拼错键同判：通用未知键告警、绝不落槽。
 */
test('flattenSettings：历史退役键走通用未知键告警、不落槽（专属指引面已删）', () => {
  for (const [key, slot] of [
    ['dataDir', 'SUNSHINEX_DATA_DIR'],
    ['structuredOutput', 'SUNSHINEX_STRUCTURED_OUTPUT'],
    ['model', 'SUNSHINEX_MODEL'],
    ['baseUrl', 'SUNSHINEX_BASE_URL'],
    ['modelSmall', 'SUNSHINEX_MODEL_SMALL'],
    ['modelMedium', 'SUNSHINEX_MODEL_MEDIUM'],
    ['modelLarge', 'SUNSHINEX_MODEL_LARGE'],
  ] as Array<[string, string]>) {
    assert.equal((SEMANTIC_KEYS as Record<string, unknown>)[key], undefined, `${key} 不在语义键面`);
    const r = flattenSettings({ semantic: { [key]: 'x' } });
    assert.equal(r.slots[slot], undefined, `${key} 绝不落槽`);
    assert.equal(r.warnings.length, 1, `${key} 恰一条告警`);
    assert.ok(r.warnings[0]!.includes('未知语义键'), `${key} 告警=通用未知键口径`);
    assert.ok(r.warnings[0]!.includes(key), '告警指名键');
  }
});

test('空串等价未配置：语义键空串不落槽（模板占位安全）', () => {
  const { slots, warnings } = flattenSettings({
    semantic: { shell: '', autoMemory: '', learnedSkillLimit: '', websearchApiKey: '', embeddingApiKey: 'sk-embed' },
  });
  assert.equal(slots['SUNSHINEX_SHELL'], undefined, '语义键空串不落槽');
  assert.equal(slots['SUNSHINEX_AUTO_MEMORY'], undefined, '空串不得触发 on|off fail-fast');
  assert.equal(slots['SUNSHINEX_LEARNED_SKILL_LIMIT'], undefined, '空串不得触发整数 fail-fast');
  assert.equal(slots['SUNSHINEX_BING_API_KEY'], undefined, 'websearchApiKey 空串不落槽');
  assert.equal(slots['SUNSHINEX_EMBEDDING_API_KEY'], 'sk-embed', '非空语义键照常落槽');
  assert.deepEqual(warnings, []);
});

test('parseSettingsFile：JSONC 注释容忍——// 与 /* */ 注释、UTF-8 BOM（MANUAL.md 模板可原样照抄）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-jsonc-'));
  try {
    const file = path.join(dir, 'settings.json');
    // 与 MANUAL.md 模板同形态：段标题行注释 + 行尾注释 + 跨行块注释 + 字符串内 //（真实 URL）
    fs.writeFileSync(file, [
      '{',
      '  "version": 1,',
      '  // ── 模型 ──',
      '  "model": "glm-5.3-flash",        // 主模型（任意 OpenAI 协议兼容模型）',
      '  "baseUrl": "https://open.bigmodel.cn/api/coding/paas/v4",  // 字符串里的 // 是普通字符，不是注释',
      '  /* 块注释',
      '     可跨行 */',
      '  "tier": "medium"',
      '}',
    ].join('\n'));
    const doc = parseSettingsFile(file);
    assert.ok(doc, '带注释的 JSONC 文档应可解析（模板即契约）');
    assert.equal(doc.semantic['model'], 'glm-5.3-flash', '行尾注释不得吃掉键值');
    assert.equal(
      doc.semantic['baseUrl'],
      'https://open.bigmodel.cn/api/coding/paas/v4',
      '字符串内的 // 绝不能被当注释截断（正则剥离式实现的头号事故）',
    );
    assert.equal(doc.semantic['tier'], 'medium', '块注释后的键照常取到');

    const bomFile = path.join(dir, 'settings-bom.json');
    fs.writeFileSync(bomFile, '\uFEFF' + JSON.stringify({ model: 'glm-5.3-flash' }));
    const docBom = parseSettingsFile(bomFile);
    assert.ok(docBom, '带 UTF-8 BOM 的文档（Windows 记事本存盘形态）应可解析');
    assert.equal(docBom.semantic['model'], 'glm-5.3-flash');

    const missingComma = path.join(dir, 'settings-missing-comma.json');
    fs.writeFileSync(missingComma, '{ "model": "x" "tier": "medium" }');
    assert.throws(() => parseSettingsFile(missingComma), (err: unknown) => {
      // P4d 批I 钉面轮换：§十 结构化改造后 err.message=词库 en 规范串（原中文串迁入 settings.load.error.parseFailed zh 值）
      const msg = err instanceof Error ? err.message : String(err);
      return msg.includes(missingComma) && msg.includes('malformed JSON');
    }, '容忍注释与尾随逗号，但真缺分隔符仍须 fail-fast 并带路径');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
