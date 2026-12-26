import { openSettingsPane } from '../ui-util';
import { useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Cloud, FileText, Monitor } from 'lucide-react';
import { t } from '../i18n';
import { CHANNEL_PLATFORMS, platformMeta } from '../channel-platforms';
import { AdvancedCollapse, ErrorBanner } from './components';
import { ModalField } from '../components/modal-shell';
import { MultiSelect, SecretInput, Select } from '../components/controls';
import { ExpandableTextarea } from '../components/expandable-textarea';
import { ProjectSelect, pillDeviceLabel, projectRowLabel, TwoPartLabel } from '../project-picker/ProjectSelect';
import { ProjectCreateDialog, type ProjectCreateConn } from '../project-picker/ProjectCreateDialog';
import { FullAccessConfirmDialog } from '../composer/full-access-confirm';
import { openCreateInChat } from './create-in-chat-bus';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { isRemoteRoot } from '../root-scheme';

import { COMMAND_OPTIONS, NAME_MAX, NAME_PLACEHOLDERS, platformLabel } from './channel-drafts';
import { EFFORTS, effortLabel } from '../effort-slider';
import type { AllowKind, ChannelForm, ChannelModal, ModeValue } from './channel-drafts';
import type { SunxTemplateEntry } from '../connection-types';

/** 思考强度档(「可以选择默认的模型和强度」):EFFORT_ORDER 全序七档(单源复用
 *  effort-slider EFFORTS/effortLabel);'' =跟随全局默认(选项前置) */
const EFFORT_OPTIONS: ReadonlyArray<{ v: string }> = EFFORTS.map((v) => ({ v }));

/**
 * 通道弹窗表单件（D112 拆分件二; C 端化重排——「布局和样式更加面向 C 端,
 * 不是这种表单方式:必须设置的在外,其余进高级折叠,折叠也是 C 端样式」）:
 *  - variant='full'(缺省):平台(新增可选/编辑锁定)+应用名称+凭证(按平台)+AdvancedCollapse
 *    「高级设置」(工作区/会话模式/权限模式/默认模型/思考强度/准入/聊天命令)。
 *  - variant='quick'(快速创建, 默认快速创建):平台钉飞书(图钉静态行,不选)+
 *    应用名称+高级折叠——**凭证缺席**(app_id/app_secret 由扫码协议回传,见 ChannelQuickCreate)。
 * 表单真值经 setForm 上抛（Pane 自持），校验错误行内（formError）。
 */
