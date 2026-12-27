import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Cloud, FileText, MessageSquare, Monitor } from 'lucide-react';
import { msg, t } from '../i18n';
import { errText, openSettingsPane } from '../ui-util';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { isRemoteRoot } from '../root-scheme';
import { useWelcomeWorkspaces } from '../welcome/use-welcome-workspaces';
import { ProjectSelect, pillDeviceLabel, projectRowLabel, TwoPartLabel } from '../project-picker/ProjectSelect';
import { ProjectCreateDialog } from '../project-picker/ProjectCreateDialog';
import { openCreateInChat } from '../settings/create-in-chat-bus';
import { baseModelName } from '../ui-util';
import { ModeIcon } from '../composer/mode-menu';
import { ComposerCard } from '../composer/ComposerCard';
import { EffortChip } from '../effort-slider';
import { ModelMenu, currentChoiceOf, modelLabelOf } from '../model-menu';
import { ModeMenu, sessionModeLabel } from '../composer/mode-menu';
import { FullAccessConfirmDialog } from '../composer/full-access-confirm';
import { Select } from '../components/controls';
import { BusyContent } from '../components/busy';
import type { Connection, ScheduleDraft, ScheduleJobView, ScheduleMode, ScheduleTargetKind } from '../connection';
import { SunxIcon } from '../sunx-icon';
import { CADENCE_OPTIONS, buildWhen, formatStamp, pad2, whenOf, whenSummary } from './cycle';
import type { ScheduleCadence, ScheduleWhen } from './cycle';
import { DeadlinePicker, MINUTE_OPTIONS, MonthDayGrid, TimeSelects, WeekdaySelect } from './schedule-controls';
import { TARGET_OPTIONS, TargetPickPop, targetProjJidOf } from './schedule-target';
import { useScheduleTargets } from './use-schedule-targets';

/**
 * 定时任务配置页（第二版）：上下布局三段——标题 / 调度一行 / 指令。
 * - 调度不再有开始时间：周期下拉（每小时/每天/每周/每月）+ 该周期自己的时间控件
 *   （小时=分钟选择、天/周/月=时:分；周=星期多选；月=日选择），下拉/多选全部项目自绘
 *   （settings Select + sx-dd 弹层语言），不用原生 select/date 控件。
 * - 指令完全复用对话输入框：工作区 pill（不再放「＋」）/权限弹窗/模型名/强度都收在底部 dock；
 *   模型名只读（定时执行使用应用当前默认模型），强度可调；保存钮移到页头右上角。
 * - 编辑既有非四档任务（分钟/年/多倍 every）保留 custom，原 recurrence 原样带回。
 */
interface ScheduleConfigProps {
  readonly conn: Connection;
  readonly job?: ScheduleJobView;
  readonly defaultModel: string;
  readonly onSaved: (job: ScheduleJobView) => void;
  readonly onBack: () => void;
}


