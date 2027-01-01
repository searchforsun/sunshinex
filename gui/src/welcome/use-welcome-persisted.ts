import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { entityRefRegister } from '../components/entity-ref';
import type { EntityRef } from '../components/entity-ref';

/** D62 批F 自 WelcomeComposer 平移的欢迎页持久化/隐现副作用簇：
 *  三态选择写档+分支恢复单次闸+模型/强度持久+选项条窄宽隐现；闭包语义与宿主原段逐字等价。 */

/** 挂载即恢复上次项目（键随 sx-welcome:model/effort 同族；失效根由 useWelcomeWorkspaces 回源校验回落默认） */
export function readPersistedProject(): string {
  try {
    return localStorage.getItem('sx-welcome:project') ?? '';
  } catch {
    return '';
  }
}

/** 挂载即恢复隔离武装态（同项目/分支一族） */
export function readPersistedIsolate(): boolean {
  try {
    return localStorage.getItem('sx-welcome:isolate') === '1';
  } catch {
    return false;
  }
}

/** 模型/思考强度持久：localStorage 即时层挂载读回；记忆的模型已不在
 *  清单（providers 变更删除）→ 回落缺省，不把失效 id 带进新会话 */
export function useWelcomePersistedModel(modelChoices: Array<{ id: string; effort?: string }>): {
  selModel: string | undefined;
  setSelModel: (v: string | undefined) => void;
  selEffort: string;
  setSelEffort: (v: string) => void;
} {
  const [selModel, setSelModel] = useState<string | undefined>(() => {
    try {
      return localStorage.getItem('sx-welcome:model') ?? undefined;
    } catch {
      return undefined;
    }
  });
  const [selEffort, setSelEffort] = useState<string>(() => {
    try {
      return localStorage.getItem('sx-welcome:effort') ?? 'medium';
    } catch {
      return 'medium';
    }
  });
  useEffect(() => {
    try {
      if (selModel !== undefined) localStorage.setItem('sx-welcome:model', selModel);
      else localStorage.removeItem('sx-welcome:model');
    } catch { /* 隐私模式写失败静默 */ }
  }, [selModel]);
  useEffect(() => {
    try {
      localStorage.setItem('sx-welcome:effort', selEffort);
    } catch { /* 隐私模式写失败静默 */ }
  }, [selEffort]);
  useEffect(() => {
    if (selModel !== undefined && modelChoices.length > 0 && !modelChoices.some((c) => c.id === selModel)) setSelModel(undefined);
  }, [modelChoices, selModel]);
  return { selModel, setSelModel, selEffort, setSelEffort };
}

/** 欢迎页权限档持久（同模型/强度/项目键族）：上次选择挂载即读回，发送建会话随档应用；
 *  隐私模式读失败回落 full-access、写失败静默。 */
export type WelcomeApprovalMode = 'read-only' | 'acceptEdits' | 'full-access' | 'plan';
const WELCOME_MODES: ReadonlyArray<WelcomeApprovalMode> = ['read-only', 'acceptEdits', 'full-access', 'plan'];
export function useWelcomePersistedMode(): {
  mode: WelcomeApprovalMode;
  setMode: (v: WelcomeApprovalMode) => void;
} {
  const [mode, setMode] = useState<WelcomeApprovalMode>(() => {
    try {
      const raw = localStorage.getItem('sx-welcome:mode');
      return raw !== null && (WELCOME_MODES as ReadonlyArray<string>).includes(raw) ? (raw as WelcomeApprovalMode) : 'full-access';
    } catch {
      return 'full-access';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('sx-welcome:mode', mode);
    } catch { /* 隐私模式写失败静默 */ }
  }, [mode]);
  return { mode, setMode };
}

/** 项目/分支/隔离三态选择持久（「切会话不回默认」）：三态变更即写
 *  localStorage（sx-welcome:* 键族）；隐私模式写失败静默。分支恢复单次闸：gitBr 首次到位
 *  （picked 恢复的项目）且存档分支仍在清单且≠当前 → 恢复预选；此后用户改选不再回写 */
