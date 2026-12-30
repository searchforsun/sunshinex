import { RunSpinner } from '../components/run-spinner';
import { normalizeMarkdownLinkPaths } from '../md-link-paths';
import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { AlarmClock, Check, Clock, Copy, Database, Plus, Sparkles, Square, SquareTerminal, Trash2 } from 'lucide-react';
import { useAgentActivities } from '../agent-activities-context';
import { AgentLogo } from '../components/agent-logo';
import { TipButton } from '../pages/chat/RunFooter';
import { useCopyFeedback } from '../use-copy-feedback';
import { MD_REHYPE_PLUGINS, MD_REMARK_PLUGINS, keepUrl } from '../pages/Chat';
import type { Connection } from '../connection';
import type { BgTaskRow } from '../projection';
import { t } from '../i18n';
import type { TabParams, TabTypeId } from './tab-state';
import { markJumpHighlight, timeStampMs, withMinSpin } from '../ui-util';
import { ClampBlock } from '../clamp-block';
import { highlightCommand, stripAnsi } from '../highlight';
import { useFetch } from '../use-fetch';
import { BoardEmptyState, TabRefreshButton, useArmDelete } from './tab-bits';
import { BusyContent } from '../components/busy';
import { ExternalAgentStrip } from './external-agent-strip';
import { NewExternalSessionDialog } from './new-external-session-dialog';
import type { ExternalSessionOpBody, ExternalSessionView } from '../connection-types';
import { groupByDate, ListSearchInput, matchesQuery, parseStampMs } from './time-list';

/**
 * G10-C6 右栏两面板(spec §7 映射:/tasks /memory 的 GUI 承载;/context 面板未挂载已清,承载归会话流):
 * - BgTasksTab:后台任务账本(/tasks 底层,与任务板分立——账本是 exec/spawn 运行面)
 * - MemoryTab:持久记忆清单(/memory 底层;删除钮走 /memory/rm)
 * 两者皆只读拉取 + 手动刷新;错误行内示出不静默。
 */

type MemoryRow = { slug: string; type: string; created: string; modified: string; description: string; body: string };

const memoryStampOf = (m: MemoryRow): number => {
  const modified = parseStampMs(m.modified);
  return modified > 0 ? modified : parseStampMs(m.created);
};

/** 运行时长(m→mm:ss,h 进位 h:mm:ss;秒位定宽——tabular-nums 在 CSS 面) */
const fmtDur = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

/** 从后台 spawn 日志首行解析 prompt(落盘形 `[spawn background] <agent>: <prompt>`)——开转录页
 *  任务气泡兜底;live taskBand 在场时 AgentTranscriptTab 优先用活动流,此仅补缺 */
function spawnPromptOf(tail: string | undefined): string | undefined {
  if (tail === undefined || tail === '') return undefined;
  const m = /^\[spawn background\] [^:\n]*: (.*)$/m.exec(tail);
  const prompt = m?.[1]?.trim();
  return prompt !== undefined && prompt !== '' ? prompt : undefined;
}

/** 后台任务面板:/tasks 账本行(exec 运行面,与任务板分立)。行制改版:
 *  单行=状态图标+运行时长+命令(一行省略)+创建时间。三改:①运行时长前移到
 *  状态图标后(与右缘创建时间在视觉轴上分开) ②展开详情摘「命令/结果」自解释标题,命令行右缘
 *  复制钮 ③展开详情摘自解释标题。exec 点击展开命令详情与结果;subagent 整行直开转录
 *  (不展开)。运行中时长 1s 实时跳。focus=task_wait 行点击定位(瞬跳到行;exec 顺带展开) */
