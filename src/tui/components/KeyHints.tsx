import { msg } from '../../i18n';
import { Text } from 'ink';
import { displayWidth } from '../text-band';
import type { TuiState } from '../session';

/**
 * 恒驻键提示条（所有交互处显示快捷键、按状态切换、一眼可见；样式定版
 * 不要 icon、不要冗余、不要高亮、统一系统提示色）：单行纯暗灰文本（键名与动作词同色，无前缀
 * 图标、无粗体、无反色底）。条目按状态由 keyHintsFor 矩阵给出（纯函数可单测），超宽按优先序截断
 * （排序即优先级，首位恒保留）。
 * 帧高纪律：本条恒 1 行，调用方（App previewCap / ChildInspector textCap）必须计入 chrome 实账。
 */

interface KeyHintItem {
  key: string;
  action: string;
}

interface KeyHintsView {
  items: KeyHintItem[];
}

/** 键提示矩阵单点：状态 → 条目（排序即截断优先序，首位最关键恒保留）。
 *  模态卡（审批/计划/问询）在场返回 undefined=条退场——卡内自带 hint，避免双显。
 *  冗余纪律：与输入框占位符重复的引导（/help、Enter 发送）不进本条。 */
export function keyHintsFor(s: {
  status: TuiState['status'];
  approval?: unknown;
  question?: unknown;
  pauseConfirm?: boolean;
  browse?: boolean;
  /** 任务视图（Ctrl+T，P2 spec §10.3）接管——与 browse 互斥（键判定序保证，帧面至多其一在场） */
  board?: boolean;
  /** 等待队列管理面板（Ctrl+Q，P5 spec §12.3）接管——轻模态，与 browse/board 判定序互斥 */
  queue?: boolean;
  inspect?: boolean;
  /** live 全屏（正在跑的子智能体）——Ctrl+C 作用域=停此子智能体；archived 回看只读无此键 */
  inspectLive?: boolean;
  menuVisible?: boolean;
  hasChildren?: boolean;
}): KeyHintsView | undefined {
  // 模态卡在场：条退场（卡 hint 承载）
  if (s.approval !== undefined && s.approval !== null) return undefined;
  if (s.question !== undefined && s.question !== null) return undefined;
  if (s.status === 'awaiting-approval' || s.status === 'awaiting-plan' || s.status === 'awaiting-question') return undefined;
  // 暂停确认（两次 Ctrl+C 第一段）：live 全屏挂卡的确认动作=停此子智能体（非主任务中断）——与 App 分发层作用域一致
  if (s.pauseConfirm) {
    if (s.inspectLive) {
      return {
        items: [
          { key: msg('tui.hints.pressAgain'), action: msg('tui.hints.stopSubagent') },
          { key: 'Esc', action: msg('tui.hints.keepRunning') },
        ],
      };
    }
    return {
      items: [
        { key: msg('tui.hints.pressAgain'), action: msg('tui.hints.pause') },
        { key: 'Esc', action: msg('tui.hints.keepRunning') },
      ],
    };
  }
  // 子智能体浏览接管
  if (s.browse) {
    return {
      items: [
        { key: '↑↓', action: msg('tui.hints.move') },
        { key: 'Enter', action: msg('tui.hints.inspect') },
        { key: 'Esc', action: msg('tui.hints.exit') },
      ],
    };
  }
  if (s.board) {
    return {
      items: [
        { key: '↑↓', action: msg('tui.hints.move') },
        { key: 'Esc', action: msg('tui.hints.exit') },
      ],
    };
  }
  // 等待队列面板接管（Ctrl+Q，P5）：六操作+排序；超宽按序截断（编辑/删除/发送优先）
  if (s.queue) {
    return {
      items: [
        { key: '↑↓', action: msg('tui.hints.move') },
        { key: 'E', action: msg('tui.hints.edit') },
        { key: 'D', action: msg('tui.hints.delete') },
        { key: 'N', action: msg('tui.hints.sendNow') },
        { key: 'I', action: msg('tui.hints.insert') },
        { key: 'F', action: msg('tui.hints.toFront') },
        { key: 'Ctrl+↑↓', action: msg('tui.hints.reorder') },
        { key: 'Esc', action: msg('tui.hints.exit') },
      ],
    };
  }
  // 子智能体全屏视图：head 只留元数据，键提示由本条承载；live 的 Ctrl+C=两次确认停此子智能体，归档回看只读无此键
  if (s.inspect) {
    return s.inspectLive
      ? {
          items: [
            { key: 'Tab', action: msg('tui.hints.timeline') },
            { key: 'Ctrl+C', action: msg('tui.hints.stop') },
            { key: 'Esc', action: msg('tui.hints.exit') },
          ],
        }
      : {
          items: [
            { key: 'Tab', action: msg('tui.hints.timeline') },
            { key: 'Esc', action: msg('tui.hints.exit') },
          ],
        };
  }
  // 运行中：暂停（两次 Ctrl+C）· 待办展开 · 最近轮详情（子智能体在场追加浏览；任务视图常驻可进——
  // 板投影运行期经 task-* 事件持续更新）
  if (s.status === 'running') {
    const items: KeyHintItem[] = [
      { key: 'Ctrl+C', action: msg('tui.hints.pause') },
      { key: 'Shift+Enter', action: msg('tui.hints.newline') },
      { key: 'Ctrl+V', action: msg('tui.hints.pasteImage') },
      { key: 'Tab', action: msg('tui.hints.todo') },
      { key: 'Ctrl+O', action: msg('tui.hints.detail') },
    ];
    if (s.hasChildren) items.push({ key: 'Ctrl+B', action: msg('tui.hints.subagents') });
    items.push({ key: 'Ctrl+T', action: msg('tui.hints.tasks') });
    items.push({ key: 'Ctrl+Q', action: msg('tui.hints.queued') });
    return { items };
  }
  // 空闲/出错 + 斜杠菜单在场：面板键（Enter 执行不进条——占位符已引导）
  if (s.menuVisible) {
    return {
      items: [
        { key: '↑↓', action: msg('tui.hints.move') },
        { key: 'Tab', action: msg('tui.hints.complete') },
      ],
    };
  }
  // 空闲/出错缺省（/help 由输入框占位符承载；Tab 补全只在斜杠菜单态提示——空闲无 / 前缀时 Tab 实际
  // 是折叠历史视图，缺省条写「Tab 补全」即误导，故撤出）
  return {
    items: [
      { key: 'Shift+Enter', action: msg('tui.hints.newline') },
      { key: '↑', action: msg('tui.hints.history') },
      { key: 'Ctrl+V', action: msg('tui.hints.pasteImage') },
      { key: 'Ctrl+B', action: msg('tui.hints.subagents') },
      { key: 'Ctrl+T', action: msg('tui.hints.tasks') },
      { key: 'Ctrl+Q', action: msg('tui.hints.queued') },
    ],
  };
}

