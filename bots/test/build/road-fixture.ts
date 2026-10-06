// Shared by the road tests: a flat, natural stage on the fake world (so a test knows exactly what is under its feet),
// and a bot started on it. Everything is written with `setNatural`: it counts as generated, never as a kid's edit.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blockNames, worldSpawn } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import type { BotDef } from '../../src/build/bots/bot.js';
import { runBuildBot, type TownHandle } from '../../src/build/engine/engine.js';
import type { Town, TownFile } from '../../src/build/engine/state.js';
import type { TagInput } from 'minicraft-bot';
import { blueprintOf } from '../../src/build/library/registry.js';
import { cityTags } from '../../src/build/planners/city-tags.js';
import type { WantedTag } from '../../src/build/planners/planner.js';
import { FAKE_GEN, FAKE_SEED, FakeBody, FakeTagServer, FakeWorld, attachTags } from '../fake-port.js';
import { district, STYLE } from './city-fixture.js';

export const known = new Set(blockNames());
const sp = worldSpawn(FAKE_SEED, FAKE_GEN);
export const SPAWN = { x: sp.x, y: 0, z: sp.z };

/**
 * The stage's ground: the top block is at y = LEVEL, stone below it, air above it up to LEVEL + 28. The fake world's own
 * land is 110 to 170 high here, so the stage floats above it: a road on it can only go where the test lets it.
 */
export const LEVEL = 200;

export interface StageBox { x0: number; x1: number; z0: number; z1: number }

/**
 * Lays the natural ground over a box: stone from LEVEL − 6 to LEVEL − 1, grass at LEVEL, air to LEVEL + 28. `shape`
 * says how much each column differs from the level: positive raises it (a hill: stone up to LEVEL + h), negative sinks
 * it, and `water` fills a sunk column with water up to LEVEL − 1.
 */
export function stage(world: FakeWorld, b: StageBox, shape: (x: number, z: number) => { h: number; water?: boolean } = () => ({ h: 0 })): void {
	for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) {
		const { h, water } = shape(x, z);
		const top = LEVEL + h;
		for (let y = LEVEL - 6; y < top; y++) world.setNatural(x, y, z, 'stone');
		world.setNatural(x, top, z, water ? 'stone' : 'grass_block');
		if (water) for (let y = top + 1; y < LEVEL; y++) world.setNatural(x, y, z, 'water');
		for (let y = Math.max(top, LEVEL - 1) + 1; y <= LEVEL + 28; y++) world.setNatural(x, y, z, 0);
	}
}

export function tempState(name: string, file?: Partial<TownFile> & { town: Town | null }): string {
	const path = join(mkdtempSync(join(tmpdir(), 'roads-')), `${name}.json`);
	if (file) writeFileSync(path, JSON.stringify({ v: 1, past: [], owned: {}, ...file }));
	return path;
}

export const wait = async (ok: () => boolean, ms: number): Promise<boolean> => {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 20));
	return ok();
};

export interface Started { h: TownHandle; body: FakeBody; log: Array<Record<string, unknown>> }

/** A bot on `world` under `def`, with a clock that moves 700 ms per look (so the edit gap never holds it). */
export function start(def: BotDef, world: FakeWorld, path: string, o: {
	server?: FakeTagServer | null; name?: string; at?: { x: number; z: number }; clock?: () => number;
	breakMany?: boolean | NonNullable<Parameters<typeof runBuildBot>[0]['breakMany']>;
	placeMany?: Parameters<typeof runBuildBot>[0]['placeMany']; noEdits?: boolean; setup?: (b: FakeBody) => void;
} = {}): Started {
	const body = new FakeBody();
	o.setup?.(body);
	body.world = world;
	const at = o.at ?? { x: 120, z: 300 };
	body.current = { x: at.x + 0.5, y: LEVEL + 3, z: at.z + 0.5, yaw: 0, pitch: 0 };
	const name = o.name ?? 'Roads';
	if (o.server) attachTags(body, world, name, o.server);
	let t = 1_000_000;
	const log: Array<Record<string, unknown>> = [];
	const breakMany = o.breakMany === true
		? async (cells: ReadonlyArray<{ x: number; y: number; z: number }>) => cells.filter((c) => world.getBlock(c.x, c.y, c.z) !== 0).map((c) => {
			world.set(c.x, c.y, c.z, 0);
			return { x: c.x, y: c.y, z: c.z };
		})
		: o.breakMany || undefined;
	const h = runBuildBot({
		def, name, body, world, spawn: SPAWN, noEdits: o.noEdits ?? false, statePath: path, log: (e) => log.push(e), rng: seededRng(11),
		clock: o.clock ?? (() => (t += 700)), paceMs: 0, known, retryMs: 20, breakMany, placeMany: o.placeMany,
	});
	return { h, body, log };
}

/** Seeds a City district's tags (what the City bot writes once it is built) as `tagger`, and makes sure each road end's block exists. */
export function seedDistrict(world: FakeWorld, server: FakeTagServer, tagger: string, t: Town, keep: (w: WantedTag) => boolean = () => true): void {
	for (const w of cityTags(t, (b) => blueprintOf(b.kind, STYLE, b.seed).doorX).filter(keep)) {
		server.seed(tagger, w as TagInput);
		if (w.type === 'road-end') world.setNatural(w.box[0], w.box[1], w.box[2], 'stone');
	}
}

/** Where the two districts of `roadWorld` are, and what lies between them. */
export const GAP = { aX0: 40, bX0: 170, z0: 296, lake: { x0: 108, x1: 121 }, hill: { x0: 134, x1: 158, peak: 12 } };

/**
 * Two City districts 77 blocks apart on a stage, with a lake (14 wide, 6 deep) and then a hill (24 wide, 12 high) between
 * them, both as wide as the stage so the road cannot go round, and both districts' tags written by two other bots
 * (`mayor` and `baron`). The road bot's ends are the districts' east and west rims.
 */
export function roadWorld(o: { bLevel?: number; lake?: boolean; hill?: boolean; keep?: (w: WantedTag) => boolean } = {}) {
	const world = new FakeWorld();
	const hill = o.hill ?? true, lake = o.lake ?? true;
	stage(world, { x0: 30, x1: 232, z0: 278, z1: 366 }, (x) => {
		if (lake && x >= GAP.lake.x0 && x <= GAP.lake.x1) return { h: -6, water: true };
		return { h: hill ? Math.max(0, GAP.hill.peak - Math.abs(x - 146)) : 0 };
	});
	const server = new FakeTagServer();
	const A = district(2, { x0: GAP.aX0, z0: GAP.z0, y: LEVEL, id: 'tnA' });
	const B = district(2, { x0: GAP.bX0, z0: GAP.z0, y: o.bLevel ?? LEVEL, id: 'tnB' });
	seedDistrict(world, server, 'mayor', A, o.keep);
	seedDistrict(world, server, 'baron', B, o.keep);
	world.geotags = server.view();
	/** The standing cell past A's east rim, middle row: where the road bot stands to start. */
	const at = { x: GAP.aX0 + 53, z: GAP.z0 + 24 + 2 };
	return { world, server, A, B, at };
}
