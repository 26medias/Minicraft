// Kingdoms plan Task 6 step 3 (spec §7): a build bot treats every kingdom as a protected build. Nothing is planned
// within KID_BUILD_GAP of its box, and an op inside it is skipped (never sent).
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames, boxContains, type GeoBox } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { townBot } from '../../src/build/bots/town.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import { KID_BUILD_GAP } from '../../src/build/engine/kid-builds.js';
import { streetCols, type Col } from '../../src/build/engine/geometry.js';
import type { TownFile, TownPlan } from '../../src/build/engine/state.js';
import { FakeBody, FakeWorld, player } from '../fake-port.js';

const known = new Set(blockNames());
const VILLAGE = { x: 296, z: 260 };
const wait = async (ok: () => boolean, ms: number) => {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 30));
};
const temp = () => join(mkdtempSync(join(tmpdir(), 'kingdoms-')), 'Bot.json');

/** A kingdom's box (kingdom-box.ts: 15 each way, y clamped to 0 … 255), centred on a cell. */
const kingdomBox = (x: number, y: number, z: number): GeoBox => [x - 15, Math.max(0, y - 15), z - 15, x + 15, Math.min(255, y + 15), z + 15];

/** Every column a plan builds on: the plaza centre, the streets, the buildings' boxes and the lamps. */
function plannedCols(p: TownPlan): Col[] {
	const out: Col[] = [p.centre, ...p.lamps, ...p.segments.flatMap((s) => streetCols(s))];
	for (const { box: b } of p.buildings) for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) out.push({ x, z });
	return out;
}

function start(world: FakeWorld, statePath: string, o: { noEdits?: boolean; log?: Array<Record<string, unknown>>; kingdoms?: GeoBox[]; batches?: Array<Array<[number, number, number]>> } = {}) {
	const body = new FakeBody();
	body.world = world;
	const y = world.surfaceY(VILLAGE.x, VILLAGE.z) + 1;
	body.current = { x: VILLAGE.x + 0.5, y, z: VILLAGE.z + 0.5, yaw: 0, pitch: 0 };
	body.list = [player({ id: 1, name: 'Noah', x: VILLAGE.x + 0.5, y, z: VILLAGE.z + 0.5 })];
	let t = 1_000_000;
	const log = o.log ?? [];
	const handle = runBuildBot({
		def: o.batches ? { ...townBot, fastBuild: true } : townBot, name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: o.noEdits ?? false, statePath, log: (e) => log.push(e),
		rng: seededRng(11), clock: () => (t += 700), paceMs: 0, known,
		kingdoms: o.kingdoms ? () => o.kingdoms!.map((box) => ({ box })) : undefined,
		// Fast build (placeMany): every batch is recorded and laid in the world.
		placeMany: o.batches
			? async (cells) => {
				o.batches!.push(cells.map((c) => [c.x, c.y, c.z]));
				for (const c of cells) world.set(c.x, c.y, c.z, c.name);
				return [...cells];
			}
			: undefined,
	});
	return { handle, body };
}

describe('build engine: kingdoms are protected builds', () => {
	it('nothing is planned within KID_BUILD_GAP of a kingdom (the same run without it plans right on it)', async () => {
		const a = start(new FakeWorld(), temp(), { noEdits: true });
		await wait(() => !!a.handle.file.town, 60_000);
		await a.handle.stop();
		const p = a.handle.file.town!.plan;
		const world = new FakeWorld();
		const k = kingdomBox(p.centre.x, world.surfaceY(p.centre.x, p.centre.z), p.centre.z);
		const near = (c: Col) => c.x >= k[0] - KID_BUILD_GAP && c.x <= k[3] + KID_BUILD_GAP && c.z >= k[2] - KID_BUILD_GAP && c.z <= k[5] + KID_BUILD_GAP;
		expect(plannedCols(p).filter(near).length, 'the control plan sits on the kingdom').toBeGreaterThan(0);

		const b = start(world, temp(), { noEdits: true, kingdoms: [k] });
		await wait(() => !!b.handle.file.town, 120_000);
		await b.handle.stop();
		const q = b.handle.file.town!.plan;
		expect(plannedCols(q).filter(near), `kingdom ${JSON.stringify(k)}`).toEqual([]);
	}, 240_000);

	it('an op planned inside a kingdom (one made after the plan) is skipped; the ops outside it are built', async () => {
		const world = new FakeWorld();
		const path = temp();
		const a = start(world, path, { noEdits: true });
		await wait(() => !!a.handle.file.town, 60_000);
		await a.handle.stop();
		const f = JSON.parse(readFileSync(path, 'utf8')) as TownFile;
		const c = f.town!.plan.centre;
		// The kingdom lands on the planned plaza after the plan was made: its ops are already in the plan.
		const k = kingdomBox(c.x, f.town!.plan.plazaY, c.z);
		const log: Array<Record<string, unknown>> = [];
		const b = start(world, path, { log, kingdoms: [k] });
		const ok = (e: Record<string, unknown>) => (e.k === 'place' || e.k === 'clear') && e.ok === true;
		const cellOf = (e: Record<string, unknown>) => e.cell as { x: number; y: number; z: number };
		await wait(() => log.filter((e) => e.reason === 'kingdom').length >= 5 && log.filter(ok).length >= 5, 90_000);
		await b.handle.stop();
		const skipped = log.filter((e) => e.reason === 'kingdom').map(cellOf);
		expect(skipped.length, 'planned ops fell inside the kingdom').toBeGreaterThan(0);
		for (const s of skipped) expect(boxContains(k, s.x, s.y, s.z)).toBe(true);
		// Never sent: no place or break call inside the box; the positive control: edits outside it did go out.
		const edits = b.body.calls.filter((x) => x.fn === 'place' || x.fn === 'break').map((x) => x.args as [number, number, number]);
		expect(edits.filter(([x, y, z]) => boxContains(k, x, y, z))).toEqual([]);
		expect(log.filter(ok).map(cellOf).filter((q) => !boxContains(k, q.x, q.y, q.z)).length).toBeGreaterThan(0);
	}, 240_000);

	it('fast build: a batch never holds a cell inside a kingdom, and still lays the cells outside it', async () => {
		const world = new FakeWorld();
		const path = temp();
		const a = start(world, path, { noEdits: true });
		await wait(() => !!a.handle.file.town, 60_000);
		await a.handle.stop();
		const c = a.handle.file.town!.plan.centre;
		const k = kingdomBox(c.x, a.handle.file.town!.plan.plazaY, c.z);
		const batches: Array<Array<[number, number, number]>> = [];
		const log: Array<Record<string, unknown>> = [];
		const b = start(world, path, { log, kingdoms: [k], batches });
		// A planned building reaches into the kingdom: run until one building is finished.
		const reaches = a.handle.file.town!.plan.buildings.some((x) => x.box.x0 <= k[3] && k[0] <= x.box.x1 && x.box.z0 <= k[5] && k[2] <= x.box.z1);
		expect(reaches, 'a planned building overlaps the kingdom').toBe(true);
		await wait(() => batches.flat().length >= 400 && b.handle.file.town!.elements.some((e) => e.kind === 'building' && e.status === 'done'), 120_000);
		await b.handle.stop();
		const cells = batches.flat();
		expect(cells.filter(([x, y, z]) => boxContains(k, x, y, z))).toEqual([]);
		expect(cells.length).toBeGreaterThan(0);
	}, 240_000);
});
