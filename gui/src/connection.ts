import { SESSION_DELETED_EVENT, SESSION_ARCHIVED_EVENT, SESSION_ARCHIVE_CHANGED_EVENT } from './session-events';
import { getLanguage, msg } from './i18n';
import { createConnectionTransport, DEFAULT_BACKOFF_BASE_MS } from './connection-transport';
import type { ModelMenuChoice } from './model-menu';

export { toWsUrl } from './connection-transport';
export * from './connection-types';
import type {
  AgentFrontmatterInput,
  AgentsOpInput,
  AgentsView,
  BuiltinRole,
  ConfigChangedInfo,
  ConnectionOpts,
  ConnectionState,
  DirPickerResp,
  DiffResp,
  ExternalAgentInitializeResultView,
  ExternalAgentsOpInput,
  ExternalAgentProbeView,
  ExternalSessionOpBody,
  ExternalSessionView,
  FileResp,
  GuiAskAnswer,
  GuiPlanDecision,
  McpProbeResult,
  McpRow,
  McpRowInput,
  McpOpInput,
  PermissionOpInput,
  PluginRow,
  PromptDeleteBody,
  PromptPutBody,
  PromptsListView,
  PromptView,
  ProviderOpInput,
  ProviderModelTestResult,
  ConfigMirrorState,
  RemoteHost,
  RemoteHostInput,
  CacheClearResp,
  CacheStatusResp,
  ScheduleDraft,
  ScheduleJobView,
  ScheduleRecurrence,
  ScheduleRunView,
  SchedulesView,
  SessionRow,
  SessionTaskRow,
  SettingsView,
  GlobalRulesView,
  SkillsGroup,
  SkillResolveResp,
  SnapshotResponse,
  SunxGroupRow,
  SunxGroupPatch,
  SunxTemplatesView,
  TeamsOpInput,
  TeamsView,
  TreeResp,
  TreeSearchResp,
  VoiceModelOpInput,
  VoiceStreamChannel,
  WorkspaceRow,
} from './connection-types';
import type { RestorePlan, RewindResult, RewindTarget } from './connection-types';
import type { SessionEvent, SurfaceActionPayload, SurfaceCallResult } from '../../src/types';
import { VOICE_STREAM_PATH } from '../../src/serve/voice-stream-wire';


import type { ChannelBindingMsg, ChannelConfigMsg, ChannelHealthRowMsg, QuickCreateBeginMsg, QuickCreatePollMsg } from './connection-api';
import type { Connection } from './connection-api';
export type { Connection } from './connection-api';

