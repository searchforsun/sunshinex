import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Pencil, RefreshCw, RotateCcw } from 'lucide-react';
import { msg, t } from '../i18n';
import type { MessageKey } from '../i18n';
import { errText } from '../ui-util';
import { useAutoToast } from '../use-auto-toast';
import { useRawEditor } from '../use-raw-editor';
import { BusyContent } from '../components/busy';
import { EditorModal, EmptyState, ErrorBanner } from './components';
import type { SettingsScope } from './components';
import { ResourceToolbar } from './use-resource-pane';
import type { PromptsListView, PromptSlotMode, PromptSlotRow, PromptView } from '../connection-types';

/**
 * 提示词策略面板（动态提示词槽位 spec §7）：MCP 页同款布局——工具栏三件套（ScopeSelect 作用域
 * 下拉+SearchBar 筛选+「在会话中定制」钮）+ ul.sx-rc-list × ResourceCard 行卡 + 编辑走
 * EditorModal 居中弹窗。策略槽七员（PROMPT_SLOTS 注册表序）恒列、不可增删，每槽一行 SLOT_DESC
 * 说明；直接编辑语义（不显示内置默认、不区分追加替换）。
 * 数据面：daemon 四端点——GET /prompts（清单）、GET /prompts/<id>（单槽回显：
 * exists+覆盖原文含 frontmatter+builtin 内置默认裸文）、PUT /prompts/<id>（daemon 双分支：
 * content 以 `---` 开头=原样直写 raw 回环；裸正文=按 append 组装 frontmatter——保存恒携
 * 'append'，replace 语义归 power 用户手写 frontmatter）、DELETE /prompts/<id>
 * （恢复默认=删覆盖档，缺档 404）。
 * 编辑器语义：编辑在档覆盖=GET 原文（含 frontmatter）整段可编，保存 PUT 原文 verbatim
 * （round-trip 不产双 frontmatter）；缺档=builtin 裸文回显，保存走 append 组装。弹窗内保留
 * 「重新读取」（弃改回磁盘现值）；「恢复默认」在行卡 actions（仅覆盖在座渲染——DELETE 对缺档
 * 404 严格非幂等，不渲染即不 404）。回显面：清单 mount/scope/refreshTick['prompts'] 变化即重拉
 * （外部/他窗改动信号）；编辑器 readDeps=[sel, scope, root, tick] 随选中/作用域/信号重装载。
 * 形态全走资源页共享件：sx-res-toolbar/sx-rc-list/sx-rc（MCP 同款）/sx-raw-editor 编辑器
 * （GlobalRulesPane 同款 textarea）/sx-toast 3s 自隐。
 */

/** raw 面连接面(结构满足即收,App 传整只 Connection;四方法=Task 18 端点族一一对应) */
export interface PromptsPaneConn {
  promptsList(root?: string): Promise<PromptsListView>;
  promptGet(id: string, scope: 'project' | 'global', root?: string): Promise<PromptView>;
  promptPut(id: string, body: { scope: 'project' | 'global'; root?: string; mode: PromptSlotMode; content: string }): Promise<void>;
  promptDelete(id: string, body: { scope: 'project' | 'global'; root?: string }): Promise<void>;
}

interface PromptsPaneProps {
  readonly conn: PromptsPaneConn;
  /** 项目上下文('' = 仅全局;project 作用域的读写锚——SkillsPane/AgentsPane 同款下发) */
  readonly root?: string;
  /** T21 设置壳注入:作用域（缺省按 root 推断——非空即 project,壳缺省同款） */
  readonly scope?: SettingsScope;
  /** 工具栏 ScopeSelect 上抛口(目标选择器,状态留壳层):上抛新目标项目 root 字符串('' = 全局);
   *  未接(直接渲染/桩测)时切换不回写 */
  readonly onScopeChange?: (targetRoot: string) => void;
  /** 目标选择器选项面(壳下发:全局+全部注册项目按名;未接=直渲/桩测缺省 全局+当前 root) */
  /** config-changed 'prompts' tick（壳下发）：清单重拉信号（外部/他窗改动） */
  readonly refreshTick?: number;
  /** 「在会话中定制」上抛口（壳下发 → App 退设置层回欢迎页预填示例提示词；未接不渲染钮） */
  readonly onCreateInChat?: () => void;
}

