/** 会话删除成功的窗口事件(detail=删除时用的 id,运行时 id 或 journalId):浏览器页签池卸载该会话常驻 webview。
 *  独立模块:connection 在测试中被整体 mock,常量放这里两边都可取 */
export const SESSION_DELETED_EVENT = 'sx-session-deleted';
/** 会话归档成功的窗口事件(detail=归档的会话 id,archived 恒 true——撤销归档不发):
 *  「归档/删除当前会话,主对话直接回欢迎页」——归档入口分散(顶栏 ⋯/
 *  侧栏行菜单/命令),App 侧一处监听统一收口 */
export const SESSION_ARCHIVED_EVENT = 'sx-session-archived';
/** 会话归档态变更的窗口事件(双向:归档/撤销都发;detail={id, archived},id=操作时用的运行时 id 或
 *  journalId)。顶栏「已归档」徽标是 Chat 本地态,入口在侧栏/归档层时经此同步(
 *  「侧栏撤销归档,顶栏已归档标不消失」) */
export const SESSION_ARCHIVE_CHANGED_EVENT = 'sx-session-archive-changed';
export interface SessionArchiveChange {
  readonly id: string;
  readonly archived: boolean;
}
/** 会话改名成功窗口事件(侧栏双击编辑→顶栏即时同名同步;detail={sessionId?,journalId,title}) */
export const SESSION_RENAMED_EVENT = 'sx-session-renamed';
export interface SessionRenamedDetail {
  /** 运行时会话 id(编辑器解析所得;与 Chat 当前 sessionId 比对命中时同步顶栏) */
  readonly sessionId?: string;
  readonly journalId: string;
  readonly title: string;
}
