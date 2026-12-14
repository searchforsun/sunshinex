import { useCallback, useEffect, useRef, useState } from 'react';
import { SquarePen } from 'lucide-react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { useAutoToast } from '../use-auto-toast';
import { useRawEditor } from '../use-raw-editor';
import type { PromptsListView, PromptSlotMode, PromptSlotRow, PromptView } from '../connection-types';

/**
 * 提示词策略面板（2026-12-14 动态提示词槽位 spec §7 裁定 9，Task 19——「上下文与记忆」组
 * global-rules 之后）：四槽清单（PROMPT_SLOTS 注册表序恒 4 员）+ 状态徽章 + 作用域切换 +
 * 覆盖编辑器（useRawEditor 共享 hook，D92）+ 恢复默认 + 在会话中定制。
 * 数据面：Task 18 daemon 四端点——GET /prompts（清单，overrides=两级生效覆盖视图）、
 * GET /prompts/<id>（单槽回显：exists+覆盖原文含 frontmatter+builtin 内置默认裸文）、
 * PUT /prompts/<id>（daemon 双分支：content 以 `---` 开头=原样直写 raw 回环；裸正文=按 body
 * mode 组装 frontmatter）、DELETE /prompts/<id>（恢复默认=删覆盖档，缺档 404）。
 * 编辑器语义（本任务钉）：编辑在档覆盖=GET 原文（含 frontmatter）整段可编，保存 PUT 原文
 * verbatim（daemon 分支 1 原样直写——round-trip 不产双 frontmatter，mode 以文件内为准，故
 * 此时 mode chip 禁用）；缺档=builtin 裸文回显（badge 提示），保存走分支 2 按 chip 组装；
 * 「基于默认改写」=builtin 重灌+mode 翻 replace。mode chip 仅对裸正文分支生效。
 * 徽章推导（overrides+当前 scope）：scope 命中行优先——global 按 mode 分全局追加/全局替换、
 * project=项目覆盖；未命中回落全局层（项目无覆盖时生效源=全局）；再无=内置默认。
 * 「恢复默认」仅覆盖在座（当前 scope）渲染——DELETE 对缺档 404 严格非幂等，不渲染即不 404。
 * 回显面：清单 mount/scope/refreshTick['prompts'] 变化即重拉（外部/他窗改动信号，watcher
 * 'prompts' 键）；编辑器 readDeps=[sel, scope, root, tick] 随选中/作用域/信号重装载。
 * 形态全走既有样式族（spec §0 裁定 9 零新增 CSS）：sx-seg 作用域/mode 分段（ChannelsPane
 * 同款）、sx-chip 徽章、sx-card 行卡、sx-raw-card/sx-raw-controls/sx-raw-editor/sx-save-bar/
 * sx-settings-save 编辑器（GlobalRulesPane 同款）、sx-toast 3s 自隐、sx-add-button/
 * sx-create-in-chat 在会话中定制钮（SkillsPane 同款形态）。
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
  /** config-changed 'prompts' tick（壳下发）：清单重拉信号（外部/他窗改动） */
  readonly refreshTick?: number;
  /** 「在会话中定制」上抛口（壳下发 → App 退设置层回欢迎页预填示例提示词；未接不渲染钮） */
  readonly onCreateInChat?: () => void;
}

/** 状态徽章文案（渲染期 t() 求值——G14.213 设置面 i18n,模块常量不冻结文案） */
const badgeLabel = (row: PromptSlotRow, scope: 'project' | 'global'): string => {
  // scope 命中行优先;未命中回落全局层(项目无覆盖时生效源=全局,registry 装载序同判)
  const ov = row.overrides.find((o) => o.scope === scope) ?? row.overrides.find((o) => o.scope === 'global');
  if (ov === undefined) return t('Built-in default', '内置默认');
  if (ov.scope === 'project') return t('Project override', '项目覆盖');
  return ov.mode === 'replace' ? t('Global replace', '全局替换') : t('Global append', '全局追加');
};

