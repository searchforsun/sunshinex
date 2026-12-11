/**
 * `ssh://` 远程 root 形态谓词与拼装/解析——后端 `src/config/root-scheme.ts` 的 GUI 镜像
 * (remote-workspace-ssh Task 12,spec §9):DirPicker 两段式弹窗确认面回抛远程工作区时,以
 * `ssh://<hostId>/<远端绝对路径>` URI 充当 root(与 T7 注册面/daemon 全链同形态),禁止调用面
 * 手拼 URI(斜杠/编码规则收敛本模块单点)。零依赖纯字符串运算,不引 path/os。
 *
 * 三函数与后端逐字同形(isRemoteRoot/parseRemoteRoot/remoteRootOf),单测同形断言
 * (gui/src/root-scheme.test.ts ↔ src/config/root-scheme.test.ts)。GUI 侧仅消费拼装/解析/
 * 谓词,不引后端的 remotePathStrict 严格形态门(注册面校验归 daemon,GUI 自定义路径输入由
 * newSession/createWorkspace 的 daemon 400 面兜底——DirPicker 现行裁定不变)。
 *
 * 解析裁定(后端同源):不用 new URL——URL 会把路径段再编码(空格 → %20 等),与形态语义不符;
 * 手拆前缀更稳。形态语义:斜杠是远端绝对路径自身的前导符——`ssh://01HX/home/u/x` 里 hostId 后
 * 那个 `/` 即 path 的首字符,parse 原样保留前导斜杠、remoteRootOf 不再补分隔斜杠。path 段
 * encode/decodeURIComponent roundtrip,斜杠保留为分隔符(%2F 复原为 /);hostId 逐字取,不编码。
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

/** 拼装 `ssh://<hostId>/<path>`:path 为远端绝对路径(自带前导 `/`),encodeURIComponent 后把
 *  已编码斜杠(%2F)复原为 `/`——层次在形态里以真实斜杠呈现,拼装↔解析 roundtrip 逐字还原原路径 */
export function remoteRootOf(hostId: string, p: string): string {
  return `${SCHEME}${hostId}${encodeURIComponent(p).replace(/%2F/gi, '/')}`;
}
