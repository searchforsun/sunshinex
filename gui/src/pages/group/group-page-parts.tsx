import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import {
  ArrowUp, Check, ChevronDown, Copy, Eye, EyeOff, Gauge, KanbanSquare, MessagesSquare, Mic, MoreHorizontal, PanelLeft, Search, Square, Trash2, Users,
} from 'lucide-react';
import type { SunxGroupMemberRow, SunxGroupPatch } from '../../connection-types';
import { DEFAULT_PEER_LOOP_DEPTH_CAP, DEFAULT_PEER_RATE_LIMIT_PER_MINUTE } from '../../group-contract';
import { ModalShell } from '../../components/modal-shell';
import { BusyContent } from '../../components/busy';

/** ask 回答值形（与宿主同源：Connection.replyAsk 第二参） */
type AskAnswer = Parameters<Connection['replyAsk']>[1];
import type { Connection } from '../../connection';
import type { NavControls } from '../../nav-history';
import { NavButtons } from '../../NavButtons';
import { t } from '../../i18n';
import { SunxIcon } from '../../sunx-icon';
import { AskCard, pickAnswered } from '../chat/PendingCards';
import type { AskPick } from '../chat/PendingCards';
import { AskPager } from '../chat/AskPager';
import { EffortChip } from '../../effort-slider';
import { PlusAddIcon } from '../../components/project-row-ui';
import { ModeIcon, ModeMenu, sessionModeLabel } from '../../composer/mode-menu';
import { FullAccessConfirmDialog } from '../../composer/full-access-confirm';
import { ModelMenu, modelLabelOf } from '../../model-menu';
import { useVoiceInput } from '../../composer/use-voice-input';
import { VoiceWaveIndicator } from '../../composer/VoiceWaveIndicator';
import type { VoiceConn } from '../../composer/use-voice-input';
import { useShortcutKeys } from '../../shortcuts/store';
import { baseModelName } from '../../ui-util';
import { ImageLightbox } from '../../ImageLightbox';
import { NewSunxDialog } from '../../welcome/NewSunxDialog';
import { openCreateInChat } from '../../settings/create-in-chat-bus';

// D114 批6 拆分件（docs/TECH-DEBT-LOG.md D114；页面装配件）：群聊页四簇 JSX 组件化——
// GroupTopbar（顶栏/⋯菜单/运行中速览/右缘钮对）、GroupAskDock（ask 单卡分页弹窗）、
// GroupComposerPills（footLeft/footRight 权限·模型 pill 弹层簇+发送钮）、GroupDialogs
// （改名/新建 SUNX/群聊设置/灯箱对话框）。全部纯呈现（ownerCopied 唯一自管态,复制回执 1.2s 自隐）；
// 态权威留宿主（menuOpen 入 popsOpen 外点收口计算,settingsPop 跨 pill+外点 effect），经 props 注入。

/** 未接语音面的 setter 垫片（useVoiceInput 钩子恒跑;垫片永不触达——setInput/inputRef 未齐备即不渲染语音钮） */
const noSetValue = (() => undefined) as Dispatch<SetStateAction<string>>;

/** 群页顶栏：群图标+群名，⋯ 紧贴群名右侧；Sunx 面板/查询两钮
 *  固定窗控「—」左侧（.sx-group-topbar-right fixed），不随主列宽流动。 */
