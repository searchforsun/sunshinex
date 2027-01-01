import { useEffect } from 'react';
import { useSurfaceHost } from './host-bridge';
import { SURFACE_CATALOGS } from './catalog-registry';
import { acquireSurfaceManager, surfaceManagerStoreKey } from './manager';
import { replaySurfaceTranscript } from './replay';

/** 会话转录载入/结构变更时按序重放 a2ui 围栏到会话级 SurfaceManager（虚拟列表未挂载块也重建表面）。 */
export function useSurfaceTranscriptReplay(args: {
  entries: ReadonlyArray<{ key: string; md: string; streaming?: boolean }>;
  sessionId: string;
  journalId?: string;
  viewScope: string;
  structureVersion: number;
  seedGen: number;
}): void {
  const bridge = useSurfaceHost();
  const sessionKey = args.journalId !== undefined && args.journalId !== '' ? args.journalId : args.sessionId;
  const { entries, sessionId, viewScope, structureVersion, seedGen } = args;
  useEffect(() => {
    if (sessionKey === '' || viewScope === '') return;
    const manager = acquireSurfaceManager(surfaceManagerStoreKey(sessionKey, viewScope), {
      catalogs: [...SURFACE_CATALOGS],
      origin: { sessionId, viewScope },
      bridge,
    });
    replaySurfaceTranscript(entries, manager);
    // entries 每 token 帧换引用（流式内容由挂载块自喂）；仅结构变更/重新播种时触发重放。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, sessionId, viewScope, bridge, entries.length, structureVersion, seedGen]);
}
