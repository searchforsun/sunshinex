import { Suspense, lazy } from 'react';
import { t } from '../../i18n';
import type { Connection } from '../../connection-api';

const McpAppHostLazy = lazy(() => import('./McpAppHost').then((m) => ({ default: m.McpAppHost })));

export interface McpAppBlockProps {
  readonly server: string;
  readonly resourceUri: string;
  readonly conn: Connection;
  readonly sessionId: string;
  readonly toolInput?: Record<string, unknown>;
  readonly toolResult?: { text: string; ok: boolean };
  readonly onSubmitMessage?: (text: string) => Promise<void>;
}

/** 正文内 MCP Apps 交互块（独立于工具行折叠，按需懒加载沙箱宿主） */
export function McpAppBlock({ server, resourceUri, conn, sessionId, toolInput, toolResult, onSubmitMessage }: McpAppBlockProps): JSX.Element {
  return (
    <Suspense fallback={<div className="sx-mcp-app-loading" role="status">{t('Loading interactive app...', '正在加载交互应用...')}</div>}>
      <McpAppHostLazy
        server={server}
        resourceUri={resourceUri}
        conn={conn}
        sessionId={sessionId}
        toolInput={toolInput}
        toolResult={toolResult}
        onSubmitMessage={onSubmitMessage}
      />
    </Suspense>
  );
}
