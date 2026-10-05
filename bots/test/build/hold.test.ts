// A blast a player stands by is set aside, and the bot builds the rest of the place meanwhile (live: Baron waited
// over an hour on one boulevard piece while the rest of his district stood unbuilt).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { romanBot } from '../../src/build/bots/roman.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import type { Town } from '../../src/build/engine/state.js';
import { blueprintOf } from '../../src/build/library/registry.js';
import { STYLE_FAMILIES, type CityStyle } from '../../src/build/library/styles.data.js';
import { placeFacing } from '../../src/build/planners/estate.js';
import { element } from '../../src/build/planners/planner.js';
import { FakeBody, FakeWorld, id, player } from '../fake-port.js';

const GROUND = 64;

/** Flat grass at y = GROUND; writes (and test mounds) go to an overlay the bot sees as natural ground. */
class Flat extends FakeWorld {
	private readonly cells = new Map<string, number>();
	override getBlock(x: number, y: number, z: number): number {
		return this.cells.get(`${x},${y},${z}`) ?? this.generatedBlock(x, y, z);
	}
	override generatedBlock(x: number, y: number, z: number): number {
		if (x < 0 || z < 0 || x >= 512 || z >= 512 || y < 0) return 0;
		return y === GROUND ? id('grass_block') : y < GROUND ? id('stone') : 0;
	}
	override set(x: number, y: number, z: number, b: number | string): void {
		this.cells.set(`${x},${y},${z}`, typeof b === 'string' ? id(b) : b);
	}
}

it('a blast a player stands by is set aside; the rest of the place is built meanwhile, and the log names him', async () => {
	const world = new Flat();
	const style = STYLE_FAMILIES.roman[0] as CityStyle;
	const road = { id: 'm', start: { x: 100, z: 250 }, dir: { x: 1, z: 0 }, len: 200, half: 2 };
	const villa = blueprintOf('roman_villa', style, 1);
	const a = placeFacing(villa, 'roman_villa', 1, road, 1, 4, GROUND + 1);
	const b = placeFacing(villa, 'roman_villa', 2, road, 1, 120, GROUND + 1);
	// A stone mound in lot A: it must be blasted away first.
	for (let x = a.box.x0 + 5; x <= a.box.x0 + 15; x++) for (let z = a.box.z0 + 5; z <= a.box.z0 + 15; z++) for (let y = GROUND + 1; y <= GROUND + 3; y++) world.set(x, y, z, 'stone');
	const body = new FakeBody();
	body.world = world;
	body.current = { x: b.box.x0 - 5.5, y: GROUND + 1, z: b.box.z0 - 5.5, yaw: 0, pitch: 0 };
	// Noah stands just outside lot A, by the mound (within 16 of it): no blast there.
	body.list = [player({ id: 1, name: 'Noah', x: a.box.x0 - 4.5, y: GROUND + 1, z: a.box.z0 + 10.5 })];
	const town: Town = {
		id: 't', style: style.name, status: 'building', t: 0,
		plan: { centre: { x: 200, z: 250 }, plazaY: GROUND + 1, style: style.name, segments: [], buildings: [a, b], lamps: [], box: { x0: a.box.x0, x1: b.box.x1, z0: a.box.z0, z1: a.box.z1 } },
		elements: [element('b0-roman_villa', 'building', 'a Roman villa', { building: a }), element('b1-roman_villa', 'building', 'a Roman villa', { building: b })],
	};
	const statePath = join(mkdtempSync(join(tmpdir(), 'hold-')), 'Caesar.json');
	writeFileSync(statePath, JSON.stringify({ v: 1, town, past: [], owned: {}, pastKinds: [] }));
	const log: Array<Record<string, unknown>> = [];
	let t = 1_000_000, step = 1;
	const h = runBuildBot({
		def: romanBot, name: 'Caesar', body, world, spawn: { x: 0, y: 0, z: 0 }, noEdits: false, statePath, log: (e) => log.push(e),
		rng: seededRng(1), clock: () => (t += step), paceMs: 0, known: new Set(blockNames()), maxRadius: 150,
		breakMany: async (cells) => {
			for (const c of cells) world.set(c.x, c.y, c.z, 0);
			return cells.map((c) => ({ x: c.x, y: c.y, z: c.z }));
		},
		placeMany: async (cells) => {
			for (const c of cells) world.set(c.x, c.y, c.z, c.name);
			return [...cells];
		},
	});
	const end = Date.now() + 150_000;
	while (Date.now() < end && h.file.town!.elements[1].status !== 'done') await new Promise((r) => setTimeout(r, 30));
	const town0 = h.file.town!;
	const [ea, eb] = town0.elements;
	const atB = { a: ea.status, blast: ea.blast?.length ?? 0, town: town0.status };
	// Then the hours pass (the clock runs fast) with Noah still standing there: the held villa is given up.
	step = 200_000;
	const end2 = Date.now() + 60_000;
	while (Date.now() < end2 && town0.status !== 'done') await new Promise((r) => setTimeout(r, 30));
	await h.stop();
	expect(eb.status, 'the other villa was built meanwhile').toBe('done');
	expect(atB.a, 'the villa by Noah waits, unblasted').toBe('building');
	expect(atB.blast).toBeGreaterThan(0);
	expect(world.getBlock(a.box.x0 + 10, GROUND + 2, a.box.z0 + 10), 'no blast by him').toBe(id('stone'));
	expect(log.find((e) => e.k === 'blast-held')).toMatchObject({ el: 'b0-roman_villa', player: 'Noah' });
	expect(atB.town, 'not finished while a blast is held').not.toBe('done');
	expect(ea.status, 'given up after HOLD_GIVE_UP_MS').toBe('abandoned');
	expect(ea.why).toBe('a player stayed by it');
	expect(town0.status, 'and the place is finished').toBe('done');
}, 200_000);
