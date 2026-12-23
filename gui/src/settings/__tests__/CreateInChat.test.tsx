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
import { SKILL_CREATOR_TOKEN, settingsCreateExample } from '../create-in-chat';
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

  it('提示词：技能面板直接预填 skill-creator 实体 chip；其余面板钉全局作用域语义（en）', () => {
    expect(SKILL_CREATOR_TOKEN).toBe('⟦   skill-creator⟧');
    expect(settingsCreateExample('skills')).toBe(SKILL_CREATOR_TOKEN);
    for (const pane of ['agents', 'teams', 'mcp'] as const) {
      const text = settingsCreateExample(pane);
      expect(text.toLowerCase()).toContain('global');
      expect(text.length).toBeGreaterThan(0);
    }
    // 面板间提示词互异（同一入口文案、不同资源语义）
    expect(new Set((['skills', 'agents', 'teams', 'mcp'] as const).map((p) => settingsCreateExample(p))).size).toBe(4);
  });
});
