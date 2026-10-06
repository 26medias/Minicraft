// Every build bot in BOT_DEFS is wired everywhere it must be: a valid id, a CLI command, a panel row the panel can
// read, and a planner whose plans use library buildings and whose elements the engine or the planner can draw.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { BOT_DEFS } from '../../src/build/bots/index.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import { def as buildingDef } from '../../src/build/library/registry.js';
import { STYLE_FAMILIES } from '../../src/build/library/styles.data.js';
import { parseCommand } from '../../src/cli.js';
import { seededRng } from '../../src/bots/companion.js';
import { BOT_TYPES, parseAvailableCommands } from '../../panel/lib.js';
import { attachTags, FakeBody, FakeWorld, player } from '../fake-port.js';
import { roadWorld } from './road-fixture.js';

const known = new Set(blockNames());
const errorText = (() => {
	try {
		parseCommand(['__panel_probe__']);
	} catch (e) {
		return (e as Error).message;
	}
	return '';
})();

describe('build bots: every BOT_DEFS entry is wired', () => {
	for (const def of BOT_DEFS) {
		it(`${def.id}: id, CLI, panel`, () => {
			expect(def.id).toMatch(/^[a-z]+$/);
			expect(parseCommand([def.id, '--world', 'x']).command).toBe(def.id);
			expect(parseAvailableCommands(errorText)).toContain(def.id);
			expect(BOT_TYPES.some((t) => t.id === def.id), 'a BOT_TYPES row in bots/panel/lib.ts').toBe(true);
			expect(STYLE_FAMILIES[def.family]?.length).toBeGreaterThan(0);
		});

		it(`${def.id}: its planner's plan uses library buildings, and every element is drawable and has its ground`, async () => {
			// The roads bot reads geotags: two districts' tags on a stage, with the kid at the first one's rim.
			const road = def.id === 'roads' ? roadWorld() : null;
			const world = road?.world ?? new FakeWorld();
			const body = new FakeBody();
			body.world = world;
			if (road) attachTags(body, world, 'Roads', road.server);
			const cityLike = def.family !== 'village';
			const a = road ? road.at : cityLike ? { x: 120, z: 300 } : { x: 296, z: 260 };
			body.current = { x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5, yaw: 0, pitch: 0 };
			body.list = [player({ id: 1, name: 'Noah', x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5 })];
			let t = 1_000_000;
			const h = runBuildBot({
				def, name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: true, statePath: join(mkdtempSync(join(tmpdir(), 'bots-')), 'Bot.json'),
				log: () => undefined, rng: seededRng(11), clock: () => (t += 700), paceMs: 0, known, maxRadius: cityLike ? 150 : undefined,
				breakMany: async (cells) => cells.map((c) => ({ x: c.x, y: c.y, z: c.z })),
			});
			const end = Date.now() + 240_000;
			while (Date.now() < end && !h.file.town) await new Promise((r) => setTimeout(r, 50));
			await h.stop();
			const town = h.file.town!;
			expect(town).toBeTruthy();
			for (const b of town.plan.buildings) expect(() => buildingDef(b.kind)).not.toThrow();
			const planner = def.planner();
			const style = STYLE_FAMILIES[def.family].find((s) => s.name === town.style)!;
			for (const e of town.elements) {
				if (e.kind === 'building' || e.kind === 'lamps') continue;
				expect(e.cols?.length || e.segment || e.building, `${e.id} has its ground (cols, segment or a building box)`).toBeTruthy();
				expect(planner.ops?.(e, town, style, { world, own: { classify: () => 'natural' } as never, blasting: def.blasting }), `${e.id} drawn by the planner`).not.toBeNull();
			}
		}, 300_000);
	}

	// Live, Caesar's district got a path to one of Noah's builds (inserted by linkBuilds, not in the plan) and the estate
	// planner could not draw it: 'no planner draws element kind "link"', every 5 s. The plan-only check above missed it.
	for (const def of BOT_DEFS) {
		it(`${def.id}: draws every element its extras may insert (paths to Noah's builds)`, () => {
			const planner = def.planner();
			if (!planner.extras) return;
			const world = new FakeWorld();
			const style = STYLE_FAMILIES[def.family][0];
			const cols = [{ x: 200, z: 200 }, { x: 201, z: 200 }, { x: 202, z: 200 }];
			const link = { id: 'link-x', kind: 'link', label: "a path to Noah's build", status: 'todo' as const, next: 0, placed: 0, cleared: 0, skipped: 0, cols };
			const town = { id: 't', style: style.name, status: 'building' as const, t: 0, plan: { centre: { x: 200, z: 200 }, plazaY: 70, style: style.name, segments: [], buildings: [], lamps: [], box: { x0: 190, x1: 210, z0: 190, z1: 210 } }, elements: [link] };
			const ops = planner.ops?.(link, town, style, { world, own: { classify: () => 'natural' } as never, blasting: def.blasting });
			expect(ops, `${def.id} draws 'link'`).not.toBeNull();
			expect(ops!.length).toBeGreaterThan(0);
		});
	}
});
