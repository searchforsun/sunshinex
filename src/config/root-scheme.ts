/**
 * `ssh://` 远程 root 形态谓词与拼装/解析单点(spec 2026-11-24 远程工作区 SSH §3):远程工作区
 * 以 `ssh://<hostId>/<远端绝对路径>` 形态充当 root,后续所有远程任务的路径分发(worktree 判定、
 * dataDir、会话档案等)都经本模块判定「是否远程」——单一权威谓词,别处不得自拼 startsWith('ssh://')。
 * 零依赖叶子:config/data-dir.ts(projectSlug 绕行)与 serve/harness 都会 import 本模块,
 * 本模块不得反向依赖任何上层(连 path/os 也不引,纯字符串运算)。
 * 解析裁定:不用 new URL——URL 会把路径段再编码(空格 → %20 等),与形态语义不符;手拆前缀更稳。
 * 形态语义:斜杠是远端绝对路径自身的前导符——`ssh://01HX/home/u/x` 里 hostId 后那个 `/` 即 path
 * 的首字符,parse 原样保留前导斜杠、remoteRootOf 不再补分隔斜杠(实现裁定:task-1 简报片段的
 * slice(slash+1) 与模板补 `/` 会把前导斜杠吃掉/凑成双斜杠,与简报自身断言冲突,以断言为准)。
 * path 段 encode/decodeURIComponent roundtrip,斜杠保留为分隔符(%2F 复原为 /)——远端路径的
 * 层次结构在形态里保持可见;hostId 逐字取(ULID/自定 id 均为安全字符),不编码。
 */

const SCHEME = 'ssh://';

/** 远程 root 形态谓词(单一权威):`ssh://` 前缀且前缀后非空(hostId + 路径至少要有内容)。 */
export function isRemoteRoot(root: string): boolean {
  return root.startsWith(SCHEME) && root.length > SCHEME.length;
}

/** 拆解 `ssh://<hostId>/<path>`:hostId 到首个 `/` 为止,path 自该 `/`(含)起 decodeURIComponent
 *  还原——前导斜杠属于 path,保留(见头注形态语义)。形态不合法(无 hostId/无路径分隔)直接抛
 *  ——调用面拿到的是配置错误,静默错拆比抛更危险 */
export function parseRemoteRoot(root: string): { hostId: string; path: string } {
  const rest = root.slice(SCHEME.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) throw new Error(`invalid remote root: ${root}`);
  return { hostId: rest.slice(0, slash), path: decodeURIComponent(rest.slice(slash)) };
}

/** 远端路径段的严格形态校验(Task 7 注册面拆出的原始 path 串消费面):规则与文案同 remoteRootPath
 *  Strict——path 必须 '/' 开头(绝对路径),`~` 简写**不展开**(首段为 '~' 即拒)。拆成独立函数的
 *  缘由:注册面必须在 remoteRootOf **拼装前**校验原始 path——非 '/' 开头的 path(如 `~/proj`)拼进
 *  URI 后 `~` 被编码进 hostId 段(`ssh://id%7E/proj`),解析回读已非原串,拼装后再验是马后炮。
 *  remoteRootPathStrict 委托本函数,校验权威不拆两份。合法时原样返回 path(供调用面链式取用)。 */
export function remotePathStrict(p: string): string {
  if (!p.startsWith('/')) {
    throw new Error(`远程工作区路径必须为绝对路径(以 / 开头):${p}`);
  }
  if (p === '/~' || p.startsWith('/~/')) {
    throw new Error(`远程工作区路径不支持 ~ 简写(远端 ~ 不展开,请改用绝对路径注册工作区):${p}`);
  }
  return p;
}

/** 远程 root 的远端绝对路径段(严格形态,Task 6 审查 C-1 裁定):path 段必须 '/' 开头(绝对路径)——
 *  `~` 简写**不展开**(首段为 '~' 即拒):URI 翻译面拿它当远端 cwd/文件基址,tilde 形态会落成字面
 *  '~' 目录恒败。归一化中文错误(注册面校验归 Task 7,翻译/装配处先挡)。非远程 root 调它抛
 *  invalid root(调用面自律:先 isRemoteRoot)。 */
export function remoteRootPathStrict(root: string): string {
  return remotePathStrict(parseRemoteRoot(root).path);
}

/** 拼装 `ssh://<hostId>/<path>`:path 为远端绝对路径(自带前导 `/`),encodeURIComponent 后把
 *  已编码斜杠(%2F)复原为 `/`——层次在形态里以真实斜杠呈现,拼装↔解析 roundtrip 逐字还原原路径 */
export function remoteRootOf(hostId: string, p: string): string {
  return `${SCHEME}${hostId}${encodeURIComponent(p).replace(/%2F/gi, '/')}`;
}
