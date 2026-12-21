import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Connection } from '../../connection';
import { ComposerPillsLeft, ComposerPillsRight } from './ComposerPills';

/** ComposerPills 首个直测(L-1:db5bf3e②「模型 current 按 baseModelName 显示名比对」此前零测试
 *  锚——daemon /model 回模型名而 choices id 带 provider 前缀,旧严格相等比对恒 false,当前项
 *  ✓/强调色永不亮)。判别力:换回「c.id === current」旧实现,带前缀 id 用例即红。
 *  2026-12-05 增语音输入状态矩阵锚(三轮+开关轮):voiceInput=on 总闸开 → solo 白底/从属位
 *  无底/不可用不渲染;可用性为 settings 惰检,断言一律 await findByRole(等惰检落地)。 */

/** 最小假 SpeechRecognition(jsdom 无此 API;supported 判定需 API 在场) */
class FakeVoiceRec {
  lang = '';
  continuous = false;
  interimResults = false;
  start(): void {}
  stop(): void {}
  abort(): void {}
}

const CONN = {
  setSessionModel: vi.fn().mockResolvedValue(undefined),
  setSessionEffort: vi.fn().mockResolvedValue(undefined),
  // 语音总开关开(开关轮):CONN 桩补 settings——voiceInput=on + voiceModels 有生效条目(门禁)且无持密钥条目(桌面路径闭)
  settings: vi.fn(async () => ({ keys: [{ key: 'voiceInput', value: 'on' }], voiceModels: { activeBatch: 'glm', activeStream: null }, providers: { choices: [], apiKeyPresent: {} } })),
} as unknown as Connection;