export function ChannelModalForm({ modal, form, setForm, formError, modelChoices, sunxTemplates, variant = 'full', workspaceRows = [], remoteHosts, project }: {
  readonly modal: ChannelModal;
  readonly form: ChannelForm;
  readonly setForm: Dispatch<SetStateAction<ChannelForm>>;
  readonly formError: string;
  /** 工作区行清单(公共项目组件 C2+:高级设置工作区字段换 ProjectSelect;缺省空列=无项目可挑) */
  readonly workspaceRows?: ReadonlyArray<{
    readonly slug: string;
    readonly root?: string;
    readonly name?: string;
    readonly kind?: 'local' | 'remote';
    readonly hostId?: string;
    readonly hostName?: string;
  }>;
  /** 远程主机清单(ProjectSelect 后置所属数据源;可选——缺席后缀降级) */
  readonly remoteHosts?: () => Promise<import('../connection-types').RemoteHost[]>;
  /** 公共项目组件完整能力(「通道工作区选择直接复用已有:行 ⋯ 编辑+常驻
   *  添加入口+创建弹窗」;可选——缺席=对应能力降级隐藏,旧行为)。conn=ProjectCreateConn
   *  全形(创建/改名/浏览面),refreshRows=清单回源(改名/创建成功后宿主重拉) */
  readonly project?: { conn: ProjectCreateConn; refreshRows: () => void };
  /** 全局模型清单(「可以选择默认的模型和强度」):GET /models choices */
  readonly modelChoices: ReadonlyArray<{ id: string; model: string; displayName?: string }>;
  /** 品性模板清单(GET /settings/sunx-templates 未遮蔽行,Pane 弹窗开启时拉取):「写入默认品性」钮
   *  数据源——点击回填首个未遮蔽模板章程全文进品性 textarea(可改; 下拉撤除,
   *  GUI 新建 Sunx 弹窗同款; 通道支持 Sunx 模式) */
  readonly sunxTemplates: ReadonlyArray<SunxTemplateEntry>;
  /** 'full'=平台+凭证齐全(自主创建/编辑);'quick'=快速创建(平台钉飞书,凭证走扫码) */
  readonly variant?: 'full' | 'quick';
}): JSX.Element {
  const quick = variant === 'quick';
  const FeishuIcon = platformMeta('feishu').Icon;
  /** 工作区项目弹层开合+筛选草稿(「通道用 sunx 同款样式」——pill 条+锚定
   *  弹层,替代 v1 内嵌静态列表);pickedLabel=选中条统一样式(图标 设备名 · 项目名,默认锚
   *  不带设备段,与欢迎页/新建 Sunx/定时任务同源单点) */
  const [wsQuery, setWsQuery] = useState('');
  const [wsOpen, setWsOpen] = useState(false);
  /** 「添加工作区项目...」入口(复用完整组件):创建弹窗(ProjectCreateDialog
   *  portal 叠顶;成功=收编选中+清单回源) */
  const [createOpen, setCreateOpen] = useState(false);
  /** full-access 升档确认弹窗（隔离路线 5）：与其余选档入口同一张确认卡；只悬停不写表，确认才落 full-access */
  const [faConfirmOpen, setFaConfirmOpen] = useState(false);
  const projRef = useRef<HTMLDivElement | null>(null);
  usePopOutsideClose(wsOpen, '.proj-pop', '.sx-sunx-ws-bar', () => setWsOpen(false));
  const wsPicked = form.rootText.trim();
  const wsPickedRow = wsPicked === '' ? undefined : workspaceRows.find((r) => r.root === wsPicked) as { name?: string; hostName?: string; isDefault?: boolean } | undefined;
  const pickedLabel = wsPicked === '' || wsPicked === 'default'
    ? t('Default workspace', '默认工作区')
    : `${projectRowLabel({ root: wsPicked, name: wsPickedRow?.name, isDefault: wsPickedRow?.isDefault }, t)} · ${pillDeviceLabel(wsPicked, wsPickedRow, t)}`; // 一主一副:项目主+设备副,TwoPartLabel 拆段显形
  return (
    <>
      {/* 平台(C 端化:quick=钉飞书图钉行,图标=平台权威 Feather(
          「飞书图标不对」根修——此前误用 Bot);full 新增可选/编辑锁定)。说明行退役:与扫码件
          主提示冗余(「上面的说明去掉冗余描述」) */}
      {quick ? (
        <div className="sx-qc-platform" aria-label={t('Platform', '平台')}>
          <FeishuIcon size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{t('Feishu', '飞书')}</span>
        </div>
      ) : (
        <ModalField label={t('Platform', '平台')}>
          {modal.mode === 'add' ? (
            <Select
              ariaLabel={t('Platform', '平台')}
              value={form.platform}
              placeholder={t('Choose a platform...', '选择平台...')}
              // 行级平台图标(「卡片和下拉选项选中都显示对应平台的图标」)
              options={CHANNEL_PLATFORMS.filter((p) => p.supports).map((p) => ({ v: p.v, l: t(p.en, p.zh), icon: p.Icon }))}
              onChange={(v: string) => setForm({ ...form, platform: v })}
            />
          ) : (
            <Select
              ariaLabel={t('Platform', '平台')}
              value={form.platform}
              disabled
              options={[{ v: form.platform, l: platformLabel(form.platform), icon: platformMeta(form.platform).Icon }]}
              onChange={() => undefined}
            />
          )}
        </ModalField>
      )}
      <ModalField label={t('App name', '应用名称')}>
        <input
          className="sx-setting-input"
          aria-label={t('App name', '应用名称')}
          value={form.name}
          maxLength={NAME_MAX}
          placeholder={t(NAME_PLACEHOLDERS[form.platform]?.en ?? 'My bot', NAME_PLACEHOLDERS[form.platform]?.zh ?? '我的机器人')}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          spellCheck={false}
        />
      </ModalField>
      {/* 凭证区(仅自主创建/编辑;quick 的凭证由扫码协议回传—— ;SecretInput 眼睛显隐切换) */}
      {!quick && form.platform === 'feishu' && (
        <>
          <ModalField label={t('App ID', 'App ID')}>
            <input
              className="sx-setting-input"
              aria-label={t('App ID', 'App ID')}
              value={form.appId}
              placeholder="cli_aaaa0000bbbb1111"
              onChange={(e) => setForm({ ...form, appId: e.target.value })}
              spellCheck={false}
            />
          </ModalField>
          <ModalField label={t('App secret', 'App Secret')}>
            <SecretInput ariaLabel={t('App secret', 'App Secret')} value={form.secret} placeholder={t('Enter app secret', '输入 App Secret')} onChange={(v) => setForm({ ...form, secret: v })} />
          </ModalField>
        </>
      )}
      {!quick && form.platform === 'telegram' && (
        <ModalField label={t('Bot Token', 'Bot Token')} hint={t('Get it from @BotFather on Telegram', '在 Telegram 向 @BotFather 获取')}>
          <SecretInput
            ariaLabel={t('Bot Token', 'Bot Token')}
            value={form.secret}
            autoComplete="new-password"
            placeholder="123456:ABC-DEF..."
            onChange={(v) => setForm({ ...form, secret: v })}
          />
        </ModalField>
      )}
      {/* 高级折叠:非常设项全部收进 C 端折叠——工作区/会话模式/权限模式/
          默认模型/思考强度/准入/聊天命令;内容与拆分前逐字节一致 */}
      <AdvancedCollapse label={t('Advanced', '高级设置')}>
        <ModalField label={t('Workspace project', '工作区项目')}>
          {/* 公共项目组件·组件二(「通道高级设置也用这个组件选择」+
              「用 sunx 的样式,别直接显示下拉」+「手动路径整行移除」):pill 选择条(sunx 同款
              choose-project-bar)+锚定弹层,选中条=统一样式(图标 设备名 · 项目名) */}
          <div className="sx-sunx-ws-anchor">
            <button
              type="button"
              className="choose-project-bar sx-sunx-ws-bar"
              aria-label={t('Workspace project', '工作区项目')}
              aria-expanded={wsOpen}
              onClick={() => {
                setWsQuery('');
                setWsOpen((v) => !v);
              }}
            >
              {wsPicked !== '' && isRemoteRoot(wsPicked) ? <Cloud size={14} strokeWidth={1.75} aria-hidden="true" /> : <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />}
              <span className="wc-pill-label"><TwoPartLabel text={pickedLabel} /></span>
              {/* 无 ChevronDown(「多了一个V图标」:NewSunxDialog 同款选择条无箭头,这颗是多的) */}
            </button>
            {/* 完整复用(「通道 sunx 项目 欢迎页,各个地方这个组件都是一个,
                数据源也都一样」):行 ⋯ 编辑+删除+常驻「添加工作区项目...」入口——conn 全形
                (rename/创建/浏览/引用/注销)自 project 穿线,能力缺一即对应功能降级 */}
            {wsOpen && (
              <ProjectSelect
                rows={workspaceRows.map((r) => ({ ...r, sessionCount: 0 }))}
                picked={form.rootText}
                query={wsQuery}
                onQuery={setWsQuery}
                onPick={(root) => {
                  setForm({ ...form, rootText: root });
                  setWsOpen(false);
                }}
                {...(project !== undefined
                  ? {
                      conn: {
                        ...(project.conn.renameWorkspace !== undefined ? { renameWorkspace: project.conn.renameWorkspace } : {}),
                        ...(project.conn.workspaceRefs !== undefined ? { workspaceRefs: project.conn.workspaceRefs } : {}),
                        ...(project.conn.deleteWorkspace !== undefined ? { deleteWorkspace: project.conn.deleteWorkspace } : {}),
                        ...(remoteHosts !== undefined ? { remoteHosts } : {}),
                      },
                    }
                  : remoteHosts !== undefined
                    ? { conn: { remoteHosts } }
                    : {})}
                {...(project !== undefined ? { onCreateProject: () => setCreateOpen(true) } : {})}
                {...(project !== undefined ? { onRenamed: project.refreshRows } : {})}
                {...(project !== undefined ? { onRemoved: project.refreshRows } : {})}
                onOpenRemoteHostSettings={() => openSettingsPane('remote')}
                hint=""
                projRef={projRef}
              />
            )}
          </div>
        </ModalField>
        {/* 会话模式(「创建通道时支持选择模式:普通会话还是 Sunx」):Sunx=各聊天
            建 Sunx 编排会话(品性冻结层,/new 重建仅品性复用——会话级,全异步驱动);展开「写入默认
            品性」钮+textarea,点击回填首个未遮蔽模板章程可改(下拉撤除,GUI 新建
            Sunx 弹窗同款交互) */}
        <ModalField label={t('Session mode', '会话模式')}>
          <Select
            ariaLabel={t('Session mode', '会话模式')}
            value={form.sessionKind}
            options={[
              { v: 'standard', l: t('Standard chat', '普通会话') },
              { v: 'sunx', l: t('Sunx orchestration', 'Sunx 编排') },
            ]}
            onChange={(v) => setForm({ ...form, sessionKind: v as ChannelForm['sessionKind'] })}
          />
          {form.sessionKind === 'sunx' && (
            <>
              {sunxTemplates.length > 0 && (
                <div className="sx-charter-head">
                  {/* 品性行标题(「左侧应该有一个品性的标题名」):左标签右钮,
                      标签同 ModalField 字段名款(.sx-modal-field-name 500/--fg) */}
                  <span className="sx-charter-head-label">{t('Charter', '品性')}</span>
                  <button
                    type="button"
                    className="sx-add-button sx-create-in-chat"
                    onClick={() => {
                      const tp = sunxTemplates.find((x) => !x.shadowed);
                      if (tp !== undefined) setForm({ ...form, charter: tp.charter });
                    }}
                  >
                    <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
                    {t('Insert default charter', '写入默认品性')}
                  </button>
                </div>
              )}
              <ExpandableTextarea
                className="sx-charter-area"
                ariaLabel={t('Charter', '品性')}
                modalTitle={t('Charter', '品性')}
                rows={6}
                value={form.charter}
                placeholder={t('Charter text applied to every new Sunx in this channel.', '品性章程原文——此通道每个新 Sunx 沿用。')}
                spellCheck={false}
                onChange={(charter) => setForm({ ...form, charter })}
              />
            </>
          )}
        </ModalField>
        <ModalField label={t('Access mode', '权限模式')}>
          <Select
            ariaLabel={t('Access mode', '权限模式')}
            value={form.mode}
            options={[
              { v: 'read-only', l: t('Read-only', '只读') },
              { v: 'acceptEdits', l: t('Accept edits', '接受编辑') },
              { v: 'full-access', l: t('Full access', '完全访问') },
            ]}
            onChange={(v) => {
              if (v === 'full-access' && form.mode !== 'full-access') { setFaConfirmOpen(true); return; }
              setForm({ ...form, mode: v as ModeValue });
            }}
          />
          {form.mode === 'full-access' && (
            <p className="sx-provider-warn" role="alert">
              {t(
                'Full access lets chat run commands and write files in this workspace — only for channels you personally use.',
                '完全访问允许聊天在该工作区执行命令与写盘——仅建议用于本人使用的通道。',
              )}
            </p>
          )}
        </ModalField>
        {/* 字段说明退役(「不要加多余的解释」):默认模型/思考强度/聊天命令的
            hint 与标签同义反复,全部摘除;Bot Token 获取途径与两类红字警示是有用信息,保留 */}
        <ModalField label={t('Default model', '默认模型')}>
          <Select
            ariaLabel={t('Default model', '默认模型')}
            value={form.model}
            options={[
              { v: '', l: t('Follow global default', '跟随全局默认') },
              ...modelChoices.map((m) => ({ v: m.id, l: m.displayName ?? m.model })),
            ]}
            onChange={(v) => setForm({ ...form, model: v })}
          />
        </ModalField>
        <ModalField label={t('Reasoning effort', '思考强度')}>
          <Select
            ariaLabel={t('Reasoning effort', '思考强度')}
            value={form.effort}
            options={[
              { v: '', l: t('Follow global default', '跟随全局默认') },
              ...EFFORT_OPTIONS.map((o) => ({ v: o.v, l: effortLabel(o.v) })),
            ]}
            onChange={(v) => setForm({ ...form, effort: v })}
          />
        </ModalField>
        <ModalField label={t('Admission', '准入')}>
          <Select
            ariaLabel={t('Admission', '准入')}
            value={form.allowKind}
            options={[
              { v: 'first-user', l: t('First respondent only', '仅首次对话用户') },
              { v: 'list', l: t('Custom allow-list', '自定义白名单') },
              { v: 'all', l: t('Open to everyone', '不限') },
            ]}
            onChange={(v) => setForm({ ...form, allowKind: v as AllowKind })}
          />
          {form.allowKind === 'list' && (
            <textarea
              className="sx-setting-input"
              aria-label={t('Allowed user IDs', '白名单 userIds')}
              rows={3}
              value={form.userIdsText}
              placeholder={t('User ids separated by spaces, commas or newlines', '空格/逗号/换行分隔的 userId')}
              spellCheck={false}
              onChange={(e) => setForm({ ...form, userIdsText: e.target.value })}
            />
          )}
          {form.allowKind === 'all' && (
            <p className="sx-provider-warn" role="alert">
              {t(
                'Anyone who finds the bot can start sessions — strongly discouraged for public bots.',
                '任何发现该机器人的用户都能开启会话——公开机器人强烈不建议。',
              )}
            </p>
          )}
        </ModalField>
        <ModalField label={t('Chat commands', '聊天命令')}>
          <MultiSelect
            ariaLabel={t('Chat commands', '聊天命令')}
            values={form.commands}
            options={COMMAND_OPTIONS.map((o) => ({ v: o.v, l: t(o.en, o.zh) }))}
            allLabel={{ en: 'All commands', zh: '全部命令' }}
            noneLabel={{ en: 'None', zh: '不开启' }}
            onChange={(next) => setForm({ ...form, commands: next })}
          />
        </ModalField>
      </AdvancedCollapse>
      {formError !== '' && <ErrorBanner text={formError} />}
      {/* 「添加工作区项目...」创建弹窗(复用组件一):portal 叠顶;成功=收编
          选中(rootText)+清单回源(改名/新建行即时上列) */}
      {createOpen && project !== undefined && (
        <ProjectCreateDialog
          conn={project.conn}
          onConfirm={(root) => {
            setForm({ ...form, rootText: root });
            setCreateOpen(false);
            project.refreshRows();
          }}
          onCancel={() => setCreateOpen(false)}
          onCreateInChat={() => openCreateInChat('project')}
        />
      )}
      {faConfirmOpen && (
        <FullAccessConfirmDialog
          onCancel={() => setFaConfirmOpen(false)}
          onConfirm={() => { setFaConfirmOpen(false); setForm({ ...form, mode: 'full-access' }); }}
        />
      )}
    </>
  );
}
