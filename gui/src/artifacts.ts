/** 产物共享面（spec §3.2;kind 化改宗——内核登记点 src/types.ts Artifact,
 *  gui 侧同形局部声明不引,惯例同 ChangeFile）：file/url/command 三类判别 + 类目标签 */
import { t } from './i18n';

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

const KIND_LABELS: Readonly<Record<string, { en: string; zh: string }>> = {
  md: { en: 'Document', zh: '文档' }, txt: { en: 'Document', zh: '文档' }, pdf: { en: 'Document', zh: '文档' }, rst: { en: 'Document', zh: '文档' }, docx: { en: 'Document', zh: '文档' }, doc: { en: 'Document', zh: '文档' },
  png: { en: 'Image', zh: '图片' }, jpg: { en: 'Image', zh: '图片' }, jpeg: { en: 'Image', zh: '图片' }, webp: { en: 'Image', zh: '图片' }, gif: { en: 'Image', zh: '图片' }, svg: { en: 'Image', zh: '图片' },
  xlsx: { en: 'Spreadsheet', zh: '表格' }, xls: { en: 'Spreadsheet', zh: '表格' }, csv: { en: 'Spreadsheet', zh: '表格' }, tsv: { en: 'Spreadsheet', zh: '表格' },
  pptx: { en: 'Slides', zh: '演示' }, ppt: { en: 'Slides', zh: '演示' },
  json: { en: 'Data', zh: '数据' }, yaml: { en: 'Data', zh: '数据' }, yml: { en: 'Data', zh: '数据' }, toml: { en: 'Data', zh: '数据' }, xml: { en: 'Data', zh: '数据' },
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
  if (a.kind === 'url') return t('Website', '网站');
  if (a.kind === 'command') return t('Command', '命令');
  const ext = extOf(a.path);
  if (ext === undefined) return t('File', '文件');
  // 声明面不限交付物白名单（历史/自定义路径可含任意扩展名）：未知扩展名回落通用文件类目，不崩
  const label = hasOwn(KIND_LABELS, ext) ? KIND_LABELS[ext] : undefined;
  return label === undefined
    ? `${t('File', '文件')} · ${ext.toUpperCase()}`
    : `${t(label.en, label.zh)} · ${ext.toUpperCase()}`;
}

/** 卡面第一行:原始名称(「展示原本的名称」——网址=完整地址,命令=完整命令,
 *  file=文件基名;声明 title 不再抢占首行) */
export function artifactTitleOf(a: Artifact): string {
  if (a.kind === 'url') return a.url;
  if (a.kind === 'command') return a.command;
  return a.path.replaceAll('\\', '/').split('/').pop() ?? a.path;
}
