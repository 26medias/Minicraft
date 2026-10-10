// Treasure Siege B4b-B: the line of sight of the defences (spec B section 8) on the fake host's reader.
import { describe, it, expect } from 'vitest';
import { createFakeHost, type FakeHost } from '../../../src/mods/host-fake';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { LineOfSight } from './los';

const STONE = BLOCK_BY_NAME['stone'].id;
/** Feet y on the flat ground of `loadFlat`. */
const G = 20;

function world(opts: { wraps?: boolean; skip?: number[] } = {}): { fake: FakeHost; los: LineOfSight } {
	const fake = createFakeHost({ packs: [], wraps: opts.wraps === true });
	for (let cx = 14; cx <= 18; cx++) for (let cz = 14; cz <= 18; cz++) if (!opts.skip?.includes(cx)) fake.loadFlat(cx, cz);
	return { fake, los: new LineOfSight(fake.reader(), 0.5) };
}

/** A clear call between two cell centres (the skipped extra cell is the end cell). */
function see(w: { los: LineOfSight }, a: [number, number, number], b: [number, number, number]): boolean {
	return w.los.clear(a[0] + 0.5, a[1] + 0.5, a[2] + 0.5, b[0] + 0.5, b[1] + 0.5, b[2] + 0.5, b[0] + 0.5, b[1] + 0.5, b[2] + 0.5);
}

describe('LineOfSight: see-through ids', () => {
	const TREASURE = BLOCK_BY_NAME['treasure_block'].id;
	it('a block id named see-through does not block, any other solid block still does, and the ground still does', () => {
		const w = world();
		const clear = new LineOfSight(w.fake.reader(), 0.5, new Set([TREASURE]));
		const a: [number, number, number] = [260, G, 260], b: [number, number, number] = [268, G, 260];
		const look = (l: LineOfSight): boolean => l.clear(a[0] + 0.5, a[1] + 0.5, a[2] + 0.5, b[0] + 0.5, b[1] + 0.5, b[2] + 0.5, b[0] + 0.5, b[1] + 0.5, b[2] + 0.5);
		w.fake.world.setBlock(264, G, 260, TREASURE);
		expect(look(w.los)).toBe(false);      // by default the treasure is a block
		expect(look(clear)).toBe(true);       // named: it is seen through
		w.fake.world.setBlock(265, G, 260, STONE);
		expect(look(clear)).toBe(false);      // a wall behind it still blocks
		w.fake.world.setBlock(265, G, 260, 0);
		expect(clear.clear(260.5, G - 2.5, 260.5, 268.5, G - 2.5, 260.5, 268.5, G - 2.5, 260.5)).toBe(false);   // and so does the ground
	});
});

describe('LineOfSight', () => {
	it('open air is clear in every direction, and a solid block on the line blocks it', () => {
		const w = world();
		expect(see(w, [260, G, 260], [268, G, 260])).toBe(true);
		expect(see(w, [260, G, 260], [260, G + 3, 266])).toBe(true);
		w.fake.world.setBlock(264, G, 260, STONE);
		expect(see(w, [260, G, 260], [268, G, 260])).toBe(false);
		// a block beside the line does not
		expect(see(w, [260, G, 262], [268, G, 262])).toBe(true);
	});

	it('the ground blocks a line that goes through it', () => {
		const w = world();
		// both ends above the ground, the line dips below y 20 in the middle only if it is steep: here it runs inside the stone
		expect(see(w, [260, G - 3, 260], [268, G - 3, 260])).toBe(false);
	});

	it('the start cell, the end cell and the extra cell are skipped even when they are solid', () => {
		const w = world();
		const a: [number, number, number] = [260, G, 260], b: [number, number, number] = [266, G, 260];
		w.fake.world.setBlock(...a, STONE);   // the shooter itself
		w.fake.world.setBlock(...b, STONE);   // the cell of the target
		expect(see(w, a, b)).toBe(true);
		// the extra cell: a solid block one cell before the end, named as the extra
		w.fake.world.setBlock(265, G, 260, STONE);
		expect(see(w, a, b)).toBe(false);
		expect(w.los.clear(260.5, G + 0.5, 260.5, 266.5, G + 0.5, 260.5, 265.5, G + 0.5, 260.5)).toBe(true);
	});

	it('the start cell is skipped on a steep line too (the first step stays inside the shooter\'s cell)', () => {
		const w = world();
		w.fake.world.setBlock(260, G, 260, STONE);   // the shooter
		expect(see(w, [260, G, 260], [262, G + 4, 261])).toBe(true);
		expect(see(w, [260, G, 260], [260, G + 4, 260])).toBe(true);
		w.fake.world.setBlock(260, G + 2, 260, STONE);   // but a block above it is in the way
		expect(see(w, [260, G, 260], [260, G + 4, 260])).toBe(false);
	});

	it('a one-cell wall is found at every distance and in every direction (steps of half a block do not skip a cell)', () => {
		const dirs: [number, number, number][] = [[1, 0, 0], [0, 0, -1], [0, 1, 0], [1, 1, 0], [1, 0, 1], [2, 1, 3], [-3, 1, 2], [5, -1, 1], [1, 1, 1]];
		const w = world();
		const base: [number, number, number] = [264, G + 4, 264];
		for (const d of dirs) {
			const len = Math.hypot(...d);
			for (let k = 2; k <= 12; k++) {
				// the wall is the cell that holds the point k half-blocks along the line from the centre of the base cell
				const t = k * 0.5 / len;
				const at: [number, number, number] = [Math.floor(base[0] + 0.5 + d[0] * t), Math.floor(base[1] + 0.5 + d[1] * t), Math.floor(base[2] + 0.5 + d[2] * t)];
				const end: [number, number, number] = [base[0] + d[0] * 7, base[1] + d[1] * 7, base[2] + d[2] * 7];
				if (at.join() === base.join() || at.join() === end.map(Math.floor).join()) continue;
				w.fake.world.setBlock(...at, STONE);
				expect(see(w, base, end), `direction ${d} wall ${at}`).toBe(false);
				w.fake.world.setBlock(...at, 0);
			}
		}
		expect(see(w, base, [264 + 7, G + 4, 264])).toBe(true);
	});

	it('an unloaded cell on the line blocks it (the world is -1 there)', () => {
		const w = world({ skip: [16] });   // chunk x 16 (x 256..271) is not loaded
		const open = world();
		expect(see(open, [250, G, 260], [275, G, 260])).toBe(true);
		expect(see(w, [250, G, 260], [275, G, 260])).toBe(false);
	});

	it('works across the planet seam: the end is given unwrapped', () => {
		const fake = createFakeHost({ packs: [], wraps: true });
		fake.loadFlat(0, 16); fake.loadFlat(31, 16);
		const los = new LineOfSight(fake.reader(), 0.5);
		// from x 2.5 to x 508.5 the short way is 6 blocks west: unwrapped end = 2.5 - 6
		expect(los.clear(2.5, G + 0.5, 260.5, -3.5, G + 0.5, 260.5, -3.5, G + 0.5, 260.5)).toBe(true);
		fake.world.setBlock(511, G, 260, STONE);   // x -1
		expect(los.clear(2.5, G + 0.5, 260.5, -3.5, G + 0.5, 260.5, -3.5, G + 0.5, 260.5)).toBe(false);
	});

	it('a zero-length and a one-cell line are clear', () => {
		const w = world();
		expect(see(w, [260, G, 260], [260, G, 260])).toBe(true);
		expect(see(w, [260, G, 260], [261, G, 260])).toBe(true);
	});
});
