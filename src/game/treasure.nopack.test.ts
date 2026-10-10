// Mod system S7, the production shape (flag off, no pack compiled in): the solo treasure does nothing. Nothing is granted, the
// treasure stays refused in single player exactly as before, and a world that never had a pack saves no `treasure` key.
import { describe, it, expect } from 'vitest';
import { makeLoop } from './test-loop';
import { tryPlace } from './place';
import { playerSave } from './player-extras';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import { DEFAULT_KEYBINDINGS } from '../data/keybindings.data';
import { ACTIVE_PACKS } from '../mods/registry';
import { TREASURE_ID } from '../net/kingdom-box';
import { createSoloTreasure, grantSoloTreasure, inventoryKeyText, treasurePackOn } from './treasure-grant';

const stone = BLOCK_BY_NAME['stone'].id;

function solo() {
	const h = makeLoop();
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	h.player.hotbar = [TREASURE_ID, 0, 0, 0, 0, 0, 0, 0, 0];
	h.player.selected = 0;
	h.player.inventory = { treasure_block: 1 };
	return h;
}

describe('no pack compiled in: the solo treasure does nothing', () => {
	it('no pack is compiled in, so no pack can use the treasure', () => {
		expect(ACTIVE_PACKS).toEqual([]);
		expect(treasurePackOn(['probe', 'siege'])).toBe(false);
	});

	it('nothing is granted at load, at a switch-on, or ever: treasure stays undefined, no block, no toast, no save', () => {
		const h = solo();
		h.player.treasure = undefined;
		h.player.inventory = {};
		h.player.hotbar = Array(9).fill(AIR);
		const toasts: string[] = [];
		let changed = 0;
		const st = createSoloTreasure({
			player: h.player, enabledPacks: () => ['probe'], inventoryKey: () => inventoryKeyText({ ...DEFAULT_KEYBINDINGS }),
			toast: (t) => { toasts.push(t); }, changed: () => { changed++; }, loseCells: (c) => h.loop.loseTreasure(c),
		});
		expect(st.grant()).toBe(false);
		expect(grantSoloTreasure(h.player, { packOn: false, inventoryKey: 'I' })).toEqual({ changed: false, text: null });
		expect(h.player.treasure).toBeUndefined();
		expect(h.player.inventory).toEqual({});
		expect(h.player.hotbar).toEqual(Array(9).fill(AIR));
		expect(toasts).toEqual([]);
		expect(changed).toBe(0);
		expect(st.treasure()).toBeNull();
		expect('treasure' in playerSave(h.player, 0, 0)).toBe(false);
	});

	it('1009 stays refused in single player: kingdomRefuses, a place and a shift-place, with nothing written and nothing spent', () => {
		const h = solo();
		h.world.setBlock(264, 41, 267, stone);
		expect(h.loop.kingdomRefuses(264, 41, 268, TREASURE_ID)).toBe(true);
		expect(h.loop.kingdomRefuses(264, 41, 268, stone)).toBe(false);
		const hit = { x: 264, y: 41, z: 267, face: 'pz' as const, distance: 2 };
		expect(tryPlace({ loop: h.loop, world: h.world, player: h.player, hit, shift: false, mustMine: false, lampColor: '#ffffff' })).toEqual({ ok: false, reason: 'kingdom' });
		expect(tryPlace({ loop: h.loop, world: h.world, player: h.player, hit, shift: true, mustMine: false, lampColor: '#ffffff' })).toEqual({ ok: false, reason: 'kingdom' });
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR);
		expect(h.world.getBlock(264, 41, 267)).toBe(stone);
		expect(h.player.inventory).toEqual({ treasure_block: 1 });
		expect(h.player.treasure).toBeUndefined();
	});

	it('loseTreasure has nothing to lose', () => {
		const h = solo();
		expect(h.loop.loseTreasure([{ x: 264, y: 41, z: 267 }])).toBe(false);
	});
});
