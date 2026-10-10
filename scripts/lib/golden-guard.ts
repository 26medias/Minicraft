// The refusal rule of scripts/capture-nopack-golden.ts (siege spec §10.2), apart from the script so a test can read it.
// The golden is "the game before any pack shipped". Run after a pack ships WITHOUT `MC_NO_SHIPPED=1`, the script wrote a poisoned
// golden of 1136 blocks and 5 craft tabs (measured), so it refuses unless the catalog is the 1010-block core and nothing ships.
export const GOLDEN_BLOCKS = 1010;

/** Why the capture must not write the golden, or null when it may. */
export function goldenRefusal(blocksLength: number, shippedCount: number): string | null {
	if (shippedCount !== 0) return `${shippedCount} shipped pack(s) are compiled in. Run it as: MC_NO_SHIPPED=1 npm run capture:golden`;
	if (blocksLength !== GOLDEN_BLOCKS) return `BLOCKS.length is ${blocksLength}, not ${GOLDEN_BLOCKS}. The golden is the core catalog alone (is the dev flag on?)`;
	return null;
}
