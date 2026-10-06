// tunnelOps: the prism, the refusals, the floor and the lamps, and that what it bores can be walked.
import { describe, expect, it } from 'vitest';
import { blockId } from 'minicraft-bot';
import { tunnelOps } from '../../src/build/library/road-tunnel.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { splitRun, tunnelFlaws, type Route, type Run } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { HeightWorld, applyOps } from './road-world.js';

const style = CITY_STYLES[0];
const hill = (x: number) => (x >= 115 && x <= 135 ? 84 : 64);
const tunnel = (y: number | number[] = 64, x0 = 115, n = 21, z = 100): Run => {
	const ys = Array.from({ length: n }, (_, i) => (typeof y === 'number' ? y : y[i]));
	return { kind: 'tunnel', cols: Array.from({ length: n }, (_, i) => ({ x: x0 + i, z })), y: ys, ground: ys.map((_, i) => hill(x0 + i)) };
};
const ops = (r: Run, half = 1, w = new HeightWorld(hill)) => tunnelOps(r, half, style, w);
const list = (o: ReturnType<typeof tunnelOps>) => {
	if ('err' in o) throw new Error(o.err);
	return o;
};
const key = (o: { x: number; y: number; z: number }) => `${o.x},${o.y},${o.z}`;

describe('tunnelOps: the prism', () => {
	// Red on: a prism one block short or wide (the cell sets differ), or cells the ends' headroom needs missing.
	it('clears exactly the prism: width 2·half+1, floor to 3 above, one more at the two ends', () => {
		const got = new Set(list(ops(tunnel())).filter((o) => o.b === null).map(key));
		const want = new Set<string>();
		for (let i = 0; i < 21; i++) for (let z = 99; z <= 101; z++) for (let y = 64; y <= 67 + (i === 0 || i === 20 ? 1 : 0); y++) want.add(`${115 + i},${y},${z}`);
		expect(got).toEqual(want);
	});

	// Red on: a mutant that clears only up to y+3 at a step (the lower side's jump cell stays rock: the walk fails).
	it('at a step the lower side is cleared up to the upper floor + 3', () => {
		const y = [64, 64, 64, 64, 64, 64, 64, 64, 65, 65, 65, 65, 65, 65, 65, 65, 65, 65, 65, 65, 65];
		const got = new Set(list(ops(tunnel(y))).filter((o) => o.b === null).map(key));
		expect(got.has('122,68,100')).toBe(true);
		expect(got.has('123,68,100')).toBe(true);
		expect(got.has('121,68,100')).toBe(false);
	});

	// Red on: any of the above going wrong where it counts: the bored tunnel must pass the walk check, flat and with steps.
	it('what it bores is walkable end to end (the walk check on the bored world)', () => {
		for (const y of [64, [64, 64, 64, 64, 64, 64, 65, 65, 65, 65, 65, 65, 65, 65, 66, 66, 66, 66, 66, 66, 66]] as const) {
			const world = new HeightWorld(hill);
			const r = tunnel(y as number | number[]);
			applyOps(world, list(ops(r, 1, world)));
			const route: Route = { runs: [r], length: 21 };
			expect(verifyRoute(world, route, 1)).toEqual({ ok: true });
		}
	});

	// Red on: a mutant that clears air cells too or skips the solid test (the cell set would include the pocket).
	it('lists only solid cells: a prism cell that is already air is not an op', () => {
		const world = new HeightWorld(hill);
		world.set(125, 65, 100, 0);
		const got = new Set(list(ops(tunnel(), 1, world)).filter((o) => o.b === null).map(key));
		expect(got.has('125,65,100')).toBe(false);
		expect(got.has('125,66,100')).toBe(true);
	});

	// Red on: a mutant that clears bedrock (hardness 0: the blast would not remove it, the plan would stay unfinished).
	it('refuses bedrock in the prism', () => {
		const world = new HeightWorld(hill);
		world.set(125, 65, 100, 'bedrock');
		expect(ops(tunnel(), 1, world)).toMatchObject({ err: expect.stringMatching(/unbreakable/) });
	});

	it('refuses a run that is not a tunnel', () => {
		expect(ops({ ...tunnel(), kind: 'ground' })).toEqual({ err: 'not a tunnel run' });
	});
});