export function createConnection(opts: ConnectionOpts): Connection {
  const { baseUrl, token, onEvent, onReset, onExpose, onSuperseded } = opts;
  /** 鉴权头(G10:token 空=免鉴权档,不发 authorization) */
  const authHeaders: Record<string, string> = token === '' || token === undefined ? {} : { authorization: `Bearer ${token}` };
  const { onApproval, onAsk, onPlanApproval, onResetSession } = opts;
  const onStateChange = opts.onStateChange;
  const backoffBaseMs = opts.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
  const base = baseUrl.replace(/\/+$/, '');

  /** Task 21 config-changed 订阅注册表：transport 可选回调单点 → 全部在册订阅者（退订=Set 摘除）。
   *  挂钩面最小化——帧分发（connection-transport）只多一个可选回调分支，主流程不动 */
  const configChangedSubs = new Set<(f: ConfigChangedInfo) => void>();
  /** 状态迁移订阅注册表（whenOpen 承载面）：onStateChange 单回调外旧行为不变,
   *  迁移帧并发派发全部在册订阅者 */
  const stateSubs = new Set<(s: ConnectionState) => void>();

  const transport = createConnectionTransport(base, token, backoffBaseMs, {
    onEvent,
    onApproval,
    onAsk,
    onPlanApproval,
    onReset,
    onResetSession,
    onExpose,
    onSuperseded,
    onSurfaceRpc: opts.onSurfaceRpc ?? (async (frame) => {
      let result: SurfaceCallResult;
      try {
        const mod = await import('./surfaces/rpc-bridge');
        result = await mod.handleGuiSurfaceRpc(frame);
      } catch (err) {
        result = { ok: false, error: { code: 'SURFACE_RPC_ERROR', message: err instanceof Error ? err.message : String(err) } };
      }
      try {
        await postJson<{ ok: boolean }>(`/session/${encodeURIComponent(frame.sessionId)}/surface-rpc/${encodeURIComponent(frame.requestId)}`, result);
      } catch {
        /* 回执失败由 daemon 超时收口 */
      }
    }),
    onStateChange: (s) => {
      onStateChange?.(s);
      for (const sub of stateSubs) sub(s);
    },
    onConfigChanged: (f) => {
      for (const sub of configChangedSubs) sub(f);
    },
  });

  const GET_RETRY_BACKOFF_MS = 120;
  /** GET 网络层瞬断重试单点（D124 根修）：环回 GET 在整机高载下被对端 RST/瞬拒
   *  （ECONNRESET/ECONNREFUSED/ETIMEDOUT/EPIPE——daemon keep-alive 竞窗与负载饱和两源,
   *  probe 实证全部 fetch failed 均此族）,幂等读一次重试即愈。仅 TypeError+可重试 cause 才重试;
   *  HTTP 非 2xx 不重试(业务语义面)。shortcut: 若根修 keep-alive 对齐后瞬断归零可摘 */
  async function fetchGet(path: string): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fetch(`${base}${path}`, { headers: authHeaders });
      } catch (err) {
        const code = (err as { cause?: { code?: string } })?.cause?.code ?? '';
        const retryable = err instanceof TypeError && ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN'].includes(code);
        if (attempt >= 1 || !retryable) throw err;
        await new Promise((r) => setTimeout(r, GET_RETRY_BACKOFF_MS));
      }
    }
  }

  async function getJson<T>(path: string): Promise<T> {
    const res = await fetchGet(path);
    if (!res.ok) throw new Error(`${path} -> ${res.status}`);
    return (await res.json()) as T;
  }

  /** GET 带 opError 应答（remoteDirpicker 专面,Task 12;T11 审查携带收敛）:GET 失败原走 getJson
   *  裸 status（`<path> -> 400`）丢服务端中文文案——「远程主机未连接...请先连接」类引导直达
   *  DirPicker 弹窗错误行,须读体透出 {error}。体缺/非 JSON/无 error 字段回落旧格式（opError 容错面） */
  async function getJsonOp<T>(path: string): Promise<T> {
    const res = await fetchGet(path);
    if (!res.ok) throw await opError(path, res);
    return (await res.json()) as T;
  }

  async function post(path: string, body?: unknown): Promise<void> {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { ...authHeaders, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  }

  /** PUT 恒带 JSON body（G8c 设置写面）；void 面不读应答体——服务端 200 {ok:true} 只作成功信号，
   *  不解析（空体 200 同过，也为服务端留改 204 的余地） */
  async function put(path: string, body: unknown): Promise<void> {
    const res = await fetch(`${base}${path}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  }

  /** 非 2xx → Error（op 族失败透出服务端 {error,hint}——GUI 行内错误条
   *  呈服务端真因,不再裸显 `<path> -> <status>` 连接层格式;hint 在场拼随原文引流）。体缺/
   *  非 JSON/无 error 字段 → 回落 `<path> -> <status>` 旧格式（非 op 形状应答容错面） */
  /** 审查页两区操作单点(stage/unstage/discard):失败读应答体 error 透出 */
  async function changesOp(id: string, op: 'stage' | 'unstage' | 'discard', paths?: string[]): Promise<void> {
    const p = `/session/${encodeURIComponent(id)}/changes/${op}`;
    const res = await fetch(`${base}${p}`, {
      method: 'POST', headers: { ...authHeaders, 'content-type': 'application/json' }, body: JSON.stringify(paths !== undefined ? { paths } : {}),
    });
    if (!res.ok) throw await opError(p, res);
  }

  async function opError(path: string, res: Response): Promise<Error> {
    let doc: unknown;
    try {
      doc = await res.json();
    } catch {
      return new Error(`${path} -> ${res.status}`); // 体不可解析(空体/HTML):回落旧格式
    }
    const err = typeof (doc as { error?: unknown })?.error === 'string' ? ((doc as { error: string }).error.trim()) : '';
    if (err === '') return new Error(`${path} -> ${res.status}`);
    const hint = typeof (doc as { hint?: unknown })?.hint === 'string' ? ((doc as { hint: string }).hint.trim()) : '';
    return new Error(hint !== '' ? `${err} — ${hint}` : err);
  }

  /** PUT op 族（设置 op 端点写面:providers/mcp/permissions/agents op;失败读应答体 error/hint
   *  组装透出,见 opError——普通 put 的裸 status 格式仅连接层兜底）。成功面与 put 同纪律:
   *  200 {ok:true} 只作成功信号不解析应答体 */
  async function putOp(path: string, body: unknown): Promise<void> {
    const res = await fetch(`${base}${path}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await opError(path, res);
  }

  /** PUT 带 JSON 应答+失败 opError（postJsonOp 的 PUT 对位；external-agents initialize 专面,
   *  安装即初始化）：失败面与 putOp 同律；成功面读体——initialize 应答
   *  {ok:true, id, preset, probe} 携初始化回执，其余 op 应答 {ok:true} 无读体价值仍走 putOp */
  async function putJsonOp<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await opError(path, res);
    return (await res.json()) as T;
  }

  /** POST 带 JSON 应答（G8c mcpProbe——联合应答 200 两态均正常落定，非 2xx 才是错误） */
  async function postJson<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} -> ${res.status}`);
    return (await res.json()) as T;
  }

  /** POST 带 JSON 应答+失败 opError（remote 主机面 Task 11）：与 putJson 同纪律——409 重名/
   *  400 形状·归一化连接失败的服务端中文 {error} 直达 GUI 错误条，不裸显 path->status */
  async function postJsonOp<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await opError(path, res);
    return (await res.json()) as T;
  }

  /** PUT 带 JSON 应答（scheduled-tasks Task 7:POST 同款形——schedule 更新回任务行）。
   *  失败读应答体 error/hint（终审 minor:与 op 族同纪律,服务端真因直达 GUI 错误条） */
  async function putJson<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await opError(path, res);
    return (await res.json()) as T;
  }

  /** PATCH 带 JSON 应答（群组规格：群改名/换群走 PATCH；失败同 putJson 透出 error/hint） */
  async function patchJson<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await opError(path, res);
    return (await res.json()) as T;
  }

  /** DELETE 无应答体（scheduled-tasks Task 7:schedule 删除,成功 200 {ok:true} 只作成功信号；
   *  失败同 putJson 走 opError 透出服务端 error/hint） */
  async function del(path: string): Promise<void> {
    const res = await fetch(`${base}${path}`, { method: 'DELETE', headers: authHeaders });
    if (!res.ok) throw await opError(path, res);
  }

  /** DELETE 恒带 JSON body（prompts 恢复默认面 Task 19:DELETE /prompts/<id> body {scope,root?}——
   *  daemon handlePromptsDelete readJson 读体定位覆盖档;失败同 putOp 走 opError 透出 404 缺档
   *  服务端 error;成功 200 {ok:true} 只作成功信号不解析应答体） */
  async function delOp(path: string, body: unknown): Promise<void> {
    const res = await fetch(`${base}${path}`, {
      method: 'DELETE',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await opError(path, res);
  }

  /** sessionSnapshot 单点：GET + 代次守卫下的基线抬高（慢到应答不污新连接的全量重放窗）。
   *  bumpSeq=false 供辅助拉取（批准后的 mode 轻同步等）——只读数据不动 seq 门（实测
   *  根修:批准回执落定→executor 同拍恢复→tool-result 帧在途;此刻辅助快照应答先行处理即把
   *  lastSeq 抬过在途帧序,帧落门内被当重放丢=交稿行永卡「正在提交」） */
  async function fetchSessionSnapshot(id: string, page?: { before?: number; limit?: number; tail?: number }, opts?: { bumpSeq?: boolean }): Promise<SnapshotResponse & { lastSeq: number }> {
    const gen = transport.generation();
    // tail 与 before 互斥(daemon 400):tail=尾窗条数(刻度一次加载轮——
    // reseed 取全量尾窗 2000=kernel 档面上限,免分页补历史致刻度/正文两段加载)
    const q = page === undefined
      ? ''
      : page.tail !== undefined
        ? `?tail=${page.tail}`
        : `?before=${page.before}&limit=${page.limit}`;
    const resp = await getJson<SnapshotResponse & { lastSeq: number }>(`/session/${encodeURIComponent(id)}/snapshot${q}`);
    if (opts?.bumpSeq !== false && gen === transport.generation() && resp.lastSeq > (transport.lastSeqBySession.get(id) ?? 0)) {
      // 水位=快照的 wire 水位 resp.lastSeq（daemon 对该会话已分配的最大事件帧 seq）:snapshotResponse
      // 同步读 kernel 状态与 lastSeqNum,≤ lastSeq 的帧效果已全在快照里故丢,> lastSeq 才投。
      // 注意 messages[].seq 是**内核条目序号**（每会话持久化序号）,与 wire seq 不同域——拿它抬门会在
      // daemon 重启后（wire seq 从 1 重计、内核 seq 续档很大）把首个 run 的低 seq 帧（model-start/
      // 思考等）当旧帧丢弃=运行中行落到工具思考行之后（恢复会话首条消息错序根因）。
      transport.lastSeqBySession.set(id, resp.lastSeq);
    }
    return resp;
  }



  return {
    workspaces(): Promise<WorkspaceRow[]> {
      return getJson<WorkspaceRow[]>('/workspaces');
    },
    sessionsOf(root: string): Promise<SessionRow[]> {
      return getJson<SessionRow[]>(`/sessions?root=${encodeURIComponent(root)}`);
    },
    recentSessions(): Promise<Array<SessionRow & { root: string; slug: string }>> {
      return getJson<Array<SessionRow & { root: string; slug: string }>>('/sessions/recent');
    },
    sessionModel(id: string) {
      return getJson('/session/' + encodeURIComponent(id) + '/model');
    },
    sessionTitle(id: string, text: string) {
      return postJson<{ ok: true; title: string }>('/session/' + encodeURIComponent(id) + '/title', { text });
    },
    async sessionSuggest(id: string, onDelta: (delta: string) => void, signal?: AbortSignal): Promise<{ text: string }> {
      const res = await fetch(`${base}/session/${encodeURIComponent(id)}/suggest`, {
        method: 'POST',
        headers: authHeaders,
        ...(signal !== undefined ? { signal } : {}),
      });
      if (!res.ok) throw new Error(`/session/${id}/suggest -> ${res.status}`);
      const body = res.body;
      if (body === null) throw new Error('suggest response has no body');
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let text = '';
      let finished = false;
      const handleLine = (line: string): void => {
        const trimmed = line.trim();
        if (trimmed === '') return;
        let msg: { delta?: unknown; done?: unknown; text?: unknown; error?: unknown };
        try {
          msg = JSON.parse(trimmed) as typeof msg;
        } catch {
          return;
        }
        if (typeof msg.delta === 'string' && msg.delta !== '') {
          text += msg.delta;
          onDelta(msg.delta);
        }
        if (typeof msg.error === 'string') throw new Error(msg.error);
        if (msg.done === true) {
          if (typeof msg.text === 'string') text = msg.text;
          finished = true;
        }
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl = buf.indexOf('\n');
          while (nl >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            handleLine(line);
            nl = buf.indexOf('\n');
          }
          if (finished) {
            await reader.cancel().catch(() => undefined);
            break;
          }
        }
        buf += decoder.decode();
        if (!finished && buf.trim() !== '') handleLine(buf);
      } catch (err) {
        await reader.cancel().catch(() => undefined);
        throw err;
      } finally {
        try {
          reader.releaseLock();
        } catch {
          /* stream already released */
        }
      }
      return { text };
    },
    btw(id: string, question: string) {
      return postJson<{ reply: string; sessionId: string }>('/session/' + encodeURIComponent(id) + '/btw', { question });
    },
    renameSession(id: string, title: string) {
      return postJson<{ ok: true; title: string }>('/session/' + encodeURIComponent(id) + '/rename', { title });
    },
    getSessionTitle(id: string) {
      return getJson<{ title?: string }>('/session/' + encodeURIComponent(id) + '/title/get');
    },
    // sunx P2 Task 7 品性读写面:读=GET 当前全文+rev(CharterDialog 预填);写=POST 全文替换回新 rev
    sessionCharter(id: string) {
      return getJson<{ text: string | null; charterRev: number }>('/session/' + encodeURIComponent(id) + '/charter');
    },
    editCharter(id: string, text: string) {
      return postJson<{ ok: true; charterRev: number }>('/session/' + encodeURIComponent(id) + '/charter', { text });
    },
    // remote=远程工作区注册（T7,spec §3）：{hostId,path} 直发——daemon 校验档案/enabled/远端
    // 路径（stat 门）后落 workspace.json root=`ssh://` URI；注册面（path/remote 分支）**不收
    // name**（daemon 侧 name 仅「按名建目录」分支消费,公共项目组件 Task B1 核证）——显示名别名
    // 由下方 renameWorkspace 补链
    createWorkspace(body: { name?: string; path?: string; remote?: { hostId: string; path: string } }) {
      return postJson<{ ok: true; root: string; slug: string }>('/workspace/create', body);
    },
    /** 工作区显示名别名（项目显示名别名面,POST /workspaces/rename {slug,name}）：
     *  trim/60 码元限长/控制符由服务端 400 中文兜底;空串=清除别名;成功经 daemon afterRename
     *  广播 config-changed('workspaces') 全局帧（侧栏重拉） */
    renameWorkspace(slug: string, name: string) {
      return postJson<{ ok: true }>('/workspaces/rename', { slug, name });
    },
    /** 移除工作区:slug 入隐藏档——仅摘出侧栏,数据保留;重新 create 即原地加回。
     *  「移除项目弹窗二选」:deleteSessions=true 连带清会话档(可重加但
     *  会话数据已清),缺省=仅移除 */
    async hideWorkspace(slug: string, deleteSessions?: boolean) {
      await postJson<{ ok: true }>('/workspace/hide', { slug, ...(deleteSessions === true ? { deleteSessions: true } : {}) });
    },
    /** 项目引用面(「删除项目弹窗提示相关的 sunx 和通道名称,否则阻断」):
     *  sessions=count+items(标题+更新时刻),channels=配置指向该 root 的通道名 */
    async workspaceRefs(slug: string): Promise<{ sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> }; channels: Array<{ name: string; platform: string }> }> {
      return getJson<{ sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> }; channels: Array<{ name: string; platform: string }> }>(`/workspace/refs?slug=${encodeURIComponent(slug)}`);
    },
    /** 项目注销(「项目删除=删除下拉选项;承载[会话/通道]先清否则 409」):
     *  409{error} 经 opError 透服务端中文(重按=重查) */
    async deleteWorkspace(slug: string): Promise<{ ok: true }> {
      await postJson<{ ok: true }>('/workspace/delete', { slug });
      return { ok: true };
    },
    locateWorkspace(body: { token: string; roots?: string[] }) {
      return postJson<{ path: string | null }>('/workspace/locate', body);
    },
    async setSessionModel(id: string, model?: string): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/model', { model });
    },
    async setSessionTier(id: string, tier?: 'small' | 'medium' | 'large'): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/tier', { tier });
    },
    async setSessionEffort(id: string, effort?: string): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/effort', { effort });
    },
    async setSessionMode(id: string, mode: 'read-only' | 'acceptEdits' | 'full-access' | 'plan', confirm?: boolean): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/mode', { mode, ...(confirm === true ? { confirm: true } : {}) });
    },
    async cancelSteer(id: string, seq: number): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/steer/cancel', { seq });
    },
    async moveSteer(id: string, from: number, to: number): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/steer/move', { from, to });
    },
    async frontSteer(id: string, seq: number): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/steer/front', { seq });
    },
    async editSteer(id: string, seq: number, text: string, images?: string[]): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/steer/edit', { seq, text, ...(images !== undefined ? { images } : {}) });
    },
    async rewindSession(id: string, target: RewindTarget, restoreFiles?: boolean): Promise<RewindResult> {
      const res = await fetch(`${base}/session/${encodeURIComponent(id)}/rewind`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ ...target, ...(restoreFiles === true ? { restoreFiles: true } : {}) }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `/session/${id}/rewind -> ${res.status}`);
      }
      return (await res.json()) as RewindResult;
    },
    restorePlan(id: string, target: RewindTarget): Promise<RestorePlan> {
      const q = 'turn' in target ? `turn=${target.turn}` : `userFromEnd=${target.userFromEnd}`;
      return getJson(`/session/${encodeURIComponent(id)}/restore-plan?${q}`);
    },
    async forkSession(id: string, turn: number, side?: boolean): Promise<{ sessionId: string }> {
      const res = await fetch(`${base}/session/${encodeURIComponent(id)}/fork`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ turn, ...(side === true ? { side: true } : {}) }),
      });
      if (!res.ok) throw new Error(`/session/${id}/fork -> ${res.status}`);
      return (await res.json()) as { sessionId: string };
    },
    async sessionAnchors(id: string) {
      const r = await getJson<{ anchors: Array<{ turn: number; text: string }> }>('/session/' + encodeURIComponent(id) + '/anchors');
      return r.anchors;
    },
    async removeMemory(root: string, slugs: string[]) {
      const res = await fetch(`${base}/memory/rm`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ root, slugs }),
      });
      if (!res.ok) throw new Error(`/memory/rm -> ${res.status}`);
      return (await res.json()) as { removed: string[]; failed: Array<{ slug: string; error: string }> };
    },
    async runCommand(id: string, line: string): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/command', { line });
    },
    sessionSides(id: string) {
      return getJson(`/session/${encodeURIComponent(id)}/sides`);
    },
    commands() {
      return getJson('/commands');
    },
    sessionChanges(id: string) {
      return getJson(`/session/${encodeURIComponent(id)}/changes`);
    },
    gitStatus(id: string) {
      return getJson(`/session/${encodeURIComponent(id)}/git-status`);
    },
    gitBranches(root: string) {
      return getJson(`/git/branches?root=${encodeURIComponent(root)}`);
    },
    async gitBranchCreate(root: string, branch: string) {
      await post('/git/branch-create', { root, branch });
    },
    async gitFetchRemote(root: string) {
      // 错误面读响应体(「拉取500」:通用 postJson 只抛 '->status',用户看不到
      // 原因)——daemon 回 {error,code} 时透出可读消息,网络/凭据失败照常抛
      const res = await fetch(`${base}/git/fetch`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ root }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error !== undefined && body.error !== '' ? body.error : `${msg('app.conn.fetchFailed')} (${res.status})`);
      }
      return (await res.json()) as { fetched: string[]; warning?: string };
    },
    /** 切换代价面:numstat 汇总+未提交改动数;missing=目标分支不存在(新建面) */
    branchDiffStat(root: string, branch: string): Promise<{ files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean }> {
      return getJson(`/git/branch-diff?root=${encodeURIComponent(root)}&branch=${encodeURIComponent(branch)}`);
    },
    workspaceFiles(root: string) {
      return getJson(`/workspace/files?root=${encodeURIComponent(root)}`);
    },
    fetchWebMeta(url: string) {
      return getJson<{ title: string; icon: string }>(`/web/meta?url=${encodeURIComponent(url)}`);
    },
    async gitCheckout(root: string, branch: string, create?: boolean) {
      const res = await fetch(`${base}/git/checkout`, {
        method: 'POST', headers: { ...authHeaders, 'content-type': 'application/json' }, body: JSON.stringify({ root, branch, ...(create === true ? { create: true } : {}) }),
      });
      if (res.ok) return;
      const err = await opError('/git/checkout', res);
      throw res.status === 409 ? Object.assign(err, { code: 'DIRTY_TREE' }) : err;
    },
    async gitCommitCheckout(root: string, branch: string, create?: boolean, message?: string) {
      const res = await fetch(`${base}/git/commit-checkout`, {
        method: 'POST', headers: { ...authHeaders, 'content-type': 'application/json' }, body: JSON.stringify({ root, branch, ...(create === true ? { create: true } : {}), ...(typeof message === 'string' && message.trim() !== '' ? { message: message.trim() } : {}) }),
      });
      if (!res.ok) throw await opError('/git/commit-checkout', res);
    },
    guiState(id: string) {
      return getJson<{ state: unknown }>(`/session/${encodeURIComponent(id)}/gui-state`);
    },
    async saveGuiState(id: string, state: object) {
      await put(`/session/${encodeURIComponent(id)}/gui-state`, { state });
    },
    appGuiState() {
      return getJson<{ state: unknown }>('/app/gui-state');
    },
    async saveAppGuiState(state: object) {
      await put('/app/gui-state', { state });
    },
    appPins() {
      return getJson('/app/pins');
    },
    async saveAppPins(pins) {
      await put('/app/pins', { pins });
    },
    appSeen() {
      return getJson('/app/seen');
    },
    async saveAppSeen(seen) {
      await put('/app/seen', { seen });
    },
    /** 外部打开应用族(顶栏「打开」分体钮):安装态探测 + 以指定应用打开路径 */
    editorsList() {
      return getJson('/app/editors');
    },
    editorIcon(id: string) {
      return getJson(`/app/editors/icon/${encodeURIComponent(id)}`);
    },
    async openInEditor(path: string, id: string, root?: string) {
      await post('/app/open', { path, id, ...(root !== undefined ? { root } : {}) });
    },
    sessionChangeContent(id: string, path: string, area?: 'staged' | 'unstaged') {
      return getJson(`/session/${encodeURIComponent(id)}/changes/content?path=${encodeURIComponent(path)}${area !== undefined ? `&area=${area}` : ''}`);
    },
    async stageChanges(id: string, paths?: string[]) {
      await changesOp(id, 'stage', paths);
    },
    async unstageChanges(id: string, paths?: string[]) {
      await changesOp(id, 'unstage', paths);
    },
    async discardUnstaged(id: string, paths?: string[]) {
      await changesOp(id, 'discard', paths);
    },
    async commitChanges(id: string, message: string, stagedOnly?: boolean) {
      // 失败读应答体 error 透出(push 400 裸显——服务端 git 真因直达审查页)
      const res = await fetch(`${base}/session/${encodeURIComponent(id)}/changes/commit`, {
        method: 'POST', headers: { ...authHeaders, 'content-type': 'application/json' }, body: JSON.stringify({ message, ...(stagedOnly === true ? { staged: true } : {}) }),
      });
      if (!res.ok) throw await opError(`/session/${encodeURIComponent(id)}/changes/commit`, res);
    },
    async pushChanges(id: string) {
      const res = await fetch(`${base}/session/${encodeURIComponent(id)}/changes/push`, {
        method: 'POST', headers: { ...authHeaders, 'content-type': 'application/json' }, body: '{}',
      });
      if (!res.ok) throw await opError(`/session/${encodeURIComponent(id)}/changes/push`, res);
    },
    async restoreChange(id: string, path: string) {
      await post('/session/' + encodeURIComponent(id) + '/changes/restore', { path });
    },
    turnDiff(id: string, run: number, path: string) {
      return getJson(`/session/${encodeURIComponent(id)}/turn-diff?run=${run}&path=${encodeURIComponent(path)}`);
    },
    async turnRestore(id: string, run: number, paths: string[]) {
      return postJson(`/session/${encodeURIComponent(id)}/turn-restore`, { run, paths });
    },
    sessionContext(id: string) {
      return getJson('/session/' + encodeURIComponent(id) + '/context');
    },
    shadowEvents(id: string) {
      return getJson<{ events: SessionEvent[]; cut: number }>('/session/' + encodeURIComponent(id) + '/shadow-events');
    },
    browserKey(id: string) {
      return getJson<{ key: string }>('/session/' + encodeURIComponent(id) + '/browser-key').then((r) => r.key);
    },
    sessionTasks(id: string) {
      // exec + 后台 spawn(subagent);teammate 走队卡专面——见接口注
      return getJson<SessionTaskRow[]>(
        '/session/' + encodeURIComponent(id) + '/tasks',
      ).then((rows) => rows.filter((r) => r.kind === 'exec' || r.kind === 'subagent'));
    },
    async taskStop(id: string, taskId: string): Promise<void> {
      await post('/session/' + encodeURIComponent(id) + '/tasks/stop', { id: taskId });
    },
    memoryList(root: string) {
      return getJson('/memory?root=' + encodeURIComponent(root));
    },
    dirpicker(path?: string): Promise<DirPickerResp> {
      return getJson<DirPickerResp>(path === undefined ? '/dirpicker' : `/dirpicker?path=${encodeURIComponent(path)}`);
    },
    async newSession(root: string, mode?: 'acceptEdits' | 'full-access', worktree?: boolean, branch?: string, opts?: { kind?: 'sunx'; name?: string; charter?: string; groupId?: string }): Promise<{ sessionId: string; worktree?: { name: string; path: string; branch: string } }> {
      const res = await fetch(`${base}/session/new`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        // 缺省字段省发（mode/worktree/branch 既有纪律延续）：opts 缺席时 body 与今日逐字节相同（向后兼容锚）；
        // charter 原样透传不 trim（用户自撰物料逐字进冻结层）,name trim 后透传
        body: JSON.stringify({
          root,
          ...(mode !== undefined ? { mode } : {}),
          ...(worktree === true ? { worktree: true } : {}),
          ...(typeof branch === 'string' && branch.trim() !== '' ? { branch: branch.trim() } : {}),
          ...(opts?.kind !== undefined ? { kind: opts.kind } : {}),
          ...(opts?.name !== undefined && opts.name.trim() !== '' ? { name: opts.name.trim() } : {}),
          ...(opts?.charter !== undefined && opts.charter.trim() !== '' ? { charter: opts.charter } : {}),
          ...(opts?.groupId !== undefined && opts.groupId.trim() !== '' ? { groupId: opts.groupId.trim() } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
        throw Object.assign(new Error(body?.error ?? `/session/new -> ${res.status}`), body?.code !== undefined ? { code: body.code } : {});
      }
      return (await res.json()) as { sessionId: string; worktree?: { name: string; path: string; branch: string } };
    },
    async attach(sessionId: string, journalId: string): Promise<{ sessionId: string; root: string; kind?: string }> {
      return postJson<{ sessionId: string; root: string; kind?: string }>(`/session/${encodeURIComponent(sessionId)}/attach`, { journalId });
    },
    async attachSunx(journalId: string): Promise<{ sessionId: string; root: string; kind?: string }> {
      return postJson<{ sessionId: string; root: string; kind?: string }>(`/sunx/attach`, { journalId });
    },
    async attachById(journalId: string): Promise<{ sessionId: string; root: string; kind?: string }> {
      return postJson<{ sessionId: string; root: string; kind?: string }>(`/sessions/attach-by-id`, { journalId });
    },
    sunxSessions() {
      return getJson<SessionRow[]>('/sunx/sessions');
    },
    async sunxGroups() {
      const r = await getJson<{ groups: SunxGroupRow[] }>('/sunx/groups');
      return r.groups;
    },
    createSunxGroup(name: string) {
      return postJson<{ ok: true; group: SunxGroupRow }>('/sunx/groups', { name });
    },
    renameSunxGroup(id: string, name: string) {
      return patchJson<{ ok: true; group: SunxGroupRow }>(`/sunx/groups/${encodeURIComponent(id)}`, { name });
    },
    updateSunxGroup(id: string, patch: SunxGroupPatch) {
      return patchJson<{ ok: true; group: SunxGroupRow }>(`/sunx/groups/${encodeURIComponent(id)}`, patch);
    },
    async deleteSunxGroup(id: string): Promise<{ ok: true }> {
      await del(`/sunx/groups/${encodeURIComponent(id)}`);
      return { ok: true };
    },
    sunxGroupDetail(id: string) {
      return getJson<import('./connection-types').SunxGroupDetail>(`/sunx/groups/${encodeURIComponent(id)}`);
    },
    sunxGroupMessages(id: string, opts?: { after?: number; before?: number; limit?: number }) {
      const qs = new URLSearchParams();
      if (opts?.after !== undefined) qs.set('after', String(opts.after));
      if (opts?.before !== undefined) qs.set('before', String(opts.before));
      if (opts?.limit !== undefined) qs.set('limit', String(opts.limit));
      const suffix = qs.toString() === '' ? '' : `?${qs.toString()}`;
      return getJson<import('./connection-types').SunxGroupMessagesResp>(`/sunx/groups/${encodeURIComponent(id)}/messages${suffix}`);
    },
    sunxGroupSearch(id: string, q: string, limit?: number) {
      const qs = new URLSearchParams({ q });
      if (limit !== undefined) qs.set('limit', String(limit));
      return getJson<{ results: import('./connection-types').SunxGroupSearchHit[] }>(`/sunx/groups/${encodeURIComponent(id)}/search?${qs.toString()}`);
    },
    sunxGroupSend(id: string, body: import('./connection-types').SunxGroupSendBody) {
      return postJson<import('./connection-types').SunxGroupSendResp>(`/sunx/groups/${encodeURIComponent(id)}/send`, body);
    },
    setSessionGroup(id: string, groupId: string) {
      return patchJson<{ ok: true; groupId: string }>(`/session/${encodeURIComponent(id)}/group`, { groupId });
    },
    // 定时任务面（scheduled-tasks Task 7）：路径/形状与 brief 逐字对齐；id 恒 encodeURIComponent
    schedules() {
      return getJson<SchedulesView>('/schedules');
    },
    createSchedule(body: ScheduleDraft) {
      return postJson<ScheduleJobView>('/schedules', body);
    },
    updateSchedule(id: string, body: ScheduleDraft) {
      return putJson<ScheduleJobView>(`/schedules/${encodeURIComponent(id)}`, body);
    },
    async deleteSchedule(id: string): Promise<{ ok: true }> {
      await del(`/schedules/${encodeURIComponent(id)}`);
      return { ok: true };
    },
    runScheduleNow(id: string) {
      return postJson<{ ok: true; runId: string }>(`/schedules/${encodeURIComponent(id)}/run`, {});
    },
    setScheduleEnabled(id: string, enabled: boolean) {
      return postJson<ScheduleJobView>(`/schedules/${encodeURIComponent(id)}/enabled`, { enabled });
    },
    scheduleRuns(id: string, limit?: number) {
      return getJson<{ runs: ScheduleRunView[] }>(
        `/schedules/${encodeURIComponent(id)}/runs${limit !== undefined ? `?limit=${limit}` : ''}`,
      );
    },
    previewSchedule(body: { recurrence: ScheduleRecurrence; startAt: number; until?: number }) {
      return postJson<{ next: number[] }>('/schedules/preview', body);
    },
    // ---- 通道面（channels Task 11）：路径/应答形状与 channels Task 9 serve 实装逐字对齐 ----
    channelsView() {
      return getJson<{ channels: ChannelHealthRowMsg[] }>('/channels');
    },
    // GET /settings/channels（channels Task 12 修复波补缺）：配置读面——serve
    // handleChannelsGet 应答 {channels,warnings} 逐字对齐；ChannelsPane 草稿回填数据源
    settingsChannels() {
      return getJson<{ channels: ChannelConfigMsg[]; warnings: string[] }>('/settings/channels');
    },
    putChannels(channels: ChannelConfigMsg[]) {
      // putJson（失败 opError 透出 error/hint——400 校验回显/409 注释档·畸形 引流 raw 编辑面）
      return putJson<{ ok: true; warnings: string[] }>('/settings/channels', { channels });
    },
    testChannel(id: string) {
      return postJson<{ ok: boolean; botId?: string; error?: string; code?: string }>(`/channels/${encodeURIComponent(id)}/test`, {});
    },
    channelPermissions(id: string) {
      // 权限自检（「创建通道时主动检测缺少哪些权限,给弹窗说明」）
      return getJson<{ ok: boolean; rows: Array<{ scope: string; label: string; required: boolean; granted: boolean | null; fallback: string }>; error?: string }>(
        `/channels/${encodeURIComponent(id)}/permissions`,
      );
    },
    quickCreateBegin() {
      // 快速创建①begin(「扫码创建应用,默认快速创建」):daemon 无状态中继
      return postJson<QuickCreateBeginMsg>('/channels/quick-create/begin', {});
    },
    quickCreatePoll(deviceCode: string) {
      // 快速创建③poll:一次轮询五态(success 携协议回传凭证)
      return postJson<QuickCreatePollMsg>('/channels/quick-create/poll', { deviceCode });
    },
    channelBindings() {
      return getJson<{ bindings: ChannelBindingMsg[] }>('/channels/bindings');
    },
    async putChannelBinding(key: string, patch: { rootOverride?: string | null }): Promise<{ ok: true }> {
      // key=`channelId:chatId` 绑定键（chatId 可含 ':'）——patch 原样作 body（null=清除/缺席=
      // 清除、非空串=设置，全量定态；404 unknown binding/400 空串经 opError 透出）
      await putJson<{ ok: true }>(`/channels/bindings/${encodeURIComponent(key)}`, patch);
      return { ok: true };
    },
    async models(): Promise<{ choices: Array<{ id: string; model: string; displayName?: string }> }> {
      // GET /models(daemon ModelSwitcher choices;单模型装配=空列):通道弹窗缺省档数据源
      return getJson<{ choices: Array<{ id: string; model: string; displayName?: string }> }>('/models');
    },
    async deleteChannelBinding(key: string): Promise<{ ok: true }> {
      // key=`channelId:chatId` 绑定键（chatId 可含 ':'）——deleteSchedule 同款 del+组装 ok
      // （200 {ok:true} 只作成功信号；404 unknown binding 经 opError 透出）
      await del(`/channels/bindings/${encodeURIComponent(key)}`);
      return { ok: true };
    },
    async deleteChannel(id: string): Promise<{ ok: true; removedSessionIds?: string[] }> {
      // DELETE /channels/:id(「真正的删除各种配置和目录」):条目移除+解绑+
      // 聊天域目录真删(404 unknown channel 经 opError 透出)。**应答体必须解析**（
      // 用户报障「删除通道后停在死对话回不到欢迎页」根修）:daemon 返 {removedDomains,
      // removedSessionIds},GUI 据后者派 SESSION_DELETED_EVENT 卸载页签池/正开会话回欢迎页
      const res = await fetch(`${base}/channels/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders });
      if (!res.ok) throw await opError(`/channels/${id}`, res);
      const body = (await res.json().catch(() => ({}))) as { removedSessionIds?: unknown };
      const removed = Array.isArray(body.removedSessionIds)
        ? body.removedSessionIds.filter((x): x is string => typeof x === 'string')
        : undefined;
      return { ok: true, ...(removed !== undefined ? { removedSessionIds: removed } : {}) };
    },
    channelSessions() {
      // 裸 SessionRow[]（sunxSessions 同款消费形，无信封）
      return getJson<SessionRow[]>('/channels/sessions');
    },
    // ---- 远程主机面（remote-workspace-ssh Task 11，spec §4/§9）：路径/应答形状与 serve
    // remote/handlers.ts 逐字对齐；id 恒 encodeURIComponent；schedules/channels 封装形态同款 ----
    async remoteHosts(): Promise<RemoteHost[]> {
      // T10 审查裁定契约：应答信封 {hosts:[...]}——解包 body.hosts（行形=布尔位投影，凭据明文不出户）
      const r = await getJson<{ hosts: RemoteHost[] }>('/remote/hosts');
      return r.hosts;
    },
    // 远程配置镜像新鲜度状态（D135⑥ staleness 上屏）：会话信息卡徽标数据源——daemon 末次
    // 拉取记账投影直读（unpulled/ok/incomplete/unavailable 四态,徽标只出后两态）
    configMirrorState(root: string): Promise<ConfigMirrorState> {
      return getJson<ConfigMirrorState>(`/config-mirror-state?root=${encodeURIComponent(root)}`);
    },
    remoteHostCreate(input: RemoteHostInput) {
      // 全量写面：重名 409/形状 400 经 postJsonOp→opError 透出服务端中文文案；成功回投影行（凭据不回显）
      return postJsonOp<{ ok: true; host: RemoteHost }>('/remote/hosts', input);
    },
    remoteHostUpdate(id: string, patch: Partial<RemoteHostInput>) {
      // 部分更新（缺省字段不动；凭据显式空串=清除语义）——patchJson 失败 opError 同纪律
      return patchJson<{ ok: true; host: RemoteHost }>(`/remote/hosts/${encodeURIComponent(id)}`, patch);
    },
    async remoteHostDelete(id: string): Promise<{ ok: true }> {
      // 带引用工作区 409(「删除主机弹窗列关联项目名,否则阻断」):refs 名单
      // 随错误对象附着(err.refs=项目名数组,设置面删除弹窗逐行渲染);未知 id 404 经 opError 透出
      const res = await fetch(`${base}/remote/hosts/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders });
      if (!res.ok) {
        const clone = res.clone(); // opError 会消费 res 体——refs 解析走克隆流(clone 须在消费前)
        const err = await opError(`/remote/hosts/${id}`, res);
        let doc: unknown = null;
        try { doc = await clone.json(); } catch { /* 不可解析:无 refs */ }
        const refs = (doc as { refs?: unknown })?.refs;
        if (Array.isArray(refs) && refs.every((r) => typeof r === 'string')) {
          (err as Error & { refs?: string[] }).refs = refs;
        }
        throw err;
      }
      return { ok: true };
    },
    remoteHostTest(id: string) {
      // 连接测试（已 ready 只探状态不拆线）：失败 400 {ok:false,error} 归一化中文经 postJsonOp 透出
      return postJsonOp<{ ok: true; state: 'ready' }>(`/remote/hosts/${encodeURIComponent(id)}/test`, {});
    },
    remoteDirpicker(host: string, path?: string): Promise<DirPickerResp> {
      // 远程目录浏览（T12 弹窗数据源）：应答 {path,parent,dirs} 与本地 dirpicker 同形；
      // host 必带（服务端 400 守卫），path 缺省省参（服务端 '/'，远端根）。
      // 失败走 getJsonOp→opError 透服务端中文（T11 审查携带:裸 status 丢「远程主机未连接...」
      // 引导文案,T12 弹窗错误行要原样示出）
      const q = new URLSearchParams({ host });
      if (path !== undefined) q.set('path', path);
      return getJsonOp<DirPickerResp>(`/remote/dirpicker?${q.toString()}`);
    },
    sessionSubmit(id: string, goal: string, images?: string[], surfaceAction?: SurfaceActionPayload): Promise<{ compacting?: boolean }> {
      return postJson<{ compacting?: boolean }>(`/session/${encodeURIComponent(id)}/submit`, { goal, ...(images !== undefined && images.length > 0 ? { images } : {}), ...(surfaceAction !== undefined ? { surfaceAction } : {}) });
    },
    sessionSteer(id: string, text: string, images?: string[], surfaceAction?: SurfaceActionPayload): Promise<void> {
      return post(`/session/${encodeURIComponent(id)}/steer`, { text, ...(images !== undefined && images.length > 0 ? { images } : {}), ...(surfaceAction !== undefined ? { surfaceAction } : {}) });
    },
    surfaceRpcReceipt(id: string, requestId: string, result: SurfaceCallResult): Promise<void> {
      return postJson<{ ok: boolean }>(`/session/${encodeURIComponent(id)}/surface-rpc/${encodeURIComponent(requestId)}`, result).then(() => undefined);
    },
    callSurfaceAgentFunction(
      id: string,
      input: { requestId: string; surfaceId: string; callFunction: { '@call': string; catalogId: string; args: Record<string, unknown> }; userActivated?: boolean },
    ): Promise<SurfaceCallResult> {
      return postJson<SurfaceCallResult>(`/session/${encodeURIComponent(id)}/surface-agent-call`, input);
    },
    mcpSandboxConfig(): Promise<{ origin: string }> {
      return getJson<{ origin: string }>('/mcp-ui/sandbox');
    },
    mcpUi(id: string, server: string, uri: string): Promise<import('./connection-types').McpUiPayload> {
      const q = new URLSearchParams({ server, uri });
      return getJson<import('./connection-types').McpUiPayload>(`/session/${encodeURIComponent(id)}/mcp-ui?${q.toString()}`);
    },
    mcpUiToolCall(id: string, server: string, tool: string, args: Record<string, unknown>): Promise<import('./connection-types').McpUiToolCallResponse> {
      return postJson<import('./connection-types').McpUiToolCallResponse>(`/session/${encodeURIComponent(id)}/mcp-ui/tool-call`, { server, tool, args });
    },
    sessionInterrupt(id: string): Promise<void> {
      return post(`/session/${encodeURIComponent(id)}/interrupt`);
    },
    sessionGoalAction(id: string, action: 'pause' | 'stop' | 'resume' | 'adjust', text?: string): Promise<{ ok: boolean }> {
      return postJson<{ ok: boolean }>(`/session/${encodeURIComponent(id)}/goal`, { action, ...(text !== undefined ? { text } : {}) });
    },
    queuePause(id: string): Promise<void> {
      return post(`/session/${encodeURIComponent(id)}/queue/pause`, {});
    },
    queueResume(id: string): Promise<void> {
      return post(`/session/${encodeURIComponent(id)}/queue/resume`, {});
    },
    sessionSnapshot(id: string, page?: { before?: number; limit?: number }, opts?: { bumpSeq?: boolean }): Promise<SnapshotResponse & { lastSeq: number }> {
      return fetchSessionSnapshot(id, page, opts);
    },
    fetchObservation(id: string, seq: number) {
      return getJson<{ seq: number; text?: string; full?: string }>(`/session/${encodeURIComponent(id)}/entry/${seq}/observation`);
    },
    replyApproval(pid: string, decision: string): Promise<void> {
      return post(`/approval/${encodeURIComponent(pid)}`, { decision });
    },
    replyAsk(pid: string, answer: GuiAskAnswer): Promise<void> {
      return post(`/ask/${encodeURIComponent(pid)}/reply`, { answer });
    },
    replyPlanApproval(pid: string, decision: GuiPlanDecision): Promise<void> {
      return post(`/plan-approval/${encodeURIComponent(pid)}`, decision);
    },
    boardStop(sessionId: string, taskId: string): Promise<void> {
      return post(`/session/${encodeURIComponent(sessionId)}/board/stop`, { taskId });
    },
    readFile(sessionId: string, filePath: string): Promise<FileResp> {
      return getJson<FileResp>(`/session/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(filePath)}`);
    },
    artifacts(sessionId: string) {
      return getJson(`/session/${encodeURIComponent(sessionId)}/artifacts`);
    },
    recentArtifacts(limit?: number): Promise<{ items: import('./artifacts').RecentArtifactRow[] }> {
      const q = limit === undefined ? '' : `?limit=${encodeURIComponent(String(limit))}`;
      return getJson(`/artifacts/recent${q}`);
    },
    sessionPlans(sessionId: string): Promise<{ plans: Array<{ name: string; path: string; mtime: number }> }> {
      return getJson(`/session/${encodeURIComponent(sessionId)}/plans`);
    },
    fetchDiff(sessionId: string, callId: string, path?: string): Promise<DiffResp> {
      // path 随参(G14.4):callId 未中(重放会话)时 daemon 按 journal snapshots 行回退真 pre-image
      const p = path !== undefined && path !== '' ? `&path=${encodeURIComponent(path)}` : '';
      return getJson<DiffResp>(`/session/${encodeURIComponent(sessionId)}/diff?callId=${encodeURIComponent(callId)}${p}`);
    },
    deleteSession(id: string): Promise<void> {
      // 删除成功广播(id=运行时 id 或 journalId,daemon 双寻址):浏览器页签池据此卸载该会话的常驻 webview
      return post(`/session/${encodeURIComponent(id)}/delete`).then(() => {
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SESSION_DELETED_EVENT, { detail: id }));
      });
    },
    archiveSession(id: string, archived: boolean): Promise<void> {
      // 归档成功广播(仅真归档;撤销不发):App 据此把正开着的该会话主对话送回欢迎页
      return postJson(`/session/${encodeURIComponent(id)}/archive`, { archived }).then(() => {
        if (typeof window === 'undefined') return;
        window.dispatchEvent(new CustomEvent(SESSION_ARCHIVE_CHANGED_EVENT, { detail: { id, archived } }));
        if (archived) window.dispatchEvent(new CustomEvent(SESSION_ARCHIVED_EVENT, { detail: id }));
      });
    },
    archivedSessions() {
      return getJson('/sessions/archived');
    },
    cacheStatus(): Promise<CacheStatusResp> {
      return getJson<CacheStatusResp>('/cache');
    },
    clearCache(categories?: string[]): Promise<CacheClearResp> {
      // categories 缺省=daemon safe 全档;http-cache 归壳侧(clearHttpCache 桥),不经本端点
      return postJson<CacheClearResp>('/cache/clear', { ...(categories === undefined ? {} : { categories }) });
    },
    async openPty(sessionId: string, cols?: number, rows?: number, prevPtyId?: string): Promise<{ ptyId: string }> {
      const path = `/session/${encodeURIComponent(sessionId)}/pty`;
      // 缺省尺寸省字段(newSession mode 同款——旧 daemon 兼容;daemon 缺省 80×24)
      const body: { cols?: number; rows?: number; prevPtyId?: string } = {};
      if (cols !== undefined) body.cols = cols;
      if (rows !== undefined) body.rows = rows;
      if (prevPtyId !== undefined) body.prevPtyId = prevPtyId;
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`${path} -> ${res.status}`);
      return (await res.json()) as { ptyId: string };
    },
    async appFile(root: string, filePath: string, scope?: 'data'): Promise<FileResp> {
      return getJson<FileResp>(`/app/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(filePath)}${scope === 'data' ? '&scope=data' : ''}`);
    },

    async openPtyAt(root: string, cols?: number, rows?: number, prevPtyId?: string): Promise<{ ptyId: string }> {
      const body: { root: string; cols?: number; rows?: number; prevPtyId?: string } = { root };
      if (cols !== undefined) body.cols = cols;
      if (rows !== undefined) body.rows = rows;
      if (prevPtyId !== undefined) body.prevPtyId = prevPtyId;
      // post 助手无应答体面(newSession 同款 fetch+json)——ptyId 在 200 应答体内
      const res = await fetch(`${base}/app/pty`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`/app/pty -> ${res.status}`);
      return (await res.json()) as { ptyId: string };
    },
    async killPtyAt(ptyId: string): Promise<void> {
      await post(`/app/pty/${encodeURIComponent(ptyId)}`, {});
    },
    onConfigChanged(cb: (f: ConfigChangedInfo) => void): () => void {
      configChangedSubs.add(cb);
      return () => {
        configChangedSubs.delete(cb);
      };
    },
    async killPty(sessionId: string, ptyId: string): Promise<void> {
      const path = `/session/${encodeURIComponent(sessionId)}/pty/${encodeURIComponent(ptyId)}`;
      const res = await fetch(`${base}${path}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`${path} -> ${res.status}`);
    },
    tree(sessionId: string, path?: string): Promise<TreeResp> {
      // path 缺省/root 省查询参(对齐 T4 缺省 '' 语义;dirpicker 同款)
      const query = path === undefined || path === '' ? '' : `?path=${encodeURIComponent(path)}`;
      return getJson<TreeResp>(`/session/${encodeURIComponent(sessionId)}/tree${query}`);
    },
    searchTree(sessionId: string, query: string, refresh?: boolean): Promise<TreeSearchResp> {
      const qp = new URLSearchParams({ query });
      if (refresh === true) qp.set('refresh', '1'); // 强制索引重建(刷新钮)
      return getJson<TreeSearchResp>(`/session/${encodeURIComponent(sessionId)}/tree?${qp.toString()}`);
    },
    async treeByRoot(root: string, path = ''): Promise<TreeResp> {
      const qp = new URLSearchParams({ root });
      if (path !== '') qp.set('path', path);
      return getJson<TreeResp>(`/app/tree?${qp.toString()}`);
    },
    async searchTreeByRoot(root: string, query: string, refresh = false): Promise<TreeSearchResp> {
      const qp = new URLSearchParams({ root, query });
      if (refresh) qp.set('refresh', '1');
      return getJson<TreeSearchResp>(`/app/tree?${qp.toString()}`);
    },
    // ---- G8c T7 设置面：root 缺省省查询参（tree/dirpicker 同款——空串 root 服务端不可靠）；写面
    // root 缺省省 body 字段（newSession mode 同款）----
    settings(root?: string): Promise<SettingsView> {
      return getJson<SettingsView>(root === undefined ? '/settings' : `/settings?root=${encodeURIComponent(root)}`);
    },
    shellCandidates(): Promise<{ paths: string[] }> {
      return getJson<{ paths: string[] }>('/settings/shell-candidates');
    },
    putSettings(scope: 'project' | 'global', root: string | undefined, updates: Record<string, string | number | null>): Promise<void> {
      // scope=global 时 root 定位面被服务端忽略——undefined 即省参（不留 root 空串伪参，raw 写同款）
      return put('/settings', { scope, ...(root === undefined ? {} : { root }), updates });
    },
    settingsRaw(scope: 'project' | 'global', root: string | undefined, file: 'settings' | 'mcp'): Promise<{ content: string | null }> {
      // scope=global 时 root 定位面被服务端忽略——undefined 即省参（不留 root= 空串伪参）
      const query = `scope=${scope}${root === undefined ? '' : `&root=${encodeURIComponent(root)}`}&file=${file}`;
      return getJson<{ content: string | null }>(`/settings/raw?${query}`);
    },
    putSettingsRaw(scope: 'project' | 'global', root: string | undefined, file: 'settings' | 'mcp', content: string): Promise<void> {
      return put('/settings/raw', { scope, ...(root === undefined ? {} : { root }), file, content });
    },
    putPermissionOp(input: PermissionOpInput): Promise<void> {
      // input 原文即请求体（putMcpOp/putAgentOp 同款——scope=global 省参不留 root 空串伪参）
      return putOp('/settings/permissions/op', input);
    },
    putProviderOp(input: ProviderOpInput): Promise<void> {
      // input 原文即请求体（putMcpOp/putPermissionOp 同款——scope=global 省参不留 root 空串伪参）
      return putOp('/settings/providers/op', input);
    },
    /** 提供方连通探测（模型列表测试钮）：daemon 侧 GET {baseUrl}/models，零 token */
    probeProvider(name: string): Promise<{ ok: boolean; status?: number; count?: number; error?: string }> {
      return postJson('/settings/providers/probe', { name });
    },
    /** 单模型配置实测：daemon 侧实发最小 chat 请求验证模型名/JSON 参数/图片多模态，
     *  首个异常随应答回（stage 标阶段） */
    testProviderModel(name: string, model: string): Promise<ProviderModelTestResult> {
      return postJson('/settings/providers/model-test', { name, model });
    },
    /** 语音输入批量引擎转写：POST /transcribe，音频 base64 → 语音模型条目转写（daemon 代理；
     *  root 省参=全局档 voiceModels——GUI 语音面恒走全局口径） */
    transcribeAudio(body: { audio: string; mime: string; root?: string }): Promise<{ text: string }> {
      return postJson('/transcribe', body);
    },
    putVoiceModelsOp(input: VoiceModelOpInput): Promise<void> {
      // input 原文即请求体（putProviderOp/putMcpOp 同款——scope=global 省参不留 root 空串伪参）
      return putOp('/settings/voice-models/op', input);
    },
    /** 语音模型兼容性探测（配置后自动测试）：OpenAI 标准协议断言（stream=Realtime 握手；batch=转写路由） */
    probeVoiceModel(name: string): Promise<{ ok: boolean; error?: string }> {
      return postJson('/settings/voice-models/probe', { name });
    },
    putExternalAgentsOp(input: ExternalAgentsOpInput): Promise<void> {
      // input 原文即请求体（putVoiceModelsOp 同款——externalAgents 恒全局档，op 无 scope/root 参数）
      return putOp('/settings/external-agents/op', input);
    },
    /** initialize op（设置页预置卡片「初始化」钮，安装即初始化）：putJsonOp 读体承载
     *  {ok:true, id, preset, probe} 初始化回执（probe 信息性——GUI 行内呈现,登录缺失是常态不判
     *  失败）；失败 400/409/502 以 HTTP 失败抛错（opError 透出 {error} 原文,面横幅） */
    initializeExternalAgent(preset: string): Promise<ExternalAgentInitializeResultView> {
      return putJsonOp('/settings/external-agents/op', { op: 'initialize', preset });
    },
    /** 外置智能体安装态探测（设置页「测试连接」）：cli=版本行 / acp=initialize 握手，被动零副作用；
     *  {id} 条目 / {preset} 预置缺省（未建档卡片）；状态闭集见主仓 ExternalAgentProbeResult（失败即结果非错误码） */
    probeExternalAgent(target: { id?: string; preset?: string }): Promise<ExternalAgentProbeView> {
      return postJson('/settings/external-agents/probe', target);
    },
    /** 语音输入真流式通道：/voice-stream WS（bearer subprotocol 鉴权同事件面浏览器路径；
     *  root 省参=全局档）。协议归一契约见主仓 voice-stream.ts 头注 */
    openVoiceStream(root?: string): VoiceStreamChannel {
      const proto = base.startsWith('https:') ? 'wss:' : 'ws:';
      const host = base.replace(/^https?:\/\//, '');
      const url = `${proto}//${host}${VOICE_STREAM_PATH}${root === undefined ? '' : `?root=${encodeURIComponent(root)}`}`;
      const sock = new WebSocket(url, token ? [`bearer.${token}`] : []);
      const msgSubs = new Set<(text: string) => void>();
      const closeSubs = new Set<(code: number) => void>();
      // CONNECTING 期发送方已推 start/音频：入队，open 后按序补发（浏览器 WS 首帧 readyState=0）
      const pending: Array<string | ArrayBuffer> = [];
      sock.onopen = () => {
        const queued = pending.splice(0);
        for (const item of queued) sock.send(item);
      };
      sock.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return; // 上行分片才走二进制，下行恒文本
        for (const cb of msgSubs) cb(ev.data);
      };
      sock.onclose = (ev) => {
        pending.length = 0;
        for (const cb of closeSubs) cb(ev.code);
      };
      sock.onerror = () => { /* socket 级杂音：close 统一承载终局 */ };
      const pushOrSend = (item: string | ArrayBuffer): void => {
        if (sock.readyState === 1) sock.send(item);
        else if (sock.readyState === 0) pending.push(item);
      };
      return {
        send: (frame) => { pushOrSend(frame); },
        sendAudio: (chunk) => { pushOrSend(chunk); },
        close: () => { try { sock.close(); } catch { /* 已死连接 */ } },
        onMessage: (cb) => { msgSubs.add(cb); return () => { msgSubs.delete(cb); }; },
        onClose: (cb) => { closeSubs.add(cb); return () => { closeSubs.delete(cb); }; },
      };
    },
    mcpServers(root?: string): Promise<{ servers: McpRow[] }> {
      return getJson<{ servers: McpRow[] }>(root === undefined ? '/settings/mcp' : `/settings/mcp?root=${encodeURIComponent(root)}`);
    },
    mcpProbe(root: string | undefined, name: string): Promise<McpProbeResult> {
      return postJson<McpProbeResult>('/settings/mcp/probe', { ...(root === undefined ? {} : { root }), name });
    },
    putMcpServers(root: string, servers: McpRowInput[]): Promise<void> {
      return put('/settings/mcp', { root, servers });
    },
    putMcpOp(input: McpOpInput): Promise<void> {
      // input 原文即请求体（putAgent 同款——scope=global 省参不留 root 空串伪参）
      return putOp('/settings/mcp/op', input);
    },
    agentsView(root?: string): Promise<{ builtins: BuiltinRole[]; view: AgentsView }> {
      return getJson<{ builtins: BuiltinRole[]; view: AgentsView }>(
        root === undefined ? '/settings/agents' : `/settings/agents?root=${encodeURIComponent(root)}`,
      );
    },
    putAgent(input: { root?: string; scope: 'project' | 'global'; op: 'upsert' | 'delete'; id: string; frontmatter?: AgentFrontmatterInput; body?: string }): Promise<void> {
      // op 族端点(agents 唯一写面,op 字段随身)——错误组装走 putOp(error/hint 透出)
      return putOp('/settings/agents', input);
    },
    /** 外置智能体启用清单（执行器下拉选项源——id+名,仅 enabled） */
    externalAgentsList(): Promise<Array<{ id: string; name: string; description?: string; command: string }>> {
      return this.settings(undefined).then((v) => (v.externalAgents?.entries ?? []).filter((e) => e.enabled !== false).map((e) => ({ id: e.id, name: e.name, ...(e.description !== undefined ? { description: e.description } : {}), command: e.command })));
    },
    /** 模型菜单选项清单（预设行与编辑器 SubagentModelControl 源——providers choices 原行直供,
     *  ProviderChoice 结构满足 ModelMenuChoice:id/model/displayName/effort 位/视觉位） */
    agentModelMenu(): Promise<ModelMenuChoice[]> {
      return this.settings(undefined).then((v) => v.providers.choices);
    },
    /** 外置智能体常驻会话面（external-acp P4）：list=runner 直通解包 body.sessions;op=body 原文
     *  直发回 raw body,失败走 postJsonOp 读体透出服务端 {error}（404 unknown session/400 校验域/
     *  409 EXTERNAL agent 侧失败——错误映射归 daemon 端点） */
    externalSessionsList(sessionId: string): Promise<ExternalSessionView[]> {
      return getJson<{ sessions: ExternalSessionView[] }>(`/session/${encodeURIComponent(sessionId)}/external-sessions`).then((r) => r.sessions);
    },
    externalSessionOp(sessionId: string, body: ExternalSessionOpBody): Promise<unknown> {
      return postJsonOp(`/session/${encodeURIComponent(sessionId)}/external-sessions/op`, body);
    },
    putAgentOp(input: AgentsOpInput): Promise<void> {
      // input 原文即请求体（putAgent/putMcpOp 同款——scope=global 省参不留 root 空串伪参）。
      // 端点=既有 PUT /settings/agents（T15 在 handleAgentsPut 上扩 op 四值——
      // agents 面无 mcp 式独立 /op 端点，daemon 路由表无 /settings/agents/op）
      return putOp('/settings/agents', input);
    },
    // G8d T3 全文面:root 缺省省查询参(settings 系同款);scope=global 时 root 定位面被服务端忽略
    agentBody(scope: 'project' | 'global', id: string, root?: string): Promise<{ body: string }> {
      const query = `scope=${scope}&id=${encodeURIComponent(id)}${root === undefined ? '' : `&root=${encodeURIComponent(root)}`}`;
      return getJson<{ body: string }>(`/settings/agents/body?${query}`);
    },
    // ---- 全局规范(设置页「全局规范」面板):全局 AGENTS.md 读写两方法 ----
    agentsDocGet(): Promise<GlobalRulesView> {
      return getJson<GlobalRulesView>('/settings/agents-doc');
    },
    agentsDocPut(content: string): Promise<void> {
      return putOp('/settings/agents-doc', { content });
    },
    // ---- agents-teams P1：teams 三端点镜像 agents 三面（Task 2 serve 落地，Task 3 GUI 接线）----
    teamsView(root?: string): Promise<{ view: TeamsView }> {
      return getJson<{ view: TeamsView }>(root === undefined ? '/settings/teams' : `/settings/teams?root=${encodeURIComponent(root)}`);
    },
    putTeamOp(input: TeamsOpInput): Promise<void> {
      // input 原文即请求体（putAgentOp/putMcpOp 同款——scope=global 省参不留 root 空串伪参）。
      // 端点=PUT /settings/teams（agents-teams P1 Task 2——teams 面无独立 /op 端点，handleTeamsPut
      // 单点收 op 四值），错误组装走 putOp（error/hint 透出）
      return putOp('/settings/teams', input);
    },
    // 章程全文面:agentBody 同款——root 缺省省查询参;scope=global 时 root 定位面被服务端忽略
    teamBody(scope: 'project' | 'global', id: string, root?: string): Promise<{ body: string }> {
      const query = `scope=${scope}&id=${encodeURIComponent(id)}${root === undefined ? '' : `&root=${encodeURIComponent(root)}`}`;
      return getJson<{ body: string }>(`/settings/teams/body?${query}`);
    },
    // ---- 提示词槽位面(动态提示词槽位 spec §7,Task 18 daemon 四端点 / Task 19 GUI 接线):
    // root 缺省省查询参(仅全局,teamsView 同款);GET 走 getJsonOp——404 未知槽/400 坏 scope 的服务端
    // error 直达面板错误行(op 族同纪律),不裸显 path->status
    promptsList(root?: string): Promise<PromptsListView> {
      return getJsonOp<PromptsListView>(root === undefined ? '/prompts' : `/prompts?root=${encodeURIComponent(root)}`);
    },
    promptGet(id: string, scope: 'project' | 'global', root?: string): Promise<PromptView> {
      const query = `scope=${scope}${root === undefined ? '' : `&root=${encodeURIComponent(root)}`}`;
      return getJsonOp<PromptView>(`/prompts/${encodeURIComponent(id)}?${query}`);
    },
    promptPut(id: string, body: PromptPutBody): Promise<void> {
      // input 原文即请求体(putOp 同款——scope=global 省参不留 root 空串伪参);错误组装走 opError
      return putOp(`/prompts/${encodeURIComponent(id)}`, body);
    },
    promptDelete(id: string, body: PromptDeleteBody): Promise<void> {
      // body 恒带(DELETE /prompts/<id> 靠体定位覆盖档——handlePromptsDelete readJson);404 缺档
      // {error} 透出(delOp——del 无体形不适用)
      return delOp(`/prompts/${encodeURIComponent(id)}`, body);
    },
    // sunx P2 Task 6 模板清单:teamsView 同款——root 缺省省查询参(仅全局清单)
    sunxTemplates(root?: string): Promise<SunxTemplatesView> {
      // lang=当前 GUI 语言：内置默认品性按语言返回（en/zh）；用户模板原样返回不翻译
      const parts = [root === undefined ? '' : `root=${encodeURIComponent(root)}`, `lang=${getLanguage()}`].filter(Boolean);
      return getJson<SunxTemplatesView>(`/settings/sunx-templates?${parts.join('&')}`);
    },
    skillsGroups(root?: string, all?: boolean): Promise<{ groups: SkillsGroup[] }> {
      const parts = [root === undefined ? '' : `root=${encodeURIComponent(root)}`, ...(all === true ? ['scope=all'] : [])].filter(Boolean);
      return getJson<{ groups: SkillsGroup[] }>(parts.length === 0 ? '/settings/skills' : `/settings/skills?${parts.join('&')}`);
    },
    resolveSkill(id: string, root: string): Promise<SkillResolveResp> {
      return getJson<SkillResolveResp>(`/settings/skills/resolve?id=${encodeURIComponent(id)}&root=${encodeURIComponent(root)}`);
    },
    skillBody(dir: string, root?: string): Promise<{ body: string }> {
      return getJson<{ body: string }>(`/settings/skills/body?dir=${encodeURIComponent(dir)}${root === undefined ? '' : `&root=${encodeURIComponent(root)}`}`);
    },
    async skillsRemove(root: string, id: string): Promise<void> {
      await post('/settings/skills/rm', { root, id });
    },
    memoryStats(root?: string): Promise<{ entries: number; lastWriteAt: number | null }> {
      return getJson<{ entries: number; lastWriteAt: number | null }>(
        root === undefined ? '/settings/memory-stats' : `/settings/memory-stats?root=${encodeURIComponent(root)}`,
      );
    },
    // ----  插件面：root 缺省省查询参/省 body 字段（settings 系同款——空串 root 不可靠）----
    plugins(root?: string): Promise<{ plugins: PluginRow[]; warnings: string[] }> {
      return getJson<{ plugins: PluginRow[]; warnings: string[] }>(root === undefined ? '/settings/plugins' : `/settings/plugins?root=${encodeURIComponent(root)}`);
    },
    putPlugin(root: string | undefined, id: string, patch: { enabled?: boolean; config?: Record<string, unknown> }): Promise<void> {
      return put('/settings/plugins', { ...(root === undefined ? {} : { root }), id, ...patch });
    },
    close: () => transport.close(),
    /** 终态（4001 单消费槽踢线）后就地重开事件流（重连平滑过渡）：换票 200 已落新
     *  cookie，直接重建 WS 回到 open，免整页重载（整页重载=隧道重拉 SPA 数秒白屏） */
    reopenEvents: (): void => transport.reopen(),
    state(): ConnectionState {
      return transport.state();
    },
    whenOpen(timeoutMs = 15_000): Promise<boolean> {
      if (transport.state() === 'open') return Promise.resolve(true);
      return new Promise((resolve) => {
        const finish = (v: boolean): void => {
          stateSubs.delete(sub);
          clearTimeout(t2);
          resolve(v);
        };
        const sub = (s: ConnectionState): void => {
          if (s === 'open') finish(true);
        };
        stateSubs.add(sub);
        const t2 = setTimeout(() => finish(false), timeoutMs);
      });
    },
    /** 4B-3 focus 上行（切会话/辅助列表变化时由连接装配层调用）：声明后服务端对本连接跳过
     *  他会话 token/reasoning 细帧（状态边界帧恒达）;记账进 transport——每次（重）连 URL
     *  直携 ?focus=&sides=，重连回放首拍即精准 */
    sendFocus: (sessionId: string, sideIds?: string[]): void => transport.sendFocus(sessionId, sideIds),
    debug: { socket: (): WebSocket | undefined => transport.currentSocket() },
  };
}