/** 宽度适配（纯函数）：贪心保留能放进一行的条目（条目 + 分隔符），首位恒保留（最关键键不被截掉） */
export function fitHints(items: KeyHintItem[], columns: number): KeyHintItem[] {
  const budget = Math.max(12, columns - 2); // 左右留白
  const sep = 3; // ' · '
  const width = (it: KeyHintItem): number => displayWidth(`${it.key} ${it.action}`);
  const out: KeyHintItem[] = [];
  let used = 0;
  for (const it of items) {
    const add = out.length === 0 ? width(it) : sep + width(it);
    if (out.length > 0 && used + add > budget) break; // 超预算即止（后续更低优先级不再考察）
    used += add;
    out.push(it);
  }
  return out.length > 0 ? out : [items[0]!];
}

export function KeyHints({ items, columns }: { items: KeyHintItem[]; columns: number }): JSX.Element {
  const fitted = fitHints(items, columns);
  return (
    // 统一系统提示色：整行暗灰，键名与动作词同色同权重——无 icon、无粗体、无反色底
    <Text dimColor>
      {/* 首列空格与 StatusBar 同缩进（状态栏 head 自带前导空格、budget columns-1）——底缘两行左缘对齐 */}
      {' ' + fitted.map((it) => `${it.key} ${it.action}`).join(' · ')}
    </Text>
  );
}
