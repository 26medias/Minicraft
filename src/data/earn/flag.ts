/**
 * The one switch of the earn rule (earn-every-block spec §9). It is true since the flip (R1 phase 6): every must-mine world on worldgen 3
 * or newer is an earn world. Set it to false to turn the rule off again.
 */
export const EARN_ALL = true;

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

/**
 * Dev builds only: `localStorage['minicraft:earn'] = '0'` forces the rule OFF, so a smoke script can make a world under the OLD rule
 * (the gift scenario needs one) now that `EARN_ALL` is true. A production build folds `import.meta.env.DEV` to false: no override there.
 */
export function devEarnForcedOff(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): boolean {
	if (!import.meta.env.DEV) return false;
	try {
		return storage?.getItem('minicraft:earn') === '0';
	} catch {
		return false;
	}
}

export function earnWorld(mustMine: boolean, genVersion: number): boolean {
	return earnWorldFor(!devEarnForcedOff() && (EARN_ALL || devEarnOverride()), mustMine, genVersion);
}
