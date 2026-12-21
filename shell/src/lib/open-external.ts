/** 「在系统浏览器打开」外开白名单单点（main.ts `shell:open-external` IPC 消费）。
 *  shell.openExternal 对任意协议=交给 OS 按关联处置，等价于在用户机上拉起任意处理器，
 *  白名单是唯一闸门：放行 http(s)（2026-10-25 用户裁定基线）与 file: 文档类
 *  （.html/.htm，2026-12-21 用户报障扩面——内置浏览器页签常驻本地页，browser-use
 *  插件测的就是 file:// 页面，仅放行 http(s) 让该钮对本地页静默失效）。文档类 file:
 *  与 http(s) 同信任级：同一资源刚在 webview 渲染过，交默认浏览器打开不升权；
 *  可执行/未知扩展名与自定义协议维持不外抛。 */
export function canOpenExternal(url: string): boolean {
  if (url === '') return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === 'http:' || u.protocol === 'https:') return true;
  if (u.protocol === 'file:') {
    const p = u.pathname.toLowerCase();
    return p.endsWith('.html') || p.endsWith('.htm');
  }
  return false;
}
