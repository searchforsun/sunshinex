import { Bot } from 'lucide-react';
import { extAgentIdOfLabel } from '../ext-agent-logos';
import { extAgentLogoOf } from '../settings/ExternalAgentsPane';

/**
 * 子智能体/团队成员图标单点（会话呈现面）：
 * - `external` = 外置智能体条目 id（事件盖戳/快照/账本直带）；`label` = 会话级映射表查询（只持名字的旧面）
 * - 命中预置产品 -> 官方裸字形 SVG（currentColor，随宿主字号槽）；未命中/内置 fork -> lucide Bot
 */
/** 产品 logo 原文 -> CSS mask data URI（输入框高亮层零偏移图标槽复用同一官方字形） */
export function agentLogoMaskUrl(svg: string): string {
  const black = svg.replace(/currentColor/g, '#000').replace(/<title>[\s\S]*?<\/title>/g, '');
  return `url("data:image/svg+xml,${encodeURIComponent(black)}")`;
}

export function AgentLogo({
  external,
  label,
  size = 14,
  strokeWidth = 1.75,
  className,
}: {
  external?: string;
  label?: string;
  size?: number;
  strokeWidth?: number;
  className?: string;
}): JSX.Element {
  const id = external ?? extAgentIdOfLabel(label);
  const svg = extAgentLogoOf(id);
  if (svg !== undefined) {
    return (
      <span
        className={`sx-ext-logo sx-ext-logo-inline${className !== undefined ? ` ${className}` : ''}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }
  return <Bot size={size} strokeWidth={strokeWidth} aria-hidden="true" className={className} />;
}
