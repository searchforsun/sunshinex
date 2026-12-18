import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chaseScrollBottom, cleanPathInput, isAbsPath, isDefaultWorkspaceRow, joinWsPath, lightFirstPanelRow, messageTimeMs, normRel, rAFConverge, remoteAbsOf, workspaceOfAbs } from './ui-util';
import { setLanguage } from './i18n';

/** rAFConverge/chaseScrollBottom 特征化钉(2026-10-27 技术债轮 D54② 抽取前先锚):
 *  rAF 用手工队列桩驱动(帧推进显式可控,不依赖 jsdom 的 rAF 实现与机热时序——判据来自
 *  真实帧推进非时序祈祷);滚动面以 defineProperty 桩模拟 content-visibility 水合增长。
 *  换回「单次 scrollTo/一次校正」旧实现:水合增长用例即红(落点偏短)——判别力在案。 */

type Frame = (t: number) => void;

function installRafStub(): { frames: (n: number) => void; pending: () => number } {
  const queue: Frame[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: Frame): number => {
    queue.push(cb);
    return queue.length;
  });
  return {
    frames: (n: number): void => {
      for (let i = 0; i < n; i++) queue.shift()?.(0);
    },
    pending: () => queue.length,
  };
}

interface FakeScroller {
  el: HTMLElement;
  grow: (n: number) => void;
  top: () => number;
}

function fakeScroller(height: number, client: number): FakeScroller {
  const el = document.createElement('div');
  let h = height;
  let top = 0;
  Object.defineProperty(el, 'isConnected', { value: true, configurable: true });
  Object.defineProperty(el, 'scrollHeight', { get: () => h, configurable: true });
  Object.defineProperty(el, 'clientHeight', { get: () => client, configurable: true });
  Object.defineProperty(el, 'scrollTop', {
    get: () => top,
    set: (v: number) => {
      top = v;
    },
    configurable: true,
  });
  return { el, grow: (n) => { h += n; }, top: () => top };
}

describe('rAFConverge(迭代收敛器单点)', () => {
  let raf: ReturnType<typeof installRafStub>;
  beforeEach(() => {
    raf = installRafStub();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('对称偏差逐帧追平,连续 2 帧入 eps 收口', () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'isConnected', { value: true, configurable: true });
    let target = 300; // 目标位(模拟水合推偏)
    let top = 0;
    Object.defineProperty(el, 'scrollTop', {
      get: () => top,
      set: (v: number) => {
        top = v;
      },
      configurable: true,
    });
    rAFConverge(
      el,
      () => target - top,
      (d) => {
        top += d;
      },
      2,
    );
    raf.frames(1); // delta=300 → top=300
    expect(top).toBe(300);
    target = 260; // 水合推偏 40
    raf.frames(1); // delta=-40 → top=260
    expect(top).toBe(260);
    raf.frames(1); // delta=0 → 稳定 1
    // 稳定 1 帧尚未收口
    expect(raf.pending()).toBe(1);
    raf.frames(1); // 稳定 2 → 收口
    expect(raf.pending()).toBe(0);
    expect(top).toBe(260);
  });

  it('el 离开 DOM 提前终止(不挂帧队列)', () => {
    const el = document.createElement('div');
    let connected = true;
    Object.defineProperty(el, 'isConnected', { get: () => connected, configurable: true });
    Object.defineProperty(el, 'scrollTop', { value: 0, writable: true, configurable: true });
    rAFConverge(el, () => 999, () => undefined, 1);
    connected = false;
    raf.frames(1);
    // 离 DOM 后不再排帧
    expect(raf.pending()).toBe(0);
  });
});

