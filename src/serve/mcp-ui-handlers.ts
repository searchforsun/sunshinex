import type * as http from 'node:http';
import { urlOf } from './daemon-wire';
import type { SessionHandlerIo } from './session-handlers';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** GET /session/:id/mcp-ui?server=&uri=：读取已连接 MCP server 的 ui:// HTML 资源（≤2MB，缓存）。 */
export async function handleMcpUiResource(
  io: SessionHandlerIo,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  id: string,
  sandboxOrigin?: string,
): Promise<void> {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const url = urlOf(req);
  const server = (url.searchParams.get('server') ?? '').trim();
  const uri = (url.searchParams.get('uri') ?? '').trim();
  if (server === '' || uri === '') {
    io.send(res, 400, { error: 'INVALID_ARG: server and uri are required' });
    return;
  }
  if (!uri.startsWith('ui://')) {
    io.send(res, 400, { error: 'INVALID_ARG: MCP UI resource uri must start with ui://' });
    return;
  }
  const result = await session.runtime.harness.readMcpResource(server, uri);
  if (!result.ok || result.value === undefined) {
    const code = result.error?.code ?? 'MCP_RESOURCE_READ_FAILED';
    const message = result.error?.message ?? 'MCP UI resource read failed';
    const status = code === 'INVALID_ARG' ? 400
      : code === 'MCP_UI_UNSUPPORTED_MIME' ? 415
        : code === 'MCP_RESOURCE_TOO_LARGE' ? 413
          : code === 'MCP_RESOURCE_NOT_FOUND' || code === 'MCP_SERVER_NOT_CONNECTED' ? 404
            : 502;
    io.send(res, status, { error: `${code}: ${message}` });
    return;
  }
  io.send(res, 200, { ...result.value, ...(sandboxOrigin !== undefined ? { sandboxOrigin } : {}) });
}

/** POST /session/:id/mcp-ui/tool-call：沙箱视图 tools/call 代理（经现有 MCP 工具安全链/审批/超时）。 */
export async function handleMcpUiToolCall(io: SessionHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const session = io.sessionFor(res, id);
  if (session === undefined) return;
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body;
  if (!isRecord(body)) {
    io.send(res, 400, { error: 'INVALID_ARG: body must be a JSON object' });
    return;
  }
  if (Object.keys(body).some((k) => k !== 'server' && k !== 'tool' && k !== 'args')) {
    io.send(res, 400, { error: 'INVALID_ARG: unknown field in mcp-ui tool-call body' });
    return;
  }
  const server = typeof body.server === 'string' ? body.server.trim() : '';
  const tool = typeof body.tool === 'string' ? body.tool.trim() : '';
  if (server === '' || tool === '' || !isRecord(body.args ?? {})) {
    io.send(res, 400, { error: 'INVALID_ARG: server, tool and an args object are required' });
    return;
  }
  const result = await session.runtime.harness.callMcpTool(server, tool, (body.args as Record<string, unknown> | undefined) ?? {});
  if (!result.ok || result.value === undefined) {
    io.send(res, 200, { ok: false, error: result.error ?? { code: 'MCP_TOOL_ERROR', message: 'MCP tool call failed' } });
    return;
  }
  const content: Array<Record<string, unknown>> = [];
  if (result.value.stdout !== '') content.push({ type: 'text', text: result.value.stdout });
  for (const image of result.value.images ?? []) {
    const m = /^data:([^;]+);base64,(.*)$/s.exec(image);
    if (m !== null) content.push({ type: 'image', mimeType: m[1], data: m[2] });
  }
  io.send(res, 200, {
    ok: true,
    result: {
      content,
      ...(result.value.ui !== undefined ? { ui: result.value.ui } : {}),
    },
  });
}
