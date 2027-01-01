import { CodedToolError, RegisteredTool } from '../tools';
import type { SurfaceCallSeam } from '../../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** surface_call：模型调用 A2UI renderer 函数（agent→renderer 同步 RPC，仅 GUI surface host 在座时注册）。 */
export function makeSurfaceCallTool(seam?: SurfaceCallSeam): RegisteredTool {
  return {
    name: 'surface_call',
    description:
      'Call a function declared by an A2UI catalog inside the GUI renderer for a surface in this conversation and receive its return value synchronously (for example formatString, formatNumber, or a custom catalog function). Use only after an a2ui block has created the target surface. The renderer validates function existence, caller permissions (allowedCallers) and user-activation requirements; functions that mutate via user gestures (such as openUrl) cannot be invoked passively. On failure the result starts with SURFACE_RPC_ERROR: <code>: <message>. To update the surface after the call, emit another a2ui block with the same surfaceId.',
    category: 'read',
    display: { verb: 'SURFACE', targetFields: ['surfaceId', 'callFunction'] },
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['surfaceId', 'callFunction', 'catalogId', 'argsJson'],
      properties: {
        surfaceId: { type: 'string', description: 'Target A2UI surfaceId in the current conversation.' },
        callFunction: { type: 'string', description: 'Catalog function name to execute in the renderer (e.g. formatString).' },
        catalogId: { type: ['string', 'null'], description: 'Catalog id owning the function; null = surface default catalog.' },
        argsJson: { type: ['string', 'null'], description: 'JSON object string of function arguments; null = {}. Must be valid JSON object.' },
      },
    },
    executor: async (input) => {
      if (seam === undefined) throw new CodedToolError('NOT_SUPPORTED', 'surface_call requires a GUI surface host (not wired in this assembly)');
      const surfaceId = typeof input.surfaceId === 'string' ? input.surfaceId.trim() : '';
      if (surfaceId === '') throw new CodedToolError('INVALID_ARG', 'surfaceId must be a non-empty string');
      const callFunction = typeof input.callFunction === 'string' ? input.callFunction.trim() : '';
      if (callFunction === '') throw new CodedToolError('INVALID_ARG', 'callFunction must be a non-empty string');
      const rawCatalog = input.catalogId;
      if (rawCatalog !== undefined && rawCatalog !== null && typeof rawCatalog !== 'string') {
        throw new CodedToolError('INVALID_ARG', 'catalogId must be a string or null');
      }
      const catalogId = typeof rawCatalog === 'string' && rawCatalog.trim() !== '' ? rawCatalog.trim() : undefined;
      const rawArgs = input.argsJson;
      if (rawArgs !== undefined && rawArgs !== null && typeof rawArgs !== 'string') {
        throw new CodedToolError('INVALID_ARG', 'argsJson must be a JSON object string or null');
      }
      let args: Record<string, unknown> = {};
      if (typeof rawArgs === 'string' && rawArgs.trim() !== '') {
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawArgs);
        } catch {
          throw new CodedToolError('INVALID_ARG', 'argsJson must be valid JSON');
        }
        if (!isRecord(parsed)) throw new CodedToolError('INVALID_ARG', 'argsJson must encode a JSON object');
        args = parsed;
      }
      const result = await seam.callRendererFunction(surfaceId, callFunction, catalogId, args);
      if (!result.ok) throw new CodedToolError('SURFACE_RPC_ERROR', `${result.error.code}: ${result.error.message}`);
      return { exitCode: 0, stdout: JSON.stringify({ value: result.value }), stderr: '', timedOut: false };
    },
  };
}