export function ScheduleConfig({ conn, job, defaultModel, onSaved, onBack }: ScheduleConfigProps): JSX.Element {
  const initialWhen = useMemo(() => whenOf(job), [job]);
  const [when, setWhen] = useState<ScheduleWhen>(initialWhen);
  /** 每隔输入框草稿（允许清空/中间态；失焦回落到当前值；数字输入框） */
  const [everyDraft, setEveryDraft] = useState(String(initialWhen.every));
  useEffect(() => {
    setEveryDraft(String(when.every));
  }, [when.every]);
  const [until, setUntil] = useState<number | undefined>(job?.until);
  const [name, setName] = useState(job?.name ?? msg('schedule.state.untitled'));
  const [prompt, setPrompt] = useState(job?.prompt ?? '');
  const [effort, setEffort] = useState(job?.effort ?? 'medium');
  const [model, setModel] = useState<string | undefined>(job?.model);
  const [modelChoices, setModelChoices] = useState<Array<{ id: string; model?: string; displayName?: string; effort?: string; supportsImages?: boolean }>>([]);
  /** 跟随当前会话（2026-12-22 用户裁定「跟随当前会话」首项）：model=undefined 存盘省略，
   *  执行时不动目标会话内芯（新建会话=应用缺省模型） */
  const modelFollow = model === undefined;
  const currentRaw = model !== undefined ? model : defaultModel !== '' ? defaultModel : undefined;
  const currentModelChoice = currentChoiceOf(modelChoices, currentRaw) ?? (currentRaw === undefined ? modelChoices[0] : undefined);
  const currentModelLabel = modelFollow
    ? msg('schedule.state.followSession')
    : currentModelChoice !== undefined
      ? modelLabelOf(currentModelChoice)
      : baseModelName(currentRaw ?? modelChoices[0]?.id);
  const [mode, setMode] = useState<ScheduleMode>(job?.mode ?? 'full-access');
  const [picked, setPicked] = useState(job?.root ?? '');
  const [projOpen, setProjOpen] = useState(false);
  const [projQuery, setProjQuery] = useState('');
  const [hint, setHint] = useState('');
  /** 「创建项目」弹窗(公共项目组件·组件二 C2):工作区 pill 弹层底部入口改开 ProjectCreateDialog
   *  (组件一)——旧 DirPicker 两段式对外触发面退役 */
  const [createOpen, setCreateOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  /** full-access 升档确认弹窗（隔离路线 5）：与其余选档入口同一张确认卡 */
  const [faConfirmOpen, setFaConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nextPreview, setNextPreview] = useState<number | null>(null);
  const projRef = useRef<HTMLDivElement>(null);
  // 指令落点（三种）：project 原样；sunx/channel 选已有会话
  const [target, setTarget] = useState<ScheduleTargetKind>(job?.target ?? 'project');
  const [sunxJid, setSunxJid] = useState(job?.target === 'sunx' ? (job.targetJournalId ?? '') : '');
  const [sunxLabel, setSunxLabel] = useState(job?.target === 'sunx' ? (job.targetLabel ?? '') : '');
  const [chanId, setChanId] = useState(job?.target === 'channel' ? (job.targetChannelId ?? '') : '');
  const [chatId, setChatId] = useState(job?.target === 'channel' ? (job.targetChatId ?? '') : '');
  const [chanLabel, setChanLabel] = useState(job?.target === 'channel' ? (job.targetLabel ?? '') : '');
  const [chanPlatform, setChanPlatform] = useState(job?.targetPlatform ?? '');
  const [sunxGroupId, setSunxGroupId] = useState(job?.targetGroupId ?? '');
  // 项目指定会话（「项目会话添加指定会话的定时任务」）：''=每次新建（原行为）
  const [projSessionJid, setProjSessionJid] = useState(targetProjJidOf(job));
  const [projSessionLabel, setProjSessionLabel] = useState(job?.target === 'project' ? (job.targetLabel ?? '') : '');
  const [projSessOpen, setProjSessOpen] = useState(false);
  const [projSessQuery, setProjSessQuery] = useState('');
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetQuery, setTargetQuery] = useState('');
  /** 三族目标行集装载（惰拉一次性/失败降级）收口 use-schedule-targets(D73 批) */
  const { projSessRows, resetProjSessRows, sunxRows, chanRows } = useScheduleTargets(conn, target, picked, projSessOpen);

  /** 编辑态根权威：workspaces 清单可能不含任务原 root——把 job.root 合成一行喂给 hook，
   *  用户显式改选前恒保持原 root，rename-only 不改落点 */
  const wsConn = useMemo(() => {
    const heldRoot = job?.root;
    if (heldRoot === undefined || heldRoot === '') return conn;
    return {
      workspaces: async (): Promise<Array<{ slug: string; root?: string; sessionCount: number; name?: string; kind?: 'local' | 'remote'; hostId?: string; hostName?: string }>> => {
        const list = await conn.workspaces();
        return list.some((r) => r.root === heldRoot) ? list : [...list, { slug: heldRoot, root: heldRoot, sessionCount: 0 }];
      },
      createWorkspace: conn.createWorkspace,
      onConfigChanged: conn.onConfigChanged,
    };
  }, [conn, job?.root]);
  const { rows, refreshRows, adoptWorkspace } = useWelcomeWorkspaces(wsConn, job?.root, 0, {
    setPicked,
    setProjOpen,
    setHint,
  });
  // 弹层点外收(面板选择器并 .sx-session-row-pop 行菜单在座点选不收、.sx-editor-modal-backdrop
  // 「重命名」弹窗在座弹窗内 mousedown 不收——首点输入框/保存即连带卸载改名静默丢,review Critical-1)
  usePopOutsideClose(projOpen, '.proj-pop, .sx-session-row-pop, .sx-editor-modal-backdrop', '.sx-schedule-ws-anchor', () => setProjOpen(false));
  usePopOutsideClose(modelOpen, '.sx-schedule-model-pop', '.sx-schedule-model-pill', () => setModelOpen(false));
  usePopOutsideClose(modeOpen, '.mode-pop', '.sx-schedule-mode-pill', () => setModeOpen(false));
  usePopOutsideClose(targetOpen, '.sx-schedule-target-pop', '.sx-schedule-target-anchor', () => setTargetOpen(false));
  usePopOutsideClose(projSessOpen, '.proj-pop', '.sx-schedule-projsess-anchor', () => setProjSessOpen(false));


  // 模型清单（与输入框同一个 ModelMenu 数据源；旧桩无 settings 时留空，pill 回显 defaultModel）
  useEffect(() => {
    if (typeof conn.settings !== 'function') return; // 旧桩缺方法守卫:测试桩降级
    conn.settings().then(
      (v) => setModelChoices(v.providers.choices),
      () => undefined,
    );
  }, [conn]);
  const summary = whenSummary(when);
  /** 选中条统一样式(「图标(电脑或云) 全局统一;默认锚不带设备段」+同日
   *  「全局 · 分隔改一主一副:项目主信息+设备定位信息(小一点暗一点)」):主段=项目名(别名回显),
   *  副段=设备,TwoPartLabel 拆段显形(渲染位),落档 targetLabel 仍整串 */
  const wsLabel = useMemo(() => {
    const r = picked.trim();
    if (r === '' || r === 'default') return msg('common.field.defaultWorkspace');
    const row = rows.find((x) => x.root === r) as { name?: string; hostName?: string; isDefault?: boolean } | undefined;
    return `${projectRowLabel({ root: r, name: row?.name, isDefault: row?.isDefault }, t)} · ${pillDeviceLabel(r, row, t)}`; // 别名回显
  }, [picked, rows]);
  const customSrc = job !== undefined ? { recurrence: job.recurrence, startAt: job.startAt } : undefined;

  // 预览（250ms 防抖）：调度态任一变更即按同一 buildWhen 计算下一次触发；不是每日新算 now 的锚，
  // 只影响 hourly 的相位时刻——engine 会自行快进到未来最近一次
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      const built = buildWhen(when, Date.now(), customSrc);
      conn.previewSchedule({ recurrence: built.recurrence, startAt: built.startAt, ...(until !== undefined ? { until } : {}) }).then(
        (r) => {
          if (alive) setNextPreview(r.next[0] ?? null);
        },
        () => {
          if (alive) setNextPreview(null);
        },
      );
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // customSrc 由 job 派生，job 在挂载期内稳定（SchedulePage 按 id 重挂配置页）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn, when, until]);

  // 保存/创建钮仅在两必填项齐备时可点（指令与调度都填了之后才能保存）
  // SUNX/通道落点必须选好目标才可保存
  const targetReady = target === 'project' || (target === 'sunx' ? sunxJid !== '' : chanId !== '' && chatId !== '');
  const canSave = prompt.trim() !== '' && targetReady && (when.cadence !== 'week' || when.weekdays.length > 0);

  const save = (): void => {
    if (busy) return;
    const built = buildWhen(when, Date.now(), customSrc);
    if (name.trim() === '') {
      setError(msg('schedule.error.titleRequired'));
      return;
    }
    if (prompt.trim() === '') {
      setError(msg('schedule.error.instructionRequired'));
      return;
    }
    if (when.cadence === 'week' && when.weekdays.length === 0) {
      setError(msg('schedule.error.weekdayRequired'));
      return;
    }
    if (until !== undefined && until <= built.startAt) {
      setError(msg('schedule.error.deadlineAfterStart'));
      return;
    }
    if (target === 'sunx' && sunxJid === '') {
      setError(msg('schedule.error.sunxRequired'));
      return;
    }
    if (target === 'channel' && (chanId === '' || chatId === '')) {
      setError(msg('schedule.error.channelRequired'));
      return;
    }
    setBusy(true);
    setError('');
    const targetFields: Pick<ScheduleDraft, 'target' | 'targetLabel' | 'targetJournalId' | 'targetGroupId' | 'targetChannelId' | 'targetChatId' | 'targetPlatform'> =
      target === 'sunx'
        ? { target: 'sunx', targetJournalId: sunxJid, ...(sunxLabel !== '' ? { targetLabel: sunxLabel } : {}), ...(sunxGroupId !== '' ? { targetGroupId: sunxGroupId } : {}) }
        : target === 'channel'
          ? { target: 'channel', targetChannelId: chanId, targetChatId: chatId, ...(chanLabel !== '' ? { targetLabel: chanLabel } : {}), ...(chanPlatform !== '' ? { targetPlatform: chanPlatform } : {}) }
          : {
              target: 'project',
              ...(projSessionJid !== ''
                ? { targetJournalId: projSessionJid, ...(projSessionLabel !== '' ? { targetLabel: projSessionLabel } : {}) }
                : { targetLabel: wsLabel }),
            };
    const body: ScheduleDraft = {
      name: name.trim(),
      prompt: prompt.trim(),
      root: picked.trim() === '' ? 'default' : picked.trim(),
      ...targetFields,
      ...(model !== undefined ? { model } : {}),
      ...(model !== undefined ? { effort } : {}),
      mode,
      recurrence: built.recurrence,
      startAt: built.startAt,
      ...(until !== undefined ? { until } : {}),
    };
    const p = job !== undefined ? conn.updateSchedule(job.id, body) : conn.createSchedule(body);
    p.then(
      (savedJob) => {
        setBusy(false);
        onSaved(savedJob);
      },
      (e: unknown) => {
        setBusy(false);
        setError(errText(e));
      },
    );
  };

  // Esc 层级：本面弹层（工作区/目标/强度/权限）先收，不连带退页；Select 自己的 Esc 在弹层内收
  useEffect(() => {
    if (!projOpen && !modelOpen && !modeOpen && !createOpen && !targetOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setProjOpen(false);
      setModelOpen(false);
      setModeOpen(false);
      setTargetOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [projOpen, modelOpen, modeOpen, createOpen, targetOpen]);

  const nextLabel = nextPreview !== null ? new Date(nextPreview).toLocaleString() : '—';
  const targetRows = target === 'sunx' ? (sunxRows ?? []) : (chanRows ?? []);
  const targetQueryN = targetQuery.trim().toLowerCase();
  const filteredTargets = targetQueryN === '' ? targetRows : targetRows.filter((r) => r.title.toLowerCase().includes(targetQueryN));

  return (
    <div className="sx-schedule-editor">
      <div className="sx-schedule-editor-head">
        {/* 大标题独占一行：返回与保存/创建在下一行 */}
        <h1 className="sx-schedule-title">{job !== undefined ? msg('schedule.title.edit') : msg('schedule.title.new')}</h1>
        <div className="sx-schedule-editor-sub">
          <button type="button" className="sx-schedule-back" onClick={onBack}>
            <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
            {msg('common.action.back')}
          </button>
          <button type="button" className="sx-schedule-save" disabled={busy || !canSave} aria-busy={busy} onClick={save}>
            <BusyContent busy={busy}>{job !== undefined ? msg('common.action.save') : msg('common.action.create')}</BusyContent>
          </button>
        </div>
      </div>

      {error !== '' && (
        <p className="sx-schedule-error" role="alert">
          {error}
        </p>
      )}

      <div className="sx-schedule-field sx-schedule-title-field">
        <label className="sx-schedule-field-label" htmlFor="sx-schedule-name">
          {msg('schedule.field.title')}
        </label>
        <input
          id="sx-schedule-name"
          className="sx-schedule-name-input"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
      </div>

      <div className="sx-schedule-field">
        <span className="sx-schedule-field-label">{msg('schedule.field.schedule')}</span>
        <div className="sx-schedule-when" role="group" aria-label={msg('schedule.field.schedule')}>
          <Select
            className="sx-schedule-dd sx-schedule-dd-unit"
            value={when.cadence}
            options={[
              ...CADENCE_OPTIONS.map((o) => ({ v: o.id, l: msg(o.key) })),
              ...(when.cadence === 'custom' ? [{ v: 'custom', l: msg('schedule.action.customKeep') }] : []),
            ]}
            ariaLabel={msg('schedule.aria.repeat')}
            noTip
            onChange={(v) => setWhen((w) => ({ ...w, cadence: v as ScheduleCadence }))}
          />
          {/* 每隔 N（「纯数字计数 >0 的数字输入框」）：仅正整数，失焦非法回落 1 */}
          {when.cadence !== 'custom' && (
            <>
              <span className="sx-schedule-when-inline">{msg('schedule.unit.every')}</span>
              <input
                className="sx-schedule-every-input"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label={msg('schedule.aria.every')}
                value={everyDraft}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                  setEveryDraft(digits);
                  const n = Number(digits);
                  if (digits !== '' && n >= 1) setWhen((w) => ({ ...w, every: Math.min(9999, n) }));
                }}
                onBlur={() => setEveryDraft(String(when.every))}
              />
            </>
          )}
          {when.cadence === 'minute' && (
            <span className="sx-schedule-when-inline">{msg('schedule.unit.minutes')}</span>
          )}
          {when.cadence === 'hour' && (
            <>
              <span className="sx-schedule-when-inline">{msg('schedule.unit.hours')}</span>
              <span className="sx-schedule-when-inline">{msg('schedule.unit.atMinute')}</span>
              <Select
                className="sx-schedule-dd sx-schedule-dd-num"
                value={pad2(when.minute)}
                options={MINUTE_OPTIONS}
                ariaLabel={msg('schedule.field.minute')}
                noTip
                onChange={(v) => setWhen((w) => ({ ...w, minute: Number(v) }))}
              />
              <span className="sx-schedule-when-inline">{msg('schedule.unit.pastHour')}</span>
            </>
          )}
          {when.cadence === 'day' && (
            <>
              <span className="sx-schedule-when-inline">{msg('schedule.unit.days')}</span>
              <TimeSelects
                hour={when.hour}
                minute={when.minute}
                onHour={(v) => setWhen((w) => ({ ...w, hour: v }))}
                onMinute={(v) => setWhen((w) => ({ ...w, minute: v }))}
              />
            </>
          )}
          {when.cadence === 'week' && (
            <>
              <span className="sx-schedule-when-inline">{msg('schedule.unit.weeks')}</span>
              <WeekdaySelect value={when.weekdays} onChange={(days) => setWhen((w) => ({ ...w, weekdays: days }))} />
              <TimeSelects
                hour={when.hour}
                minute={when.minute}
                onHour={(v) => setWhen((w) => ({ ...w, hour: v }))}
                onMinute={(v) => setWhen((w) => ({ ...w, minute: v }))}
              />
            </>
          )}
          {when.cadence === 'month' && (
            <>
              <span className="sx-schedule-when-inline">{msg('schedule.unit.months')}</span>
              {/* 几号=1..31 多选换行网格（「显示成 1、3、4日，支持多选」） */}
              <MonthDayGrid value={when.daysOfMonth} onChange={(days) => setWhen((w) => ({ ...w, daysOfMonth: days }))} />
              <TimeSelects
                hour={when.hour}
                minute={when.minute}
                onHour={(v) => setWhen((w) => ({ ...w, hour: v }))}
                onMinute={(v) => setWhen((w) => ({ ...w, minute: v }))}
              />
            </>
          )}
          {when.cadence === 'custom' && <span className="sx-schedule-when-inline">{msg('schedule.state.customKept')}</span>}
          <DeadlinePicker value={until} onChange={setUntil} />
        </div>
        <p className="sx-schedule-hint">
          {summary} · {msg('schedule.hint.next')} {nextLabel}
          {until !== undefined ? ` · ${msg('schedule.field.until')} ${formatStamp(until)}` : ''}
        </p>
      </div>

      <div className="sx-schedule-field">
        <div className="sx-schedule-instr-head">
          <span className="sx-schedule-field-label">{msg('schedule.field.instruction')}</span>
          {/* 落点三选一：项目=建新会话；SUNX/通道=发给已有会话 */}
          <div className="sx-schedule-target-tabs" role="tablist" aria-label={msg('schedule.aria.instructionTarget')}>
            {TARGET_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="tab"
                aria-selected={target === o.id}
                className={`sx-schedule-target-tab${target === o.id ? ' is-active' : ''}`}
                onClick={() => {
                  setTarget(o.id);
                  setTargetOpen(false);
                  setTargetQuery('');
                }}
              >
                {msg(o.key)}
              </button>
            ))}
          </div>
        </div>
        <ComposerCard
          label={msg('schedule.field.instruction')}
          value={prompt}
          onChange={setPrompt}
          placeholder={msg('schedule.placeholder.instruction')}
          rows={4}
          onKeyDown={() => undefined}
          className="sx-schedule-instruction"
          footLeft={
            <>
              {target === 'project' ? (
                <div className="pill-anchor sx-schedule-ws-anchor">
                  <button
                    type="button"
                    className="composer-pill"
                    aria-label={msg('channel.field.workspace')}
                    data-tip={wsLabel}
                    aria-expanded={projOpen}
                    onClick={() => {
                      setProjQuery('');
                      resetProjSessRows(); // 根可能被改选——会话清单缓存作废
                      setProjSessOpen(false); // 与指定会话弹层互斥
                      setProjOpen((v) => !v);
                    }}
                  >
                    {/* 图标随选中分流:默认锚/本地 Monitor/远程 Cloud */}
                    {picked.trim() !== '' && picked.trim() !== 'default' && isRemoteRoot(picked.trim()) ? <Cloud size={14} strokeWidth={1.75} aria-hidden="true" /> : <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />}
                    <span className="pill-label"><TwoPartLabel text={wsLabel} /></span>
                    <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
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
                      onOpenRemoteHostSettings={() => openSettingsPane('remote')}
                      hint={hint}
                      projRef={projRef}
                    />
                  )}
                  {/* 创建项目弹窗(组件一;conn=整只 Connection 满足 ProjectCreateConn):成功回抛
                      =收编选中+清单静默回源(欢迎页/NewSunxDialog 同口径) */}
                  {createOpen && (
                    <ProjectCreateDialog
                      conn={conn}
                      onConfirm={(root) => {
                        setCreateOpen(false);
                        adoptWorkspace(root);
                        refreshRows();
                      }}
                      onCancel={() => setCreateOpen(false)}
                      onCreateInChat={() => openCreateInChat('project')}
                    />
                  )}
                </div>
              ) : (
                <div className="pill-anchor sx-schedule-ws-anchor sx-schedule-target-anchor">
                  <button
                    type="button"
                    className="composer-pill sx-schedule-target-pill"
                    aria-label={target === 'sunx' ? msg('schedule.field.sunxSession') : msg('schedule.field.channelChat')}
                    data-tip={
                      target === 'sunx'
                        ? sunxLabel !== ''
                          ? sunxLabel
                          : msg('schedule.action.selectSunx')
                        : chanLabel !== ''
                          ? chanLabel
                          : msg('schedule.action.selectChannel')
                    }
                    aria-expanded={targetOpen}
                    onClick={() => {
                      setTargetQuery('');
                      setTargetOpen((v) => !v);
                    }}
                  >
                    {/* 选中后 pill 图标跟目标走（「选中后显示对应通道图标」）：
                        SUNX=冠标；通道=所选聊天的平台图标（飞书→羽毛…），未选=中性图标 */}
                    {(() => {
                      if (target === 'sunx') {
                        return <SunxIcon size={16} strokeWidth={1.75} className="sx-schedule-target-mark" />;
                      }
                      const pickedRow = (chanRows ?? []).find((r) => r.id === `${chanId}:${chatId}`);
                      const Icon = pickedRow?.icon;
                      return Icon !== undefined ? <Icon size={16} strokeWidth={1.75} aria-hidden="true" /> : <MessageSquare size={16} strokeWidth={1.75} aria-hidden="true" />;
                    })()}
                    <span className="pill-label">
                      <TwoPartLabel
                        text={target === 'sunx'
                          ? sunxLabel !== ''
                            ? sunxLabel
                            : msg('schedule.action.selectSunx')
                          : chanLabel !== ''
                            ? chanLabel
                            : msg('schedule.action.selectChannel')}
                      />
                    </span>
                    <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {targetOpen && (
                    <TargetPickPop
                      ariaLabel={target === 'sunx' ? msg('schedule.field.sunxSession') : msg('schedule.field.channelChat')}
                      placeholder={target === 'sunx' ? msg('schedule.placeholder.filterSunx') : msg('schedule.placeholder.filterChannel')}
                      query={targetQuery}
                      onQuery={setTargetQuery}
                      rows={filteredTargets}
                      empty={
                        targetRows.length === 0
                          ? target === 'sunx'
                            ? msg('schedule.status.noSunx')
                            : msg('schedule.status.noChannels')
                          : msg('schedule.status.noMatches')
                      }
                      pickedId={target === 'sunx' ? sunxJid : `${chanId}:${chatId}`}
                      onPick={(id) => {
                        if (target === 'sunx') {
                          const row = (sunxRows ?? []).find((r) => r.id === id);
                          setSunxJid(id);
                          setSunxLabel(row?.title ?? id);
                          setSunxGroupId(row?.groupId ?? '');
                        } else {
                          const row = (chanRows ?? []).find((r) => r.id === id);
                          const i = id.indexOf(':');
                          const cid = i >= 0 ? id.slice(0, i) : id;
                          const chat = i >= 0 ? id.slice(i + 1) : '';
                          if (row !== undefined) {
                            setChanId(cid);
                            setChatId(chat);
                            setChanLabel(row.title);
                            setChanPlatform(row.platform ?? '');
                          }
                        }
                        setTargetOpen(false);
                      }}
                    />
                  )}
                </div>
              )}
              {/* 指定会话（「项目会话添加指定会话的定时任务」）：可选——缺省每次
                  新建会话；选定后定时发该已有会话（忙=steer 排队不丢） */}
              {target === 'project' && (
                <div className="pill-anchor sx-schedule-ws-anchor sx-schedule-projsess-anchor">
                  <button
                    type="button"
                    className="composer-pill"
                    aria-label={msg('schedule.field.targetSession')}
                    data-tip={
                      projSessionJid !== ''
                        ? projSessionLabel !== ''
                          ? projSessionLabel
                          : msg('schedule.state.pinnedSession')
                        : msg('schedule.state.newSessionEachRun')
                    }
                    aria-expanded={projSessOpen}
                    onClick={() => {
                      setProjSessQuery('');
                      resetProjSessRows();
                      setProjOpen(false); // 与工作区弹层互斥
                      setProjSessOpen((v) => !v);
                    }}
                  >
                    <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="pill-label">
                      <TwoPartLabel
                        text={projSessionJid !== ''
                          ? projSessionLabel !== ''
                            ? projSessionLabel
                            : msg('schedule.state.pinnedSession')
                          : msg('schedule.state.newSessionEachRun')}
                      />
                    </span>
                    <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {projSessOpen && (
                    <TargetPickPop
                      ariaLabel={msg('schedule.field.targetSession')}
                      placeholder={msg('schedule.placeholder.filterSessions')}
                      query={projSessQuery}
                      onQuery={setProjSessQuery}
                      rows={[
                        { id: '', title: msg('schedule.state.newSessionEachRun') },
                        ...(projSessRows ?? []),
                      ]}
                      empty={
                        picked.trim() === '' || picked.trim() === 'default'
                          ? msg('schedule.error.pickWorkspaceFirst')
                          : (projSessRows ?? []).length === 0
                            ? msg('schedule.status.noWorkspaceSessions')
                            : msg('schedule.status.noMatches')
                      }
                      pickedId={projSessionJid}
                      onPick={(id) => {
                        if (id === '') {
                          setProjSessionJid('');
                          setProjSessionLabel('');
                        } else {
                          const row = (projSessRows ?? []).find((r) => r.id === id);
                          setProjSessionJid(id);
                          setProjSessionLabel(row?.title ?? id);
                        }
                        setProjSessOpen(false);
                      }}
                    />
                  )}
                </div>
              )}
              <div className="pill-anchor">
                <button
                  type="button"
                  className={`composer-pill sx-schedule-mode-pill${mode === 'full-access' ? ' mode-pill-warn' : ''}`}
                  aria-label="approval mode"
                  aria-expanded={modeOpen}
                  data-tip={sessionModeLabel(mode)}
                  onClick={() => setModeOpen((v) => !v)}
                >
                  <ModeIcon mode={mode} />
                  <span className="pill-label">{sessionModeLabel(mode)}</span>
                  <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
                {modeOpen && (
                  <ModeMenu
                    mode={mode}
                    allowPlan={false}
                    ariaLabel="approval mode menu"
                    onPick={(m) => {
                      setModeOpen(false);
                      if (m !== 'plan' && m === 'full-access' && mode !== 'full-access') { setFaConfirmOpen(true); return; }
                      if (m !== 'plan') setMode(m);
                    }}
                  />
                )}
              </div>
            </>
          }
          footRight={
            /* 与输入框同一枚模型 pill（模型名 + 强度 chip + 同一 ModelMenu 弹层）：
               「模型选择和思考强度完全使用输入框的，不要分开」 */
            <div className="pill-anchor">
              <button
                type="button"
                className="composer-pill model-pill sx-schedule-model-pill"
                aria-label="model"
                aria-expanded={modelOpen}
                data-tip={modelFollow ? msg('schedule.state.followSession') : (model ?? defaultModel ?? modelChoices[0]?.id)}
                onClick={() => setModelOpen((v) => !v)}
              >
                {currentModelLabel}
                {!modelFollow && <EffortChip effort={effort} />}
                <ChevronDown className="pill-chevron" size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              {modelOpen && (
                <ModelMenu
                  className="sx-schedule-model-pop"
                  choices={modelChoices}
                  current={model}
                  effort={effort}
                  leading={{
                    label: msg('schedule.state.followSession'),
                    active: modelFollow,
                    onPick: () => setModel(undefined),
                  }}
                  onPick={(id, e) => {
                    setModel(id);
                    if (e !== undefined) setEffort(e);
                  }}
                  onEffort={setEffort}
                  onManage={() => setModelOpen(false)}
                />
              )}
            </div>
          }
        />
      </div>
      {faConfirmOpen && (
        <FullAccessConfirmDialog
          onCancel={() => setFaConfirmOpen(false)}
          onConfirm={() => { setFaConfirmOpen(false); setMode('full-access'); }}
        />
      )}
    </div>
  );
}
