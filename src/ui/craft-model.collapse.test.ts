import { describe, it, expect } from 'vitest';
import { collapseLocked, craftCards, tabRecipes } from './craft-model';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { EARN_RESEARCH_ROWS } from '../data/earn/research.earn.data';
import { EARN_TAB_DEFS } from '../data/earn/branches.data';
import { RECIPES } from '../data/recipes.data';

const HAND = { owned: [0], equipped: 0 };
const ROOTS = ['wood_strip', 'stone_cut', 'work_tools'];
const ALL = [...EARN_RESEARCH_RECIPES, ...EARN_RECIPES];
const cardsOf = (tab: string, research: string[], inv: Record<string, number> = {}) => craftCards(tabRecipes(ALL, tab), inv, HAND, new Set(research));
const kind = (key: string) => key.split(':')[0];

describe('collapseLocked (an earn tab shows the padlocks that are one step away, and counts the rest)', () => {
	it('with only the 3 roots, the Colors tab shows fewer than 15 cards and hides the rest', () => {
		const cards = cardsOf('earn:color', ROOTS);
		expect(cards.length).toBeGreaterThan(100); // the wall the playtest found
		expect(cards.filter((c) => c.state === 'locked').length).toBeGreaterThanOrEqual(100);
		const { shown, hidden } = collapseLocked(cards, new Set(ROOTS));
		expect(shown.length).toBeLessThan(15);
		expect(hidden).toBeGreaterThan(90);
		expect(shown.length + hidden).toBe(cards.length);
	});
	it('learning Weaving opens its recipes and shows the next step (the shown count rises, the total does not change)', () => {
		const before = collapseLocked(cardsOf('earn:color', ROOTS), new Set(ROOTS));
		const learned = [...ROOTS, 'color_weave'];
		const after = collapseLocked(cardsOf('earn:color', learned), new Set(learned));
		const weave = EARN_RECIPES.filter((r) => r.requires?.[0] === 'color_weave').map((r) => r.id);
		expect(weave.length).toBeGreaterThan(0);
		for (const id of weave) {
			expect(before.shown.find((c) => c.recipeId === id)?.state, id).toBe('locked'); // one step ahead: a padlock he can open by learning Weaving
			expect(after.shown.some((c) => c.recipeId === id && c.state !== 'locked'), id).toBe(true);
		}
		expect(after.shown.length + after.hidden).toBe(before.shown.length + before.hidden);
		expect(after.shown.length).toBeGreaterThan(before.shown.length);
	});
	it('shown + hidden is the card count on every branch tab, at birth and with everything learned', () => {
		const everything = EARN_RESEARCH_ROWS.map((r) => r.id);
		for (const t of EARN_TAB_DEFS) {
			for (const learned of [ROOTS, everything]) {
				const cards = cardsOf(t.id, learned);
				const { shown, hidden } = collapseLocked(cards, new Set(learned));
				expect(shown.length + hidden, t.id).toBe(cards.length);
			}
		}
	});
	it('keeps every card that is not locked, and keeps the order', () => {
		const learned = [...ROOTS, 'color_weave'];
		const cards = cardsOf('earn:color', learned, { white_wool: 99, oak_planks: 99 });
		const { shown } = collapseLocked(cards, new Set(learned));
		const open = cards.filter((c) => c.state !== 'locked').map((c) => c.recipeId);
		expect(shown.filter((c) => c.state !== 'locked').map((c) => c.recipeId)).toEqual(open);
		const order = cards.map((c) => c.recipeId);
		const idx = shown.map((c) => order.indexOf(c.recipeId));
		expect(idx).toEqual([...idx].sort((a, b) => a - b));
	});
	it('with everything learned nothing is locked and nothing is hidden', () => {
		const everything = EARN_RESEARCH_ROWS.map((r) => r.id);
		const cards = cardsOf('earn:color', everything);
		const { shown, hidden } = collapseLocked(cards, new Set(everything));
		expect(hidden).toBe(0);
		expect(shown).toEqual(cards);
	});
	it('a locked block card stays when its card can be learned now, and goes when its card cannot', () => {
		const { shown } = collapseLocked(cardsOf('earn:color', ROOTS), new Set(ROOTS));
		const locked = shown.filter((c) => c.state === 'locked');
		const rows = new Map(EARN_RESEARCH_ROWS.map((r) => [r.id, r]));
		for (const c of locked) {
			const gate = rows.get(c.locked!.researchId)!;
			expect(gate.requires.every((p) => ROOTS.includes(p)), c.recipeId).toBe(true);
		}
		expect(locked.length).toBeGreaterThan(0); // Weaving needs only a root, so its recipes show
	});
	it('a locked research card stays when the parent it waits for can be learned now', () => {
		// Color Mixing needs Weaving; Weaving needs only a root. So Color Mixing stays, and Color Kiln (waits for Color Mixing) goes.
		const { shown } = collapseLocked(cardsOf('earn:color', ROOTS), new Set(ROOTS));
		const research = shown.filter((c) => kind(c.outputKey) === 'research').map((c) => c.outputKey);
		expect(research).toContain('research:color_weave');
		expect(research).toContain('research:color_mix');
		expect(research).not.toContain('research:color_kiln');
	});
	it('a pickaxe card, a core tab and a pack tab are not what this function is called on, but a card with no earn row is kept', () => {
		const cards = craftCards(tabRecipes(RECIPES, 'pickaxes'), {}, HAND, new Set());
		const { shown, hidden } = collapseLocked(cards, new Set());
		expect(hidden).toBe(0);
		expect(shown).toEqual(cards);
	});
	it('a recipe id kept on purpose is never hidden (the tracker points at it)', () => {
		const cards = cardsOf('earn:color', ROOTS);
		const deep = cards.find((c) => c.state === 'locked' && c.outputKey === 'research:color_kiln')!;
		expect(collapseLocked(cards, new Set(ROOTS)).shown.includes(deep)).toBe(false);
		const kept = collapseLocked(cards, new Set(ROOTS), deep.recipeId);
		expect(kept.shown.includes(deep)).toBe(true);
		expect(kept.shown.length + kept.hidden).toBe(cards.length);
	});
});
