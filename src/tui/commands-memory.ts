import * as path from 'path';
import { getLanguage, msg } from '../i18n';
import { MemoryStore } from '../harness/memory/store';
import { resolveMemoryConfig } from '../config/memory-config';
import { scanMemoryText } from '../harness/memory/guards';
import { consolidateMemory } from '../harness/memory/consolidate';
import { isModelSummarizer } from '../harness/context/summarizer';
import { resolveKbEnv } from '../config/env';
import { indexKnowledgeDir } from '../harness/knowledge';
import { idleGuard } from './commands-common';
import type { SessionController } from './session';

// D17 拆分件步3（docs/superpowers/TECH-DEBT-SURVEY.md H1）：持久存储类命令族——memory 六方法 + kbIndex（知识库同为
// 持久库族）函数体迁出，handleSlash 骨架留 session 只做分发；经 ctrl 公开成员访问，不为迁出复制状态。

/** /memory：无参列索引（查看态） */
export function memoryList(ctrl: SessionController): void {
  if (!idleGuard(ctrl, 'memory')) return;
  const store = new MemoryStore(ctrl.root);
  const records = store.list();
  const capacity = store.capacityNotice();
  if (records.length === 0) {
    ctrl.pushNotice([msg('tui.memory.emptyHint'), memoryStateLine(ctrl), ...(capacity ? [capacity] : [])].join('\n'));
    return;
  }
  const lines = records.map((r) => `- ${r.slug} [${r.type}] (${r.created}) ${r.description}`);
  ctrl.pushNotice([msg('tui.memory.listHeader', { count: records.length }), ...lines, memoryStateLine(ctrl), ...(capacity ? [capacity] : [])].join('\n'));
}

/** /memory-add：自由文本内容写入（与自动提取同一写时闸门）；空内容按规格 D2 落统一无法识别文案 */
export function memoryAdd(ctrl: SessionController, rest: string): void {
  if (!idleGuard(ctrl, 'memory-add')) return;
  if (!rest) {
    ctrl.pushNotice(msg('tui.memory.unknownCommand'), 'warn');
    return;
  }
  const store = new MemoryStore(ctrl.root);
  const flagged = scanMemoryText(rest);
  if (flagged) {
    ctrl.pushNotice(msg('tui.memory.addRejected', { flagged }), 'warn');
    return;
  }
  const r = store.add({ type: 'project', description: rest, body: rest });
  if (r.ok) {
    ctrl.pushNotice(msg('tui.memory.added', { slug: r.value.slug }));
  } else if (r.error.code === 'MEMORY_DUPLICATE') {
    ctrl.pushNotice(msg('tui.memory.duplicateRejected', { text: rest }), 'warn');
  } else {
    ctrl.pushNotice(r.error.message, 'error');
  }
}

/** /memory-rm：多选卡批删（规格 D5/D6）：Space 勾选、Enter 批删、Esc 取消零删除；>8 条 filterable 全量卡（渲染层筛选）；翻页统一渲染层滑窗 */
export async function memoryRm(ctrl: SessionController): Promise<void> {
  if (!idleGuard(ctrl, 'memory-rm')) return;
  const store = new MemoryStore(ctrl.root);
  const records = store.list();
  if (records.length === 0) {
    ctrl.pushNotice(msg('tui.memory.emptyHint'), 'warn');
    return;
  }
  const items = records.map((r) => ({ label: r.slug, description: `${r.type} · ${r.description} (${r.created})` }));
  // >8 条切 filterable 卡（规格 D6/D8）：一次问询勾选批删；≤8 条全量直出（翻页由渲染层滑窗承载）
  if (items.length > 8) {
    const answer = await ctrl.askUser({
      question: msg('tui.memory.rmQuestionFiltered'),
      options: items,
      multiple: true,
      filterable: true,
    });
    if (answer.type !== 'selected' || answer.labels.length === 0) {
      ctrl.pushNotice(msg('tui.memory.noneRemoved'));
      return;
    }
    applyMemoryRemoval(ctrl, store, answer.labels);
    return;
  }
  // ≤8 条全量直出（翻页口径统一：滑窗自动翻页由渲染层承载，More…/Back… 跨页累积循环退役）
  const answer = await ctrl.askUser({
    question: msg('tui.memory.rmQuestion'),
    options: items,
    multiple: true,
  });
  if (answer.type !== 'selected') {
    ctrl.pushNotice(msg('tui.memory.noneRemoved'));
    return;
  }
  applyMemoryRemoval(ctrl, store, answer.labels);
}