export function GroupTopbar({ groupId, groupName, renameSeed, members, menuOpen, setMenuOpen, setNewSunxOpen, setNameDraft, setNameOpen, onOpenGroupSettings, canDeleteGroup, onOpenDelete, hideMemberInteractions, toggleInteractionsBusy, onToggleInteractions, sunxPanelOpen, setSunxPanelOpen, searchOpen, onSearchClose, onToggleSearch, onOpenMember, menuClosed, onToggleMenu, nav }: {
  groupId: string;
  groupName: string;
  /** 改名菜单预填源（宿主 detail.group.name 直传,组件不依赖 detail 整体） */
  renameSeed: string;
  members: SunxGroupMemberRow[];
  menuOpen: boolean;
  setMenuOpen: (upd: boolean | ((v: boolean) => boolean)) => void;
  setNewSunxOpen: (v: boolean) => void;
  setNameDraft: (v: string) => void;
  setNameOpen: (v: boolean) => void;
  /** 打开群聊设置弹窗（宿主关菜单并置开态） */
  onOpenGroupSettings: () => void;
  /** 非默认群可删除（默认群是存量兜底，不提供删除） */
  canDeleteGroup: boolean;
  onOpenDelete: () => void;
  /** 成员交互消息当前是否隐藏 */
  hideMemberInteractions: boolean;
  /** 成员交互开关写面在途（原地 loading 并禁连点） */
  toggleInteractionsBusy?: boolean;
  onToggleInteractions: () => void;
  sunxPanelOpen: boolean;
  setSunxPanelOpen: (upd: boolean | ((v: boolean) => boolean)) => void;
  searchOpen: boolean;
  onSearchClose: () => void;
  onToggleSearch?: () => void;
  onOpenMember: (journalId: string, runSeq?: number, text?: string) => void;
  menuClosed?: boolean;
  onToggleMenu?: () => void;
  nav?: NavControls;
}): JSX.Element {
  /** 复制群主 ID 原地回执：Copy→Check 1.2s,替代底部 sx-toast——
   *  纯顶栏自管态（外点收口只关菜单,回执图标随菜单离场） */
  const [ownerCopied, setOwnerCopied] = useState(false);
  return (
    <header className="chat-topbar sx-group-topbar" data-drag-band>
      {/* 菜单关闭态呼出簇：《》导航钮对+【|】重开菜单——群页盖住
          会话顶栏（menu-occ=0 时连呼出钮簇一并盖住）,页内自备同簇（欢迎页 sx-welcome-nav 同构） */}
      {menuClosed === true && onToggleMenu !== undefined && nav !== undefined && (
        <span className="sx-group-nav">
          <NavButtons nav={nav} />
          <button
            type="button"
            className="sx-winbtn sx-menu-reopen"
            aria-label="toggle menu"
            data-tip={t('Open menu', '打开菜单')}
            onClick={onToggleMenu}
          >
            <PanelLeft size={14} strokeWidth={1.75} />
          </button>
        </span>
      )}
      <span className="chat-title">
        <span className="sx-ws-folder" aria-hidden="true">
          <MessagesSquare size={16} strokeWidth={1.75} />
        </span>
        <span className="chat-title-text">{groupName}</span>
      </span>
      <span className="pill-anchor sx-group-more-wrap">
        <button type="button" className="sx-iconbtn sx-group-more-btn" aria-label="group menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
          <MoreHorizontal size={16} strokeWidth={1.75} />
        </button>
        {menuOpen && (
          <div className="sx-menu-pop sx-group-more-pop" role="menu">
            <button type="button" role="menuitem" className="sx-menuitem" onClick={() => { setMenuOpen(false); setNewSunxOpen(true); }}>
              <SunxIcon size={14} /> {t('New Sunx', '新建 SUNX')}
            </button>
            <button type="button" role="menuitem" className="sx-menuitem" onClick={() => { setMenuOpen(false); setNameDraft(renameSeed); setNameOpen(true); }}>
              <MessagesSquare size={14} strokeWidth={1.75} /> {t('Rename group', '编辑群名')}
            </button>
            <button type="button" role="menuitem" className="sx-menuitem" onClick={onOpenGroupSettings}>
              <Gauge size={14} strokeWidth={1.75} /> {t('Group settings', '群聊设置')}
            </button>
            {/* 复制群主 ID（「不要下方 toast,和项目风格一样,前缀图标原地显√」）：
                点击复制,前缀图标 Copy→Check 原地回执 1.2s */}
            <button type="button" role="menuitem" className="sx-menuitem" onClick={() => {
              // √ 先显后收（「√产生后再关掉弹窗」）：复制成功图标转 √ 1.2s,
              // 回执可见后菜单才收(点外收口仍随时生效)
              const p = navigator.clipboard?.writeText(groupId);
              if (p !== undefined) p.then(() => {
                setOwnerCopied(true);
                window.setTimeout(() => {
                  setOwnerCopied(false);
                  setMenuOpen(false);
                }, 1200);
              }, () => setMenuOpen(false));
            }}>
              {ownerCopied ? <Check size={14} strokeWidth={2} /> : <Copy size={14} />} {t('Copy owner ID', '复制群主 ID')}
            </button>
            {canDeleteGroup && (
              <>
                <div className="sx-menu-divider" role="separator" />
                <button type="button" role="menuitem" className="sx-menuitem sx-menuitem-danger" onClick={() => { setMenuOpen(false); onOpenDelete(); }}>
                  <Trash2 size={14} strokeWidth={1.75} /> {t('Delete group', '删除群聊')}
                </button>
              </>
            )}
          </div>
        )}
      </span>
      {/* 运行中成员速览（「顶部 ⋯ 右侧显示正在运行的 sunx:转圈图标+名称,点击跳转」）：
          数据=成员 1.5s 轮询的 running 位;点击跳该 sunx 会话 */}
      {members.filter((m) => m.running === true).map((m) => (
        <button key={m.id} type="button" className="sx-group-runpill" data-tip={t('Open session', '打开会话')} onClick={() => onOpenMember(m.id)}>
          <span className="run-spinner" aria-hidden="true" />
          <span className="sx-group-runpill-name">{m.name}</span>
        </button>
      ))}
      <div className="sx-group-topbar-right">
        <button
          type="button"
          className="sx-iconbtn"
          aria-label={t('Member interactions', '成员交互消息')}
          aria-pressed={hideMemberInteractions}
          aria-busy={toggleInteractionsBusy === true}
          disabled={toggleInteractionsBusy === true}
          data-tip={hideMemberInteractions ? t('Show member interactions', '显示成员交互消息') : t('Hide member interactions', '隐藏成员交互消息')}
          onClick={onToggleInteractions}
        >
          <BusyContent busy={toggleInteractionsBusy === true} size={16}>
            {hideMemberInteractions ? <EyeOff size={16} strokeWidth={1.75} aria-hidden="true" /> : <Eye size={16} strokeWidth={1.75} aria-hidden="true" />}
          </BusyContent>
        </button>
        <button
          type="button"
          className="sx-iconbtn"
          aria-label="sunx panel"
          aria-expanded={sunxPanelOpen}
          data-tip={t('Sunx panel', 'SUNX 面板')}
          onClick={() => {
            if (!sunxPanelOpen && searchOpen) onSearchClose();
            setSunxPanelOpen((v) => !v);
          }}
        >
          <KanbanSquare size={16} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="sx-iconbtn"
          aria-label="search group messages"
          aria-expanded={searchOpen}
          data-tip={t('Search group messages', '查询群消息')}
          onClick={onToggleSearch}
        >
          <Search size={16} strokeWidth={1.75} />
        </button>
      </div>
    </header>
  );
}

