import { Fragment, useCallback, useEffect, useState } from 'react';
import { FolderOpen, SquarePen } from 'lucide-react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { swrGet, swrSet } from '../swr-cache';
import { ScopeSelect } from './components';
import type { ScopeSelectConn, SettingsScope } from './components';
import { DirPicker, type DirPickerConn } from './DirPicker';
import { BusyContent } from '../components/busy';
import { SecurityFences } from './SecurityFences';
import type { PermissionOpInput, SettingsView } from '../connection';

/**
 * G8c T9 权限面板(设置重构二轮,自 SkillsPermsPane 拆出;T25 结构化增删):
 * - conn.settings(root) 的 permissions project/global 两列(2026-12-23 用户裁定撤 merged 生效视图列
 *   ——只读汇总冗余);两列的 deny/allow/additionalDirs/additionalHosts 四组各为
 *   **chips 列表 + 输入行增删**(→ PUT /settings/permissions/op,T16 handler 两 scope 皆可写:
 *   project 带 root、global 省参;add 幂等去重/remove 缺失 409)。
 * - 顶部 ScopeSelect 目标选择器(2026-12-21 资源页同款):壳下发 targetRoot + scopeConn +
 *   onScopeChange——项目区随下拉目标读写(选全局 root='',项目列按 canWrite 退只读、settings
 *   省参读仅全局);scopeConn 缺席(直渲/桩测)不出选择器。目标切换靠 load 的 r 依赖自动重拉。
 * - 规则与目录卡标题下说明行:deny→allow→其余弹卡 + 变更对新会话生效——两事实均不可从 UI
 *   推导(L52 保留面),后者与 McpPane 开关提示同款(daemon op 成功不热载,config-handlers)。
 * - 列表标签双语 + data-tip 语义(命中效果),placeholder 分列表给真实合法示例
 *   (路径规则永不带前导斜杠——pathGlobMatch 的 specifiers 三形态均无 /)。
 * - 规则校验(ruleWarnKind 纯判定,告警不阻断):含括号非 Tool(specifier) 形态=死规则;
 *   非 Bash/mcp 工具 specifier 以 / 开头=死规则;Tool() 空 specifier=全匹配提示。
 *   告警落在输入行下;存量 deny/allow chip 死规则挂 ⚠(data-tip 带原因)。
 * - additionalDirs 浏览钮(conn.dirpicker 在座):DirPicker 弹窗(SettingsForm 同款
 *   modal-overlay 形态,showManual=false),onConfirm 填入该级草稿沿既有 add 管道提交。
 * - 去重门:输入空白/与既有 chip 重值 → Add 禁用。root=''(仅全局上下文):project 列退只读。
 * - 错误面:装载错误(permsError)/操作错误(actionError 行内)二分;op saving 门(串行防连点),
 *   成功重拉;409 hint 'use raw editor' 由 errText 呈现引流 raw 编辑面。
 * - refreshTick 变化=外部改动信号(config-changed 订阅)→ 重拉。
 */
export interface PermissionsPaneConn {
  settings(root?: string): Promise<SettingsView>;
  /** PUT /settings/permissions/op(T16 单条目操作端点,T25 GUI 消费) */
  putPermissionOp(input: PermissionOpInput): Promise<void>;
  /** PUT /settings（安全围栏语义键读写；与 SettingsFormConn.putSettings 同形） */
  putSettings(scope: 'project' | 'global', root: string | undefined, updates: Record<string, string | number | null>): Promise<void>;
  /** 目录选择器(信任目录浏览钮;与 SettingsFormConn.dirpicker 同一类型——SettingsShellConn
   *  extends 两接口同名成员须同一性;缺席=不出浏览钮) */
  dirpicker?: DirPickerConn['dirpicker'];
}

/** 权限两列级别徽标文案(标签渲染期 t() 求值——G14.213,模块常量不冻结文案) */
const PERM_LEVELS = ['project', 'global'] as const;
type PermLevel = (typeof PERM_LEVELS)[number];
const permLabel = (lv: PermLevel): string => (lv === 'project' ? t('Project rules', '项目规则') : t('Global rules', '全局规则'));

/** 列表双语标签+语义悬浮提示(渲染期 t() 求值——G14.213):tip 承载不可推导的命中效果(L52 保留面) */
const permListLabel = (list: 'deny' | 'allow' | 'additionalDirs' | 'additionalHosts'): string =>
  list === 'deny'
    ? t('Deny', '拒绝 (deny)')
    : list === 'allow'
      ? t('Allow', '允许 (allow)')
      : list === 'additionalDirs'
        ? t('Trusted directories', '信任目录 (additionalDirs)')
        : t('Allowed hosts', '放行域名 (additionalHosts)');
