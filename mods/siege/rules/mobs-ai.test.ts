// Treasure Siege B4b A: the mob AI (spec B section 7). The parts of the siege on the fake host, driven by hand: `drive` is the
// director's tick (the AI moves the mobs, then the navigator spends its pool), so a test sees every tick.
import { describe, it, expect, vi } from 'vitest';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import type { Cell } from '../../../src/mods/types';
import { mobDefs } from '../mobs';
import { SOUND } from '../sounds';
import { Cells, LAVA } from './cells';
import { ATTACK_TEXT, SOFT_NOTE, type AiCtx, type AiOutcome } from './mobs-ai';
import { makeRig, T0, type Rig } from './rig.test';

vi.setConfig({ testTimeout: 60_000 });

const STONE = BLOCK_BY_NAME['stone'].id, LAVA_ID = BLOCK_BY_NAME['lava'].id;
const ctx = (wave = 1, won = 0, treasure: Cell = T0): AiCtx => ({ wave, won, treasure });
const def = (r: Rig, name: string) => mobDefs(r.tuning).find((d) => d.name === name)!;
const cellOf = (m: { x: number; y: number; z: number }): Cell => ({ x: Math.floor(m.x), y: Math.floor(m.y + 1e-6), z: Math.floor(m.z) });
const key = (c: Cell) => `${c.x},${c.y},${c.z}`;

/** One director tick for the AI: the AI first, then the navigator's pool. Returns the AI's outcome. */
function tick(r: Rig, c: AiCtx = ctx()): AiOutcome {
	const out = r.ai.tick(100, c);
	r.nav.step(r.tuning.nav.pool);
	return out;
}
/** Runs up to `n` ticks, `each` after every tick (return true to stop). Returns the ticks run. */
function drive(r: Rig, n: number, c: AiCtx = ctx(), each?: (i: number, out: AiOutcome) => boolean | void): number {
	for (let i = 1; i <= n; i++) {
		const out = tick(r, c);
		if (each?.(i, out) === true) return i;
	}
	return n;
}
const spawn = (r: Rig, name: string, gate: Cell, idx = 0, wave = 1) => {
	r.ai.setTreasure(T0);
	if (!r.ai.spawn(def(r, name), idx, gate, wave)) throw new Error('spawn refused');
	return r.book.all().at(-1)!;
};
const rig = (o: Parameters<typeof makeRig>[0] = {}) => makeRig({ siege: false, chunks: 'near', ...o });
const fill = (r: Rig, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, id: number) => {
	for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) r.fake.world.setBlock(x, y, z, id);
};
/** Spies on `nav.request`: the key and the mob's position at each call. */
function spyRequests(r: Rig) {
	const calls: { key: string; tick: number; z: number; x: number }[] = [];
	let tickNo = 0;
	const orig = r.nav.request.bind(r.nav);
	r.nav.request = (k, kind, from, goal, hint, body) => {
		const m = r.book.all()[0];
		calls.push({ key: k, tick: tickNo, z: m?.z ?? NaN, x: m?.x ?? NaN });
		orig(k, kind, from, goal, hint, body);
	};
	return { calls, tick: (n: number) => { tickNo = n; } };
}

describe('Cells.near: face adjacency of the feet or head cell (the one rule for the goal and the attack)', () => {
	const r = rig();
	const cells = new Cells(r.api);
	const T: Cell = { x: 10, y: 20, z: 10 };
	it.each<[string, number, number, number, number, boolean]>([
		['feet beside', 11, 20, 10, 2, true],
		['feet beside, z', 10, 20, 11, 2, true],
		['feet on top', 10, 21, 10, 2, true],
		['feet below (body 1)', 10, 19, 10, 1, true],
		['head beside (feet one lower)', 11, 19, 10, 2, true],
		['head below the treasure (feet two lower)', 10, 18, 10, 2, true],
		['head below, body 1 is too short', 10, 18, 10, 1, false],
		['head beside is not enough for a body of one', 11, 19, 10, 1, false],
		['the diagonal at the same level', 11, 20, 11, 2, false],
		['the diagonal one up', 11, 21, 10, 2, false],
		['the corner', 11, 21, 11, 2, false],
		['the head on a diagonal', 11, 19, 11, 2, false],
		['two away', 12, 20, 10, 2, false],
	])('%s', (_n, x, y, z, h, want) => {
		expect(cells.near(x, y, z, h, T)).toBe(want);
	});

	it('uses the wrapped delta: x=511 is next to a treasure at x=0 on a planet world', () => {
		const w = makeRig({ siege: false, wraps: true, chunks: 'none', treasure: null });
		const c = new Cells(w.api);
		expect(c.near(511, 20, 100, 2, { x: 0, y: 20, z: 100 })).toBe(true);
		expect(c.near(510, 20, 100, 2, { x: 0, y: 20, z: 100 })).toBe(false);
	});
});

