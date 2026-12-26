/**
 * 外置智能体配置（settings.json 结构化键 externalAgents）：只读全局档（防项目档注入本机命令，
 * channels 全局豁免同裁定）。条目 = preset 缺省 + 用户逐键覆盖；宽容解析（voiceModels 同律：
 * 形状坏跳条目不炸装载、逐条告警）。prompt 投递约定：args 占位符 {prompt}=argv、{promptFile}=临时
 * 简报文件、皆无（cli）=stdin；acp 无占位符概念。
 */
import { homeDir } from './env';
import { loadGlobalSettings, parseSettingsFile } from './settings';
import type { ExternalSessionOptions } from '../types';

export type ExternalTransport = 'cli' | 'acp';

export type ExternalDialect = 'text' | 'claude-stream-json' | 'codex-jsonl' | 'acp';

/** 解析产物条目（文件结构镜像 + 归一）：approval 缺省/非法归 'ask'，enabled 缺省 true（非布尔告警归 true）。
 *  description 一句话用途说明供模型选实例；probeArgs 登录态探测参数、loginHint 登录指引（目录/向导面消费）；
 *  resumeArgs 续跑参数模板（§5.7）：{session} 占位替换为已登记 session id，缺席=该条目不可续跑
 *  （text/acp 条目预置不给——方言不产出 session id）。 */
export interface ExternalAgentSpec {
  id: string;
  name: string;
  description?: string;
  transport: ExternalTransport;
  command: string;
  args: string[];
  dialect: ExternalDialect;
  approval?: 'ask' | 'deny' | 'allow';
  resumeArgs?: string[];
  env?: Record<string, string>;
  loginHint?: string;
  probeArgs?: string[];
  /** 会话默认档位（仅 acp 传输消费：session/new 后立即 configure；cli 条目无效果） */
  model?: string;
  mode?: string;
  config?: Record<string, string | boolean>;
  /** 登记来源元信息（registry 目录 id + 版本钉定，entry-only——preset 表不承载） */
  registry?: { id: string; version: string };
  enabled: boolean;
}

/** 预置条目形状：用户条目写 `{ id, preset: <表键> }` 即展开为该组缺省，再逐键覆盖 */
export interface ExternalAgentPreset {
  name: string;
  transport: ExternalTransport;
  command: string;
  args: string[];
  dialect: ExternalDialect;
  loginHint: string;
  resumeArgs?: string[];
  /** 预置 env 缺省（entry env 逐键覆盖，解析产物 entry.env 即合并结果；~/$ENV: 展开仍延迟 spawn 面） */
  env?: Record<string, string>;
}

/** daemon AGENT_ID_RE 同款：字母/数字开头，其后字母/数字/_/- */
const AGENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** 条目合法键全表：表外散键点名告警（flattenSettings 未知键同律——拼错字段如 enabledNote 静默失效最难排查） */
const KNOWN_ENTRY_KEYS: ReadonlySet<string> = new Set([
  'id', 'preset', 'name', 'description', 'transport', 'command', 'args', 'resumeArgs',
  'dialect', 'approval', 'env', 'loginHint', 'probeArgs', 'model', 'mode', 'config', 'registry', 'enabled',
]);

/** 13 家 ACP 通用登录提示（首跑各 CLI 自带登录引导；claude-acp/codex-acp 两家已知登录命令单独钉定） */
const ACP_LOGIN_HINT_GENERIC = 'sign in on first run (follow the CLI prompt)';

/** 二十家预置（表值即产品缺省：cli 家族按各上游默认安装的命令行形态钉定，acp 本地命令家族按各自 ACP 适配命令钉定；
 *  13 家 npx ACP 家族版本钉 2026-12-25 Registry 快照；resumeArgs 续跑缺省仅 codex/claude-code 两家
 *  （2026-12-19 用户裁定，§3.3）——session id 捕获源分别为 thread.started thread_id 与 result 行 session_id，
 *  其余十八家缺席=不可续跑） */
