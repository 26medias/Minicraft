import { describe, it, expect } from 'vitest';
import pack from './pack';
import { mobDefs, type MobDef } from './mobs';
import { siegeResearch } from './research';
import { DEFAULT_TUNING } from './tuning';
import type { ResearchDef } from '../../src/mods/types';

/**
 * The research tree is reachable using only drops that can already appear (spec B section 3). A tier's drop ingredient must be dropped
 * by a mob that already joins waves at the level BELOW the tier (the player has not learned the tier yet). The walk is expected value:
 * each wave has size = sizeBase + sizePerLevel * level + floor((wave - 1) / sizeWaveStep) (at most liveMax) mobs, a kind is picked by weight
 * among the kinds with fromLevel <= level, and every beaten mob drops its item once. Waves keep their running number across tiers.
 */
type Walk = { tier: number; level: number; waves: number; fromWave: number }[];

const MAX_WAVES = 60;

function walk(mobs: readonly MobDef[], research: readonly ResearchDef[], d = DEFAULT_TUNING.director): { tiers: Walk; stuck: number | null } {
	const drops = new Set(mobs.map((m) => m.drop.item));
	const tiers: Walk = [];
	let wave = 0;
	for (const r of [...research].sort((a, b) => a.tier - b.tier)) {
		if (r.tier === Math.min(...research.map((x) => x.tier))) { tiers.push({ tier: r.tier, level: 0, waves: 0, fromWave: wave + 1 }); continue; }
		// What this tier asks of the waves: its ingredients that mobs drop.
		const need = r.needs.filter((n) => n.anyOf.some((i) => drops.has(i)));
		const level = r.tier - 1;
		const have = new Map<string, number>();
		const start = wave + 1;
		const done = () => need.every((n) => n.anyOf.reduce((s, i) => s + (have.get(i) ?? 0), 0) >= n.count);
		let waves = 0;
		while (!done()) {
			if (waves >= MAX_WAVES) return { tiers, stuck: r.tier };
			wave++; waves++;
			const size = Math.min(d.liveMax, d.sizeBase + d.sizePerLevel * level + Math.floor((wave - 1) / d.sizeWaveStep));
			const kinds = mobs.filter((m) => m.fromLevel <= level);
			const total = kinds.reduce((s, m) => s + m.weight, 0);
			for (const m of kinds) have.set(m.drop.item, (have.get(m.drop.item) ?? 0) + (size * m.weight / total) * m.drop.count);
		}
		tiers.push({ tier: r.tier, level, waves, fromWave: start });
	}
	return { tiers, stuck: null };
}

const mobs = mobDefs(DEFAULT_TUNING);

describe('research reachability (spec B section 3, Review Focus 2)', () => {
	it('every tier is reachable from the drops of the tier below, in at most 4 expected waves', () => {
		// Catches the v1 tables (string 6, spider from level 3): level 3 could not be reached, or only after many waves.
		const w = walk(mobs, siegeResearch());
		console.log('expected waves per tier:', JSON.stringify(w.tiers));
		expect(w.stuck).toBeNull();
		expect(w.tiers.map((t) => t.tier)).toEqual([1, 2, 3]);
		for (const t of w.tiers) expect(t.waves, `tier ${t.tier}`).toBeLessThanOrEqual(4);
		expect(w.tiers[1].waves).toBeGreaterThan(0);
		expect(w.tiers[2].waves).toBeGreaterThan(0);
	});

	it('the research the pack really has gives the same walk as the research file (no second table)', () => {
		expect(walk(mobs, pack.research)).toEqual(walk(mobs, siegeResearch()));
	});

	it('bone drops at level 1 for Cannons, string at level 2 for Big Berries (a drop is strictly lower than the research that needs it)', () => {
		const by = (item: string) => Math.min(...mobs.filter((m) => m.drop.item === item).map((m) => m.fromLevel));
		const need = (id: string, item: string) => pack.research.find((r) => r.id === id)!.needs.some((n) => n.anyOf.includes(item));
		expect(need('siege_cannons', 'bone')).toBe(true);
		expect(need('siege_big_berries', 'string')).toBe(true);
		expect(by('bone')).toBeLessThan(2);
		expect(by('string')).toBeLessThan(3);
		// Every drop the research asks for is an item-only block of this pack.
		for (const r of pack.research) for (const n of r.needs) for (const i of n.anyOf) {
			if (mobs.some((m) => m.drop.item === i)) expect(pack.blocks.find((b) => b.name === i)?.itemOnly, i).toBe(true);
		}
	});

	it('the v1 tables fail the test: string 6 and the spider (crawler) from level 3 (a mutation of the data)', () => {
		// The instrument must be able to go red: on the v1 numbers a drop appears only at the level that needs it, or too late.
		const v1research = siegeResearch().map((r) => (r.id === 'siege_big_berries' ? { ...r, needs: r.needs.map((n) => (n.anyOf.includes('string') ? { ...n, count: 6 } : n)) } : r));
		const v1mobs = mobs.map((m) => (m.name === 'crawler' ? { ...m, fromLevel: 3 } : m));
		const spiderOnly = walk(v1mobs, siegeResearch());
		expect(spiderOnly.stuck).toBe(3);
		const stringOnly = walk(mobs, v1research);
		expect(stringOnly.tiers[2].waves).toBeGreaterThan(4);
		const both = walk(v1mobs, v1research);
		expect(both.stuck).toBe(3);
		// A bone that only appears at level 2 breaks Cannons the same way.
		expect(walk(mobs.map((m) => (m.drop.item === 'bone' ? { ...m, fromLevel: 2 } : m)), siegeResearch()).stuck).toBe(2);
	});

	it('a slower wave size (sizeBase 1) still reaches level 3 in 4 waves per tier, and a size of 1 does not', () => {
		// Shows how much room the numbers have: the walk follows the tuning terms, not constants.
		const slim = { ...DEFAULT_TUNING.director, sizeBase: 1 };
		expect(walk(mobs, siegeResearch(), slim).tiers.every((t) => t.waves <= 4)).toBe(true);
		const tiny = { ...DEFAULT_TUNING.director, sizeBase: 1, sizePerLevel: 1, sizeWaveStep: 10, liveMax: 1 };
		expect(walk(mobs, siegeResearch(), tiny).tiers.some((t) => t.waves > 4) || walk(mobs, siegeResearch(), tiny).stuck !== null).toBe(true);
	});
});