const permListTip = (list: 'deny' | 'allow' | 'additionalDirs' | 'additionalHosts'): string =>
  list === 'deny'
    ? t('Matched actions are rejected; allow rules cannot override this list', '命中的操作直接拒绝，allow 抵消不了')
    : list === 'allow'
      ? t('Matched actions run without approval (hard safety floors still apply)', '命中的操作免审批直放（硬底线除外）')
      : list === 'additionalDirs'
        ? t('Additional trusted directories: reads inside are allowed, writes follow the permission mode', '追加信任目录：目录内读直放、写按当前权限档')
        : t('Outbound connections to matched hosts go through the proxy (networkPolicy on); forms: example.com / *.example.com / **.example.com. Changes apply to new sessions.', '命中域名的网络出站经代理放行（networkPolicy on 时）：example.com / *.example.com / **.example.com 三形。变更对新会话生效。');

/** permissions 四数组键(deny/allow/additionalDirs/additionalHosts;daemon PermissionConfig 同序) */
const PERM_LISTS = ['deny', 'allow', 'additionalDirs', 'additionalHosts'] as const;
type PermList = (typeof PERM_LISTS)[number];

/** 规则告警只属 deny/allow 两清单(Tool(specifier) 形态域);additionalDirs/additionalHosts
 *  条目非工具规则——不走 ruleWarnKind(域名/路径串无该形态,误报死规则) */
const isRuleList = (list: PermList): boolean => list === 'deny' || list === 'allow';

/** 规则校验判定(纯函数,文案经 ruleWarnText 渲染期 t()):
 *  - 'syntax':含括号但非 Tool(specifier) 形态——parseRule(/^(\w+)\((.*)\)$/) 解析不出即
 *    永不匹配(死规则;裸工具名无括号=合法,匹配该工具全部调用)
 *  - 'lead-slash':非 Bash/mcp 工具的 specifier 以 / 开头——pathGlobMatch 的 specifiers
 *    (无斜杠绝对/仓内相对/裸文件名)永不带前导斜杠,死规则
 *  - 'empty-spec':Tool() 空 specifier——解析为 null 即匹配该工具全部操作(提示非阻断) */
type RuleWarnKind = 'syntax' | 'lead-slash' | 'empty-spec';
function ruleWarnKind(rule: string): RuleWarnKind | null {
  const trimmed = rule.trim();
  const m = /^(\w+)\((.*)\)$/.exec(trimmed);
  if (m === null) return trimmed.includes('(') || trimmed.includes(')') ? 'syntax' : null;
  if (m[2] === '') return 'empty-spec';
  if (m[1] !== 'Bash' && !m[1].startsWith('mcp__') && m[2].startsWith('/')) return 'lead-slash';
  return null;
}

/** 校验告警文案(渲染期 t() 求值) */
function ruleWarnText(kind: RuleWarnKind): string {
  return kind === 'syntax'
    ? t('Not a Tool(specifier) rule — it never matches anything', '非 Tool(specifier) 形态——该规则永不生效')
    : kind === 'lead-slash'
      ? t('Path rules never start with / — use repo-relative (docs/**) or drive-absolute (D:/docs/**)', '路径规则不以 / 开头——用仓库相对（docs/**）或盘符绝对（D:/docs/**）形态')
      : t('Empty specifier matches every action of this tool', '空 specifier 匹配该工具全部操作');
}

/** additionalDirs 相对路径软提示判据:无盘符/非 / 或 UNC 开头即视为非绝对(harness 侧按运行目录 resolve,易偏离本意) */
function looksAbsoluteDir(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\');
}

interface PermissionsPaneProps {
  readonly conn: PermissionsPaneConn;
  /** 项目上下文('' = 仅全局:permissions 仅全局面,project 列退只读) */
  readonly root: string;
  /** 导航标题(aria-label/标题行) */
  readonly title: string;
  /** T21 设置壳注入:作用域(顶栏 ScopeSwitcher)——可选,本任务零行为变化,T26 起解构消费 */
  readonly scope?: SettingsScope;
  /** 目标选择器连接面(壳直传 Connection,结构满足 ScopeSelectConn;缺席=不出选择器) */
  readonly scopeConn?: ScopeSelectConn;
  /** 目标选择器上抛口(状态留壳层):上抛新目标项目 root 字符串('' = 全局) */
  readonly onScopeChange?: (targetRoot: string) => void;
  /** T21 config-changed 订阅 tick(permissions 资源计数——外部改动信号,变化即重拉) */
  readonly refreshTick?: number;
  /** 「在会话中定制」回调（壳下发）：搜索/工具栏右侧钮 → 预填 security-creator 技能引用；未接不渲染钮 */
  readonly onCreateInChat?: () => void;
}

