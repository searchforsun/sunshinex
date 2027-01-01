import { lazy } from 'react';
import { registerBlockRenderer } from '../../pages/chat/md-blocks';
import { HTML_APP_LANG } from './html-runtime';

const HtmlAppBlockLazy = lazy(() => import('./HtmlAppBlock').then((m) => ({ default: m.HtmlAppBlock })));

let registered = false;

export function registerHtmlAppBlock(): void {
  if (registered) return;
  registered = true;
  registerBlockRenderer({
    id: 'html-app',
    match: (info) => (info.lang ?? '').toLowerCase() === HTML_APP_LANG,
    streaming: 'incremental',
    Component: HtmlAppBlockLazy,
  });
}
