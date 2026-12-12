/** 发版/部署链共享网络常量单点（全局轮 G 轻收敛）：TRANSIENT 瞬断族正则此前 release.mjs 与
 *  lib/vendor-cloudflared.mjs 两份字面重复、npmmirror 镜像 URL 对三处字面重复——扩族（新增
 *  undici 错误码/换镜像源）需多点手工同步,今一处承载。 */

/** 传输层瞬断族（status===0 且 cause 命中才重试;HTTP 4xx/5xx 不重试——服务端语义）。
 *  UND_ERR_* 族（D107②）：undici fetch 的帽/套接字错误码（HEADERS_TIMEOUT/BODY_TIMEOUT/
 *  CONNECT_TIMEOUT/SOCKET）此前径直 die 不重试——瞬断族与传输层失败同性质 */
export const TRANSIENT_RE = /ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|EPIPE|UND_ERR_(HEADERS_TIMEOUT|BODY_TIMEOUT|CONNECT_TIMEOUT|SOCKET)|socket hang up/i;

/** npmmirror 镜像 URL 对（electron zip 本体 + electron-builder 二进制 winCodeSign/nsis 等）——
 *  弱网兜底环境注入双值（缺任一即有 github 直拉慢/超时面,D107④） */
export const NPMMIRROR_ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';
export const NPMMIRROR_BUILDER_BINARIES = 'https://npmmirror.com/mirrors/electron-builder-binaries/';