/** 权限模式说明卡（与对话输入框的 ModeMenu 同词汇；只读参考，不写入配置） */
const MODE_ROWS: ReadonlyArray<{ id: string; label: { en: string; zh: string }; desc: { en: string; zh: string } }> = [
  {
    id: 'plan',
    label: { en: 'Plan mode', zh: '计划模式' },
    desc: { en: 'Plan read-only first; run under 「Workspace edits」 or 「Full access」 after approval', zh: '先只读规划；批准后按「工作区编辑」或「完全访问」执行' },
  },
  {
    id: 'read-only',
    label: { en: 'Read-only', zh: '只读模式' },
    desc: { en: 'Read and search only; no changes or command execution', zh: '只能读取和搜索；禁止修改与命令执行' },
  },
  {
    id: 'acceptEdits',
    label: { en: 'Workspace edits', zh: '工作区编辑' },
    desc: { en: 'Edit inside the workspace directly; actions outside ask for approval', zh: '工作区内直接修改；域外操作弹审批卡' },
  },
  {
    id: 'full-access',
    label: { en: 'Full access', zh: '完全访问' },
    desc: {
      en: 'Auto-approve non-denied actions; 「Deny」 rules, the command sandbox, file isolation and read approval still apply; network policy does not apply',
      zh: '未拒绝的操作自动放行；仍受「拒绝」规则、命令沙箱、文件隔离和读取审批约束；网络策略不生效',
    },
  },
];

