// Captures what today's town/city code produces, as fixtures the refactored code must reproduce exactly
// (docs/superpowers/plans/2026-10-04-build-bots.md, T0). Run once, before anything moves:
//   cd bots && ../node_modules/.bin/tsx test/build/fixtures/capture.ts
// It reads the live state files read-only and writes only into this folder.
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blockNames } from 'minicraft-bot';
import { FakeBody, FakeWorld, player } from '../../fake-port.js';
import { captureBlueprints, capturePlan, lcg, VILLAGE_ANCHOR, CITY_ANCHOR, type Runner } from './serialize.js';
import { runTown } from '../../../src/town/town.js';
import { blueprint } from '../../../src/town/blueprints.js';
import { anyBlueprint } from '../../../src/town/city-blueprints.js';
import { STYLES, CITY_STYLES } from '../../../src/town/styles.data.js';

const here = new URL('.', import.meta.url).pathname;
const known = new Set(blockNames());

const run: Runner = (kind, seed) => {
	const world = new FakeWorld();
	const body = new FakeBody();
	body.world = world;
	const a = kind === 'city' ? CITY_ANCHOR : VILLAGE_ANCHOR;
	body.current = { x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5, yaw: 0, pitch: 0 };
	body.list = [player({ id: 1, name: 'Noah', x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5 })];
	let t = 1_000_000;
	const statePath = join(mkdtempSync(join(tmpdir(), 'capture-')), 'Bot.json');
	const breakMany = async (cells: ReadonlyArray<{ x: number; y: number; z: number }>) => cells.map((c) => ({ x: c.x, y: c.y, z: c.z }));
	return runTown({
		name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: true, statePath, log: () => undefined, rng: lcg(seed),
		clock: () => (t += 700), paceMs: 0, known, kind: kind === 'city' ? 'city' : 'village', maxRadius: kind === 'city' ? 150 : undefined,
		breakMany: kind === 'city' ? breakMany : undefined,
	});
};

const plans = await capturePlan(run);
writeFileSync(join(here, 'plans.json'), JSON.stringify(plans, null, 1));

const blueprints = captureBlueprints(
	(kind, style, seed) => (STYLES.some((s) => s.name === style.name) ? blueprint(kind as never, style as never, seed) : anyBlueprint(kind as never, style as never, seed)),
	{ village: STYLES, city: CITY_STYLES },
);
writeFileSync(join(here, 'blueprints.json'), JSON.stringify(blueprints, null, 1));

// The live state files, read-only, with `owned` trimmed (compat fixtures).
for (const [src, dst] of [
	['../../../.state/town/live/6387ab38-6c2e-4733-8b5a-e228a8fb0382/Mason.json', 'state-town.json'],
	['../../../.state/city/live/033e594f-17f8-4551-b039-a4782aa0b123/Mayor.json', 'state-city.json'],
] as const) {
	const live = src.replace('../../../.state', '/home/julien/Projects/Minicraft/.claude/worktrees/bot-brain/bots/.state');
	const tmp = join(mkdtempSync(join(tmpdir(), 'capture-')), 'f.json');
	copyFileSync(live, tmp);
	const f = JSON.parse(readFileSync(tmp, 'utf8')) as { owned: Record<string, number> };
	f.owned = Object.fromEntries(Object.entries(f.owned).slice(0, 200));
	writeFileSync(join(here, dst), JSON.stringify(f));
}
console.log('plans', Object.keys(plans).length, 'blueprints', Object.keys(blueprints).length);
process.exit(0);
