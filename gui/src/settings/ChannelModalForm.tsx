import { openSettingsPane } from '../ui-util';
import { useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Cloud, FileText, Monitor } from 'lucide-react';
import { msg, t } from '../i18n';
import { CHANNEL_PLATFORMS, platformMeta, platformName } from '../channel-platforms';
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
  /** 「添加工作区项目…」入口(复用完整组件):创建弹窗(ProjectCreateDialog
   *  portal 叠顶;成功=收编选中+清单回源) */
  const [createOpen, setCreateOpen] = useState(false);
  /** full-access 升档确认弹窗（隔离路线 5）：与其余选档入口同一张确认卡；只悬停不写表，确认才落 full-access */
  const [faConfirmOpen, setFaConfirmOpen] = useState(false);
  const projRef = useRef<HTMLDivElement | null>(null);
  usePopOutsideClose(wsOpen, '.proj-pop', '.sx-sunx-ws-bar', () => setWsOpen(false));
  const wsPicked = form.rootText.trim();
  const wsPickedRow = wsPicked === '' ? undefined : workspaceRows.find((r) => r.root === wsPicked) as { name?: string; hostName?: string; isDefault?: boolean } | undefined;
  const pickedLabel = wsPicked === '' || wsPicked === 'default'
    ? msg('common.field.defaultWorkspace')
    : `${projectRowLabel({ root: wsPicked, name: wsPickedRow?.name, isDefault: wsPickedRow?.isDefault }, t)} · ${pillDeviceLabel(wsPicked, wsPickedRow, t)}`; // 一主一副:项目主+设备副,TwoPartLabel 拆段显形;t 实参=ProjectSelect 助手契约(P4b 批8 辖区,本件零调用点)
  return (
    <>
      {/* 平台(C 端化:quick=钉飞书图钉行,图标=平台权威 Feather(
          「飞书图标不对」根修——此前误用 Bot);full 新增可选/编辑锁定)。说明行退役:与扫码件
          主提示冗余(「上面的说明去掉冗余描述」) */}
      {quick ? (
        <div className="sx-qc-platform" aria-label={msg('channel.field.platform')}>
          <FeishuIcon size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{msg('channel.platform.feishu')}</span>
        </div>
      ) : (
        <ModalField label={msg('channel.field.platform')}>
          {modal.mode === 'add' ? (
            <Select
              ariaLabel={msg('channel.field.platform')}
              value={form.platform}
              placeholder={msg('channel.field.platformPlaceholder')}
              // 行级平台图标(「卡片和下拉选项选中都显示对应平台的图标」)
              options={CHANNEL_PLATFORMS.filter((p) => p.supports).map((p) => ({ v: p.v, l: platformName(p.v), icon: p.Icon }))}
              onChange={(v: string) => setForm({ ...form, platform: v })}
            />
          ) : (
            <Select
              ariaLabel={msg('channel.field.platform')}
              value={form.platform}
              disabled
              options={[{ v: form.platform, l: platformLabel(form.platform), icon: platformMeta(form.platform).Icon }]}
              onChange={() => undefined}
            />
          )}
        </ModalField>
      )}
      <ModalField label={msg('channel.field.appName')}>
        <input
          className="sx-setting-input"
          aria-label={msg('channel.field.appName')}
          value={form.name}
          maxLength={NAME_MAX}
          placeholder={msg(NAME_PLACEHOLDERS[form.platform] ?? 'channel.placeholder.name.default')}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          spellCheck={false}
        />
      </ModalField>
      {/* 凭证区(仅自主创建/编辑;quick 的凭证由扫码协议回传—— ;SecretInput 眼睛显隐切换) */}
      {!quick && form.platform === 'feishu' && (
        <>
          <ModalField label={msg('channel.field.appId')}>
            <input
              className="sx-setting-input"
              aria-label={msg('channel.field.appId')}
              value={form.appId}
              placeholder="cli_aaaa0000bbbb1111"
              onChange={(e) => setForm({ ...form, appId: e.target.value })}
              spellCheck={false}
            />
          </ModalField>
          <ModalField label={msg('channel.field.appSecret')}>
            <SecretInput ariaLabel={msg('channel.field.appSecret')} value={form.secret} placeholder={msg('channel.field.secretPlaceholder')} onChange={(v) => setForm({ ...form, secret: v })} />
          </ModalField>
        </>
      )}
      {!quick && form.platform === 'telegram' && (
        <ModalField label={msg('channel.field.botToken')} hint={msg('channel.hint.botToken')}>
          <SecretInput
            ariaLabel={msg('channel.field.botToken')}
            value={form.secret}
            autoComplete="new-password"
            placeholder="123456:ABC-DEF..."
            onChange={(v) => setForm({ ...form, secret: v })}
          />
        </ModalField>
      )}
      {/* 高级折叠:非常设项全部收进 C 端折叠——工作区/会话模式/权限模式/
          默认模型/思考强度/准入/聊天命令;内容与拆分前逐字节一致 */}
      <AdvancedCollapse label={msg('channel.action.advanced')}>
        <ModalField label={msg('channel.field.workspaceProject')}>
          {/* 公共项目组件·组件二(「通道高级设置也用这个组件选择」+
              「用 sunx 的样式,别直接显示下拉」+「手动路径整行移除」):pill 选择条(sunx 同款
              choose-project-bar)+锚定弹层,选中条=统一样式(图标 设备名 · 项目名) */}
          <div className="sx-sunx-ws-anchor">
            <button
              type="button"
              className="choose-project-bar sx-sunx-ws-bar"
              aria-label={msg('channel.field.workspaceProject')}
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
                数据源也都一样」):行 ⋯ 编辑+删除+常驻「添加工作区项目…」入口——conn 全形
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
        <ModalField label={msg('channel.field.sessionMode')}>
          <Select
            ariaLabel={msg('channel.field.sessionMode')}
            value={form.sessionKind}
            options={[
              { v: 'standard', l: msg('channel.sessionKind.standard') },
              { v: 'sunx', l: msg('channel.sessionKind.sunx') },
            ]}
            onChange={(v) => setForm({ ...form, sessionKind: v as ChannelForm['sessionKind'] })}
          />
          {form.sessionKind === 'sunx' && (
            <>
              {sunxTemplates.length > 0 && (
                <div className="sx-charter-head">
                  {/* 品性行标题(「左侧应该有一个品性的标题名」):左标签右钮,
                      标签同 ModalField 字段名款(.sx-modal-field-name 500/--fg) */}
                  <span className="sx-charter-head-label">{msg('sunx.field.charter')}</span>
                  <button
                    type="button"
                    className="sx-add-button sx-create-in-chat"
                    onClick={() => {
                      const tp = sunxTemplates.find((x) => !x.shadowed);
                      if (tp !== undefined) setForm({ ...form, charter: tp.charter });
                    }}
                  >
                    <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
                    {msg('channel.action.insertCharter')}
                  </button>
                </div>
              )}
              <ExpandableTextarea
                className="sx-charter-area"
                ariaLabel={msg('sunx.field.charter')}
                modalTitle={msg('sunx.field.charter')}
                rows={6}
                value={form.charter}
                placeholder={msg('channel.placeholder.charter')}
                spellCheck={false}
                onChange={(charter) => setForm({ ...form, charter })}
              />
            </>
          )}
        </ModalField>
        <ModalField label={msg('channel.field.accessMode')}>
          <Select
            ariaLabel={msg('channel.field.accessMode')}
            value={form.mode}
            options={[
              { v: 'read-only', l: msg('settings.permission.readOnly') },
              { v: 'acceptEdits', l: msg('settings.permission.acceptEdits') },
              { v: 'full-access', l: msg('settings.permission.fullAccess') },
            ]}
            onChange={(v) => {
              if (v === 'full-access' && form.mode !== 'full-access') { setFaConfirmOpen(true); return; }
              setForm({ ...form, mode: v as ModeValue });
            }}
          />
          {form.mode === 'full-access' && (
            <p className="sx-provider-warn" role="alert">{msg('channel.warn.fullAccess')}</p>
          )}
        </ModalField>
        {/* 字段说明退役(「不要加多余的解释」):默认模型/思考强度/聊天命令的
            hint 与标签同义反复,全部摘除;Bot Token 获取途径与两类红字警示是有用信息,保留 */}
        <ModalField label={msg('settings.key.model')}>
          <Select
            ariaLabel={msg('settings.key.model')}
            value={form.model}
            options={[
              { v: '', l: msg('channel.field.followGlobal') },
              ...modelChoices.map((m) => ({ v: m.id, l: m.displayName ?? m.model })),
            ]}
            onChange={(v) => setForm({ ...form, model: v })}
          />
        </ModalField>
        <ModalField label={msg('settings.key.reasoningEffort')}>
          <Select
            ariaLabel={msg('settings.key.reasoningEffort')}
            value={form.effort}
            options={[
              { v: '', l: msg('channel.field.followGlobal') },
              ...EFFORT_OPTIONS.map((o) => ({ v: o.v, l: effortLabel(o.v) })),
            ]}
            onChange={(v) => setForm({ ...form, effort: v })}
          />
        </ModalField>
        <ModalField label={msg('channel.field.admission')}>
          <Select
            ariaLabel={msg('channel.field.admission')}
            value={form.allowKind}
            options={[
              { v: 'first-user', l: msg('channel.allow.firstUser') },
              { v: 'list', l: msg('channel.allow.customList') },
              { v: 'all', l: msg('channel.allow.all') },
            ]}
            onChange={(v) => setForm({ ...form, allowKind: v as AllowKind })}
          />
          {form.allowKind === 'list' && (
            <textarea
              className="sx-setting-input"
              aria-label={msg('channel.field.allowedUserIds')}
              rows={3}
              value={form.userIdsText}
              placeholder={msg('channel.placeholder.userIds')}
              spellCheck={false}
              onChange={(e) => setForm({ ...form, userIdsText: e.target.value })}
            />
          )}
          {form.allowKind === 'all' && (
            <p className="sx-provider-warn" role="alert">{msg('channel.warn.publicBot')}</p>
          )}
        </ModalField>
        <ModalField label={msg('channel.field.chatCommands')}>
          <MultiSelect
            ariaLabel={msg('channel.field.chatCommands')}
            values={form.commands}
            options={COMMAND_OPTIONS.map((o) => ({ v: o.v, l: msg(o.labelKey) }))}
            allLabel={msg('channel.commands.all')}
            noneLabel={msg('channel.commands.none')}
            onChange={(next) => setForm({ ...form, commands: next })}
          />
        </ModalField>
      </AdvancedCollapse>
      {formError !== '' && <ErrorBanner text={formError} />}
      {/* 「添加工作区项目…」创建弹窗(复用组件一):portal 叠顶;成功=收编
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
