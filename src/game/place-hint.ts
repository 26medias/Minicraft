/**
 * The count-0 hint (playtest: placing a block at count 0 gave only a grey slot and a soft "nope"). In an earn world the first refused place
 * of each block name in a session shows this toast once. It is NOT the 'cheat' kind: that kind replaces the toast before it.
 */
export const NO_COUNT_HINT = 'Make it first. Press I.';

/**
 * True the first time `name` is seen, and then it is in `seen`; false after. `seen` is the session's set, owned by the caller (main.ts).
 * The caller checks the world: only an earn world asks.
 */
export function shouldHintNoCount(seen: Set<string>, name: string): boolean {
	if (seen.has(name)) return false;
	seen.add(name);
	return true;
}
