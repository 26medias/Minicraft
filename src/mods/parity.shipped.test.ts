// The "shipped" project (vitest.shipped.config.ts; siege spec §10.2): the production shape WITH the packs that ship. Since 2026-10-12 (no
// switches) a shipped pack is on in every solo world; the "every pack off" block below is the shape a UI that hides a pack must keep (the
// golden), and the "no switches" block states the new rule: the core stays the golden one plus the pack. Everything the core sees must equal the no-pack golden (src/mods/nopack.golden.json). The allow-lists of
// what a shipped pack adds are DERIVED from the packs (id range, name, `<pack>:` tab prefix), never typed; only the real extras
// (the Esc entry, the R row, the crafted-only names) are explicit. While SHIPPED_ALL is empty this equals the no-pack project; B5.2
// (the flip) is what gives it teeth.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BLOCKS, GROUP_ORDER } from '../data/blocks.data';
import { ACTIONS, DEFAULT_KEYBINDINGS, visibleActions } from '../data/keybindings.data';
import { CRAFTED_ONLY as CORE_CRAFTED_ONLY } from '../data/crafting.data';
import { RECIPES } from '../data/recipes.data';
import { craftedOnlySet } from '../game/inventory';
import { makeLoop } from '../game/test-loop';
import { controlRows } from '../ui/controls-model';
import { CRAFT_TABS, inventoryRows, worldCraftTabs } from '../ui/craft-model';
import { pauseMenuItems } from '../ui/pause-menu';
import { blockNames, CORE_CATALOG_MAX } from '../../packages/minicraft-bot/src/bot-world';
import { CRAFTED_ONLY } from '../../packages/minicraft-bot/src/index';
import { DEVPACK } from './devpack';
import { parityTests } from './parity.test-utils';
import { ACTIVE_PACKS, activePackNames, hasFacingBlocks, packOf, packRecipes, packTabs } from './registry';
import { createHostFor, type HostDeps } from './host-browser';
import { PENDING_PACKS } from './pending';
import { SHIPPED_ALL, SHIPPED_PACKS } from './shipped';
import { baseIdOf, isItemOnly, itemNameOf, needsTurn, nextFacingId, variantInfo } from './variants';
import golden from './nopack.golden.json';

const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex');
const shipped = new Set(SHIPPED_PACKS.map((p) => p.name));

describe('shipped, flag off: what is compiled in', () => {
	it('the flag is off and the compiled packs are exactly the shipped ones (no test pack, no pending pack)', () => {
		// Catches the dev flag leaking into this project, or a pending pack compiled in without the flag.
		expect(DEVPACK).toBe(false);
		expect(SHIPPED_PACKS).toBe(SHIPPED_ALL);
		expect(ACTIVE_PACKS.map((p) => p.name)).toEqual(SHIPPED_ALL.map((p) => p.name));
		expect(ACTIVE_PACKS.some((p) => p.name === 'probe')).toBe(false);
		for (const p of PENDING_PACKS) expect(ACTIVE_PACKS, p.name).not.toContain(p);
	});

	it('the first 1010 BLOCKS are the golden ids and names; every other live block belongs to a shipped pack by its id range', () => {
		// Catches a core id renumbered or shadowed by a pack, and a pack block outside its declared range.
		const core = BLOCKS.slice(0, golden.blocks.length);
		expect(sha256(JSON.stringify(core.map((b) => (b ? [b.id, b.name] : null))))).toBe(golden.blocks.hash);
		const extra = BLOCKS.slice(golden.blocks.length).filter((b) => b && !b.retired);
		for (const b of extra) expect(packOf(b.id)?.name, `${b.name} (${b.id})`).toBeDefined();
		expect(extra.length).toBe(SHIPPED_PACKS.reduce((n, p) => n + p.blocks.reduce((m, r) => m + (r.form === 'plain' ? 1 : r.form === 'empty-only' ? 2 : 8), 0), 0));
	});

	it('the core recipes and tabs are the golden ones; every pack recipe and tab is on a `<pack>:` tab', () => {
		expect(RECIPES.map((r) => ({ id: r.id, tab: r.tab }))).toEqual(golden.recipes);
		// CRAFT_TABS is the core tabs followed by the shipped packs' tabs (derived: the `<pack>:` prefix), nothing else.
		const own = (tab: string): boolean => shipped.has(tab.split(':')[0]);
		expect(CRAFT_TABS.filter((t) => !own(t.tab)).map((t) => ({ tab: t.tab, title: t.title }))).toEqual(golden.craftTabs);
		expect(CRAFT_TABS.filter((t) => own(t.tab)).map((t) => t.tab)).toEqual(packTabs(ACTIVE_PACKS).map((t) => t.id));
		for (const r of packRecipes(ACTIVE_PACKS)) expect(shipped.has(r.tab.split(':')[0]), r.id).toBe(true);
		for (const t of packTabs(ACTIVE_PACKS)) expect(shipped.has(t.id.split(':')[0]), t.id).toBe(true);
	});
});

