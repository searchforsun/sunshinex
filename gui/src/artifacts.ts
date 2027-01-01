/** 产物共享面（spec §3.2;kind 化改宗——内核登记点 src/types.ts Artifact,
 *  gui 侧同形局部声明不引,惯例同 ChangeFile）：file/url/command 三类判别 + 类目标签。
 *  类目词走词库键查表(P4b 批12):扩展名 → artifacts.kind.*(Image 复用 provider.capability.image) */
import { msg, type MessageKey } from './i18n';

export type ArtifactSource = 'write' | 'edit' | 'bash' | 'tool';

export type Artifact =
  | { kind: 'file'; path: string; source: ArtifactSource; callId?: string; title?: string; desc?: string }
  | { kind: 'url'; url: string; source: 'tool'; title?: string; desc?: string }
  | { kind: 'command'; command: string; source: 'tool'; title?: string; desc?: string };

/** 产物身份键（合流/去重单点,与内核 artifactKey 同形） */
export function artifactKey(a: Artifact): string {
  if (a.kind === 'file') return `f:${a.path.replaceAll('\\', '/')}`;
  if (a.kind === 'url') return `u:${a.url}`;
  return `c:${a.command.trim()}`;
}

/** 产物库聚合行（GET /session/:id/artifacts items 直映） */
export type ArtifactRow = Artifact & { runSeq: number; endedTs?: number };

/** 全局最近产物行（GET /artifacts/recent items）:会话归属+根供全局搜索直接打开 */
export type RecentArtifactRow = ArtifactRow & { root: string; journalId: string; sessionTitle?: string; updatedAt: number };

const KIND_LABELS: Readonly<Record<string, MessageKey>> = {
  md: 'artifacts.kind.document', txt: 'artifacts.kind.document', pdf: 'artifacts.kind.document', rst: 'artifacts.kind.document', docx: 'artifacts.kind.document', doc: 'artifacts.kind.document',
  png: 'provider.capability.image', jpg: 'provider.capability.image', jpeg: 'provider.capability.image', webp: 'provider.capability.image', gif: 'provider.capability.image', svg: 'provider.capability.image',
  xlsx: 'artifacts.kind.spreadsheet', xls: 'artifacts.kind.spreadsheet', csv: 'artifacts.kind.spreadsheet', tsv: 'artifacts.kind.spreadsheet',
  pptx: 'artifacts.kind.slides', ppt: 'artifacts.kind.slides',
  json: 'artifacts.kind.data', yaml: 'artifacts.kind.data', yml: 'artifacts.kind.data', toml: 'artifacts.kind.data', xml: 'artifacts.kind.data',
};

/** 原型链免疫直查(SDD T8 修复轮 2 裁定:属性读取同样走原型链,in 与 [ext]!==undefined 等价,
 *  constructor/__proto__ 等全小写原型成员名会两侧误判——须 hasOwnProperty.call) */
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

export function extOf(relPath: string): string | undefined {
  const base = relPath.replaceAll('\\', '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : undefined;
}

export function isDeliverablePath(relPath: string): boolean {
  const ext = extOf(relPath);
  return ext !== undefined && hasOwn(KIND_LABELS, ext);
}

/** file 类「类目 · 大写扩展名」标签；url/command 走 kind 词。始终有值(三类各有标签) */
export function artifactKindLabel(a: Artifact): string {
  if (a.kind === 'url') return msg('artifacts.kind.website');
  if (a.kind === 'command') return msg('common.field.command');
  const ext = extOf(a.path);
  if (ext === undefined) return msg('artifacts.kind.file');
  // 声明面不限交付物白名单（历史/自定义路径可含任意扩展名）：未知扩展名回落通用文件类目，不崩
  const label = hasOwn(KIND_LABELS, ext) ? KIND_LABELS[ext] : undefined;
  return label === undefined
    ? `${msg('artifacts.kind.file')} · ${ext.toUpperCase()}`
    : `${msg(label)} · ${ext.toUpperCase()}`;
}

/** 卡面第一行:原始名称(「展示原本的名称」——网址=完整地址,命令=完整命令,
 *  file=文件基名;声明 title 不再抢占首行) */
export function artifactTitleOf(a: Artifact): string {
  if (a.kind === 'url') return a.url;
  if (a.kind === 'command') return a.command;
  return a.path.replaceAll('\\', '/').split('/').pop() ?? a.path;
}
