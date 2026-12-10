import { useEffect, useRef } from 'react';
import type { Connection, ConnectionState } from './connection';

/**
 * 恢复现场 hook(2026-10-27 技术债轮 D53 批F 自 App.tsx 外提,行为零变化):
 * G14.2xx 浏览器刷新后重放打开链——应用级指针档(lastRoot+lastJournalId,openSession 落笔),
 * 连接就绪即启动一次 newSession(root) 装配壳 → attach(journal) 播种 → openSession 三连;
 * 指针不可用(档删/目录迁移/首启)静默落欢迎页。restoredRef 单次闸(StrictMode 双跑防重放)。
 * onSettled(2026-11-25 开机就绪轮):恢复链**落空**(无指针/链路失败,欢迎页即终态)时回调
 * restored=false——App 壳据此放行开机画面;恢复成功不回调,由首个快照播种(onSeeded)收尾。
 */
export function useRestoreLast(deps: {
  readonly connInstance: Connection | null;
  readonly connState: ConnectionState;
  readonly openSession: (sessionId: string, root: string, journalId?: string, inheritWelcomeDraft?: boolean, kindHint?: string) => void;
  readonly onSettled?: (restored: boolean) => void;
}): void {
  const { connInstance, connState, openSession, onSettled } = deps;
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current || connInstance === null || connState !== 'open') return;
    restoredRef.current = true;
    void Promise.resolve()
      .then(() => connInstance.appGuiState())
      .then(({ state }) => {
        const o = (state ?? {}) as { lastRoot?: unknown; lastJournalId?: unknown };
        if (typeof o.lastRoot !== 'string' || o.lastRoot === '' || typeof o.lastJournalId !== 'string' || o.lastJournalId === '') {
          onSettled?.(false); // 无指针:欢迎页即终态,放行开机画面
          return;
        }
        const lastRoot: string = o.lastRoot;
        const lastJournalId: string = o.lastJournalId;
        // 2026-12-10 用户实测「重启后通道会话被定向到本地/attach 400」根修：恢复链改
        // attach-by-id 直达（daemon 三容器+显式数据目录全程寻址）——旧 newSession(lastRoot)
        // 按指针根铸壳，通道会话档落通道容器而指针根可为项目/远程形态，壳数据域必错位
        // （unknown journalId 400 或留在本地壳根）；attach-by-id 全形态（项目/sunx/通道/远程）
        // 统一建壳归位。旧 daemon 无此面（200 前端 optional）回退原两步链
        const chain = connInstance.attachById !== undefined
          ? connInstance.attachById(lastJournalId).then((r) => ({ sessionId: r.sessionId, root: r.root || lastRoot, journalId: lastJournalId, kind: r.kind }))
          : connInstance
              .newSession(lastRoot)
              .then(({ sessionId }) => connInstance.attach(sessionId, lastJournalId).then((r) => ({ sessionId: r.sessionId, root: r.root || lastRoot, journalId: lastJournalId, kind: r.kind }))); // 收编以返回 id 为准;root=attach 归位真根(树会话重启回工作树)
        return chain.then(({ sessionId, root, journalId, kind }) => openSession(sessionId, root, journalId, false, kind));
      })
      .catch(() => onSettled?.(false)); // 链路失败:欢迎页即终态,放行开机画面(成功路由 onSeeded 收尾)
    // eslint 不入依赖(openSession 恒稳:仅 setter/refs;恢复链仅启动一次)
  }, [connInstance, connState]);
}
