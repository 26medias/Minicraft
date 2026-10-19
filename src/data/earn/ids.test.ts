import { describe, it, expect } from 'vitest';
import { RECIPES } from '../recipes.data';
import { CORE_RESEARCH } from '../research.data';
import { ACTIVE_PACKS } from '../../mods/registry';
import { EARN_RECIPES } from './earn';
import { EARN_RESEARCH, EARN_RESEARCH_RECIPES } from './earn-research';

describe('earn ids do not collide (Review Focus 3)', () => {
	it('no earn id equals a core recipe id, a core or pack research id, or a pack recipe id', () => {
		// Catches: an earn id equal to a core, pack or research id (a card would be silently replaced). Gate 2 found the first version blind:
		// it allowed every research id, so renaming an earn card to 'wood_pickaxe' stayed green.
		const pack = ACTIVE_PACKS.flatMap((p) => [...p.recipes.map((r) => r.id), ...p.research.map((r) => r.id)]);
		const taken = new Set([...RECIPES.map((r) => r.id), ...CORE_RESEARCH.map((r) => r.id), ...pack]);
		for (const id of [...EARN_RECIPES.map((r) => r.id), ...EARN_RESEARCH.map((r) => r.id)]) expect(taken.has(id), id).toBe(false);
	});

	it('earn recipe ids are unique, earn card ids are unique, and the two lists share none', () => {
		const r = EARN_RECIPES.map((x) => x.id);
		const c = EARN_RESEARCH_RECIPES.map((x) => x.id);
		expect(new Set(r).size).toBe(r.length);
		expect(new Set(c).size).toBe(c.length);
		expect(r.filter((id) => c.includes(id))).toEqual([]);
	});

	it('a research id is used by one card only (core, earn and packs)', () => {
		const rid = [...CORE_RESEARCH.map((r) => r.id), ...EARN_RESEARCH.map((r) => r.id), ...ACTIVE_PACKS.flatMap((p) => p.research.map((r) => r.id))];
		expect(rid.length - new Set(rid).size).toBe(0);
	});
});