describe('walking', () => {
	it('walks a straight path at the speed of its kind, one tenth of a second at a time, and faces where it goes (yaw = atan2(-dx, -dz))', () => {
		const r = rig();
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		const step: number[] = [];
		let prev = { x: m.x, y: m.y, z: m.z };
		const n = drive(r, 400, ctx(), () => {
			const d = Math.hypot(m.x - prev.x, m.z - prev.z);
			if (d > 0) step.push(d);
			prev = { x: m.x, y: m.y, z: m.z };
			return r.cells.near(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2, T0);
		});
		expect(n).toBeGreaterThan(125);
		expect(n).toBeLessThan(150);
		for (const d of step) expect(d).toBeCloseTo(def(r, 'zombie').speed * 0.1, 9);
		expect(Math.abs(m.yaw)).toBeLessThan(1e-9); // walking toward -z looks at -z
		expect(m.z).toBeLessThan(266);
		expect(m.x).toBe(264.5);
	});

	it('east is yaw -pi/2 and the runner is faster than the zombie', () => {
		const r = rig({ treasure: [264, 20, 264] });
		const m = spawn(r, 'runner', { x: 246, y: 20, z: 264 });
		const t0 = drive(r, 400, ctx(), () => r.cells.near(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2, T0));
		expect(m.yaw).toBeCloseTo(-Math.PI / 2, 9);
		const z = rig();
		const zm = spawn(z, 'zombie', { x: 246, y: 20, z: 264 });
		const t1 = drive(z, 400, ctx(), () => z.cells.near(Math.floor(zm.x), Math.floor(zm.y), Math.floor(zm.z), 2, T0));
		expect(t0).toBeLessThan(t1);
		expect(t1 / t0).toBeGreaterThan(1.5);
	});

	it('mobs of one gate and kind share ONE path request and walk the same cells', () => {
		const r = rig();
		const spy = spyRequests(r);
		const gate = { x: 264, y: 20, z: 284 };
		const seq: Cell[][] = [[], [], []];
		const mobs = [spawn(r, 'zombie', gate)];
		for (let i = 1; i <= 160; i++) {
			spy.tick(i);
			if (i === 6) mobs.push(spawn(r, 'zombie', gate));
			if (i === 12) mobs.push(spawn(r, 'runner', gate));
			tick(r);
			mobs.forEach((m, k) => { const c = cellOf(m); const s = seq[k]; if (s.length === 0 || key(s.at(-1)!) !== key(c)) s.push(c); });
		}
		expect(spy.calls.filter((c) => c.key.startsWith('path:'))).toHaveLength(1);
		expect(spy.calls[0].key).toBe('path:0:walker');
		expect(seq[0].length).toBeGreaterThan(10);
		expect(seq[1].map(key)).toEqual(seq[0].map(key).slice(0, seq[1].length));
		expect(seq[2].map(key)).toEqual(seq[0].map(key).slice(0, seq[2].length));
	});

	it('a crawler and a zombie at one gate ask separately (the kinds do not share)', () => {
		const r = rig();
		const spy = spyRequests(r);
		spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		spawn(r, 'crawler', { x: 264, y: 20, z: 284 });
		drive(r, 3);
		expect(spy.calls.map((c) => c.key).sort()).toEqual(['path:0:climber:1', 'path:0:walker']);
	});

	it('reads the next cells again every tick: a wall put in the way is walked around, never into', () => {
		const r = rig();
		const spy = spyRequests(r);
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		drive(r, 15);
		fill(r, 261, 267, 20, 21, 272, 272, STONE); // no edit event: only the lookahead can see it
		let inside = 0;
		const n = drive(r, 400, ctx(), () => {
			if (r.cells.blocked(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2)) inside++;
			return r.cells.near(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2, T0);
		});
		expect(inside).toBe(0);
		expect(n).toBeLessThan(400);
		const replan = spy.calls.find((c) => c.key.includes('@'))!;
		expect(replan).toBeDefined();
		expect(replan.z).toBeLessThanOrEqual(276.5); // it saw the wall at the lookahead (3 cells), not before
		expect(replan.z).toBeGreaterThan(272);
	});

	it('a block edit near the path makes it be read again at once: the replan comes long before the wall', () => {
		const r = rig();
		const spy = spyRequests(r);
		spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		drive(r, 15);
		fill(r, 261, 267, 20, 21, 272, 272, STONE);
		r.ai.onBlockEdit({ kind: 'place', x: 264, y: 20, z: 272, oldId: 0, newId: STONE });
		drive(r, 2);
		const replan = spy.calls.find((c) => c.key.includes('@'))!;
		expect(replan).toBeDefined();
		expect(replan.z).toBeGreaterThan(278); // 7+ cells before the wall
	});

	// EDIT_REACH is 3 cells on each axis: an edit exactly 3 away makes the route be read again, 4 away does not. (The route is the straight
	// line x 264, y 20, z 284 down to the treasure; the wall at z 272 is only seen early when the route is read again.)
	it.each([
		['x', 267, 20, 272, 268, 20, 272],
		['y', 264, 23, 272, 264, 24, 272],
		['z', 264, 20, 287, 264, 20, 288],
	])('the reach of an edit is 3 cells on %s: at 3 the route is read again at once, at 4 the mob finds the wall at the lookahead', (_axis, ix, iy, iz, ox, oy, oz) => {
		const replanZ = (x: number, y: number, z: number): number => {
			const r = rig();
			const spy = spyRequests(r);
			spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
			drive(r, 15);
			fill(r, 261, 267, 20, 21, 272, 272, STONE);
			r.ai.onBlockEdit({ kind: 'place', x, y, z, oldId: 0, newId: STONE });
			drive(r, 2);
			const replan = spy.calls.find((c) => c.key.includes('@'));
			return replan === undefined ? -Infinity : replan.z;
		};
		expect(replanZ(ix as number, iy as number, iz as number)).toBeGreaterThan(278); // read again at once: the replan comes long before the wall
		expect(replanZ(ox as number, oy as number, oz as number)).toBe(-Infinity); // not read again within two ticks
	});

	it('an edit far from the path changes nothing; a rotate or an overflow behaves as the contract says', () => {
		const r = rig();
		const spy = spyRequests(r);
		spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		drive(r, 15);
		fill(r, 261, 267, 20, 21, 272, 272, STONE);
		r.ai.onBlockEdit({ kind: 'place', x: 250, y: 20, z: 250, oldId: 0, newId: STONE }); // 14 away
		r.ai.onBlockEdit({ kind: 'rotate', x: 264, y: 20, z: 272, oldId: 0, newId: STONE }); // a rotation changes no cell
		drive(r, 2);
		expect(spy.calls.filter((c) => c.key.includes('@'))).toHaveLength(0);
		r.ai.onBlockEdit({ kind: 'overflow' }); // the queue was cut: every route is read again
		drive(r, 2);
		expect(spy.calls.filter((c) => c.key.includes('@')).length).toBeGreaterThanOrEqual(1);
	});

	it('a blast of many edits reads every route again, whatever the distance', () => {
		const r = rig();
		const spy = spyRequests(r);
		spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		drive(r, 15);
		fill(r, 261, 267, 20, 21, 272, 272, STONE);
		for (let i = 0; i < 40; i++) r.ai.onBlockEdit({ kind: 'blast', x: 200 + i, y: 20, z: 200, oldId: 0, newId: 0 });
		drive(r, 2);
		expect(spy.calls.filter((c) => c.key.includes('@')).length).toBeGreaterThanOrEqual(1);
	});

	it('lava is a wall: the path goes around a pool, and a mob never has its feet in lava', () => {
		const r = rig();
		fill(r, 260, 268, 20, 20, 272, 278, LAVA_ID);
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		let burnt = 0;
		const n = drive(r, 600, ctx(), () => {
			if (r.cells.cls(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z)) === LAVA) burnt++;
			return r.cells.near(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2, T0);
		});
		expect(burnt).toBe(0);
		expect(n).toBeLessThan(600);
	});

	it('a mob whose feet are in lava puffs at once and drops nothing', () => {
		const r = rig();
		const gate = { x: 264, y: 20, z: 284 };
		r.fake.world.setBlock(gate.x, gate.y, gate.z, LAVA_ID);
		const m = spawn(r, 'zombie', gate);
		const id = m.id;
		tick(r);
		expect(r.book.get(id)).toBeUndefined();
		expect(r.fake.rec.mobs.find((c) => c.op === 'remove' && c.id === id)).toMatchObject({ how: 'puff' });
		expect(r.fake.out.given).toEqual([]);
	});

	it('a mob across the seam of a planet world walks over it with a canonical x all the way', () => {
		const t: Cell = { x: 10, y: 20, z: 264 };
		const r = makeRig({
			siege: false, wraps: true, chunks: 'none', treasure: [t.x, t.y, t.z],
			load: (f) => { for (const cx of [30, 31, 0, 1]) for (let cz = 15; cz <= 17; cz++) f.loadFlat(cx, cz); },
		});
		r.ai.setTreasure(t);
		r.ai.spawn(def(r, 'zombie'), 0, { x: 500, y: 20, z: 264 }, 1);
		const m = r.book.all()[0];
		let crossed = false;
		const n = drive(r, 400, ctx(1, 0, t), () => {
			expect(m.x).toBeGreaterThanOrEqual(0);
			expect(m.x).toBeLessThan(512);
			if (m.x < 100) crossed = true;
			return r.cells.near(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2, t);
		});
		expect(crossed).toBe(true);
		expect(n).toBeLessThan(400);
		expect(n).toBeGreaterThan(130); // about 22 blocks at 1.4 blocks a second, not 490
		expect(n).toBeLessThan(200);
	});
});

