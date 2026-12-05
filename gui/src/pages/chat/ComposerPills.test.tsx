import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Connection } from '../../connection';
import { ComposerPillsRight } from './ComposerPills';

/** ComposerPills 首个直测(L-1:db5bf3e②「模型 current 按 baseModelName 显示名比对」此前零测试
 *  锚——daemon /model 回模型名而 choices id 带 provider 前缀,旧严格相等比对恒 false,当前项
 *  ✓/强调色永不亮)。判别力:换回「c.id === current」旧实现,带前缀 id 用例即红。
 *  2026-12-05 增语音输入状态矩阵锚(三轮):空草稿=solo 白底声纹麦独占/有草稿=无底声纹麦+发送
 *  并存/运行中=声纹麦+停止·发送/不可用(API 缺席)不渲染语音钮回旧形。 */

/** 最小假 SpeechRecognition(jsdom 无此 API;supported 判定需 API 在场) */
class FakeVoiceRec {
  lang = '';
  continuous = false;
  interimResults = false;
  start(): void {}
  stop(): void {}
  abort(): void {}
}

beforeEach(() => {
  (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeVoiceRec;
});

const CONN = {
  setSessionModel: vi.fn().mockResolvedValue(undefined),
  setSessionEffort: vi.fn().mockResolvedValue(undefined),
} as unknown as Connection;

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
          { id: 'provider-a/glm-5.3-flash', model: 'glm-5.3-flash', baseUrl: 'https://a/v1' },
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
  it('current=裸模型名而 choice id 带 provider 前缀:仍按显示名命中 current 类(旧严格相等恒 false)', () => {
    mountModelPill('glm-5.3-flash');
    const hit = screen.getByRole('menuitem', { name: 'glm-5.3-flash' });
    const miss = screen.getByRole('menuitem', { name: 'model-x' });
    expect(hit.className).toContain('current');
    expect(miss.className).not.toContain('current');
  });

  it('current=完整带前缀 id(与 choice id 全等):同款命中,不禁用(2026-10-24 裁定:disabled 灰盖强调色,重选同模型无副作用)', () => {
    mountModelPill('provider-a/glm-5.3-flash');
    expect(screen.getByRole('menuitem', { name: 'glm-5.3-flash' }).className).toContain('current');
    expect(screen.getByRole('menuitem', { name: 'glm-5.3-flash' }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('menuitem', { name: 'model-x' }).className).not.toContain('current');
  });
});

function mountRight(opts: { running?: boolean; input?: string; hasImages?: boolean; wired?: boolean }): void {
  const wired = opts.wired !== false;
  render(
    <ComposerPillsRight
      pillOpen={null}
      setPillOpen={() => {}}
      conn={CONN}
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

describe('ComposerPillsRight 语音输入状态矩阵(2026-12-05 三轮:solo 白底/从属位无底/不可用不渲染)', () => {
  it('接线+闲+空草稿:solo 白底声纹麦独占发送槽位,发送/停止都不在', () => {
    mountRight({});
    const mic = screen.getByRole('button', { name: 'voice input' });
    expect(mic).toBeTruthy();
    expect(mic.className).toContain('solo'); // 独占发送槽位=白底(同 .send 形,三轮裁定①)
    expect(mic.getAttribute('data-tip')).toContain('Alt+V'); // 快捷键随 tooltip(改键感知热更)
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'stop' })).toBeNull();
  });

  it('接线+闲+纯图附件(正文空):声纹麦+发送并存,声纹麦转从属位无底(三轮裁定②)', () => {
    mountRight({ hasImages: true });
    const mic = screen.getByRole('button', { name: 'voice input' });
    expect(mic.className).not.toContain('solo');
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
  });

  it('接线+闲+有草稿:无底声纹麦在发送左侧(写到一半随时续说,二轮裁定)', () => {
    mountRight({ input: '要发的正文' });
    const mic = screen.getByRole('button', { name: 'voice input' });
    expect(mic.className).not.toContain('solo');
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
  });

  it('接线+运行中+空草稿:无底声纹麦在停止钮左侧(G14.89 停止口径不变)', () => {
    mountRight({ running: true });
    const mic = screen.getByRole('button', { name: 'voice input' });
    expect(mic.className).not.toContain('solo');
    expect(screen.getByRole('button', { name: 'stop' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
  });

  it('接线+运行中+有草稿:无底声纹麦在入队发送左侧(G14.89 运行中有内容=发送口径不变)', () => {
    mountRight({ running: true, input: '运行中补话' });
    expect(screen.getByRole('button', { name: 'voice input' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'stop' })).toBeNull();
  });

  it('语音不可用(API 缺席):语音钮不渲染(三轮裁定③),发送钮回旧形常在', () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    mountRight({});
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
  });

  it('桌面壳态(壳桥在场):同视为不可用,语音钮不渲染', () => {
    (window as unknown as { sunshinex?: unknown }).sunshinex = { pickFolder: () => undefined };
    mountRight({});
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
    delete (window as unknown as { sunshinex?: unknown }).sunshinex;
  });

  it('未接线(setInput/inputRef 缺席):语音钮恒隐,行为回旧(空草稿发送钮常在)', () => {
    mountRight({ wired: false });
    expect(screen.queryByRole('button', { name: 'voice input' })).toBeNull();
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
  });
});
