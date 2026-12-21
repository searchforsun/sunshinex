// src/harness/security/env-strip.ts
/**
 * 子进程 env 凭据剥离（spec docs/superpowers/specs/2026-12-21-exec-isolation-analysis.md 路线 1）：
 * denylist 单点——剥凭据形态（*_API_KEY/*_TOKEN/*_SECRET，大小写不敏感后缀）+ SUNSHINEX_*
 * （语义键运行时槽，AGENTS.md §7）。allowlist 形态（PATH/HOME 白名单）弃用：工具链依赖
 * （JAVA_HOME/MSYSTEM/APPDATA/…）不在白名单即静默断链=假失败。形态匹配漏网接受不追值
 * （SSH_AUTH_SOCK agent 转发、*_CREDENTIALS 文件路径——观测面 selfcheck 上屏条数）。
 * 消费面：SafetyChain 本地执行出口（前台 run/runLocal、后台经 RuntimeSafetyGate.execEnv）；
 * 外置 agent 面（execBackground env 合并/execInteractive）显式不消费（spec §2.2 产品自沙箱假定）。
 */

/** 凭据形态后缀（大小写不敏感尾匹配） */
const CREDENTIAL_SUFFIXES = ['_API_KEY', '_TOKEN', '_SECRET'] as const;

/** SUNSHINEX_* 语义槽 passthrough 白名单（首版零条）：用户显式 env 覆盖需被命令链二次消费时
 *  登记（实测补），登记按大写名——isStrippedEnvName 同口径大小写不敏感 */
export const SUNSHINEX_PASSTHROUGH = new Set<string>([]);

/** 凭据形态判定（名字维度，与值无关——不追值扫描） */
export function isCredentialNamed(name: string): boolean {
  const upper = name.toUpperCase();
  return CREDENTIAL_SUFFIXES.some((s) => upper.endsWith(s));
}

/** 剥离判定单点：SUNSHINEX_*（白名单豁免）∪ 凭据形态 */
export function isStrippedEnvName(name: string): boolean {
  const upper = name.toUpperCase();
  if (upper.startsWith('SUNSHINEX_') && !SUNSHINEX_PASSTHROUGH.has(upper)) return true;
  return isCredentialNamed(name);
}

/** 剥离名单（selfcheck 观测面）：只出名不出值，按名排序保观测稳定 */
export function strippedEnvKeys(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).filter((k) => isStrippedEnvName(k)).sort();
}

/** 子进程 env（denylist 全量替换形态）：返回剥离后完整 env——调用方（SafetyChain）整体传给
 *  spawn 的 env 选项，非合并式 */
export function childEnvOf(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (isStrippedEnvName(k)) continue;
    out[k] = v;
  }
  return out;
}
