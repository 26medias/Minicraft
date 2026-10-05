// The engine's own rules, driven through runBuildBot (the final review found these had no test that could go red).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { cityBot } from '../../src/build/bots/city.js';
import { smartCityBot } from '../../src/build/bots/smartcity.js';
import { townBot } from '../../src/build/bots/town.js';
import type { BotDef } from '../../src/build/bots/bot.js';
import { PLACE_BATCH_MS, runBuildBot } from '../../src/build/engine/engine.js';
import { LIMITS } from '../../src/brain2/data/limits.data.js';
import { Tripwire } from '../../src/brain2/safety.js';
import { streetCols } from '../../src/build/engine/geometry.js';
import { townStatePath, type TownFile } from '../../src/build/engine/state.js';
import type { Box } from '../../src/build/engine/geometry.js';
import type { Choice, Selector } from '../../src/build/selectors/selector.js';
import { FakeBody, FakeWorld, player } from '../fake-port.js';

const known = new Set(blockNames());
const VILLAGE = { x: 296, z: 260 }, CITY = { x: 120, z: 300 };
const wait = async (ok: () => boolean, ms: number) => {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 30));
};

function start(def: BotDef, world: FakeWorld, statePath: string, o: { noEdits?: boolean; log?: Array<Record<string, unknown>>; selector?: Selector; breaks?: number[] } = {}) {
	const a = def.family === 'city' ? CITY : VILLAGE;
	const body = new FakeBody();
	body.world = world;
	body.current = { x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5, yaw: 0, pitch: 0 };
	body.list = [player({ id: 1, name: 'Noah', x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5 })];
	let t = 1_000_000;
	const log = o.log ?? [];
	return runBuildBot({
		def, selector: o.selector, name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: o.noEdits ?? false, statePath, log: (e) => log.push(e),
		rng: seededRng(11), clock: () => (t += 700), paceMs: 0, known, maxRadius: def.family === 'city' ? 150 : undefined,
		breakMany: async (cells) => {
			o.breaks?.push(cells.length);
			const out = cells.map((c) => ({ x: c.x, y: c.y, z: c.z }));
			for (const c of out) world.set(c.x, c.y, c.z, 0);
			return out;
		},
	});
}
const temp = () => join(mkdtempSync(join(tmpdir(), 'engine-')), 'Bot.json');