/** 槽位标题键映射（PROMPT_SLOTS 闭集七员,id 同源 harness/prompts/registry;标题唯一来源为
 *  词库 prompt.slot.<id>.title——注册表经 entryTexts 成对读取，wire 的 titleEn/titleZh 为未知 id 的英文回落面） */
const SLOT_TITLES: Record<string, MessageKey> = {
  'memory-extraction': 'prompt.slot.memory-extraction.title',
  'memory-consolidation': 'prompt.slot.memory-consolidation.title',
  'learned-distill': 'prompt.slot.learned-distill.title',
  'compaction': 'prompt.slot.compaction.title',
  'init-guide': 'prompt.slot.init-guide.title',
  'plan-doc': 'prompt.slot.plan-doc.title',
  'sunx-strategy': 'prompt.slot.sunx-strategy.title',
};

/** 槽位标题渲染单点:注册表成员=词库键(双语),未知 id(未来 daemon 新槽)=wire 双语标题回落 */
const titleOf = (row: PromptSlotRow): string => {
  const key = SLOT_TITLES[row.id];
  return key !== undefined ? msg(key) : t(row.titleEn, row.titleZh);
};

/** 槽位一行说明（「原编辑位置加一行简短说明」;id 键映射,缺席=无说明行;
 *  渲染期求值——G14.213 设置面 i18n 纪律;既有七槽走词库键,dev1 新增三槽暂留双语对象待补迁） */
type SlotDesc = MessageKey | { readonly en: string; readonly zh: string };
const SLOT_DESC: Record<string, SlotDesc> = {
  'memory-extraction': 'prompt.strategy.memory-extraction.description',
  'memory-consolidation': 'prompt.strategy.memory-consolidation.description',
  'learned-distill': 'prompt.strategy.learned-distill.description',
  'compaction': 'prompt.strategy.compaction.description',
  'init-guide': 'prompt.strategy.init-guide.description',
  'plan-doc': 'prompt.strategy.plan-doc.description',
  'sunx-strategy': 'prompt.strategy.sunx-strategy.description',
  'scheduler-guide': { en: 'Turns a scheduling request into a clear task that can run on its own when the time comes.', zh: '把定时需求整理成到点就能独立执行的任务说明。' },
  'agent-team-guide': { en: 'Chooses whether to reuse or create a team and lays out roles and tasks clearly.', zh: '决定是沿用现有团队还是新建团队，并把分工和任务安排清楚。' },
  'swarm-guide': { en: 'Splits work into pieces that can run in parallel, coordinates members and combines the results.', zh: '把任务拆成可以同时推进的小块，协调成员协作并汇总结果。' },
};

