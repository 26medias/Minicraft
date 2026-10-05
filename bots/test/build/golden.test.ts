// The refactor must not change what the bots build (spec non-negotiable 2). Fixtures were captured from the code
// before the move (fixtures/capture.ts); the same serializer runs here on the current code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { blueprintOf } from '../../src/build/library/registry.js';
import { CITY_STYLES, STYLES } from '../../src/build/library/styles.data.js';
import { seededRng } from '../../src/bots/companion.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import { cityBot } from '../../src/build/bots/city.js';
import { townBot } from '../../src/build/bots/town.js';
import { FakeBody, FakeWorld, player } from '../fake-port.js';
import { captureBlueprints, capturePlan, CITY_ANCHOR, VILLAGE_ANCHOR, type Runner } from './fixtures/serialize.js';

const here = new URL('.', import.meta.url).pathname;
const fixture = (f: string) => JSON.parse(readFileSync(join(here, 'fixtures', f), 'utf8')) as Record<string, unknown>;
const known = new Set(blockNames());

describe('golden: the bots build exactly what they built before the refactor', () => {
	it('every blueprint (kind × style × seeds 1–5) is unchanged', () => {
		const now = captureBlueprints((kind, style, seed) => blueprintOf(kind, style as never, seed), { village: STYLES, city: CITY_STYLES });
		const before = fixture('blueprints.json');
		expect(Object.keys(now).sort()).toEqual(Object.keys(before).sort());
		const changed = Object.keys(before).filter((k) => now[k] !== before[k]);
		expect(changed).toEqual([]);
	});

	it('the village and city plans (fixed seeds, no style override) are unchanged', async () => {
		const run: Runner = (kind, seed, statePath, maxRadius) => {
			const world = new FakeWorld();
			const body = new FakeBody();
			body.world = world;
			const a = kind === 'city' ? CITY_ANCHOR : VILLAGE_ANCHOR;
			body.current = { x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5, yaw: 0, pitch: 0 };
			body.list = [player({ id: 1, name: 'Noah', x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5 })];
			let t = 1_000_000;
			const breakMany = async (cells: ReadonlyArray<{ x: number; y: number; z: number }>) => cells.map((c) => ({ x: c.x, y: c.y, z: c.z }));
			return runBuildBot({
				def: kind === 'city' ? cityBot : townBot,
				name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: true, statePath, log: () => undefined, rng: seededRng(seed),
				clock: () => (t += 700), paceMs: 0, known, maxRadius: maxRadius ?? (kind === 'city' ? 150 : undefined),
				breakMany: kind === 'city' ? breakMany : undefined,
			});
		};
		const now = await capturePlan(run);
		const before = fixture('plans.json');
		// The instrument itself: the cases must exercise more than one style and every case must have planned.
		const styles = new Set(Object.values(before).map((p) => (p as { style: string } | null)?.style));
		expect(styles.size).toBeGreaterThanOrEqual(2);
		expect(Object.entries(before).filter(([, p]) => p === null).map(([k]) => k)).toEqual([]);
		for (const k of Object.keys(before)) expect(JSON.parse(JSON.stringify(now[k])), k).toEqual(before[k]);
	}, 600_000);
});
