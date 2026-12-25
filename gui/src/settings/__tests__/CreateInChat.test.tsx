import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SkillsPane } from '../SkillsPane';
import type { SkillsPaneConn } from '../SkillsPane';
import { AgentsPane } from '../AgentsPane';
import type { AgentsPaneConn } from '../AgentsPane';
import { TeamsPane } from '../TeamsPane';
import type { TeamsPaneConn } from '../TeamsPane';
import { McpPane } from '../McpPane';
import type { McpPaneConn } from '../McpPane';
import { CREATOR_SKILLS, creatorEntity, creatorToken, settingsCreateExample, type CreatorTarget } from '../create-in-chat';
import { ENTITY_TOKEN_PAD } from '../../components/entity-ref';
import type { SettingsView } from '../../connection-types';

/**
 * 四资源页「在会话中创建」钮专测（2026-12-01，参考定时任务同款入口）：四面板工具栏钮
 * 在场即渲染+点击上抛、prop 缺省（直接渲染/桩测）不渲染；提示词模块按面板分条且钉
 * 全局作用域语义。数据面全空桩不出网——本组用例只看工具栏，不看清单渲染（各 Pane 专测已锚）。
 * 测试基准语言钉 en（test-setup G14.104），断言单语 en。
 */

const settingsView = (): SettingsView => ({
  keys: [],
  permissions: {
    merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
  },
  providers: { choices: [], apiKeyPresent: {}, warnings: [] },
});

const skillsConn = (): SkillsPaneConn => ({
  skillsGroups: () => Promise.resolve({ groups: [] }),
  settings: () => Promise.resolve(settingsView()),
  putSettings: () => Promise.resolve(),
});

const agentsConn = (): AgentsPaneConn => ({
  agentsView: () => Promise.resolve({ builtins: [], view: { entries: [], warnings: [] } }),
  putAgentOp: () => Promise.resolve(),
  agentBody: () => Promise.resolve({ body: '' }),
  externalAgentsList: () => Promise.resolve([]),
  agentModelMenu: () => Promise.resolve([]),
});

const teamsConn = (): TeamsPaneConn => ({
  teamsView: () => Promise.resolve({ view: { entries: [], warnings: [] } }),
  putTeamOp: () => Promise.resolve(),
  teamBody: () => Promise.resolve({ body: '' }),
  agentsView: () => Promise.resolve({ builtins: [], view: { entries: [], warnings: [] } }),
  externalAgentsList: () => Promise.resolve([]),
});

const mcpConn = (): McpPaneConn => ({
  mcpServers: () => Promise.resolve({ servers: [] }),
  mcpProbe: () => Promise.resolve({ ok: false, error: 'stub' }),
  putMcpOp: () => Promise.resolve(),
  settingsRaw: () => Promise.resolve({ content: null }),
});

describe('设置资源页「在会话中创建」钮（参考定时任务同款入口）', () => {
  it('四面板：钮在场即渲染，点击上抛 onCreateInChat', async () => {
    const onSkills = vi.fn();
    const skills = render(<SkillsPane conn={skillsConn()} title="Skills" onCreateInChat={onSkills} />);
    fireEvent.click(await skills.findByRole('button', { name: 'Create in chat' }));
    expect(onSkills).toHaveBeenCalledTimes(1);
    skills.unmount();

    const onAgents = vi.fn();
    const agents = render(<AgentsPane conn={agentsConn()} root="/w/proj" onCreateInChat={onAgents} />);
    fireEvent.click(agents.getByRole('button', { name: 'Create in chat' }));
    expect(onAgents).toHaveBeenCalledTimes(1);
    agents.unmount();

    const onTeams = vi.fn();
    const teams = render(<TeamsPane conn={teamsConn()} root="/w/proj" onCreateInChat={onTeams} />);
    fireEvent.click(teams.getByRole('button', { name: 'Create in chat' }));
    expect(onTeams).toHaveBeenCalledTimes(1);
    teams.unmount();

    const onMcp = vi.fn();
    const mcp = render(<McpPane conn={mcpConn()} root="/w/proj" onCreateInChat={onMcp} />);
    fireEvent.click(mcp.getByRole('button', { name: 'Create in chat' }));
    expect(onMcp).toHaveBeenCalledTimes(1);
    mcp.unmount();
  });

  it('prop 缺省（直接渲染/桩测）四面板均不渲染钮', async () => {
    render(<SkillsPane conn={skillsConn()} title="Skills" />);
    render(<AgentsPane conn={agentsConn()} root="/w/proj" />);
    render(<TeamsPane conn={teamsConn()} root="/w/proj" />);
    render(<McpPane conn={mcpConn()} root="/w/proj" />);
    // 数据面落定后再断言（技能空态=装载完成；钮渲染与数据无关,工具栏级即挂即判）
    await screen.findByText('No skills loaded.');
    expect(screen.queryByRole('button', { name: 'Create in chat' })).toBeNull();
  });

});

const targets: CreatorTarget[] = ['skills', 'agents', 'teams', 'mcp', 'plugins', 'external-agents', 'providers', 'voice-models', 'prompts', 'global-rules', 'remote-hosts', 'sunx', 'sunx-group', 'project', 'channel', 'custom-domain'];

describe('create-in-chat creator mapping', () => {
  it('每个目标映射到 sunshinex:<leaf> 且 token 为实体 chip', () => {
    for (const t of targets) {
      const def = CREATOR_SKILLS[t];
      expect(def.id).toBe(`sunshinex:${def.label}`);
      expect(creatorToken(t)).toBe(`⟦${ENTITY_TOKEN_PAD}${def.label}⟧`);
      expect(settingsCreateExample(t)).toBe(creatorToken(t));
      expect(creatorEntity(t)).toEqual({ kind: 'skill', id: def.id, label: def.label });
    }
    expect(CREATOR_SKILLS['sunx'].label).toBe('sunx-creator');
    expect(CREATOR_SKILLS['sunx-group'].label).toBe('sunx-creator');
    expect(CREATOR_SKILLS['prompts'].label).toBe('prompt-strategy-creator');
  });

  it('旧四资源面板与提示词策略各自预填对应创作者 chip（互异，与 use-app-menu 预填同源）', () => {
    const legacy = ['skills', 'agents', 'teams', 'mcp', 'prompts'] as const;
    expect(settingsCreateExample('skills')).toBe('⟦   skill-creator⟧');
    expect(settingsCreateExample('agents')).toBe('⟦   agent-creator⟧');
    expect(settingsCreateExample('teams')).toBe('⟦   team-creator⟧');
    expect(settingsCreateExample('mcp')).toBe('⟦   mcp-creator⟧');
    expect(settingsCreateExample('prompts')).toBe('⟦   prompt-strategy-creator⟧');
    expect(new Set(legacy.map(creatorToken)).size).toBe(5);
  });
});
