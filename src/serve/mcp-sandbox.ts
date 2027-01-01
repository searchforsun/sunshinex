import * as http from 'node:http';

/** 沙箱代理页（不同源 loopback 端口，仅静态页、无业务 API）：外层收 GUI {html,csp} → 内层 srcdoc
 *  sandbox="allow-scripts"（opaque origin）→ 双向 postMessage 透传 JSON-RPC 2.0。 */
const SANDBOX_PROXY_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Sunshinex MCP sandbox</title>
<style>html,body{margin:0;height:100%;background:transparent}iframe{border:0;width:100%;height:100%;display:block}</style>
</head><body><script>
(function(){
  var inner = null;
  var nonce = '';
  function sendToHost(msg) { window.parent.postMessage({ __sx: 'mcp-proxy', nonce: nonce, message: msg }, '*'); }
  window.addEventListener('message', function(ev) {
    if (ev.source === window.parent && ev.data && ev.data.__sx === 'mcp-proxy-host') {
      var d = ev.data;
      if (d.type === 'init') {
        nonce = typeof d.nonce === 'string' ? d.nonce : '';
        if (inner) { inner.remove(); inner = null; }
        var f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        f.style.cssText = 'border:0;width:100%;height:100%;display:block';
        var csp = typeof d.csp === 'string' && d.csp !== ''
          ? '<meta http-equiv="Content-Security-Policy" content="' + d.csp.replace(/"/g, '&quot;') + '">'
          : '';
        f.srcdoc = csp + String(typeof d.html === 'string' ? d.html : '');
        f.addEventListener('load', function() { sendToHost({ __sx: 'mcp-proxy-ready' }); });
        inner = f;
        document.body.appendChild(f);
      } else if (d.type === 'message' && inner && inner.contentWindow) {
        inner.contentWindow.postMessage(d.message, '*');
      }
      return;
    }
    if (inner && ev.source === inner.contentWindow) {
      sendToHost({ __sx: 'mcp-view', message: ev.data });
    }
  });
  window.parent.postMessage({ __sx: 'mcp-proxy-loaded' }, '*');
})();
</script></body></html>`;

const PROXY_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self' data: blob:; child-src 'self' data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
  'cross-origin-resource-policy': 'cross-origin',
};

export interface McpSandboxProxy {
  origin: string;
  close(): Promise<void>;
}

/** 启动 MCP Apps 沙箱代理静态监听（仅 GET /sandbox-proxy.html；独立端口=不同源）。 */
export async function startMcpSandboxProxy(): Promise<McpSandboxProxy> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && (url.pathname === '/sandbox-proxy.html' || url.pathname === '/')) {
      res.writeHead(200, PROXY_HEADERS);
      res.end(SANDBOX_PROXY_HTML);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' });
    res.end('not found');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('MCP sandbox proxy: listen address unavailable');
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