export function PermissionsPane({ conn, root, title, refreshTick, onScopeChange, scopeConn, onCreateInChat }: PermissionsPaneProps): JSX.Element {
  const [view, setView] = useState<SettingsView | null>(
    () => swrGet<SettingsView>(conn, `settings:view:${root}`) ?? null,
  );
  const perms = view?.permissions ?? null;
  const [permsError, setPermsError] = useState('');
  const [actionError, setActionError] = useState('');
  /** op 串行门(T22 同款):在途写禁后续 op,成功/失败复位 */
  const [saving, setSaving] = useState(false);
  /** 在途操作槽位（对应 add/remove 按钮原地 loading） */
  const [acting, setActing] = useState('');
  /** 输入行草稿(键 `${level}:${list}` → 值;成功即清该行) */
  const [draft, setDraft] = useState<Record<string, string>>({});
  /** 信任目录浏览弹窗目标级(null=关闭;onConfirm 填回该级 additionalDirs 草稿) */
  const [dirPickFor, setDirPickFor] = useState<PermLevel | null>(null);
  const r = root === '' ? undefined : root;

  const load = useCallback((): (() => void) => {
    let alive = true;
    conn.settings(r).then(
      (v) => {
        if (!alive) return;
        swrSet(conn, `settings:view:${root}`, v);
        setView(v);
        setPermsError('');
      },
      (err: unknown) => {
        if (alive) setPermsError(errText(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, r]);

  useEffect(() => load(), [load, refreshTick]); // refreshTick 变化=外部改动信号 → 重拉(config-changed 订阅消费面)

  /** 写面守卫:global 恒可写(handler 两 scope 皆可写);project 需项目上下文(op 必带 root) */
  const canWrite = (level: PermLevel): boolean => level === 'global' || root !== '';

  /** op 写回收口单点(saving 门 → putPermissionOp → 成功重拉/失败行内错误条;saving 复位):
   *  input 原文即请求体——project 带 root、global 省参不留空串伪参(putMcpOp 同款) */
  const runOp = (op: PermissionOpInput['op'], level: PermLevel, list: PermList, value: string): void => {
    if (saving) return;
    setSaving(true);
    setActing(`${op}:${level}:${list}${op === 'remove' ? `:${value}` : ''}`);
    setActionError('');
    conn
      .putPermissionOp({ op, scope: level, ...(level === 'project' ? { root } : {}), list, value })
      .then(() => {
        setSaving(false);
        setActing('');
        if (op === 'add') setDraft((d) => ({ ...d, [`${level}:${list}`]: '' })); // 草稿清空(成功才清,失败保留可改再发)
        load();
      })
      .catch((err: unknown) => {
        setSaving(false);
        setActing('');
        setActionError(errText(err));
      });
  };

  /** 输入行提交:trim 后空白不发;重值门前置已拦(Add disabled)——此处幂等兜底 */
  const addValue = (level: PermLevel, list: PermList): void => {
    const value = (draft[`${level}:${list}`] ?? '').trim();
    if (value === '' || perms === null || perms[level][list].includes(value)) return;
    runOp('add', level, list, value);
  };

  return (
    <section className="sx-settings-form sx-settings-body" aria-label={`settings pane ${title}`}>
      <h2>{title}</h2>
      {(scopeConn !== undefined || onCreateInChat !== undefined) && (
        <div className="sx-res-toolbar">
          {scopeConn !== undefined && <ScopeSelect root={root} onChange={(v) => onScopeChange?.(v)} conn={scopeConn} />}
          {onCreateInChat !== undefined && (
            <button type="button" className="sx-add-button sx-create-in-chat" aria-label={t('Customize in chat', '在会话中定制')} onClick={onCreateInChat}>
              <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
              {t('Customize in chat', '在会话中定制')}
            </button>
          )}
        </div>
      )}
      {permsError !== '' && <p className="home-error" role="alert">{permsError}</p>}
      {perms === null && permsError === '' && <p className="home-loading">{t('Loading permissions...', '加载权限...')}</p>}
      {perms !== null && view !== null && (
        <>
          <div className="sx-card sx-settings-card" aria-label={t('Permission modes', '权限模式')}>
            <div className="sx-card-head">
              <span className="sx-card-title">{t('Permission modes', '权限模式')}</span>
              <p className="sx-card-desc">{t('Chosen in the chat composer; the rules for each mode are below', '在对话输入框切换；以下为各模式的生效规则')}</p>
            </div>
            <div className="sx-card-rows">
              {MODE_ROWS.map((m) => (
                <div key={m.id} className="sx-setting-row">
                  <div className="sx-setting-main">
                    <div className="sx-setting-title">
                      <span className="sx-setting-label">{t(m.label.en, m.label.zh)}</span>
                    </div>
                    <p className="sx-setting-desc">{t(m.desc.en, m.desc.zh)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <SecurityFences conn={conn} root={root} view={view} onReload={() => { load(); }} />
          <div className="sx-card sx-settings-card sx-perms-rules" aria-label={t('Rules & folders', '规则与目录')}>
            <div className="sx-card-head">
              <span className="sx-card-title">{t('Rules & folders', '规则与目录')}</span>
              <p className="sx-card-desc">
                {t('Deny blocks outright, allow runs without approval, anything else asks for approval. Changes apply to new sessions.', '命中「拒绝」直接拒绝；命中「允许」免审批执行；其余操作弹卡审批。变更对新会话生效。')}
              </p>
            </div>
            <div className="sx-card-rows">
              <div className="sx-perms-cols">
            {PERM_LEVELS.map((level) => {
              const editable = canWrite(level);
              return (
                <div key={level} className="sx-perm-col">
                  <span className={`sx-perm-level sx-perm-level-${level}`}>
                    {permLabel(level)}
                  </span>
                  <dl className="sx-perm-rows">
                    {PERM_LISTS.map((list) => {
                      const values = perms[level][list];
                      const dk = `${level}:${list}`;
                      const trimmed = (draft[dk] ?? '').trim();
                      const dup = values.includes(trimmed);
                      const draftWarn = isRuleList(list) ? ruleWarnKind(trimmed) : null;
                      const dirWarn = list === 'additionalDirs' && trimmed !== '' && !looksAbsoluteDir(trimmed);
                      return (
                        <Fragment key={list}>
                          <dt data-tip={permListTip(list)}>{permListLabel(list)}</dt>
                          <dd>
                            {values.length === 0 ? (
                              <span className="sx-perm-empty">{t('(empty)', '(空)')}</span>
                            ) : (
                              <span className="sx-agent-chips sx-perm-chips">
                                {values.map((x) => {
                                  // 存量死规则 chip ⚠ 标记(规则列表专属;data-tip 带原因——图标钮强制面同款 L44)
                                  const cwk = isRuleList(list) ? ruleWarnKind(x) : null;
                                  return (
                                    <span key={x} className={`sx-chip ${list === 'deny' ? 'sx-perm-deny' : list === 'allow' ? 'sx-perm-allow' : ''}`}>
                                      <span className="sx-perm-chip-text">{x}</span>
                                      {cwk !== null && <span className="sx-perm-chip-warn" data-tip={ruleWarnText(cwk)}>⚠</span>}
                                      {editable && (
                                        <button
                                          type="button"
                                          className="sx-perm-chip-x"
                                          aria-label={`${t('remove', '移除')} ${list} (${level}) ${x}`}
                                          aria-busy={acting === `remove:${level}:${list}:${x}`}
                                          onClick={() => runOp('remove', level, list, x)}
                                        >
                                          <BusyContent busy={acting === `remove:${level}:${list}:${x}`} size={12}>×</BusyContent>
                                        </button>
                                      )}
                                    </span>
                                  );
                                })}
                              </span>
                            )}
                            {editable && (
                              <>
                                <span className="sx-card-actions sx-perm-addrow">
                                  {list === 'additionalDirs' ? (
                                    /* 目录行=内嵌文件夹图标形态(镜像 SettingsForm path 行):桌面壳桥在座走系统
                                     * 目录对话框,浏览器态回落 DirPicker 本机浏览(桥探逻辑与 SettingsForm 同款) */
                                    <span className="sx-setting-path">
                                      <input
                                        type="text"
                                        className="sx-setting-input"
                                        aria-label={t(`add ${list} (${level})`, `添加 ${list} (${level})`)}
                                        placeholder={t('Absolute directory path', '目录绝对路径')}
                                        value={draft[dk] ?? ''}
                                        spellCheck={false}
                                        onChange={(e) => setDraft((d) => ({ ...d, [dk]: e.target.value }))}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') addValue(level, list); // Enter=提交(同 + Add)
                                        }}
                                      />
                                      <button
                                        type="button"
                                        className="sx-setting-path-btn"
                                        aria-label={t(`browse ${list} (${level})`, `浏览 ${list} (${level})`)}
                                        data-tip={t('Choose folder', '选择文件夹')}
                                        onClick={() => {
                                          const shell = window.sunshinex;
                                          if (typeof shell?.pickFolder === 'function') {
                                            const cur = draft[dk] ?? '';
                                            void shell.pickFolder(cur !== '' ? cur : undefined).then((p) => {
                                              if (p !== null && p !== '') setDraft((d) => ({ ...d, [dk]: p }));
                                            });
                                            return;
                                          }
                                          setDirPickFor(level);
                                        }}
                                      >
                                        <FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />
                                      </button>
                                    </span>
                                  ) : (
                                    <input
                                      type="text"
                                      className="sx-setting-input"
                                      aria-label={t(`add ${list} (${level})`, `添加 ${list} (${level})`)}
                                      placeholder={list === 'additionalHosts' ? t('example.com or *.example.com', 'example.com 或 *.example.com') : t('Rule: Tool(specifier), e.g. Bash(pnpm test*)', '规则形态 Tool(specifier)，如 Bash(pnpm test*)')}
                                      value={draft[dk] ?? ''}
                                      spellCheck={false}
                                      onChange={(e) => setDraft((d) => ({ ...d, [dk]: e.target.value }))}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') addValue(level, list); // Enter=提交(同 + Add)
                                      }}
                                    />
                                  )}
                                  <button
                                    type="button"
                                    aria-label={t(`+ Add ${list} (${level})`, `+ 添加 ${list} (${level})`)}
                                    aria-busy={acting === `add:${level}:${list}`}
                                    disabled={trimmed === '' || dup}
                                    onClick={() => addValue(level, list)}
                                  >
                                    <BusyContent busy={acting === `add:${level}:${list}`}>+</BusyContent>
                                  </button>
                                </span>
                                {/* 校验告警行:实时随草稿(不阻断 Add——告警可能是有意保留) */}
                                {draftWarn !== null && <span className="sx-perm-warn">{ruleWarnText(draftWarn)}</span>}
                                {draftWarn === null && dirWarn && (
                                  <span className="sx-perm-warn">{t('Prefer an absolute path (relative paths resolve against the daemon working directory)', '建议绝对路径（相对路径按运行目录解析）')}</span>
                                )}
                              </>
                            )}
                          </dd>
                        </Fragment>
                      );
                    })}
                  </dl>
                </div>
              );
            })}
              </div>
            </div>
          </div>
        </>
      )}
      {actionError !== '' && <p className="home-error" role="alert">{actionError}</p>}
      {dirPickFor !== null && conn.dirpicker !== undefined && (
        <div className="modal-overlay" onClick={() => setDirPickFor(null)}>
          <div className="modal-body" onClick={(e) => e.stopPropagation()}>
            <DirPicker
              conn={{ dirpicker: conn.dirpicker.bind(conn) }}
              showManual={false}
              onCancel={() => setDirPickFor(null)}
              onConfirm={(p) => {
                const lv = dirPickFor;
                setDirPickFor(null);
                setDraft((d) => ({ ...d, [`${lv}:additionalDirs`]: p })); // 填回该级草稿,沿既有 add 管道提交(去重门照走)
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
