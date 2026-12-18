import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WelcomeComposer } from './WelcomeComposer';
import { setLanguage } from '../i18n';
import type { WelcomeComposerConn } from './welcome-conn';

/** 欢迎页语音输入占位测(2026-12-05 语音输入轮):默认(空草稿)麦克风占位发送钮——落字/附图
 *  即让位发送回位;矩阵与主对话同语言(判定单点 hasDraftContent)。 */

function mkConn(opts: { voiceOn?: boolean } = {}): WelcomeComposerConn {
  const conn = {
    dirpicker: vi.fn(async () => ({ path: '/w', parent: '/', dirs: [] })),
    workspaces: vi.fn(async () => [{ slug: 'repo', root: '/w/repo', sessionCount: 0 }]),
    newSession: vi.fn(async () => ({ sessionId: 's9' })),
    createWorkspace: vi.fn(async () => ({ ok: true as const, root: '/w/repo', slug: 'repo' })),
    locateWorkspace: vi.fn(async () => ({ path: null })),
    gitBranches: vi.fn(async () => ({ current: 'main', branches: ['main'] })),
    gitCheckout: vi.fn(async () => undefined),
    gitCommitCheckout: vi.fn(async () => undefined),
    gitBranchCreate: vi.fn(async () => undefined),
    gitFetchRemote: vi.fn(async () => ({ fetched: [] })),
    branchDiffStat: vi.fn(async () => ({ files: 0, added: 0, deleted: 0, dirty: 0, dirtyAdded: 0, dirtyDeleted: 0, missing: false })),
    commands: vi.fn(async () => ({ commands: [], descriptions: {}, supported: [] })),
    skillsGroups: vi.fn(async () => ({ groups: [] })),
    tree: vi.fn(async () => ({ entries: [] })),
    settings: vi.fn(async () => ({
      keys: opts.voiceOn === false ? [] : [{ key: 'voiceInput', value: 'on' }],
      voiceModels: opts.voiceOn === false ? undefined : { activeBatch: 'glm', activeStream: null },
      providers: { choices: [] },
    })),
    workspaceFiles: vi.fn(async () => ({ files: [] })),
    setSessionModel: vi.fn(async () => undefined),
    setSessionEffort: vi.fn(async () => undefined),
    setSessionMode: vi.fn(async () => undefined),
  };
  return conn as unknown as WelcomeComposerConn;
}

beforeEach(() => {
  setLanguage('en');
  localStorage.clear();
  // 语音可用性桩(2026-12-05 三轮:不可用不渲染——jsdom 无 API,不桩则语音钮恒隐)
  class FakeVoiceRec {
    lang = '';
    start(): void {}
    stop(): void {}
    abort(): void {}
  }
  (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeVoiceRec;
});

describe('欢迎页语音输入占位(2026-12-05 开关轮:solo 白底/总开关默认关/不可用不渲染)', () => {
  it('开关开+空草稿:solo 白底麦克风独占发送槽位,发送钮不在', async () => {
    render(<WelcomeComposer conn={mkConn()} onOpened={vi.fn()} />);
    await screen.findByLabelText('welcome goal');
    const mic = await screen.findByRole('button', { name: 'voice input' }); // 等可用性惰检落地
    expect(mic.className).toContain('solo');
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
  });

  it('落字:发送回位且无底麦克风恒在其左侧(写到一半随时续说);清空回 solo 独占', async () => {
    render(<WelcomeComposer conn={mkConn()} onOpened={vi.fn()} />);
    const goal = await screen.findByLabelText('welcome goal');
    fireEvent.change(goal, { target: { value: 'do it' } });
    expect(await screen.findByRole('button', { name: 'voice input' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
    fireEvent.change(goal, { target: { value: '' } });
    expect((await screen.findByRole('button', { name: 'voice input' })).className).toContain('solo');
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
  });

  it('总开关关(settings 无 voiceInput=on):语音钮不渲染,发送钮回位(裁定「默认不开启」)', async () => {
    render(<WelcomeComposer conn={mkConn({ voiceOn: false })} onOpened={vi.fn()} />);
    await screen.findByLabelText('welcome goal');
    await screen.findByRole('button', { name: 'send' }); // 回位
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
  });

  it('语音不可用(API 缺席):语音钮不渲染,发送钮回旧形常在(裁定③)', async () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    render(<WelcomeComposer conn={mkConn()} onOpened={vi.fn()} />);
    await screen.findByLabelText('welcome goal');
    await screen.findByRole('button', { name: 'send' });
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
  });
});
