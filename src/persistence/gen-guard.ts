import { isKnownGen } from '../engine/world/generation';

/** One short message a child can hand to a parent (planet spec §A6; wording from the gate-2 player review). */
export const NEWER_GAME_MESSAGE = 'This world needs a newer game. Ask a grown-up to reload.';

/** True when a loaded record names a generator this bundle does not have. */
export function unknownGen(meta: { genVersion?: unknown } | null | undefined): boolean {
	return !!meta && !isKnownGen(meta.genVersion);
}