beforeEach(() => {
  (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeVoiceRec;
});

function mountModelPill(current: string | undefined): void {
  render(
    <ComposerPillsRight
      pillOpen="model"
      setPillOpen={() => {}}
      conn={CONN}
      sessionId="s1"
      ctxInfo={null}
      refreshCtx={() => {}}
      runCount={0}
      steps={0}
      tokens={0}
      cacheTokens={0}
      modelInfo={{
        current,
        choices: [
          { id: 'provider-a/glm-5.3-flash', model: 'glm-5.3-flash', displayName: 'GLM-5.3-FLASH', baseUrl: 'https://a/v1' },
          { id: 'provider-b/model-x', model: 'model-x', baseUrl: 'https://b/v1' },
        ],
      }}
      setModelInfo={() => {}}
      sessEffort="medium"
      setSessEffort={() => {}}
      running={false}
      input=""
      send={() => {}}
      interrupt={() => {}}
      connState="open"
      seeding={false}
    />,
  );
}

describe('ComposerPillsRight(模型 pill 菜单 current 判定,L-1 锚)', () => {
  it('切模型带默认强度:同步落会话 effort 与欢迎页偏好(模型/强度双键)', () => {
    localStorage.clear();
    const setSessionModel = vi.fn().mockResolvedValue(undefined);
    const setSessionEffort = vi.fn().mockResolvedValue(undefined);
    const conn = { ...CONN, setSessionModel, setSessionEffort } as unknown as Connection;
    render(
      <ComposerPillsRight
        pillOpen="model"
        setPillOpen={() => {}}
        conn={conn}
        sessionId="s1"
        ctxInfo={null}
        refreshCtx={() => {}}
        runCount={0}
        steps={0}
        tokens={0}
        cacheTokens={0}
        modelInfo={{
          current: 'provider-a/glm-5.3-flash',
          choices: [
            { id: 'provider-a/glm-5.3-flash', model: 'glm-5.3-flash', baseUrl: 'https://a/v1' },
            { id: 'provider-b/model-x', model: 'model-x', baseUrl: 'https://b/v1', effort: 'high' },
          ],
        }}
        setModelInfo={() => {}}
        sessEffort="medium"
        setSessEffort={() => {}}
        running={false}
        input=""
        send={() => {}}
        interrupt={() => {}}
        connState="open"
        seeding={false}
      />,
    );
    fireEvent.click(screen.getByRole('menuitem', { name: /model-x/ }));
    expect(setSessionModel).toHaveBeenCalledWith('s1', 'provider-b/model-x');
    expect(setSessionEffort).toHaveBeenCalledWith('s1', 'high');
    expect(localStorage.getItem('sx-welcome:model')).toBe('provider-b/model-x');
    expect(localStorage.getItem('sx-welcome:effort')).toBe('high');
  });

  it('current=裸模型名而 choice id 带 provider 前缀:仍按 model 命中 current;pill 显示配置显示名', () => {
    mountModelPill('glm-5.3-flash');
    const hit = screen.getByRole('menuitem', { name: /GLM-5\.3-FLASH/ });
    const miss = screen.getByRole('menuitem', { name: 'model-x' });
    expect(hit.className).toContain('current');
    expect(miss.className).not.toContain('current');
    expect(document.querySelector('.model-pill .pill-label')?.textContent).toBe('GLM-5.3-FLASH');
  });

  it('current=完整带前缀 id(与 choice id 全等):同款命中,不禁用(2026-10-24 裁定:disabled 灰盖强调色,重选同模型无副作用)', () => {
    mountModelPill('provider-a/glm-5.3-flash');
    const hit = screen.getByRole('menuitem', { name: /GLM-5\.3-FLASH/ });
    expect(hit.className).toContain('current');
    expect(hit.hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('menuitem', { name: 'model-x' }).className).not.toContain('current');
  });
});

/** 关档 conn(总开关 off;voiceActive=false → 回旧形形态验证用) */
const OFF_CONN = {
  setSessionModel: vi.fn().mockResolvedValue(undefined),
  setSessionEffort: vi.fn().mockResolvedValue(undefined),
  settings: vi.fn(async () => ({ keys: [], providers: { choices: [], apiKeyPresent: {} } })),
} as unknown as Connection;

function mountRight(opts: { running?: boolean; input?: string; hasImages?: boolean; wired?: boolean; conn?: Connection }): void {
  const wired = opts.wired !== false;
  render(
    <ComposerPillsRight
      pillOpen={null}
      setPillOpen={() => {}}
      conn={opts.conn ?? CONN}
      sessionId="s1"
      ctxInfo={null}
      refreshCtx={() => {}}
      runCount={0}
      steps={0}
      tokens={0}
      cacheTokens={0}
      modelInfo={null}
      setModelInfo={() => {}}
      sessEffort="medium"
      setSessEffort={() => {}}
      running={opts.running === true}
      input={opts.input ?? ''}
      hasImages={opts.hasImages === true}
      send={() => {}}
      interrupt={() => {}}
      connState="open"
      seeding={false}
      setInput={wired ? () => {} : undefined}
      inputRef={wired ? { current: null } : undefined}
    />,
  );
}

describe('ComposerPillsRight 语音输入状态矩阵(2026-12-05 三轮+开关轮:solo 白底/从属位无底/总开关默认关)', () => {
  it('接线+闲+空草稿:solo 白底麦克风独占发送槽位,发送/停止都不在', async () => {
    mountRight({});
    const mic = await screen.findByRole('button', { name: 'voice input' }); // 等可用性惰检落地
    expect(mic.className).toContain('solo'); // 独占发送槽位=白底(同 .send 形,三轮裁定①)
    expect(mic.getAttribute('data-tip')).toContain('Alt+V'); // 快捷键随 tooltip(改键感知热更)
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'stop' })).toBeNull();
  });

  it('接线+闲+纯图附件(正文空):麦克风+发送并存,麦克风转从属位无底(三轮裁定②)', async () => {
    mountRight({ hasImages: true });
    const mic = await screen.findByRole('button', { name: 'voice input' });
    expect(mic.className).not.toContain('solo');
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
  });

  it('接线+闲+有草稿:无底麦克风在发送左侧(写到一半随时续说,二轮裁定)', async () => {
    mountRight({ input: '要发的正文' });
    const mic = await screen.findByRole('button', { name: 'voice input' });
    expect(mic.className).not.toContain('solo');
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
  });

  it('接线+运行中+空草稿:无底麦克风在停止钮左侧(G14.89 停止口径不变)', async () => {
    mountRight({ running: true });
    const mic = await screen.findByRole('button', { name: 'voice input' });
    expect(mic.className).not.toContain('solo');
    expect(screen.getByRole('button', { name: 'stop' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
  });

  it('接线+运行中+有草稿:无底麦克风在入队发送左侧(G14.89 运行中有内容=发送口径不变)', async () => {
    mountRight({ running: true, input: '运行中补话' });
    expect(await screen.findByRole('button', { name: 'voice input' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'stop' })).toBeNull();
  });

  it('总开关关(settings 无 voiceInput=on):语音钮不渲染,发送钮回位(裁定「默认不开启」)', async () => {
    // 换关档 conn:settings 返回空 keys
    const offConn = {
      setSessionModel: vi.fn().mockResolvedValue(undefined),
      setSessionEffort: vi.fn().mockResolvedValue(undefined),
      settings: vi.fn(async () => ({ keys: [], providers: { choices: [], apiKeyPresent: {} } })),
    } as unknown as Connection;
    render(
      <ComposerPillsRight
        pillOpen={null}
        setPillOpen={() => {}}
        conn={offConn}
        sessionId="s1"
        ctxInfo={null}
        refreshCtx={() => {}}
        runCount={0}
        steps={0}
        tokens={0}
        cacheTokens={0}
        modelInfo={null}
        setModelInfo={() => {}}
        sessEffort="medium"
        setSessEffort={() => {}}
        running={false}
        input=""
        hasImages={false}
        send={() => {}}
        interrupt={() => {}}
        connState="open"
        seeding={false}
        setInput={() => {}}
        inputRef={{ current: null }}
      />,
    );
    await screen.findByRole('button', { name: 'send' }); // 回位
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
  });

  it('总开关关+运行中+空草稿:只显停止钮,发送箭头不并存(2026-12-06 双按钮并存根修锚)', async () => {
    mountRight({ running: true, conn: OFF_CONN });
    await screen.findByRole('button', { name: 'stop' });
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
  });

  it('总开关关+运行中+有草稿:只显发送钮(入队口径,停止不并存)', async () => {
    mountRight({ running: true, input: '补话', conn: OFF_CONN });
    await screen.findByRole('button', { name: 'send' });
    expect(screen.queryByRole('button', { name: 'stop' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
  });

  it('空草稿+未运行:发送钮占位渲染但禁用(2026-12-10 用户实测「没有输入仍可点发送」)', async () => {
    mountRight({ conn: OFF_CONN });
    const btn = (await screen.findByRole('button', { name: 'send' })) as HTMLButtonElement;
    expect(btn.disabled).toBe(true); // 无内容=不可发送(占位保布局,不是可点态)
    expect(screen.queryByRole('button', { name: 'stop' })).toBeNull();
  });

  it('语音不可用(API 缺席):语音钮不渲染(裁定③),发送钮回旧形常在', async () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    mountRight({});
    await screen.findByRole('button', { name: 'send' }); // 回位(惰检收口后)
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
  });

  it('桌面壳态(壳桥在场):语音钮不渲染(CONN 无 transcribeAudio=桌面引擎闭),发送回位', async () => {
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined };
    mountRight({});
    await screen.findByRole('button', { name: 'send' });
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
    delete (window as unknown as { sunshinex?: unknown }).sunshinex;
  });

  it('未接线(setInput/inputRef 缺席):语音钮恒隐,行为回旧(空草稿发送钮常在)', () => {
    mountRight({ wired: false });
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
  });
});

/** full-access 远程提示(remote-workspace-ssh Task 14,spec §9):Chat 会话 pill 对远程 root
 *  注明「将在远程机器执行」(pill 悬浮提示+权限菜单 desc 同注;本地零注脚)。 */
describe('ComposerPillsLeft full-access 远程提示(Task 14)', () => {
  const mountLeft = (remoteRoot?: boolean): void => {
    render(
      <ComposerPillsLeft
        pillOpen={null}
        setPillOpen={() => {}}
        sessMode="full-access"
        setSessMode={() => {}}
        conn={CONN}
        sessionId="s1"
        {...(remoteRoot !== undefined ? { remoteRoot } : {})}
      />,
    );
  };

  it('远程 root:pill 悬浮提示=模式名+远程注脚', () => {
    mountLeft(true);
    expect(screen.getByRole('button', { name: 'session mode' }).getAttribute('data-tip')).toBe('Full access · Runs on the remote machine');
  });

  it('本地 root(与缺省不传):pill 悬浮提示=裸模式名,零远程注脚', () => {
    mountLeft();
    expect(screen.getByRole('button', { name: 'session mode' }).getAttribute('data-tip')).toBe('Full access');
  });

  it('权限菜单 full-access 行 desc 带远程注脚(remoteRoot 透传 ModeMenu)', () => {
    render(
      <ComposerPillsLeft
        pillOpen="mode"
        setPillOpen={() => {}}
        sessMode="full-access"
        setSessMode={() => {}}
        conn={CONN}
        sessionId="s1"
        remoteRoot
      />,
    );
    const menu = screen.getByRole('menu', { name: 'session mode menu' });
    expect(menu.textContent).toContain('Runs on the remote machine');
  });
});
