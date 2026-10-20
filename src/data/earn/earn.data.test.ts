import { describe, it, expect } from 'vitest';
import { EARN_RECIPES } from './earn';
import { EARN_RESEARCH, EARN_RESEARCH_RECIPES, EARN_RESEARCH_IDS, EARN_ROOT_IDS } from './earn-research';
import { EARN_BRANCHES, EARN_START_TAB, EARN_START_TAB_DEF, earnTab } from './branches.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';
import { EARN_RESEARCH_ROWS } from './research.earn.data';
import { EARN_ACHIEVEMENT_GROUPS, EARN_ACHIEVEMENT_ROWS } from './achievements.earn.data';
import { EARN_QUEST_ROWS } from './quests.earn.data';
import { lintKidString } from '../../ui/kid-strings';

describe('earn data counts (spec §3)', () => {
	it('has the counts of the design', () => {
		// Catches: a row lost or doubled by the export, or a hand edit that drifts from the spec table.
		expect(EARN_RECIPES.length).toBe(322);
		expect(EARN_RECIPE_ROWS.filter((r) => !r.alt).length).toBe(314);
		expect(EARN_RECIPE_ROWS.filter((r) => r.alt).length).toBe(8);
		expect(EARN_RESEARCH.length).toBe(54);
		expect(EARN_RESEARCH.filter((r) => r.needs.length > 0).length).toBe(51);
		expect(EARN_BRANCHES.length).toBe(11);
		expect(EARN_ACHIEVEMENT_ROWS.length).toBe(58);
		expect(EARN_QUEST_ROWS.length).toBe(38);
	});

	it('the three free root cards are exactly Stone Cutting, Axe Work and Workshop Tools', () => {
		// Catches: a fourth free card (the start kit, the gift and the first sticker depend on these three).
		expect([...EARN_ROOT_IDS].sort()).toEqual(['stone_cut', 'wood_strip', 'work_tools']);
	});

	it('10 start recipes, and 27 recipes known at the start', () => {
		const start = EARN_RECIPE_ROWS.filter((r) => r.research === null);
		expect(start.length).toBe(10);
		const known = EARN_RECIPE_ROWS.filter((r) => r.research === null || EARN_ROOT_IDS.includes(r.research));
		expect(known.length).toBe(27);
	});

	it('every recipe and card sits on a branch tab or the Start tab, and a recipe sits on the tab of the card that unlocks it', () => {
		// Catches (gate 2): a recipe moved to another branch than its card. A start recipe (no card) and a recipe of a free root card sit on the Start tab.
		const tabs = new Set([...EARN_BRANCHES.map((b) => earnTab(b.id)), EARN_START_TAB]);
		for (const r of [...EARN_RECIPES, ...EARN_RESEARCH_RECIPES]) expect(tabs.has(r.tab), r.id).toBe(true);
		const cardTab = new Map(EARN_RESEARCH_ROWS.map((c) => [c.id, earnTab(c.branch)]));
		for (const r of EARN_RECIPE_ROWS) {
			const known = r.research === null || EARN_ROOT_IDS.includes(r.research);
			const tab = EARN_RECIPES.find((x) => x.id === r.id)!.tab;
			if (known) expect(tab, r.id).toBe(EARN_START_TAB);
			else expect(tab, r.id).toBe(cardTab.get(r.research!));
		}
	});

	it('the Start tab holds the 27 recipes known at the start, and no research card (the cards stay on their branch)', () => {
		// Catches: the Start tab built from `research === null` alone (10 recipes: the stripped logs and the stone bricks of the free cards would be missing), or a root card moved onto it.
		const onStart = EARN_RECIPES.filter((r) => r.tab === EARN_START_TAB);
		expect(onStart.length).toBe(27);
		expect(EARN_RESEARCH_RECIPES.filter((r) => r.tab === EARN_START_TAB)).toEqual([]);
		for (const id of EARN_ROOT_IDS) expect(EARN_RESEARCH_RECIPES.find((r) => r.id === id)!.tab, id).toBe(earnTab(EARN_RESEARCH_ROWS.find((c) => c.id === id)!.branch));
		expect(onStart.some((r) => r.id === 'e_crafting_table')).toBe(true);
		expect(EARN_START_TAB_DEF).toEqual({ id: 'earn:start', title: 'Start', iconBlock: 'crafting_table' });
		expect(lintKidString(EARN_START_TAB_DEF.title)).toEqual([]);
	});

	it('the Start tab lists the recipes of the first-hour blocks first, in quest order, so the crafting table is on the first screen', () => {
		// Catches: the data order on the Start tab (cobblestone, five planks, then the table: it sat below the fold at 1024x600).
		const onStart = EARN_RECIPES.filter((r) => r.tab === EARN_START_TAB).map((r) => (r.output.kind === 'block' ? r.output.name : ''));
		expect(onStart.slice(0, 6)).toEqual(['oak_planks', 'crafting_table', 'cobblestone', 'furnace', 'stone_bricks', 'glass']);
		expect(onStart.indexOf('crafting_table')).toBeLessThan(4);
		// The other tabs keep the order of the rows.
		const rowOrder = EARN_RECIPE_ROWS.filter((r) => r.research !== null && !EARN_ROOT_IDS.includes(r.research)).map((r) => r.id);
		expect(EARN_RECIPES.filter((r) => r.tab !== EARN_START_TAB).map((r) => r.id)).toEqual(rowOrder);
	});

	it('every word a child reads passes the kid-text lint (src/ui/kid-strings.ts)', () => {
		// The repo rule: each owner of kid text calls lintKidString. Gate 2 found the banned word "dead" in three strings.
		const strings = [
			...EARN_BRANCHES.map((b) => b.label),
			...EARN_RESEARCH_ROWS.flatMap((c) => [c.label, c.line]),
			...EARN_ACHIEVEMENT_GROUPS.flatMap((g) => [g.label, g.blurb]),
			...EARN_ACHIEVEMENT_ROWS.flatMap((a) => [a.label, a.line]),
			...EARN_QUEST_ROWS.flatMap((q) => [q.label, q.line]),
		];
		expect(strings.length).toBeGreaterThan(200);
		expect(strings.flatMap((s) => lintKidString(s).map((p) => `${s}: ${p}`))).toEqual([]);
	});

	it('every card has a tier of at least 1 and above each parent', () => {
		const tier = new Map(EARN_RESEARCH.map((r) => [r.id, r.tier]));
		for (const r of EARN_RESEARCH) {
			expect(r.tier).toBeGreaterThanOrEqual(1);
			for (const p of r.requires ?? []) expect(r.tier, `${r.id} after ${p}`).toBeGreaterThan(tier.get(p)!);
		}
		expect(EARN_RESEARCH_IDS.size).toBe(54);
	});
});
