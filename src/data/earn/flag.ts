/**
 * The one switch of the earn rule (earn-every-block spec §9). It stays false until the flip phase (R1 phase 6): until then the earn
 * lists exist but no world uses them, and the game plays exactly as before.
 */
export const EARN_ALL = false;

/** The first worldgen that writes logs and coal. Worldgen 1 and 2 write only grass, dirt, stone, sand, water and bedrock (D10). */
export const EARN_GEN_MIN = 3;

/**
 * Is this an earn world? Only a must-mine world made with worldgen 3 or newer, and only when `flag` is on. This is the ONE place that decides:
 * the rule, the gift, the start kit, the branch tabs, the counters, the stickers and the quests all ask it. `flag` is a parameter so a test can force it.
 */
export function earnWorldFor(flag: boolean, mustMine: boolean, genVersion: number): boolean {
	return flag && mustMine && genVersion >= EARN_GEN_MIN;
}

/**
 * Dev builds only: `localStorage['minicraft:earn'] = '1'` turns the flag on, so phases 3 to 5 can be seen in a browser before the flip.
 * A production build folds `import.meta.env.DEV` to false, so the override does not exist there. Warning (CLAUDE.md): a dev build still writes
 * to the production save API. Use it only with the network blocked, and never on a world that matters.
 */
export function devEarnOverride(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): boolean {
	if (!import.meta.env.DEV) return false;
	try {
		return storage?.getItem('minicraft:earn') === '1';
	} catch {
		return false;
	}
}

export function earnWorld(mustMine: boolean, genVersion: number): boolean {
	return earnWorldFor(EARN_ALL || devEarnOverride(), mustMine, genVersion);
}
