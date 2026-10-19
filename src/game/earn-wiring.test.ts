import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const main = readFileSync('src/main.ts', 'utf8');

describe('main.ts wiring of the earn rule', () => {
	it('asks the one predicate with the world generator, and keeps the saved flag a boolean', () => {
		// Catches: `earnWorld(...)` replaced by a constant, or the generator version dropped (worldgen 1 and 2 would become earn worlds).
		expect(main).toMatch(/const mustMine: CountMode = earnWorld\(mustMineSaved, world\.genVersion\) \? 'earn' : mustMineSaved;/);
	});
	it('mustMineSaved is used in exactly three places, so every other site keeps the mode', () => {
		// Catches (gate 2): `tryPlace({ ..., mustMine: mustMineSaved })` or `applyCraft(player, recipe, mustMineSaved, ...)`: place and craft would ignore
		// the earn mode and the type check would stay green (both parameters accept a boolean).
		expect(main.match(/mustMineSaved/g)?.length).toBe(4); // its declaration, the earnWorld argument, the fallback after the colon, and the AutoSave line
	});
	it('AutoSave gets the saved boolean, not the mode', () => {
		// Catches: writing the string 'earn' into the save (the API schema says boolean; the world would be refused).
		expect(main).toMatch(/createdAt, mustMine: mustMineSaved \}/);
	});
});

describe('main.ts wiring of the four earn fields (a source scan, like Task 8)', () => {
	for (const f of ['stats', 'stickers', 'quests', 'earn']) {
		it(`loads ${f} from the extras into the player`, () => {
			expect(main).toMatch(new RegExp(`player\\.${f} = extras\\.${f};`));
		});
		it(`the multiplayer extras carry ${f} when the player has it`, () => {
			expect(main).toMatch(new RegExp(`player\\.${f} !== undefined \\? \\{ ${f}: (structuredClone\\(player\\.${f}\\)|\\[\\.\\.\\.player\\.${f}\\]) \\}`));
		});
	}
});

describe('main.ts wiring of the earn Craft screen', () => {
	it('builds the craft lists and tabs from earnCraftSet(mustMine), and passes the tabs to the view and to Inventory', () => {
		expect(main).toMatch(/const earn = earnCraftSet\(mustMine\);/);
		expect(main).toMatch(/createCraftView\(recipes, ACTIVE_PACKS, earn\.tabs\)/);
		expect(main).toMatch(/new Inventory\(app, atlas, blocks, recipes, worldCraftTabs\(ACTIVE_PACKS, earn\.tabs\)\)/);
		expect(main).toMatch(/catalogRecipes\(\[\.\.\.RECIPES, \.\.\.earn\.recipes\]/);
	});
});

describe('main.ts wiring of the craft quantity (spec §4.2)', () => {
	it('sends the multiplayer craft frame for pack recipes only, and passes the quantity to applyCraft', () => {
		// Catches (gate 2): an earn craft sends a frame (the server limit is 4 frames a second, and the frame carries no quantity).
		expect(main).toMatch(/inventory\.onCraft = \(recipeId, qty\) =>/);
		expect(main).toMatch(/applyCraft\(player, recipe, mustMine, \(\) => autosave\.markDirty\(\), qty\)/);
		expect(main).toMatch(/if \(!EARN_RECIPE_IDS\.has\(recipeId\)\) mpModLink\?\.sendCraft\(recipeId, out\.kind\);/);
		expect(main).toMatch(/const EARN_RECIPE_IDS = new Set\(\[\.\.\.EARN_RECIPES, \.\.\.EARN_RESEARCH_RECIPES\]\.map\(\(r\) => r\.id\)\);/);
	});
});

describe('main.ts wiring of a craft with no free slot (spec §4.1)', () => {
	it('syncs the bar only for a real slot, and shows the bag toast for slot -1', () => {
		// Catches: a flash on slot -1, or a silent craft whose block the child cannot find.
		expect(main).toMatch(/syncHotbar\(out\.kind === 'block' && out\.slot >= 0 \? out\.slot : undefined\);/);
		expect(main).toMatch(/if \(out\.kind === 'block' && out\.slot < 0\) toasts\.show\(BAG_TOAST, CHEAT_TOAST_COLOR\);/);
	});
});

describe('main.ts wiring of the Research tab (earn plan 3, Task 3)', () => {
	it('enables the tab from the earn craft set, and wires onLearn to the craft path with a quantity of 1', () => {
		// Catches: the tab on in every world (Review Focus 4), or a Learn button that goes nowhere.
		expect(main).toMatch(/inventory\.enableTabs\(\{ research: earn\.recipes\.length > 0 \}\);/);
		expect(main).toMatch(/inventory\.onLearn = \(id\) => inventory\.onCraft\?\.\(id, 1\) \?\? false;/);
		expect(main).toMatch(/inventory\.onPinCard = /);
	});
});
