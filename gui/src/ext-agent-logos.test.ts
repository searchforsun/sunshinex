import { describe, expect, it } from 'vitest';
import {
  PRESET_LOGOS,
  externalLogoOf,
  externalPresetNameOf,
  extAgentLogoOf,
  presetIdOfCommand,
  presetIdOfEntry,
  presetLogoOf,
  presetLogoOfEntry,
  presetNameOf,
  presetNameOfEntry,
  setExtAgentEntries,
} from './ext-agent-logos';
import { EXTERNAL_AGENT_PRESETS } from '../../src/config/external-agents';

/**
 * 外置智能体呈现面对位单点直测：①presetIdOfEntry entry 对位矩阵——7 家直装按 command 精确、
 * 13 家 npx ACP 按 args '-y' 后 package@version 串精确（command 全走 npx 一对一失效，区分特征
 * 唯一在 args；未知包/版本漂移=表外→undefined→调用侧 Bot 兜底）；②logo 别名（claude-acp←
 * claude-code、codex-acp←codex 同族 svg 复用）与无 svg 预置名兜底；③外置条目注册表携 args——
 * id→entry→logo 路由 npx 家族命中；④镜像漂移锚：主仓 EXTERNAL_AGENT_PRESETS 20 家逐家
 * 经 presetIdOfEntry/presetNameOf 对位回自身键与名（GUI 镜像与 server 表同源漂移即红）。
 */

/** logo 取面：按预置 id 从 PRESET_LOGOS 出 svg 原文 */
function svgOf(presetId: string): string | undefined {
  return PRESET_LOGOS.find((p) => p.id === presetId)?.svg;
}

describe('presetIdOfEntry entry 对位', () => {
  it('npx 家族按 args 特征对位（claude-acp/codex-acp/droid）', () => {
    expect(presetIdOfEntry({ command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'] })).toBe('claude-acp');
    expect(presetIdOfEntry({ command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp@2.18.0'] })).toBe('codex-acp');
    expect(presetIdOfEntry({ command: 'npx', args: ['-y', 'droid@1.42.0', 'exec', '--output-format', 'acp-daemon'] })).toBe('droid');
  });

  it('直装家族按 command 精确对位（7 家）', () => {
    expect(presetIdOfEntry({ command: 'claude' })).toBe('claude-code');
    expect(presetIdOfEntry({ command: 'codex', args: ['exec', '--json', '-'] })).toBe('codex');
    expect(presetIdOfEntry({ command: 'glm-acp-agent' })).toBe('glm');
  });

  it('未知 args/自定义版本/npx 缺 args = 表外 → undefined（Bot 兜底）', () => {
    expect(presetIdOfEntry({ command: 'npx', args: ['-y', '@unknown/pkg@1.0.0'] })).toBeUndefined();
    expect(presetIdOfEntry({ command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.120.0'] })).toBeUndefined();
    expect(presetIdOfEntry({ command: 'npx', args: ['-y'] })).toBeUndefined();
    expect(presetIdOfEntry({ command: 'npx' })).toBeUndefined();
    expect(presetIdOfEntry({ command: 'my-own-agent' })).toBeUndefined();
  });
});

describe('logo 别名与名兜底', () => {
  it('claude-acp/codex-acp 复用同族 svg；其余 11 家 npx 预置各持官方 svg；表外 id = undefined', () => {
    expect(presetLogoOf('claude-acp')).toBe(svgOf('claude-code'));
    expect(presetLogoOf('codex-acp')).toBe(svgOf('codex'));
    const claudeAcpEntry = { command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'] };
    expect(presetLogoOfEntry(claudeAcpEntry)).toBe(svgOf('claude-code'));
    // 11 家 npx 预置补全官方原标（不再 Bot 兜底）
    for (const id of ['gemini', 'copilot', 'qwen-code', 'kimi-code', 'cline', 'auggie', 'droid', 'kilo', 'qoder', 'pi-acp', 'minimax-code']) {
      expect(presetLogoOf(id), id).toBeDefined();
      expect(presetLogoOf(id), id).not.toBe(svgOf('codex'));
    }
    expect(presetLogoOfEntry({ command: 'npx', args: ['-y', '@google/gemini-cli@0.74.1', '--acp'] })).toBe(svgOf('gemini'));
    expect(presetLogoOf('no-such')).toBeUndefined();
  });

  it('13 家 npx 预置名兜底（presetNameOf / presetNameOfEntry）', () => {
    expect(presetNameOf('claude-acp')).toBe('Claude ACP');
    expect(presetNameOf('minimax-code')).toBe('MiniMax Code');
    expect(presetNameOfEntry({ command: 'npx', args: ['-y', '@google/gemini-cli@0.74.1', '--acp'] })).toBe('Gemini CLI');
    expect(presetNameOfEntry({ command: 'codex' })).toBe('Codex');
    expect(presetNameOf('no-such')).toBeUndefined();
  });

  it('既有 command 对位出口保持工作（直装家族 7 家不变）', () => {
    expect(presetIdOfCommand('claude')).toBe('claude-code');
    expect(externalLogoOf('glm-acp-agent')).toBe(svgOf('glm'));
    expect(externalPresetNameOf('codex')).toBe('Codex');
    expect(externalLogoOf('npx')).toBeUndefined(); // npx 不在 command 面——走 entry 对位
  });
});

describe('外置条目注册表携 args', () => {
  it('id → entry → logo 路由：npx 条目按 args 特征命中产品标；旧形态缺 args 条目照常工作', () => {
    setExtAgentEntries([
      { id: 'acp-1', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.119.2'] },
      { id: 'claude-1', command: 'claude' },
      { id: 'custom-1', command: 'my-own-agent', args: ['--acp'] },
    ]);
    expect(extAgentLogoOf('acp-1')).toBe(svgOf('claude-code'));
    expect(extAgentLogoOf('claude-1')).toBe(svgOf('claude-code'));
    expect(extAgentLogoOf('custom-1')).toBeUndefined();
    expect(extAgentLogoOf('missing')).toBeUndefined();
    expect(extAgentLogoOf(undefined)).toBeUndefined();
    setExtAgentEntries([]);
  });

  it('preset 来源键优先：registry 初始化回写新版本 args 后仍归位预置 logo', () => {
    // 初始化把 args 升到 Registry 当前版本（镜像表外版本）→ 仅靠 args 特征会 Bot 兜底；
    // preset 来源键在场则照常命中产品标
    expect(presetIdOfEntry({ preset: 'claude-acp', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.120.1'] })).toBe('claude-acp');
    setExtAgentEntries([{ id: 'claude-acp', preset: 'claude-acp', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.120.1'] }]);
    expect(extAgentLogoOf('claude-acp')).toBe(svgOf('claude-code'));
    setExtAgentEntries([]);
  });
});

describe('镜像漂移锚（GUI 镜像 ↔ 主仓 EXTERNAL_AGENT_PRESETS 同源）', () => {
  it('主仓 20 家逐家 entry 对位回自身键、presetNameOf 对位回自身名', () => {
    const keys = Object.keys(EXTERNAL_AGENT_PRESETS);
    expect(keys).toHaveLength(20);
    for (const [key, preset] of Object.entries(EXTERNAL_AGENT_PRESETS)) {
      expect(presetIdOfEntry(preset)).toBe(key);
      expect(presetNameOf(key)).toBe(preset.name);
      expect(presetLogoOf(key), `${key} logo`).toBeDefined();
    }
  });
});
