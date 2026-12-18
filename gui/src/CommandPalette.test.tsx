import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CommandPalette, filterCommands, fuzzyRank } from './CommandPalette';
import { slashTokenAt } from './mention-palette';

const CMDS = ['/help', '/status', '/compact', '/context', '/plan', '/tasks'];
const DESC: Record<string, string> = { status: 'session summary', compact: 'compress', plan: 'plan first' };
const SUPPORTED = ['/status', '/compact', '/plan'];

describe('filterCommands 命令过滤(G10-C4)', () => {
  it('前缀优先于包含:c → 前缀组(compact/context)在前;status 无 c 不入', () => {
    const items = filterCommands(CMDS, DESC, 'c', SUPPORTED);
    expect(items.map((x) => x.cmd)).toEqual(['/compact']); // G14.160 context 不在 supported 已滤
  });
  it('G14.160 集外命令整体不展示(原置灰改为不列)', () => {
    expect(filterCommands(CMDS, DESC, '', SUPPORTED).map((x) => x.cmd)).toEqual([
      '/status', '/compact', '/plan',
    ]);
  });
  it('无匹配:空列表', () => {
    expect(filterCommands(CMDS, DESC, 'zzz', SUPPORTED)).toEqual([]);
  });
  it('模糊(子序列)筛选:子序列命中不绑前缀,前缀优先排序', () => {
    expect(fuzzyRank('middleware-alert-defect-triage', 'mid')).toBe(0);
    expect(fuzzyRank('middleware-alert-defect-triage', 'alert')).toBeGreaterThan(0);
    expect(fuzzyRank('middleware-alert-defect-triage', 'mdt')).toBe(1000);
    expect(fuzzyRank('interrogate', 'rgt')).toBe(1000);
    expect(fuzzyRank('bro', 'zzz')).toBe(-1);
    // 命令侧同步走子序列:'ct' 命中 compact(子序列)
    expect(filterCommands(CMDS, DESC, 'ct', SUPPORTED).map((x) => x.cmd)).toContain('/compact');
  });
});

describe('slashTokenAt 令牌边界(2026-12-18 用户实测「输入 /mid + URL 面板弹出全量技能」)', () => {
  it('仅整段最开头 / = 命令+技能;其余位置仅空白后触发=仅技能;URL 与路径里的斜杠不触发', () => {
    expect(slashTokenAt('/mid', 4)).toEqual({ query: 'mid', from: 0, atStart: true });
    // 换行后虽为行首,但不是整段最开头——系统命令带合法性校验,只出技能池
    expect(slashTokenAt('第一行\n/mid', 8)).toEqual({ query: 'mid', from: 4, atStart: false });
    expect(slashTokenAt('前文 /mid', 7)).toEqual({ query: 'mid', from: 3, atStart: false });
    expect(slashTokenAt('第一行/中文', 6)).toBeNull(); // 行中无空格不触发(中文紧贴斜杠同样)
    expect(slashTokenAt('前文/中文', 5)).toBeNull(); // 行中无空格不触发(中文紧贴斜杠同样)
    expect(slashTokenAt('/mid https://project.feishu.cn/test-liepin/issue/detail/7203096575', 72)).toBeNull();
    expect(slashTokenAt('https://', 8)).toBeNull();
    expect(slashTokenAt('a/b', 3)).toBeNull();
  });
});

describe('CommandPalette 渲染(G10-C4)', () => {
  const items = filterCommands(CMDS, DESC, '', SUPPORTED);

  it('命令+描述渲染;G14.160 无 disabled 类(不可用命令已不列);已知命令描述走双语表(2026-11-11 GUI 语言权威,daemon 文本仅 unknown 回落)', () => {
    render(<CommandPalette items={items} active={0} onHover={() => {}} onPick={() => {}} />);
    expect(screen.getByText('/status')).toBeDefined();
    // 测试钉 en → status 命中 CMD_DESC 双语表 en 面(daemon desc 'session summary' 不再穿透)
    expect(screen.getByText('Session and ledger summary')).toBeDefined();
    expect(document.querySelectorAll('.cmd-item.disabled').length).toBe(0);
  });

  it('点选 ok 项回调 onPick', () => {
    const onPick = vi.fn();
    render(<CommandPalette items={items} active={0} onHover={() => {}} onPick={onPick} />);
    fireEvent.click(screen.getByRole('option', { name: /^\/status/ }));
    expect(onPick).toHaveBeenCalledWith(items.find((x) => x.cmd === '/status'));
  });
});
