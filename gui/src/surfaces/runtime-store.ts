import { LruMap } from '../lru-map';
import { SurfaceBlockController, type SurfaceBlockControllerOptions } from './block-controller';

const STORE_CAP = 32;
const controllers = new LruMap<string, SurfaceBlockController>(STORE_CAP, (_key, controller) => controller.dispose());

export function acquireSurfaceBlock(key: string, opts: SurfaceBlockControllerOptions): SurfaceBlockController {
  const existing = controllers.get(key);
  if (existing !== undefined) {
    existing.updateHost(opts.origin, opts.bridge);
    return existing;
  }
  const created = new SurfaceBlockController(opts);
  controllers.set(key, created);
  return created;
}

export function surfaceBlockStoreSize(): number {
  return controllers.size;
}

export function resetSurfaceBlockStoreForTest(): void {
  for (const [, controller] of controllers.entries()) controller.dispose();
  controllers.clear();
}
