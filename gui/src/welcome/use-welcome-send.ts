import { useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { t } from '../i18n';
import { expandEntityRefs } from '../components/entity-ref';
import type { EntityRef } from '../components/entity-ref';
import { expandFileRefs, expandRefContents } from '../mention-palette';
import { expandRefNames } from '../ref-palette';
import type { RefEntries } from '../ref-palette';
import { pathBasename } from '../ui-util';
import type { WelcomeComposerConn } from './welcome-conn';

/** 发送编排域连接面（结构满足即收；App 实传整只 Connection 运行时满足） */
type SendConn = Pick<WelcomeComposerConn, 'newSession' | 'setSessionModel' | 'setSessionEffort' | 'setSessionMode' | 'branchDiffStat' | 'gitCommitCheckout'>;

interface WelcomeSendDeps {
  readonly conn: SendConn;
  readonly goal: string;
  readonly images: string[];
  readonly setImages: (imgs: string[]) => void;
  readonly mode: 'read-only' | 'acceptEdits' | 'full-access' | 'plan';
  readonly selModel: string | undefined;
  readonly selEffort: string | undefined;
  /** 选中工作区（''=默认锚；发送目标回落 preset 同源判据在 send 内） */
  readonly picked: string;
  readonly presetRoot: string | undefined;
  readonly isolate: boolean;
  /** 远程工作区锚面（Task 14 修复环 F1）：picked 为 ssh:// 形态——隔离武装视为未武装 */
  readonly pickedRemote: boolean;
  readonly gitBr: { current: string; branches: string[]; occupied?: Record<string, string> } | null;
  readonly selectedBranch: string;
  readonly refEntries: RefEntries;
  readonly pickRelRef: MutableRefObject<Map<string, string>>;
  readonly entityRefsRef: MutableRefObject<Map<string, EntityRef>>;
  readonly refContentsRef: MutableRefObject<Map<string, string>>;
  readonly filePalFiles: string[];
  readonly onOpened: (sessionId: string, root: string, goal: string, images?: string[]) => void;
  /** 草稿清档单点(useWelcomeDraft 持有定时器/内存态——发送成功清档并取消在途落盘) */
  readonly clearDraft?: () => void;
}

/**
 * 欢迎页发送编排域（WelcomeComposer 外提，D73 批八；use-chat-submit 批F-7 先例同径）：
 * 草稿发送期展开单点（expandedGoal，D85 收敛）+ send 门（切换确认/隔离新建分支两道守卫）
 * + doSend 真实发送（worktree 签出/模型强度随建下发/BRANCH_HELD 回填）+ 「切换并发送」确认链
 * + 本域八态（busy/error/切换确认/被占分支/新建分支三对）。宿主经 sendRef latest-ref 消费
 * （分支弹窗延迟发送），弹窗三对状态经返回值渲染。
 */
export function useWelcomeSend(deps: WelcomeSendDeps): {
  send: (opts?: { isoRandom?: boolean }) => void;
  confirmSwitchSend: () => void;
  sendRef: MutableRefObject<(opts?: { isoRandom?: boolean }) => void>;
  busy: boolean;
  error: string;
  switchPending: { branch: string; stat: { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean } | null } | null;
  setSwitchPending: Dispatch<SetStateAction<{ branch: string; stat: { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean } | null } | null>>;
  switchMsg: string;
  setSwitchMsg: Dispatch<SetStateAction<string>>;
  heldBranch: string | null;
  setHeldBranch: Dispatch<SetStateAction<string | null>>;
  heldNew: string;
  setHeldNew: Dispatch<SetStateAction<string>>;
  isoBranchPending: boolean;
  setIsoBranchPending: Dispatch<SetStateAction<boolean>>;
  isoNewName: string;
  setIsoNewName: Dispatch<SetStateAction<string>>;
} {
  const { conn, goal, images, setImages, mode, selModel, selEffort, picked, presetRoot, isolate, pickedRemote, gitBr, selectedBranch, refEntries, pickRelRef, entityRefsRef, refContentsRef, filePalFiles, onOpened, clearDraft } = deps;
  const [busy, setBusy] = useState(false);
  /** 同步在途锁：React state 要等下一次渲染才反映，连点/同拍双触发须靠 ref 先挡住（建会话幂等） */
  const busyRef = useRef(false);
  const beginBusy = (): void => {
    busyRef.current = true;
    setBusy(true);
  };
  const endBusy = (): void => {
    busyRef.current = false;
    setBusy(false);
  };
  const [error, setError] = useState('');
  /** 发送前切换确认(「选择不切换,发送时统一落地」):非隔离+选了异于当前
   *  的分支 → 弹「切换并发送」(branchDiffStat 代价面;脏树带提交信息框) */
  const [switchPending, setSwitchPending] = useState<{ branch: string; stat: { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean } | null } | null>(null);
  const [switchMsg, setSwitchMsg] = useState('');
  /** 隔离分支被占 409 BRANCH_HELD(「提示已被签出,输入框空=随机分支,
   *  『创建分支并隔离』」):重选/改名两通道 */
  const [heldBranch, setHeldBranch] = useState<string | null>(null);
  const [heldNew, setHeldNew] = useState('');
  /** 隔离未选异于当前的分支(「发送后没有提示创建新的分支,直接自动创建了
   *  任意分支?应该又弹窗提示啊?」):发送前弹「将创建新分支」确认——留空=显式同意随机命名,
   *  填名=按名新建/签出;重选分支=重开分支菜单。弹窗内确认随机经 send({isoRandom:true}) 直传
   *  放行拦截(D72:可变通行证 ref+重入回环退役) */
  const [isoBranchPending, setIsoBranchPending] = useState(false);
  const [isoNewName, setIsoNewName] = useState('');
  const sendRef = useRef<(opts?: { isoRandom?: boolean }) => void>(() => undefined);
  /** 草稿发送期展开单点(send/doSend 两份重复,D85 收敛):名称→id(目录已装载才生效,未装载
   *  原样=R5 纪律) → @短写→相对路径(会话内 submitText 展开为 md 链接) */
  const expandedGoal = (target: string): string =>
    expandRefContents(
      expandEntityRefs(
        expandFileRefs(expandRefNames(goal, refEntries), target, (name) => {
          const picked = pickRelRef.current.get(name);
          if (picked !== undefined) return picked;
          return filePalFiles.find((f) => (pathBasename(f)) === name);
        }),
        entityRefsRef.current,
      ),
      refContentsRef.current,
    ).trim();
  const send = (opts?: { isoRandom?: boolean }): void => {
    // 提交目标回落 preset(G10-C16 竞态收口:组内 + 的 preset effect 与提交赛跑时,以 preset 为准)
    const target = picked !== '' ? picked : (presetRoot ?? '');
    // G14.124 @短写发送期展开为 md 绝对链接(与会话内 submitText 同口径)
    const g = expandedGoal(target);
    if ((g === '' && images.length === 0) || target === '' || busy || busyRef.current) return;
    // 切换确认弹窗在场(统计中/待确认)不重入:实测回环的引信——弹窗 onSend 曾指回
    // 本函数,拦截条件未变即重开弹窗重拉代价面,永远到不了 doSend(按钮「不可点击」观感根因)
    if (switchPending !== null) return;
    // 分支选择落地(「选择不切换,发送时统一落地」):非隔离且选了异于当前的
    // 分支 → 先弹「切换并发送」确认(脏树带提交信息框,branchDiffStat 示代价);隔离 → worktree
    // 签出选中分支(被占 409 BRANCH_HELD → 弹「已被签出」重选/改名框);隔离但未选异于当前的
    // 分支 → 先弹「将创建新分支」确认(不再静默自动建随机分支)
    if (!isolate && gitBr !== null && selectedBranch !== '' && selectedBranch !== gitBr.current) {
      setSwitchMsg('');
      setSwitchPending({ branch: selectedBranch, stat: null });
      conn.branchDiffStat?.(target, selectedBranch).then(
        (stat) => setSwitchPending((p) => (p !== null && p.branch === selectedBranch ? { ...p, stat } : p)),
        () => setSwitchPending((p) => (p !== null ? { ...p, stat: { files: 0, added: 0, deleted: 0, dirty: 0, dirtyAdded: 0, dirtyDeleted: 0, missing: true } } : p)),
      );
      return;
    }
    // 隔离但未选异于当前的分支(pick 当前分支=清空选中,treeBranch 缺场即 daemon 静默随机建
    // worktree-<随机名>)→ 先弹「将创建新分支」确认;留空确认=显式同意随机(一次性通行证)。
    // 修复环 F1:远程根(!pickedRemote)即视为未武装——pill 已隐藏而武装态经持久化/本地→远程
    // 切换仍在,无此守卫会弹「将创建新分支」框/携 worktree=true 发送(daemon 400)
    const isolateArmed = isolate === true && !pickedRemote && gitBr !== null && gitBr.current !== '';
    if (isolateArmed && selectedBranch === '' && opts?.isoRandom !== true) {
      setIsoNewName('');
      setIsoBranchPending(true);
      return;
    }
    void doSend(target, undefined, undefined);
  };
  /** 真实发送(switchBranch 在场=先提交并切换再建会话) */
  const doSend = (target: string, switchBranch: string | undefined, switchMessage: string | undefined): void => {
    const g = expandedGoal(target);
    if ((g === '' && images.length === 0) || target === '' || busy || busyRef.current) return;
    const imgs = images.length > 0 ? images : undefined;
    // 修复环 F1:发送单点远程守卫——远程根武装态不落请求(worktree 参数恒 false,载荷无 worktree)
    const isolateOn = isolate === true && !pickedRemote && gitBr !== null && gitBr.current !== '';
    const treeBranch = isolateOn && selectedBranch !== '' ? selectedBranch : undefined;
    const proceed = (): void => {
      beginBusy();
      setError('');
      conn
        .newSession(target, mode === 'acceptEdits' ? 'acceptEdits' : undefined, isolateOn, treeBranch)
        .then(({ sessionId, worktree }) => {
        // G14.10:欢迎页选定的模型/思考强度随会话创建下发(会话未建前无 /session/:id 面)。
        // 必须等选择面落定再打开会话:否则 Chat 挂载拉快照/模型清单与会话写档竞态,新会话
        // 首屏/重开都可能停在缺省模型与强度(「欢迎页选的选择没跟随会话」)。
        // 下发失败降级为缺省继续开会话(会话已建,回滚无意义);选择面下次可再切。
        const applySelections: Array<Promise<unknown>> = [];
        if (selModel !== undefined) applySelections.push(conn.setSessionModel(sessionId, selModel).catch(() => undefined));
        if (selEffort !== undefined) applySelections.push(conn.setSessionEffort(sessionId, selEffort).catch(() => undefined));
        // read-only 档建后补切(newSession mode 参数只收执行两档,spec §3.2);acceptEdits 已随
        // newSession(mode) 下发(daemon 出生即落 meta);plan 档同族补切(spec §5.2)。
        if (mode === 'read-only') applySelections.push(conn.setSessionMode(sessionId, 'read-only').catch(() => undefined));
        if (mode === 'plan') applySelections.push(conn.setSessionMode(sessionId, 'plan').catch(() => undefined));
        const finishOpen = (): void => {
          setImages([]); // 图片随首条消息接力发出（pendingGoal 携图）,草稿即清
          if (clearDraft !== undefined) clearDraft(); // 清档+取消在途定时落盘(防发送后旧草稿复活)
          else {
            try {
              localStorage.removeItem('sx-draft:welcome');
              localStorage.removeItem('sx-draft:welcome:refs');
              localStorage.removeItem('sx-draft:welcome:entities');
              localStorage.removeItem('sx-draft:welcome:contents');
            } catch {
              // 隐私模式写失败静默
            }
          }
          onOpened(sessionId, worktree !== undefined ? worktree.path : target, g, imgs);
        };
        if (applySelections.length > 0) void Promise.all(applySelections).then(finishOpen);
        else finishOpen();
      })
      .catch((err: unknown) => {
        endBusy();
        if ((err as { code?: unknown } | null)?.code === 'BRANCH_HELD') {
          setHeldBranch(treeBranch ?? '');
          setError('');
          return;
        }
        // 工作目录被删:daemon 报 root does not exist → 友好化
        const msg = err instanceof Error ? err.message : String(err);
        setError(/root does not exist/i.test(msg)
          ? t('Working directory no longer exists — it may have been moved or deleted. Pick another folder.', '工作目录不存在——它可能已被移动或删除,请重新选择文件夹。')
          : msg);
      });
    };
    if (switchBranch !== undefined) {
      beginBusy();
      setError('');
      (typeof conn.gitCommitCheckout === 'function'
        ? conn.gitCommitCheckout(target, switchBranch, false, switchMessage)
        : Promise.reject(new Error(t('Not supported', '不支持'))))
        .then(() => {
          setSwitchPending(null);
          proceed();
        })
        .catch((err: unknown) => {
          endBusy();
          setSwitchPending(null); // 失败收弹窗:错误经 composer belowInput 回显(覆盖层之下不可见)
          setError(err instanceof Error ? err.message : String(err));
        });
      return;
    }
    proceed();
  };
  /** 弹窗「切换并发送」确认(实测回环根修):此前 onSend 指回 send()——重开弹窗重拉
   *  代价面,永远到不了 doSend,已填提交信息随重开被清。直进 doSend(先提交并切换再建会话);
   *  失败时 doSend 自收弹窗,错误经 composer 错误条可见(弹窗覆盖层之下不可见) */
  const confirmSwitchSend = (): void => {
    const target = picked !== '' ? picked : (presetRoot ?? '');
    if (switchPending === null || target === '' || busy || busyRef.current) return;
    void doSend(target, switchPending.branch, switchMsg);
  };
  sendRef.current = send;
  return {
    send, confirmSwitchSend, sendRef, busy, error,
    switchPending, setSwitchPending, switchMsg, setSwitchMsg,
    heldBranch, setHeldBranch, heldNew, setHeldNew,
    isoBranchPending, setIsoBranchPending, isoNewName, setIsoNewName,
  };
}