describe('tunnelOps: liquid and caves', () => {
	// Red on: a shell of 0 (only the prism is checked): the water one cell outside it is not seen.
	it('refuses liquid in the clear volume and in the one-cell shell, not two cells away', () => {
		for (const [z, bad] of [[100, true], [102, true], [98, true], [103, false]] as const) {
			const world = new HeightWorld(hill);
			world.set(125, 66, z, 'water');
			const r = ops(tunnel(), 1, world);
			if (bad) expect(r).toMatchObject({ err: expect.stringMatching(/^liquid/) });
			else expect(Array.isArray(r)).toBe(true);
		}
	});

	// Red on: a shell that drops the cell under the floor or over the roof (a bored tunnel would flood or burn from there).
	it('refuses liquid one cell under the floor or over the roof, not two away', () => {
		for (const [y, bad] of [[63, true], [62, false], [68, true], [69, false]] as const) {
			const world = new HeightWorld(hill);
			world.set(125, y, 100, 'water');
			const r = ops(tunnel(), 1, world);
			if (bad) expect(r).toMatchObject({ err: expect.stringMatching(/^liquid/) });
			else expect(Array.isArray(r)).toBe(true);
		}
	});

	// Red on: lava not counted as liquid (the catalog's lava is liquid; the rule must not name water only).
	it('refuses lava in the shell too', () => {
		const world = new HeightWorld(hill);
		world.set(125, 66, 102, 'lava');
		expect(ops(tunnel(), 1, world)).toMatchObject({ err: expect.stringMatching(/^liquid/) });
	});

	/** An air cavity of `n` cells in the rock beside the tunnel (touching its shell), x 124.., y 66..67, z 102..103. */
	const cavity = (n: number) => {
		const world = new HeightWorld(hill);
		const cells: Array<[number, number, number]> = [];
		for (let x = 124; x <= 126; x++) for (let y = 66; y <= 67; y++) for (let z = 102; z <= 103; z++) cells.push([x, y, z]);
		cells.push([127, 66, 102]);
		for (const [x, y, z] of cells.slice(0, n)) world.set(x, y, z, 0);
		return world;
	};

	// Red on: no cave rule, or a threshold off by one (12 cells are allowed, 13 are a cave).
	it('refuses a cave of more than 12 air cells beside it, and allows 12', () => {
		expect(ops(tunnel(), 1, cavity(13))).toMatchObject({ err: expect.stringMatching(/^cave/) });
		expect(Array.isArray(ops(tunnel(), 1, cavity(12)))).toBe(true);
	});

	// Red on: counting open air as a cave (the portals would always be refused): the same tunnel in an open valley passes.
	it('is not fooled by open air at its mouths', () => {
		expect(Array.isArray(ops(tunnel()))).toBe(true);
		expect(tunnelFlaws({ cellAt: (x, y, z) => (y <= hill(x) && z >= 0 ? 'solid' : 'air'), top: (x) => hill(x) }, tunnel().cols, tunnel().y, 1)).toBeNull();
	});
});

describe('tunnelOps: the road\'s own bore is not a cave', () => {
	const long = () => tunnel(64, 100, 80);
	const longHill = (x: number) => (x >= 100 && x <= 180 ? 84 : 64);

	// Red on: counting the first element's bore as a cave when the second is planned (cave pocket).
	it('the second element of a split 80-column tunnel is not refused once the first is bored, and the route walks', () => {
		const world = new HeightWorld(longHill);
		const [a, b] = splitRun(long(), 60);
		applyOps(world, list(tunnelOps(a, 1, style, world)));
		const r = tunnelOps(b, 1, style, world, [a]);
		expect(r).not.toHaveProperty('err');
		applyOps(world, list(r));
		expect(verifyRoute(world, { runs: [a, b], length: 80 }, 1)).toEqual({ ok: true });
	});

	// Red on: the same, for a half-bored element that is resumed.
	it('a half-bored element is not refused when resumed', () => {
		const world = new HeightWorld(hill);
		const r = tunnel(64, 115, 30);
		const clears = list(tunnelOps(r, 1, style, world)).filter((o) => o.b === null);
		applyOps(world, clears.slice(0, 150));
		expect(tunnelOps(r, 1, style, world)).not.toHaveProperty('err');
	});

	it('a real cave beside a later element is still refused', () => {
		const world = new HeightWorld(longHill);
		const [a, b] = splitRun(long(), 60);
		applyOps(world, list(tunnelOps(a, 1, style, world)));
		for (let x = 150; x <= 153; x++) for (let y = 66; y <= 68; y++) for (let z = 102; z <= 103; z++) world.set(x, y, z, 0);
		expect(tunnelOps(b, 1, style, world, [a])).toMatchObject({ err: expect.stringMatching(/^cave/) });
	});
});

describe('tunnelOps: floor and lamps', () => {
	// Red on: no floor, a floor at the wrong y, or the wrong width.
	it('lays the road under every column of its width, at the profile height', () => {
		const o = list(ops(tunnel()));
		const floor = o.filter((p) => p.b === style.road);
		expect(floor).toHaveLength(21 * 3);
		expect(floor.every((p) => p.y === 64)).toBe(true);
		expect(new Set(floor.map((p) => p.z))).toEqual(new Set([99, 100, 101]));
		const last = o.findIndex((p) => p.b !== null);
		expect(o.slice(0, last).every((p) => p.b === null)).toBe(true);
	});

	// Red on: lamps on the centre line, every column, or on a step.
	it('puts a lamp every 8 columns on a flat stretch, in the side wall, never on the centre line', () => {
		const lamps = list(ops(tunnel())).filter((p) => p.b === style.light);
		expect(lamps.map((p) => p.x)).toEqual([119, 127]);
		expect(lamps.every((p) => p.z === 101 && p.y === 66)).toBe(true);
		const y = Array.from({ length: 21 }, (_, i) => (i < 4 ? 64 : 65));
		expect(list(ops(tunnel(y))).filter((p) => p.b === style.light).map((p) => p.x)).toEqual([127]);
	});

	it('the blocks are real catalog blocks', () => {
		for (const b of [style.road, style.light]) expect(blockId(b)).not.toBeNull();
	});
});
