import { SUNSHINE_INPUT_COMPONENTS } from './views-input';
import { SUNSHINE_LAYOUT_COMPONENTS } from './views-layout';
import { SUNSHINE_MEDIA_COMPONENTS } from './views-media';
import { SUNSHINE_BASIC_FUNCTIONS } from './functions';

export const SUNSHINE_BASIC_COMPONENTS = [
  ...SUNSHINE_MEDIA_COMPONENTS,
  ...SUNSHINE_LAYOUT_COMPONENTS,
  ...SUNSHINE_INPUT_COMPONENTS,
];
export { SUNSHINE_BASIC_FUNCTIONS };