/** ask 单卡分页弹窗（「来自 sunx 的 ask_question 显示在弹窗内部;顶栏左=来自哪里,
 *  右=数量与位置 1/N 可切换;正文在上;弹窗有最大高度」）：头行 From+成员 与 1/N（‹ › 切换）,
 *  正文+选项在限高滚动区,底部 Skip/Submit 只针对当前条。游标钳制在 useAskCursor（宿主）。 */
export function GroupAskDock({ askItems, askPicks, askCur, setAskIdx, setAskPick, answerAsk, submitAsk, onOpenMember }: {
  askItems: Array<{ pid: string; req: import('../../connection-types').GuiAskReq; member: SunxGroupMemberRow }>;
  askPicks: Record<string, AskPick>;
  askCur: number;
  setAskIdx: Dispatch<SetStateAction<number>>;
  setAskPick: (pid: string, patch: Partial<AskPick>) => void;
  answerAsk: (pid: string, answer: AskAnswer) => void | Promise<unknown>;
  submitAsk: (item: { pid: string }) => void | Promise<unknown>;
  onOpenMember: (journalId: string, runSeq?: number, text?: string) => void;
}): JSX.Element {
  // ask 弹窗化：单卡分页替代纵向堆叠（游标已钳,集合缩小回写自愈）
  const idx = askCur;
  const item = askItems[idx]!;
  const pick = askPicks[item.pid] ?? { labels: [], custom: '' };
  const [pending, setPending] = useState<'skip' | 'submit' | null>(null);
  const track = (kind: 'skip' | 'submit', result: void | Promise<unknown>): void => {
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setPending(kind);
      void Promise.resolve(result).catch(() => undefined).finally(() => setPending(null));
    }
  };
  return (
    <div className="ask-dock sx-group-ask-dock">
      <div className="sx-group-ask-head">
        <span className="sx-group-ask-source">
          <span>{t('From', '来自')}</span>
          {/* 来源=图标+名称,蓝色可点跳成员会话 */}
          <button type="button" className="sx-group-ask-who" onClick={() => onOpenMember(item.member.id)}>
            <SunxIcon size={14} strokeWidth={1.75} />
            <span>{item.member.name}</span>
          </button>
        </span>
        <AskPager count={askItems.length} idx={idx} setIdx={setAskIdx} disableSingle />
      </div>
      <div className="ask-scroll sx-group-ask-body">
        <AskCard req={item.req} pick={pick} onPick={(patch) => setAskPick(item.pid, patch)} />
      </div>
      <div className="ask-actions">
        <button type="button" disabled={pending !== null} aria-busy={pending === 'skip'} onClick={() => { if (pending !== null) return; track('skip', answerAsk(item.pid, { type: 'dismissed' })); }}>
          <BusyContent busy={pending === 'skip'}>{t('Skip', '跳过')}</BusyContent>
        </button>
        <button type="button" className="primary" disabled={!pickAnswered(pick) || pending !== null} aria-busy={pending === 'submit'} onClick={() => { if (pending !== null) return; track('submit', submitAsk(item)); }}>
          <BusyContent busy={pending === 'submit'}>{t('Submit', '提交')}</BusyContent>
        </button>
      </div>
    </div>
  );
}

