import { ArrowUp, ChevronDown, Mic, Square, SquareTerminal } from 'lucide-react';
import { useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { t } from '../../i18n';
import { ContextRing } from '../../context-ring';
import { EffortChip } from '../../effort-slider';
import { ModelMenu, currentChoiceOf, modelLabelOf } from '../../model-menu';
import type { Connection, ConnectionState } from '../../connection';
type SessionModelInfo = Awaited<ReturnType<Connection['sessionModel']>>;
import { baseModelName } from '../../ui-util';
import { PlusAddIcon } from '../../components/project-row-ui';
import { ModalShell } from '../../components/modal-shell';
import { useDeveloperMode } from '../../developer-mode';
import { useShortcutKeys } from '../../shortcuts/store';
import { useVoiceInput } from '../../composer/use-voice-input';
import { VoiceWaveIndicator } from '../../composer/VoiceWaveIndicator';
// ModeIcon 值回引宿主(调用期解绑,EntryViews 同款先例;Chat 原路径再导出保 WelcomeComposer 消费)
import { ModeMenu, sessionModeLabel, sessionModeTip } from '../../composer/mode-menu';
import { ModeIcon } from '../../composer/mode-menu';
import { rememberWelcomeEffort, rememberWelcomeModel } from '../../welcome-prefs';

/** composer 双 pill 簇(D32 第六批批F-1 自 Chat.tsx 平移,行为零变化):左=+附加面板/审批模式,
 *  右=上下文圆环/模型·强度 pill/发送·停止。开关态与动作回调 props 注入(setter 用 React
 *  Dispatch 原形,体逐字平移)。 */

/** 未接语音面的 setter 垫片(useVoiceInput 钩子恒跑;垫片永不触达——setInput/inputRef 未齐备即不渲染语音钮) */
const noSetValue = (() => undefined) as Dispatch<SetStateAction<string>>;

interface PillsLeftProps {
  readonly pillOpen: 'mode' | 'model' | 'plus' | null;
  readonly setPillOpen: Dispatch<SetStateAction<'mode' | 'model' | 'plus' | null>>;
  readonly sessMode: 'read-only' | 'acceptEdits' | 'full-access' | 'plan';
  readonly setSessMode: Dispatch<SetStateAction<'read-only' | 'acceptEdits' | 'full-access' | 'plan'>>;
  readonly conn: Connection;
  readonly sessionId: string;
  /** false=不列计划模式（Sunx） */
  readonly allowPlan?: boolean;
  /** 远程工作区根（Task 14,spec §9）：true=会话根为 ssh:// 形态——full-access 的 pill 悬浮提示
   *  与权限菜单行说明注「将在远程机器执行」（缺省/本地=零注脚,行为零变化） */
  readonly remoteRoot?: boolean;
}

export function ComposerPillsLeft(props: PillsLeftProps & { terminalDockEnabled?: boolean; dockOpen?: boolean; onToggleDock?: () => void }): JSX.Element {
  const { pillOpen, setPillOpen, sessMode, setSessMode, conn, sessionId } = props;
  // full-access 升档确认弹窗(隔离路线 5):升档先弹卡收 confirm 票据,确认才发送;
  // 降档/其余档位不经弹窗(权威门在 daemon 409 needsConfirm,弹窗只做客户端意愿收集)
  const [faConfirmOpen, setFaConfirmOpen] = useState(false);
  const confirmFullAccess = (): void => {
    setFaConfirmOpen(false);
    setSessMode('full-access');
    conn.setSessionMode(sessionId, 'full-access', true).catch(() => {});
  };
  const modeLabel = sessionModeLabel(sessMode);
  // 悬浮提示与标签分叉(Task 14):远程 root 且 full-access 时 tip 追加「将在远程机器执行」注脚,
  // pill 标签仍裸模式名(窄栏塌缩面 tip 承载文案,同构不塌行)
  const modeTip = sessionModeTip(sessMode, props.remoteRoot);
  return (
          <div className="composer-pills">
            {/* 与欢迎页同构(G12 三轮):+ 开附加面板(卡顶同宽浮层:命令/技能/文件) */}
            <button
              type="button"
              className="composer-pill composer-plus-btn"
              aria-label="add attachment"
              aria-expanded={pillOpen === 'plus'}
              data-tip={t('Add context', '添加上下文')}
              onClick={() => setPillOpen((v) => (v === 'plus' ? null : 'plus'))}
            >
              <PlusAddIcon size={16} />
            </button>
            {/* 审批模式:弹层锚按钮正上方(pill-anchor) */}
            <div className="pill-anchor">
              <button
                type="button"
                className={'composer-pill' + (sessMode === 'full-access' ? ' mode-pill-warn' : '')}
                aria-label="session mode"
                aria-expanded={pillOpen === 'mode'}
                data-tip={modeTip}
                onClick={() => setPillOpen((v) => (v === 'mode' ? null : 'mode'))}
              >
                <ModeIcon mode={sessMode} />
                {/* 主栏窄于阈值时标签/箭头 CSS 塌缩(sx-main-narrow),纯图标+tooltip 承载文案 */}
                <span className="pill-label">{modeLabel}</span>
                <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className="pill-chevron" />
              </button>
              {pillOpen === 'mode' && (
                <ModeMenu
                  mode={sessMode}
                  ariaLabel="session mode menu"
                  allowPlan={props.allowPlan !== false}
                  remoteRoot={props.remoteRoot}
                  onPick={(m) => {
                    setPillOpen(null);
                    // 升 full-access(当前非 full-access)先弹确认卡不发送;其余路径不变
                    if (m === 'full-access' && sessMode !== 'full-access') { setFaConfirmOpen(true); return; }
                    setSessMode(m);
                    // 乐观置选;失败不回滚——模式属会话级低危偏好,权威态经下次会话快照/事件回填自纠
                    conn.setSessionMode(sessionId, m).catch(() => {});
                  }}
                />
              )}
            </div>
            {/* 终端下栏入口(移到完全访问右侧与 + 对齐,亮度降 fg60) */}
            {props.terminalDockEnabled === true && (
              <button
                type="button"
                className="composer-pill composer-plus-btn terminal-dock-entry"
                aria-label="toggle terminal dock"
                aria-expanded={props.dockOpen === true}
                data-tip={t('Terminal', '终端')}
                onClick={() => props.onToggleDock?.()}
              >
                <SquareTerminal size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
            {/* full-access 确认弹窗:形态镜像 rewind-confirm——portal 挂 body(chat-dock transform
                收编 fixed 遮罩,就地渲染会被裁);确认钮反色实心(.primary),取消 ghost;
                取消/Esc/遮罩都只关门,零请求 */}
            {faConfirmOpen && (
              <ModalShell
                title={t('Enable full access?', '开启完全访问？')}
                onClose={() => setFaConfirmOpen(false)}
                modifier="sx-turn-confirm"
                portal
                closeButton={false}
              >
                <div className="sx-turn-confirm-body">
                  <p>{t("The agent will run any command with your account's permissions, without asking.", 'AI 将以你的账户权限执行任意命令，不再逐条确认。')}</p>
                  <p>{t('Local files and credentials can be read and sent out; some actions cannot be undone.', '本机文件与凭据可被读取并外发，部分操作无法撤销。')}</p>
                </div>
                <div className="sx-turn-confirm-actions">
                  <button type="button" className="primary" onClick={confirmFullAccess}>{t('Enable full access', '开启完全访问')}</button>
                  <button type="button" onClick={() => setFaConfirmOpen(false)}>{t('Cancel', '取消')}</button>
                </div>
              </ModalShell>
            )}
          </div>
  );
}

interface PillsRightProps {
  readonly pillOpen: 'mode' | 'model' | 'plus' | null;
  readonly setPillOpen: Dispatch<SetStateAction<'mode' | 'model' | 'plus' | null>>;
  readonly conn: Connection;
  readonly sessionId: string;
  readonly ctxInfo: { total: number; window: number; parts: Array<{ id: string; tokens: number; count: number }> } | null;
  readonly refreshCtx: () => void;
  readonly runCount: number;
  readonly steps: number;
  readonly tokens: number;
  readonly cacheTokens: number;
  /** 会话累计输出 tokens(completion 水位;圆环弹层 token 速度分子) */
  readonly completionTokens?: number;
  /** 会话模型请求时长累计 ms(解码窗=genMs−ttftMs) */
  readonly genMs?: number;
  /** 会话首字延迟累计 ms 与计得轮数(圆环弹层平均 TTFT) */
  readonly ttftMs?: number;
  readonly ttftRounds?: number;
  /** 形态单源：sessionModel 返回类型直推（含图片能力位，防内联窄化漂移；explicitDefault 位退役） */
  readonly modelInfo: SessionModelInfo | null;
  readonly setModelInfo: Dispatch<SetStateAction<SessionModelInfo | null>>;
  readonly sessEffort: string | undefined;
  readonly setSessEffort: Dispatch<SetStateAction<string | undefined>>;
  readonly running: boolean;
  readonly input: string;
  /** 运行中是否仍有可发送内容(「只有图片,输入框也没有变成发送按钮」):
   *  纯图附件(正文为空)也算——运行中「停止/发送」二选一按「空输入且无图」判停止 */
  readonly hasImages?: boolean;
  readonly send: () => void;
  readonly interrupt: () => void;
  readonly connState: ConnectionState;
  readonly seeding: boolean;
  /** 冷打开在途(attach→快照)——发送同禁(与输入框同门) */
  readonly opening?: boolean;
  /** 等待模型待态(提交被接受→run-open 间 loading 效果挂在发送钮上,
   *  正文等待文字退役)——true 时发送钮转圈 */
  readonly sendLoading?: boolean;
  /** 终端下栏:显能开关(settings·terminalDock)与开关回调——true 才渲染入口钮
   *  (欢迎页/辅助对话等旁路面不传=恒隐);点击切 dock 显隐 */
  readonly terminalDockEnabled?: boolean;
  readonly onToggleDock?: () => void;
  /** 语音输入:草稿 setter+textarea 访问器——一对齐备才渲染语音钮(缺省=该面
   *  不接语音,恒隐);听写文由 useVoiceInput 以起听光标为锚合成进草稿 */
  readonly setInput?: Dispatch<SetStateAction<string>>;
  readonly inputRef?: RefObject<HTMLTextAreaElement | null>;
}

export function ComposerPillsRight(props: PillsRightProps): JSX.Element {
  const { pillOpen, setPillOpen, conn, sessionId, ctxInfo, refreshCtx, runCount, steps, tokens, cacheTokens, modelInfo, setModelInfo, sessEffort, setSessEffort, running, input, send, interrupt, connState, seeding, opening = false, sendLoading, hasImages } = props;
  /** pill 模型名：配置显示名优先，缺省模型标识短名（与菜单行同源） */
  const currentModelChoice = currentChoiceOf(modelInfo?.choices ?? [], modelInfo?.current);
  const currentModelLabel = currentModelChoice !== undefined ? modelLabelOf(currentModelChoice) : baseModelName(modelInfo?.current);
  const dev = useDeveloperMode();
  // 语音输入:状态矩阵(「发送钮左侧应有语音按钮」「独占发送槽位
  // 时用发送钮同款白底,在发送钮左侧时去掉白底」「语音不可使用就不显示」)——
  //   语音钮:接线且可用才渲染;默认(空草稿)solo 白底独占发送槽位;落字/运行中后无底从属位
  //           (恒在发送·停止左侧,写到一半随时续说)
  //   发送钮:有草稿/发送中才回位(空草稿=语音钮独占);未接线或语音不可用=回旧形(发送常在,
  //           运行中除外——运行中空草稿只显停止,双按钮并存根修)
  //   停止钮:运行中+空草稿(G14.89 口径不变)
  const voice = useVoiceInput({ input, setValue: props.setInput ?? noSetValue, inputRef: props.inputRef ?? { current: null }, conn });
  const voiceWired = props.setInput !== undefined && props.inputRef !== undefined;
  const voiceActive = voiceWired && voice.supported;
  const hasContent = input.trim() !== '' || hasImages === true;
  const sendingBusy = sendLoading === true && !running;
  const showVoice = voiceActive;
  /** 独占发送槽位(solo):发送/停止都不在座 → 白底主动作位(同 .send 形);录音态回 warn 律动 */
  const voiceSolo = showVoice && !running && !hasContent && !sendingBusy;
  // 语音快捷键展示(改键感知:tooltip 随覆盖档热更;用户清除=裸文案)
  const voiceKeys = useShortcutKeys('composer.voice');
  return (
          <div className="composer-pills composer-pills-right">
            {/* 终端下栏入口(G14.18 圆环左邻):settings·terminalDock=on 才渲染(旁路面
                不传该 prop=恒隐);点击切 composer 下方 dock 显隐——面板关不 kill pty */}

            {/* G14.18 上下文圆环:模型 pill 左侧,hover 弹上下文占用/构成明细/轮次步数/tokens/缓存。
                「辅助草稿去掉上下文圈」:ctxInfo=null(无会话无共享 ctx)不渲染
                圆环——会话中 ctxInfo 恒非空不受影响 */}
            {dev && ctxInfo !== null && (
            <ContextRing
              used={ctxInfo.total}
              window={ctxInfo.window}
              parts={ctxInfo.parts}
              runs={runCount}
              steps={steps}
              tokens={tokens}
              cacheTokens={cacheTokens}
              completionTokens={props.completionTokens}
              genMs={props.genMs}
              ttftMs={props.ttftMs}
              ttftRounds={props.ttftRounds}
              onOpen={refreshCtx}
            />
            )}
            {/* 模型 pill:显示实际模型名(剥 provider 前缀);菜单=模型列表+思考强度,锚按钮正上方,
                选中不收口(一连选模型+强度,外点/再点收) */}
            <div className="pill-anchor">
              <button
                type="button"
                className="composer-pill model-pill"
                aria-label="session model"
                aria-expanded={pillOpen === 'model'}
                onClick={() => setPillOpen((v) => (v === 'model' ? null : 'model'))}
              >
                <span className="pill-label">{currentModelLabel}</span>
                {/* 思考强度随名(G13 反馈轮):`模型 · effort` 同 pill,Codex 同形 */}
                <EffortChip effort={sessEffort ?? 'medium'} />
                <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              {pillOpen === 'model' && (
                <ModelMenu
                  choices={modelInfo?.choices ?? []}
                  current={modelInfo?.current}
                  effort={sessEffort ?? 'medium'}
                  ariaLabel="session model menu"
                  onPick={(id, choiceEffort) => {
                    setModelInfo((m) => (m === null ? m : { ...m, current: id }));
                    // 源自带档位强度(G13 反馈轮):切换即随名展示(快照回显前先乐观落)并落会话 meta——
                    // 否则重开/切回会话时该模型默认强度未持久,强度回退缺省「medium」
                    if (choiceEffort !== undefined) {
                      setSessEffort(choiceEffort);
                      conn.setSessionEffort(sessionId, choiceEffort).catch(() => {});
                      rememberWelcomeEffort(choiceEffort);
                    }
                    rememberWelcomeModel(id);
                    // 乐观置选;失败不回滚——模型/强度属会话级低危偏好,权威态经下次会话快照/事件回填自纠
                    conn.setSessionModel(sessionId, id).catch(() => {});
                  }}
                  onEffort={(ev) => {
                    setSessEffort(ev);
                    rememberWelcomeEffort(ev);
                    // 乐观置选;失败不回滚(同 model 口径)
                    conn.setSessionEffort(sessionId, ev).catch(() => {});
                  }}
                  onManage={() => setPillOpen(null)}
                />
              )}
            </div>
            {/* G14.89 运行中输入框有内容 → 显示发送(入队)而非停止;空输入才是停止。
                「只有图片,输入框也没有变成发送按钮」:纯图附件同样算可发送内容,
                停止钮只在「无正文且无图」时出现。语音接线面:空草稿=麦克风钮占位,
                发送钮让位(未接线面回旧形:发送常在) */}
            {showVoice && (
              /* 语音输入:麦克风钮(lucide Mic,与设置页导航同图标)——solo(独占发送槽位)白底同 .send
                 形,从属位无底;录音态 warn 色+呼吸光环;桌面转写在途=spinner(transcribing);
                 失败短提示气泡锚按钮上方,6s 自清 */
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
            {running && !hasContent && (
              <button type="button" className="send" aria-label="stop" data-tip={t('Stop', '停止')} onClick={interrupt}>
                <Square size={14} strokeWidth={2.5} aria-hidden="true" />
              </button>
            )}
            {(hasContent || sendingBusy || (!voiceActive && !running)) && (
              <button
                type="button"
                className={`send tip-right${sendLoading === true ? ' loading' : ''}`}
                aria-label="send"
                data-tip={`${t('Send', '发送')} · Enter`}
                onClick={send}
                /* 「没有任何输入发送钮仍可点」:占位渲染(!voiceActive && !running,
                   无语音钮时保位防布局跳动)不等于可发送——无内容且未在运行即禁用 */
                disabled={connState !== 'open' || seeding || opening || sendLoading === true || (!hasContent && !running)}
              >
                {sendLoading === true ? (
                  /* loading 用真转圈(run-spinner 环,与运行态同语言)——箭头自转观感滑稽 */
                  <span className="run-spinner" aria-hidden="true" />
                ) : (
                  <ArrowUp size={16} strokeWidth={2.25} aria-hidden="true" />
                )}
              </button>
            )}
          </div>
  );
}
