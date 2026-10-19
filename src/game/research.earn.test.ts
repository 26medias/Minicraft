import { describe, it, expect } from 'vitest';
import { CORE_RESEARCH_IDS, learnedToast, ownsPackResearch, researchDef, researchLabel, researchTabOf } from './research';
import { EARN_RESEARCH } from '../data/earn/earn-research';
import { ACTIVE_PACKS } from '../mods/registry';
import { BUILD_TAB } from '../data/research.data';
import { earnTab } from '../data/earn/branches.data';

describe('research lookup knows the earn cards (spec §3, test 8a)', () => {
	it('researchDef finds an earn card, with its branch', () => {
		// Catches: researchDef searching CORE_RESEARCH and the packs only (the toast would read "You learned stone_polish!").
		const found = researchDef('stone_polish');
		expect(found?.def.label).toBe('Shiny Stone');
		expect(found?.pack).toBeNull();
		expect(found?.branch).toBe('stone');
	});

	it('researchTabOf gives the branch tab for an earn card, the Build tab for a shape card', () => {
		expect(researchTabOf(researchDef('stone_polish')!)).toBe(earnTab('stone'));
		expect(researchTabOf(researchDef('shape_2x4')!)).toBe(BUILD_TAB);
	});

	it('every earn card is found, labelled and on a branch tab', () => {
		for (const r of EARN_RESEARCH) {
			expect(researchLabel(r.id), r.id).toBe(r.label);
			expect(researchTabOf(researchDef(r.id)!), r.id).toBe(earnTab(r.branch));
			expect(learnedToast(r.id), r.id).toBe(`You learned ${r.label}!`);
		}
	});

	it('the earn ids join CORE_RESEARCH_IDS, so they do not count as pack research', () => {
		// Catches: the mod-up state frame (1 KiB cap) carrying 54 ids, and the siege hints thinking a pack is owned.
		for (const r of EARN_RESEARCH) expect(CORE_RESEARCH_IDS.has(r.id), r.id).toBe(true);
		expect(ownsPackResearch(new Set(['stone_polish', 'wood_strip', 'shape_2x4']))).toBe(false);
		expect(ownsPackResearch(new Set(['stone_polish', 'some_pack_research']))).toBe(true);
	});

	it('no compiled pack is named earn (pack tabs are <pack>:<tab>; the earn tabs are earn:<branch>)', () => {
		// Catches: a pack named `earn` whose tab `earn:wood` would equal a branch tab.
		for (const p of ACTIVE_PACKS) expect(p.name).not.toBe('earn');
	});

	it('an id nobody has is still unknown', () => {
		expect(researchDef('no_such_card')).toBeUndefined();
		expect(researchLabel('no_such_card')).toBe('no_such_card');
	});
});
