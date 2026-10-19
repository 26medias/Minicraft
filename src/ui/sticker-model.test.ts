import { describe, it, expect } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { EARN_ACHIEVEMENT_GROUPS, EARN_ACHIEVEMENT_ROWS } from '../data/earn/achievements.earn.data';
import { lintKidString } from './kid-strings';
import { stickerView } from './sticker-model';

const view = (earned: string[] = []) => stickerView(EARN_ACHIEVEMENT_ROWS, EARN_ACHIEVEMENT_GROUPS, new Set(earned));

describe('stickerView (earn plan 6, Task 5)', () => {
	it('58 cards in 5 groups, and every group has cards', () => {
		// Catches: a sticker that no group lists, or a group that is empty.
		const v = view();
		expect(v.total).toBe(58);
		expect(v.groups).toHaveLength(5);
		expect(v.groups.map((g) => g.id)).toEqual(['tools', 'learn', 'collect', 'build', 'dig']);
		for (const g of v.groups) expect(g.cards.length, g.id).toBeGreaterThan(0);
		expect(v.groups.reduce((n, g) => n + g.cards.length, 0)).toBe(58);
	});
	it('a card carries the label, the rule text as its line, the icon and its group', () => {
		const card = view().groups[0].cards[0];
		expect(card).toEqual({ id: 'pick_1', label: 'Wood Pickaxe', line: 'Craft the Wood Pickaxe.', icon: 'oak_planks', group: 'tools', earned: false });
	});
	it('earned counts the set, and only the cards that are earned have earned: true', () => {
		// Catches: an earned sticker drawn as locked (and the reverse).
		expect(view().earned).toBe(0);
		const v = view(['pick_1', 'mined_1']);
		expect(v.earned).toBe(2);
		const flat = v.groups.flatMap((g) => g.cards);
		expect(flat.filter((c) => c.earned).map((c) => c.id).sort()).toEqual(['mined_1', 'pick_1']);
		expect(flat.filter((c) => !c.earned)).toHaveLength(56);
	});
	it('an id in the set that no row has does not count (an unknown id kept by a merge)', () => {
		// Catches: a count above the total after a save from a newer version.
		const v = view(['pick_1', 'a_sticker_of_the_future']);
		expect(v.earned).toBe(1);
		expect(v.total).toBe(58);
	});
	it('all 58 earned reads 58 of 58', () => {
		const v = view(EARN_ACHIEVEMENT_ROWS.map((r) => r.id));
		expect(v.earned).toBe(58);
		expect(v.groups.flatMap((g) => g.cards).every((c) => c.earned)).toBe(true);
	});
	it('a group with no card is left out of the view', () => {
		const v = stickerView(EARN_ACHIEVEMENT_ROWS.slice(0, 2), [{ id: 'tools', label: 'T', icon: 'stone', blurb: 'b' }, { id: 'empty', label: 'E', icon: 'stone', blurb: 'b' }], new Set());
		expect(v.groups.map((g) => g.id)).toEqual(['tools']);
		expect(v.total).toBe(2);
	});
	it('every card icon and group icon is a block of the catalog, so it can be drawn', () => {
		// Catches: a sticker whose picture is blank.
		for (const r of EARN_ACHIEVEMENT_ROWS) expect(BLOCK_BY_NAME[r.icon], r.id).toBeDefined();
		for (const g of EARN_ACHIEVEMENT_GROUPS) expect(BLOCK_BY_NAME[g.icon], g.id).toBeDefined();
	});
	it('every label, line and blurb passes lintKidString', () => {
		for (const r of EARN_ACHIEVEMENT_ROWS) expect(lintKidString(`${r.label}. ${r.line}`), r.id).toEqual([]);
		for (const g of EARN_ACHIEVEMENT_GROUPS) expect(lintKidString(`${g.label}. ${g.blurb}`), g.id).toEqual([]);
	});
});
