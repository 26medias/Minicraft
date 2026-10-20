import { describe, it, expect } from 'vitest';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { EARN_STATION_BLOCKS } from '../data/earn/rule';
import type { Recipe } from '../data/recipes.data';
import { canCraft, craft } from './crafting';

const HAND = { owned: [0], equipped: 0 };
const card = (id: string): Recipe => EARN_RESEARCH_RECIPES.find((r) => r.id === id)!;
/** Enough of every ingredient of a recipe, plus extra of nothing. */
const stock = (r: Recipe): Record<string, number> => Object.fromEntries(r.needs.map((n) => [n.anyOf[0], n.count]));

describe('a research card does not spend a station (playtest: learning Shiny Stone took the table from 1 to 0)', () => {
	it('the station list is the four stations', () => {
		expect([...EARN_STATION_BLOCKS].sort()).toEqual(['crafting_table', 'furnace', 'loom', 'smithing_table']);
	});
	it('Shiny Stone keeps the crafting table and spends the stone', () => {
		const r = card('stone_polish');
		const inv = stock(r);
		expect(inv.crafting_table).toBe(1);
		const out = craft(r, inv, HAND, 0, new Set(['stone_cut']));
		expect(out.research?.has('stone_polish')).toBe(true);
		expect(out.inv.crafting_table).toBe(1);
		for (const n of r.needs) if (n.anyOf[0] !== 'crafting_table') expect(out.inv[n.anyOf[0]]).toBe(0);
	});
	it('every card keeps its station and spends everything else (all four stations, every card)', () => {
		for (const r of EARN_RESEARCH_RECIPES) {
			const inv = stock(r);
			const out = craft(r, inv, HAND, 0, new Set(r.requires ?? []));
			expect(out.research?.has(r.id), r.id).toBe(true);
			for (const n of r.needs) {
				const name = n.anyOf[0];
				expect(out.inv[name], `${r.id}: ${name}`).toBe(EARN_STATION_BLOCKS.includes(name) ? n.count : 0);
			}
		}
	});
	it('he still has to HOLD the station (canCraft is unchanged)', () => {
		const r = card('stone_kiln');
		const inv = stock(r);
		delete inv.furnace;
		expect(canCraft(r, inv, HAND, 0, new Set(r.requires))).toBe(false);
		expect(craft(r, inv, HAND, 0, new Set(r.requires))).toEqual({ inv, tools: HAND });
	});
	it('a BLOCK recipe is unchanged: it still spends a station it names', () => {
		const smoker: Recipe = { id: 'x', output: { kind: 'block', name: 'smoker', count: 1 }, needs: [{ anyOf: ['furnace'], count: 1 }, { anyOf: ['oak_log'], count: 4 }], tab: 'earn:work' };
		const out = craft(smoker, { furnace: 1, oak_log: 4 }, HAND, 0);
		expect(out.inv).toEqual({ furnace: 0, oak_log: 0, smoker: 1 });
		const two = craft(smoker, { furnace: 2, oak_log: 8 }, HAND, 0, new Set(), 2);
		expect(two.inv).toEqual({ furnace: 0, oak_log: 0, smoker: 2 });
	});
	it('a pickaxe recipe is unchanged', () => {
		const pick: Recipe = { id: 'p', output: { kind: 'pickaxe', tier: 1 }, needs: [{ anyOf: ['crafting_table'], count: 1 }, { anyOf: ['oak_log'], count: 3 }], tab: 'tools' };
		expect(craft(pick, { crafting_table: 1, oak_log: 3 }, HAND, 0).inv).toEqual({ crafting_table: 0, oak_log: 0 });
	});
});