describe('spawn, steps and idle mobs', () => {
	it('a mob is born facing the treasure (yaw = atan2(-dx, -dz): 0 looks at -z)', () => {
		const south = rig();
		spawn(south, 'zombie', { x: 264, y: 20, z: 284 });
		expect(south.fake.rec.mobs[0]).toMatchObject({ op: 'spawn', model: 'zombie', x: 264.5, y: 20, z: 284.5 });
		expect(Math.abs((south.fake.rec.mobs[0] as { yaw: number }).yaw)).toBeLessThan(1e-9);
		const east = rig();
		spawn(east, 'zombie', { x: 284, y: 20, z: 264 });
		expect((east.fake.rec.mobs[0] as { yaw: number }).yaw).toBeCloseTo(Math.PI / 2, 9);
	});

	it('a refused spawn (box cap) returns false and keeps nothing', () => {
		const r = rig({ boxCap: 1 });
		r.ai.setTreasure(T0);
		expect(r.ai.spawn(def(r, 'zombie'), 0, { x: 264, y: 20, z: 284 }, 1)).toBe(false);
		expect(r.ai.live()).toBe(0);
	});

	it('steps up one block and down again over a ridge: its height changes as it crosses, never inside a block, never a false fall', () => {
		const r = rig();
		fill(r, 250, 280, 20, 20, 276, 278, STONE); // a ridge three blocks wide, one high
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		const ys = new Set<number>();
		let bad = 0;
		const n = drive(r, 500, ctx(), () => {
			ys.add(m.y);
			if (r.cells.blocked(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2)) bad++;
			return r.cells.near(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2, T0);
		});
		expect(n).toBeLessThan(500);
		expect([...ys].sort()).toEqual([20, 21]);
		expect(bad).toBe(0);
		expect(m.y).toBe(20);
	});

	it('a search nobody waits for any more is cancelled (every mob that asked is gone)', () => {
		const r = rig({ tuning: { nav: { pool: 100 } } });
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		r.ai.tick(100, ctx());
		expect(r.nav.queued() + r.nav.inFlight()).toBe(1);
		r.book.remove(m.id, 'silent');
		r.ai.tick(100, ctx());
		expect(r.nav.queued() + r.nav.inFlight()).toBe(0);
	});

	it('a mob waiting beside the treasure for its turn is never stuck', () => {
		const r = rig({ tuning: { ai: { stuckMs: 10_000 }, director: { attackMs: 60_000 } } });
		const mobs = [spawn(r, 'zombie', { x: 264, y: 20, z: 265 }, 0), spawn(r, 'zombie', { x: 263, y: 20, z: 264 }, 1)];
		drive(r, 300); // 30 s: three stuck limits
		for (const m of mobs) expect(r.book.get(m.id)).toBeDefined();
	});

	it('endWave takes every mob, search, route and crack down', () => {
		const r = rig();
		spawn(r, 'zombie', { x: 264, y: 20, z: 265 }, 0);
		spawn(r, 'zombie', { x: 264, y: 20, z: 284 }, 1);
		drive(r, 3);
		r.ai.endWave('silent');
		expect(r.book.count()).toBe(0);
		expect(r.nav.queued() + r.nav.inFlight()).toBe(0);
		expect(r.ai.attackMs()).toBe(0);
		expect(r.fake.rec.hud.has('siege:attack')).toBe(false);
		expect(r.fake.rec.mobs.filter((c) => c.op === 'remove').every((c) => c.op === 'remove' && c.how === 'silent')).toBe(true);
	});
});

