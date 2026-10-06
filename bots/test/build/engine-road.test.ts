// What a road bot needs of the engine (spec road-builder §3.7), driven through runBuildBot with a stub planner whose
// elements carry their own ops: a pier cell placed into water (and nothing else into water), an anchor the planner names,
// a kid look-out per element, a one-cell plan box, the blast's effect, the planner's finish step and watched tags.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blockId } from 'minicraft-bot';
import { StopSignal } from '../../src/body/stop-signal.js';
import { Ownership } from '../../src/brain2/ownership.js';
import { judgeSafety } from '../../src/brain2/safety.js';
import { checkPlace } from '../../src/builder/builder.js';
import type { BotDef } from '../../src/build/bots/bot.js';
import type { Col } from '../../src/build/engine/geometry.js';
import type { Op } from '../../src/build/engine/ops.js';
import { backoffBook, loadTownFile, saveTownFile, type Town, type TownElement, type TownFile, type TownPlan } from '../../src/build/engine/state.js';
import { VILLAGE_LIMITS } from '../../src/build/engine/terrain.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { element, type Planner, type SearchCtx } from '../../src/build/planners/planner.js';
import { FakeTagServer, FakeWorld, player } from '../fake-port.js';
import { LEVEL, stage, start, tempState, wait } from './road-fixture.js';

const STYLE = CITY_STYLES[0];
const STUB: BotDef = {
	id: 'stub', title: 'Stub bot', stateDir: 'stub', family: 'city', planner: () => stubPlanner(), selector: 'rules', blasting: false,
	anchor: 'end', cooldownMs: 180_000, what: 'road', restWhere: '',
};

/** A one-cell plan box at `at`: what a road bot's plan has. */
function townOf(at: Col, elements: TownElement[], extra: Partial<TownPlan> = {}): Town {
	const plan: TownPlan = { centre: at, plazaY: LEVEL, style: STYLE.name, segments: [], buildings: [], lamps: [], box: { x0: at.x, x1: at.x + 1, z0: at.z, z1: at.z + 1 }, ...extra };
	return { id: 'rt1', style: STYLE.name, plan, elements, status: 'building', t: 0 };
}

/** An element of the stub's own kind: it draws the ops it carries. */
const piece = (id: string, cols: Col[], ops: Op[]) => element(id, 'piece', 'a piece', { cols, detail: { ops } });

function stubPlanner(o: Partial<Planner> = {}): Planner {
	return {
		id: 'stub', kidRules: 'strict', lotLimits: () => VILLAGE_LIMITS,
		*search() {
			return { candidate: {} };
		},
		async decide() {
			return { plan: townOf({ x: 0, z: 0 }, []).plan, elements: [] };
		},
		ops: (e) => (e.detail?.ops as Op[] | undefined) ?? null,
		...o,
	};
}

const defOf = (p: Planner, over: Partial<BotDef> = {}): BotDef => ({ ...STUB, planner: () => p, ...over });
const stateOf = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as TownFile;
/** What a restart reads back of a state file. */
const loadAfter = (f: TownFile): TownFile => {
	const path = tempState('Roads');
	saveTownFile(path, f);
	return loadTownFile(path);
};
const doneOrAbandoned = (h: { file: TownFile }, i = 0) => ['done', 'abandoned'].includes(h.file.town?.elements[i]?.status ?? '');