describe('chaseScrollBottom(贴底追平·特征化)', () => {
  let raf: ReturnType<typeof installRafStub>;
  beforeEach(() => {
    raf = installRafStub();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('水合增长面:滚动中 scrollHeight 持续增长仍追到真底(单发 scrollTo 旧实现此例即偏短)', () => {
    const s = fakeScroller(800, 100);
    chaseScrollBottom(s.el);
    // 帧间水合:前 2 帧跑完各涨 500(cv:auto 离屏条目陆续水合),其后定态收敛
    for (let i = 0; i < 8; i++) {
      raf.frames(1);
      if (i === 0 || i === 1) s.grow(500);
    }
    // 终态=scrollHeight(1800)−client(100) 真贴底
    expect(s.top()).toBe(1700);
    expect(raf.pending()).toBe(0);
  });

  it('150 帧封顶:永不收敛的目标也终止(不无限挂帧)', () => {
    const el = document.createElement('div');
    let tick = 0;
    Object.defineProperty(el, 'isConnected', { value: true, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { get: () => 10000 + tick++ * 10, configurable: true });
    Object.defineProperty(el, 'clientHeight', { get: () => 100, configurable: true });
    Object.defineProperty(el, 'scrollTop', { value: 0, writable: true, configurable: true });
    chaseScrollBottom(el);
    raf.frames(1000);
    // 帧预算耗尽即停
    expect(raf.pending()).toBe(0);
  });
});

describe('isAbsPath / joinWsPath / normRel(跨项目绝对路径)', () => {
  it('isAbsPath:Win 盘符/UNC/Posix 前导斜杠', () => {
    expect(isAbsPath('D:\\a\\b')).toBe(true);
    expect(isAbsPath('D:/a/b')).toBe(true);
    expect(isAbsPath('\\\\server\\share')).toBe(true);
    expect(isAbsPath('/w/root-a/file.ts')).toBe(true);
    expect(isAbsPath('README.md')).toBe(false);
    expect(isAbsPath('dir/a.ts')).toBe(false);
  });

  it('isAbsPath/joinWsPath/remoteAbsOf:远程 ssh:// URI 形态(2026-12-09 树开签双写前缀根修)', () => {
    // 形态谓词:ssh:// 即绝对(joinWsPath 二次 join 不再双写前缀——树开签链 absOf 产物直通)
    expect(isAbsPath('ssh://host_5c0aaa23/root/gitproj/tests/a.py')).toBe(true);
    expect(joinWsPath('ssh://host_5c0aaa23/root/gitproj', 'tests/a.py')).toBe('ssh://host_5c0aaa23/root/gitproj/tests/a.py');
    const joined = joinWsPath('ssh://host_5c0aaa23/root/gitproj', 'tests/a.py');
    expect(joinWsPath('ssh://host_5c0aaa23/root/gitproj', joined)).toBe(joined); // 幂等:二次 join 原样
    // 剥前缀:远端绝对路径(daemon remoteJoin 对 / 开头 q 按远端绝对命中)
    expect(remoteAbsOf('ssh://host_5c0aaa23/root/gitproj/tests/a.py')).toBe('/root/gitproj/tests/a.py');
    expect(remoteAbsOf('/root/gitproj/a.py')).toBe('/root/gitproj/a.py'); // 非该形态原样
    expect(remoteAbsOf('tests/a.py')).toBe('tests/a.py');
    expect(remoteAbsOf('ssh://hostid')).toBe(''); // 畸形无路径段
    expect(remoteAbsOf('ssh://host_x/root/gitproj/')).toBe('/root/gitproj/');
  });

  it('joinWsPath:相对拼绝对;已绝对原样;目录尾斜杠保留', () => {
    expect(joinWsPath('D:\\proj', 'README.md')).toBe('D:\\proj\\README.md');
    expect(joinWsPath('D:\\proj', 'D:\\other\\x.ts')).toBe('D:\\other\\x.ts');
    expect(joinWsPath('/w/root-a', 'dirA/fileA.ts')).toBe('/w/root-a/dirA/fileA.ts');
    expect(joinWsPath('/w/root-a', 'dirA/')).toBe('/w/root-a/dirA/');
  });

  it('normRel:相对剥 ./ 与前导 /;Win 绝对原样', () => {
    expect(normRel('./a/b')).toBe('a/b');
    expect(normRel('/docs/a.png')).toBe('docs/a.png');
    expect(normRel('D:\\proj\\a.ts')).toBe('D:\\proj\\a.ts');
  });

  it('cleanPathInput:剥 ./ 叠层与 file://;绝对/相对保留', () => {
    expect(cleanPathInput('./D:\\proj\\src/')).toBe('D:\\proj\\src/');
    expect(cleanPathInput('././gui/src/')).toBe('gui/src/');
    expect(cleanPathInput('file:///w/a/b')).toBe('/w/a/b');
  });

  it('workspaceOfAbs:最长前缀;斜杠形态混用仍切对 rel;未命中 null', () => {
    const roots = ['D:/ws/demo', 'D:\\ws\\demo\\nested'];
    expect(workspaceOfAbs('D:\\ws\\demo\\src\\', roots)).toEqual({ root: 'D:/ws/demo', rel: 'src' });
    expect(workspaceOfAbs('D:/ws/demo/nested/a.ts', roots)).toEqual({ root: 'D:\\ws\\demo\\nested', rel: 'a.ts' });
    expect(workspaceOfAbs('D:\\ws\\demo', roots)).toEqual({ root: 'D:/ws/demo', rel: '' });
    expect(workspaceOfAbs('D:\\other\\x', roots)).toBeNull();
  });
});

describe('messageTimeMs(气泡/正文尾部消息时间)', () => {
  const now = new Date(2026, 10, 7, 9, 30).getTime();
  it('当天只显时分;昨天=昨天 时分(跨午夜按日历日);更早=月日 时分;非法回退', () => {
    setLanguage('zh');
    expect(messageTimeMs(new Date(2026, 10, 7, 0, 5).getTime(), now)).toBe('00:05');
    expect(messageTimeMs(new Date(2026, 10, 6, 23, 59).getTime(), now)).toBe('昨天 23:59');
    expect(messageTimeMs(new Date(2026, 10, 5, 14, 0).getTime(), now)).toBe('11月5日 14:00');
    expect(messageTimeMs(new Date(2025, 11, 31, 8, 3).getTime(), now)).toBe('12月31日 08:03');
    expect(messageTimeMs(0, now)).toBe('--:--');
    setLanguage('en');
    expect(messageTimeMs(new Date(2026, 10, 6, 14, 0).getTime(), now)).toBe('Yesterday 14:00');
    expect(messageTimeMs(new Date(2026, 10, 5, 14, 0).getTime(), now)).toBe('11/5 14:00');
  });
});


describe('lightFirstPanelRow 顶栏触发点绑定(2026-11-25 报障「后台任务绑定错误,显示到了第一个」)', () => {
  const panel = (rows: string): HTMLElement => {
    const root = document.createElement('div');
    root.innerHTML = `<div class="sx-tab active" data-type="bgtasks"></div>
      <div class="sx-tabbody">${rows}</div>`;
    document.body.appendChild(root);
    return root;
  };
  it('bgtasks: 点亮运行中行(顶栏计数=运行中语义),不点亮列表首行', () => {
    const root = panel(`
      <section class="tb-card" id="r1"><span class="tb-status-dot bg-done"></span></section>
      <section class="tb-card" id="r2"><span class="tb-status-dot bg-running"></span></section>`);
    try {
      lightFirstPanelRow('bgtasks', performance.now() + 100);
      expect(root.querySelector('#r2')!.classList.contains('jump-hl')).toBe(true);
      expect(root.querySelector('#r1')!.classList.contains('jump-hl')).toBe(false);
    } finally {
      root.remove();
    }
  });
  it('bgtasks: 无运行中行 → 回落首行', () => {
    const root = panel(`
      <section class="tb-card" id="r1"><span class="tb-status-dot bg-done"></span></section>
      <section class="tb-card" id="r2"><span class="tb-status-dot bg-failed"></span></section>`);
    try {
      lightFirstPanelRow('bgtasks', performance.now() + 100);
      expect(root.querySelector('#r1')!.classList.contains('jump-hl')).toBe(true);
      expect(root.querySelector('#r2')!.classList.contains('jump-hl')).toBe(false);
    } finally {
      root.remove();
    }
  });
});

describe('isDefaultWorkspaceRow（默认锚行判定单点，2026-12-18 统一收敛）', () => {
  it('daemon isDefault 字段优先（有字段不再看路径）；无字段回落 root ?? slug 末段 default|sunshinex-default*', () => {
    // isDefault 字段为真即默认（root 任意，字段由 daemon isDefaultWorkspaceSlug 单点算出）
    expect(isDefaultWorkspaceRow({ isDefault: true, root: '/w/foo', slug: 'w-foo' })).toBe(true);
    // 无字段回落：root 末段 sunshinex-default 锚 / 旧仓库 default
    expect(isDefaultWorkspaceRow({ root: 'C:\\tmp\\sunshinex-default' })).toBe(true);
    expect(isDefaultWorkspaceRow({ root: '/tmp/sunshinex-default-5898ce7a' })).toBe(true);
    expect(isDefaultWorkspaceRow({ slug: 'default' })).toBe(true);
    // 普通项目行：false
    expect(isDefaultWorkspaceRow({ root: '/w/proj', slug: 'w-proj' })).toBe(false);
    // 带哈希折叠 slug（无斜杠）不能靠 basename 回落命中——依赖 daemon isDefault 字段
    expect(isDefaultWorkspaceRow({ slug: 'C-Users-x-Temp-sunshinex-default-5898ce7a4018' })).toBe(false);
    expect(isDefaultWorkspaceRow({ isDefault: true, slug: 'C-Users-x-Temp-sunshinex-default-5898ce7a4018' })).toBe(true);
  });
});
