/**
 * Packs that exist but do not ship yet (spec B §10.2). They are compiled in only under the dev flag, next to the test pack, so the
 * root test project (flag true) has their blocks, recipes and tracked rows while a production build has none of them.
 *
 *   - `ACTIVE_PACKS` (registry.ts) = `SHIPPED_PACKS` plus, when `DEVPACK`, the test pack and these.
 *   - `isDevPack` (= not shipped) is true for them, so a missing tile on the normal atlas is tolerated.
 *   - The pack check treats them as SHIPPED packs: ids inside 1100-64999. The dev range 65000-65099 is the test pack's alone.
 *
 * Each pack keeps the one-pure-function shape of the test pack's file, so a production build drops it (`scripts/check-dist.ts`).
 * Slice B5 moves `siege` from this list to `shipped.ts`.
 */
import siege from '../../mods/siege/pack';
import type { PackDef } from './types';

export const PENDING_PACKS: readonly PackDef[] = [siege];
