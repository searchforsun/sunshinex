/**
 * catalog 基础类型：后续 mcp/agents/plugins/providers/skills 各 catalog 模块共用的形状契约单点。
 * 只放类型不放逻辑；改动须过全量测试（各 catalog 模块以此为公共词汇）。
 */

/** 作用域：global=用户级（跨项目共享），project=项目级（随工作区走） */
export type Scope = 'global' | 'project';

/** catalog 面覆盖的资源种类；'teams' = 预定义智能体团队（catalog/teams 写通知，Task 3）——watcher
 *  侧 teams 目录映射 P1 已接线（watch.ts mapFilename teams 段 + watchGlobal/watchProject teams
 *  子目录 spec），teams 写经 notifyCatalogWrite 直发帧 + watcher suppress 防回声，与 agents 同套；
 *  'remote-hosts' = 远程主机档案（Task 10，spec §4 HTTP 面）——daemon 侧变更由 /remote handlers
 *  直发帧（schedules/channels 直发先例；remote-hosts.json 不入 watcher mapFilename，外部直改档
 *  无帧与 schedules.json 同口径），GUI 收帧重拉主机清单；
 *  'workspaces' = 工作区注册表（2026-12-06 项目显示名别名面）——POST /workspaces/rename 写档成功
 *  后由 daemon 直发全局帧（remote-hosts 同形态，scope=global/root=null），GUI 收帧重拉侧栏清单；
 *  workspace.json 是注册档非 catalog 物理文件，不入 watcher mapFilename（外部直改无帧，与
 *  remote-hosts.json 同口径）；
 *  'agents-doc' = 全局规范 AGENTS.md（2026-11-05 设置页「全局规范」面板）——globalDir 本层
 *  AGENTS.md 经 watcher mapFilename 映射（与 'agents' 子智能体目录面同名异形：-doc 后缀即全局
 *  规范文档族，HTTP 路由 /settings/agents-doc 同形命名法）；
 *  'prompts' = 提示词槽位覆盖族（2026-12-14-dynamic-prompt-slots Task 16）——prompts/ 子目录档
 *  （<id>.md 覆盖 harness/prompts/registry 内置槽）经 watcher mapFilename 段映射 + 两级目录 spec
 *  接线（agents/plugins/teams 同形态），列举面 catalog/prompts.listPromptSlots（Task 18 daemon 消费） */
export type ResourceKind = 'mcp' | 'agents' | 'plugins' | 'skills' | 'providers' | 'permissions' | 'settings' | 'teams' | 'agents-doc' | 'remote-hosts' | 'workspaces' | 'prompts';

/**
 * 列举产物：entries + warnings（D7 容错口径的列举形态——缺文件/畸形条目不算错，
 * 降级为空条目并产告警，调用方决定输出通道）。
 */
export interface Listing<T> { entries: T[]; warnings: string[] }
