// The live bots' saved state must keep working after the refactor (spec non-negotiable 3). The fixtures are the five
// live state files (`owned` trimmed to the element in progress), and the hashes of their still-to-build buildings as
// the code before the refactor drew them.
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { BOT_DEFS } from '../../src/build/bots/index.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import { loadTownFile, nearKidOf, saveTownFile, townStatePath, type TownFile } from '../../src/build/engine/state.js';
import { blueprintOf } from '../../src/build/library/registry.js';
import { STYLE_FAMILIES } from '../../src/build/library/styles.data.js';
import { FakeBody, FakeWorld } from '../fake-port.js';

const here = join(new URL('.', import.meta.url).pathname, 'fixtures');
const states = readdirSync(here).filter((f) => f.startsWith('state-')).map((f) => ({ f, def: BOT_DEFS.find((d) => d.stateDir === f.split('-')[1])! }));
const read = (f: string) => JSON.parse(readFileSync(join(here, f), 'utf8')) as TownFile;

describe('compat: the live bots resume their saved towns and cities', () => {
	it('covers every live bot (four village bots and Mayor)', () => {
		expect(states.map((s) => s.f).sort()).toEqual(['state-city-Mayor.json', 'state-town-Bricks.json', 'state-town-Hammer.json', 'state-town-Mason.json', 'state-town-Tiles.json']);
		for (const s of states) expect(s.def, s.f).toBeTruthy();
	});

	it('state paths are where the live bots keep them', () => {
		expect(townStatePath('/s', 'live', 'W', 'Mason', 'town')).toBe('/s/town/live/W/Mason.json');
		expect(townStatePath('/s', 'live', 'W', 'Mayor', BOT_DEFS.find((d) => d.id === 'city')!.stateDir)).toBe('/s/city/live/W/Mayor.json');
		expect(BOT_DEFS.find((d) => d.id === 'town')!.stateDir).toBe('town');
	});

	it('every file loads and saves back unchanged (linked, linkedBoxes, past, deferred, ops kept)', () => {
		for (const { f } of states) {
			const p = join(mkdtempSync(join(tmpdir(), 'compat-')), 'x.json');
			writeFileSync(p, readFileSync(join(here, f)));
			const loaded = loadTownFile(p);
			expect(loaded.town, f).toBeTruthy();
			saveTownFile(p, loaded);
			expect(JSON.parse(readFileSync(p, 'utf8')), f).toEqual(read(f));
		}
	});

	it('every saved style resolves in its bot family', () => {
		for (const { f, def } of states) expect(STYLE_FAMILIES[def.family].some((s) => s.name === read(f).town!.style), f).toBe(true);
	});

	it('every still-to-build building draws exactly as before the refactor', () => {
		const before = JSON.parse(readFileSync(join(here, 'todo-hashes.json'), 'utf8')) as Record<string, string>;
		expect(Object.keys(before).length).toBeGreaterThan(5);
		for (const [key, hash] of Object.entries(before)) {
			const [f, id] = key.split('|');
			const t = read(f).town!;
			const e = t.elements.find((x) => x.id === id)!;
			const style = Object.values(STYLE_FAMILIES).flat().find((s) => s.name === t.style)!;
			const bp = blueprintOf(e.building!.kind, style, e.building!.seed);
			const cells = [...bp.cells].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join(';');
			expect(createHash('sha1').update(`${bp.w},${bp.d},${bp.doorX};${cells}`).digest('hex'), key).toBe(hash);
		}
	});

	it('saved lamps (no nearKid field) trim near a kid; saved links (none yet) would be allowed; the rest abandon', () => {
		let lamps = 0;
		for (const { f } of states) for (const e of read(f).town!.elements) {
			expect(e.nearKid, `${f} ${e.id}`).toBeUndefined();
			const want = e.kind === 'lamps' ? 'trim' : e.kind === 'link' ? 'allow' : 'abandon';
			expect(nearKidOf(e), `${f} ${e.id}`).toBe(want);
			if (e.kind === 'lamps' && e.status === 'todo') lamps++;
		}
		expect(lamps).toBeGreaterThan(0);
	});

	it('the engine resumes the element in progress where it stopped (its first lot line starts at next)', async () => {
		for (const { f, def } of states) {
			const t = read(f).town!;
			const live = t.elements.find((e) => e.status === 'building');
			if (!live) continue;
			const p = join(mkdtempSync(join(tmpdir(), 'compat-')), 'Bot.json');
			writeFileSync(p, readFileSync(join(here, f)));
			const world = new FakeWorld();
			const body = new FakeBody();
			body.world = world;
			const log: Array<Record<string, unknown>> = [];
			let clock = 2_000_000_000_000;
			const h = runBuildBot({
				def, name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: true, statePath: p, log: (e) => log.push(e),
				rng: () => 0.5, clock: () => (clock += 700), paceMs: 0, known: new Set(blockNames()),
			});
			const end = Date.now() + 20_000;
			while (Date.now() < end && !log.some((e) => e.k === 'lot')) await new Promise((r) => setTimeout(r, 20));
			await h.stop();
			const lot = log.find((e) => e.k === 'lot');
			expect(lot, f).toBeTruthy();
			expect(lot!.id, f).toBe(live.id);
			expect(lot!.from, f).toBe(live.next);
			expect(log.some((e) => e.k === 'village'), `${f}: replanned`).toBe(false);
		}
	}, 120_000);
});
