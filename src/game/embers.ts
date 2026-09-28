import { BLOCKS, type BlockId } from '../data/blocks.data';

/** Reads a block without generating anything: air where no chunk is loaded. */
export type BlockPeek = (x: number, y: number, z: number) => BlockId;

/** Columns within this many blocks of the eye (horizontally) can spark. */
export const EMBER_RADIUS = 14;
/** Look for lava this often, in seconds, at this many random columns each time. */
export const EMBER_SAMPLE_S = 0.1;
export const EMBER_SAMPLES = 6;
/** A found surface sparks with this chance: a pool near you gives an ember every second or so. */
export const EMBER_CHANCE = 0.5;
/** The column scan: from this far above the eye down to this far below. */
const SCAN_UP = 8;
const SCAN_DOWN = 16;

const IS_LAVA = BLOCKS.map((b) => b?.liquid === 'lava');

/** The highest y in [yBottom, yTop] where column (x, z) holds lava with air right above, or null. */
export function lavaSurface(peek: BlockPeek, x: number, z: number, yTop: number, yBottom: number): number | null {
	let above = peek(x, yTop + 1, z);
	for (let y = yTop; y >= yBottom; y--) {
		const here = peek(x, y, z);
		if (IS_LAVA[here] && above === 0) return y;
		above = here;
	}
	return null;
}

/**
 * Lava embers: now and then a spark pops out of an open lava surface near the player. It only
 * samples a few random columns per tick, so its cost does not grow with the amount of lava.
 */
export class EmberSpawner {
	private acc = 0;

	tick(
		dt: number,
		peek: BlockPeek,
		eye: readonly [number, number, number],
		spawn: (x: number, y: number, z: number) => void,
		rand: () => number = Math.random,
	): void {
		this.acc += dt;
		if (this.acc < EMBER_SAMPLE_S) return;
		this.acc %= EMBER_SAMPLE_S;
		const ey = Math.floor(eye[1]);
		for (let i = 0; i < EMBER_SAMPLES; i++) {
			const x = Math.floor(eye[0] + (rand() * 2 - 1) * EMBER_RADIUS);
			const z = Math.floor(eye[2] + (rand() * 2 - 1) * EMBER_RADIUS);
			const y = lavaSurface(peek, x, z, ey + SCAN_UP, ey - SCAN_DOWN);
			if (y !== null && rand() < EMBER_CHANCE) spawn(x + 0.2 + rand() * 0.6, y + 1, z + 0.2 + rand() * 0.6);
		}
	}
}
