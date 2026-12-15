/**
 * 欢迎页 composer 的 conn 结构面（D42 外提：App 传整只 Connection 结构满足——最小接缝，
 * 与 ProjectMenuConn/DirPickerConn 同构；原内联 16 方法签名且 gitBranches/gitCheckout
 * 重复声明两份，此处单点）。
 */
export interface WelcomeComposerConn {
  dirpicker(path?: string): Promise<{ path: string; parent: string; dirs: string[] }>;
  /** 行形=WorkspaceRow 结构子集+别名/远程归属透传(use-welcome-workspaces WelcomeWorkspaceRow
   *  同形——ProjectSelect 项目选择行消费;daemon 运行时自带这些字段,可选声明兼容旧测试桩) */
  workspaces(): Promise<Array<{ slug: string; root?: string; sessionCount: number; name?: string; kind?: 'local' | 'remote'; hostId?: string; hostName?: string }>>;
  newSession(root: string, mode?: 'acceptEdits' | 'full-access', worktree?: boolean, branch?: string): Promise<{ sessionId: string; worktree?: { name: string; path: string; branch: string } }>;
  /** 建项目(ProjectCreateDialog 消费):本地={path} 注册既有目录(幂等)/远程={remote:{hostId,path}}
   *  (T7 形态;注册面不收 name——显示名别名经下方 renameWorkspace 补链) */
  createWorkspace(body: { path?: string; remote?: { hostId: string; path: string } }): Promise<{ ok: true; root: string; slug: string }>;
  /** 工作区显示名别名(公共项目组件 C2:ProjectSelect 行菜单「重命名」/创建弹窗非 basename 名
   *  补链;可选——旧测试桩缺名=行菜单降级不渲染,App 实传整只 Connection 运行时满足) */
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
  /** 远程主机清单/目录浏览/SSH 表单写面(ProjectCreateDialog 设备下拉+源文件夹远程臂;可选声明
   *  同 renameWorkspace 先例:旧测试桩缺名=设备下拉坍缩为仅此电脑) */
  remoteHosts?(): Promise<import('../connection-types').RemoteHost[]>;
  remoteDirpicker?(host: string, path?: string): Promise<{ path: string; parent: string; dirs: string[] }>;
  remoteHostCreate?(input: import('../connection-types').RemoteHostInput): Promise<{ ok: true; host: import('../connection-types').RemoteHost }>;
  remoteHostTest?(id: string): Promise<{ ok: true; state: 'ready' }>;
  /** G14.113 分支清单/切换(欢迎页分支选择;实现体见 createConnection) */
  gitBranches(root: string): Promise<{ current: string; branches: string[]; occupied?: Record<string, string> }>;
  gitCheckout(root: string, branch: string, create?: boolean): Promise<void>;
  gitCommitCheckout?(root: string, branch: string, create?: boolean, message?: string): Promise<void>;
  gitBranchCreate(root: string, branch: string): Promise<void>;
  /** 拉取远程分支到本地(2026-11-13 分支弹窗 fetch 按钮) */
  gitFetchRemote(root: string): Promise<{ fetched: string[] }>;
  /** 切换代价面(2026-11-10):numstat 汇总+未提交改动数与 ±行数;missing=目标分支不存在 */
  branchDiffStat?(root: string, branch: string): Promise<{ files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean }>;
  /** + 附加面板数据源(G12 三轮;文件区需会话——欢迎页不传 sessionId 不渲染) */
  commands(): Promise<{ commands: string[]; descriptions: Record<string, string>; supported: string[] }>;
  skillsGroups(root?: string): Promise<{
    groups: Array<{ source: string; project?: string; skills: Array<{ id: string; name?: string; description?: string; disabled?: boolean }> }>;
  }>;
  /** $/# 引用面板数据源(2026-11-05;可选——旧测试桩/降级面缺名即面板不渲染,守卫口径同 onConfigChanged?) */
  agentsView?(root?: string): Promise<{ builtins: Array<{ role: string; name: string }>; view: { entries: Array<{ id: string; name: string; shadowed?: boolean }>; warnings: string[] } }>;
  teamsView?(root?: string): Promise<{ view: { entries: Array<{ id: string; name: string; shadowed?: boolean }>; warnings: string[] } }>;
  tree(sessionId: string, path?: string): Promise<{ entries: Array<{ name: string; kind: 'dir' | 'file' }>; truncated?: boolean }>;
  /** 缺省模型名回显(G13 反馈轮):settings model 键——欢迎页 pill 显示具体模型而非静态「default model」 */
  settings(root?: string): Promise<{
    keys: Array<{ key: string; value: string | null }>;
    providers: { choices: Array<{ id: string; model: string; effort?: string }> };
  }>;
  /** 桌面语音输入转写(2026-12-05,可选——旧测试桩缺名=桌面引擎不可用守卫):录音→daemon 代理转写 */
  transcribeAudio?(body: { audio: string; mime: string }): Promise<{ text: string }>;
  /** G14.121 工作区文件索引(@ 文件面板;posix 相对路径+mtime 倒序=最近改动优先);
   *  dirs=尾斜杠目录清单(@面板滤出文件夹;旧 daemon 无此字段 → undefined) */
  workspaceFiles(root: string): Promise<{ files: Array<{ path: string; mtime: number }>; dirs?: string[] }>;
  setSessionModel(id: string, model?: string): Promise<void>;
  /** config-changed 订阅(可选——旧测试桩/降级面缺名即不订阅,守卫口径同 appSeen 族):
   *  工作区在他面(侧栏添加/他窗)创建落库时 daemon 广播,欢迎页据此静默回源项目列表 */
  onConfigChanged?(cb: (info: { resource: string; scope?: string; root?: string | null }) => void): () => void;
  setSessionEffort(id: string, effort?: string): Promise<void>;
  /** read-only 档建后补切(newSession mode 参数只收执行两档;见 WelcomeComposer.send) */
  setSessionMode(id: string, mode: 'read-only' | 'acceptEdits' | 'full-access' | 'plan'): Promise<void>;
}
