import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { useUiMode } from '../ui-mode';
import { ArrowUp, ChevronDown, Cloud, Folder, FolderGit2, GitBranch, Monitor } from 'lucide-react';
import { WelcomeHeldBranchDialog, WelcomeIsoBranchDialog, WelcomeIsoDialog, WelcomeSwitchDialog } from './welcome-send-dialogs';
import { ProjectSelect, pillDeviceLabel, TwoPartLabel } from '../project-picker/ProjectSelect';
import { ProjectCreateDialog } from '../project-picker/ProjectCreateDialog';
import { applyFilePick, dropRefsOf, pathBasename, insertRefBase, insertRefPick, insertRefToken, openSettingsPane } from '../ui-util';
import { atomicRange, hasMentionTokens, tokenDeleteRange, tokenSpanAt } from '../mention-lexer';
import { baseModelName } from '../ui-util';
import { ModeIcon } from '../composer/mode-menu';
import { expandFileRefs, rankFileHits, renderMentionSpans, slashTokenAt } from '../mention-palette';
import { entityRefOfRefItem, entityRefRegister, expandEntityRefs, insertEntityChip, insertEntityPick, type EntityRef } from '../components/entity-ref';
import { expandRefNames, refPickLabel, refPanelItems as buildRefPanelItems, refTokenAt } from '../ref-palette';
import type { RefPal } from '../ref-palette';
import { useRefCatalog } from '../components/use-chat-ref-entries';
import { ComposerCard } from '../composer/ComposerCard';
import { useVoiceInput } from '../composer/use-voice-input';
import { VoiceWaveIcon } from '../composer/VoiceWaveIcon';
import { useShortcutKeys } from '../shortcuts/store';
import { ModeMenu, sessionModeLabel, sessionModeTip } from '../composer/mode-menu';
import { isRemoteRoot } from '../root-scheme';
import { useWelcomeImages } from './use-welcome-images';
import { ImageLightbox } from '../ImageLightbox';
import { EffortChip } from '../effort-slider';
import { PlusAddIcon } from '../components/project-row-ui';
import type { WelcomeComposerConn } from './welcome-conn';
import { useConfigChanged } from '../use-config-changed';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { useWelcomeWorkspaces } from './use-welcome-workspaces';
import { useWelcomeFiles } from './use-welcome-files';
import { useWelcomeSlash } from './use-welcome-slash';
import { useWelcomeBranch } from './use-welcome-branch';
import { WelcomeLogo } from '../components/welcome-logo';
import { ModelMenu, currentChoiceOf, modelLabelOf } from '../model-menu';
import { WelcomeBranchMenu } from './welcome-branch-menu';
import { WelcomeOverlays } from './welcome-overlays';
import { useWelcomeTokenGuards } from './use-welcome-token-guards';
import { readPersistedIsolate, readPersistedProject, useOptsBarCut, useWelcomePersistedModel, useWelcomePersistedPicks } from './use-welcome-persisted';

/** 欢迎页 composer 独立模块（D32 中口径件批App-1 自 App.tsx 平移,行为零变化;
 *  模块私有件转公开导出——消费方仅 App.tsx 一处）。 */
/** 思考强度档位(G14.10):滑动块 0..5 与档位一一对应(daemon effort 白名单序) */
/** 欢迎页 goal 接力态:welcome 输入的目标,openSession 后由 Chat 播种完成时提交;
 *  images=随行图片附件（2026-10-26,欢迎页粘贴/+面板附件,随首条消息带图发送） */
export interface WelcomeGoal {
  root: string;
  goal: string;
  images?: string[];
}

/** 欢迎页 composer(Codex home 形,G10 用户裁定二轮):
 *  构图=logo+大标题居中偏上,composer 簇贴底;Choose project 独立圆角条嵌在输入卡上沿之后
 *  (卡盖住条下沿,Codex 叠卡形),点击弹层向上浮出(overlay 不推布局):已注册项目可点选 +
 *  「选择工作目录…」(Task 12 文案)走原生风格 DirPicker 建新项目;footer 左右分列(+审批 左/模型+圆发送 右) */