export function useWelcomePersistedPicks({
  picked,
  selectedBranch,
  isolate,
  gitBr,
  setSelBranch,
}: {
  picked: string;
  selectedBranch: string;
  isolate: boolean;
  gitBr: { current: string; branches: string[] } | null;
  setSelBranch: (v: string) => void;
}): void {
  useEffect(() => {
    try {
      localStorage.setItem('sx-welcome:project', picked);
    } catch { /* 隐私模式写失败静默 */ }
  }, [picked]);
  useEffect(() => {
    try {
      localStorage.setItem('sx-welcome:branch', selectedBranch);
    } catch { /* 隐私模式写失败静默 */ }
  }, [selectedBranch]);
  useEffect(() => {
    try {
      localStorage.setItem('sx-welcome:isolate', isolate ? '1' : '0');
    } catch { /* 隐私模式写失败静默 */ }
  }, [isolate]);
  const branchRestoreRef = useRef(true);
  // 存档分支 useState 惰性初始化=严格首渲读一次(实测恢复失灵根修):下方
  // selectedBranch 写档 effect 挂载即跑(写 ''),恢复闸晚于它触发(gitBr 异步到位)——届时再读
  // 档恒空,分支持久化恢复自出生坏死;project/isolate 无此疾(useState 初始化即读档,写档幂等自洽)
  const [savedBranch] = useState<string>(() => {
    try {
      return localStorage.getItem('sx-welcome:branch') ?? '';
    } catch {
      return '';
    }
  });
  useEffect(() => {
    if (!branchRestoreRef.current || gitBr === null) return;
    branchRestoreRef.current = false;
    if (savedBranch !== '' && savedBranch !== gitBr.current && gitBr.branches.includes(savedBranch)) setSelBranch(savedBranch);
  }, [gitBr, setSelBranch, savedBranch]);
}

/** 选项条窄宽隐现（「过窄自动隐现工作区/分支名,不换行不超视口」）：
 *  名字 span 溢出打 data-cut=右缘 14px 渐隐（同页签隐现口径）；条级不打点不裁剪——分支弹层
 *  向上伸出条外，条级 overflow 会连弹层一起截。ResizeObserver 盯条随宽重算，选中/项目名
 *  变更随内容重算 */
export function useOptsBarCut(deps: [string, unknown, string, string]): React.Ref<HTMLDivElement> {
  const optsBarRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const bar = optsBarRef.current;
    if (bar === null) return;
    const mark = (): void => {
      for (const el of bar.querySelectorAll<HTMLElement>('.wc-pill-label')) {
        if (el.scrollWidth > el.clientWidth + 1) el.setAttribute('data-cut', '');
        else el.removeAttribute('data-cut');
      }
    };
    mark();
    const ro = new ResizeObserver(mark);
    ro.observe(bar);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return optsBarRef;
}


/** 欢迎页草稿落盘节奏(与 use-chat-draft 同契约):停手 400ms 批量写,连续输入满 2s 强制落一次;
 *  按键帧零同步 I/O——旧实现每键 setItem×2(+ 带芯片时实体账本)+ 每渲染读盘/JSON 解析两个账本,
 *  与已根治的会话草稿同一类问题 */
const WELCOME_DRAFT_SETTLE_MS = 400;
const WELCOME_DRAFT_MAXAGE_MS = 2000;

/** 欢迎页草稿与引用账本持久化域（WelcomeComposer 外提，D73 批八）：goal 草稿档
 *  （sx-draft:welcome，重启恢复）+ 外部预填（定时任务「在会话中创建」，seq 递增写）
 *  + @文件/实体引用/片段内容三账本回灌（sx-draft:welcome:refs/entities/contents，芯片/短写展开依赖）
 *  + 停顿批量落档。发送清档走返回的 clearDraft（use-welcome-send 消费）；面板/守卫经返回的
 *  refs/refContentsRef 记账。 */