/** footLeft/footRight pill 簇（「换主对话同件」）：+ 面板钮、权限 ModeMenu
 *  弹层（置顶「跟随成员」=群聊专属档）、模型清单+EffortSlider 弹层、发送钮。modeLabel/modelLabel
 *  派生随件（空串=跟随成员,模型名按聊天同款短名收敛）。弹层开关态 settingsPop 权威在宿主
 *  （外点收口 effect 消费），经 props 注入。 */
export function GroupComposerPills({ side, mode, setMode, effort, setEffort, models, model, setModel, sending, input, images, send, settingsPop, setSettingsPop, setPlusOpen, setMentionOpen, setInput, inputRef, conn }: {
  /** 渲染侧（ComposerCard footLeft/footRight 双槽各自取用） */
  side: 'left' | 'right';
  mode: '' | 'read-only' | 'acceptEdits' | 'full-access';
  setMode: (v: '' | 'read-only' | 'acceptEdits' | 'full-access') => void;
  effort: string;
  setEffort: (v: string) => void;
  models: Array<{ id: string; model: string; displayName?: string; effort?: string; supportsImages?: boolean }>;
  model: string;
  setModel: (v: string) => void;
  sending: boolean;
  input: string;
  images: string[];
  send: () => Promise<void> | void;
  settingsPop: 'model' | 'mode' | null;
  setSettingsPop: (upd: 'model' | 'mode' | null | ((v: 'model' | 'mode' | null) => 'model' | 'mode' | null)) => void;
  setPlusOpen: (upd: boolean | ((v: boolean) => boolean)) => void;
  setMentionOpen: (v: boolean) => void;
  /** 语音输入：草稿 setter+textarea 访问器——一对齐备才渲染语音钮（缺省恒隐）；
   *  听写文以起听光标为锚合成进草稿（useVoiceInput 单点，主对话同件） */
  setInput?: Dispatch<SetStateAction<string>>;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** 桌面转写引擎依赖（壳桥在场面经录音→daemon 代理→厂商转写；缺省=桌面不可用） */
  conn?: VoiceConn;
}): JSX.Element {
  /** 底栏 pill 文案（空串=跟随成员；配置显示名优先，缺省模型标识短名） */
  const modelLabel = model === ''
    ? t('Follow members', '跟随成员')
    : (() => { const found = models.find((m) => m.id === model); return found !== undefined ? modelLabelOf(found) : baseModelName(model); })();
  const modeLabel = mode === '' ? t('Follow members', '跟随成员') : sessionModeLabel(mode);
  // 语音输入（主对话同件同矩阵）：不可用不渲染；solo（空草稿独占发送
  // 槽位）白底同 .send 形，落字后无底从属位恒在发送·投递左侧随时续说。未接线/不可用回旧形。
  const voice = useVoiceInput({ input, setValue: setInput ?? noSetValue, inputRef: inputRef ?? { current: null }, conn });
  const voiceWired = setInput !== undefined && inputRef !== undefined;
  const voiceActive = voiceWired && voice.supported;
  const hasDraftContent = input.trim() !== '' || images.length > 0;
  const showVoice = voiceActive;
  /** solo：发送钮不在座（空草稿且非投递中）→ 白底主动作位（同 .send 形） */
  const voiceSolo = showVoice && !sending && !hasDraftContent;
  /** 语音快捷键展示（改键感知；用户清除=裸文案） */
  const voiceKeys = useShortcutKeys('composer.voice');
  /** full-access 升档确认弹窗（隔离路线 5）：与其余选档入口同一张确认卡 */
  const [faConfirmOpen, setFaConfirmOpen] = useState(false);
  if (side === 'left') {
    return (
      <div className="composer-pills">
        <button
          type="button"
          className="composer-pill composer-plus-btn"
          data-pill-toggle="1"
          aria-label="add attachment"
          data-tip={t('Add', '添加')}
          onClick={() => { setMentionOpen(false); setSettingsPop(null); setPlusOpen((v) => !v); }}
        >
          <PlusAddIcon size={16} />
        </button>
        <span className="pill-anchor">
          <button
            type="button"
            className={`composer-pill${mode === 'full-access' ? ' mode-pill-warn' : ''}`}
            data-pill-toggle="1"
            aria-label={t('Permission', '权限')}
            aria-expanded={settingsPop === 'mode'}
            data-tip={modeLabel}
            onClick={() => { setPlusOpen(false); setMentionOpen(false); setSettingsPop((v) => (v === 'mode' ? null : 'mode')); }}
          >
            {mode === '' ? <Users size={14} strokeWidth={1.75} aria-hidden="true" /> : <ModeIcon mode={mode} />}
            <span className="pill-label">{modeLabel}</span>
            <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className="pill-chevron" />
          </button>
          {/* 权限弹层（「把主对话的搬过来」）：ModeMenu 同件——
              图标+双行富行；置顶「跟随成员」=群聊专属档（leading 注入）。 */}
          {settingsPop === 'mode' && (
            <ModeMenu
              mode={mode === '' ? null : mode} // null=无权限行高亮（跟随成员行亮）
              ariaLabel={t('Permission', '权限')}
              allowPlan={false}
              leading={{
                label: t('Follow members', '跟随成员'),
                desc: t('Each member runs with its own permission', '各成员按自己的权限档执行'),
                icon: <Users size={15} strokeWidth={1.75} aria-hidden="true" />,
                active: mode === '',
                onPick: () => { setMode(''); setSettingsPop(null); },
              }}
              onPick={(m) => {
                setSettingsPop(null);
                if (m === 'full-access' && mode !== 'full-access') { setFaConfirmOpen(true); return; }
                setMode(m as 'read-only' | 'acceptEdits' | 'full-access');
              }} // allowPlan=false:plan 不可达
            />
          )}
        </span>
        {faConfirmOpen && (
          <FullAccessConfirmDialog
            onCancel={() => setFaConfirmOpen(false)}
            onConfirm={() => { setFaConfirmOpen(false); setMode('full-access'); }}
          />
        )}
      </div>
    );
  }
  return (
    <div className="composer-pills composer-pills-right">
        <span className="pill-anchor">
          <button
            type="button"
            className="composer-pill model-pill"
            data-pill-toggle="1"
            aria-label={t('Model', '模型')}
            aria-expanded={settingsPop === 'model'}
            onClick={() => { setPlusOpen(false); setMentionOpen(false); setSettingsPop((v) => (v === 'model' ? null : 'model')); }}
          >
            <span className="pill-label">{modelLabel}</span>
            {/* 思考强度随名（主对话 G13 同形）：跟随成员不显档；选了具体模型后按当前档（缺省中档）展示 */}
            {(model !== '' || effort !== '') && <EffortChip effort={effort === '' ? 'medium' : effort} />}
            <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className="pill-chevron" />
          </button>
          {settingsPop === 'model' && (
            /* 模型弹层（「sunx 群聊的模型框也要换成分组的，只不过筛选框下侧
               固定一个跟随成员的选项」）：复用主对话 ModelMenu（顶部筛选+右侧模型管理入口、
               按 provider 分组、组头吸顶、底部强度滑条）；群聊专属「跟随成员」=筛选框下侧固定行
               （不参与过滤、不随列表滚动）——模型+强度一并回归各成员自档（
               「点击跟随成员,去掉强度标识」）。选中不收口——外点/再点收（主对话同语义） */
            <ModelMenu
              choices={models} /* 全字段直传（display 名/视觉位/缺省强度）——与主对话同观感（2026-12-22 用户裁定） */
              current={model === '' ? undefined : model}
              effort={effort === '' ? 'medium' : effort}
              ariaLabel={t('Model', '模型')}
              onPick={(id, choiceEffort) => {
                setModel(id);
                const next = choiceEffort ?? (effort === '' ? 'medium' : effort);
                if (next !== '') setEffort(next);
              }}
              onEffort={(ev) => { setEffort(ev); }}
              leading={{ label: t('Follow members', '跟随成员'), active: model === '', onPick: () => { setModel(''); setEffort(''); } }}
            />
          )}
        </span>
        {showVoice && (
          <div className="sx-voice-anchor">
            <button
              type="button"
              className={'sx-voice-btn' + (voice.listening ? ' listening' : '') + (voiceSolo ? ' solo' : '') + (voice.transcribing ? ' transcribing' : '')}
              aria-label={voice.listening ? 'stop voice input' : 'voice input'}
              aria-pressed={voice.listening}
              data-tip={voice.listening ? t('Stop voice', '停止语音') : voiceKeys === null ? t('Voice input', '语音输入') : `${t('Voice input', '语音输入')} · ${voiceKeys}`}
              onClick={voice.toggle}
            >
              {voice.transcribing ? (
                    <span className="run-spinner" aria-hidden="true" />
                  ) : voice.listening ? (
                    <>
                      <VoiceWaveIndicator levels={voice.levels} />
                      <span className="sx-voice-stop" aria-hidden="true">
                        <Square size={14} strokeWidth={2.5} />
                      </span>
                    </>
                  ) : (
                    <Mic size={16} strokeWidth={2} aria-hidden="true" />
                  )}
            </button>
            {voice.error !== null && <div className="sx-voice-err" role="status">{voice.error}</div>}
          </div>
        )}
        {(hasDraftContent || sending || !voiceActive) && (
          <button type="button" className={`send tip-right${sending ? ' loading' : ''}`} aria-label="send" data-tip={`${t('Send', '发送')} · Enter`} disabled={sending || (input.trim() === '' && images.length === 0)} onClick={() => { void send(); }}>
            {/* 投递在途转圈（移植主对话 send-loading 同语言） */}
            {sending ? <span className="run-spinner" aria-hidden="true" /> : <ArrowUp size={16} strokeWidth={2.25} aria-hidden="true" />}
          </button>
        )}
      </div>
  );
}

