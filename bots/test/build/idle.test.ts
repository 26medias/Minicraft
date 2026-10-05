// A bot that finds no place (live, City World full: Mayor and Thatch stood inside each other at the spawn, frozen):
// it wanders around a spot of its own, a village bot roams to other parts of the world, and the City bot packs.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import type { BotDef } from '../../src/build/bots/bot.js';
import { cityBot } from '../../src/build/bots/city.js';
import { townBot } from '../../src/build/bots/town.js';
import { ROAM_MAX, ROAM_MIN, runBuildBot } from '../../src/build/engine/engine.js';
import { FakeBody, FakeWorld, player } from '../fake-port.js';

const known = new Set(blockNames());
const SPAWN = { x: 256, y: 0, z: 256 };

/** Runs `def` with a search that never finds a place; records each search's anchor and minimum radius. */
function failing(def: BotDef, name: string, opts: { past?: object[]; retryMs: number; realClock?: boolean }) {
	const world = new FakeWorld();
	const body = new FakeBody();
	body.world = world;
	body.current = { x: SPAWN.x + 0.5, y: world.surfaceY(SPAWN.x, SPAWN.z) + 1, z: SPAWN.z + 0.5, yaw: 0, pitch: 0 };
	body.list = [player({ id: 1, name: 'Noah', x: 300.5, y: world.surfaceY(300, 300) + 1, z: 300.5 })];
	const statePath = join(mkdtempSync(join(tmpdir(), 'idle-')), `${name}.json`);
	writeFileSync(statePath, JSON.stringify({ v: 1, town: null, past: opts.past ?? [], owned: {}, pastKinds: [] }));
	const searches: Array<{ anchor: string; minR: number }> = [];
	let t = 1_000_000;
	const h = runBuildBot({
		def: { ...def, planner: () => ({
			...def.planner(),
			*search(ctx) {
				searches.push({ anchor: `${ctx.anchor.x},${ctx.anchor.z}`, minR: ctx.minR });
				return { candidate: null, counts: {}, tried: 0 };
			},
		}) },
		name, body, world, spawn: SPAWN, noEdits: true, statePath, log: () => undefined,
		rng: seededRng(11), clock: opts.realClock ? () => Date.now() : () => (t += 700), paceMs: 0, known, maxRadius: 90, retryMs: opts.retryMs,
	});
	return { h, body, searches };
}
const wait = async (ok: () => boolean, ms: number) => {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 20));
};

describe('a bot that finds no place', () => {
	it('the City bot packs: its search starts at its last district, not half that district away', async () => {
		const past = { x0: 100, x1: 199, z0: 300, z1: 399 };
		const { h, searches } = failing(cityBot, 'Mayor', { past: [past], retryMs: 10 });
		await wait(() => searches.length >= 1, 30_000);
		await h.stop();
		expect(searches[0].minR).toBe(20);
		expect(searches[0].anchor).toBe('150,350');
	}, 60_000);

	it('a village bot (anchored on the kid) roams: each new try searches around another part of the world', async () => {
		// The real clock: the idle wander between tries flies the bot, and flights run on real time.
		const { h, searches } = failing(townBot, 'Thatch', { retryMs: 10, realClock: true });
		await wait(() => searches.length >= 9, 100_000);
		await h.stop();
		const perPlan = [searches[0], searches[3], searches[6]].map((s) => s.anchor);
		expect(perPlan[0], 'first, by the kid').toBe('301,301');
		expect(new Set(perPlan).size, 'then elsewhere each time').toBe(3);
		for (const a of perPlan.slice(1)) {
			const [x, z] = a.split(',').map(Number);
			const r = Math.hypot(x - SPAWN.x, z - SPAWN.z);
			expect(r).toBeGreaterThanOrEqual(ROAM_MIN - 1);
			expect(r).toBeLessThanOrEqual(ROAM_MAX + 1);
		}
	}, 150_000);

	it('it wanders around a spot of its own while it waits: two bots from the same spawn end up apart, not inside each other', async () => {
		const a = failing(townBot, 'Mayor', { retryMs: 4000, realClock: true });
		const b = failing(townBot, 'Thatch', { retryMs: 4000, realClock: true });
		await new Promise((r) => setTimeout(r, 6000));
		await Promise.all([a.h.stop(), b.h.stop()]);
		const pa = a.body.pose(), pb = b.body.pose();
		expect(Math.hypot(pa.x - (SPAWN.x + 0.5), pa.z - (SPAWN.z + 0.5)), 'it left the spawn').toBeGreaterThan(2);
		expect(Math.hypot(pa.x - pb.x, pa.z - pb.z), 'not on top of each other').toBeGreaterThan(2);
	}, 60_000);
});
