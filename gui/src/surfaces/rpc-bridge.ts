import type { SurfaceCallResult } from '../../../src/types';
import type { SurfaceRpcFrameMsg } from '../connection-types';
import { findSurfaceManagerForRpc } from './manager';

/** 处理 daemon WS surface-rpc 帧：定位目标会话 SurfaceManager 执行 renderer 函数并返回 HTTP 回执体。 */
export async function handleGuiSurfaceRpc(frame: SurfaceRpcFrameMsg): Promise<SurfaceCallResult> {
  const manager = findSurfaceManagerForRpc(frame.sessionId, frame.surfaceId);
  if (manager === undefined) {
    return { ok: false, error: { code: 'SURFACE_UNAVAILABLE', message: `No active surface host is connected for session ${frame.sessionId}` } };
  }
  return manager.executeRendererFunction(frame.surfaceId, {
    callFunction: frame.callFunction['@call'],
    ...(frame.callFunction.catalogId !== undefined ? { catalogId: frame.callFunction.catalogId } : {}),
    args: frame.callFunction.args,
  });
}
