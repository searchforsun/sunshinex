import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Connection } from '../../connection';
import type { ChatEntry } from '../../chat-reducer';
import { msg } from '../../i18n';
import { SESSION_RENAMED_EVENT } from '../../session-events';
import type { SessionRenamedDetail } from '../../session-events';

/** 会话标题内存缓存(键=会话 id):重挂载首帧即显已知名,不等回读往返 */
const titleCache = new Map<string, string>();
/** 测试面：跨用例缓存复位（App.test 每例全新夹具，模块级缓存会跨例泄漏——见过的名按会话缓存语义只属真实连续挂载） */
export function resetTitleCacheForTests(): void {
  titleCache.clear();
}

/** 会话标题子系统(D32 第六批批F-6 自 Chat.tsx 平移,行为零变化):daemon 旁车 meta 单源
 *  (挂载 GET 回读/模型总结一次/rename 乐观落盘)。编辑态与草稿返还宿主(顶栏消费)。 */
export function useChatTitle(deps: {
  /** 打开期已知的会话形态(sunx 直链 hint):首帧即定格,免等 title GET 竞态 */
  readonly kindHint?: string;
  readonly conn: Connection;
  readonly sessionId: string;
  readonly fixedTitle: string | undefined;
  readonly entries: ChatEntry[];
  readonly onRenamed?: () => void;
}): {
  titleEditing: boolean;
  setTitleEditing: Dispatch<SetStateAction<boolean>>;
  titleDraft: string;
  setTitleDraft: Dispatch<SetStateAction<string>>;
  commitTitle: () => void;
  displayTitle: string;
  /** 会话形态(title GET 随响应透出):'sunx' 菜单/欢迎语分支的数据通道 */
  kind: string | undefined;
  /** 改名回显通道(编辑 Sunx 双模式弹窗):弹窗自管 renameSession 落盘,本通道只做
   *  顶栏乐观上屏+标题缓存+侧栏联动——不再重发 rename(双发=daemon 双尾追同步行) */
  adoptTitle: (v: string) => void;
} {
  const { conn, sessionId, fixedTitle, entries, onRenamed, kindHint } = deps;
/** 会话标题(G14.16/G14.17 统一流):单源=daemon 旁车 meta——rename 落盘、挂载 GET 回读,
 *  顶栏/侧栏/TUI 一名三处;零历史兼容(旧 localStorage 键不读不迁,旧会话删档重测)。
 *  缺省回落首条用户消息摘要,再落「新会话」——不回落会话 id(顶栏不显 id 过渡态)。
 *  回读落定前显空(不先闪摘要再换名);见过的名按会话缓存,切回即直显。点击标题即改 */
const [title, setTitle] = useState<string | null>(() => titleCache.get(sessionId) ?? null);
/** 会话形态(title GET 随响应透出;sunx 菜单/欢迎语分支消费;增 kindHint+模块缓存:
 *  attach 应答/打开链 hint 即首帧定格,GET 到货再校准——避免「Sunx 会话先显示普通欢迎页」竞态) */
const kindCache = new Map<string, string>();
const [kind, setKind] = useState<string | undefined>(() => kindCache.get(sessionId) ?? kindHint);
const [titleLoaded, setTitleLoaded] = useState(() => titleCache.has(sessionId));
useEffect(() => {
  if (title !== null) titleCache.set(sessionId, title);
}, [sessionId, title]);
const [titleEditing, setTitleEditing] = useState(false);
const [titleDraft, setTitleDraft] = useState('');
  // 侧栏双击编辑改名成功:目标即本会话时顶栏即时同名(标题缓存随 title effect 写回)
  useEffect(() => {
    const onRenamed = (e: Event): void => {
      const d = (e as CustomEvent<SessionRenamedDetail>).detail;
      if (d !== undefined && d.sessionId !== undefined && d.sessionId === sessionId) setTitle(d.title);
    };
    window.addEventListener(SESSION_RENAMED_EVENT, onRenamed);
    return () => window.removeEventListener(SESSION_RENAMED_EVENT, onRenamed);
  }, [sessionId]);
// P11 T7:内核 user md 恒裸文(v3 直透)——剥 `> ` 前缀的防御分支退役(摘要即原文)
const firstUserText = entries.find((e) => e.kind === 'user')?.md ?? '';
const displayTitle = fixedTitle ?? title ?? (!titleLoaded ? '' : firstUserText !== '' ? firstUserText : msg('shell.session.untitled'));
/** onRenamed 同步镜像(applyTitle 闭包经 ref 读,免依赖数组抖动) */
const onRenamedRef = useRef(onRenamed);
onRenamedRef.current = onRenamed;
/** rename 单点(G14.16):乐观上屏 + 旁车落盘(静默降级——失败面下次挂载 GET 回读回真值) +
 *  侧栏刷新上抛 */
const applyTitle = useCallback(
  (v: string): Promise<void> => {
    setTitle(v);
    // 改名失败=顶栏回落 daemon 权威名(下次快照刷新),不静默改写本地
    const result = typeof conn.renameSession === 'function'
      ? conn.renameSession(sessionId, v).then(() => undefined, () => undefined)
      : Promise.resolve();
    onRenamedRef.current?.();
    return result;
  },
  [conn, sessionId],
);
/** 回显通道:落盘已由调用方完成(renameSession 在弹窗内),这里只上屏+联动 */
const adoptTitle = useCallback((v: string): void => {
  setTitle(v);
  onRenamedRef.current?.();
}, []);
/** 提交改名(依赖稳定:ChatTopbar memo 判等面——草稿打字帧 titleDraft/displayTitle 不变,
 *  该回调须保引用恒稳,否则顶栏 memo 每键失效) */
const commitTitle = useCallback((): void | Promise<void> => {
  const v = titleDraft.trim();
  if (v === '' || v === displayTitle) {
    setTitleEditing(false);
    return;
  }
  // 落盘在途保持弹窗（确认钮原地 loading）；落定即关（失败已静默回真值,同乐观流）
  return applyTitle(v).then(() => setTitleEditing(false));
}, [titleDraft, displayTitle, applyTitle]);
/** 挂载回读(一次):服务端有名→采用;GET 落定前 titleLoaded 门关着——总结调用不抢跑,
 *  改名标题恒压过模型总结(免 GET/总结竞争互覆)。GET 未知会话 404 静默(Chat 仅挂于 live 会话) */
useEffect(() => {
  if (typeof conn.getSessionTitle !== 'function') {
    setTitleLoaded(true);
    return;
  }
  let alive = true;
  conn.getSessionTitle(sessionId).then(
    ({ title: srv, kind: srvKind }) => {
      if (!alive) return;
      if (srv !== undefined && srv.trim() !== '') setTitle(srv);
      if (srvKind !== undefined) {
        setKind(srvKind);
        kindCache.set(sessionId, srvKind);
      }
      setTitleLoaded(true);
    },
    () => {
      if (alive) setTitleLoaded(true);
    },
  );
  return () => {
    alive = false;
  };
}, [conn, sessionId]);
/** 模型总结(一次,回读落定后):无自定义名且有首条消息时调用,结果走 applyTitle 落盘统一流;
 *  失败静默回落摘要。tried 门:503 降级/竞争下不反复重发 */
const summarizeTriedRef = useRef(false);
useEffect(() => {
  if (!titleLoaded || title !== null || firstUserText === '' || summarizeTriedRef.current) return;
  if (typeof conn.sessionTitle !== 'function') return;
  summarizeTriedRef.current = true;
  let alive = true;
  conn.sessionTitle(sessionId, firstUserText).then(
    ({ title: gen }) => {
      if (!alive || gen.trim() === '') return;
      applyTitle(gen.trim());
    },
    () => undefined,
  );
  return () => {
    alive = false;
  };
}, [conn, sessionId, firstUserText, title, titleLoaded, applyTitle]);
  return { titleEditing, setTitleEditing, titleDraft, setTitleDraft, commitTitle, displayTitle, kind, adoptTitle };
}