/** 批删执行面（/memory-rm 两形态共用单点）：去重→逐条删除→回执 */
function applyMemoryRemoval(ctrl: SessionController, store: MemoryStore, picked: string[]): void {
  const unique = [...new Set(picked)];
  if (unique.length === 0) {
    ctrl.pushNotice(msg('tui.memory.noneRemoved'));
    return;
  }
  let ok = 0;
  let fail = 0;
  for (const slug of unique) {
    const r = store.remove(slug);
    if (r.ok) ok += 1;
    else fail += 1;
  }
  const capacity = store.capacityNotice();
  const removedLine = msg('tui.memory.removed', { count: ok }) + (fail > 0 ? msg('tui.memory.removeFailedSuffix', { count: fail }) : '');
  ctrl.pushNotice([removedLine, ...(capacity ? [capacity] : [])].join('\n'));
}

/** /memory-gc：显式整理入口（阈值外 force），与自动整理同一 consolidate 函数 */
export async function memoryGc(ctrl: SessionController): Promise<void> {
  if (!idleGuard(ctrl, 'memory-gc')) return;
  const store = new MemoryStore(ctrl.root);
  if (!isModelSummarizer(ctrl.runtime.harness.model)) {
    ctrl.pushNotice(msg('notice.memory.consolidateNeedsModel'), 'warn');
    return;
  }
  if (store.count() === 0) {
    ctrl.pushNotice(msg('notice.memory.noneConsolidate'), 'warn');
    return;
  }
  await consolidateMemory({ model: ctrl.runtime.harness.model, root: ctrl.root, force: true });
  ctrl.pushNotice(msg('tui.memory.gcDone', { count: store.count() }));
}

/** 记忆开关状态行（/memory 无参列表尾追；外观面双语） */
function memoryStateLine(ctrl: SessionController): string {
  const on = ctrl.memoryOverride ?? resolveMemoryConfig().autoMemory;
  if (ctrl.memoryOverride !== undefined) {
    return ctrl.memoryOverride
      ? msg('tui.memory.stateOverrideOn')
      : msg('tui.memory.stateOverrideOff');
  }
  return on
    ? msg('tui.memory.stateOn')
    : msg('tui.memory.stateOff');
}

/** /kb-index（D28）：显式构建 KB 索引——与 CLI kb-index 子命令共用 knowledge 层单点 indexKnowledgeDir，
 *  索引对目录内全部 md/txt 走真实计费 embedding（用户显式触发，成本可控性由文件数决定）；
 *  经会话装配的同一实例写入，kb_search 本会话即时可见（不因实例过期需重启） */
export async function kbIndex(ctrl: SessionController, dirArg: string): Promise<void> {
  if (!idleGuard(ctrl, 'kb-index')) return;
  const target = dirArg === '' ? ctrl.root : path.resolve(ctrl.root, dirArg);
  ctrl.pushNotice(msg('tui.memory.kbIndexing', { target }));
  let r;
  try {
    r = await indexKnowledgeDir(resolveKbEnv(process.env as Record<string, string | undefined>), ctrl.root, target);
  } catch (e) {
    ctrl.pushNotice(msg('tui.memory.kbFailed', { error: e instanceof Error ? e.message : String(e) }), 'error');
    return;
  }
  if (!r.ok) {
    if (r.reason === 'not-configured') {
      // 缺失清单的并写分隔符随语言（en ', ' / zh '、'），与源模板各嵌自己的 join 同口径
      const missing = getLanguage() === 'zh' ? r.missing.join('、') : r.missing.join(', ');
      ctrl.pushNotice(msg('tui.memory.kbNotConfigured', { missing }), 'warn');
    } else {
      ctrl.pushNotice(msg('cli.kbIndex.notDirectory', { dir: r.dir }), 'error');
    }
    return;
  }
  ctrl.pushNotice(msg('tui.memory.kbBuilt', { chunks: r.chunks, backend: r.backend, dataDir: r.dataDir }));
}
