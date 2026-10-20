import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { stripComments } from './strip-comments.test-utils';

// The comments are blanked first: a commented-out line (`// player.stats = extras.stats;`) must not satisfy a scan.
const main = stripComments(readFileSync('src/main.ts', 'utf8'));

describe('main.ts wiring of the earn rule', () => {
	it('asks the one predicate with the world generator, and keeps the saved flag a boolean', () => {
		// Catches: `earnWorld(...)` replaced by a constant, or the generator version dropped (worldgen 1 and 2 would become earn worlds).
		expect(main).toMatch(/const mustMine: CountMode = earnWorld\(mustMineSaved, world\.genVersion\) \? 'earn' : mustMineSaved;/);
	});
	it('mustMineSaved is used in exactly four places, so every other site keeps the mode', () => {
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
		expect(main).toMatch(/inventory\.enableTabs\(\{ research: earn\.recipes\.length > 0, quests: earnOn, stickers: earnR2On, book: earnR2On \}\);/);
		expect(main).toMatch(/inventory\.onLearn = \(id\) => inventory\.onCraft\?\.\(id, 1\) \?\? false;/);
		expect(main).toMatch(/inventory\.onPinCard = \(id\) => setPin\(`card:\$\{id\}`\);/);
	});
});

describe('main.ts wiring of birth, gift and quests (earn plan 4, Task 4)', () => {
	const at = (s: string): number => {
		const i = main.indexOf(s);
		expect(i, `main.ts holds: ${s}`).toBeGreaterThan(-1);
		return i;
	};
	it('runs the load flow once, after the earn fields are read and BEFORE the treasure grant and the first paint of the bar (gate 2)', () => {
		// Catches: a birth that erases the treasure count of a multiplayer join, and a first paint of the old bar.
		const run = at('runEarnLoad(player,');
		expect(run).toBeGreaterThan(at('player.earn = extras.earn;'));
		expect(run).toBeLessThan(at('const joinTreasure = applyTreasureGrant(false);'));
		expect(run).toBeLessThan(at('hud.setHotbar('));
		expect(main.match(/runEarnLoad\(player,/g)?.length).toBe(1);
	});
	it('the flow runs only in an earn world: earnOn is the earn mode, and the scan reads the loaded save', () => {
		// Catches: `earnOn: true`, which would give a kit and a gift to a world that is not an earn world (Review Focus 4).
		expect(main).toMatch(/const earnOn = mustMine === 'earn';/);
		expect(main).toMatch(/runEarnLoad\(player, \{ earnOn, mp: !!mp, hasSave: !!save, mpExtrasShape: mp \? \(mpExtras as PlayerSave\) : undefined, scan: save \? \(\) => scanPlacedBlocks\(save\.chunks\) : null \}\)/);
	});
	it('a birth or a gift marks the world dirty, but only once autosave exists', () => {
		// Catches (gate 2): `let autosave` is declared long after the first syncHotbar() (a temporal-dead-zone crash).
		expect(main).toMatch(/if \(earnLoad !== 'none'\) earnDirty = true;/);
		const decl = at('let earnDirty = false;');
		expect(at('let autosaveReady = false;')).toBeLessThan(at('const syncHotbar = '));
		expect(decl).toBeLessThan(at('const syncHotbar = '));
		const flush = at('if (earnDirty) { earnDirty = false; autosave.markDirty(); }');
		expect(flush).toBeGreaterThan(at('let autosave: '));
		expect(flush).toBeGreaterThan(at('autosave = soloSave;'));
		expect(flush).toBeGreaterThan(at('autosave = mpSync;'));
		expect(at('autosaveReady = true;')).toBeGreaterThan(at('autosave = soloSave;'));
	});
	it('syncHotbar steps the quests only in an earn world, and marks the save only when autosave is ready', () => {
		const start = at('const syncHotbar = ');
		const body = main.slice(start, main.indexOf('\n\t\t};', start));
		expect(body).toMatch(/if \(earnOn\) \{/);
		expect(body).toMatch(/questStep\(player, questReleases\)/);
		expect(body).toMatch(/earnDirty = true;/);
		expect(body).toMatch(/if \(autosaveReady\) \{ earnDirty = false; autosave\.markDirty\(\); \}/);
		expect(body.match(/autosave\.markDirty\(\)/g)?.length).toBe(1); // only the guarded call
	});
	it('the quest releases come from QUEST_RELEASES(earnR2On), not from a constant set (earn plan 6)', () => {
		// Catches: the old constant `new Set(['R1'])` back (the R2 quests would never show), or R2 always on (they would show in every world).
		expect(main).toMatch(/const questReleases = QUEST_RELEASES\(earnR2On\);/);
		expect(main).not.toMatch(/new Set<Release>\(\['R1'/);
		expect(main).not.toMatch(/new Set\(\['R1'/);
		expect(main.match(/QUEST_RELEASES\(/g)?.length).toBe(1); // one call, with earnR2On
	});
});

describe('main.ts wiring of the tracker and the board (earn plan 4, Task 5)', () => {
	const at = (s: string): number => {
		const i = main.indexOf(s);
		expect(i, `main.ts holds: ${s}`).toBeGreaterThan(-1);
		return i;
	};
	it('a world that is not an earn world builds no tracker', () => {
		// Catches (Review Focus 4): a tracker element in every world.
		expect(main).toMatch(/const tracker = earnOn \? new QuestTracker\(app, atlas, trackerStorage\(\)\) : null;/);
		expect(main.match(/new QuestTracker\(/g)?.length).toBe(1);
	});
	it('the tracker storage read is wrapped in try/catch (a private window throws)', () => {
		expect(main).toMatch(/const trackerStorage = \(\): TrackerStorage \| null => \{ try \{ return window\.localStorage; \} catch \{ return null; \} \};/);
	});
	it('refreshQuestUi draws the tracker from trackerPin (a learned pinned card is hidden) and the board from the same pin', () => {
		const start = at('const refreshQuestUi = ');
		const body = main.slice(start, main.indexOf('\n\t\t};', start));
		expect(body).toMatch(/trackerPin\(player\.quests\?\.pinned, QUESTS, done, player\.research, questReleases\)/);
		// Changed on purpose (U4): the view is kept in `trackedView` for the I key, then drawn.
		expect(body).toMatch(/trackedView = trackerView\(pin,/);
		expect(body).toMatch(/tracker\.setView\(trackedView\)/);
		expect(body).toMatch(/inventory\.setQuests\(boardView\(done, questReleases, pin\)\)/);
		expect(main).not.toMatch(/resolvePin\(/); // main never calls the raw resolver: it accepts any card
	});
	it('syncHotbar redraws the quest UI after every change, in an earn world only, after the quest step', () => {
		const start = at('const syncHotbar = ');
		const body = main.slice(start, main.indexOf('\n\t\t};', start));
		expect(body.indexOf('refreshQuestUi()')).toBeGreaterThan(body.indexOf('questStep('));
		expect(body.indexOf('refreshQuestUi()')).toBeGreaterThan(body.indexOf('if (earnOn) {'));
	});
	it('the pin writes quests.pinned, keeps done, and marks the save only when autosave is ready', () => {
		// Catches: a pin that drops `done` (a latched quest would reopen), or a pin before autosave exists (a temporal-dead-zone crash).
		const start = at('const setPin = ');
		const body = main.slice(start, main.indexOf('\n\t\t};', start));
		expect(body).toMatch(/player\.quests = \{ \.\.\.\(player\.quests \?\? \{ done: \[\] \}\), pinned \};/);
		expect(body).toMatch(/if \(autosaveReady\) autosave\.markDirty\(\); else earnDirty = true;/);
		expect(main).toMatch(/inventory\.onPinQuest = setPin;/);
	});
	it('a tap on the tracker points at the card, then opens the I screen (pointAt does not open it)', () => {
		const start = at('tracker.onOpen = ');
		const body = main.slice(start, start + 260);
		expect(body.indexOf('inventory.pointAt(target)')).toBeGreaterThan(-1);
		expect(body.indexOf('openInventory()')).toBeGreaterThan(body.indexOf('inventory.pointAt(target)'));
	});
});

describe('main.ts wiring of the R2 counters (earn plan 6, Task 2)', () => {
	const at = (s: string): number => {
		const i = main.indexOf(s);
		expect(i, `main.ts holds: ${s}`).toBeGreaterThan(-1);
		return i;
	};
	it('asks the one R2 predicate with the saved flag and the world generator', () => {
		// Catches: `earnR2World(...)` replaced by a constant, or the generator version dropped.
		expect(main).toMatch(/const earnR2On = earnR2World\(extras\.mustMine, world\.genVersion\);/);
	});
	it('makes the stats after the earn fields are assigned and the load action ran, before the first sync', () => {
		const call = at('ensureStats(player, earnR2On);');
		expect(call).toBeGreaterThan(at('player.earn = extras.earn;'));
		expect(call).toBeGreaterThan(at('const earnLoad = runEarnLoad('));
		expect(call).toBeLessThan(at('const syncHotbar = '));
		expect(main.match(/ensureStats\(/g)?.length).toBe(1);
	});
	it('earnR2On is declared before the quest releases use it', () => {
		expect(at('const earnR2On = ')).toBeLessThan(at('const questReleases = '));
	});
	it('main.ts never writes player.stats itself: the counters live in the headless functions', () => {
		// Catches: a counter added in a main.ts closure that no unit test can reach (gate 2).
		expect(main.replace('player.stats = extras.stats;', '')).not.toMatch(/player\.stats\s*=(?!=)/); // the load from the save is the one write
		expect(main).not.toMatch(/bump(Mined|Placed|Crafted)\(/);
	});
});

describe('main.ts wiring of the sticker step (earn plan 6, Task 3)', () => {
	const at = (s: string): number => {
		const i = main.indexOf(s);
		expect(i, `main.ts holds: ${s}`).toBeGreaterThan(-1);
		return i;
	};
	const syncBody = (): string => {
		const start = at('const syncHotbar = ');
		return main.slice(start, main.indexOf('\n\t\t};', start));
	};
	it('only an R2 world has a sticker step', () => {
		// Catches (Review Focus 7): a step in every world (stickers saved in a world that is not an R2 world).
		expect(main).toMatch(/const stickerStep = earnR2On \? createStickerStep\(\) : null;/);
		expect(main.match(/createStickerStep\(/g)?.length).toBe(1);
		expect(at('const earnR2On = ')).toBeLessThan(at('const stickerStep = '));
		expect(at('const stickerStep = ')).toBeLessThan(at('const syncHotbar = '));
	});
	it('syncHotbar runs the step inside the earn block, after the quest step', () => {
		const body = syncBody();
		expect(body).toMatch(/stickerStep === null \? \[\] : stickerStep\(player\)/);
		expect(body.indexOf('stickerStep(player)')).toBeGreaterThan(body.indexOf('questStep('));
		expect(body.indexOf('stickerStep(player)')).toBeGreaterThan(body.indexOf('if (earnOn) {'));
		expect(body.indexOf('refreshQuestUi()')).toBeGreaterThan(body.indexOf('stickerStep(player)'));
	});
	it('a new sticker marks the save, but only once autosave is ready (the temporal dead zone)', () => {
		// Catches: a sticker that is never saved, or a markDirty before `let autosave` exists (the first syncHotbar runs before it).
		const body = syncBody();
		expect(body).toMatch(/if \(fresh\.length > 0 \|\| freshStickers\.length > 0\) \{\s*earnDirty = true;\s*if \(autosaveReady\) \{ earnDirty = false; autosave\.markDirty\(\); \}/);
		expect(body.match(/autosave\.markDirty\(\)/g)?.length).toBe(1);
	});
	it('main.ts never writes player.stickers except the load from the save', () => {
		// Catches: a sticker written outside the step (it would not be a union, and a stale list could shrink it).
		expect(main.match(/player\.stickers\s*=(?!=)/g)?.length).toBe(1);
		expect(main).toMatch(/player\.stickers = extras\.stickers;/);
	});
});

describe('main.ts wiring of the sticker toast queue (earn plan 6, Task 4)', () => {
	const at = (s: string): number => {
		const i = main.indexOf(s);
		expect(i, `main.ts holds: ${s}`).toBeGreaterThan(-1);
		return i;
	};
	const pumpBody = (): string => {
		const start = at('const pumpStickerToasts = ');
		return main.slice(start, main.indexOf('\n\t\t};', start));
	};
	it('shows a sticker in its own toast kind, never the cheat kind (the cheat kind replaces the previous toast)', () => {
		// Catches (gate 2): a sticker toast that evicts a quest toast or another sticker toast.
		const body = pumpBody();
		expect(body).toMatch(/toasts\.show\(plan\.show\.text, CHEAT_TOAST_COLOR, 'sticker'\);/);
		expect(body).not.toMatch(/'cheat'/);
	});
	it('the new stickers of syncHotbar go through the queue, inside the earn block', () => {
		const start = at('const syncHotbar = ');
		const body = main.slice(start, main.indexOf('\n\t\t};', start));
		expect(body).toMatch(/if \(freshStickers\.length > 0\) pumpStickerToasts\(freshStickers\);/);
		expect(body.indexOf('pumpStickerToasts(')).toBeGreaterThan(body.indexOf('if (earnOn) {'));
		expect(main.match(/pumpStickerToasts\(/g)?.length).toBe(2); // the call in syncHotbar, and the call in the timer (the definition has no paren after its name)
	});
	it('the queue is freed by a timer of TOAST_MS that asks for the next toast, and the chime plays with each toast', () => {
		// Catches: a queue that is never released (one sticker toast per game), or a timer shorter than the toast (two toasts at once).
		const body = pumpBody();
		expect(body).toMatch(/planStickerToast\(stickerQueue, fresh, stickerBusy, /);
		expect(body).toMatch(/stickerBusy = true;/);
		expect(body).toMatch(/setTimeout\(\(\) => \{\s*stickerBusy = false;\s*pumpStickerToasts\(\[\]\);\s*\}, TOAST_MS\);/);
		expect(body).toMatch(/playCraft\(\);/);
	});
	it('the queue exists only after the sticker step and before the first syncHotbar', () => {
		expect(at('const stickerStep = ')).toBeLessThan(at('const pumpStickerToasts = '));
		expect(at('const pumpStickerToasts = ')).toBeLessThan(at('const syncHotbar = '));
	});
});

describe('main.ts wiring of the Stickers screen (earn plan 6, Task 5)', () => {
	it('pushes the earned stickers to the I screen after the sticker step, in an R2 world only', () => {
		// Catches: a Stickers tab that never shows a sticker (no push), or a push in every world.
		const start = main.indexOf('const syncHotbar = ');
		const body = main.slice(start, main.indexOf('\n\t\t};', start));
		expect(body).toMatch(/if \(stickerStep !== null\) inventory\.setStickers\(player\.stickers\);/);
		expect(body.indexOf('inventory.setStickers(')).toBeGreaterThan(body.indexOf('stickerStep(player)'));
		expect(body.indexOf('inventory.setStickers(')).toBeGreaterThan(body.indexOf('if (earnOn) {'));
	});
});

describe('main.ts turns the Stickers and Book tabs on for an R2 world only (earn plan 6, Task 6)', () => {
	it('enableTabs gets the R2 flag for both tabs, and there is exactly one enableTabs call', () => {
		// Catches (Review Focus 7): the tabs on in every earn world (the flag is off, so a world that is not R2 must show neither), or a second call that overrides the first.
		expect(main.match(/inventory\.enableTabs\(/g)?.length).toBe(1);
		expect(main).toMatch(/stickers: earnR2On, book: earnR2On/);
		expect(main.indexOf('const earnR2On = ')).toBeLessThan(main.indexOf('inventory.enableTabs('));
	});
	it('the R2 flag of main.ts is the one predicate, and nothing else decides it', () => {
		expect(main).toMatch(/const earnR2On = earnR2World\(extras\.mustMine, world\.genVersion\);/);
		expect(main.match(/earnR2World\(/g)?.length).toBe(1);
	});
});


describe('main.ts wiring of the play log week-one numbers (a source scan)', () => {
	it('gives the PlayLog a getEarn that asks earnReport with the R2 answer of this world', () => {
		// Catches: no getEarn (the numbers are never sent), or earnReport(player, true) (a world that is not an R2 world would report).
		expect(main).toMatch(/\.\.\.browserDeps\(\),\s*(\/\/[^\n]*\n\s*)*getEarn: \(\) => earnReport\(player, earnR2On\),/);
	});
});

describe('main.ts wiring of the count-0 hint: once for each block name (a source scan)', () => {
	const DECL = 'const noCountHinted = new Set<string>();';
	const lineIndent = (at: number): string => /^[\t ]*/.exec(main.slice(main.lastIndexOf('\n', at) + 1))![0];
	it('declares the Set once, at the level of the other world-load constants, before the click handler uses it', () => {
		// Catches (gate review F6): the Set moved into the click handler. It would be new on every click, and the toast would repeat.
		expect(main.split(DECL).length - 1).toBe(1);
		const decl = main.indexOf(DECL);
		const use = main.indexOf("placed.reason === 'no-count'");
		expect(decl).toBeGreaterThan(-1);
		expect(decl).toBeLessThan(use); // a declaration inside the handler comes after the first test of the refusal
		// The handler body is deeper than the world-load constants. Same indentation as `const buildTool` means the same block.
		const sibling = main.indexOf('const buildTool = new BuildTool(');
		expect(sibling).toBeGreaterThan(-1);
		expect(lineIndent(decl)).toBe(lineIndent(sibling));
		expect(lineIndent(decl).length).toBeLessThan(lineIndent(use).length);
	});
	it('asks shouldHintNoCount with that Set', () => {
		expect(main).toMatch(/shouldHintNoCount\(noCountHinted, BLOCKS\[placing\]\.name\)/);
	});
});

describe('main.ts wiring of the I key pointing (U4)', () => {
	const at = (s: string): number => {
		const i = main.indexOf(s);
		expect(i, `main.ts holds: ${s}`).toBeGreaterThan(-1);
		return i;
	};
	it('openInventory points at the tracked target BEFORE the screen opens, and remembers the key', () => {
		// Catches: a pointing after open (one frame of the old tab), a missing key update (it would point at every open), or no pointing at all.
		const open = at('const openInventory = () => {');
		const close = at('const closeInventory = () => {');
		const body = main.slice(open, close);
		expect(body).toMatch(/const plan = openPointing\(lastPointedKey, trackedView\);/);
		expect(body).toMatch(/if \(plan\.target !== null\) inventory\.pointAt\(plan\.target\);/);
		expect(body).toMatch(/lastPointedKey = plan\.key;/);
		expect(body.indexOf('openPointing(')).toBeLessThan(body.indexOf('inventory.open();'));
		expect(body).toMatch(/if \(tracker !== null\) \{/); // an earn world only: no tracker, no pointing
	});
	it('the view of the tracker is kept for it, and a tap on the tracker records its target as the last pointed one', () => {
		expect(main).toMatch(/let lastPointedKey = '';/);
		expect(main).toMatch(/trackedView = trackerView\(pin, /);
		expect(main).toMatch(/tracker\.setView\(trackedView\);/);
		const tap = main.slice(at('tracker.onOpen = (view) => {'), at('const onKey = '));
		expect(tap).toMatch(/lastPointedKey = pointKey\(target\);/);
		expect(tap).toMatch(/inventory\.pointAt\(target\);/);
	});
});