describe('the climber', () => {
	it('a crawler climbs a pillar to a treasure on top of it; a zombie never gets to mine it', () => {
		const t: Cell = { x: 264, y: 26, z: 264 };
		const r = rig({ treasure: [t.x, t.y, t.z], load: (f) => { for (let y = 20; y <= 25; y++) f.world.setBlock(t.x, y, t.z, STONE); } });
		const c = spawn(r, 'crawler', { x: 264, y: 20, z: 274 });
		const z = spawn(r, 'zombie', { x: 270, y: 20, z: 274 }, 1);
		let crawlerNear = -1, zombieNear = false;
		for (let i = 1; i <= 700; i++) {
			tick(r, ctx(1, 0, t));
			if (crawlerNear < 0 && r.cells.near(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z), 1, t)) crawlerNear = i;
			if (r.book.get(z.id) !== undefined && r.cells.near(Math.floor(z.x), Math.floor(z.y), Math.floor(z.z), 2, t)) zombieNear = true;
			if (crawlerNear >= 0) break;
		}
		expect(crawlerNear).toBeGreaterThan(0);
		expect(c.y).toBeGreaterThanOrEqual(25);
		expect(zombieNear).toBe(false);
	});
});

describe('no path: the best node and the 6 s backoff', () => {
	/** The treasure sealed in stone on every side its mobs could use. */
	const seal = (r: Rig) => {
		fill(r, T0.x - 1, T0.x + 1, 20, 21, T0.z - 1, T0.z + 1, STONE);
		r.fake.world.setBlock(T0.x, T0.y, T0.z, BLOCK_BY_NAME['treasure_block'].id);
	};

	it('walks to the closest point and waits; asks again only after 6 s', () => {
		const r = rig();
		seal(r);
		const spy = spyRequests(r);
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		for (let i = 1; i <= 500; i++) { spy.tick(i); tick(r); }
		const paths = spy.calls.filter((c) => c.key.startsWith('path:'));
		expect(paths.length).toBeGreaterThanOrEqual(4);
		for (let i = 1; i < paths.length; i++) expect(paths[i].tick - paths[i - 1].tick).toBeGreaterThanOrEqual(60);
		expect(m.z).toBeLessThan(270); // it walked up to the stone
		expect(m.z).toBeGreaterThan(266);
	});

	it('the backoff follows the tuning (12 s)', () => {
		const r = rig({ tuning: { nav: { backoffMs: 12_000 } } });
		seal(r);
		const spy = spyRequests(r);
		spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		for (let i = 1; i <= 500; i++) { spy.tick(i); tick(r); }
		const paths = spy.calls.filter((c) => c.key.startsWith('path:'));
		expect(paths.length).toBeGreaterThanOrEqual(2);
		for (let i = 1; i < paths.length; i++) expect(paths[i].tick - paths[i - 1].tick).toBeGreaterThanOrEqual(120);
	});

	it('stuck: no half block of progress in stuckMs removes the mob in a puff and gives nothing; a mob that is walking is not touched', () => {
		const r = rig({ tuning: { ai: { stuckMs: 10_000 } } });
		seal(r);
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		let still = 0, goneAt = -1, stillSince = -1;
		let prev = { x: m.x, z: m.z };
		for (let i = 1; i <= 500 && goneAt < 0; i++) {
			tick(r);
			if (r.book.get(m.id) === undefined) { goneAt = i; break; }
			if (Math.hypot(m.x - prev.x, m.z - prev.z) < 1e-9) { if (stillSince < 0) stillSince = i; still++; } else stillSince = -1;
			prev = { x: m.x, z: m.z };
		}
		expect(goneAt).toBeGreaterThan(0);
		expect(goneAt - stillSince).toBeGreaterThanOrEqual(92);
		expect(goneAt - stillSince).toBeLessThanOrEqual(104);
		expect(r.fake.rec.mobs.find((c) => c.op === 'remove' && c.id === m.id)).toMatchObject({ how: 'puff' });
		expect(r.fake.out.given).toEqual([]);
		expect(still).toBeGreaterThan(0);
	});
});

