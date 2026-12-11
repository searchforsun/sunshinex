import { fail, ok, Result } from '../result';
import { newId } from '../ids';
import type { AgentTeamRecord, AgentTeamStoreBackend } from './store';

export type AgentTeam = AgentTeamRecord;
export type { AgentTeamStoreBackend };

/** 进程内注册表后端(单测与无盘场景) */
export class MemoryAgentTeamStore implements AgentTeamStoreBackend {
  private teams: AgentTeam[] = [];

  load(): AgentTeam[] {
    return [...this.teams];
  }

  save(teams: AgentTeam[]): void {
    this.teams = [...teams];
  }
}

/** teamId 铸造（2026-12-08 用户裁定「前缀_UUIDv4」）：team_<uuid>——旧「team-<slug16>-<4 位尾>」
 *  方言退役(团队名由记录 name 列承载);撞库重掷循环保留兜底 */
function genTeamId(exists: (id: string) => boolean): string {
  let teamId = newId('team');
  while (exists(teamId)) teamId = newId('team');
  return teamId;
}

/** AgentTeam 注册表：create/get/list；清单按会话落盘 */
export class AgentTeamRegistry {
  private teams: AgentTeam[];
  private store: AgentTeamStoreBackend;

  constructor(
    store: AgentTeamStoreBackend,
    private readonly now: () => number = Date.now,
  ) {
    this.store = store;
    this.teams = store.load();
  }

  /** 会话收养：换后端并重载清单（同会话重复收养幂等）。 */
  adopt(store: AgentTeamStoreBackend): void {
    this.store = store;
    this.teams = store.load();
  }

  create(name: string): Result<AgentTeam> {
    const trimmed = name.trim();
    if (trimmed.length === 0) return fail('INVALID_ARG', 'name is required');
    const teamId = genTeamId((id) => this.teams.some((t) => t.teamId === id));
    const team: AgentTeam = { teamId, name: trimmed, createdAt: this.now() };
    this.teams = [...this.teams, team];
    this.store.save(this.teams);
    return ok(team);
  }

  get(id: string): AgentTeam | undefined {
    return this.teams.find((t) => t.teamId === id);
  }

  list(): AgentTeam[] {
    return [...this.teams];
  }
}
