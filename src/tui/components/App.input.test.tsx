import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { render } from '../test-ink';
import { App } from './App';
import { SessionController } from '../session';
import { ScriptedAdapter } from '../../model/adapter';
import { initialRetained } from '../ui-state';

// 技能池钉定(隔离):斜杠补全池=内置命令+技能目录——不钉即混入本机全局技能(brainstorming 等),
// 循环邻位随机器技能增减漂移(真机:「池末位回环 /help」断言假红)。空目录=纯内置池,断言确定性
process.env.SUNSHINEX_USER_SKILLS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp-skills-'));
// 用户级兼容根(.claude 等)随 homeDir() 一并扫入补全池——HOME 钉 tmp 全用户根隔离(与 SlashMenu 同惯例)
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp-home-'));

test('App：Tab 斜杠补全为完整命令 + 空格，再次 Tab 循环到下一命令', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp1-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"x"}']) });
    const { lastFrame, write, unmount } = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} />);
    await new Promise((r) => setTimeout(r, 200));
    write('/ne');
    await new Promise((r) => setTimeout(r, 150));
    write('\t');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /\/new /, 'Tab 应补全 /ne 为 /new ');
    write('\t'); // 已是完整命令，循环到下一命令
    await new Promise((r) => setTimeout(r, 150));
    // /resume 登记在 /new 之后：循环邻位由 /compact 变为 /resume（SLASH_COMMANDS 序 /new → /resume → /compact）
    assert.match(lastFrame() ?? '', /\/resume /, '再次 Tab 应循环到下一命令');
    // 池末位 exact 回环首位（A11 钉，随纯函数用例退役移植到内联行为）：/memory-off 为内置池末位
    write('\u001B'); // Esc 清空输入（空闲态有输入即清空，历史指针复位）
    await new Promise((r) => setTimeout(r, 150));
    write('/memory-off');
    await new Promise((r) => setTimeout(r, 150));
    write('\t');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /\/init /, '池末位 exact 应回环补全首位 /init(2026-12-26 功能命令在前)');
    // 无候选（旧「无候选 undefined」钉的等价判别）：未命中词 Tab 不改写缓冲
    write('\u001B');
    await new Promise((r) => setTimeout(r, 150));
    write('/xyz');
    await new Promise((r) => setTimeout(r, 150));
    write('\t');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ \/xyz▊/, '无候选 Tab 不得改写缓冲');
    unmount();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('App：↑↓ 历史导航回填已提交输入', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp2-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"x"}']) });
    const { lastFrame, write, unmount } = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} />);
    await new Promise((r) => setTimeout(r, 200));
    write('任务甲');
    await new Promise((r) => setTimeout(r, 150));
    write('\r');
    await new Promise((r) => setTimeout(r, 200));
    write('任务乙');
    await new Promise((r) => setTimeout(r, 150));
    write('\r');
    await new Promise((r) => setTimeout(r, 200));
    write('\u001B[A'); // ↑ 回填上一条
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ 任务乙/, '↑ 应回填最近一条历史');
    write('\u001B[A'); // 再 ↑ 更早一条
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ 任务甲/, '再 ↑ 应回填更早历史');
    write('\u001B[B'); // ↓ 前进
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ 任务乙/, '↓ 应前进到下一条');
    // 清空复位（2026-10-02 交互统一）：召回后 Esc 清空输入，历史指针须回 -1——再 ↑ 取最新一条，
    // 不残留召回位（旧实现 ↑ 会拿到更早一条=清空后历史错位）
    write('\u001B[A'); // ↑ 回填「任务甲」（此时指针在乙）
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ 任务甲/, '前置：再 ↑ 回到最早一条');
    write('\u001B'); // Esc 清空输入
    await new Promise((r) => setTimeout(r, 150));
    write('\u001B[A'); // ↑ 应取最新（任务乙）而非残留位的更早条
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ 任务乙/, '清空后 ↑ 取最新一条（histIdx 已复位）');
    unmount();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('App：行尾反斜杠续行（Enter 不提交而是换行）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp3-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"x"}']) });
    const { write, unmount } = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} />);
    await new Promise((r) => setTimeout(r, 200));
    write('第一行\\');
    await new Promise((r) => setTimeout(r, 150));
    write('\r'); // 续行，不提交
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(ctrl.getState().messages.filter((m) => m.role === 'user').length, 0, '续行 Enter 不应提交');
    unmount();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('App：Shift+Enter（\\x1b\\r）输入框内换行不提交（多行缓冲）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp5-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"x"}']) });
    const { write, lastFrame, unmount } = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} />);
    await new Promise((r) => setTimeout(r, 200));
    write('第一行');
    await new Promise((r) => setTimeout(r, 150));
    write('\u001B\r'); // Alt+Enter / 终端绑定的 Shift+Enter（\x1b\r）
    await new Promise((r) => setTimeout(r, 150));
    write('第二行');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(ctrl.getState().messages.filter((m) => m.role === 'user').length, 0, '换行键不应提交');
    const frame = lastFrame() ?? '';
    assert.ok(frame.includes('第一行') && frame.includes('第二行'), '两行同框（多行缓冲）');
    unmount();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('App：←→ 光标移动，输入落在光标处', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp4-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"x"}']) });
    const { lastFrame, write, unmount } = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} />);
    await new Promise((r) => setTimeout(r, 200));
    write('ab');
    await new Promise((r) => setTimeout(r, 150));
    write('\u001B[D'); // ← 到 b 前
    await new Promise((r) => setTimeout(r, 150));
    write('X');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ aX▊b/, '← 后输入应插在光标处（▊ 为光标）');
    write('\u001B[C'); // → 回到末尾
    await new Promise((r) => setTimeout(r, 150));
    write('C');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ aXbC/, '→ 后输入应接在末尾');
    unmount();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('App：Home/End 序列与 Ctrl+A/E 定位首尾', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp5-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"x"}']) });
    const { lastFrame, write, unmount } = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} />);
    await new Promise((r) => setTimeout(r, 200));
    write('abc');
    await new Promise((r) => setTimeout(r, 150));
    write('\u001B[H'); // Home
    await new Promise((r) => setTimeout(r, 150));
    write('Z');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ Z▊abc/, 'Home 后输入应落在行首');
    write('\u001B[F'); // End
    await new Promise((r) => setTimeout(r, 150));
    write('D');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ ZabcD/, 'End 后输入应接在行尾');
    write('\u0005'); // Ctrl+E（同 End）
    await new Promise((r) => setTimeout(r, 150));
    write('W');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ ZabcDW/, 'Ctrl+E 后输入应接在行尾');
    write('\u0001'); // Ctrl+A（同 Home）
    await new Promise((r) => setTimeout(r, 150));
    write('Y');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ Y▊ZabcDW/, 'Ctrl+A 后输入应落在行首');
    unmount();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('App：⌦ 删除光标处字符，退格删除光标前字符', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp6-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"x"}']) });
    const { lastFrame, write, unmount } = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} />);
    await new Promise((r) => setTimeout(r, 200));
    write('abc');
    await new Promise((r) => setTimeout(r, 150));
    write('\u001B[D');
    await new Promise((r) => setTimeout(r, 150));
    write('\u001B[D'); // 光标在 b 前
    await new Promise((r) => setTimeout(r, 150));
    write('\u001B[3~'); // ⌦ 删 b，光标不动
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ a▊c/, '⌦ 应删除光标处字符');
    write('\u007F'); // 退格删 a
    await new Promise((r) => setTimeout(r, 150));
    assert.match(lastFrame() ?? '', /❯ ▊c/, '退格应删除光标前字符');
    unmount();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('App：retain 现场跨重挂保留（输入缓冲与历史不丢）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-inp7-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"x"}']) });
    const retain = initialRetained();
    const first = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} retain={retain} />);
    await new Promise((r) => setTimeout(r, 200));
    first.write('携带内容');
    await new Promise((r) => setTimeout(r, 150));
    first.write('\r');
    await new Promise((r) => setTimeout(r, 200));
    first.write('草稿');
    await new Promise((r) => setTimeout(r, 150));
    first.unmount();
    // 模拟 resize 重挂：同一 retain 传入新实例
    const second = render(<App controller={ctrl} banner={{ version: '1.0.0', model: 'm', root: tmp }} retain={retain} />);
    await new Promise((r) => setTimeout(r, 200));
    assert.match(second.lastFrame() ?? '', /❯ 草稿/, '重挂后输入缓冲应从 retain 恢复');
    second.write('\u001B[A');
    await new Promise((r) => setTimeout(r, 150));
    assert.match(second.lastFrame() ?? '', /❯ 携带内容/, '重挂后输入历史应从 retain 恢复');
    second.unmount();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