export function PromptsPane({ conn, root = '', refreshTick, onCreateInChat }: PromptsPaneProps): JSX.Element {
  /** 作用域（本面自持两钮切换,brief 形态——壳不下拉;无 root 钉全局） */
  const [scope, setScope] = useState<'project' | 'global'>(root === '' ? 'global' : 'project');
  /** 槽位清单(null = 加载中) */
  const [rows, setRows] = useState<PromptsListView | null>(null);
  const [listError, setListError] = useState('');
  /** 选中槽位(null = 未选,编辑器不渲染) */
  const [sel, setSel] = useState<string | null>(null);
  /** GET 伴随面：覆盖档在座（提示行/徽章佐证）+ builtin 预填源（基于默认改写）+ mode chip 值 */
  const [exists, setExists] = useState(false);
  const [mode, setMode] = useState<PromptSlotMode>('append');
  const builtinRef = useRef('');
  /** 恢复默认 toast（保存 toast 走 ed.toast,同一 sx-toast 槽位 paneToast 优先示出） */
  const { toast: paneToast, showToast } = useAutoToast<string>();
  /** read 代计数（伴随面 stale 守卫——useRawEditor 代守卫只护 content/loaded,本面的
   *  exists/mode/builtinRef 随读落自守卫:迟到应答不得污新选中槽的预填源/徽章面） */
  const readGenRef = useRef(0);

  /** project 取参单点：project scope 才带 root（global 恒省参——不留空串伪参,house 规矩） */
  const scopeRoot = scope === 'project' && root !== '' ? root : undefined;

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

  /** 写/删落定后的清单即时对账（徽章/恢复默认钮翻面;watcher tick 兜底,此处不依赖） */
  const reloadRows = useCallback((): void => {
    conn.promptsList(scopeRoot).then(
      (v) => {
        setRows(v);
        setListError('');
      },
      () => undefined,
    );
  }, [conn, scopeRoot]);

  /** 编辑器 read：GET 单槽回显——在档回覆盖原文（含 frontmatter,保存 verbatim 走 daemon 分支 1）,
   *  缺档回 builtin 裸文（保存走分支 2 按 mode 组装）;伴随面随读落（exists/mode/builtin 预填源）。
   *  sel 未选短路零请求（编辑器不渲染,loaded 门无害） */
  const read = useCallback((): Promise<{ content: string | null }> => {
    if (sel === null) return Promise.resolve({ content: null });
    const gen = ++readGenRef.current;
    return conn.promptGet(sel, scope, scopeRoot).then((v) => {
      if (readGenRef.current !== gen) return { content: '' }; // 陈旧代:伴随面不落（content 弃由 hook 代守卫收口）
      setExists(v.exists);
      setMode(v.exists ? v.mode : 'append'); // 缺档=append 缺省（GET 生效口径同判）
      builtinRef.current = v.builtin;
      return { content: v.exists ? v.content : v.builtin };
    });
  }, [conn, sel, scope, scopeRoot]);

  /** 编辑器 write：编辑器原文 verbatim 作 content + 当前 mode 一起 PUT——daemon 双分支消解
   *  （带 frontmatter 原样直写 mode 不介入 / 裸正文按 mode 组装）;落定回拉清单对账徽章 */
  const write = useCallback(
    (content: string): Promise<void> => {
      if (sel === null) return Promise.resolve();
      return conn.promptPut(sel, { scope, ...(scopeRoot === undefined ? {} : { root: scopeRoot }), mode, content }).then(reloadRows);
    },
    [conn, sel, scope, scopeRoot, mode, reloadRows],
  );

  // 无清场:原文保留在途换新（切槽/切作用域换读,GlobalRules 同语义）
  const ed = useRawEditor({ read, write, readDeps: [sel, scope, scopeRoot, refreshTick] });

  /** 「基于默认改写」：builtin 裸文重灌编辑器 + mode 翻 replace（brief 钉——预填流走分支 2） */
  const prefillFromBuiltin = (): void => {
    if (sel === null) return;
    ed.setContent(builtinRef.current);
    setMode('replace');
  };

  /** 「恢复默认」：DELETE 删覆盖档（daemon 404 严格面;钮仅覆盖在座渲染,理论不 404）+ toast */
  const restoreDefault = (row: PromptSlotRow): void => {
    conn
      .promptDelete(row.id, { scope, ...(scopeRoot === undefined ? {} : { root: scopeRoot }) })
      .then(() => {
        showToast(t('Restored to built-in default (new sessions / next call)', '已恢复内置默认（新会话/下一次调用生效）'));
        reloadRows();
        if (sel === row.id) setSel(null); // 选中槽被恢复:编辑器随读面换新（ builtin 回显）,收起防陈旧写
      })
      .catch(() => showToast(t('Restore failed — the override file may already be gone', '恢复失败——覆盖档可能已被移除')));
  };

  /** mode chip 禁用判据：编辑器正文带 frontmatter（`---` 开头）=文件内 mode 生效,chip 惰性（grey out） */
  const frontmatterInEditor = ed.content.trimStart().startsWith('---');
  const selRow = sel !== null ? rows?.find((r) => r.id === sel) : undefined;
  const toast = paneToast ?? ed.toast; // 同一 sx-toast 槽位:恢复默认/保存二面共用

  return (
    <section className="sx-settings-form sx-settings-body" aria-label="settings pane prompts">
      <h2>{t('Prompt policies', '提示词策略')}</h2>
      {/* 作用域切换（brief 形态:sx-seg 分段族,ChannelsPane 同款;aria-pressed 表 active 态） */}
      <div className="sx-seg" role="group" aria-label={t('Scope', '作用域')}>
        <button
          type="button"
          className={`sx-seg-item${scope === 'global' ? ' active' : ''}`}
          aria-pressed={scope === 'global'}
          onClick={() => setScope('global')}
        >
          {t('Global', '全局')}
        </button>
        <button
          type="button"
          className={`sx-seg-item${scope === 'project' ? ' active' : ''}`}
          aria-pressed={scope === 'project'}
          disabled={root === ''} // 无项目上下文钉全局（壳 T21 同裁定）
          onClick={() => setScope('project')}
        >
          {t('Current project', '当前项目')}
        </button>
      </div>
      {listError !== '' && <p className="home-error" role="alert">{listError}</p>}
      {rows === null && listError === '' && <p className="home-loading">{t('Loading prompt policies…', '加载提示词策略…')}</p>}
      {/* 槽位清单（registry 序;行=标题+状态徽章+编辑+恢复默认（仅覆盖在座）+在会话中定制） */}
      <div className="sx-settings-rows">
        {(rows ?? []).map((row) => (
          <div key={row.id} className="sx-card sx-agent-card">
            <div className="sx-agent-head">
              <span className="sx-agent-id">{t(row.titleEn, row.titleZh)}</span>
              <span className="sx-chip">{badgeLabel(row, scope)}</span>
            </div>
            <div className="sx-card-actions">
              <button type="button" className="sx-add-button" onClick={() => setSel(row.id)}>
                {t('Edit', '编辑')}
              </button>
              {row.overrides.some((o) => o.scope === scope) && (
                <button type="button" className="sx-add-button" onClick={() => restoreDefault(row)}>
                  {t('Restore default', '恢复默认')}
                </button>
              )}
              {onCreateInChat !== undefined && (
                <button type="button" className="sx-add-button sx-create-in-chat" aria-label={t('Customize in chat', '在会话中定制')} onClick={onCreateInChat}>
                  <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
                  {t('Customize in chat', '在会话中定制')}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {/* 编辑器（选中槽位才渲染;sx-raw-card 族=GlobalRulesPane 同款形态） */}
      {sel !== null && (
        <div className="sx-card sx-raw-card">
          <div className="sx-agent-head">
            <span className="sx-agent-id">{selRow !== undefined ? t(selRow.titleEn, selRow.titleZh) : sel}</span>
            {selRow !== undefined && <span className="sx-chip">{badgeLabel(selRow, scope)}</span>}
            {!exists && <span className="sx-setting-desc">{t('Built-in default shown below — saving writes an override file.', '当前为内置默认回显——保存即写覆盖档。')}</span>}
          </div>
          <div className="sx-raw-controls">
            <button type="button" onClick={ed.readNow}>
              {t('Reload', '重新读取')}
            </button>
            {/* 「基于默认改写」恒可（选中槽位即点）:覆盖在座时编辑器载 frontmatter 原文,builtin
                回显/预填是**唯一非破坏的工厂默认查看路径**（恢复默认=删档,另一面）——本钮以裸文
                重灌+mode 翻 replace,重灌后 frontmatter 条件随下一渲染自然解除,mode chip 复活 */}
            <button type="button" onClick={prefillFromBuiltin}>
              {t('Rewrite from default', '基于默认改写')}
            </button>
            {/* mode 分段（brief:追加/替换两 chip,aria-pressed+data-tip;frontmatter 在编辑器=文件内
                mode 生效,chip 惰性禁用灰显——GET 回 mode 佐证） */}
            <div className="sx-seg" role="group" aria-label={t('Override mode', '覆盖模式')}>
              <button
                type="button"
                className={`sx-seg-item${mode === 'append' ? ' active' : ''}`}
                aria-pressed={mode === 'append'}
                disabled={frontmatterInEditor}
                data-tip={t('Append after the built-in default (plain-text saves only)', '追加在内置默认之后（仅裸正文保存生效）')}
                onClick={() => setMode('append')}
              >
                {t('Append', '追加')}
              </button>
              <button
                type="button"
                className={`sx-seg-item${mode === 'replace' ? ' active' : ''}`}
                aria-pressed={mode === 'replace'}
                disabled={frontmatterInEditor}
                data-tip={t('Replace the built-in default (plain-text saves only)', '顶替内置默认（仅裸正文保存生效）')}
                onClick={() => setMode('replace')}
              >
                {t('Replace', '替换')}
              </button>
            </div>
          </div>
          {ed.loadError !== '' && <p className="home-error" role="alert">{ed.loadError}</p>}
          <textarea
            aria-label="prompts editor"
            className="sx-raw-editor"
            ref={ed.editorRef}
            value={ed.content}
            onChange={(e) => ed.setContent(e.target.value)}
            rows={14}
            spellCheck={false}
          />
          <div className="sx-save-bar">
            <button type="button" className="sx-settings-save" disabled={ed.saving || !ed.loaded} onClick={ed.save}>
              {t('Save', '保存')}
            </button>
          </div>
          {ed.saveError !== '' && <p className="home-error" role="alert">{ed.saveError}</p>}
        </div>
      )}
      {toast !== null && (
        <div className="sx-toast" role="status">
          {toast}
        </div>
      )}
    </section>
  );
}