/** 群消息空态（「第一行群聊图标,第二行 给 {群名} 群成员分派任务,其他都去掉」）：
 *  两行构图,@ 用法与群命令说明移居输入框占位。 */
export function GroupMessagesEmpty({ groupName }: { groupName: string }): JSX.Element {
  return (
    <div className="chat-empty">
      <MessagesSquare size={44} strokeWidth={1.5} aria-hidden="true" className="sx-group-empty-ico" />
      <div className="chat-empty-title">
        {t('Assign tasks to members of {group}', '给 {group} 群成员分派任务').replace('{group}', groupName)}
      </div>
    </div>
  );
}

/** 群聊级设置弹窗：成员私信限流、成员私信回环限流、排队重复拦截、成员交互消息显隐。
 *  配置落群记录；留空/清空数值=删除覆盖回缺省。 */
function GroupSettingsDialog({ rateLimit, loopDepthCap, duplicateGuard: initialDuplicateGuard, hideInteractions: initialHideInteractions, onClose, onSave }: {
  rateLimit: number | undefined;
  loopDepthCap: number | undefined;
  duplicateGuard: boolean;
  hideInteractions: boolean;
  onClose: () => void;
  onSave: (patch: SunxGroupPatch) => Promise<void>;
}): JSX.Element {
  const [rateDraft, setRateDraft] = useState(rateLimit === undefined ? '' : String(rateLimit));
  const [loopDraft, setLoopDraft] = useState(loopDepthCap === undefined ? '' : String(loopDepthCap));
  const [duplicateGuard, setDuplicateGuard] = useState(initialDuplicateGuard);
  const [hideInteractions, setHideInteractions] = useState(initialHideInteractions);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const parseLimit = (raw: string): number | null | undefined => {
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    return Number.isInteger(n) && n >= 0 && n <= 1000 ? n : undefined;
  };
  const submit = async (): Promise<void> => {
    if (busy) return;
    const rate = parseLimit(rateDraft);
    const loop = parseLimit(loopDraft);
    if (rate === undefined || loop === undefined) {
      setError(t('Enter a whole number from 0 to 1000', '请输入 0 到 1000 的整数'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({
        peerRateLimitPerMinute: rate,
        peerLoopDepthCap: loop,
        peerDuplicateGuard: duplicateGuard,
        hideMemberInteractions: hideInteractions,
      });
      setBusy(false);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const duplicateLabel = t('Block duplicate messages', '拦截重复消息');
  const hideLabel = t('Hide member interactions', '隐藏成员交互消息');
  return createPortal(
    <div className="modal-overlay" onClick={() => { if (!busy) onClose(); }}>
      <div className="modal-body rename-dialog" role="dialog" aria-label={t('Group settings', '群聊设置')} onClick={(e) => e.stopPropagation()}>
        <div className="dirpicker-head">{t('Group settings', '群聊设置')}</div>
        <div className="sx-group-settings-fields">
          <label className="sx-sunx-field">
            <span>{t('Member message rate limit', '成员私信限流')}</span>
            <input
              type="number"
              min={0}
              max={1000}
              step={1}
              aria-label={t('Member message rate limit', '成员私信限流')}
              placeholder={t(
                `Default ${DEFAULT_PEER_RATE_LIMIT_PER_MINUTE} per minute, 0 means unlimited`,
                `缺省每分钟 ${DEFAULT_PEER_RATE_LIMIT_PER_MINUTE} 条，0 不限流`,
              )}
              value={rateDraft}
              onChange={(e) => setRateDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
              autoFocus
            />
          </label>
          <label className="sx-sunx-field">
            <span>{t('Member message loop guard', '成员私信回环限流')}</span>
            <input
              type="number"
              min={0}
              max={1000}
              step={1}
              aria-label={t('Member message loop guard', '成员私信回环限流')}
              placeholder={t(
                `Default ${DEFAULT_PEER_LOOP_DEPTH_CAP} turns, 0 means unlimited`,
                `缺省 ${DEFAULT_PEER_LOOP_DEPTH_CAP} 轮，0 不限制`,
              )}
              value={loopDraft}
              onChange={(e) => setLoopDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
            />
          </label>
          <div className="sx-sunx-field">
            <div className="sx-sunx-field-head">
              <span>{duplicateLabel}</span>
              <button
                type="button"
                role="switch"
                aria-checked={duplicateGuard}
                aria-label={duplicateLabel}
                className={`sx-switch${duplicateGuard ? ' on' : ''}`}
                onClick={() => setDuplicateGuard((v) => !v)}
              >
                <span className="knob" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="sx-sunx-field">
            <div className="sx-sunx-field-head">
              <span>{hideLabel}</span>
              <button
                type="button"
                role="switch"
                aria-checked={hideInteractions}
                aria-label={hideLabel}
                className={`sx-switch${hideInteractions ? ' on' : ''}`}
                onClick={() => setHideInteractions((v) => !v)}
              >
                <span className="knob" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
        {error !== '' && <p className="dirpicker-error" role="alert">{error}</p>}
        <div className="dirpicker-foot">
          <button type="button" disabled={busy} onClick={onClose}>{t('Cancel', '取消')}</button>
          <button type="button" className="primary" disabled={busy} aria-busy={busy} onClick={() => { void submit(); }}>
            <BusyContent busy={busy}>{t('Save', '保存')}</BusyContent>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 删除群聊二次确认弹窗：删除全部成员与群聊数据，不可恢复 */
function GroupDeleteDialog({ onClose, onConfirm }: {
  onClose: () => void;
  onConfirm: () => Promise<void>;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      setBusy(false);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <ModalShell
      title={t('Delete group', '删除群聊')}
      onClose={() => { if (!busy) onClose(); }}
      modifier="sx-turn-confirm"
      portal
      closeButton={false}
    >
      <div className="sx-turn-confirm-body">
        <p>{t('This deletes all members and group data. This cannot be undone.', '将删除该群聊的全部成员和群聊数据，无法恢复。')}</p>
        {error !== '' && <p className="dirpicker-error" role="alert">{error}</p>}
      </div>
      <div className="sx-turn-confirm-actions">
        <button type="button" disabled={busy} onClick={onClose}>{t('Cancel', '取消')}</button>
        <button type="button" className="sx-danger-solid" disabled={busy} aria-busy={busy} onClick={() => { void submit(); }}>
          <BusyContent busy={busy}>{busy ? t('Deleting...', '删除中...') : t('Delete group', '删除群聊')}</BusyContent>
        </button>
      </div>
    </ModalShell>
  );
}

/** 群页对话框（改名/新建 SUNX/群聊设置/删除群聊/图片灯箱）：开关态权威在宿主，条件渲染随宿主传参。 */
export function GroupDialogs({ nameOpen, setNameOpen, nameDraft, setNameDraft, rename, groupSettingsOpen, setGroupSettingsOpen, rateLimit, loopDepthCap, duplicateGuard, hideInteractions, saveGroupSettings, deleteOpen, setDeleteOpen, confirmDeleteGroup, newSunxOpen, setNewSunxOpen, conn, groupId, onClose, onOpenSession, lightbox, setLightbox }: {
  nameOpen: boolean;
  setNameOpen: (v: boolean) => void;
  nameDraft: string;
  setNameDraft: (v: string) => void;
  rename: () => Promise<void> | void;
  groupSettingsOpen: boolean;
  setGroupSettingsOpen: (v: boolean) => void;
  rateLimit: number | undefined;
  loopDepthCap: number | undefined;
  duplicateGuard: boolean;
  hideInteractions: boolean;
  saveGroupSettings: (patch: SunxGroupPatch) => Promise<void>;
  deleteOpen: boolean;
  setDeleteOpen: (v: boolean) => void;
  confirmDeleteGroup: () => Promise<void>;
  newSunxOpen: boolean;
  setNewSunxOpen: (v: boolean) => void;
  conn: Connection;
  groupId: string;
  /** 新建 SUNX 落座后整页收口（宿主 onClose=回会话页） */
  onClose: () => void;
  onOpenSession: (sessionId: string, root: string) => void;
  lightbox: string | undefined;
  setLightbox: (v: string | undefined) => void;
}): JSX.Element {
  const [renaming, setRenaming] = useState(false);
  const submitRename = (): void => {
    if (renaming) return;
    const result = rename();
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setRenaming(true);
      void Promise.resolve(result).catch(() => undefined).finally(() => setRenaming(false));
    }
  };
  return (
    <>
      {nameOpen && createPortal(
        <div className="modal-overlay" onClick={() => { if (!renaming) setNameOpen(false); }}>
          <div className="modal-body rename-dialog" role="dialog" aria-label={t('Rename group', '编辑群名')} onClick={(e) => e.stopPropagation()}>
            <div className="dirpicker-head">{t('Rename group', '编辑群名')}</div>
            {/* 编辑群名（「和编辑会话名一致,不要前缀图标」）：裸输入框 */}
            <input className="chat-title-input" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submitRename(); }} autoFocus />
            <div className="dirpicker-foot">
              <button type="button" disabled={renaming} onClick={() => setNameOpen(false)}>{t('Cancel', '取消')}</button>
              <button type="button" className="primary" disabled={renaming} aria-busy={renaming} onClick={submitRename}>
                <BusyContent busy={renaming}>{t('Save', '保存')}</BusyContent>
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {groupSettingsOpen && (
        <GroupSettingsDialog
          rateLimit={rateLimit}
          loopDepthCap={loopDepthCap}
          duplicateGuard={duplicateGuard}
          hideInteractions={hideInteractions}
          onClose={() => setGroupSettingsOpen(false)}
          onSave={saveGroupSettings}
        />
      )}

      {deleteOpen && (
        <GroupDeleteDialog
          onClose={() => setDeleteOpen(false)}
          onConfirm={confirmDeleteGroup}
        />
      )}

      {newSunxOpen && (
        <NewSunxDialog
          open
          onClose={() => setNewSunxOpen(false)}
          conn={conn}
          defaultGroupId={groupId}
          onCreateInChat={() => openCreateInChat('sunx')}
          onOpenSession={(sessionId, root) => {
            setNewSunxOpen(false);
            onClose();
            onOpenSession(sessionId, root);
          }}
        />
      )}

      {lightbox !== undefined && <ImageLightbox src={lightbox} onClose={() => setLightbox(undefined)} />}
    </>
  );
}
