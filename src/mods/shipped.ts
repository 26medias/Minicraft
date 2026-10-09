/**
 * The packs compiled into the game: a hand-edited import list. A shipped pack's id range is inside 1100–64999
 * (ruling A15) and its folder is `mods/<name>/`. None ships yet (ruling A8), so this list is empty.
 *
 *   import siege from '../../mods/siege/pack';
 *   export const SHIPPED_PACKS: readonly PackDef[] = [siege];
 */
import type { PackDef } from './types';

export const SHIPPED_PACKS: readonly PackDef[] = [];
