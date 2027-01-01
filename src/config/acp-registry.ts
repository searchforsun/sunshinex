/**
 * AcpRegistrySource：ACP 官方 Registry（https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json）
 * 的取回/宽容解析/安装决议面（P5 外置智能体目录「从 Registry 装」的数据源）。
 *
 * 解析面以 2026-12-26 真实抓样钉形（src/config/acp-registry.fixture.json，整表 46 条裁 4 条代表：
 * binary 平台图 / npx 带 args / npx 仅 package / uvx 带 args）：顶层 `{version, agents, extensions}`；
 * agent 分布（distribution）三形——`npx|uvx: {package, args?, env?}`、`binary: <平台键>{archive, cmd, sha256}`。
 * 净化产物只留 id/name/version/description/install；registry 声明的 env 键不进产物（安装返回契约
 * {command, args, installDir?} 无 env 面）。宽容口径同 external-agents：形状坏跳条目不炸整体，
 * 顶层面坏（非对象/agents 缺席）才整体 EXTERNAL。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fail, ok, type Result } from '../result';
import { externalRegistryFetchTimeoutMsEnv } from './termination-config';

export const ACP_REGISTRY_URL = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';

export interface RegistryBinaryEntry {
  /** 压缩包下载地址（tar.gz/zip，原样落盘后本模块解包并定位 cmd） */
  archive: string;
  /** 包内相对命令路径（解包后按包根直连 → 唯一顶层子目录回退定位可执行） */
  cmd: string;
  /** 压缩包 sha256（hex）——下载后强校验，不符即拒 */
  sha256: string;
}

/** 分布净化产物（抓样三形闭集）；registry 的 env 键不进产物（返回契约无 env 面） */
export type RegistryInstall =
  | { kind: 'npx'; package: string; args?: string[] }
  | { kind: 'uvx'; package: string; args?: string[] }
  | { kind: 'binary'; platforms: Record<string, RegistryBinaryEntry> };

/** Registry agent 净化条目（顶层未登记键 repository/authors/license/license_url/icon/website 一律丢弃） */
export interface AcpRegistryAgent {
  id: string;
  name: string;
  version?: string;
  description?: string;
  install?: RegistryInstall;
}

/** 安装决议产物：npx/uvx 形零落盘直返命令行；binary 形返回解包后可执行绝对路径（可 spawn） */
export interface RegistryInstallResult {
  command: string;
  args: string[];
  installDir?: string;
}

