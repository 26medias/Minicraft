// No-pack parity for crafting, placing and the player save (mod system spec §10): nothing a world with no pack does changes.
import { describe, it, expect } from 'vitest';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import { CRAFTED_ONLY, type Inventory } from '../data/crafting.data';
import { RECIPES } from '../data/recipes.data';
import { ACTIVE_PACKS } from '../mods/registry';
import golden from '../mods/nopack.golden.json';
import { applyCraft } from './craft-apply';
import { canCraft, craft, craftState } from './crafting';
import { countedSet, craftedOnlySet, isCoreCounted, isCounted } from './inventory';
import { makeLoop } from './test-loop';
import { tryPlace } from './place';
import { Player } from './player';
import { playerSave, resolvePlayerExtras } from './player-extras';
import type { VoxelHit } from '../engine/input/raycast';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const HAND = { owned: [0], equipped: 0 };

describe('no-pack parity: counted and crafted-only sets', () => {
	it('the crafted-only set is the golden 10 and the counted set the golden 66 over the core names', () => {
		expect([...craftedOnlySet(ACTIVE_PACKS)].sort()).toEqual([...golden.craftedOnly].sort());
		expect([...CRAFTED_ONLY]).toEqual(golden.craftedOnly);
		expect(countedSet(ACTIVE_PACKS).size).toBe(golden.counted.length);
		expect([...countedSet(ACTIVE_PACKS)].sort()).toEqual(golden.counted);
		for (const n of golden.counted) { expect(isCounted(n), n).toBe(true); expect(isCoreCounted(n), n).toBe(true); }
		expect(isCounted('cobblestone')).toBe(false);
	});
});

describe('no-pack parity: crafting a core recipe', () => {
	const enough = (r: (typeof RECIPES)[number]): Inventory => Object.fromEntries(r.needs.map((n) => [n.anyOf[0], n.count]));

	it('canCraft, craftState and craft answer as before for the 17 recipes, and a craft result has no `research` key', () => {
		for (const r of RECIPES) {
			expect(canCraft(r, enough(r), HAND), r.id).toBe(true);
			expect(canCraft(r, {}, HAND), r.id).toBe(false);
			expect(craftState(r, enough(r), HAND), r.id).toBe('ready');
			expect(craftState(r, {}, HAND), r.id).toBe('short');
			const out = craft(r, enough(r), HAND);
			expect(Object.keys(out).sort(), r.id).toEqual(['inv', 'tools']);
		}
		expect(craftState(RECIPES[0], {}, { owned: [0, 1], equipped: 1 })).toBe('owned');
	});

	it('applyCraft returns the old outcomes and leaves a player without `research` without it', () => {
		const tnt = RECIPES.find((r) => r.id === 'tnt')!;
		const p = { inventory: enough(tnt), tools: { owned: [0], equipped: 0 }, hotbar: Array(9).fill(AIR), selected: 0 };
		expect(applyCraft(p, tnt, false, () => {})).toEqual({ ok: true, kind: 'block', slot: 0 });
		expect('research' in p).toBe(false);
		const wood = RECIPES.find((r) => r.id === 'wood_pickaxe')!;
		const q = { inventory: enough(wood), tools: { owned: [0], equipped: 0 }, hotbar: Array(9).fill(AIR), selected: 0 };
		expect(applyCraft(q, wood, true, () => {})).toEqual({ ok: true, kind: 'pickaxe', tier: 1 });
		expect('research' in q).toBe(false);
	});
});

describe('no-pack parity: placing', () => {
	const base: VoxelHit = { x: 264, y: 38, z: 268, face: 'py', distance: 3 };

	it('every yaw places the held block itself, counts as before', () => {
		// Catches a variant lookup that turns a core block into something else.
		for (const yaw of [undefined, 0, -Math.PI / 2, Math.PI, Math.PI / 2]) {
			for (const [name, mustMine, inv] of [['stone', false, {}], ['stone', true, { stone: 2 }], ['tnt', true, { tnt: 1 }], ['lamp', false, {}]] as const) {
				const h = makeLoop();
				h.player.flying = true;
				h.player.position = [264.5, 40, 270.5];
				h.world.setBlock(264, 38, 268, id('dirt'));
				h.player.hotbar = [id(name), AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
				h.player.selected = 0;
				h.player.inventory = { ...inv };
				expect(tryPlace({ loop: h.loop, world: h.world, player: h.player, hit: base, shift: false, mustMine, lampColor: '#ffffff', yaw })).toEqual({ ok: true });
				expect(h.world.getBlock(264, 39, 268), `${name} yaw ${yaw}`).toBe(id(name));
				const spent = mustMine && name in inv;
				expect(h.player.inventory, `${name} yaw ${yaw}`).toEqual(spent ? { [name]: (inv as Record<string, number>)[name] - 1 } : {});
			}
		}
	});
});

describe('no-pack parity: the player part of a save', () => {
	it('a new player saves exactly the old nine keys, byte for byte, and resolves to exactly the old three fields', () => {
		// Catches `research: []` or `treasure: null` leaking into a world that never had a pack.
		const p = new Player([1, 70, 2]);
		p.hotbar = [1, 2, 3];
		p.selected = 1;
		const json = JSON.stringify(playerSave(p, 0.5, -0.25));
		expect(json).toBe('{"x":1,"y":70,"z":2,"yaw":0.5,"pitch":-0.25,"hotbar":[1,2,3],"selected":1,"inventory":{},"tools":{"owned":[0],"equipped":0}}');
		const r = resolvePlayerExtras(undefined, undefined);
		expect(Object.keys(r).sort()).toEqual(['inventory', 'mustMine', 'tools']);
		expect(p.research.size).toBe(0);
		expect(p.treasure).toBeUndefined();
	});
});