describe('gravity, unsticking and holding on a cell that is not loaded', () => {
	it('falls up to 3 cells a tick and lands on the ground', () => {
		const r = rig();
		const gate = { x: 264, y: 20, z: 284 };
		fill(r, 264, 264, 15, 19, 284, 284, 0); // a 5-deep hole under the gate
		const m = spawn(r, 'zombie', gate);
		const ys: number[] = [];
		for (let i = 0; i < 3; i++) { tick(r); ys.push(m.y); }
		expect(ys).toEqual([17, 15, 15]);
	});

	it('a block put in its body: no outgoing edge, it puffs after 5 s (not before) and drops nothing', () => {
		const r = rig();
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		drive(r, 3);
		const c = cellOf(m);
		r.fake.world.setBlock(c.x, c.y + 1, c.z, STONE);
		let goneAt = -1;
		for (let i = 1; i <= 80; i++) { tick(r); if (r.book.get(m.id) === undefined) { goneAt = i; break; } }
		expect(goneAt).toBeGreaterThanOrEqual(49);
		expect(goneAt).toBeLessThanOrEqual(51);
		expect(r.fake.rec.mobs.find((x) => x.op === 'remove' && x.id === m.id)).toMatchObject({ how: 'puff' });
		expect(r.fake.out.given).toEqual([]);
	});

	it('the 5 s restarts when the block goes away', () => {
		const r = rig();
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		drive(r, 3);
		const c = cellOf(m);
		r.fake.world.setBlock(c.x, c.y + 1, c.z, STONE);
		drive(r, 40);
		r.fake.world.setBlock(c.x, c.y + 1, c.z, 0);
		drive(r, 1);
		r.fake.world.setBlock(c.x, c.y + 1, c.z, STONE);
		drive(r, 40); // 8 s of block in all, never 5 s in a row
		expect(r.book.get(m.id)).toBeDefined();
	});

	it('holds on a next cell that reads -1: it stands still, and neither the stuck clock nor the no-edge clock runs; it goes on when the cell loads', () => {
		const r = rig({ tuning: { ai: { stuckMs: 10_000 } }, chunks: 'none', load: (f) => { for (let cx = 15; cx <= 17; cx++) for (let cz = 16; cz <= 17; cz++) f.loadFlat(cx, cz); } });
		// the gate is in chunk z=17 (272..287), the treasure in chunk z=16: drop the middle after the path is known
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		drive(r, 12);
		const frozenAt = m.z;
		r.fake.world.dropChunk(16, 16);
		drive(r, 10);
		// it reaches the edge of the chunk (z = 272) and holds
		drive(r, 300);
		const held = { x: m.x, z: m.z };
		expect(m.z).toBeLessThan(frozenAt);
		expect(m.z).toBeGreaterThanOrEqual(272.49); // it never steps into the cell that reads -1
		drive(r, 600); // a minute: six times the stuck limit
		expect(r.book.get(m.id)).toBeDefined();
		expect({ x: m.x, z: m.z }).toEqual(held);
		r.fake.loadFlat(16, 16);
		const n = drive(r, 400, ctx(), () => r.cells.near(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 2, T0));
		expect(n).toBeLessThan(400);
		expect(r.book.get(m.id)).toBeDefined();
	});

	it('holds when its own cell reads -1', () => {
		const r = rig({ chunks: 'none', load: (f) => { for (let cx = 15; cx <= 17; cx++) for (let cz = 15; cz <= 17; cz++) f.loadFlat(cx, cz); } });
		const m = spawn(r, 'zombie', { x: 264, y: 20, z: 284 });
		drive(r, 5);
		r.fake.world.dropChunk(16, 17);
		const at = { x: m.x, z: m.z };
		drive(r, 600);
		expect(r.book.get(m.id)).toBeDefined();
		expect({ x: m.x, z: m.z }).toEqual(at);
	});
});

