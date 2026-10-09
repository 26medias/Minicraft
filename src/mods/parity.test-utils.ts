// "No pack, nothing changes" for the craft and inventory side (mod system spec §10, plan S23.9). Not shipped; only *.test.ts import it.
// Two callers share these tests so the same values are checked in both shapes:
//   - src/ui/craft.nopack.test.ts (nopack project, flag false): no pack is compiled, so `packsOn` is ACTIVE_PACKS (empty);
//   - src/ui/craft.pack-off.test.ts (root project): the test pack is compiled but OFF in the world, so `packsOn` is [].
// Rows, tabs, recipes, counted sets, badges, tiles and sounds must equal the golden values (src/mods/nopack.golden.json,
// captured before any code change) or, where the golden has no field, a reference built from the golden sets.
import { createHash } from 'node:crypto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BLOCK_BY_NAME, BLOCKS, GROUP_ORDER } from '../data/blocks.data';
import { WORLDGEN_BLOCKS, type Inventory, type PlayerTools } from '../data/crafting.data';
import { RECIPES } from '../data/recipes.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { blockSound } from '../audio/block-sounds';
import { isCounted } from '../game/inventory';
import { badgeText, blockTileView, craftCards, craftTabViews, hotbarBadges, inventoryRows, NO_DOTS, visibleCraftTabs, worldCraftTabs } from '../ui/craft-model';
import { Inventory as InventoryScreen } from '../ui/inventory';
import { FakeEl, installFakeDom } from '../ui/fake-dom.test-utils';
import { packRecipes } from './registry';
import type { PackDef } from './types';
import golden from './nopack.golden.json';

/**
 * sha256 of "<id>:<sound>" lines (one per core block, ids 0..1009, in id order) as e227f6f computed them:
 * `def.sound ?? soundByName(def.name)`. Taken from the unmodified formula, not from the code under test.
 */
export const CORE_SOUND_SHA256 = '8410fa3444d161587ea1f9ac803fdb8ff53a43aab51badfb2fd20dda54d31ec5';

const HAND: PlayerTools = { owned: [0], equipped: 0 };
/** The core catalog: the first `golden.blocks.length` (1010) ids, retired slots included. The root project's BLOCKS also holds tombstones for ids 1010–1099 and the pack ids. */
const CORE = BLOCKS.filter((b) => b && b.id < golden.blocks.length);

/** The rule as it was before mods, written from the golden sets (not from inventory.ts). */
const refNeedsCount = (name: string, mustMine: boolean) => golden.craftedOnly.includes(name) || (mustMine && golden.counted.includes(name));
const INVENTORIES: Inventory[] = [{}, { stone: 5, tnt: 2, big_tnt: 0, dirt: 1500, oak_log: 0 }];

const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;