describe('placing into water (Op.over)', () => {
	const safetyCtx = (world: FakeWorld) => ({
		world, own: new Ownership(world, () => ({})), kids: [], stop: new StopSignal(600_000), now: 1_000_000, lastEditT: null,
		noEdits: false, inventory: {}, halted: null, helpBuild: false, planOwns: () => true, allowFree: true,
	});

	it('judgeSafety accepts a place into water only when asked, never into lava', () => {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 160, z0: 290, z1: 310 });
		world.setNatural(150, LEVEL + 1, 300, 'water');
		world.setNatural(152, LEVEL + 1, 300, 'lava');
		const place = (x: number, over?: 'water') => judgeSafety({ kind: 'place', cell: { x, y: LEVEL + 1, z: 300 }, block: 'stone_bricks', free: true, over }, safetyCtx(world));
		expect(place(150, 'water')).toEqual({ ok: true });
		const plain = place(150);
		expect(plain.ok === false && plain.reason).toBe('cell not air');
		const lava = place(152, 'water');
		expect(lava.ok === false && lava.reason).toBe('cell not air');
		expect(place(154, 'water')).toEqual({ ok: true }); // air: as before
		// Red on: judgeSafety that ignores `over` (the second expectation: the water cell is accepted without asking), or one that
		// accepts any liquid (the third: lava), or that accepts only water (the first).
	});

	it('and into water the kid buffer still holds: beside a kid block, and on a water cell a kid placed', () => {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 170, z0: 290, z1: 310 });
		for (const x of [150, 151, 158]) world.setNatural(x, LEVEL + 1, 300, 'water');
		world.set(152, LEVEL + 1, 300, 'stone'); // a kid's block beside the water at 151
		world.set(161, LEVEL + 1, 300, 'water'); // water a kid placed
		const place = (x: number) => judgeSafety({ kind: 'place', cell: { x, y: LEVEL + 1, z: 300 }, block: 'stone_bricks', free: true, over: 'water' }, safetyCtx(world));
		const why = (x: number) => {
			const v = place(x);
			return v.ok ? 'ok' : v.reason;
		};
		expect([150, 151, 158, 161].map(why)).toEqual(['ok', 'kid cell buffer', 'ok', 'kid cell buffer']);
		// Red on: a judge that lets a place `over` water skip the kid checks (a pier cell beside a kid's block, or over water he placed).
	});

	it('checkPlace passes `over` on to judgeSafety', () => {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 160, z0: 290, z1: 310 });
		world.setNatural(150, LEVEL + 1, 300, 'water');
		const c = { ...safetyCtx(world), self: undefined };
		expect(checkPlace({ x: 150, y: LEVEL + 1, z: 300 }, 'stone_bricks', { ...c, over: 'water' }).ok).toBe(true);
		expect(checkPlace({ x: 150, y: LEVEL + 1, z: 300 }, 'stone_bricks', c).ok).toBe(false);
		// Red on: checkPlace that drops `over` (the first expectation).
	});

	/** A pool on a flat stage: 150 water (no `over`), 151 water, 152 lava, 155 water outside the element's columns. */
	function pool() {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 170, z0: 290, z1: 310 });
		for (const x of [150, 151, 155]) world.setNatural(x, LEVEL + 1, x === 155 ? 300 : 301, 'water');
		world.setNatural(152, LEVEL + 1, 301, 'lava');
		const ops: Op[] = [
			{ x: 151, y: LEVEL + 1, z: 301, b: 'stone_bricks', over: 'water' },
			{ x: 152, y: LEVEL + 1, z: 301, b: 'stone_bricks', over: 'water' },
			{ x: 150, y: LEVEL + 1, z: 301, b: 'stone_bricks' },
			{ x: 155, y: LEVEL + 1, z: 300, b: 'stone_bricks', over: 'water' },
		];
		const cols = [150, 151, 152].map((x) => ({ x, z: 301 }));
		const path = tempState('Roads', { town: townOf({ x: 150, z: 301 }, [piece('pier', cols, ops)]) });
		return { world, path };
	}

	it('the engine puts one pier cell into water: not without `over`, not into lava, not outside the element', async () => {
		const { world, path } = pool();
		const { h, body, log } = start(defOf(stubPlanner()), world, path, { at: { x: 150, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(log.filter((e) => e.k === 'refused')).toEqual([]); // lava, and water outside the element, never reach the judge
		const placed = body.calls.filter((c) => c.fn === 'place').map((c) => c.args.slice(0, 4));
		expect(placed).toEqual([[151, LEVEL + 1, 301, 'stone_bricks']]);
		expect(world.blockName(world.getBlock(151, LEVEL + 1, 301))).toBe('stone_bricks');
		expect(world.blockName(world.getBlock(150, LEVEL + 1, 301))).toBe('water');
		expect(world.blockName(world.getBlock(152, LEVEL + 1, 301))).toBe('lava');
		expect(world.blockName(world.getBlock(155, LEVEL + 1, 300))).toBe('water');
		expect(h.file.town!.elements[0]).toMatchObject({ status: 'done', placed: 1, skipped: 3 });
		// Red on: an engine without the change (placed = [], the pier cell is 'skip'ped as not air), one that ignores the element's
		// columns (155 gets a block), one that ignores `over` (150 gets one), or one that offers lava to the judge (a 'refused' line;
		// judgeSafety's own refusal is the second wall: a lava cell never gets a block either way).
	}, 60_000);

	it('the fast path (placeMany) sends the same cell, with the water as the block it expects', async () => {
		const { world, path } = pool();
		const sent: Array<{ x: number; y: number; z: number; name: string; expect?: number }> = [];
		const placeMany = async (cells: ReadonlyArray<{ x: number; y: number; z: number; name: string; expect?: number }>) => {
			sent.push(...cells);
			for (const c of cells) world.set(c.x, c.y, c.z, c.name);
			return cells.map((c) => ({ x: c.x, y: c.y, z: c.z, name: c.name }));
		};
		const { h } = start(defOf(stubPlanner(), { fastBuild: true }), world, path, { at: { x: 150, z: 300 }, placeMany });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(sent).toEqual([{ x: 151, y: LEVEL + 1, z: 301, name: 'stone_bricks', expect: blockId('water') }]);
		expect(world.blockName(world.getBlock(152, LEVEL + 1, 301))).toBe('lava');
		// Red on: placeBatches without the change (nothing is sent), or one that does not pass `expect` (the SDK's placeMany
		// would write nothing: a cell only changes where it still holds what it was told to expect, default air).
	}, 60_000);
});

describe('where a road bot may hover', () => {
	const op = (x: number, y: number, z: number): Op => ({ x, y, z, b: 'stone_bricks', over: 'water' });

	it("in the water by its own pier: its bottom cells are 6 blocks under any dry spot", async () => {
		// A lake 6 deep (the bed at LEVEL - 6, the water up to LEVEL - 1).
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 170, z0: 290, z1: 310 }, (x, z) => (x >= 148 && x <= 154 && z >= 298 && z <= 304 ? { h: -6, water: true } : { h: 0 }));
		const pier = [op(151, LEVEL - 5, 301), op(151, LEVEL - 4, 301), op(151, LEVEL - 3, 301)];
		const cols = [149, 150, 151, 152, 153].flatMap((x) => [300, 301, 302].map((z) => ({ x, z })));
		const path = tempState('Roads', { town: townOf({ x: 150, z: 301 }, [piece('pier', cols, pier)]) });
		const { h, body } = start(defOf(stubPlanner()), world, path, { at: { x: 145, z: 301 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(body.calls.filter((c) => c.fn === 'place')).toHaveLength(3);
		expect(h.file.town!.elements[0]).toMatchObject({ status: 'done', skipped: 0 });
		// Red on: a hover that is never allowed in water (the bottom cells are unreachable: skipped).
	}, 60_000);

	/** A hill 20 long with a bore through it (4 high), 10 from either mouth: no open sky anywhere inside; five floor cells to lay in the middle. */
	function bore(cols: Array<{ x: number; z: number }>) {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 180, z0: 290, z1: 310 });
		for (let x = 150; x <= 170; x++) for (let y = LEVEL + 1; y <= LEVEL + 6; y++) for (let z = 297; z <= 303; z++) world.setNatural(x, y, z, 'stone');
		for (let x = 150; x <= 170; x++) for (let y = LEVEL + 1; y <= LEVEL + 4; y++) for (let z = 299; z <= 301; z++) world.setNatural(x, y, z, 0);
		const floor = [158, 159, 160, 161, 162].map((x): Op => ({ x, y: LEVEL + 1, z: 300, b: 'gray_concrete' }));
		const path = tempState('Roads', { town: townOf({ x: 150, z: 300 }, [piece('bore', cols, floor)]) });
		return { world, path };
	}

	it('inside the bore of its own element, and not under a roof that is not its own', async () => {
		for (const [name, cols, placed] of [['its own bore', Array.from({ length: 21 }, (_, i) => ({ x: 150 + i, z: 300 })), 5], ['another element\'s', [{ x: 140, z: 290 }], 0]] as const) {
			const { world, path } = bore([...cols]);
			const { h, body } = start(defOf(stubPlanner()), world, path, { at: { x: 145, z: 300 } });
			await wait(() => doneOrAbandoned(h), 30_000);
			await h.stop();
			expect(body.calls.filter((c) => c.fn === 'place'), name).toHaveLength(placed);
		}
		// Red on: a hover that needs open sky everywhere (nothing inside the bore is reachable but its first cells), or one that is allowed
		// everywhere (the second case would be built too: under the roof of anything, where a bot gets shut in).
	}, 60_000);

	it('and every other bot keeps to open sky and dry air', async () => {
		const { world, path } = bore(Array.from({ length: 21 }, (_, i) => ({ x: 150 + i, z: 300 })));
		const { h, body } = start(defOf(stubPlanner(), { anchor: 'kid' }), world, path, { at: { x: 145, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(body.calls.filter((c) => c.fn === 'place')).toHaveLength(0);
		// Red on: a loosened hover for every bot (the City bot would hover in the bore of a hill).
	}, 60_000);
});

describe("anchor 'end'", () => {
	const noah = (b: { list: unknown[] }) => {
		b.list = [player({ id: 1, name: 'Noah', x: 120, y: LEVEL + 1, z: 300 })];
	};

	function run(def: BotDef, searched: SearchCtx[]) {
		const planner = def.planner();
		def.planner = () => ({ ...planner, *search(ctx) {
			searched.push(ctx);
			return { candidate: {} };
		}, async decide() {
			return { plan: townOf({ x: 333, z: 222 }, []).plan, elements: [piece('r0', [{ x: 333, z: 222 }], [])] };
		} });
		return start(def, new FakeWorld(), tempState('Roads'), { setup: noah as never });
	}

	it("searches from the point the planner names, and keeps the plan's one-cell box", async () => {
		const searched: SearchCtx[] = [];
		let asked: { from: Col; spawn: unknown } | null = null;
		const hook = async (c: { from: Col; spawn: unknown }) => {
			asked = c;
			return { x: 333, z: 222 };
		};
		const { h } = run(defOf(stubPlanner({ anchor: hook as never })), searched);
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.stop();
		expect(searched[0].anchor).toEqual({ x: 333, z: 222 });
		expect(asked!.from).toEqual({ x: 120, z: 300 }); // the engine's own anchor: the nearest kid
		expect(h.file.town!.plan.box).toEqual({ x0: 333, x1: 334, z0: 222, z1: 223 });
		expect(h.file.town!.status).toBe('done');
		// Red on: an engine that ignores `anchor: 'end'` (the search starts at the kid, 120,300), or that widens the plan box.
	}, 60_000);

	it('a planner that has nothing to name leaves the nearest kid as the anchor; another kind of bot never asks', async () => {
		for (const [anchor, hint] of [['end', null], ['kid', { x: 333, z: 222 }]] as const) {
			const searched: SearchCtx[] = [];
			let asks = 0;
			const { h } = run(defOf(stubPlanner({ anchor: async () => { asks++; return hint; } }), { anchor }), searched);
			await wait(() => h.file.town?.status === 'done', 30_000);
			await h.stop();
			expect(searched[0].anchor, anchor).toEqual({ x: 120, z: 300 });
			expect(asks, anchor).toBe(anchor === 'end' ? 1 : 0);
		}
		// Red on: an engine that asks every bot for an anchor (the 'kid' bot would search from 333,222), or that fails without one.
	}, 90_000);
});

describe('a kid look-out per element', () => {
	/** A plan that starts at 100,300, and an element 100 blocks east of it with a kid's build 3 blocks beyond its end. */
	function farElement() {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		for (let x = 206; x <= 211; x++) for (let z = 298; z <= 302; z++) world.set(x, LEVEL + 1, z, 'stone'); // a kid's slab: 30 blocks
		const cols = [200, 201, 202, 203, 204].map((x) => ({ x, z: 300 }));
		const ops: Op[] = cols.map((c) => ({ x: c.x, y: LEVEL + 1, z: c.z, b: 'gray_concrete' }));
		// 'trim': the columns near his build drop out of the element (the City bot's lamps), the rest is built.
		const path = tempState('Roads', { town: townOf({ x: 100, z: 300 }, [Object.assign(piece('far', cols, ops), { nearKid: 'trim' as const })]) });
		return { world, path };
	}

	it("sees Noah's build 100 blocks from the plan's start, and keeps its distance from it", async () => {
		const { world, path } = farElement();
		const lenient = defOf(stubPlanner({ kidRules: 'lenient' }));
		const { h, body } = start(lenient, world, path, { at: { x: 200, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		const placed = body.calls.filter((c) => c.fn === 'place').map((c) => c.args[0]);
		expect(placed).toEqual([200, 201, 202]);
		expect(h.file.town!.elements[0].skipped).toBe(2);
		// Red on: a look-out centred on the plan's start with the plan box's radius (the build is 106 away: no refresh finds it, all
		// five cells are placed, two of them against his slab), or one whose radius stops short of the element's far end.
	}, 60_000);

	it('a strict bot (a road bot today) abandons an element whose ground is near a kid cell', async () => {
		const { world } = farElement();
		const cols = [200, 201, 202, 203, 204].map((x) => ({ x, z: 300 }));
		const path = tempState('Roads', { town: townOf({ x: 100, z: 300 }, [piece('far', cols, cols.map((c) => ({ x: c.x, y: LEVEL + 1, z: c.z, b: 'gray_concrete' })))]) });
		const { h, body } = start(defOf(stubPlanner()), world, path, { at: { x: 200, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(h.file.town!.elements[0]).toMatchObject({ status: 'abandoned', why: 'kid cells near it' });
		expect(body.calls.filter((c) => c.fn === 'place')).toEqual([]);
		// Red on: an element check that reads the plan's box instead of the element's columns.
	}, 60_000);
});

describe('the kid check along a long element', () => {
	it('sees a kid cell by the far half of an element of 150 columns (an arch or a suspension bridge is one element)', async () => {
		const world = new FakeWorld();
		stage(world, { x0: 110, x1: 280, z0: 290, z1: 320 });
		world.set(260, LEVEL + 1, 308, 'stone'); // a kid's block, 8 from the road's column 140 of 150
		const cols = Array.from({ length: 150 }, (_, i) => ({ x: 120 + i, z: 300 }));
		const path = tempState('Roads', { town: townOf({ x: 100, z: 300 }, [piece('long', cols, [{ x: 120, y: LEVEL + 1, z: 300, b: 'gray_concrete' }])]) });
		const { h, body } = start(defOf(stubPlanner()), world, path, { at: { x: 120, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(h.file.town!.elements[0]).toMatchObject({ status: 'abandoned', why: 'kid cells near it' });
		expect(body.calls.filter((c) => c.fn === 'place')).toEqual([]);
		// Red on: a kid map centred on the element's first column with a radius of 80 (or 40): the far half is never looked at and this element is built.
	}, 60_000);
});

describe('the engine and a one-cell plan', () => {
	it('builds elements 100 blocks from a plan whose box is one cell, and the box goes to `past` as it is', async () => {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		const cols = [200, 201, 202].map((x) => ({ x, z: 300 }));
		const ops: Op[] = cols.map((c) => ({ x: c.x, y: LEVEL + 1, z: c.z, b: 'gray_concrete' }));
		const path = tempState('Roads', { town: townOf({ x: 100, z: 300 }, [piece('far', cols, ops)]) });
		const { h, body, log } = start(defOf(stubPlanner()), world, path, { at: { x: 200, z: 300 } });
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.stop();
		expect(body.calls.filter((c) => c.fn === 'place')).toHaveLength(3);
		expect(log.filter((e) => e.k === 'error')).toEqual([]);
		// The cooldown is over: the district moves to `past`, its box unchanged.
		const f = stateOf(path);
		f.town!.doneAt = 0;
		writeFileSync(path, JSON.stringify(f));
		const second = start(defOf(stubPlanner({ search: function* () { return { candidate: null, counts: { none: 1 }, tried: 0 }; } })), world, path, { at: { x: 200, z: 300 } });
		await wait(() => (second.h.file.past ?? []).length > 0, 30_000);
		await second.h.stop();
		expect(second.h.file.past).toEqual([{ x0: 100, x1: 101, z0: 300, z1: 301 }]);
		expect(second.log.filter((e) => e.k === 'error')).toEqual([]);
		// Red on: an engine that needs a box with an area (a division or a radius made of the box's size gives NaN or 0 for a one-cell box).
	}, 90_000);
});

describe('blasts show the bot\'s own effect', () => {
	const blastOf = async (blastFx?: string) => {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		const cols = [{ x: 200, z: 300 }];
		const path = tempState('Roads', { town: townOf({ x: 200, z: 300 }, [piece('cut', cols, [{ x: 200, y: LEVEL, z: 300, b: null }])]) });
		const { h, body } = start(defOf(stubPlanner(), { blasting: true, blastFx }), world, path, { at: { x: 200, z: 300 }, breakMany: true });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		return body.calls.filter((c) => c.fn === 'fx').map((c) => (c.args[0] as { kind: string; tier?: number }));
	};

	it('blastFx names the block of the prime and the boom', async () => {
		const fx = await blastOf('tunnel_tnt');
		expect(fx.filter((f) => f.kind === 'prime' || f.kind === 'boom').map((f) => f.tier)).toEqual([blockId('tunnel_tnt'), blockId('tunnel_tnt')]);
		// Red on: an engine that ignores the option (flatten_tnt's id).
	}, 60_000);

	it('and the flattening TNT stays the default', async () => {
		const fx = await blastOf();
		expect(fx.filter((f) => f.kind === 'prime').map((f) => f.tier)).toEqual([blockId('flatten_tnt')]);
		// Red on: a default that changed.
	}, 60_000);
});

describe('a blast and the world around it', () => {
	/** A cut of five cells on the stage (`air`: five cells above the ground, which are already clear), a player 10 from it, a road bot. */
	async function cut(o: { air: boolean; anchor?: BotDef['anchor']; water?: boolean; wait?: number; player?: boolean }) {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		if (o.water) world.setNatural(202, LEVEL, 301, 'water'); // beside the middle cell
		const cols = [200, 201, 202, 203, 204].map((x) => ({ x, z: 300 }));
		const ops: Op[] = cols.map((c) => ({ x: c.x, y: o.air ? LEVEL + 3 : LEVEL, z: c.z, b: null }));
		const path = tempState('Roads', { town: townOf({ x: 200, z: 300 }, [piece('cut', cols, ops)]) });
		const noah = (b: { list: unknown[] }) => {
			b.list = [player({ id: 1, name: 'Noah', x: 215.5, y: LEVEL + 1, z: 300.5 })];
		};
		const { h, log } = start(defOf(stubPlanner(), { blasting: true, anchor: o.anchor ?? 'end' }), world, path, { at: { x: 200, z: 300 }, breakMany: true, setup: o.player === false ? undefined : (noah as never) });
		await wait(() => doneOrAbandoned(h), o.wait ?? 20_000);
		await h.stop();
		return { world, el: h.file.town!.elements[0], held: log.some((e) => e.k === 'blast-held') };
	}

	it('cells that are already air do not hold the road for a player nearby', async () => {
		const r = await cut({ air: true });
		expect(r).toMatchObject({ held: false, el: { status: 'done' } });
		// Red on: a hold judged on the whole batch before the cells are judged (a kid playing at the rim where a road starts holds every ground element, and the 30-minute give-up abandons the road).
	}, 60_000);

	it('but a cut that would really remove natural ground still does', async () => {
		const r = await cut({ air: false, wait: 3_000 });
		expect(r.held).toBe(true);
		expect(r.el.status).toBe('building');
		expect(r.world.blockName(r.world.getBlock(202, LEVEL, 300))).toBe('grass_block');
		// Red on: a hold that never happens (the blast goes off 10 blocks from a player).
	}, 60_000);

	it("a road bot counts the cuts the judge drops for liquid beside them; another bot's blast is unchanged", async () => {
		for (const [anchor, skipped] of [['end', 1], ['kid', 0]] as const) {
			const r = await cut({ air: false, anchor, water: true, player: false, wait: 30_000 });
			expect(r.held, anchor).toBe(false);
			expect(r.el, anchor).toMatchObject({ status: 'done', cleared: 4, skipped });
			expect(r.world.blockName(r.world.getBlock(202, LEVEL, 300)), anchor).toBe('grass_block'); // the pillar: nothing floods
			expect(r.world.blockName(r.world.getBlock(203, LEVEL, 300)), anchor).toBe('air');
		}
		// Red on: a drop that is not counted (the road is `finished` with a pillar in its bore, and only the walk check notices), or a count for every bot.
	}, 90_000);

	it('a player who walks up during the fuse drops the blast', async () => {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		const cols = [200, 201, 202, 203, 204].map((x) => ({ x, z: 300 }));
		const ops: Op[] = cols.map((c) => ({ x: c.x, y: LEVEL, z: 300, b: null }));
		const path = tempState('Roads', { town: townOf({ x: 200, z: 300 }, [piece('cut', cols, ops)]) });
		const walkUp = (b: { list: unknown[]; fx: (e: { kind?: string }, ...a: unknown[]) => unknown }) => {
			b.list = [];
			const fx = b.fx.bind(b);
			b.fx = (e, ...a) => {
				if (e.kind === 'prime') b.list = [player({ id: 1, name: 'Noah', x: 205.5, y: LEVEL + 1, z: 300.5 })];
				return fx(e, ...a);
			};
		};
		const { h, log } = start(defOf(stubPlanner(), { blasting: true }), world, path, { at: { x: 200, z: 300 }, breakMany: true, setup: walkUp as never });
		await wait(() => log.some((e) => e.k === 'blast-dropped'), 10_000);
		await h.stop();
		expect(log.some((e) => e.k === 'blast-dropped')).toBe(true);
		expect(log.some((e) => e.k === 'blast')).toBe(false);
		expect(world.blockName(world.getBlock(202, LEVEL, 300))).toBe('grass_block');
		// Red on: a post-fuse check that reads no cells (playerNear([])) or is removed.
	}, 60_000);
});

describe("the planner's finish step and watched tags", () => {
	/** A planner whose one tag exists only once its `finish` has run, and counts the road ends in the world. */
	function tagged(calls: string[]): Planner {
		return stubPlanner({
			finish(t) {
				calls.push(`finish ${t.status}`);
				t.plan.link = { endId: 1, endKey: 'a', targetId: 2, targetKey: 'b', verified: true };
			},
			tags: {
				types: ['mark'], watches: ['road-end'], joinedAt: () => null,
				wanted: (t, _door, ctx) => (t.plan.link?.verified
					? [{ type: 'mark', key: `${t.id}/${t.elements[0].id}/mark`, box: [10, 70, 10, 10, 70, 10], data: { ends: ctx?.geo.query({ type: 'road-end' }).length ?? -1 } }]
					: []),
			},
		});
	}
	/** One element with one block to place, which takes a moment: the tag queue has gone through its first jobs by the time `finish` runs. */
	const finished = (): Town => townOf({ x: 100, z: 300 }, [piece('r0', [{ x: 100, z: 300 }], [{ x: 100, y: LEVEL + 1, z: 300, b: 'gray_concrete' }])]);
	const slow = (b: { placeImpl: () => Promise<boolean> }) => {
		b.placeImpl = () => new Promise((res) => setTimeout(() => res(true), 80));
	};
	const stageWorld = () => {
		const world = new FakeWorld();
		stage(world, { x0: 90, x1: 110, z0: 290, z1: 310 });
		return world;
	};

	it('runs once, before the district is done, and its result is tagged at once', async () => {
		const calls: string[] = [];
		const server = new FakeTagServer();
		const { h } = start(defOf(tagged(calls)), stageWorld(), tempState('Roads', { town: finished() }), { server, at: { x: 100, z: 300 }, setup: slow as never });
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.tagsIdle();
		await h.stop();
		expect(calls).toEqual(['finish building']);
		expect([...server.tags.values()].map((t) => t.key)).toEqual(['rt1/r0/mark']);
		// Red on: no finish call (no tag), a call after the status flips ('finish done'), or a second call per cycle.
		// The sync after the status flip in engine.ts is defensive: the build-end and cycle-start syncs tag the link first, so no test can go red on it.
	}, 60_000);

	it('a producer setting a watched tag runs `wanted` again, and the tag is re-written', async () => {
		const server = new FakeTagServer();
		const { h } = start(defOf(tagged([])), stageWorld(), tempState('Roads', { town: finished() }), { server, at: { x: 100, z: 300 }, setup: slow as never });
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.tagsIdle();
		const mark = () => [...server.tags.values()].find((t) => t.type === 'mark')!;
		expect(mark().data.ends).toBe(0);
		server.seed('city', { type: 'road-end', key: 'c1/s/end-e', box: [20, 70, 20, 20, 70, 20], data: { segment: 's', dir: 'e', approach: [21, LEVEL + 1, 20], open: true } });
		await wait(() => mark().data.ends === 1, 5_000);
		await h.tagsIdle();
		await h.stop();
		expect(mark().data.ends).toBe(1);
		// Red on: a tagger that does not watch (the data stays 0 until the next cycle).
	}, 60_000);
});

describe('the state file', () => {
	it('keeps a link, an element\'s detail and the ends it gave up on; an older file still loads', () => {
		const path = tempState('Roads');
		const t = townOf({ x: 5, z: 6 }, [piece('r0', [{ x: 5, z: 6 }], [])], { link: { endId: 7, endKey: 'k', targetId: 8, targetKey: 'j', route: { runs: [], length: 0 } } });
		const f: TownFile = { v: 1, town: t, past: [], owned: {}, endBackoff: { 'bot/k': { n: 2, until: 99 } } };
		saveTownFile(path, f);
		expect(loadTownFile(path)).toEqual(f);
		saveTownFile(path, { v: 1, town: null, past: [], owned: {} });
		expect(loadTownFile(path).endBackoff).toBeUndefined();
	});

	it('a search that gives up on an end is remembered in the file, with no district yet', async () => {
		const path = tempState('Roads');
		const planner = stubPlanner({
			*search(ctx) {
				ctx.backoff.fail('bot/k');
				return { candidate: null, counts: { 'too-steep': 1 }, tried: 1 };
			},
		});
		// A world with ground: a bot that finds no place first lands, then idles near a spot of its own (the engine's idle wander).
		const world = new FakeWorld();
		stage(world, { x0: 100, x1: 160, z0: 290, z1: 330 });
		const { h } = start(defOf(planner), world, path);
		const saved = () => {
			try {
				return stateOf(path).endBackoff?.['bot/k'] ?? null;
			} catch {
				return null;
			}
		};
		const savedAtOnce = await wait(() => saved() !== null, 3_000); // before the bot is stopped (stopping saves too)
		await h.stop();
		expect(savedAtOnce).toBe(true);
		expect(saved()).toMatchObject({ n: expect.any(Number) });
		expect(stateOf(path).town).toBeNull();
		// Red on: an engine that saves only when it has a district (a restart would try the same end at once).
	}, 30_000);

	it('an end that fails waits 1, 2, 4, 8, 16 minutes, then 16 again; a clear forgets it', () => {
		const file: TownFile = { v: 1, town: null, past: [], owned: {} };
		let now = 1_000_000;
		const book = backoffBook(file, () => now);
		const waits: number[] = [];
		for (let i = 0; i < 7; i++) {
			book.fail('a');
			waits.push((file.endBackoff!.a.until - now) / 60_000);
			expect(book.blocked('a')).toBe(true);
			now = file.endBackoff!.a.until;
			expect(book.blocked('a')).toBe(false);
		}
		expect(waits).toEqual([1, 2, 4, 8, 16, 16, 16]);
		expect(book.blocked('b')).toBe(false);
		book.clear('a');
		expect(file.endBackoff).toEqual({});
		// Red on: a schedule that does not double (or doubles without a cap), a `blocked` that stays true at `until`.
	});

	it('an end given up for good (`fail(ref, true)`) is never tried again, and a clear still forgets it', () => {
		const file: TownFile = { v: 1, town: null, past: [], owned: {} };
		let now = 1_000_000;
		const book = backoffBook(file, () => now);
		book.fail('half-built', true);
		book.fail('late');
		book.fail('half-built'); // a plain fail after a forever one must not lift it
		now += 365 * 24 * 3_600_000;
		expect(book.blocked('half-built')).toBe(true);
		expect(book.blocked('late')).toBe(false);
		expect(loadAfter(file).endBackoff!['half-built'].until).toBe(Number.MAX_SAFE_INTEGER); // it survives the state file
		book.clear('half-built');
		expect(book.blocked('half-built')).toBe(false);
		// Red on: a `forever` that is ignored (a road with debris is tried again after a minute: a second, mostly parallel road).
	});
});