export function PromptsPane({ conn, root = '', scope, onScopeChange, refreshTick, onCreateInChat }: PromptsPaneProps): JSX.Element {
  /** 作用域裁定（壳下发优先,缺省按 root 推断——useResourcePane 同判,本面写面走 useRawEditor
   *  不经 runOp,故只取判式不引骨架） */
  const myScope: SettingsScope = scope ?? (root === '' ? 'global' : 'project');
  /** 槽位清单(null = 加载中) */
  const [rows, setRows] = useState<PromptsListView | null>(null);
  const [listError, setListError] = useState('');
  /** 筛选词（SearchBar 防抖回传） */
  const [query, setQuery] = useState('');
  /** 选中槽位(null = 未选,弹窗不渲染) */
  const [sel, setSel] = useState<string | null>(null);
  /** 恢复默认 toast（保存 toast 走 ed.toast,同一 sx-toast 槽位 paneToast 优先示出） */
  const { toast: paneToast, showToast } = useAutoToast<string>();
  /** 恢复默认在途槽位（行级 loading 图标） */
  const [restoring, setRestoring] = useState('');
  /** read 代计数（伴随面 stale 守卫——useRawEditor 代守卫只护 content/loaded） */
  const readGenRef = useRef(0);

  /** project 取参单点：project scope 才带 root（global 恒省参——不留空串伪参,house 规矩） */
  const scopeRoot = myScope === 'project' && root !== '' ? root : undefined;

  /** 清单拉取（mount/scope/refreshTick 变化即拉——SkillsPane 同款 alive 守卫） */
  useEffect(() => {
    let alive = true;
    conn.promptsList(scopeRoot).then(
      (v) => {
        if (!alive) return;
        setRows(v);
        setListError('');
      },
      (err: unknown) => {
        if (alive) setListError(errText(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, scopeRoot, refreshTick]); // refreshTick 变化=外部改动信号 → 重拉(config-changed 订阅消费面)

  /** 写/删落定后的清单即时对账（恢复默认钮翻面;watcher tick 兜底,此处不依赖） */
  const reloadRows = useCallback((): void => {
    conn.promptsList(scopeRoot).then(
      (v) => {
        setRows(v);
        setListError('');
      },
      (err: unknown) => {
        setListError(errText(err));
      },
    );
  }, [conn, scopeRoot]);

  /** 编辑器 read：GET 单槽回显——在档回覆盖原文（含 frontmatter,保存 verbatim 走 daemon
   *  raw 分支）,缺档回 builtin 裸文（保存走 append 组装）;伴随面随读落。
   *  sel 未选短路零请求（弹窗不渲染,loaded 门无害） */
  const read = useCallback((): Promise<{ content: string | null }> => {
    if (sel === null) return Promise.resolve({ content: null });
    const gen = ++readGenRef.current;
    return conn.promptGet(sel, myScope, scopeRoot).then((v) => {
      if (readGenRef.current !== gen) return { content: '' }; // 陈旧代:已切走/新代在途——弃,不装内容
      return { content: v.exists ? v.content : v.builtin };
    });
  }, [conn, sel, myScope, scopeRoot]);

  /** 编辑器 write：编辑器原文 verbatim 作 content + mode 恒 'append'（在档原文带 frontmatter 时
   *  daemon 按原样直写分支 mode 不介入;裸正文按 append 组装）;
   *  落定回拉清单对账+收弹窗（失败 promise 拒——saveError 落弹窗内,不收） */
  const write = useCallback(
    (content: string): Promise<void> => {
      if (sel === null) return Promise.resolve();
      return conn
        .promptPut(sel, { scope: myScope, ...(scopeRoot === undefined ? {} : { root: scopeRoot }), mode: 'append', content })
          .then(() => {
            reloadRows();
            setSel(null);
          });
    },
    [conn, sel, myScope, scopeRoot, reloadRows],
  );

  // 无清场:原文保留在途换新（切槽/切作用域换读,GlobalRules 同语义）
  const ed = useRawEditor({ read, write, readDeps: [sel, myScope, scopeRoot, refreshTick], errorTarget: 'prompts' });

  /** 「恢复默认」：DELETE 删覆盖档（daemon 404 严格面;钮仅覆盖在座渲染,理论不 404）+ toast */
  const restoreDefault = (row: PromptSlotRow): void => {
    if (restoring !== '') return;
    setRestoring(row.id);
    conn
      .promptDelete(row.id, { scope: myScope, ...(scopeRoot === undefined ? {} : { root: scopeRoot }) })
      .then(() => {
        showToast(msg('prompt.notice.restored'));
        reloadRows();
        if (sel === row.id) setSel(null); // 选中槽被恢复:弹窗随读面换新（builtin 回显）,收起防陈旧写
      })
      .catch((err: unknown) => ed.reportErrorFrom(err))
      .finally(() => setRestoring(''));
  };

  const selRow = sel !== null ? rows?.find((r) => r.id === sel) : undefined;
  const toast = paneToast ?? ed.toast; // 同一 sx-toast 槽位:恢复默认/保存二面共用
  /** 筛选面：标题/槽位 id 大小写不敏感包含 */
  const needle = query.trim().toLowerCase();
  const visible = (rows ?? []).filter((r) => needle === '' || `${titleOf(r)} ${r.id}`.toLowerCase().includes(needle));

  return (
    <section className="sx-settings-form" aria-label="settings pane prompts">
      <h2>{msg('settings.nav.prompts')}</h2>
      {/* 工具栏三件套（MCP 页同款——作用域下拉+筛选项+在会话中定制;
          本面无新增入口,「+ 添加」不渲染） */}
      <ResourceToolbar
        root={root}
        myScope={myScope}
       
        onScopeChange={onScopeChange}
        query={query}
        onQueryChange={setQuery}
        scopeConn={conn}
        searchPlaceholder={msg('prompt.search.placeholder')}
        onCreateInChat={onCreateInChat}
        createLabel={msg('prompt.action.customizeInChat')}
      />
      {listError !== '' && <ErrorBanner text={listError} />}
      {rows === null && listError === '' && <EmptyState text={msg('prompt.status.loading')} />}
      {rows !== null && visible.length === 0 && <EmptyState text={msg('mcp.status.noMatches')} />}
      {/* 槽位清单（registry 序;行=标题+槽 id 副题+操作钮右置(sx-rc-head-acts 既有位)+说明行(body)
          ——状态徽章退役, 「不可新增删除,不必要区分」;「按钮右置+原编辑位置
          放一行简短说明」同裁定,行骨架沿 .sx-rc 既有类零新样式） */}
      {visible.length > 0 && (
        <ul className="sx-rc-list">
          {visible.map((row) => {
            const desc = SLOT_DESC[row.id];
            return (
              <li key={row.id} className="sx-rc">
                <div className="sx-rc-head">
                  <span className="sx-rc-icon" aria-hidden="true">
                    <FileText size={16} strokeWidth={1.75} />
                  </span>
                  <span className="sx-rc-title">{titleOf(row)}</span>
                  <span className="sx-rc-subtitle">{row.id}</span>
                  <span className="sx-rc-head-acts">
                    {/* sx-add-button=设置页文字钮既有胶囊族(技能页编辑钮同款),右置零新样式;
                        恢复默认在编辑左;前缀图标同裁定(Pencil/RotateCcw,
                        sx-create-in-chat 行内 flex 族复用) */}
                    {row.overrides.some((o) => o.scope === myScope) && (
                      <button type="button" className="sx-add-button sx-create-in-chat" aria-busy={restoring === row.id} onClick={() => restoreDefault(row)}>
                        <BusyContent busy={restoring === row.id}>
                          <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                          {msg('common.action.restoreDefault')}
                        </BusyContent>
                      </button>
                    )}
                    <button type="button" className="sx-add-button sx-create-in-chat" onClick={() => setSel(row.id)}>
                      <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                      {msg('common.action.edit')}
                    </button>
                  </span>
                </div>
                {desc !== undefined && (
                  <div className="sx-rc-body">
                    <p className="sx-agent-desc">{typeof desc === 'string' ? msg(desc) : t(desc.en, desc.zh)}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {/* 编辑弹窗（选中槽位才渲染;EditorModal=资源页统一容器,弹窗内仅「重新读取」+原文 textarea
          ——直接编辑语义） */}
      {sel !== null && (
        <EditorModal
          open
          title={selRow !== undefined ? titleOf(selRow) : sel}
          onClose={() => setSel(null)}
          onSubmit={ed.save}
          busy={ed.saving}
        >
          <div className="sx-raw-controls">
            {/* 前缀图标:RefreshCw+行内 flex 族(sx-create-in-chat 复用) */}
            <button type="button" className="sx-add-button sx-create-in-chat" disabled={ed.reading} aria-busy={ed.reading} onClick={ed.readNow}>
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" style={ed.reading ? { animation: 'sx-spin 1s linear infinite' } : undefined} />
              {msg('common.action.reload')}
            </button>
          </div>
          {ed.loadError !== '' && <ErrorBanner text={ed.loadError} />}
          <textarea
            aria-label="prompts editor"
            className="sx-raw-editor"
            ref={ed.editorRef}
            value={ed.content}
            placeholder={msg('prompt.placeholder.body')}
            onChange={(e) => ed.setContent(e.target.value)}
            rows={14}
            spellCheck={false}
          />
        </EditorModal>
      )}
      {ed.actionErrorDialog}
      {toast !== null && (
        <div className="sx-toast" role="status">
          {toast}
        </div>
      )}
    </section>
  );
}