export function parityTests(label: string, packsOn: readonly PackDef[], isPackOn: (pack: string) => boolean): void {
	describe(`no-pack parity, craft and inventory side (${label})`, () => {
		it('the 19 inventory rows list the golden block ids in the golden order', () => {
			const rows = Object.fromEntries(GROUP_ORDER.map((g) => [g, inventoryRows(BLOCKS, g, isPackOn).map((b) => b.id)]));
			expect(rows).toEqual(golden.inventoryRows);
		});

		it('the Craft tabs are the three golden ones; the recipes are the 17 golden ones on the golden tabs', () => {
			const tabs = worldCraftTabs(packsOn);
			expect(tabs.map((t) => ({ tab: t.id, title: t.title }))).toEqual(golden.craftTabs);
			const recipes = [...RECIPES, ...packRecipes(packsOn)];
			expect(recipes.map((r) => ({ id: r.id, tab: r.tab }))).toEqual(golden.recipes);
			expect(visibleCraftTabs(recipes, tabs).map((t) => t.id)).toEqual(golden.craftTabs.map((t) => t.tab));
			expect(craftTabViews(recipes, NO_DOTS, 'pickaxes', tabs).map((v) => v.tab)).toEqual(golden.craftTabs.map((t) => t.tab));
		});

		it('every core card is as before: not locked, no lock data, bars on every card of an empty inventory', () => {
			const cards = craftCards([...RECIPES, ...packRecipes(packsOn)], {}, HAND);
			expect(cards).toHaveLength(17);
			for (const c of cards) {
				expect(c.state, c.recipeId).toBe('short');
				expect('locked' in c, c.recipeId).toBe(false);
				expect(c.ingredients.length, c.recipeId).toBeGreaterThan(0);
				expect(c.outputKey).toMatch(/^(pickaxe:[1-7]|block:[a-z_]+)$/);
			}
		});

		it('hotbar badges and Blocks-tab tiles of every core block follow the pre-mod rule, in both world modes', () => {
			// Catches the base-item rule leaking into core ids (a name lookup that changed), and a pack name counted in a core world.
			for (const mustMine of [false, true]) {
				for (const inv of INVENTORIES) {
					for (const b of CORE) {
						const n = inv[b.name] ?? 0;
						const need = b.id !== 0 && refNeedsCount(b.name, mustMine);
						expect(hotbarBadges([b.id], inv, mustMine)[0], `${b.name} bar mustMine=${mustMine}`).toEqual(b.id === 0 || !need ? null : { text: badgeText(n), grey: n === 0 });
						if (b.id === 0) continue;
						expect(blockTileView(b, inv, mustMine), `${b.name} tile mustMine=${mustMine}`).toEqual({
							visible: !(golden.craftedOnly.includes(b.name) && n === 0),
							badge: n > 0 ? badgeText(n) : null,
							dimmed: n === 0 && need,
						});
					}
				}
			}
		});

		it('the counted set over core names, recipe inputs and worldgen is the golden 66 names; no pack name is in it', () => {
			const universe = new Set<string>([...CORE.map((b) => b.name), ...RECIPES.flatMap((r) => r.needs.flatMap((n) => n.anyOf)), ...WORLDGEN_BLOCKS]);
			expect([...universe].filter((n) => isCounted(n)).sort()).toEqual(golden.counted);
			expect(golden.counted.some((n) => BLOCK_BY_NAME[n] && BLOCK_BY_NAME[n].id >= 1100)).toBe(false);
		});

		it('every core block sounds as e227f6f made it sound (hash of id:sound over the core blocks)', () => {
			const lines = CORE.map((b) => `${b.id}:${blockSound(b)}`).join('\n');
			expect(CORE).toHaveLength(golden.blocks.length);
			expect(createHash('sha256').update(lines).digest('hex')).toBe(CORE_SOUND_SHA256);
		});

		describe('the Craft and Blocks screens (a fake DOM)', () => {
			let undo: () => void;
			beforeEach(() => { undo = installFakeDom(); });
			afterEach(() => undo());

			it('draws the golden rows as tiles and the golden three tabs, with the 17 cards on them', () => {
				const container = new FakeEl('div');
				const screen = new InventoryScreen(container as unknown as HTMLElement, atlas, BLOCKS, RECIPES, worldCraftTabs(packsOn));
				// What a world does when it applies its switches (S8): the same call, with this world's packs.
				screen.setPacks(BLOCKS, [...RECIPES, ...packRecipes(packsOn)], worldCraftTabs(packsOn), isPackOn);
				const root = container.children[0];
				const tiles = root.find((e) => e.has('inventory-tile')).map((t) => BLOCK_BY_NAME[t.dataset.block].id);
				expect(tiles).toEqual(GROUP_ORDER.flatMap((g) => golden.inventoryRows[g as keyof typeof golden.inventoryRows]));
				const shown = root.find((e) => e.has('craft-tab')).filter((b) => b.style.display !== 'none').map((b) => b.dataset.craftTab);
				expect(shown).toEqual(golden.craftTabs.map((t) => t.tab));
				screen.setTab('craft');
				const perTab = golden.craftTabs.map((t) => {
					screen.setCraftTab(t.tab);
					return root.find((e) => e.has('craft-card')).map((c) => c.dataset.recipe);
				});
				expect(perTab.flat()).toEqual(golden.recipes.map((r) => r.id));
				expect(root.find((e) => e.has('craft-card') && e.has('locked'))).toEqual([]);
				expect(root.find((e) => e.has('craft-grid'))[0].style.overflowY ?? '').toBe('');
			});
		});
	});
}
