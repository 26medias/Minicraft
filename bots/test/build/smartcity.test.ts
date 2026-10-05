import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { smartCityBot } from '../../src/build/bots/smartcity.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import type { Town } from '../../src/build/engine/state.js';
import { LIBRARY } from '../../src/build/library/registry.js';
import { jevSelector } from '../../src/build/selectors/jev.js';
import { QUESTION_WORDS, rulesSelector, type Choice, type Selector } from '../../src/build/selectors/selector.js';
import { FakeBody, FakeWorld, player } from '../fake-port.js';

const known = new Set(blockNames());
const ANCHOR = { x: 120, z: 300 };
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

interface Asked { what: string; state: string; question: string; labels: string[]; fallback: number }

/** A selector that records every question and answers with `pick(options)`. */
function recording(pick: (n: number) => number): Selector & { asked: Asked[] } {
	const asked: Asked[] = [];
	return {
		name: 'rules', asked,
		async choose<T>(what: string, state: string, question: string, options: readonly Choice<T>[], fallback: number) {
			asked.push({ what, state, question, labels: options.map((o) => o.label), fallback });
			return options[pick(options.length)].value;
		},
	};
}

async function plan(selector: Selector, pre?: object, log: Array<Record<string, unknown>> = [], maxRadius = 150): Promise<Town> {
	const world = new FakeWorld();
	const body = new FakeBody();
	body.world = world;
	body.current = { x: ANCHOR.x + 0.5, y: world.surfaceY(ANCHOR.x, ANCHOR.z) + 1, z: ANCHOR.z + 0.5, yaw: 0, pitch: 0 };
	body.list = [player({ id: 1, name: 'Noah', x: ANCHOR.x + 0.5, y: world.surfaceY(ANCHOR.x, ANCHOR.z) + 1, z: ANCHOR.z + 0.5 })];
	const statePath = join(mkdtempSync(join(tmpdir(), 'smart-')), 'Smart.json');
	if (pre) writeFileSync(statePath, JSON.stringify(pre));
	let t = 1_000_000;
	const h = runBuildBot({
		def: smartCityBot, selector, name: 'Smart', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: true, statePath, log: (e) => log.push(e),
		rng: seededRng(11), clock: () => (t += 700), paceMs: 0, known, maxRadius, breakMany: async (cells) => cells.map((c) => ({ x: c.x, y: c.y, z: c.z })),
	});
	const end = Date.now() + 240_000;
	while (Date.now() < end && !h.file.town) await new Promise((r) => setTimeout(r, 50));
	await h.stop();
	expect(h.file.town).toBeTruthy();
	return h.file.town!;
}
const shape = (t: Town) => ({ centre: t.plan.centre, style: t.style, buildings: t.plan.buildings.map((b) => [b.kind, b.seed, b.origin]) });