export function WelcomeComposer({
  conn,
  presetRoot,
  presetSeq,
  presetGoal,
  onOpened,
  onPickedChange,
  opening = false,
}: {
  conn: WelcomeComposerConn;
  /** 预选工作区(G10-C16):项目行「+」带来的 preset */
  presetRoot?: string;
  /** 预选意图序号:递增即按 presetRoot 重选(缺 presetRoot=回默认工作区) */
  presetSeq?: number;
  /** 预填输入框(2026-11-20 定时任务「在会话中创建」):seq 递增即把 text 写进 goal——用户可改后发送;
   *  与草稿持久化同槽（写入后照常落 localStorage），不改发送/建会话链 */
  presetGoal?: { text: string; seq: number };
  onOpened: (sessionId: string, root: string, goal: string, images?: string[]) => void;
  /** 选中工作区上提(2026-11-14 用户裁定「欢迎页终端实时用当前选的工作区目录」):picked 每变
   *  即回传 App 镜像,右栏终端草稿页签 cwd 数据源;缺省不传=零影响 */
  readonly onPickedChange?: (root: string) => void;
  /** 2026-12-10 用户裁定:冷打开会话(attach→快照)期间欢迎页输入框同样禁用——上下文没
   *  加载出来前不该可输入(App 壳 openingSession 在场) */
  readonly opening?: boolean;
}): JSX.Element {
  // 挂载即恢复上次选择(2026-11-12 用户裁定「项目/分支/隔离持久化,切会话不回默认」;失效根由 useWelcomeWorkspaces 回源校验回落默认)
  const [picked, setPicked] = useState<string>(readPersistedProject);
  // 草稿持久化(2026-11-07 用户裁定「应用重启后,所有输入框内容不丢失」):goal+@引用账本
  // 落 localStorage(欢迎页全局单档;发送清档,openSession 接力不受影响)
  /** 占位分档(2026-11-17 文案轮):办公模式去技术提示(@ /),只留目标邀请——办公用户不关心语法 */
  const officeMode = useUiMode() === 'office';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [projOpen, setProjOpen] = useState(false);
  /** 项目弹层筛选(2026-11-11 用户裁定:与分支筛选同款,仅筛不建);开弹层时清空 */
  const [projQuery, setProjQuery] = useState('');
  /** 「创建项目」弹窗(公共项目组件·组件二 C2):底部入口「添加工作区项目…」改开 ProjectCreateDialog
   *  (组件一)——旧 DirPicker 两段式对外触发面退役(目录浏览收编弹窗内三臂) */
  const [createOpen, setCreateOpen] = useState(false);
  /** + 附加面板(G12 三轮):命令/技能列表浮层(卡顶同宽);文件区需会话,欢迎页不渲染 */
  const [plusOpen, setPlusOpen] = useState(false);
  const [hint, setHint] = useState('');
  /** 待发图片附件+灯箱源+attach 入口（useWelcomeImages 单点,D62 批G 外提;≤8 帽溢出提示经 setHint） */
  const { images, setImages, lightboxSrc, setLightboxSrc, attachImages } = useWelcomeImages(setHint);
  /** 审批模式(G10-C16):新会话创建时带出;缺省 full-access(serve 缺省档;权限档改名对齐后端) */
  const [mode, setMode] = useState<'read-only' | 'acceptEdits' | 'full-access' | 'plan'>('full-access');
  const [modeOpen, setModeOpen] = useState(false);
  /** 工作区隔离(2026-11-10 用户裁定「新会话可选 git worktree 隔离」):pill 武装态随提交下发;
   *  首次开启弹说明框(益处/代价),armed 后再点即解除。仅 git 项目可开(gitBr 在场判定);
   *  武装态持久(2026-11-12 用户裁定,同项目/分支一族) */
  const [isolate, setIsolate] = useState<boolean>(readPersistedIsolate);
  /* 远程工作区锚面(Task 14,spec §9;修复环 F1):picked 为 ssh:// 形态时——worktree 隔离入口
     不渲染(harness T8 服务端单点拒,前端隐藏=双保险;分支 pill 不受累,git 通道 T9 已支持远程);
     full-access 会话提示注「将在远程机器执行」(pill tip+权限菜单行说明同源注脚)。
     声明位=隔离态旁(下方 send/doSend 的隔离守卫派生同源,一处可读) */
  const pickedRemote = picked !== '' && isRemoteRoot(picked);
  const [isoOpen, setIsoOpen] = useState(false);
  /** 发送前切换确认(2026-11-10 用户裁定「选择不切换,发送时统一落地」):非隔离+选了异于当前
   *  的分支 → 弹「切换并发送」(branchDiffStat 代价面;脏树带提交信息框) */
  const [switchPending, setSwitchPending] = useState<{ branch: string; stat: { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean } | null } | null>(null);
  const [switchMsg, setSwitchMsg] = useState('');
  /** 隔离分支被占 409 BRANCH_HELD(2026-11-10 用户裁定「提示已被签出,输入框空=随机分支,
   *  『创建分支并隔离』」):重选/改名两通道 */
  const [heldBranch, setHeldBranch] = useState<string | null>(null);
  const [heldNew, setHeldNew] = useState('');
  /** 隔离未选异于当前的分支(2026-11-13 用户裁定「发送后没有提示创建新的分支,直接自动创建了
   *  任意分支?应该又弹窗提示啊?」):发送前弹「将创建新分支」确认——留空=显式同意随机命名,
   *  填名=按名新建/签出;重选分支=重开分支菜单。弹窗内确认随机经 send({isoRandom:true}) 直传
   *  放行拦截(D72:可变通行证 ref+重入回环退役) */
  const [isoBranchPending, setIsoBranchPending] = useState(false);
  const [isoNewName, setIsoNewName] = useState('');
  /** 缺省模型名(G13 反馈轮):settings model 键回显(拉取失败留 undefined → 「默认模型」兜底) */
  const [defaultModel, setDefaultModel] = useState<string | undefined>(undefined);
  const [modelChoices, setModelChoices] = useState<Array<{ id: string; model?: string; displayName?: string; effort?: string; supportsImages?: boolean }>>([]);
  // 模型/思考强度持久(2026-11-09 用户裁定「欢迎页记录上次选的模型和强度」):localStorage 即时层挂载读回
  const { selModel, setSelModel, selEffort, setSelEffort } = useWelcomePersistedModel(modelChoices);
  const currentRaw = selModel ?? defaultModel;
  const currentModelChoice = currentChoiceOf(modelChoices, currentRaw) ?? (currentRaw === undefined ? modelChoices[0] : undefined);
  const currentModelLabel = currentModelChoice !== undefined ? modelLabelOf(currentModelChoice) : baseModelName(currentRaw ?? modelChoices[0]?.id);
  const [modelOpen, setModelOpen] = useState(false);
  const projRef = useRef<HTMLDivElement | null>(null);
  /** G14.121 @ 文件面板:光标前 @token 触发;数据= picked 工作区索引(mtime 倒序);选中插 @相对路径 */
  const [filePal, setFilePal] = useState<{ query: string; from: number } | null>(null);
  const { files: filePalFiles, refresh: refreshFilePalFiles } = useWelcomeFiles(conn, picked);
  const [filePalActive, setFilePalActive] = useState(0);
  /** $/# 引用面板(2026-11-05 用户裁定:欢迎页与会话页同构)——触发态+catalog 装载(useRefCatalog
   *  单点,D85;欢迎页无会话即无实时段,conn 桩缺 agentsView/teamsView=装载器缺席面板照开仅
   *  无项;按名注册表/跳转接线全局单主归 Chat) */
  const [refPal, setRefPal] = useState<RefPal | null>(null);
  const [refActive, setRefActive] = useState(0);
  const { refEntries, loadRefEntries } = useRefCatalog({ conn, root: picked });
  // G14.211 @ 面板点外即收(与会话内 Chat 同构):焦点离开输入框后 Esc 不可达,点外须收口
  useEffect(() => {
    // 外点收语义声明(D49,各弹层各表其面):本组四个弹层(项目/分支/模型/plus)同为「容器外
    // pointerdown 即收」,不监听滚动/resize——锚定文档流内(flex 卡内嵌),无 fixed 裁切面;
    // 与 SessionRowMenu(fixed 定位需滚动即收)语义不同属有意设计
    const onDocPointerDown = (e: PointerEvent): void => {
      if (e.target instanceof Element && !e.target.closest('.sx-composer')) setFilePal(null);
    };
    document.addEventListener('pointerdown', onDocPointerDown);
    return () => document.removeEventListener('pointerdown', onDocPointerDown);
  }, []);
  const goalRef = useRef<HTMLTextAreaElement | null>(null);
  /** 语音输入(2026-12-05):听写文以起听光标为锚合成进 goal;默认(空草稿)声纹麦占位发送钮;
      桌面壳=录音→daemon 转写引擎(conn 注入,WelcomeComposerConn 可选 transcribeAudio) */
  const voice = useVoiceInput({ input: goal, setValue: setGoal, inputRef: goalRef, conn });
  /** 草稿有内容(正文或附图):语音钮让位发送钮的判定单点(与发送禁用口径同源) */
  const hasDraftContent = goal.trim() !== '' || images.length > 0;
  /** 语音快捷键展示(改键感知;用户清除=裸文案) */
  const voiceKeys = useShortcutKeys('composer.voice');
  const guards = useWelcomeTokenGuards(goal, goalRef, setGoal);

  /** G14.126 @文件名 记账:选中面板行时 basename → 相对路径(发送期展开解析) */
  const pickRelRef = useRef(new Map<string, string>());
  const entityRefsRef = useRef(new Map<string, EntityRef>());
  // @引用与实体引用账本回灌(芯片/短写展开依赖;随草稿落盘,重启恢复)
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
  } catch {
    // 档损坏即弃
  }

  // 草稿持久化(2026-11-07 用户裁定「重启后所有输入框内容不丢失」):goal 变更即落;
  // @引用账本随渲染全量序列化(set 分散在事件/面板各处,量小代价可忽略)
  useEffect(() => {
    try {
      localStorage.setItem('sx-draft:welcome', goal);
      localStorage.setItem('sx-draft:welcome:refs', JSON.stringify([...pickRelRef.current]));
      if (goal.includes('⟦')) {
        localStorage.setItem('sx-draft:welcome:entities', JSON.stringify([...entityRefsRef.current]));
      }
    } catch {
      // 隐私模式写失败静默
    }
  }, [goal]);

  // 模型清单/缺省模型(2026-12-06 用户报障「新加的模型不在模型列表」):挂载拉取 + config-changed
  // settings/providers 帧重拉——曾只挂载快照一次,设置页加模型后欢迎页菜单滞留旧清单(daemon 侧
  // refreshModelLayer 热载的是共享切换器,补 GUI 重拉信号即闭环;会话内 pill 同款机制 use-chat-session-info)
  const cfgTicks = useConfigChanged(conn);
  useEffect(() => {
    conn.settings().then(
      (view) => {
        setDefaultModel(view.keys.find((k) => k.key === 'model')?.value ?? undefined);
        setModelChoices(view.providers.choices);
      },
      () => undefined,
    );
  }, [conn, cfgTicks.settings, cfgTicks.providers]);

  // 弹层外点收(模型/审批模式两弹层;usePopOutsideClose 单点,面板内点与锚钮自持)
  usePopOutsideClose(modelOpen, '.sx-menu-pop', '[aria-label="model"]', () => setModelOpen(false));
  usePopOutsideClose(modeOpen, '.sx-menu-pop', '[aria-label="approval mode"]', () => setModeOpen(false));

  // 弹层外点收:面板选择器并 .sx-session-row-pop(行菜单在座点选不收)+ .sx-editor-modal-backdrop
  // (行菜单「重命名」弹窗 ModalShell portal 到 body,在座时弹窗内 mousedown 不收本弹层——否则
  // 首次点输入框/保存即卸载弹层连带弹窗,改名静默丢,review Critical-1 修复)。全屏弹窗点外照收
  // =旧口径不变
  usePopOutsideClose(projOpen, '.proj-pop, .sx-session-row-pop, .sx-editor-modal-backdrop', '.choose-project-bar', () => setProjOpen(false));
  // + 面板外点收(面板内点与 + 钮自持);2026-10-31 用户裁定:主动点开 + 即拉最新技能清单(5s 节流在 fetch 侧)
  usePopOutsideClose(plusOpen, '.sx-plus-panel', '.composer-plus-btn', () => setPlusOpen(false));
  useEffect(() => {
    if (!plusOpen) return;
    fetchWelcomeSkills();
  }, [plusOpen]);
  // picked 上提镜像(mount+每次切换;App 侧 welcomePicked 消费)
  useEffect(() => {
    onPickedChange?.(picked);
  }, [picked, onPickedChange]);
  const sendRef = useRef<(opts?: { isoRandom?: boolean }) => void>(() => undefined);
  /** 草稿发送期展开单点(send/doSend 两份重复,D85 收敛):名称→id(目录已装载才生效,未装载
   *  原样=R5 纪律) → @短写→相对路径(会话内 submitText 展开为 md 链接) */
  const expandedGoal = (target: string): string =>
    expandEntityRefs(
      expandFileRefs(expandRefNames(goal, refEntries), target, (name) => {
        const picked = pickRelRef.current.get(name);
        if (picked !== undefined) return picked;
        return filePalFiles.find((f) => (pathBasename(f)) === name);
      }),
      entityRefsRef.current,
    ).trim();
  const send = (opts?: { isoRandom?: boolean }): void => {
    // 提交目标回落 preset(G10-C16 竞态收口:组内 + 的 preset effect 与提交赛跑时,以 preset 为准)
    const target = picked !== '' ? picked : (presetRoot ?? '');
    // G14.124 @短写发送期展开为 md 绝对链接(与会话内 submitText 同口径)
    const g = expandedGoal(target);
    if ((g === '' && images.length === 0) || target === '' || busy) return;
    // 切换确认弹窗在场(统计中/待确认)不重入:2026-11-16 实测回环的引信——弹窗 onSend 曾指回
    // 本函数,拦截条件未变即重开弹窗重拉代价面,永远到不了 doSend(按钮「不可点击」观感根因)
    if (switchPending !== null) return;
    // 分支选择落地(2026-11-10 用户裁定「选择不切换,发送时统一落地」):非隔离且选了异于当前的
    // 分支 → 先弹「切换并发送」确认(脏树带提交信息框,branchDiffStat 示代价);隔离 → worktree
    // 签出选中分支(被占 409 BRANCH_HELD → 弹「已被签出」重选/改名框);隔离但未选异于当前的
    // 分支 → 先弹「将创建新分支」确认(2026-11-13 用户裁定,不再静默自动建随机分支)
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
    if ((g === '' && images.length === 0) || target === '' || busy) return;
    const imgs = images.length > 0 ? images : undefined;
    // 修复环 F1:发送单点远程守卫——远程根武装态不落请求(worktree 参数恒 false,载荷无 worktree)
    const isolateOn = isolate === true && !pickedRemote && gitBr !== null && gitBr.current !== '';
    const treeBranch = isolateOn && selectedBranch !== '' ? selectedBranch : undefined;
    const proceed = (): void => {
      conn
        .newSession(target, mode === 'acceptEdits' ? 'acceptEdits' : undefined, isolateOn, treeBranch)
        .then(({ sessionId, worktree }) => {
        // G14.10:欢迎页选定的模型/思考强度随会话创建下发(会话未建前无 /session/:id 面)
        // 随建下发失败降级为缺省模型/强度继续开session(会话已建,回滚无意义);选择面下次可再切——
        // 降级可见面=模型 pill 实际档位,非静默丢失(轻口径,D30 收口口径)
        if (selModel !== undefined) void conn.setSessionModel(sessionId, selModel).catch(() => undefined);
        if (selEffort !== undefined) void conn.setSessionEffort(sessionId, selEffort).catch(() => undefined);
        // read-only 档建后补切(newSession mode 参数只收执行两档,spec §3.2;失败降级缺省档,
        // 快照回显自纠——降级口径同上)。plan 档同族补切(task 10 置灰解除,spec §5.2): armed
        // 提交经 planFlow 规划流程,批准落工作区编辑/拒绝保持
        if (mode === 'read-only') void conn.setSessionMode(sessionId, 'read-only').catch(() => undefined);
        if (mode === 'plan') void conn.setSessionMode(sessionId, 'plan').catch(() => undefined);
        setImages([]); // 图片随首条消息接力发出（pendingGoal 携图）,草稿即清
        try {
          localStorage.removeItem('sx-draft:welcome');
          localStorage.removeItem('sx-draft:welcome:refs');
        } catch {
          // 隐私模式写失败静默
        }
        onOpened(sessionId, worktree !== undefined ? worktree.path : target, g, imgs);
      })
      .catch((err: unknown) => {
        setBusy(false);
        if ((err as { code?: unknown } | null)?.code === 'BRANCH_HELD') {
          setHeldBranch(treeBranch ?? '');
          setError('');
          return;
        }
        // 工作目录被删(2026-11-21 用户补充):daemon 报 root does not exist → 友好化
        const msg = err instanceof Error ? err.message : String(err);
        setError(/root does not exist/i.test(msg)
          ? t('Working directory no longer exists — it may have been moved or deleted. Pick another folder.', '工作目录不存在——它可能已被移动或删除,请重新选择文件夹。')
          : msg);
      });
    };
    if (switchBranch !== undefined) {
      setBusy(true);
      setError('');
      (typeof conn.gitCommitCheckout === 'function'
        ? conn.gitCommitCheckout(target, switchBranch, false, switchMessage)
        : Promise.reject(new Error(t('Not supported', '不支持'))))
        .then(() => {
          setBusy(false);
          setSwitchPending(null);
          proceed();
        })
        .catch((err: unknown) => {
          setBusy(false);
          setSwitchPending(null); // 失败收弹窗:错误经 composer belowInput 回显(覆盖层之下不可见)
          setError(err instanceof Error ? err.message : String(err));
        });
      return;
    }
    proceed();
  };
  /** 弹窗「切换并发送」确认(2026-11-16 实测回环根修):此前 onSend 指回 send()——重开弹窗重拉
   *  代价面,永远到不了 doSend,已填提交信息随重开被清。直进 doSend(先提交并切换再建会话);
   *  失败时 doSend 自收弹窗,错误经 composer 错误条可见(弹窗覆盖层之下不可见) */
  const confirmSwitchSend = (): void => {
    const target = picked !== '' ? picked : (presetRoot ?? '');
    if (switchPending === null || target === '' || busy) return;
    void doSend(target, switchPending.branch, switchMsg);
  };
  sendRef.current = send;
  const baseName = pathBasename;
  /** G14.34:默认锚点统一显示「默认工作区」(default/sunshinex-default*带尾哈希变体同义) */
  const isDefaultPicked = picked !== '' && (() => {
    const nm = baseName(picked);
    return nm === 'default' || nm.startsWith('sunshinex-default');
  })();
  /** 选中条统一样式(2026-12-07 用户裁定「图标(电脑或云) 全局统一;默认锚不带设备段」+同日
   *  「全局 · 分隔改一主一副:项目主信息+设备定位信息(小一点暗一点)」):未选=选择项目(Folder),
   *  默认锚=默认工作区(Monitor),实体项目=项目名 · 设备段——项目名=别名优先回 basename(主段在前,
   *  TwoPartLabel 拆段显形;与侧栏 wsName/ProjectSelect projectRowLabel 同口径)。图标随选中分流
   *  (渲染位同判据)。声明位=rows 之后(设备段/别名查行)。 */
  const { welcomeCmdActive, setWelcomeCmdActive, setWelcomeSlashDismissed, fetchWelcomeSkills, welcomeSlashItems, slashItemsAt } = useWelcomeSlash(conn, picked, goal, goalRef);
  const { gitBr, branchOpen, setBranchOpen, branchRef, selectedBranch, pick: pickBranch, createBranchOnly, fetchRemote, setSelectedBranch: setSelBranch } = useWelcomeBranch(conn, picked, isDefaultPicked, setHint);
  const { rows, refreshRows, adoptWorkspace } = useWelcomeWorkspaces(conn, presetRoot, presetSeq, { setPicked, setProjOpen, setHint });
  const pickedRow = picked === '' || isDefaultPicked ? undefined : rows.find((r) => r.root === picked) as { name?: string; hostName?: string } | undefined;
  const pickedAlias = (pickedRow?.name ?? '').trim();
  const projName = picked === ''
    ? t('Choose project', '选择项目')
    : isDefaultPicked
      ? t('Default workspace', '默认工作区')
      : `${pickedAlias !== '' ? pickedAlias : baseName(picked)} · ${pillDeviceLabel(picked, pickedRow, t)}`;
  // 选择持久化+分支恢复单次闸(2026-11-12/13 用户裁定,细节见 use-welcome-persisted)
  useWelcomePersistedPicks({ picked, selectedBranch, isolate, gitBr, setSelBranch });
  /** 选项条窄宽隐现(2026-11-12 用户裁定「过窄自动隐现工作区/分支名,不换行不超视口」):
   *  名字 span 溢出打 data-cut=右缘 14px 渐隐(同页签隐现口径);条级不打点不裁剪——分支弹层
   *  向上伸出条外,条级 overflow 会连弹层一起截(227abef6 首版撤回根因)。ResizeObserver 盯条
   *  随宽重算,选中/项目名变更随内容重算 */
  const optsBarRef = useOptsBarCut([projName, gitBr, picked, selectedBranch]);
  return (
    <div className="sx-welcome sx-welcome-home" aria-label="welcome">
      <div className="welcome-hero">
        <WelcomeLogo />
        <h1 className="welcome-tagline">{t('What should we do today?', '今天要做些什么？')}</h1>
      </div>
      <div className="welcome-dock">
        <div className="welcome-options-bar" ref={optsBarRef}>
          <button
            type="button"
            className="choose-project-bar"
            aria-label={t('Choose workspace project', '选择工作区项目')}
            onClick={() => {
              setProjQuery('');
              setProjOpen((v) => !v);
            }}
          >
            {/* 图标随选中分流(2026-12-07 用户裁定):未选 Folder/默认锚+本地 Monitor/远程 Cloud */}
            {picked === '' ? (
              <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
            ) : pickedRemote ? (
              <Cloud size={14} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="wc-pill-label"><TwoPartLabel text={projName} /></span>
          </button>
          {/* G14.113 分支选择 pill(git 目录才显):当前分支+弹层切换 */}
          {gitBr !== null && gitBr.current !== '' && (
            <div className="pill-anchor" ref={branchRef}>
              <button
                type="button"
                className={`composer-pill branch-pill${selectedBranch !== '' ? ' picked' : ''}`}
                aria-label="git branch"
                aria-expanded={branchOpen}
                data-tip={selectedBranch !== '' ? `${t('Will switch to at send', '发送时将切换到')}: ${selectedBranch}` : `${t('Current branch', '当前分支')}: ${gitBr.current}`}
                onClick={() => setBranchOpen((v) => !v)}
              >
                <GitBranch size={14} strokeWidth={1.75} aria-hidden="true" />
                <span className="branch-pill-name wc-pill-label">{selectedBranch !== '' ? selectedBranch : gitBr.current}</span>
                <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              {branchOpen && (
                <WelcomeBranchMenu
                  gitBr={gitBr}
                  onPick={pickBranch}
                  onCreate={createBranchOnly}
                  selected={selectedBranch}
                  onFetch={fetchRemote}
                />
              )}
            </div>
          )}
          {/* 工作区隔离 pill(2026-11-10,git 项目才显;Task 14:远程 root 不渲染——worktree
              签出在远程工作区被 harness 显式拒,双保险前端隐藏):武装态高亮;首开弹益处/代价说明框 */}
          {!pickedRemote && gitBr !== null && gitBr.current !== '' && (
            <button
              type="button"
              className={`composer-pill isolate-pill${isolate ? ' on' : ''}`}
              aria-label="isolate workspace"
              aria-pressed={isolate}
              data-tip={isolate ? t('Isolated workspace on — click to turn off', '隔离工作区已开启，点击关闭') : t('Isolated workspace (git worktree)', '隔离工作区（git worktree）')}
              onClick={() => (isolate ? setIsolate(false) : setIsoOpen(true))}
            >
              <FolderGit2 size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{t('Isolate', '隔离')}</span>
            </button>
          )}
        </div>
        {/* 发送前切换确认(全局 portal):branchDiffStat 代价面;脏树=提交信息框+±数量;
            确认=confirmSwitchSend 直进 doSend(2026-11-16 回环根修,不再指回 send 重开弹窗) */}
        {switchPending !== null && (
          <WelcomeSwitchDialog
            pending={switchPending}
            msg={switchMsg}
            onMsg={setSwitchMsg}
            busy={busy}
            onSend={confirmSwitchSend}
            onClose={() => setSwitchPending(null)}
          />
        )}
        {/* 隔离未选异于当前的分支(全局 portal):留空=显式同意随机命名;重选=重开分支菜单 */}
        {isoBranchPending && gitBr !== null && (
          <WelcomeIsoBranchDialog
            current={gitBr.current}
            newBranch={isoNewName}
            onNewBranch={setIsoNewName}
            busy={busy}
            onClose={() => setIsoBranchPending(false)}
            onPickAnother={() => {
              setIsoBranchPending(false);
              setBranchOpen(true);
            }}
            onCreate={(b) => {
              setIsoBranchPending(false);
              if (b !== '') setSelBranch(b);
              // 留空=显式同意随机,isoRandom 直传放行 send 拦截(setTimeout 等分支态刷新落定)
              setTimeout(() => sendRef.current(b === '' ? { isoRandom: true } : undefined), 0);
            }}
          />
        )}
        {/* 隔离分支被占(全局 portal):输入框空=随机新分支;重选分支=重开分支菜单 */}
        {heldBranch !== null && (
          <WelcomeHeldBranchDialog
            branch={heldBranch}
            newBranch={heldNew}
            onNewBranch={setHeldNew}
            busy={busy}
            onClose={() => setHeldBranch(null)}
            onPickAnother={() => {
              setHeldBranch(null);
              setBranchOpen(true);
            }}
            onCreate={(b) => {
              setHeldBranch(null);
              setSelBranch(b);
              setTimeout(() => sendRef.current(), 0);
            }}
          />
        )}
        {/* 全局弹窗(2026-11-10 用户裁定「弹窗是全局的」):portal 到 body——composer 祖先带定位上下文,
            内联 modal-overlay 的 fixed 会被困住落底部 */}
        {isoOpen && <WelcomeIsoDialog onConfirm={() => { setIsolate(true); setIsoOpen(false); }} onClose={() => setIsoOpen(false)} />}
        {projOpen && (
          <ProjectSelect
            rows={rows}
            picked={picked}
            query={projQuery}
            onQuery={setProjQuery}
            onPick={(root) => {
              setPicked(root);
              setProjOpen(false);
            }}
            conn={conn}
            onCreateProject={() => setCreateOpen(true)}
            onRenamed={refreshRows}
            onRemoved={refreshRows}
            onOpenRemoteHostSettings={() => openSettingsPane('remote')}
            hint={hint}
            projRef={projRef}
          />
        )}
        {/* 「创建项目」弹窗(组件一):成功 onConfirm(root) 回抛=收编选中+清单静默回源(行为对齐
            旧 registerFolder 后回源口径,新建项目免切页即入选中条);取消=关弹窗(选择弹层随
            全屏 portal 点外收,旧 DirPicker 同拍口径) */}
        {createOpen && (
          <ProjectCreateDialog
            conn={conn}
            onConfirm={(root) => {
              setCreateOpen(false);
              adoptWorkspace(root);
              refreshRows();
            }}
            onCancel={() => setCreateOpen(false)}
          />
        )}
        {/* 输入卡 = 会话中同一份 ComposerCard(唯一差异:欢迎页在卡外多项目选择条)。
            highlight 第5参 composer=true(2026-11-06 用户实测「光标越来越多偏」根修):漏传=
            高亮层走气泡分支(无定界符/占位区,芯片 56px)而 textarea 原文=全 token(79.8px),
            每枚恒差 23.8px——层与原文位置的隔阂即「光标越来越飞,越多偏越多」 */}
        <ComposerCard
          label="welcome goal"
          disabled={opening}
          inputRef={goalRef}
          entityLedger={entityRefsRef}
          images={images}
          onRemoveImage={(i) => setImages((cur) => cur.filter((_, idx) => idx !== i))}
          onImageOpen={setLightboxSrc}
          onPasteFiles={attachImages}
          highlight={hasMentionTokens(goal) ? renderMentionSpans(goal, (n) => pickRelRef.current.get(n) ?? filePalFiles.find((f) => pathBasename(f) === n), undefined, undefined, true, null, entityRefsRef.current) : undefined}
          onDropEntity={(ref) => {
            insertEntityChip(ref, { get: () => goal, set: setGoal, ta: () => goalRef.current, ledger: entityRefsRef.current });
          }}
          onDropFile={(rel) => {
            // 与会话内同构:拖入 → @文件名短写+账本记绝对/相对路径(insertRefToken 单点,目录保尾斜杠标记)
            insertRefToken(rel, { get: () => goal, set: setGoal, ta: () => goalRef.current, ledger: pickRelRef.current });
          }}
          onDropPaths={(paths) => {
            // 外部拖拽(2026-11-14 资源管理器拖文件/文件夹):绝对路径归一 @短写(picked 根下相对化),同内部拖入语言
            for (const { base, ledger } of dropRefsOf(paths, picked)) {
              insertRefBase(base, ledger, { get: () => goal, set: setGoal, ta: () => goalRef.current, ledger: pickRelRef.current });
            }
          }}
          value={goal}
          rows={Math.min(6, Math.max(1, (goal.match(/\n/g) ?? []).length + 1))}
          placeholder={
            officeMode
              ? t('Describe the goal, results are delivered', '描述目标即可交付结果')
              : t('Describe the goal to start (@ adds context, / picks commands)', '描述目标开始任务（@ 添加上下文、/ 选择命令）')
          }
          onChange={(v) => {
            setGoal(v);
            setWelcomeSlashDismissed(null); // G14.213 Esc 收起后任何编辑即重新放行 / 面板
            if (v.includes('/')) fetchWelcomeSkills(); // G14.213 惰性拉技能清单(敲 / 起手一次)
            // G14.124 面板跟随输入(光标前 @token 即开);无匹配=渲染面自然关闭
            const caret = goalRef.current?.selectionStart ?? v.length;
            const m = /@([\w./:\\-]*)$/.exec(v.slice(0, caret));
            const rt = refTokenAt(v, caret);
            if (m !== null) {
              setFilePal({ query: m[1] ?? '', from: caret - (m[1]?.length ?? 0) - 1 });
              setFilePalActive(0); // G14.2xx 查询变更即重置 active(残留箭头位回车选中邻项)
              setRefPal(null); // 面板互斥(与 Chat 同款)
              refreshFilePalFiles();
            } else if (rt !== null) {
              // $/# 引用面板触发(2026-11-05 用户裁定:欢迎页与会话页同构)——锚符号+空 query 起手
              setRefPal(rt);
              setRefActive(0);
              loadRefEntries();
            } else {
              if (filePal !== null) setFilePal(null);
              if (refPal !== null) setRefPal(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === '/') fetchWelcomeSkills(); // G14.213 / 起手即拉技能清单
            // G14.212 token 原子性(与会话内同构):整删 + 不可在 token 中间落字(键入/IME)
            if (e.key === 'Backspace' || e.key === 'Delete') {
              const ta = e.currentTarget as HTMLTextAreaElement;
              const caret = ta.selectionStart ?? goal.length;
              if (ta.selectionStart === ta.selectionEnd) {
                const range = tokenDeleteRange(goal, caret, e.key);
                if (range !== null) {
                  e.preventDefault();
                  const [s, e2] = range;
                  setGoal((prev) => prev.slice(0, s) + prev.slice(e2));
                  requestAnimationFrame(() => { goalRef.current?.setSelectionRange(s, s); });
                  return;
                }
              }
            }
            if ((e.key.length === 1 || e.key === 'Process') && !e.ctrlKey && !e.metaKey && !e.altKey) {
              const ta = e.currentTarget as HTMLTextAreaElement;
              const cs = ta.selectionStart ?? goal.length;
              const ce = ta.selectionEnd ?? cs;
              const [as, ae] = atomicRange(goal, cs, ce);
              if (as !== cs || ae !== ce) {
                e.preventDefault();
                ta.setSelectionRange(ae, ae);
                return;
              }
            }
            // G14.213 ←/→ 单击跨整个 token(有选区时原生移动)
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              const ta = e.currentTarget as HTMLTextAreaElement;
              const c = ta.selectionStart ?? 0;
              const ce = ta.selectionEnd ?? c;
              if (c === ce) {
                const dir = e.key === 'ArrowLeft' ? -1 : 1;
                const nc = c + dir;
                if (nc >= 0 && nc <= ta.value.length) {
                  const span = tokenSpanAt(ta.value, nc);
                  if (span !== null) {
                    e.preventDefault();
                    const to = dir < 0 ? span[0] : span[1];
                    ta.setSelectionRange(to, to);
                  }
                }
              }
            }
            if (e.key !== 'Process' && e.nativeEvent.isComposing !== true) guards.goalComposingRef.current = false;
            // G14.121 @ 文件面板(与会话内同构):任意位置 @token → 最近改动文件清单;
            // 选中插入 @相对路径(发送期统一展开为 md 绝对链接);面板开时 Enter/↑↓ 归面板
            const taEl = e.currentTarget as HTMLTextAreaElement;
            const caret = taEl.selectionStart ?? goal.length;
            const atMatch = /@([\w./:\\-]*)$/.exec(goal.slice(0, caret));
            if (atMatch !== null) {
              setFilePal({ query: atMatch[1] ?? '', from: caret - (atMatch[1]?.length ?? 0) - 1 });
              setRefPal(null); // 面板互斥
              refreshFilePalFiles();
            } else if (filePal !== null) {
              setFilePal(null);
            }
            // $/# 引用面板键分支(2026-11-05;先于 @/命令面板——同 Chat 链序):↑↓ 单域循环、
            // Esc 收、Enter 插入;锚符号已被改写=面板不拦键
            const effRefTok = refTokenAt(goal, caret);
            const effRefPal = effRefTok ?? refPal;
            if (effRefPal !== null && (effRefTok !== null || goal[effRefPal.from] === effRefPal.sym)) {
              // 面板行单点(refPanelItems,D85——与新代四面同源;欢迎页 catalog-only 形态,实时段
              // 全空=旧形单段零回归)
              const refItems = buildRefPanelItems(refEntries, effRefPal.query, effRefPal.sym);
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (refItems.length > 0) {
                  setRefActive((a) => (e.key === 'ArrowDown' ? (a + 1) % refItems.length : (a - 1 + refItems.length) % refItems.length));
                }
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setRefPal(null);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && refItems.length > 0) {
                e.preventDefault();
                const item = refItems[Math.min(refActive, refItems.length - 1)];
                // 键盘路同一份插入件(insertRefPick,D85:分隔守卫/名称显形随单点;名称显形=2026-11-20
                // 用户裁定,发送期 expandedGoal 按目录还原 id;pinTo=已焦点 textarea,焦点 no-op 钉光标)
                insertRefPick(setGoal, {
                  sym: item.sym,
                  label: refPickLabel(item),
                  atFrom: effRefPal.from,
                  queryLen: effRefPal.query.length,
                  close: () => setRefPal(null),
                  pinTo: () => goalRef.current,
                });
                return;
              }
            }
            const items = picked === '' ? [] : rankFileHits(filePalFiles, filePal?.query ?? '');
            if (filePal !== null && items.length > 0) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setFilePalActive((a) => (e.key === 'ArrowDown' ? (a + 1) % items.length : (a - 1 + items.length) % items.length));
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setFilePal(null);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                const rel = items[Math.min(filePalActive, items.length - 1)];
                // G14.126 短写显形+记账供发送期展开——applyFilePick 单点(D86;G14.211 光标钉)
                applyFilePick(pickRelRef, setGoal, { rel, atFrom: filePal.from, queryLen: filePal.query.length, close: () => setFilePal(null), pinTo: () => goalRef.current });
                return;
              }
            }
            // G14.213 欢迎页 / 命令+技能面板(与会话内同构):行首 /token → 命令+技能,行中 → 仅
            // 技能池(2026-11-05 用户二次裁定);↑↓ 选择、Enter/Tab 补全 `/cmd `(执行发生在会话
            // 建立后:pendingGoal 经 submitText 命令门控),Esc 本次收起;无匹配=面板不开
            const slashTok = slashTokenAt(goal, caret);
            const slashItems = slashItemsAt(goal, caret); // 与渲染期 welcomeSlashItems 同派生单点
            if (slashTok !== null && slashItems.length > 0) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setWelcomeCmdActive((a) => (e.key === 'ArrowDown' ? (a + 1) % slashItems.length : (a - 1 + slashItems.length) % slashItems.length));
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setWelcomeCmdActive(0);
                setWelcomeSlashDismissed(`/${slashTok.query}`);
                return;
              }
              if ((e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) || e.key === 'Tab') {
                e.preventDefault();
                const item = slashItems[Math.min(welcomeCmdActive, slashItems.length - 1)];
                if (item !== undefined) {
                  // 2026-12-10 协议统一：命令/技能落实体 chip（命令发送后由 daemon 拦截执行）
                  insertEntityPick({ kind: item.kind === 'skill' ? 'skill' : 'cmd', id: item.name, label: item.name }, {
                    atFrom: slashTok.from,
                    queryLen: Math.max(0, caret - slashTok.from - 1),
                    get: () => goalRef.current?.value ?? goal,
                    setText: setGoal,
                    ledger: entityRefsRef.current,
                    close: () => {},
                    pinTo: () => goalRef.current,
                  });
                  setWelcomeCmdActive(0);
                }
                return;
              }
            }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            onBeforeInput={guards.onBeforeInput}
            onPasteGuard={guards.onPasteGuard}
            onCompositionGuard={guards.onCompositionGuard}
            onCompositionEndGuard={guards.onCompositionEndGuard}
            onSelectGuard={guards.onSelectGuard}
          overlays={
            <WelcomeOverlays
              conn={conn}
              goal={goal}
              setGoal={setGoal}
              goalRef={goalRef}
              picked={picked}
              refPal={refPal}
              setRefPal={setRefPal}
              refEntries={refEntries}
              refActive={refActive}
              setRefActive={setRefActive}
              filePal={filePal}
              setFilePal={setFilePal}
              filePalFiles={filePalFiles}
              filePalActive={filePalActive}
              setFilePalActive={setFilePalActive}
              welcomeSlashItems={welcomeSlashItems}
              welcomeCmdActive={welcomeCmdActive}
              setWelcomeCmdActive={setWelcomeCmdActive}
              plusOpen={plusOpen}
              setPlusOpen={setPlusOpen}
              attachImages={attachImages}
              pickRelRef={pickRelRef}
              onInsertEntity={(ref) => {
                insertEntityChip(ref, { get: () => goal, set: setGoal, ta: () => goalRef.current, ledger: entityRefsRef.current });
                setPlusOpen(false);
              }}
              onPickRefEntity={(item, anchor) => {
                insertEntityPick(entityRefOfRefItem(item), {
                  ...anchor,
                  get: () => goalRef.current?.value ?? goal,
                  setText: setGoal,
                  ledger: entityRefsRef.current,
                  close: () => setRefPal(null),
                  pinTo: () => goalRef.current,
                });
              }}
              onPickSlashItem={(item, range) => {
                insertEntityPick({ kind: item.kind === 'skill' ? 'skill' : 'cmd', id: item.name, label: item.name }, {
                  atFrom: range.from,
                  queryLen: Math.max(0, range.caret - range.from - 1),
                  get: () => goalRef.current?.value ?? goal,
                  setText: setGoal,
                  ledger: entityRefsRef.current,
                  close: () => {},
                  pinTo: () => goalRef.current,
                });
              }}
            />
          }
          belowInput={error !== '' ? <div className="proj-hint" role="alert">{error}</div> : undefined}
          footLeft={
            <>
              {/* + 开附加面板(卡顶同宽浮层:命令/技能;文件区需会话——欢迎页不渲染) */}
              <button
                type="button"
                className="composer-pill composer-plus-btn"
                aria-label="add attachment"
                aria-expanded={plusOpen}
                data-tip={t('Add context', '添加上下文')}
                onClick={() => setPlusOpen((v) => !v)}
              >
                <PlusAddIcon size={16} />
              </button>
              {/* 审批模式:弹层锚按钮正上方(pill-anchor) */}
              <div className="pill-anchor">
                <button
                  type="button"
                  className={'composer-pill' + (mode === 'full-access' ? ' mode-pill-warn' : '')}
                  aria-label="approval mode"
                  aria-expanded={modeOpen}
                  // D51 G-4:窄栏塌缩(sx-main-narrow)时 tooltip 承载当前模式名——与会话内 pill 同构;
                  // Task 14:远程 root 且 full-access 时追加「将在远程机器执行」注脚
                  data-tip={sessionModeTip(mode, pickedRemote)}
                  onClick={() => setModeOpen((v) => !v)}
                >
                  {/* G14.133 分档图标与菜单同源(ModeIcon)——静态 Hand 两套渲染退役;
                      标签/箭头走 pill-label/pill-chevron 类:pills-tight 实测塌缩按类收,
                      裸文本无类收不到(600 窗欢迎页「完全访问」不塌的根因),文案由 data-tip 承载 */}
                  <ModeIcon mode={mode} />
                  <span className="pill-label">{sessionModeLabel(mode)}</span>
                  <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
                {modeOpen && (
                  <ModeMenu
                    mode={mode}
                    ariaLabel="approval mode menu"
                    remoteRoot={pickedRemote}
                    onPick={(m) => {
                      setMode(m);
                      setModeOpen(false);
                    }}
                  />
                )}
              </div>
            </>
          }
          footRight={
            <>
              {/* 模型 pill(G14.10 Codex 形):点击弹层 = 模型列表 + 思考强度滑动块;选定随会话创建下发 */}
              <div className="pill-anchor">
              <button
                type="button"
                className="composer-pill model-pill"
                aria-label="model"
                aria-expanded={modelOpen}
                data-tip={selModel ?? defaultModel ?? modelChoices[0]?.id ?? undefined}
                onClick={() => setModelOpen((v) => !v)}
              >
                {/* 2026-10-29 用户裁定:默认兜底显示当前(首个)provider 的第一个 model——不再笼统「默认模型」 */}
                {currentModelLabel}
                <EffortChip effort={selEffort ?? 'medium'} />
                <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              {modelOpen && (
                <ModelMenu
                  choices={modelChoices}
                  current={selModel ?? defaultModel}
                  effort={selEffort ?? 'medium'}
                  onPick={(id, e) => {
                    setSelModel(id);
                    if (e !== undefined) setSelEffort(e);
                  }}
                  onEffort={setSelEffort}
                  onManage={() => setModelOpen(false)}
                />
              )}
              </div>
              {/* 语音输入(2026-12-05 三轮):不可用不渲染;solo(空草稿独占发送槽位)白底同 .send
                  形,落字后无底从属位恒在发送钮左侧(写到一半随时续说);busy(建会话在途)只留发送钮 */}
              {!busy && voice.supported && (
                <div className="sx-voice-anchor">
                  <button
                    type="button"
                    className={'sx-voice-btn' + (voice.listening ? ' listening' : '') + (!hasDraftContent ? ' solo' : '') + (voice.transcribing ? ' transcribing' : '')}
                    aria-label={voice.listening ? 'stop voice input' : 'voice input'}
                    aria-pressed={voice.listening}
                    data-tip={voice.listening ? t('Stop voice', '停止语音') : voiceKeys === null ? t('Voice input', '语音输入') : `${t('Voice input', '语音输入')} · ${voiceKeys}`}
                    onClick={voice.toggle}
                  >
                    {voice.transcribing ? <span className="run-spinner" aria-hidden="true" /> : <VoiceWaveIcon size={16} active={voice.listening} />}
                  </button>
                  {voice.error !== null && <div className="sx-voice-err" role="status">{voice.error}</div>}
                </div>
              )}
              {(hasDraftContent || busy || !voice.supported) && (
              <button
                type="button"
                className="send"
                aria-label="send"
                data-tip={`${t('Send', '发送')} · Enter`}
                // 弹窗在场(含代价面统计中)禁用:2026-11-16 实测「加载期间没有禁用发送按钮」
                disabled={opening || busy || switchPending !== null || (goal.trim() === '' && images.length === 0) || picked === ''}
                onClick={() => send()}
              >
                <ArrowUp size={16} strokeWidth={2.25} aria-hidden="true" />
              </button>
              )}
            </>
          }
        />
        {lightboxSrc !== undefined && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(undefined)} />}
      </div>
    </div>
  );
}