export const EXTERNAL_AGENT_PRESETS: Readonly<Record<string, ExternalAgentPreset>> = {
  codex:         { name: 'Codex',           transport: 'cli', command: 'codex',    args: ['exec', '--json', '-'], dialect: 'codex-jsonl',        loginHint: 'codex login', resumeArgs: ['exec', 'resume', '{session}', '--json', '-'] },
  'claude-code': { name: 'Claude Code',     transport: 'cli', command: 'claude',   args: ['-p', '--output-format', 'stream-json', '--verbose'], dialect: 'claude-stream-json', loginHint: 'claude auth login', resumeArgs: ['-p', '--resume', '{session}', '--output-format', 'stream-json', '--verbose'] },
  opencode:      { name: 'OpenCode',        transport: 'cli', command: 'opencode', args: ['run', '{prompt}'],    dialect: 'text',               loginHint: 'opencode auth login' },
  dsh:           { name: 'DeepSeek Harness',transport: 'acp', command: 'dsh',      args: ['--profile', 'acp'],   dialect: 'acp',                loginHint: 'dsh-acp login (or set DEEPSEEK_API_KEY)' },
  antigravity:   { name: 'Antigravity',     transport: 'acp', command: 'antigravity', args: ['acp', '--process-per-session'], dialect: 'acp', loginHint: 'sign in with Google on first session' },
  grok:          { name: 'Grok Build',      transport: 'acp', command: 'grok',     args: ['acp'],                dialect: 'acp',                loginHint: 'sign in via Grok settings (or env key)' },
  glm:           { name: 'GLM Agent',       transport: 'acp', command: 'glm-acp-agent', args: [],                dialect: 'acp',                loginHint: 'set GLM API key' },
  'claude-acp':  { name: 'Claude ACP',      transport: 'acp', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'], dialect: 'acp', loginHint: 'claude auth login', env: { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '0' } },
  'codex-acp':   { name: 'Codex ACP',       transport: 'acp', command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp@2.18.0'], dialect: 'acp', loginHint: 'codex login' },
  gemini:        { name: 'Gemini CLI',      transport: 'acp', command: 'npx', args: ['-y', '@google/gemini-cli@0.74.1', '--acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
  copilot:       { name: 'GitHub Copilot',  transport: 'acp', command: 'npx', args: ['-y', '@github/copilot@1.0.129', '--acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
  'qwen-code':   { name: 'Qwen Code',       transport: 'acp', command: 'npx', args: ['-y', '@qwen-code/qwen-code@0.31.1', '--acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
  'kimi-code':   { name: 'Kimi Code',       transport: 'acp', command: 'npx', args: ['-y', '@moonshotai/kimi-code@2.11.0', 'acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
  cline:         { name: 'Cline',           transport: 'acp', command: 'npx', args: ['-y', 'cline@3.0.77', '--acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
  auggie:        { name: 'Auggie',          transport: 'acp', command: 'npx', args: ['-y', '@augmentcode/auggie@1.3.1', '--acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC, env: { AUGMENT_DISABLE_AUTO_UPDATE: '1' } },
  droid:         { name: 'Droid',           transport: 'acp', command: 'npx', args: ['-y', 'droid@1.42.0', 'exec', '--output-format', 'acp-daemon'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC, env: { DROID_DISABLE_AUTO_UPDATE: 'true', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' } },
  kilo:          { name: 'Kilo Code',       transport: 'acp', command: 'npx', args: ['-y', '@kilocode/cli@7.8.32', 'acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
  qoder:         { name: 'Qoder',           transport: 'acp', command: 'npx', args: ['-y', '@qoder-ai/qodercli@1.2.5', '--acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
  'pi-acp':      { name: 'Pi ACP',          transport: 'acp', command: 'npx', args: ['-y', 'pi-acp@0.36.0'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
  'minimax-code':{ name: 'MiniMax Code',    transport: 'acp', command: 'npx', args: ['-y', '@minimax-ai/code-acp@0.9.2', 'acp'], dialect: 'acp', loginHint: ACP_LOGIN_HINT_GENERIC },
};

export interface LoadedExternalAgents {
  entries: ExternalAgentSpec[];
  warnings: string[];
}

/** 串字段取面：trim 后非空才收（空串/非串=缺席）——voiceModels name/baseUrl/model 同口径 */
function trimmedStringField(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** transport 取面：'cli'|'acp'；显式值非法告警弃值（有效值=preset 缺省 ?? 'cli'） */
function transportOf(raw: unknown, fallback: ExternalTransport | undefined, label: string, origin: string, warnings: string[]): ExternalTransport {
  if (raw === undefined) return fallback ?? 'cli';
  if (raw === 'cli' || raw === 'acp') return raw;
  warnings.push(`settings.json externalAgents.${label} transport 须为 'cli'|'acp'（${origin}），已忽略`);
  return fallback ?? 'cli';
}

/** dialect 取面：四方言闭集；显式值非法告警弃值（有效值=preset 缺省 ?? 'text'） */
function dialectOf(raw: unknown, fallback: ExternalDialect | undefined, label: string, origin: string, warnings: string[]): ExternalDialect {
  if (raw === undefined) return fallback ?? 'text';
  if (raw === 'text' || raw === 'claude-stream-json' || raw === 'codex-jsonl' || raw === 'acp') return raw;
  warnings.push(`settings.json externalAgents.${label} dialect 须为 'text'|'claude-stream-json'|'codex-jsonl'|'acp'（${origin}），已忽略`);
  return fallback ?? 'text';
}

/** approval 取面：'ask'|'deny'|'allow'，缺省 'ask'；非法值告警归缺省 */
function approvalOf(raw: unknown, label: string, origin: string, warnings: string[]): 'ask' | 'deny' | 'allow' {
  if (raw === undefined) return 'ask';
  if (raw === 'ask' || raw === 'deny' || raw === 'allow') return raw;
  warnings.push(`settings.json externalAgents.${label} approval 须为 'ask'|'deny'|'allow'（${origin}），已归缺省 'ask'`);
  return 'ask';
}

/** args 取面：字符串数组；缺席沿用 preset（拷贝防共享可变引用），非法告警弃值 */
function argsOf(raw: unknown, fallback: string[] | undefined, label: string, origin: string, warnings: string[]): string[] {
  if (raw === undefined) return fallback !== undefined ? [...fallback] : [];
  if (Array.isArray(raw) && raw.every((x) => typeof x === 'string')) return raw as string[];
  warnings.push(`settings.json externalAgents.${label} args 须为字符串数组（${origin}），已忽略`);
  return fallback !== undefined ? [...fallback] : [];
}

/** resumeArgs 取面（args 同口径三态）：缺席沿用 preset（可缺席=不可续跑，不兜底空数组——缺席语义
 *  即 §5.7 的不可续跑判据），非法告警弃值归 preset 缺省/缺席 */
function resumeArgsOf(raw: unknown, fallback: string[] | undefined, label: string, origin: string, warnings: string[]): string[] | undefined {
  if (raw === undefined) return fallback !== undefined ? [...fallback] : undefined;
  if (Array.isArray(raw) && raw.every((x) => typeof x === 'string')) return raw as string[];
  warnings.push(`settings.json externalAgents.${label} resumeArgs 须为字符串数组（${origin}），已忽略`);
  return fallback !== undefined ? [...fallback] : undefined;
}

/** env 记录展开（spawn 消费面单点，runner/acp 注入前调用）：`~`（含 `~/` 前缀）→ 用户家目录
 *  （homeDir 单点：HOME 显式优先，测试夹具/可移植部署同路）、`$ENV:NAME` → process.env 取值
 *  （缺失按空串——密钥缺失的兜底归外置命令自身）；其余原样。配置面只保留盘上原样值并做缺引用
 *  告警（见 parseExternalAgentsAll）——展开延迟到注入时刻，GUI 编辑回写才不实化密钥 */
export function expandExternalAgentEnv(env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === '~' || v.startsWith('~/')) out[k] = homeDir() + v.slice(1);
    else if (v.startsWith('$ENV:')) out[k] = process.env[v.slice('$ENV:'.length)] ?? '';
    else out[k] = v;
  }
  return out;
}

/** 单级解析：逐条目宽容校验，形状坏跳过（装配面宁可少配不可错配）；同名重复幂等去重（保留首条）。
 *  同 preset 可多条目（id 自由命名，spec §3.3 多实例），写面仅校验同 id 重复——preset 只承载缺省，id 是本清单主键。 */
export function parseExternalAgentsAll(raw: unknown, origin: string): LoadedExternalAgents {
  const warnings: string[] = [];
  const entries: ExternalAgentSpec[] = [];
  if (raw === undefined) return { entries, warnings };
  if (!Array.isArray(raw)) {
    warnings.push(`settings.json externalAgents 须为数组（${origin}），该键已忽略`);
    return { entries, warnings };
  }
  const seen = new Set<string>();
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      warnings.push(`settings.json externalAgents 条目须为对象（${origin}），已跳过`);
      continue;
    }
    const e = item as Record<string, unknown>;
    const id = typeof e['id'] === 'string' ? e['id'].trim() : '';
    if (id === '') {
      warnings.push(`settings.json externalAgents 条目缺 id（${origin}），已跳过`);
      continue;
    }
    if (!AGENT_ID_RE.test(id)) {
      warnings.push(`settings.json externalAgents.${id} id 词法非法（${origin}），已跳过`);
      continue;
    }
    if (seen.has(id)) {
      warnings.push(`settings.json externalAgents.${id} 同名重复（${origin}），保留首条`);
      continue;
    }
    // preset：表内取缺省再逐键覆盖；表外（含非串）→ 告警跳条目
    let preset: ExternalAgentPreset | undefined;
    if (e['preset'] !== undefined) {
      const presetName = typeof e['preset'] === 'string' ? e['preset'].trim() : JSON.stringify(e['preset']);
      preset = typeof e['preset'] === 'string' ? EXTERNAL_AGENT_PRESETS[presetName] : undefined;
      if (preset === undefined) {
        warnings.push(`settings.json externalAgents.${id} preset '${presetName}' 不在预置表（${origin}），该条目已跳过`);
        continue;
      }
    }
    const explicitCommand = trimmedStringField(e['command']);
    if (e['command'] !== undefined && explicitCommand === undefined) {
      warnings.push(`settings.json externalAgents.${id} command 须为非空字符串（${origin}），已忽略`);
    }
    const command = explicitCommand ?? preset?.command;
    if (command === undefined) {
      warnings.push(`settings.json externalAgents.${id} 缺 command（无 preset 时必备）（${origin}），该条目已跳过`);
      continue;
    }
    seen.add(id);
    for (const key of Object.keys(e)) {
      if (!KNOWN_ENTRY_KEYS.has(key)) warnings.push(`settings.json externalAgents.${id} 未知键 ${key}（${origin}），已忽略`);
    }
    const name = trimmedStringField(e['name']) ?? preset?.name ?? id;
    let description: string | undefined;
    if (e['description'] !== undefined) {
      description = trimmedStringField(e['description']);
      if (description === undefined) warnings.push(`settings.json externalAgents.${id} description 须为非空字符串（${origin}），已忽略`);
    }
    const transport = transportOf(e['transport'], preset?.transport, id, origin, warnings);
    const dialect = dialectOf(e['dialect'], preset?.dialect, id, origin, warnings);
    const args = argsOf(e['args'], preset?.args, id, origin, warnings);
    const resumeArgs = resumeArgsOf(e['resumeArgs'], preset?.resumeArgs, id, origin, warnings);
    const approval = approvalOf(e['approval'], id, origin, warnings);
    let entryEnv: Record<string, string> | undefined;
    if (e['env'] !== undefined) {
      const rawEnv = e['env'];
      if (typeof rawEnv !== 'object' || rawEnv === null || Array.isArray(rawEnv)) {
        warnings.push(`settings.json externalAgents.${id} env 须为对象（${origin}），已忽略`);
      } else {
        const kept: Record<string, string> = {};
        for (const [k, v] of Object.entries(rawEnv)) {
          if (typeof v !== 'string') {
            warnings.push(`settings.json externalAgents.${id} env.${k} 须为字符串（${origin}），已忽略`);
            continue;
          }
          // 原样保留（~/$ENV: 展开在 spawn 消费面 expandExternalAgentEnv）；缺引用此处仅告警
          // （配置时可见，值不折叠——GET 回显原始引用，GUI 编辑回写不实化密钥）
          if (v.startsWith('$ENV:') && process.env[v.slice('$ENV:'.length)] === undefined) {
            warnings.push(`settings.json externalAgents.${id} env ${v} 未在环境定义（${origin}），运行期将按空串展开`);
          }
          kept[k] = v;
        }
        if (Object.keys(kept).length > 0) entryEnv = kept; // 空对象=缺席（voiceModels params 同律）
      }
    }
    // env 合并：preset 键为缺省、entry 键逐键覆盖（合并产物即 entry.env；~/$ENV: 展开仍延迟 spawn 面）；
    // 两侧全缺席=undefined，空产物归缺席
    const mergedEnv = preset?.env !== undefined || entryEnv !== undefined ? { ...(preset?.env ?? {}), ...(entryEnv ?? {}) } : undefined;
    const env = mergedEnv !== undefined && Object.keys(mergedEnv).length > 0 ? mergedEnv : undefined;
    let loginHint: string | undefined = preset?.loginHint;
    if (e['loginHint'] !== undefined) {
      const explicit = trimmedStringField(e['loginHint']);
      if (explicit === undefined) warnings.push(`settings.json externalAgents.${id} loginHint 须为非空字符串（${origin}），已忽略`);
      else loginHint = explicit;
    }
    let probeArgs: string[] | undefined;
    if (e['probeArgs'] !== undefined) {
      if (Array.isArray(e['probeArgs']) && e['probeArgs'].every((x) => typeof x === 'string')) probeArgs = e['probeArgs'] as string[];
      else warnings.push(`settings.json externalAgents.${id} probeArgs 须为字符串数组（${origin}），已忽略`);
    }
    let model: string | undefined;
    if (e['model'] !== undefined) {
      model = trimmedStringField(e['model']);
      if (model === undefined) warnings.push(`settings.json externalAgents.${id} model 须为非空字符串（${origin}），已忽略`);
    }
    let mode: string | undefined;
    if (e['mode'] !== undefined) {
      mode = trimmedStringField(e['mode']);
      if (mode === undefined) warnings.push(`settings.json externalAgents.${id} mode 须为非空字符串（${origin}），已忽略`);
    }
    let config: Record<string, string | boolean> | undefined;
    if (e['config'] !== undefined) {
      const rawConfig = e['config'];
      if (typeof rawConfig !== 'object' || rawConfig === null || Array.isArray(rawConfig)) {
        warnings.push(`settings.json externalAgents.${id} config 须为对象（${origin}），已忽略`);
      } else {
        const kept: Record<string, string | boolean> = {};
        for (const [k, v] of Object.entries(rawConfig)) {
          if (typeof v === 'string' || typeof v === 'boolean') kept[k] = v;
          else warnings.push(`settings.json externalAgents.${id} config.${k} 须为 string 或 boolean（${origin}），已忽略`);
        }
        if (Object.keys(kept).length > 0) config = kept; // 空对象=缺席（env 同律）
      }
    }
    let registry: { id: string; version: string } | undefined;
    if (e['registry'] !== undefined) {
      const rawRegistry = e['registry'];
      const rec = typeof rawRegistry === 'object' && rawRegistry !== null && !Array.isArray(rawRegistry)
        ? (rawRegistry as Record<string, unknown>)
        : undefined;
      const rid = rec !== undefined ? trimmedStringField(rec['id']) : undefined;
      const rVersion = rec !== undefined ? trimmedStringField(rec['version']) : undefined;
      if (rid === undefined || rVersion === undefined) {
        warnings.push(`settings.json externalAgents.${id} registry 须为含非空串 id/version 的对象（${origin}），已忽略`);
      } else {
        registry = { id: rid, version: rVersion };
      }
    }
    let enabled = true;
    if (e['enabled'] !== undefined) {
      if (typeof e['enabled'] === 'boolean') enabled = e['enabled'];
      else warnings.push(`settings.json externalAgents.${id} enabled 须为布尔（${origin}），已归缺省 true`);
    }
    entries.push({
      id,
      name,
      ...(description !== undefined ? { description } : {}),
      transport,
      command,
      args,
      dialect,
      approval,
      ...(resumeArgs !== undefined ? { resumeArgs } : {}),
      ...(env !== undefined ? { env } : {}),
      ...(loginHint !== undefined ? { loginHint } : {}),
      ...(probeArgs !== undefined ? { probeArgs } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(mode !== undefined ? { mode } : {}),
      ...(config !== undefined ? { config } : {}),
      ...(registry !== undefined ? { registry } : {}),
      enabled,
    });
  }
  return { entries, warnings };
}

/** sessionOptions / external_control.set 形状净化：只认 model/mode（非空字符串）与 config（string|boolean 记录）；
 *  非法形状整体拒（工具入参校验面用），合法但空值键剥离；null/undefined 合法（缺席）。 */
export function parseSessionOptions(raw: unknown): { ok: true; value?: ExternalSessionOptions } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'sessionOptions must be an object or null' };
  const rec = raw as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key !== 'model' && key !== 'mode' && key !== 'config') {
      return { ok: false, message: `sessionOptions has unknown key "${key}"` };
    }
  }
  const out: ExternalSessionOptions = {};
  if (rec['model'] !== undefined && rec['model'] !== null) {
    if (typeof rec['model'] !== 'string' || rec['model'].trim() === '') return { ok: false, message: 'sessionOptions.model must be a non-empty string or null' };
    out.model = rec['model'].trim();
  }
  if (rec['mode'] !== undefined && rec['mode'] !== null) {
    if (typeof rec['mode'] !== 'string' || rec['mode'].trim() === '') return { ok: false, message: 'sessionOptions.mode must be a non-empty string or null' };
    out.mode = rec['mode'].trim();
  }
  if (rec['config'] !== undefined && rec['config'] !== null) {
    const c = rec['config'];
    if (typeof c !== 'object' || Array.isArray(c)) return { ok: false, message: 'sessionOptions.config must be an object of string|boolean or null' };
    const kept: Record<string, string | boolean> = {};
    for (const [k, v] of Object.entries(c as Record<string, unknown>)) {
      if (v === null) continue;
      if (typeof v !== 'string' && typeof v !== 'boolean') return { ok: false, message: `sessionOptions.config.${k} must be a string or boolean` };
      kept[k] = v;
    }
    if (Object.keys(kept).length > 0) out.config = kept;
  }
  return Object.keys(out).length > 0 ? { ok: true, value: out } : { ok: true };
}

/**
 * 装载单点：只读全局档——项目档整键忽略（channels 同裁定：项目档声明本机命令=克隆仓库注入任意
 * 命令执行的供应链攻击面）。parseSettingsFile throw 按 undefined（畸形档不炸装载，缺级同
 * loadVoiceModels 口径）；含 disabled 条目——启停由消费面 filter（目录/投递面各自决议）。
 */
export function loadExternalAgents(): LoadedExternalAgents {
  const globalPath = loadGlobalSettings();
  let raw: unknown = undefined;
  try {
    const doc = parseSettingsFile(globalPath);
    if (doc !== null) raw = doc.externalAgents;
  } catch {
    raw = undefined;
  }
  return parseExternalAgentsAll(raw, globalPath);
}

/** 漂移基线 sig（DriftDetector 第八基线用）：已启用条目 [id,name,description] 三元 JSON 行（skills/agents/teams
 *  漂移族同形——sigDiffNotices 单点解析口径，description 缺席空串）按 id 排序 join '\n'——纯派生零时变字段，
 *  逐字节确定；条目决议实时读盘见目录/投递面 */
export function externalAgentsSig(): string {
  const { entries } = loadExternalAgents();
  return entries
    .filter((e) => e.enabled)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((e) => JSON.stringify([e.id, e.name, e.description ?? '']))
    .join('\n');
}