describe('shipped, flag off: the core as the SDK and the bots see it', () => {
	it('blockNames() is the golden list (the pack ids are above CORE_CATALOG_MAX); blockNames(65099) adds only pack rows', () => {
		expect(blockNames()).toEqual(golden.blockNames);
		const all = blockNames(65099);
		expect(all.slice(0, golden.blockNames.length)).toEqual(golden.blockNames);
		const names = new Set(SHIPPED_PACKS.flatMap((p) => p.blocks.filter((b) => !b.itemOnly).map((b) => b.name)));
		expect(new Set(all.slice(golden.blockNames.length))).toEqual(names);
		expect(CORE_CATALOG_MAX).toBe(golden.blocks.length - 1);
	});

	it('CRAFTED_ONLY starts with the golden 10 and then lists only crafted-only rows of the shipped packs', () => {
		expect([...CRAFTED_ONLY].slice(0, golden.craftedOnly.length)).toEqual(golden.craftedOnly);
		expect([...CORE_CRAFTED_ONLY]).toEqual(golden.craftedOnly);
		expect([...CRAFTED_ONLY].sort()).toEqual([...craftedOnlySet(ACTIVE_PACKS)].sort());
		const rows = new Set(SHIPPED_PACKS.flatMap((p) => p.blocks.filter((b) => b.craftedOnly).map((b) => b.name)));
		expect(new Set([...CRAFTED_ONLY].slice(golden.craftedOnly.length))).toEqual(rows);
	});
});

describe('shipped, flag off: the real extras (typed on purpose; everything above is derived)', () => {
	it('the siege is the one shipped pack: it brings the R row and seven crafted-only names, and nothing else reaches the core', () => {
		// A change here is a release decision (a second shipped pack, a new crafted-only block): it must be made by hand.
		expect(ACTIVE_PACKS.map((p) => p.name)).toEqual(['siege']);
		expect(hasFacingBlocks()).toBe(true);
		expect(visibleActions(true)).toContain('rotate');
		expect([...CRAFTED_ONLY].slice(golden.craftedOnly.length).sort()).toEqual(['arc_cannon', 'berry_turret', 'big_berry_turret', 'bone', 'pebble_shooter', 'pop_mine', 'string']);
	});
});

describe('shipped, flag off: screens', () => {
	it('the Esc buttons are the golden ones even with the siege shipped: no Mods entry, no switch (no switches, 2026-10-12)', () => {
		const items = pauseMenuItems();
		expect(items.buttons).toEqual(golden.pauseMenuItems.buttons);
		expect(items.links).toEqual(golden.pauseMenuItems.links);
	});

	it('the inventory rows list the golden ids in the golden order when every shipped pack is off', () => {
		const rows = Object.fromEntries(GROUP_ORDER.map((g) => [g, inventoryRows(BLOCKS, g, () => false).map((b) => b.id)]));
		expect(rows).toEqual(golden.inventoryRows);
	});

	it('the Controls screen has the golden rows; the Options screen has the golden actions plus R only if a pack has a facing block', () => {
		expect(controlRows(DEFAULT_KEYBINDINGS)).toEqual(golden.controlRows);
		const shown = visibleActions(hasFacingBlocks());
		expect(shown.filter((a) => a !== 'rotate')).toEqual(golden.actions);
		expect(shown.includes('rotate')).toBe(hasFacingBlocks());
		expect(hasFacingBlocks()).toBe(SHIPPED_PACKS.some((p) => p.blocks.some((b) => b.form === 'facing')));
		expect(ACTIONS.filter((a) => a !== 'rotate')).toEqual(golden.actions);
	});

	it('every core block keeps its own base item, name and no variant info', () => {
		// Catches a variant rule that reaches a core id: its count would move to another key.
		for (const b of BLOCKS.slice(0, golden.blocks.length)) {
			if (!b) continue;
			expect(baseIdOf(b.id), b.name).toBe(b.id);
			expect(itemNameOf(b.id), b.name).toBe(b.name);
			expect(variantInfo(b.id), b.name).toBeNull();
			expect(nextFacingId(b.id), b.name).toBeNull();
			expect(isItemOnly(b.id), b.name).toBe(false);
			expect(needsTurn(b.id), b.name).toBe(false);
		}
	});
});

describe('shipped, no switches (2026-10-12): the siege is on in every solo world', () => {
	it('a save with no mods record runs every shipped pack; multiplayer builds no browser host; an empty shipped list builds no host at all', () => {
		// Red on: activePackNames going back to the save alone (`[]` here) or createHostFor starting a host for a multiplayer world.
		const h = makeLoop();
		const deps = { world: h.world, loop: h.loop, player: h.player } as unknown as HostDeps;
		expect(activePackNames({}, false)).toEqual(SHIPPED_PACKS.map((p) => p.name));
		expect(activePackNames({}, false)).toContain('siege');
		expect(createHostFor(deps, {}, true)).toBeNull();
		expect(createHostFor(deps, { mods: { enabled: ['siege'] } }, true)).toBeNull();
		expect(createHostFor(deps, {}, false, [])).toBeNull();
	});

	it('with the siege on, the core is the golden one plus the pack: the core Craft tabs and recipes come first, in the golden order', () => {
		// The nopack golden says what the core is. Red on: a pack that reorders, renames or hides a core tab, recipe or row.
		const tabs = worldCraftTabs(ACTIVE_PACKS);
		expect(tabs.slice(0, golden.craftTabs.length).map((t) => ({ tab: t.id, title: t.title }))).toEqual(golden.craftTabs);
		expect(tabs.length).toBeGreaterThan(golden.craftTabs.length);
		const recipes = [...RECIPES, ...packRecipes(ACTIVE_PACKS)];
		expect(recipes.slice(0, golden.recipes.length).map((r) => ({ id: r.id, tab: r.tab }))).toEqual(golden.recipes);
		const subsequence = (all: number[], want: number[]): boolean => { let i = 0; for (const x of all) if (x === want[i]) i++; return i === want.length; };
		for (const g of GROUP_ORDER) {
			const rows = inventoryRows(BLOCKS, g, () => true).map((b) => b.id);
			expect(subsequence(rows, golden.inventoryRows[g as keyof typeof golden.inventoryRows]), `group ${g}`).toBe(true);
		}
	});
});

parityTests('shipped, flag off, every pack off', [], () => false);