export function useWelcomeDraft(presetGoal: { seq: number; text: string } | undefined): {
  goal: string;
  setGoal: Dispatch<SetStateAction<string>>;
  pickRelRef: MutableRefObject<Map<string, string>>;
  entityRefsRef: MutableRefObject<Map<string, EntityRef>>;
  refContentsRef: MutableRefObject<Map<string, string>>;
  clearDraft: () => void;
} {
  const [goal, setGoal] = useState<string>(() => {
    try {
      return localStorage.getItem('sx-draft:welcome') ?? '';
    } catch {
      return '';
    }
  });
  // 外部预填(定时任务「在会话中创建」):只在 seq 递增时写——同 seq 的用户编辑不被 App 重渲冲掉；
  // 序号 0=从未预填（New chat/项目「+」路径不写 goal，草稿恢复语义不变）
  const presetGoalSeq = presetGoal?.seq ?? 0;
  useEffect(() => {
    if (presetGoalSeq === 0 || presetGoal === undefined) return;
    setGoal(presetGoal.text);
    // eslint 依赖引导：只看序号（text 与 seq 同拍下发；同序号重渲不得覆写用户编辑）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetGoalSeq]);
  /** G14.126 @文件名 记账:选中面板行时 basename → 相对路径(发送期展开解析) */
  const pickRelRef = useRef(new Map<string, string>());
  const entityRefsRef = useRef(new Map<string, EntityRef>());
  /** 正文/终端片段引用账本（⟦正文片段⟧/⟦终端片段⟧ → 全文，发送期 expandRefContents 展开） */
  const refContentsRef = useRef(new Map<string, string>());
  // @引用与实体引用账本回灌(芯片/短写展开依赖;随草稿落盘,重启恢复)——挂载一次(渲染期同步读盘
  // 逐渲染执行=每键付一次 localStorage 往返+JSON 解析,与 use-chat-draft 同款病)
  const hydratedRef = useRef(false);
  if (!hydratedRef.current) {
    hydratedRef.current = true;
    try {
      const rawPicks = localStorage.getItem('sx-draft:welcome:refs');
      if (rawPicks !== null) {
        for (const [k, v] of JSON.parse(rawPicks) as Array<[string, string]>) pickRelRef.current.set(k, v);
      }
      const rawEnts = localStorage.getItem('sx-draft:welcome:entities');
      if (rawEnts !== null) {
        for (const [k, v] of JSON.parse(rawEnts) as Array<[string, EntityRef]>) {
          entityRefsRef.current.set(k, v);
          entityRefRegister(k, v);
        }
      }
      const rawContents = localStorage.getItem('sx-draft:welcome:contents');
      if (rawContents !== null) {
        for (const [k, v] of JSON.parse(rawContents) as Array<[string, string]>) refContentsRef.current.set(k, v);
      }
    } catch {
      // 档损坏即弃
    }
  }
  const goalRef = useRef(goal);
  goalRef.current = goal;
  const dirtyRef = useRef(false);
  const oldestDirtyAtRef = useRef(0);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback((): void => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    oldestDirtyAtRef.current = 0;
    const text = goalRef.current;
    try {
      localStorage.setItem('sx-draft:welcome', text);
      localStorage.setItem('sx-draft:welcome:refs', JSON.stringify([...pickRelRef.current]));
      if (text.includes('⟦')) {
        localStorage.setItem('sx-draft:welcome:entities', JSON.stringify([...entityRefsRef.current]));
        localStorage.setItem('sx-draft:welcome:contents', JSON.stringify([...refContentsRef.current]));
      }
    } catch {
      // 隐私模式写失败静默
    }
  }, []);
  const clearDraft = useCallback((): void => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    dirtyRef.current = false;
    oldestDirtyAtRef.current = 0;
    try {
      localStorage.removeItem('sx-draft:welcome');
      localStorage.removeItem('sx-draft:welcome:refs');
      localStorage.removeItem('sx-draft:welcome:entities');
      localStorage.removeItem('sx-draft:welcome:contents');
    } catch {
      // 隐私模式写失败静默
    }
  }, []);
  // 草稿持久化(「重启后所有输入框内容不丢失」):停手 400ms 写,连续输入按 2s 硬上限夹逼——
  // 定时器在事件处理之外落盘,按键帧零同步 I/O
  useEffect(() => {
    dirtyRef.current = true;
    const now = Date.now();
    if (oldestDirtyAtRef.current === 0) oldestDirtyAtRef.current = now;
    if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current);
    const maxageLeft = WELCOME_DRAFT_MAXAGE_MS - (now - oldestDirtyAtRef.current);
    const delay = Math.max(0, Math.min(WELCOME_DRAFT_SETTLE_MS, maxageLeft));
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      flush();
    }, delay);
    return () => {
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, [goal, flush]);
  // 卸载冲刷(路由切走/开会话):未落盘草稿不留失;发送成功路径先 clearDraft,此处 dirty=false 不复活
  useEffect(
    () => () => {
      if (dirtyRef.current) flush();
    },
    [flush],
  );
  return { goal, setGoal, pickRelRef, entityRefsRef, refContentsRef, clearDraft };
}
