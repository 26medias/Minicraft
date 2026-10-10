/**
 * The packs compiled into the game: a hand-edited import list. A shipped pack's id range is inside 1100–64999
 * (ruling A15) and its folder is `mods/<name>/`. `SHIPPED_ALL` is the list; `SHIPPED_PACKS` is what the rest of the code reads.
 *
 * The no-ship guard (spec B §10.2): `SHIPPED_PACKS` is EMPTY when `__MC_NO_SHIPPED__` is true (a Vite or vitest `define`, or a
 * global set by a script) or when the environment variable `MC_NO_SHIPPED` is `1` (read behind a `typeof process` guard, because
 * a browser has no `process`). A script with static imports evaluates this file before any of its own code can set a global, so
 * the env variable is the way to ask for "the game as it was before any pack shipped". Three callers use it: `build-atlas` (the
 * atlas golden), `capture-nopack-golden` and the tests that compare with `nopack.golden.json`.
 */
import siege from '../../mods/siege/pack';
import type { PackDef } from './types';

// Local declarations on purpose (like devpack.ts): the root tsconfig has no node types, and a browser has no `process`.
declare const __MC_NO_SHIPPED__: boolean;
declare const process: { env?: Record<string, string | undefined> } | undefined;

/** True when the caller asked for the game without its shipped packs. */
function noShipped(): boolean {
	if (typeof __MC_NO_SHIPPED__ !== 'undefined' && __MC_NO_SHIPPED__) return true;
	return typeof process !== 'undefined' && process?.env?.MC_NO_SHIPPED === '1';
}

/** The hand-edited list of shipped packs. Nothing else reads it: use `SHIPPED_PACKS`. */
export const SHIPPED_ALL: readonly PackDef[] = [siege];

export const SHIPPED_PACKS: readonly PackDef[] = noShipped() ? [] : SHIPPED_ALL;
