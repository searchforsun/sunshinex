import { BASIC_FUNCTIONS, OpenUrlApi, createFunctionImplementation } from '@a2ui/web_core/v1_0';
import { openExternalUrl } from '../../../ui-util';
import { hostOfSurface } from '../../host-bridge';

const SunshinexOpenUrl = createFunctionImplementation(OpenUrlApi, (args, context) => {
  const url = String(args.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('openUrl allows http/https URLs only');
  }
  const host = hostOfSurface(context.surface);
  if (host !== undefined) host.openUrl(url);
  else openExternalUrl(url);
});

export const SUNSHINE_BASIC_FUNCTIONS = BASIC_FUNCTIONS.map((fn) => (fn.name === 'openUrl' ? SunshinexOpenUrl : fn));
