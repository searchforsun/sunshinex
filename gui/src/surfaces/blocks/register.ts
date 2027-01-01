import { lazy } from 'react';
import { registerBlockRenderer } from '../../pages/chat/md-blocks';

const A2uiBlockLazy = lazy(() => import('./A2uiBlock').then((m) => ({ default: m.A2uiBlock })));

let registered = false;

export function registerA2uiBlock(): void {
  if (registered) return;
  registered = true;
  registerBlockRenderer({
    id: 'a2ui',
    match: (info) => (info.lang ?? '').toLowerCase() === 'a2ui',
    streaming: 'incremental',
    Component: A2uiBlockLazy,
  });
}
