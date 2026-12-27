import { useCallback } from 'react';
import { RefreshCw, SquarePen } from 'lucide-react';
import { msg } from '../i18n';
import { useRawEditor } from '../use-raw-editor';
import { BusyContent } from '../components/busy';

/**
 * 全局规范面板（编码分组）——**形态对标「高级」raw 面**（sx-raw-card 卡、
 * sx-raw-editor 自增长编辑器 ≥320、sx-save-bar 保存、sx-toast 3s 自隐），零冗余说明文字。
 * 数据面：GET/PUT /settings/agents-doc 读写全局 AGENTS.md（跨工作区个人标准，对标
 * ~/.claude/CLAUDE.md；路径/读/写单点在 harness/context/loader.ts，PUT 原子写）。
 * 回显面：mount/refreshTick 变化即自动重读（外部/他窗改动信号，watcher 'agents-doc' 键）——
 * 重读以磁盘为准（本地未存编辑被磁盘值覆盖=「重新读取」同语义；原文保留在途换新）。
 * 「保存」恒可（loaded 门），保存成功 toast「新建会话起」（stable segment 装配期语义）。
 * 编辑器机制在 use-raw-editor 共享 hook（D92 收敛：与 RawPane 双写退役）。
 */

/** raw 面连接面(结构满足即收,App 传整只 Connection) */
export interface GlobalRulesPaneConn {
  agentsDocGet(): Promise<{ content: string; path: string; exists: boolean }>;
  agentsDocPut(content: string): Promise<void>;
}

interface GlobalRulesPaneProps {
  readonly conn: GlobalRulesPaneConn;
  /** config-changed 'agents-doc' tick（壳下发）：变化即自动重读磁盘（外部/他窗改动信号） */
  readonly refreshTick?: number;
  /** 「在会话中创建」回调（壳下发）：raw 控制行追加对应钮；未接不渲染钮 */
  readonly onCreateInChat?: () => void;
}

export function GlobalRulesPane({ conn, refreshTick, onCreateInChat }: GlobalRulesPaneProps): JSX.Element {
  const read = useCallback((): Promise<{ content: string | null }> => conn.agentsDocGet(), [conn]);
  const write = useCallback((content: string): Promise<void> => conn.agentsDocPut(content), [conn]);
  const ed = useRawEditor({ read, write, readDeps: [conn, refreshTick] }); // 无清场:原文保留在途换新

  return (
    <section className="sx-settings-form sx-settings-body" aria-label="settings pane global rules">
      <h2>{msg('settings.globalRules.title')}</h2>
      <div className="sx-card sx-raw-card">
        <div className="sx-raw-controls">
          {/* 前缀图标:RefreshCw+行内 flex 族(sx-create-in-chat 复用) */}
          <button type="button" className="sx-add-button sx-create-in-chat" disabled={ed.reading} aria-busy={ed.reading} onClick={ed.readNow}>
            <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" style={ed.reading ? { animation: 'sx-spin 1s linear infinite' } : undefined} />
            {msg('common.action.reload')}
          </button>
          {onCreateInChat !== undefined && (
            <button type="button" className="sx-add-button sx-create-in-chat" aria-label={msg('common.action.createInChat')} onClick={onCreateInChat}>
              <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
              {msg('common.action.createInChat')}
            </button>
          )}
        </div>
        {ed.loadError !== '' && <p className="home-error" role="alert">{ed.loadError}</p>}
        <textarea
          aria-label="global rules editor"
          className="sx-raw-editor"
          ref={ed.editorRef}
          value={ed.content}
          onChange={(e) => ed.setContent(e.target.value)}
          rows={20}
          spellCheck={false}
          placeholder={msg('settings.globalRules.placeholder.example')}
        />
        <div className="sx-save-bar">
          <button type="button" className="sx-settings-save" disabled={ed.saving || !ed.loaded} aria-busy={ed.saving} onClick={ed.save}>
            <BusyContent busy={ed.saving}>{msg('common.action.save')}</BusyContent>
          </button>
        </div>
        {ed.saveError !== '' && <p className="home-error" role="alert">{ed.saveError}</p>}
      </div>
      {ed.toast !== null && (
        <div className="sx-toast" role="status">
          {ed.toast}
        </div>
      )}
    </section>
  );
}