describe('engine rules', () => {
	it('an element whose ground is near a kid cell when it starts is abandoned (strict planner)', async () => {
		const world = new FakeWorld();
		const p = temp();
		const h1 = start(townBot, world, p, { noEdits: true });
		await wait(() => !!h1.file.town, 60_000);
		await h1.stop();
		const f = JSON.parse(readFileSync(p, 'utf8')) as TownFile;
		const i = f.town!.elements.findIndex((e) => e.kind === 'street');
		for (let j = 0; j < i; j++) f.town!.elements[j].status = 'done';
		const c = streetCols(f.town!.elements[i].segment!)[10];
		world.set(c.x, world.surfaceY(c.x, c.z) + 3, c.z, 'red_wool'); // a kid's block, floating by the street
		writeFileSync(p, JSON.stringify(f));
		const log: Array<Record<string, unknown>> = [];
		const h2 = start(townBot, world, p, { log });
		await wait(() => log.some((e) => e.k === 'build-end'), 30_000);
		await h2.stop();
		const end = log.find((e) => e.k === 'build-end')!;
		expect(end).toMatchObject({ id: f.town!.elements[i].id, status: 'abandoned', why: 'kid cells near it' });
	}, 120_000);

	it('a saved plan with an unknown style builds nothing (no silent swap to another style)', async () => {
		const world = new FakeWorld();
		const p = temp();
		const h1 = start(townBot, world, p, { noEdits: true });
		await wait(() => !!h1.file.town, 60_000);
		await h1.stop();
		const f = JSON.parse(readFileSync(p, 'utf8')) as TownFile;
		f.town!.style = 'no such style';
		// An element already in progress resumes from its saved ops (no style needed); this test is about drawing new ones.
		for (const e of f.town!.elements) if (e.status === 'building') Object.assign(e, { status: 'todo', ops: undefined, next: 0 });
		writeFileSync(p, JSON.stringify(f));
		const log: Array<Record<string, unknown>> = [];
		const h2 = start(townBot, world, p, { log });
		await wait(() => log.some((e) => e.k === 'error'), 20_000);
		await new Promise((r) => setTimeout(r, 500));
		await h2.stop();
		expect(String(log.find((e) => e.k === 'error')?.err)).toContain('unknown style');
		expect(h2.stats.placed + h2.stats.cleared).toBe(0);
	}, 120_000);

	it('with --no-edits a blasting bot never blasts', async () => {
		const world = new FakeWorld();
		const breaks: number[] = [];
		const h = start(cityBot, world, temp(), { noEdits: true, breaks });
		await wait(() => !!h.file.town, 120_000);
		await new Promise((r) => setTimeout(r, 3000));
		await h.stop();
		expect(h.file.town).toBeTruthy();
		expect(breaks).toEqual([]);
		expect(h.stats.cleared).toBe(0);
	}, 180_000);

	it('the engine asks the planner for the build order before a building starts', async () => {
		const world = new FakeWorld();
		const asked: string[] = [];
		const selector: Selector = {
			name: 'rules',
			async choose<T>(what: string, _s: string, _q: string, options: readonly Choice<T>[], fallback: number) {
				asked.push(what);
				return options[fallback].value;
			},
		};
		const h = start(smartCityBot, world, temp(), { selector });
		await wait(() => asked.includes('order'), 240_000);
		await h.stop();
		expect(asked).toContain('order');
	}, 300_000);

	it('when a district moves to the past, only the buildings actually built count as built (pastKinds)', async () => {
		const world = new FakeWorld();
		const p = temp();
		const h1 = start(townBot, world, p, { noEdits: true });
		await wait(() => !!h1.file.town, 60_000);
		await h1.stop();
		const f = JSON.parse(readFileSync(p, 'utf8')) as TownFile;
		const t = f.town!;
		const bs = t.elements.filter((e) => e.kind === 'building');
		for (const e of t.elements) e.status = 'done';
		bs[1].status = 'abandoned';
		t.status = 'done';
		t.doneAt = 0;
		writeFileSync(p, JSON.stringify(f));
		const h2 = start(townBot, world, p, { noEdits: true });
		await wait(() => (h2.file.past.length ?? 0) > 0, 30_000);
		await h2.stop();
		const kinds = bs.filter((e) => e !== bs[1]).map((e) => e.building!.kind);
		expect([...(h2.file.pastKinds ?? [])].sort()).toEqual(kinds.sort());
	}, 120_000);

	it('a bot keeps its district clear of the districts other build bots planned in the same world', async () => {
		const root = mkdtempSync(join(tmpdir(), 'siblings-'));
		const at = (d: BotDef, name: string) => {
			const p = townStatePath(root, 'local', 'w', name, d.stateDir);
			mkdirSync(join(p, '..'), { recursive: true });
			return p;
		};
		const world = new FakeWorld();
		const city = start(cityBot, world, at(cityBot, 'Mayor'), { noEdits: true });
		await wait(() => !!city.file.town, 120_000);
		await city.stop();
		const smart = start(smartCityBot, world, at(smartCityBot, 'Smart'), { noEdits: true });
		await wait(() => !!smart.file.town, 240_000);
		await smart.stop();
		const a: Box = city.file.town!.plan.box, b: Box = smart.file.town!.plan.box;
		const overlap = a.x0 <= b.x1 && b.x0 <= a.x1 && a.z0 <= b.z1 && b.z0 <= a.z1;
		expect(overlap, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`).toBe(false);
	}, 420_000);

	it('fast build: placements go in batches, and a cell a kid stands in is put off, never placed under him', async () => {
		const world = new FakeWorld();
		const body = new FakeBody();
		body.world = world;
		body.current = { x: CITY.x + 0.5, y: world.surfaceY(CITY.x, CITY.z) + 1, z: CITY.z + 0.5, yaw: 0, pitch: 0 };
		const noah = player({ id: 1, name: 'Noah', x: CITY.x + 0.5, y: world.surfaceY(CITY.x, CITY.z) + 1, z: CITY.z + 0.5 });
		body.list = [noah];
		const batches: string[][] = [];
		const log: Array<Record<string, unknown>> = [];
		let t = 1_000_000;
		const h = runBuildBot({
			def: { ...cityBot, fastBuild: true }, name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: false, statePath: temp(), log: (e) => log.push(e),
			rng: seededRng(11), clock: () => (t += 700), paceMs: 0, known, maxRadius: 150,
			breakMany: async (cells) => {
				for (const c of cells) world.set(c.x, c.y, c.z, 0);
				return cells.map((c) => ({ x: c.x, y: c.y, z: c.z }));
			},
			placeMany: async (cells) => {
				batches.push(cells.map((c) => `${c.x},${c.y},${c.z}`));
				for (const c of cells) world.set(c.x, c.y, c.z, c.name);
				return [...cells];
			},
		});
		// The first fast building: once its first batch is down, Noah steps into a cell still to come.
		await wait(() => log.some((e) => e.k === 'place-batch' && String(e.el).startsWith('b')), 240_000);
		const e = h.file.town!.elements.find((x) => x.status === 'building' && x.kind === 'building')!;
		expect(e, 'a building in progress').toBeTruthy();
		const i = e.ops!.findIndex((op, j) => j >= e.next + 300 && op.b !== null && world.getBlock(op.x, op.y, op.z) === 0);
		const target = e.ops![i];
		Object.assign(noah, { x: target.x + 0.5, y: target.y, z: target.z + 0.5 });
		const key = `${target.x},${target.y},${target.z}`;
		await wait(() => e.next > i + 1, 120_000);
		await h.stop();
		expect(e.next).toBeGreaterThan(i);
		expect(batches.length).toBeGreaterThan(1);
		expect(Math.max(...batches.map((b) => b.length))).toBeGreaterThan(50);
		expect(batches.flat(), 'never placed in his body').not.toContain(key);
		expect(e.deferred, 'put off for the block-by-block pass').toContain(i);
	}, 400_000);

	it('fast build pacing: a batch every PLACE_BATCH_MS for two minutes never trips the rate (it did at 300 ms)', () => {
		const trip = new Tripwire();
		trip.resetPlan(1_000_000);
		for (let now = 0, i = 0; now <= 120_000; now += PLACE_BATCH_MS, i++) trip.recordBatch([{ x: i, y: 70, z: 0 }, { x: i, y: 71, z: 0 }], now);
		expect(trip.halted).toBeNull();
		expect(PLACE_BATCH_MS).toBeGreaterThanOrEqual(LIMITS.EDIT_GAP_MIN_MS);
	});
});