describe('the attack on the treasure', () => {
	const near3 = (r: Rig) => [
		spawn(r, 'zombie', { x: 264, y: 20, z: 265 }, 0),
		spawn(r, 'zombie', { x: 263, y: 20, z: 264 }, 1),
		spawn(r, 'zombie', { x: 265, y: 20, z: 264 }, 2),
	];
	const cracks = (r: Rig) => r.fake.rec.fx.flatMap((f) => (f.op === 'cracks' && f.key === 'mod:siege:treasure' ? [f] : []));

	it('takes 10 s of one mob mining, however many are next to it; the cracks climb from 0 to 9', () => {
		const r = rig();
		near3(r);
		const n = drive(r, 300, ctx(), (_i, out) => out === 'fell');
		expect(n).toBe(100);
		const stages = cracks(r).filter((c) => c.cells !== null).map((c) => c.stage);
		expect(stages).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
		expect(cracks(r)[0].cells).toEqual([T0]);
		expect(cracks(r).at(-1)!.cells).toBeNull(); // cleared when the treasure falls
		expect(r.fake.rec.hud.has('siege:attack')).toBe(false);
	});

	it('shows the attack row with a red bar that grows with the mining', () => {
		const r = rig();
		near3(r);
		drive(r, 50);
		const row = r.fake.rec.hud.get('siege:attack')!;
		expect(row.text).toBe(ATTACK_TEXT);
		expect(row.bar).toBeCloseTo(0.5, 2);
		expect(row.color).toBe('#ff5a4a');
		expect(row.barColor).toBe('#ff5a4a');
	});

	it('when the miner is beaten the progress starts again with the next mob', () => {
		const r = rig();
		const mobs = near3(r);
		drive(r, 50);
		r.book.hurt(mobs[0].id, 999);
		const n = drive(r, 300, ctx(), (_i, out) => out === 'fell');
		expect(n).toBe(100);
		const c = cracks(r);
		const afterReset = c.findIndex((x, i) => i > 0 && x.cells === null);
		expect(afterReset).toBeGreaterThan(0); // cracks cleared in between
		expect(c[afterReset + 1]).toMatchObject({ stage: 0 });
	});

	it('with every miner gone the progress and the cracks are cleared, and nobody mines at a distance', () => {
		const r = rig();
		const mobs = near3(r);
		drive(r, 30);
		for (const m of mobs) r.book.remove(m.id, 'silent');
		drive(r, 2);
		expect(r.ai.attackMs()).toBe(0);
		expect(r.fake.rec.hud.has('siege:attack')).toBe(false);
		expect(cracks(r).at(-1)!.cells).toBeNull();
	});

	it('needs a face next to the treasure: a mob on the diagonal does not mine; one with its HEAD beside it does; a body of one does not', () => {
		const diag = rig();
		const m = spawn(diag, 'zombie', { x: 265, y: 20, z: 265 });
		tick(diag);
		expect(diag.ai.attackMs()).toBe(0);
		expect(diag.book.get(m.id)).toBeDefined();
		// the treasure one block up: a zombie beside the stone below has its head cell beside the treasure
		const t: Cell = { x: 264, y: 21, z: 264 };
		const high = rig({ treasure: [t.x, t.y, t.z], load: (f) => f.world.setBlock(264, 20, 264, STONE) });
		high.ai.setTreasure(t);
		high.ai.spawn(def(high, 'zombie'), 0, { x: 265, y: 20, z: 264 }, 1);
		high.ai.tick(100, ctx(1, 0, t));
		expect(high.ai.attackMs()).toBe(100);
		const low = rig({ treasure: [t.x, t.y, t.z], load: (f) => f.world.setBlock(264, 20, 264, STONE) });
		low.ai.setTreasure(t);
		low.ai.spawn(def(low, 'crawler'), 0, { x: 265, y: 20, z: 264 }, 1);
		low.ai.tick(100, ctx(1, 0, t));
		expect(low.ai.attackMs()).toBe(0);
	});

	it('the attack length follows the tuning', () => {
		const r = rig({ tuning: { director: { attackMs: 3_000 } } });
		near3(r);
		expect(drive(r, 300, ctx(), (_i, out) => out === 'fell')).toBe(30);
	});
});

describe('Cells.stand: what a body can stand in', () => {
	const r = rig();
	const cells = new Cells(r.api);
	const at = { x: 250, y: 20, z: 250 };
	const set = (dy: number, id: number) => r.fake.world.setBlock(at.x, at.y + dy, at.z, id);
	it('dry ground is ok; lava in the body or under it is bad; deep water is bad for a body of two, shallow water is wading; a solid block in the body is bad', () => {
		expect(cells.stand(at.x, at.y, at.z, 2, false)).toBe('ok');
		set(0, LAVA_ID);
		expect(cells.stand(at.x, at.y, at.z, 2, false)).toBe('bad');
		set(0, 0);
		set(1, LAVA_ID);
		expect(cells.stand(at.x, at.y, at.z, 2, false)).toBe('bad');
		expect(cells.stand(at.x, at.y, at.z, 1, false)).toBe('ok'); // a body of one does not reach it
		set(1, 0);
		set(0, BLOCK_BY_NAME['water'].id);
		expect(cells.stand(at.x, at.y, at.z, 2, false)).toBe('ok');
		expect(cells.stand(at.x, at.y, at.z, 1, false)).toBe('bad');
		set(1, BLOCK_BY_NAME['water'].id);
		expect(cells.stand(at.x, at.y, at.z, 2, false)).toBe('bad');
		set(0, 0);
		set(1, 0);
		set(1, STONE);
		expect(cells.stand(at.x, at.y, at.z, 2, false)).toBe('bad');
		set(1, 0);
	});
	it('no ground is bad for a walker and ok for a climber on a wall; a cell that reads -1 is a hold, not bad', () => {
		const x = 252;
		r.fake.world.setBlock(x, 19, at.z, 0);
		expect(cells.stand(x, 20, at.z, 2, false)).toBe('bad');
		expect(cells.stand(x, 20, at.z, 2, true)).toBe('ok'); // the ground beside the hole is a wall to hang on
		expect(cells.stand(x, 24, at.z, 2, true)).toBe('bad'); // high in the air, no wall within reach
		expect(cells.stand(8, 20, 8, 2, false)).toBe('hold'); // chunk (0,0) is not loaded
	});
});