export function BgTasksTab({
  conn,
  sessionId,
  openTab,
  focus,
  onFocusConsumed,
  rows: liveRows,
  onRefresh,
  refreshNonce,
}: {
  conn: Connection;
  sessionId: string;
  openTab?: (type: TabTypeId, params?: TabParams) => void;
  focus?: { id: string; nonce: number };
  /** 定位信号消费回收(消费成功即调,App 侧清位):信号一次性——旧 focus 不再随行数据
   *  更新/页签重挂复燃(「莫名高亮+滚动被拽回」根修配套) */
  onFocusConsumed?: () => void;
  /** App 维护的 live 账本(bg-task 事件 + 开会话 GET) */
  rows: readonly BgTaskRow[];
  /** 手动/开签刷新:GET /tasks 整替(带回 outputTail) */
  onRefresh?: () => Promise<void>;
  refreshNonce?: number;
}): JSX.Element {
  const acts = useAgentActivities();
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState('');
  const reload = useCallback((): void => {
    if (onRefresh === undefined || fetching) return;
    setFetching(true);
    void withMinSpin(onRefresh())
      .then(() => setError(''))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setFetching(false));
  }, [onRefresh, fetching]);
  // 正文/顶栏打开 或 focus 定位:主动 GET 一次(带 outputTail)
  useEffect(() => {
    if (refreshNonce === undefined) return;
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshNonce]);
  useEffect(() => {
    if (focus === undefined) return;
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // 复制回显(「与正文中复制按钮一致」):useCopyFeedback 单点+Check 图标交换
  // ——status=最近一次复制结果,ltRid 锚定到触发行(多行面板仅命中行显 √)
  const { status: copyStatus, copy: copyText } = useCopyFeedback();
  const copiedRowRef = useRef<string | null>(null);
  const copied = (id: string): boolean => copiedRowRef.current === id && copyStatus === 'ok';
  const rowRefs = useRef(new Map<string, HTMLElement>());
  // 运行中时长实时:有 running 任务才起 1s 定时器(终态行用 endedAt 恒定,零无谓重渲染)
  const [now, setNow] = useState(Date.now());
  const hasRunning = liveRows.some((r) => r.status === 'running');
  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunning]);
  // task_wait 定位:滚至行(不加描边 flash——用户裁定「跳转不加边框」);exec 展开详情。
  // nonce 消费制(「莫名高亮+滚动被拽回」根修):每次 nonce 只定位一次——行数组身份随
  // services/subagentRows 逐事件高频换新,deps 带 rows 仅为「数据未到等到场重试」,未消费
  // nonce 才动作;消费成功即回调 onFocusConsumed 清 App 侧信号,此后行更新/页签重挂零复燃
  const focusConsumedRef = useRef(-1);
  useEffect(() => {
    if (focus === undefined || focus.nonce === focusConsumedRef.current) return;
    const row = liveRows.find((r) => r.id === focus.id);
    if (row === undefined) return;
    focusConsumedRef.current = focus.nonce;
    onFocusConsumed?.();
    if (row.kind !== 'subagent') {
      setExpanded((cur) => new Set(cur).add(focus.id));
    }
    const el = rowRefs.current.get(focus.id);
    el?.scrollIntoView({ block: 'center' });
    if (el !== null && el !== undefined) markJumpHighlight(el);
  }, [focus, liveRows, onFocusConsumed]);
  /** 运行时长:终态=endedAt,运行中=now 实时跳 */
  const durOf = (r: BgTaskRow): string => fmtDur(Math.max(0, (r.endedAt ?? now) - r.startedAt));
  const toggle = (id: string): void =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const openSubagent = (r: BgTaskRow): void => {
    if (openTab === undefined) return;
    const ext = r.externalAgent ?? acts[r.label]?.externalAgent;
    openTab('agent', { label: r.label, agentTitle: r.label, task: spawnPromptOf(r.outputTail), ...(ext !== undefined ? { extAgent: ext } : {}) });
  };
  const copyCmd = (id: string, label: string): void => {
    copiedRowRef.current = id;
    copyText(label);
  };
  /** 停止失败可见化 */
  const [actError, setActError] = useState('');
  /** 二段确认武装态(「点击按钮变红边框」):首击武装,3s 内再击执行——useArmDelete 单点(D93) */
  const { armed: armedId, arm: setArmedId, disarm: clearArmed } = useArmDelete();
  const [stopping, setStopping] = useState('');
  const stopTask = (e: React.MouseEvent, id: string): void => {
    e.stopPropagation();
    if (stopping !== '') return;
    setStopping(id);
    void withMinSpin(
      conn.taskStop(sessionId, id)
        .then(() => { setActError(''); return onRefresh?.(); })
        .catch((err: unknown) => setActError(`${t('Stop failed', '停止失败')}: ${err instanceof Error ? err.message : String(err)}`)),
    ).finally(() => setStopping(''));
  };
  const rows = [...liveRows].sort((a, b) => b.startedAt - a.startedAt);
  const [query, setQuery] = useState('');
  const filteredRows = rows.filter((r) => matchesQuery(query, [r.title, r.label, r.status, r.id]));
  const dateGroups = groupByDate(filteredRows, (r) => r.startedAt);
  return (
    <div className="insight-tab">
      <div className="insight-bar">
        <TabRefreshButton onClick={reload} fetching={fetching} />
        <ListSearchInput value={query} onChange={setQuery} placeholder={t('Search background tasks', '搜索后台命令')} ariaLabel={t('Search background tasks', '搜索后台命令')} />
      </div>
      {error !== '' && <p className="home-error" role="alert">{error}</p>}
      {actError !== '' && <p className="home-error" role="alert">{actError}</p>}
      {rows.length === 0 && (
        <BoardEmptyState title={t('No background tasks', '暂无后台任务')} hint={t('Background exec/spawn tasks will appear here.', '后台 exec/spawn 任务会显示在这里。')} />
      )}
      {rows.length > 0 && filteredRows.length === 0 && (
        <BoardEmptyState title={t('No matching background tasks', '无匹配后台命令')} />
      )}
      {dateGroups.length > 0 && (
        <div className="todo-cards" aria-label="background tasks">
          <div className="sx-date-groups">
            {dateGroups.map((g) => (
              <section key={g.key} className="sx-date-group" data-date-group={g.key}>
                <h3 className="sx-date-heading">{g.label}</h3>
                <div className="sx-date-items">
                  {g.items.map((r) => {
            const isSub = r.kind === 'subagent';
            const open = !isSub && expanded.has(r.id);
            const onHead = (): void => {
              // subagent:整行直开转录(不展开);exec:展开/收起详情
              if (isSub) openSubagent(r);
              else toggle(r.id);
            };
            return (
              <section
                key={r.id}
                className="tb-card"
                data-task-id={r.id}
                ref={(el) => {
                  if (el !== null) rowRefs.current.set(r.id, el);
                  else rowRefs.current.delete(r.id);
                }}
              >
                <div
                  className="todo-card-head"
                  role="button"
                  tabIndex={0}
                  aria-expanded={isSub ? undefined : open}
                  data-tip={isSub ? t('Open subagent', '打开子智能体') : undefined}
                  onClick={onHead}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onHead();
                    }
                  }}
                >
                  {/* 状态点对齐智能体团队:灰转圈=running,蓝=done,红=failed,黄=stopped */}
                  <span className={`tb-status-dot bg-${r.status}`} aria-hidden="true">{r.status === 'running' && <RunSpinner />}</span>
                  {/* kind 图标前缀(「子智能体=外置产品标/内置 Bot,exec=终端」) */}
                  {isSub ? <AgentLogo external={r.externalAgent ?? acts[r.label]?.externalAgent} size={14} className="bg-kind-icon" /> : <SquareTerminal size={14} strokeWidth={1.75} aria-hidden="true" className="bg-kind-icon" />}
                  {/* 任务名优先(exec 的 purpose,「显示任务名称而不是命令原文」);命令原文留展开明细 */}
                  <span className={`todo-card-goal${r.title !== undefined ? '' : ' bg-cmd'}`} data-tip={r.title ?? r.label}>{r.title ?? r.label}</span>

                  {/* 停止:空心方块图标与智能体团队同形;running 行 hover 显现;
                      二段确认——首击武装(红边框),3s 内再击执行,超时解除 */}
                  {r.status === 'running' && typeof conn.taskStop === 'function' && (
                    <button
                      type="button"
                      className={`sx-changes-act bg-act${armedId === r.id || stopping === r.id ? ' arm' : ''}`}
                      aria-label={`stop ${r.id}`}
                      aria-busy={stopping === r.id}
                      data-tip={armedId === r.id ? t('Click again to confirm', '再次点击确认') : t('Stop', '停止')}
                      disabled={stopping !== ''}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (armedId === r.id) {
                          clearArmed();
                          stopTask(e, r.id);
                        } else {
                          setArmedId(r.id);
                        }
                      }}
                    >
                      <BusyContent busy={stopping === r.id}>
                        <Square size={14} strokeWidth={2} aria-hidden="true" />
                      </BusyContent>
                    </button>
                  )}
                  {/* 耗时右侧(「时间放右侧,创建时间之前」):开头位退役 */}
                  <span className="bg-dur" data-tip={t('Elapsed', '运行时长')}>
                    <AlarmClock size={14} strokeWidth={1.75} aria-hidden="true" />
                    {durOf(r)}
                  </span>
                  <span className="todo-card-time" data-tip={t('Created', '创建时间')}>
                    <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                    {timeStampMs(r.startedAt)}
                  </span>
                </div>
                {open && (
                  <div className="bg-detail">
                    {/* 命令并入输出块(对标工具行 exec 展开:$ 命令高亮+输出合一),
                        右上角 hover 复制命令(点击换 √);span 承接 stopPropagation(防触发头行展开) */}
                    <div className="bg-exec">
                      <ClampBlock as="pre" className="tool-io-pre bg-output">
                        {r.kind === 'exec' ? (
                          <>
                            <span className="exec-prompt" aria-hidden="true">$ </span>
                            <code dangerouslySetInnerHTML={{ __html: highlightCommand(r.label) }} />
                          </>
                        ) : (
                          <code>{r.label}</code>
                        )}
                        {r.outputTail !== undefined && r.outputTail !== '' && (
                          <>
                            {'\n'}
                            <span className="exec-output">
                              {stripAnsi(r.outputTail)}
                              {r.outputTruncated === true && `
...${t('output truncated (showing last 4KB)', '输出已截断(仅示末 4KB)')}`}
                            </span>
                          </>
                        )}
                      </ClampBlock>
                      <span className="bg-exec-copy" onClick={(e) => e.stopPropagation()}>
                        <TipButton
                          className="sx-changes-act"
                          label={`copy command ${r.id}`}
                          tip={copied(r.id) ? t('Copied', '已复制') : t('Copy command', '复制命令')}
                          icon={copied(r.id) ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
                          onClick={() => copyCmd(r.id, r.label)}
                        />
                      </span>
                    </div>
                  </div>
                )}
              </section>
            );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** 记忆面板:/memory 清单(body 全文)+ /memory/rm 删除。
 *  G14.147 对标 diff 页交互:行点击展开详情(全文),删除=行尾图标单删。
 *  显示优化:①行图标=Database(与正文 [memory] 回显同件) ②「project · 创建」
 *  元信息行退役 ③详情=深色底固定高,过高纵向滚动 ④focus(memoryFocus 下发)展开并滚至对应行
 *  ⑤批量勾选入口退役(「去掉批量删除入口」)——单行删除二段确认保留 */
export function MemoryTab({
  conn,
  root,
  focus,
  onFocusConsumed,
  refreshNonce,
  catalogNonce,
}: {
  conn: Connection;
  root: string;
  focus?: { slug: string; nonce: number };
  /** 定位信号消费回收(后台命令页同语义):消费成功即调,App 侧清位——信号一次性不复燃 */
  onFocusConsumed?: () => void;
  refreshNonce?: number;
  /** catalog-changed(memory) 递增 → 重拉清单 */
  catalogNonce?: number;
}): JSX.Element {
  const fetcher = useCallback(() => conn.memoryList(root), [conn, root]);
  const { data, error, reload, fetching } = useFetch<MemoryRow[]>(fetcher, [conn, root], {
    refreshNonce,
    catalogNonce,
  });
  const [deleting, setDeleting] = useState<string | null>(null);
  const [actError, setActError] = useState('');
  const [expandedSlug, setExpandedSlug] = useState<string | null>(null);
  /** 删除二段确认(共享 useArmDelete 单点,D93——settings ConfirmDeleteButton 同语义):首击武装(红),3s 内再击执行,超时解除 */
  const { armed: armSlug, arm: setArmSlug, disarm: clearArmSlug } = useArmDelete();
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  // 定位 nonce 消费制(后台命令页同款根修):deps 带 data 仅为「清单未拉到等到位重试」,
  // 未消费 nonce 才动作;消费成功即回收信号(同 slug 重复点击由 nonce 递增保证重新触发)
  const focusConsumedRef = useRef(-1);
  const [query, setQuery] = useState('');
  const filtered = (data ?? []).filter((m) => matchesQuery(query, [m.description, m.slug, m.body, m.type]));
  const groups = groupByDate(filtered, memoryStampOf);
  useEffect(() => {
    if (focus === undefined || focus.nonce === focusConsumedRef.current || data === null) return;
    if (query !== '') {
      if (data.some((m) => m.slug === focus.slug)) setQuery('');
      return;
    }
    const li = rowRefs.current.get(focus.slug);
    if (li === null || li === undefined) return;
    focusConsumedRef.current = focus.nonce;
    onFocusConsumed?.();
    setExpandedSlug(focus.slug);
    li.scrollIntoView({ block: 'center' });
    markJumpHighlight(li);
  }, [focus, data, onFocusConsumed, query]);
  const remove = (slug: string): void => {
    if (root === '' || deleting !== null) return;
    setDeleting(slug);
    void withMinSpin(
      conn.removeMemory(root, [slug]).then(() => {
        if (expandedSlug === slug) setExpandedSlug(null);
        setActError('');
        reload();
      }).catch((err: unknown) => {
        setActError(`${t('Delete failed', '删除失败')}: ${err instanceof Error ? err.message : String(err)}`);
      }),
    ).finally(() => setDeleting(null));
  };
  return (
    <div className="insight-tab">
      <div className="insight-bar">
        <TabRefreshButton onClick={reload} fetching={fetching} />
        <ListSearchInput value={query} onChange={setQuery} placeholder={t('Search memories', '搜索记忆')} ariaLabel={t('Search memories', '搜索记忆')} />
      </div>
      {error !== '' && <p className="home-error" role="alert">{error}</p>}
      {actError !== '' && <p className="home-error" role="alert">{actError}</p>}
      {root === '' && (
        <BoardEmptyState title={t('No project selected', '未选择项目')} hint={t('Select a project to view memory', '选择项目后可查看记忆')} />
      )}
      {root !== '' && data !== null && data.length === 0 && (
        <BoardEmptyState title={t('No persistent memory yet', '暂无持久记忆')} hint={t('Memories saved by the agent will appear here.', '智能体保存的记忆会显示在这里。')} />
      )}
      {root !== '' && data !== null && data.length > 0 && filtered.length === 0 && (
        <BoardEmptyState title={t('No matching memories', '无匹配记忆')} />
      )}
      {groups.length > 0 && (
        <div className="sx-date-groups">
          {groups.map((g) => (
            <section key={g.key} className="sx-date-group" data-date-group={g.key}>
              <h3 className="sx-date-heading">{g.label}</h3>
              <ul className="mem-list">
                {g.items.map((m) => (
                  <li
                    key={m.slug}
                    className={`mem-row${expandedSlug === m.slug ? ' open' : ''}`}
                    ref={(el) => {
                      if (el !== null) rowRefs.current.set(m.slug, el);
                      else rowRefs.current.delete(m.slug);
                    }}
                  >
                    <div className="mem-rowline">
                      {/* 行图标与正文 [memory] 回显同件(Database,「记忆的图标和
                          正文中的数据库图标一致」) */}
                      <Database size={14} strokeWidth={1.75} aria-hidden="true" className="mem-icon" />
                      <span
                        className="mem-body"
                        role="button"
                        tabIndex={0}
                        data-tip={m.description}
                        onClick={() => setExpandedSlug((s) => (s === m.slug ? null : m.slug))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') setExpandedSlug((s) => (s === m.slug ? null : m.slug));
                        }}
                      >
                        {m.description}
                      </span>
                      <span className="mem-date"><Clock size={14} strokeWidth={1.75} aria-hidden="true" />{timeStampMs(memoryStampOf(m))}</span>
                      <button
                        type="button"
                        className={`sx-changes-act mem-del${armSlug === m.slug || deleting === m.slug ? ' arm' : ''}`}
                        aria-label={armSlug === m.slug ? `confirm delete ${m.slug}` : `delete ${m.slug}`}
                        aria-busy={deleting === m.slug}
                        data-tip={armSlug === m.slug ? t('Click again to confirm', '再次点击确认') : t('Delete', '删除')}
                        disabled={deleting !== null}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (deleting !== null) return;
                          if (armSlug === m.slug) {
                            remove(m.slug);
                            clearArmSlug();
                          } else {
                            setArmSlug(m.slug);
                          }
                        }}
                      >
                        <BusyContent busy={deleting === m.slug}>
                          <Trash2 size={14} strokeWidth={1.75} />
                        </BusyContent>
                      </button>
                    </div>
                    {expandedSlug === m.slug && (
                      <div className="mem-detail">
                        {/* 「project · 创建」元信息行退役;内容深色底(限高 V 展开全文,无内滚) */}
                        <ClampBlock as="pre" className="mem-body-text">{m.body}</ClampBlock>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** 学习技能面板(「侧栏增加学习技能页签,页签样式内容和记忆一致」):
 *  learned 源技能清单——行=Sparkles(与正文 [skills] 回显同件)+id+创建时间+删除(二段确认,
 *  与记忆行同语言;只作用于学习根 learnedSkillsDir,project/user 用户资产不可达);
 *  展开=深色底固定高纵md渲染(mem 同款类) */
export function LearnedSkillsTab({
  conn,
  root,
  focus,
  onFocusConsumed,
  refreshNonce,
  catalogNonce,
}: {
  conn: Connection;
  root: string;
  focus?: { slug: string; nonce: number };
  /** 定位信号消费回收(后台命令页同语义):消费成功即调,App 侧清位——信号一次性不复燃 */
  onFocusConsumed?: () => void;
  refreshNonce?: number;
  /** catalog-changed(learned) 递增 → 重拉清单 */
  catalogNonce?: number;
}): JSX.Element {
  const fetcher = useCallback(() => conn.skillsGroups(root), [conn, root]);
  const { data, error, reload, fetching } = useFetch(fetcher, [conn, root], {
    refreshNonce,
    catalogNonce,
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  /** 定位(「点击正文 学习|更新技能 → 侧栏展开指定技能」):focus slug 展开对应
   *  行并滚至可见——数据在场的展开即时落,数据未到的等加载完成后落(useEffect 随 data/focus 重跑);
   *  nonce 防同 slug 重入不触发 */
  const listRef = useRef<HTMLDivElement | null>(null);
  // 定位滚动单点（nonce 即时面/data 到场面两 effect 共用，D63 小对收敛）；nonce 消费制
  // （后台命令页同款根修）：命中行点亮并回收信号后，清单重拉/页签重挂不再复燃旧 focus
  const focusConsumedRef = useRef(-1);
  const scrollToSkill = (slug: string): boolean => {
    const el = listRef.current?.querySelector(`[data-skill-id="${slug}"]`);
    el?.scrollIntoView({ block: 'center' });
    if (el === null || el === undefined) return false;
    markJumpHighlight(el);
    return true;
  };
  const [query, setQuery] = useState('');
  const learnedAll = (data?.groups ?? []).filter((g) => g.source === 'learned').flatMap((g) => g.skills);
  const learned = learnedAll.filter((s) => matchesQuery(query, [s.id, s.description, s.body, s.name]));
  const dateGroups = groupByDate(learned, (s) => s.createdMs ?? 0);
  useEffect(() => {
    if (focus === undefined || focus.slug === '' || focus.nonce === focusConsumedRef.current) return;
    if (query !== '') {
      if (learnedAll.some((s) => s.id === focus.slug)) setQuery('');
      return;
    }
    setExpandedId(focus.slug);
    // 数据已到场即滚并消费;未到场等列表挂载(useEffect 依赖 data)后消费
    if (scrollToSkill(focus.slug)) {
      focusConsumedRef.current = focus.nonce;
      onFocusConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce, query]);
  useEffect(() => {
    if (focus === undefined || focus.slug === '' || focus.nonce === focusConsumedRef.current || data === null) return;
    if (query !== '') {
      if (learnedAll.some((s) => s.id === focus.slug)) setQuery('');
      return;
    }
    if (scrollToSkill(focus.slug)) {
      focusConsumedRef.current = focus.nonce;
      onFocusConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce, data, query]);
  /** 删除二段确认(与记忆行同语义,useArmDelete 单点,D93):首击武装(红),3s 内再击执行,超时解除 */
  const { armed: armId, arm: setArmId, disarm: clearArmId } = useArmDelete();
  const [deleting, setDeleting] = useState<string | null>(null);
  // 删除失败可见化(D30 口径:无 catch=unhandled rejection+零反馈;InsightTabs 停止失败横幅同款)
  const [actError, setActError] = useState('');
  const remove = (id: string): void => {
    if (root === '' || deleting !== null) return;
    setDeleting(id);
    void withMinSpin(
      conn.skillsRemove(root, id)
        .then(() => { setActError(''); return reload(); })
        .catch((err: unknown) => setActError(`${t('Delete failed', '删除失败')}: ${err instanceof Error ? err.message : String(err)}`)),
    ).finally(() => setDeleting(null));
  };
  return (
    <div className="insight-tab">
      <div className="insight-bar">
        <TabRefreshButton onClick={reload} fetching={fetching} />
        <ListSearchInput value={query} onChange={setQuery} placeholder={t('Search learned skills', '搜索学习技能')} ariaLabel={t('Search learned skills', '搜索学习技能')} />
      </div>
      {error !== '' && <p className="home-error" role="alert">{error}</p>}
      {actError !== '' && <p className="home-error" role="alert">{actError}</p>}
      {root === '' && (
        <BoardEmptyState title={t('No project selected', '未选择项目')} hint={t('Select a project to view learned skills', '选择项目后可查看学习技能')} />
      )}
      {root !== '' && data !== null && learnedAll.length === 0 && (
        <BoardEmptyState title={t('No learned skills yet', '暂无学习技能')} hint={t('Skills the agent learns will appear here.', '智能体学到的技能会显示在这里。')} />
      )}
      {root !== '' && data !== null && learnedAll.length > 0 && learned.length === 0 && (
        <BoardEmptyState title={t('No matching learned skills', '无匹配学习技能')} />
      )}
      {dateGroups.length > 0 && (
        <div className="sx-date-groups" ref={listRef}>
          {dateGroups.map((g) => (
            <section key={g.key} className="sx-date-group" data-date-group={g.key}>
              <h3 className="sx-date-heading">{g.label}</h3>
              <ul className="mem-list">
                {g.items.map((s) => (
                  <li key={s.id} data-skill-id={s.id} className={`mem-row${expandedId === s.id ? ' open' : ''}`}>
                    <div className="mem-rowline">
                      <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" className="mem-icon" />
                      <span
                        className="mem-body"
                        role="button"
                        tabIndex={0}
                        data-tip={s.description}
                        onClick={() => setExpandedId((v) => (v === s.id ? null : s.id))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') setExpandedId((v) => (v === s.id ? null : s.id));
                        }}
                      >
                        {s.id}
                      </span>
                      {/* 创建时间(「显示创建时间等」):birthtime 回退 mtime,缺省不列 */}
                      {s.createdMs !== undefined && <span className="mem-date"><Clock size={14} strokeWidth={1.75} aria-hidden="true" />{timeStampMs(s.createdMs)}</span>}
                      <button
                        type="button"
                        className={`sx-changes-act mem-del${armId === s.id || deleting === s.id ? ' arm' : ''}`}
                        aria-label={armId === s.id ? `confirm delete ${s.id}` : `delete ${s.id}`}
                        aria-busy={deleting === s.id}
                        data-tip={armId === s.id ? t('Click again to confirm', '再次点击确认') : t('Delete', '删除')}
                        disabled={deleting !== null}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (deleting !== null) return;
                          if (armId === s.id) {
                            remove(s.id);
                            clearArmId();
                          } else {
                            setArmId(s.id);
                          }
                        }}
                      >
                        <BusyContent busy={deleting === s.id}>
                          <Trash2 size={14} strokeWidth={1.75} />
                        </BusyContent>
                      </button>
                    </div>
                    {expandedId === s.id && (
                      <div className="mem-detail">
                        {/* 「学习技能内容要原样展示」:body 在场=原文件全文(frontmatter+正文)
                            以 pre 裸文本直出(落盘即所见);旧 daemon/读失败无 body 退回 description
                            md 渲染面(不白屏) */}
                        {typeof s.body === 'string' && s.body !== '' ? (
                          <ClampBlock as="pre" className="mem-body-text" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0 }}>{s.body}</ClampBlock>
                        ) : (
                          <ClampBlock className="mem-body-text mem-body-md">
                            <ReactMarkdown remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS} urlTransform={keepUrl}>
                              {normalizeMarkdownLinkPaths(s.description ?? t('(no description)', '(无描述)'))}
                            </ReactMarkdown>
                          </ClampBlock>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** 子智能体页(「后台任务页签拆成两个,一个是后台命令,一个是子智能体(同步和
 *  异步的)」):同步腿=Chat 转录派生(subagentRows origin='sync',内联结论);异步腿=后台账本 spawn 行
 *  (origin='async')。行制与后台命令页同语言:tb-card 卡面+todo-card-head 行=状态点+机器人+名+
 *  时长+创建时间(「还是不一样」——此前自造 subagent-card 无 CSS,卡面/内距
 *  全失;现直接复用 tb-card 标记,与 BgTasksTab 逐类名同形)。点击开该子智能体转录页。
 *  「参考后台命令页:左上角刷新图标,运行中行支持终止图标」:
 *  刷新=后台账本 GET 整替(同步腿随转录 live 派生,无需网络拉取);终止分流——异步腿按账本 id
 *  taskStop,同步腿在父 run 内联执行、唯一停法=中断本轮 run(sessionInterrupt) */
export function SubagentsTab({
  conn,
  sessionId,
  rows,
  focus,
  onFocusConsumed,
  openSubagent,
  onRefresh,
  refreshNonce,
}: {
  conn: Connection;
  sessionId: string;
  rows: ReadonlyArray<import('../pages/chat/use-chat-derived').SubagentListRow>;
  focus?: { id: string; nonce: number };
  /** 定位信号消费回收(后台命令页同语义):消费成功即调,App 侧清位——信号一次性不复燃 */
  onFocusConsumed?: () => void;
  /** activityKey=异步行账本 id(=wire subagentTaskId,分派级唯一)——同 label 异分派各开各档
   *  (「不同 id 相同 label 并进同一转录」根修);同步行无 wire id 缺省=按 label 聚卡 */
  openSubagent?: (label: string, external?: string, activityKey?: string) => void;
  /** 手动/开签刷新:GET /tasks 整替(App bgTasks;异步腿数据源) */
  onRefresh?: () => Promise<void>;
  refreshNonce?: number;
}): JSX.Element {
  const acts = useAgentActivities();
  const [now, setNow] = useState(Date.now());
  const hasRunning = rows.some((r) => r.status === 'running');
  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunning]);
  /* 刷新钮与后台命令页同款:拉取在途转圈,失败行内示出不静默 */
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState('');
  const reload = useCallback((): void => {
    if (onRefresh === undefined || fetching) return;
    setFetching(true);
    void withMinSpin(onRefresh())
      .then(() => setError(''))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setFetching(false));
  }, [onRefresh, fetching]);
  useEffect(() => {
    if (refreshNonce === undefined) return;
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshNonce]);
  useEffect(() => {
    if (focus === undefined) return;
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);
  /** 停止失败可见化(后台命令页同款) */
  const [actError, setActError] = useState('');
  const [stopping, setStopping] = useState('');
  /** 二段确认武装态(后台命令页同款):首击武装,3s 内再击执行 */
  const { armed: armedId, arm: setArmedId, disarm: clearArmed } = useArmDelete();
  const stopRow = (e: React.MouseEvent, r: import('../pages/chat/use-chat-derived').SubagentListRow): void => {
    e.stopPropagation();
    if (stopping !== '') return;
    setStopping(r.key);
    const op = r.origin === 'async' ? conn.taskStop(sessionId, r.key) : conn.sessionInterrupt(sessionId);
    void withMinSpin(
      op.then(() => { setActError(''); return onRefresh?.(); })
        .catch((err: unknown) => setActError(`${t('Stop failed', '停止失败')}: ${err instanceof Error ? err.message : String(err)}`)),
    ).finally(() => setStopping(''));
  };
  /** 外置会话控制条数据面（external-acp P4 T7）：行数据无 view——有 external 行才懒拉
   *  externalSessionsList（每页签会话一次；失败落空=负缓存，控制条隐藏零横幅静默降级）；
   *  行↔视图以 key=label 匹配（行 name=spawn label/后台账本 label）。
   *  外置判定与行显示同一 expression（r.externalAgent ?? acts 回流）——评审收口：
   *  acts 独回流行（行标缺席）同享控制条与清单拉取门，窄于行显示即漏条漏拉 */
  const [extViews, setExtViews] = useState<ExternalSessionView[]>([]);
  const extViewsFetchedRef = useRef(false);
  const loadExtViews = useCallback((): Promise<void> => {
    return conn.externalSessionsList(sessionId)
      .then((views) => setExtViews(views))
      .catch(() => setExtViews([]));
  }, [conn, sessionId]);
  const hasExternal = rows.some((r) => (r.externalAgent ?? acts[r.name]?.externalAgent) !== undefined);
  useEffect(() => {
    if (!hasExternal || extViewsFetchedRef.current) return;
    extViewsFetchedRef.current = true;
    void loadExtViews();
  }, [hasExternal, loadExtViews]);
  /** 外置 op 执行面（控制条注入）：成功清错+重拉清单；失败横幅沿页面既有 home-error 面；
   *  承诺永不 reject（在途复位归控制条 finally） */
  const runExtOp = useCallback((body: ExternalSessionOpBody): Promise<unknown> => {
    return conn.externalSessionOp(sessionId, body)
      .then((r) => { setActError(''); return loadExtViews().then(() => r); })
      .catch((err: unknown) => {
        setActError(`${t('Operation failed', '操作失败')}: ${err instanceof Error ? err.message : String(err)}`);
        return undefined;
      });
  }, [conn, sessionId, loadExtViews]);
  /** 新建外部会话入口（external-acp P4 T8）：外置档案清单挂载拉一次（入口门=非空；失败落空=
   *  入口隐藏，T7 静默降级同口径）；弹窗提交善后=关弹窗+清单重拉+新行转录页按 label 聚焦
   *  （openSubagent 在场才开，行未回流时仅重拉） */
  const [extAgents, setExtAgents] = useState<Array<{ id: string; name: string; description?: string; command: string }>>([]);
  const [newExtOpen, setNewExtOpen] = useState(false);
  useEffect(() => {
    // 窄 conn（旧测试桩）缺方法=零入口降级（BgTasksTab taskStop 同款守卫）
    if (typeof conn.externalAgentsList !== 'function') return;
    let alive = true;
    conn.externalAgentsList().then((l) => { if (alive) setExtAgents(l); }).catch(() => {});
    return () => { alive = false; };
  }, [conn]);
  const onExternalOpened = useCallback((view: ExternalSessionView): void => {
    setNewExtOpen(false);
    void loadExtViews();
    openSubagent?.(view.key, view.specId);
  }, [loadExtViews, openSubagent]);
  const rowRefs = useRef(new Map<string, HTMLElement>());
  // 行定位 nonce 消费制(后台命令页同款根修):deps 带 rows 仅为「数据未到等到场重试」,
  // 未消费 nonce 才动作;消费成功即回收信号——行更新/页签重挂零复燃(不再拽滚动+常亮)
  const focusConsumedRef = useRef(-1);
  useEffect(() => {
    if (focus === undefined || focus.nonce === focusConsumedRef.current) return;
    const hit = rows.find((r) => r.key === focus.id) ?? rows.find((r) => r.name === focus.id);
    if (hit === undefined) return;
    focusConsumedRef.current = focus.nonce;
    onFocusConsumed?.();
    const el = rowRefs.current.get(hit.key);
    if (el === null || el === undefined) return;
    el.scrollIntoView({ block: 'center' });
    markJumpHighlight(el);
  }, [focus, rows, onFocusConsumed]);
  const chrono = [...rows].sort((a, b) => b.ts - a.ts); // 最新在上(与后台命令页同排序)
  const [query, setQuery] = useState('');
  const filteredRows = chrono.filter((r) => matchesQuery(query, [r.name, r.prompt, r.status, r.origin, r.externalAgent, r.key]));
  const dateGroups = groupByDate(filteredRows, (r) => r.ts);
  const durOf = (r: import('../pages/chat/use-chat-derived').SubagentListRow): string =>
    fmtDur(Math.max(0, (r.endedAt ?? now) - r.ts));
  return (
    <div className="insight-tab" aria-label={t('Subagents', '子智能体')}>
      <div className="insight-bar">
        <TabRefreshButton onClick={reload} fetching={fetching} />
        {/* 新建外部会话入口（external-acp P4 T8）：外置档案非空才显（清单拉取失败/空=隐藏静默降级） */}
        {extAgents.length > 0 && (
          <TipButton
            label="new external session"
            tip={t('New external session', '新建外部会话')}
            icon={<Plus size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setNewExtOpen(true)}
          />
        )}
        <ListSearchInput value={query} onChange={setQuery} placeholder={t('Search subagents', '搜索子智能体')} ariaLabel={t('Search subagents', '搜索子智能体')} />
      </div>
      {error !== '' && <p className="home-error" role="alert">{error}</p>}
      {actError !== '' && <p className="home-error" role="alert">{actError}</p>}
      {newExtOpen && (
        <NewExternalSessionDialog
          conn={conn}
          sessionId={sessionId}
          agents={extAgents}
          onOpened={onExternalOpened}
          onCancel={() => setNewExtOpen(false)}
        />
      )}
      {chrono.length === 0 ? (
        <BoardEmptyState title={t('No subagents yet', '暂无子智能体')} hint={t('Sync and background subagents will appear here.', '同步与后台子智能体会显示在这里。')} />
      ) : filteredRows.length === 0 ? (
        <BoardEmptyState title={t('No matching subagents', '无匹配子智能体')} />
      ) : (
        <div className="todo-cards" aria-label="subagents">
          <div className="sx-date-groups">
            {dateGroups.map((g) => (
              <section key={g.key} className="sx-date-group" data-date-group={g.key}>
                <h3 className="sx-date-heading">{g.label}</h3>
                <div className="sx-date-items">
                  {g.items.map((r) => {
            const running = r.status === 'running';
            const failed = r.status === 'failed';
            const ext = r.externalAgent ?? acts[r.name]?.externalAgent;
            const extView = ext !== undefined ? extViews.find((v) => v.key === r.name) : undefined;
            return (
              <section
                key={r.key}
                ref={(el) => {
                  if (el !== null) rowRefs.current.set(r.key, el);
                  else rowRefs.current.delete(r.key);
                }}
                className="tb-card"
              >
                <div
                  className="todo-card-head"
                  role="button"
                  tabIndex={0}
                  data-tip={r.prompt ?? r.name}
                  onClick={() => openSubagent?.(r.name, ext, r.origin === 'async' ? r.key : undefined)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openSubagent?.(r.name, ext, r.origin === 'async' ? r.key : undefined);
                    }
                  }}
                >
                  <span className={`tb-status-dot bg-${running ? 'running' : failed ? 'failed' : 'done'}`} aria-hidden="true">{running && <RunSpinner />}</span>
                  <AgentLogo external={ext} size={14} className="bg-kind-icon" />
                  <span className="todo-card-goal" data-tip={r.name}>{r.name}</span>
                  {/* 运行中终止:空心方块与后台命令页同形,二段确认;
                      同步腿在父 run 内联执行,停法=中断本轮 run——tip 明示连带范围 */}
                  {running && (
                    <button
                      type="button"
                      className={`sx-changes-act bg-act${armedId === r.key || stopping === r.key ? ' arm' : ''}`}
                      aria-label={`stop ${r.key}`}
                      aria-busy={stopping === r.key}
                      data-tip={armedId === r.key ? t('Click again to confirm', '再次点击确认') : r.origin === 'sync' ? t('Stop (interrupts the running turn)', '停止（将中止本轮运行）') : t('Stop', '停止')}
                      disabled={stopping !== ''}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (armedId === r.key) {
                          clearArmed();
                          stopRow(e, r);
                        } else {
                          setArmedId(r.key);
                        }
                      }}
                    >
                      <BusyContent busy={stopping === r.key}>
                        <Square size={14} strokeWidth={2} aria-hidden="true" />
                      </BusyContent>
                    </button>
                  )}
                  <span className="bg-dur" data-tip={t('Elapsed', '运行时长')}>
                    <AlarmClock size={14} strokeWidth={1.75} aria-hidden="true" />
                    {durOf(r)}
                  </span>
                  <span className="todo-card-time" data-tip={t('Created', '创建时间')}>
                    <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                    {timeStampMs(r.ts)}
                  </span>
                </div>
                {/* 外置行控制条（external-acp P4 T7）：状态点/mode/model 下拉+Stop；
                    视图缺席（清单未拉到/无匹配 key）不渲染=静默降级 */}
                {extView !== undefined && <ExternalAgentStrip view={extView} runOp={runExtOp} />}
              </section>
            );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