export interface RegistryFetchDeps {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface RegistryInstallDeps {
  dataDir: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** binary 平台键（'darwin-aarch64' 等 registry 键面）；缺席按运行时 platform/arch 派生 */
  platform?: string;
}

/** daemon AGENT_ID_RE 同款（external-agents.ts）：id 兼作 binary 安装目录名，词法闸同时封路径穿越 */
const AGENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** binary 压缩包体积达数十 MB——超时按长任务量级（§11 缺省放宽），与 registry 清单 5s 分开取值 */
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 300_000;
/** binary 解包超时（spawnSync 到点 kill——失控保底非期望路径；压缩包数十 MB 本地解包秒级即完） */
const DEFAULT_EXTRACT_TIMEOUT_MS = 120_000;

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 串字段取面：trim 后非空才收（空串/非串=缺席）——external-agents/voiceModels 同口径 */
function trimmedStringField(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 超时双保险：真 fetch 经 signal 真取消；注入 fetch（测试桩可不理 signal）由 race 计时兜同量级上限 */
async function fetchWithTimeout(doFetch: typeof fetch, url: string, timeoutMs: number): Promise<Response> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      doFetch(url, { signal: AbortSignal.timeout(timeoutMs) }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`request to ${url} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 分布取面：npx/uvx {package, args?} 与 binary 平台图三形闭集；形状坏归缺席（install 无效=不可装）。
 *  取面优先序 npx > uvx > binary——同 distribution 多形并存按此序取首个有效形（抓样数据每条单形，序为防御性钉定） */
function sanitizeInstall(raw: unknown): RegistryInstall | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const dist = raw as Record<string, unknown>;
  const npx = sanitizePackageInstall(dist['npx']);
  if (npx !== undefined) return { kind: 'npx', ...npx };
  const uvx = sanitizePackageInstall(dist['uvx']);
  if (uvx !== undefined) return { kind: 'uvx', ...uvx };
  const binary = sanitizeBinaryPlatforms(dist['binary']);
  if (binary !== undefined && Object.keys(binary).length > 0) return { kind: 'binary', platforms: binary };
  return undefined;
}

function sanitizePackageInstall(raw: unknown): { package: string; args?: string[] } | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const pkg = trimmedStringField(rec['package']);
  if (pkg === undefined) return undefined;
  let args: string[] | undefined;
  if (rec['args'] !== undefined) {
    if (Array.isArray(rec['args']) && rec['args'].every((x) => typeof x === 'string')) args = rec['args'] as string[];
  }
  return { package: pkg, ...(args !== undefined ? { args } : {}) };
}

function sanitizeBinaryPlatforms(raw: unknown): Record<string, RegistryBinaryEntry> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const kept: Record<string, RegistryBinaryEntry> = {};
  for (const [platform, entryRaw] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entryRaw !== 'object' || entryRaw === null || Array.isArray(entryRaw)) continue;
    const e = entryRaw as Record<string, unknown>;
    const archive = trimmedStringField(e['archive']);
    const cmd = trimmedStringField(e['cmd']);
    const sha256 = trimmedStringField(e['sha256']);
    if (archive === undefined || cmd === undefined || sha256 === undefined) continue;
    kept[platform] = { archive, cmd, sha256 };
  }
  return kept;
}

/** 单条净化：id（非空+词法，兼防 binary 安装目录穿越）与 name 必备，坏条目跳过不炸整体 */
function sanitizeAgent(raw: unknown): AcpRegistryAgent | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const id = trimmedStringField(rec['id']);
  if (id === undefined || !AGENT_ID_RE.test(id)) return undefined;
  const name = trimmedStringField(rec['name']);
  if (name === undefined) return undefined;
  const version = trimmedStringField(rec['version']);
  const description = trimmedStringField(rec['description']);
  const install = sanitizeInstall(rec['distribution']);
  return {
    id,
    name,
    ...(version !== undefined ? { version } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(install !== undefined ? { install } : {}),
  };
}

export function parseRegistry(raw: unknown): Result<AcpRegistryAgent[]> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return fail('EXTERNAL', 'acp registry response must be a JSON object');
  }
  const agentsRaw = (raw as Record<string, unknown>)['agents'];
  if (!Array.isArray(agentsRaw)) {
    return fail('EXTERNAL', 'acp registry response missing agents array');
  }
  const agents: AcpRegistryAgent[] = [];
  for (const item of agentsRaw) {
    const agent = sanitizeAgent(item);
    if (agent !== undefined) agents.push(agent);
  }
  return ok(agents);
}

/** 取回 + 宽容解析：非 200 / 传输失败 / 畸形 JSON / 顶层面坏 → EXTERNAL；条目级坏形静默跳过 */
export async function fetchRegistry(deps: RegistryFetchDeps = {}): Promise<Result<AcpRegistryAgent[]>> {
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? externalRegistryFetchTimeoutMsEnv();
  let res: Response;
  try {
    res = await fetchWithTimeout(doFetch, ACP_REGISTRY_URL, timeoutMs);
  } catch (e) {
    return fail('EXTERNAL', `acp registry fetch failed: ${errorMessage(e)}`);
  }
  if (!res.ok) return fail('EXTERNAL', `acp registry fetch failed: HTTP ${res.status}`);
  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    return fail('EXTERNAL', `acp registry read failed: ${errorMessage(e)}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('EXTERNAL', 'acp registry response is not valid JSON');
  }
  return parseRegistry(raw);
}

/** 运行时 → registry 平台键派生（process.arch 'x64'|'arm64' → registry 'x86_64'|'aarch64'） */
function runtimePlatformKey(): string {
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : process.arch;
  const osName = process.platform === 'win32' ? 'windows' : process.platform;
  return `${osName}-${arch}`;
}

/** 压缩包文件名：URL path 末段（下载落盘名；解不出即拒） */
function archiveFilename(archiveUrl: string): string | undefined {
  try {
    const segments = new URL(archiveUrl).pathname.split('/').filter((s) => s !== '');
    return segments.pop();
  } catch {
    return undefined;
  }
}

/**
 * 解包后可执行定位：entry.cmd 是包内相对路径——先试 installDir 直连（包根即命令根），再试唯一
 * 顶层子目录回退（GitHub release 压缩包常见「单顶层目录」包装，cmd 相对该目录）。两处皆不在场
 * → undefined（调用侧 EXTERNAL）。fs 探测异常（EPERM 等）按不在场收口，与宽容解析同律
 */
function resolveExtractedCmd(installDir: string, cmd: string): string | undefined {
  try {
    const direct = path.join(installDir, cmd);
    if (fs.existsSync(direct)) return direct;
    const subdirs = fs.readdirSync(installDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    if (subdirs.length === 1) {
      const nested = path.join(installDir, subdirs[0]!.name, cmd);
      if (fs.existsSync(nested)) return nested;
    }
  } catch {
    // 目录读失败按不可定位收口（调用侧 EXTERNAL）
  }
  return undefined;
}

/**
 * 安装决议：npx/uvx 形零落盘直返命令行（npx 恒 -y 起步、uvx 包名起步，各自尾追 registry 声明 args）；
 * binary 形下载压缩包到 `<dataDir>/external-agents/<id>/<version|latest>/<文件名>`——先校 sha256 后写盘
 * （坏哈希零写盘 + 清陈旧残留），不符 → EXTERNAL checksum mismatch；写盘后 tar 解包到安装目录并
 * 定位 entry.cmd 相对可执行（posix 补执行位），返回 command=可执行绝对路径（可 spawn）。
 */
export async function installRegistryAgent(agent: AcpRegistryAgent, deps: RegistryInstallDeps): Promise<Result<RegistryInstallResult>> {
  const install = agent.install;
  if (install === undefined) {
    return fail('EXTERNAL', `acp registry agent "${agent.id}" has no usable install info`);
  }
  if (install.kind === 'npx') {
    return ok({ command: 'npx', args: ['-y', install.package, ...(install.args ?? [])] });
  }
  if (install.kind === 'uvx') {
    return ok({ command: 'uvx', args: [install.package, ...(install.args ?? [])] });
  }
  const platform = deps.platform ?? runtimePlatformKey();
  const entry = install.platforms[platform];
  if (entry === undefined) {
    const available = Object.keys(install.platforms).sort().join(', ');
    return fail('EXTERNAL', `acp registry agent "${agent.id}" has no binary for platform "${platform}" (available: ${available})`);
  }
  const filename = archiveFilename(entry.archive);
  if (filename === undefined || filename === '') {
    return fail('EXTERNAL', `acp registry agent "${agent.id}" has an invalid archive url: ${entry.archive}`);
  }
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
  let res: Response;
  try {
    res = await fetchWithTimeout(doFetch, entry.archive, timeoutMs);
  } catch (e) {
    return fail('EXTERNAL', `acp registry agent "${agent.id}" download failed: ${errorMessage(e)}`);
  }
  if (!res.ok) return fail('EXTERNAL', `acp registry agent "${agent.id}" download failed: HTTP ${res.status}`);
  let bytes: ArrayBuffer;
  try {
    bytes = await res.arrayBuffer();
  } catch (e) {
    return fail('EXTERNAL', `acp registry agent "${agent.id}" download read failed: ${errorMessage(e)}`);
  }
  const installDir = path.join(deps.dataDir, 'external-agents', agent.id, agent.version ?? 'latest');
  const target = path.join(installDir, filename);
  const actualSha = createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  if (actualSha !== entry.sha256.toLowerCase()) {
    try {
      await fs.promises.rm(target, { force: true }); // 清陈旧/半截残留——坏哈希零写盘
    } catch {
      // 清理残留失败不换主因：checksum mismatch 照报（best-effort 清理）
    }
    return fail('EXTERNAL', `checksum mismatch for acp registry agent "${agent.id}": declared sha256 ${entry.sha256}, actual ${actualSha}`);
  }
  // fs 段全走 Result 通道（与同函数网络/解析面同律）：磁盘失败（ENOSPC/EPERM/ENOTDIR）不外抛
  try {
    await fs.promises.mkdir(installDir, { recursive: true });
    await fs.promises.writeFile(target, Buffer.from(bytes));
  } catch (e) {
    return fail('EXTERNAL', `acp registry agent "${agent.id}" install write failed: ${errorMessage(e)}`);
  }
  // 解包：tar -xf（bsdtar 自动识别 tar.gz/zip——Windows 10+ 内置 tar.exe、posix tar）。config 层
  // 直调进程面（skills-install git 同律：spawnSync 参数数组零 shell 拼接）。cwd=installDir + 包内
  // 相对名——GNU tar（Git Bash usr/bin）把 argv 里的 'C:\...' 盘符当远程主机（'Cannot connect to
  // C: resolve failed'），盘符不进 argv 即绕开；'./' 前缀防文件名 '-...' 被吃成选项
  const tar = process.platform === 'win32' ? 'tar.exe' : 'tar';
  const extracted = spawnSync(tar, ['-xf', `./${filename}`, '-C', '.'], {
    cwd: installDir,
    encoding: 'utf8',
    timeout: DEFAULT_EXTRACT_TIMEOUT_MS,
    windowsHide: true,
  });
  if (extracted.error !== undefined || extracted.status !== 0) {
    const detail = extracted.error !== undefined
      ? errorMessage(extracted.error)
      : `exit ${extracted.status}${extracted.stderr.trim() !== '' ? `: ${extracted.stderr.trim()}` : ''}`;
    return fail('EXTERNAL', `acp registry agent "${agent.id}" extraction failed: ${detail}`);
  }
  const exe = resolveExtractedCmd(installDir, entry.cmd);
  if (exe === undefined) {
    return fail('EXTERNAL', `resolved cmd not found after extraction: ${entry.cmd}`);
  }
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(exe, 0o755); // 压缩包内可执行位经 tar 落盘常失真——posix 恒补
    } catch (e) {
      return fail('EXTERNAL', `acp registry agent "${agent.id}" install chmod failed: ${errorMessage(e)}`);
    }
  }
  return ok({ command: exe, args: [], installDir });
}