describe('the treasure falls (ruling B9)', () => {
	/** A treasure in the rock at y=3 (bedrock at y=0 is inside the sphere) with a one-cell pocket beside it for the miner. */
	const rock = (tuning?: unknown) => {
		const t: Cell = { x: 264, y: 3, z: 264 };
		const r = rig({ tuning, treasure: [t.x, t.y, t.z], load: (f) => { f.world.setBlock(265, 3, 264, 0); f.world.setBlock(265, 4, 264, 0); } });
		r.ai.setTreasure(t);
		return { r, t };
	};
	const around = (r: Rig, t: Cell) => {
		const out = new Map<string, number>();
		for (let dx = -5; dx <= 5; dx++) for (let dy = -3; dy <= 5; dy++) for (let dz = -5; dz <= 5; dz++) {
			const y = t.y + dy;
			if (y >= 0) out.set(`${dx},${dy},${dz}`, r.fake.cell(t.x + dx, y, t.z + dz));
		}
		return out;
	};
	const fall = (r: Rig, t: Cell, wave: number, won: number) => {
		r.ai.spawn(def(r, 'zombie'), 0, { x: 265, y: 3, z: 264 }, wave);
		const before = around(r, t);
		const n = drive(r, 300, ctx(wave, won, t), (_i, out) => out === 'fell');
		expect(n).toBe(100);
		return { before, after: around(r, t) };
	};
	const changed = (a: Map<string, number>, b: Map<string, number>) => [...a].filter(([k, v]) => b.get(k) !== v).map(([k]) => k);

	it.each<[number, number, boolean, boolean]>([
		// wave, won, hard, note
		[1, 0, false, false],
		[1, 1, false, false],
		[2, 0, false, false],
		[2, 1, false, true],
		[3, 0, false, false],
		[3, 1, true, false],
		[4, 2, true, false],
		[5, 0, false, false],
	])('wave %i after %i won: hard %s, note %s', (wave, won, hard, note) => {
		const { r, t } = rock();
		const lost: Cell[][] = [];
		const real = r.api.loseTreasure.bind(r.api);
		r.api.loseTreasure = (p, cells, o) => { lost.push([...cells]); return real(p, cells, o); };
		const { before, after } = fall(r, t, wave, won);
		for (const c of lost.flat()) expect(r.fake.cell(c.x, c.y, c.z) === BLOCK_BY_NAME['bedrock'].id).toBe(false); // bedrock is never asked for
		const diff = changed(before, after);
		const stoneCells = [...before].filter(([k, v]) => {
			const [dx, dy, dz] = k.split(',').map(Number);
			return dx * dx + dy * dy + dz * dz <= 9 && dy >= 0 && v !== 0 && v !== BLOCK_BY_NAME['bedrock'].id && !(dx === 0 && dy === 0 && dz === 0);
		}).length;
		if (hard) {
			expect(diff.length).toBe(stoneCells + 1); // the HEMISPHERE (the treasure's level and above) and the treasure cell
			expect(diff).toContain('0,0,0');
			expect(stoneCells).toBeGreaterThan(10);
			expect(r.fake.cell(t.x, 0, t.z)).toBe(BLOCK_BY_NAME['bedrock'].id); // bedrock stays
			expect(r.fake.cell(t.x, 3 + 4, t.z)).toBe(before.get('0,4,0')); // outside the radius stays
			// the ground under the treasure stays flat: nothing below the treasure's own y is touched
			for (const [k, v] of before) if (Number(k.split(',')[1]) < 0) expect(after.get(k), `cell ${k}`).toBe(v);
			expect(r.fake.rec.fx.some((f) => f.op === 'blast')).toBe(true);
		} else {
			expect(diff).toEqual(['0,0,0']); // only the treasure cell
			expect(r.fake.rec.fx.some((f) => f.op === 'blast')).toBe(false);
			expect(r.fake.rec.fx.some((f) => f.op === 'puff')).toBe(true);
		}
		expect(r.fake.treasureToasts).toHaveLength(1);
		expect(r.fake.treasureToasts[0].includes(SOFT_NOTE)).toBe(note);
		expect(r.fake.player.inventory['treasure_block']).toBe(1);
		expect(r.fake.rec.sounds.map((s) => s.name)).toContain(SOUND.lost);
		// Local, not positional: a positional sound is silent beyond 32 blocks, and the child may stand 50 away (the wave holds beyond that).
		expect(r.fake.rec.sounds.find((s) => s.name === SOUND.lost)!.at).toBeNull();
		expect(r.book.count()).toBe(0);
		expect(r.fake.rec.hud.has('siege:attack')).toBe(false);
	});

	it('the blast never asks for an unbreakable block (hardness 0: bedrock) even when one stands inside the hemisphere', () => {
		// The check above ("bedrock is never asked for") is empty in the plain rock() world: bedrock sits at y 0, below the hemisphere.
		// Here bedrock is put INSIDE it, next to ordinary stone, so the guard has something to refuse.
		const { r, t } = rock();
		const BED = BLOCK_BY_NAME['bedrock'].id;
		r.fake.world.setBlock(t.x, t.y + 1, t.z + 1, BED);
		const lost: Cell[][] = [];
		const real = r.api.loseTreasure.bind(r.api);
		r.api.loseTreasure = (p, cells, o) => { lost.push([...cells]); return real(p, cells, o); };
		fall(r, t, 3, 1); // hard: wave 3 after one win
		const asked = lost.flat().map((c) => `${c.x},${c.y},${c.z}`);
		expect(asked).toContain(`${t.x},${t.y + 1},${t.z - 1}`);      // the stone on the other side is asked for
		expect(asked).not.toContain(`${t.x},${t.y + 1},${t.z + 1}`);  // the bedrock is not
		expect(r.fake.cell(t.x, t.y + 1, t.z + 1)).toBe(BED);
	});

	it('the blast keeps every defence of the pack: Berry Turret, Pebble Shooter, Pop Mine, Arc Cannon, Big Berry Turret, in any facing and gray or full', () => {
		const { r, t } = rock();
		const id = (name: string, facing = 0, empty = false) => r.api.withVariant(r.api.idOf(name), { facing: facing as 0, empty });
		const kept: [number, number, number, number][] = [
			[-1, 0, 0, id('berry_turret', 1)], [0, 1, 0, id('pebble_shooter', 2)], [0, 0, -2, id('pop_mine')], [-2, 1, 1, id('arc_cannon', 3, true)],
			[1, 2, 1, id('big_berry_turret')], [0, 0, 2, id('pop_mine', 0, true)],
		];
		for (const [dx, dy, dz, b] of kept) r.fake.world.setBlock(t.x + dx, t.y + dy, t.z + dz, b);
		const { before, after } = fall(r, t, 3, 1);
		for (const [dx, dy, dz, b] of kept) expect(r.fake.cell(t.x + dx, t.y + dy, t.z + dz), `${dx},${dy},${dz}`).toBe(b);
		// ... while the stone round them goes
		const diff = changed(before, after);
		expect(diff.length).toBeGreaterThan(10);
		for (const [dx, dy, dz] of kept) expect(diff).not.toContain(`${dx},${dy},${dz}`);
		// and none of them was ever asked for
		expect(r.fake.treasureToasts).toHaveLength(1);
	});

	it('the blast keeps the block under each kept defence, so a defence never floats over a hole (the treasure cell itself must go)', () => {
		// The playtest: a turret on a block of the hemisphere was left in the air over the crater.
		const { r, t } = rock();
		const turret = r.api.idOf('berry_turret'), shooter = r.api.idOf('pebble_shooter');
		const kept: [number, number, number, number][] = [[-2, 2, 0, turret], [1, 1, 1, shooter], [0, 1, 0, turret], [2, 4, 0, shooter]]; // the last stands outside the radius, on the edge of the hemisphere
		for (const [dx, dy, dz, b] of kept) r.fake.world.setBlock(t.x + dx, t.y + dy, t.z + dz, b);
		const { before, after } = fall(r, t, 3, 1);
		for (const [dx, dy, dz, b] of kept) {
			expect(r.fake.cell(t.x + dx, t.y + dy, t.z + dz), `defence ${dx},${dy},${dz}`).toBe(b);
			if (dx === 0 && dy === 1 && dz === 0) continue; // on top of the treasure: its support is the treasure cell, which falls
			const k = `${dx},${dy - 1},${dz}`;
			expect(before.get(k), `support ${k} was a block`).not.toBe(0);
			expect(after.get(k), `support ${k} is still there`).toBe(before.get(k));
		}
		expect(changed(before, after).length).toBeGreaterThan(10); // the rest of the hemisphere still goes
	});

	it('a defence outside the blast, and a hard fall with no defence near, are as before', () => {
		const { r, t } = rock();
		const turret = r.api.idOf('berry_turret');
		r.fake.world.setBlock(t.x - 4, t.y, t.z, turret);
		const { before, after } = fall(r, t, 3, 1);
		expect(r.fake.cell(t.x - 4, t.y, t.z)).toBe(turret);
		expect(changed(before, after).length).toBeGreaterThan(10);
	});

	it('the mobs end in puffs when the treasure falls', () => {
		const { r, t } = rock();
		fall(r, t, 1, 0);
		const removes = r.fake.rec.mobs.filter((c) => c.op === 'remove');
		expect(removes.length).toBe(1);
		expect(removes[0]).toMatchObject({ how: 'puff' });
	});

	it('two tuning values restore the original dynamite: blastBreaksFromWave 1 and blastNeedsWin false break blocks in wave 1', () => {
		const { r, t } = rock({ director: { blastBreaksFromWave: 1, blastNeedsWin: false } });
		const { before, after } = fall(r, t, 1, 0);
		expect(changed(before, after).length).toBeGreaterThan(10);
		expect(r.fake.rec.fx.some((f) => f.op === 'blast')).toBe(true);
		expect(r.fake.treasureToasts[0].includes(SOFT_NOTE)).toBe(false);
	});

	it('the wave number of the crater follows the tuning (from wave 5)', () => {
		const a = rock({ director: { blastBreaksFromWave: 5 } });
		const x = fall(a.r, a.t, 3, 1);
		expect(changed(x.before, x.after)).toEqual(['0,0,0']);
		expect(a.r.fake.treasureToasts[0].includes(SOFT_NOTE)).toBe(false); // 3 + 1 < 5
		const b = rock({ director: { blastBreaksFromWave: 5 } });
		fall(b.r, b.t, 4, 1);
		expect(b.r.fake.treasureToasts[0].includes(SOFT_NOTE)).toBe(true); // the next one is the first hard one
	});

	it('a refused fall is tried again, and given up after five tries', () => {
		const { r, t } = rock();
		r.ai.spawn(def(r, 'zombie'), 0, { x: 265, y: 3, z: 264 }, 1);
		const orig = r.api.loseTreasure;
		let calls = 0;
		r.api.loseTreasure = () => { calls++; return false; };
		const outs: AiOutcome[] = [];
		drive(r, 110, ctx(1, 0, t), (_i, out) => { if (out !== null) outs.push(out); return calls >= 5; });
		expect(calls).toBe(5);
		expect(outs).toEqual(['failed']);
		r.api.loseTreasure = orig;
	});
});
