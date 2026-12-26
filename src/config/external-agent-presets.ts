/**
 * 外置智能体二十家预置表（纯数据单源，零 node 内置依赖）：gui 侧（设置页 env 播种滤除预置缺省、
 * logo 镜像锚）直 import 本模块防漂移——external-agents.ts 同数据的解析/装载面依赖 fs/os/path，
 * 浏览器束 externalize 后 rollup 命名导入即炸（spec §4.2 GUI 回写沉淀防的直读前提）。
 * 表值即产品缺省；本模块只承载预置形状与表数据，解析/展开/落盘语义在 external-agents.ts。
 */

export type ExternalTransport = 'cli' | 'acp';

export type ExternalDialect = 'text' | 'claude-stream-json' | 'codex-jsonl' | 'acp';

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