describe('Smart City: Jev chooses where, the look, what and when', () => {
	it('asks only real questions (2–3 safe options, within the word budget), and its answers change the plan', async () => {
		const first = recording(() => 0);
		const last = recording((n) => n - 1);
		// A wide search: the lake around the anchor leaves room for one site within 150, several within 240.
		const a = await plan(first, undefined, [], 240);
		const b = await plan(last, undefined, [], 240);
		expect(shape(a)).not.toEqual(shape(b));
		for (const q of [...first.asked, ...last.asked]) {
			expect(q.labels.length, q.what).toBeGreaterThanOrEqual(2);
			expect(q.labels.length, q.what).toBeLessThanOrEqual(3);
			expect(words(q.state) + words(q.question) + q.labels.reduce((n, l) => n + words(l), 0), `${q.what}: ${q.state} ${q.question} ${q.labels.join(' / ')}`).toBeLessThanOrEqual(QUESTION_WORDS);
		}
		expect(new Set(first.asked.map((q) => q.what))).toEqual(new Set(['site', 'style', 'building']));
	}, 600_000);

	it('with Jev down it builds exactly the rules plan, and logs each fallback', async () => {
		const log: Array<Record<string, unknown>> = [];
		const failing = jevSelector({
			primary: { name: 'jev', choose: async () => { throw new Error('jev down (test)'); } },
			clock: () => Date.now(), log: (e) => log.push(e), stats: { asks: 0, fallbacks: 0 },
		});
		const viaJev = await plan(failing, undefined, log);
		const viaRules = await plan(rulesSelector);
		expect(shape(viaJev)).toEqual(shape(viaRules));
		expect(log.filter((e) => e.k === 'decision').length).toBeGreaterThan(2);
	}, 600_000);

	it('a building the city may have once is never offered again in a later district', async () => {
		const onceDefs = LIBRARY.filter((d) => d.family === 'city' && d.once);
		const once = onceDefs.map((d) => d.kind);
		// Answer with the last option: a once-only building, if one were (wrongly) offered, would be picked.
		const asked = recording((n) => n - 1);
		const t = await plan(asked, { v: 1, town: null, past: [], owned: {}, pastKinds: once }, [], 240);
		for (const b of t.plan.buildings) expect(once, b.kind).not.toContain(b.kind);
		const offered = asked.asked.filter((q) => q.what === 'building').flatMap((q) => q.labels);
		expect(offered.length).toBeGreaterThan(0);
		for (const d of onceDefs) expect(offered, d.kind).not.toContain(d.describe);
		// And within one district: never twice (the first district has no past kinds).
		// A chooser that takes a once-only building whenever one is offered.
		const onceLabels = new Set(onceDefs.map((d) => d.describe));
		const greedy: Selector & { took: number } = {
			name: 'rules', took: 0,
			async choose<T>(_w: string, _s: string, _q: string, options: readonly Choice<T>[], fallback: number) {
				const i = options.findIndex((o) => onceLabels.has(o.label));
				if (i >= 0) greedy.took++;
				return options[i >= 0 ? i : fallback].value;
			},
		};
		const fresh = await plan(greedy, undefined, [], 240);
		expect(greedy.took).toBeGreaterThan(0);
		for (const k of once) expect(fresh.plan.buildings.filter((b) => b.kind === k).length, k).toBeLessThanOrEqual(1);
	}, 600_000);

	it('the build-order answer moves a building and its avenues together: no building before its roads', async () => {
		const t = await plan(rulesSelector);
		const planner = smartCityBot.planner();
		const at = t.elements.findIndex((e) => e.kind === 'building');
		const before = t.elements.map((e) => e.id);
		await planner.order!(t, at, { selector: recording((n) => n - 1), log: () => undefined, kid: null, save: () => undefined });
		expect(t.elements.map((e) => e.id)).not.toEqual(before);
		expect(t.elements.map((e) => e.id).sort()).toEqual([...before].sort());
		for (const [i, e] of t.elements.entries()) {
			if (e.kind !== 'building') continue;
			for (const s of e.building!.streets ?? []) {
				const si = t.elements.findIndex((x) => x.id === `street-${s}`);
				expect(si, `${e.id} needs street-${s} first`).toBeLessThan(i);
			}
		}
	}, 600_000);

	it('the least-built buildings are offered first, so every library building gets its turn', async () => {
		const kindOf = new Map(LIBRARY.filter((d) => d.family === 'city').map((d) => [d.describe, d.kind]));
		// A past full of the library's first kinds: with library order they would still be offered first.
		const common = LIBRARY.filter((d) => d.family === 'city' && !d.once).slice(0, 4).map((d) => d.kind);
		const pastKinds = common.flatMap((k) => [k, k, k]);
		const asked = recording(() => 0);
		const t = await plan(asked, { v: 1, town: null, past: [], owned: {}, pastKinds }, [], 240);
		const built = new Map<string, number>();
		for (const k of pastKinds) built.set(k, (built.get(k) ?? 0) + 1);
		const qs = asked.asked.filter((q) => q.what === 'building');
		expect(qs.length).toBeGreaterThan(0);
		// The first question's counts are exactly the past (later ones also count unasked single-option picks).
		const counts = qs[0].labels.map((l) => built.get(kindOf.get(l)!) ?? 0);
		expect(counts, qs[0].labels.join(' / ')).toEqual([...counts].sort((a, b) => a - b));
		const sawNew = qs.some((q) => !common.includes(kindOf.get(q.labels[0])!));
		expect(sawNew).toBe(true);
		expect(t.plan.buildings.some((b) => !common.includes(b.kind))).toBe(true);
	}, 600_000);
});
