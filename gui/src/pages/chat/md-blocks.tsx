import { createContext } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import type { Connection } from '../../connection';

/** 围栏信息（md-render 提取单点产物）。 */
export interface FenceInfo {
  lang?: string;
  code: string;
}

/** 嵌入块作用域：EntryViews 注入（offsetBase=流式分块在原文中的绝对起点；静态整篇为 0）。 */
export interface MdBlockScope {
  entryKey: string;
  viewScope?: string;
  sessionId?: string;
  /** 会话持久身份键（journalId ?? sessionId；A2UI 会话级 SurfaceManager 身份域） */
  sessionKey?: string;
  offsetBase?: number;
  /** 连接实例：动态 HTML 块读取沙箱代理 origin */
  conn?: Connection;
  /** 动态 HTML 块宿主确认后提交普通用户轮次（与 Chat.submitPlainText 同源） */
  onSubmitPlain?: (text: string) => Promise<void>;
}

export const MdBlockScopeContext = createContext<MdBlockScope>({ entryKey: '' });
/** 流式草稿态（尾块生成中）；A2UI 增量消费/占位用，静态块恒 false。 */
export const MdBlockDraftContext = createContext(false);

export interface MdBlockRenderProps {
  info: FenceInfo;
  draft: boolean;
  blockKey: string;
}

export type MdBlockStreaming = 'fade' | 'live' | 'after-close' | 'incremental';

export interface MdBlockRenderer {
  id: string;
  match(info: FenceInfo): boolean;
  streaming: MdBlockStreaming;
  Component: ComponentType<MdBlockRenderProps> | LazyExoticComponent<ComponentType<MdBlockRenderProps>>;
}

const renderers: MdBlockRenderer[] = [];

export function registerBlockRenderer(renderer: MdBlockRenderer): void {
  if (renderers.some((r) => r.id === renderer.id)) {
    throw new Error(`duplicate block renderer: ${renderer.id}`);
  }
  renderers.push(renderer);
}

export function resolveBlockRenderer(info: FenceInfo): MdBlockRenderer | undefined {
  return renderers.find((r) => r.match(info));
}
