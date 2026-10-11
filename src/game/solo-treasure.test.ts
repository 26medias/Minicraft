// Mod system S7 (spec §8, §7.3 "Treasure bookkeeping", §7.2 loseTreasure): the solo treasure. Grant, place, mine back, shift-replace,
// the bag message, the bar, and the loop's loseTreasure, through a real World and GameLoop. Every claim has a positive control.
import { describe, it, expect } from 'vitest';
import { makeLoop } from './test-loop';
import { applyRemoved, tryPlace } from './place';
import { Player } from './player';
import { playerSave, resolvePlayerExtras } from './player-extras';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import { DEFAULT_KEYBINDINGS, type Action } from '../data/keybindings.data';
import type { PlayerSave } from '../persistence/adapter';
import { ACTIVE_PACKS } from '../mods/registry';
import type { PackDef } from '../mods/types';
import { KingdomStore } from '../net/kingdoms';
import { TREASURE_ID } from '../net/kingdom-box';
import type { VoxelHit } from '../engine/input/raycast';
import { TREASURE_LOSE_MAX } from './loop';
import {
	TREASURE_TEXT, bagText, createSoloTreasure, firstEmptyHotbarSlot, grantSoloTreasure, inventoryKeyText, cutText, lostText, treasurePackOn,
	type SoloTreasure,
} from './treasure-grant';

const stone = BLOCK_BY_NAME['stone'].id, dirt = BLOCK_BY_NAME['dirt'].id, glass = BLOCK_BY_NAME['glass'].id, tnt = BLOCK_BY_NAME['tnt'].id;
const probe = ACTIVE_PACKS.find((p) => p.name === 'probe')!;
const withTreasure: PackDef = { ...probe, name: 'with_treasure', usesTreasure: true };
const without: PackDef = { ...probe, name: 'without_treasure', usesTreasure: false };
const hit = (x: number, y: number, z: number, face: VoxelHit['face']): VoxelHit => ({ x, y, z, face, distance: 2 });

/** A bar of nine slots: `held` ids first, then empty. */
const bar = (...ids: number[]): number[] => [...ids, ...Array(9 - ids.length).fill(AIR)];
const FULL = [stone, dirt, glass, tnt, 5, 6, 7, 8, 9]; // nine non-empty slots

describe('treasurePackOn and firstEmptyHotbarSlot', () => {
	it('is true only for a pack that uses the treasure AND is on', () => {
		const packs = [withTreasure, without];
		expect(treasurePackOn([], packs)).toBe(false);
		expect(treasurePackOn(['without_treasure'], packs)).toBe(false);
		expect(treasurePackOn(['with_treasure'], packs)).toBe(true);
		expect(treasurePackOn(['ghost', 'with_treasure'], packs)).toBe(true);
		expect(treasurePackOn(['ghost'], packs)).toBe(false);
	});

	it('with no pack compiled in, never', () => {
		expect(treasurePackOn(['with_treasure'], [])).toBe(false);
	});

	it('the first empty slot, -1 when the bar is full', () => {
		expect(firstEmptyHotbarSlot(bar(stone, dirt))).toBe(2);
		expect(firstEmptyHotbarSlot([AIR, stone, AIR])).toBe(0);
		expect(firstEmptyHotbarSlot(FULL)).toBe(-1);
	});
});

describe('inventoryKeyText: the live binding of the inventory action', () => {
	it('is I by default, follows a rebinding, and is empty when unbound', () => {
		expect(inventoryKeyText({ ...DEFAULT_KEYBINDINGS })).toBe('I');
		expect(inventoryKeyText({ ...DEFAULT_KEYBINDINGS, inventory: 'KeyB' })).toBe('B');
		expect(inventoryKeyText({ ...DEFAULT_KEYBINDINGS, inventory: '' })).toBe('');
	});

	it('a key that another action wins is not the inventory key', () => {
		// buildKeyToAction: a code bound twice goes to the later action, so the Controls view shows no key on the loser.
		const b = { ...DEFAULT_KEYBINDINGS, inventory: 'KeyZ', toggleMap: 'KeyZ' } as Record<Action, string>;
		expect(inventoryKeyText(b)).toBe('');
	});

	it('the bag text names the key; unbound it still says where the block is', () => {
		expect(bagText('B')).toBe('Your Treasure Block is in your bag. Open it with B and put it on your bar.');
		expect(bagText('')).not.toContain('with');
		expect(bagText('')).toContain('in your bag');
	});
});

describe('lostText: the one toast when a mod takes the treasure (spec B §4)', () => {
	it('the whole toast with a note is cut at the toast limit of 120 characters', () => {
		// Catches a long note (or a long key name in the bag text) running past what a toast shows.
		const long = lostText(true, 'I', 'x'.repeat(300));
		expect(long).toHaveLength(120);
		expect(long.startsWith('Your treasure fell! It is on your bar. Put it down again. x')).toBe(true);
		expect(lostText(false, 'Shift+Tab', 'Next time it can break blocks near it.').length).toBeLessThanOrEqual(120);
		expect(lostText(true, 'I', 'Next time it can break blocks near it.')).toBe('Your treasure fell! It is on your bar. Put it down again. Next time it can break blocks near it.');
	});

	it('a long note is cut at a whole word when one is near, else where the limit falls, and never inside a surrogate pair', () => {
		const note = 'Next time it can break blocks near it. '.repeat(4).trim();          // spaces every few characters
		const cut = lostText(true, 'I', note);
		expect(cut.length).toBeLessThanOrEqual(120);
		expect(cut.length).toBeGreaterThan(120 - 24);
		expect(`${'Your treasure fell! It is on your bar. Put it down again. '}${note}`.startsWith(cut)).toBe(true);
		expect(`${'Your treasure fell! It is on your bar. Put it down again. '}${note}`[cut.length], 'the cut ends before a space').toBe(' ');
		// the limit falls exactly after a word
		expect(cutText(`${'a'.repeat(9)} bbbb`, 9)).toBe('a'.repeat(9));
		// no space near: a hard cut at the limit
		expect(cutText('x'.repeat(300), 120)).toHaveLength(120);
		expect(cutText('Put it down. ' + 'x'.repeat(300), 120)).toHaveLength(120);
		// a pair outside the BMP that the limit would split is dropped whole
		const emoji = '\u{1F600}';                                                       // two UTF-16 units
		const cutPair = cutText('x'.repeat(119) + emoji + 'yy', 120);
		expect(cutPair).toBe('x'.repeat(119));
		expect(cutText('short', 120)).toBe('short');
	});

	it('on the bar it says so; in the bag it names the live key; unbound it still says where', () => {
		expect(lostText(true, 'I')).toBe('Your treasure fell! It is on your bar. Put it down again.');
		expect(lostText(false, 'B')).toBe('Your treasure fell! It is in your bag. Open it with B and put it on your bar.');
		expect(lostText(false, '')).toBe('Your treasure fell! It is in your bag. Open your bag and put it on your bar.');
	});

	it('the optional note follows the text after one space; an empty note adds nothing', () => {
		expect(lostText(true, 'I', 'Next time it can break blocks near it.')).toBe('Your treasure fell! It is on your bar. Put it down again. Next time it can break blocks near it.');
		expect(lostText(false, 'B', 'Careful.')).toBe('Your treasure fell! It is in your bag. Open it with B and put it on your bar. Careful.');
		expect(lostText(true, 'I', '')).toBe('Your treasure fell! It is on your bar. Put it down again.');
	});
});

describe('grantSoloTreasure (spec §8, Grant)', () => {
	const fresh = (hotbar: number[], inventory: Record<string, number> = {}) => ({ treasure: undefined as { x: number; y: number; z: number } | null | undefined, inventory, hotbar });
	const ON = { packOn: true, inventoryKey: 'I' };

	it('grants once: treasure null, count 1, the first EMPTY slot, and the "on your hotbar" words', () => {
		const p = fresh(bar(stone, dirt));
		const g = grantSoloTreasure(p, ON);
		expect(g).toEqual({ changed: true, text: TREASURE_TEXT.onBar });
		expect(p.treasure).toBeNull();
		expect(p.inventory).toEqual({ treasure_block: 1 });
		expect(p.hotbar).toEqual(bar(stone, dirt, TREASURE_ID));
	});

	it('does nothing while no pack that uses the treasure is on (the player stays undefined: never granted)', () => {
		const p = fresh(bar(stone));
		expect(grantSoloTreasure(p, { packOn: false, inventoryKey: 'I' })).toEqual({ changed: false, text: null });
		expect(p.treasure).toBeUndefined();
		expect(p.inventory).toEqual({});
		expect(p.hotbar).toEqual(bar(stone));
	});

	it('does nothing a second time: after null, and after a placed cell', () => {
		for (const t of [null, { x: 1, y: 2, z: 3 }]) {
			const p = fresh(bar(stone));
			p.treasure = t;
			expect(grantSoloTreasure(p, ON)).toEqual({ changed: false, text: null });
			expect(p.inventory).toEqual({});
			expect(p.hotbar).toEqual(bar(stone));
			expect(p.treasure).toBe(t);
		}
	});

	it('sets the treasure to null EVEN WHEN the inventory already holds one, and does not give a second', () => {
		const p = fresh(bar(stone, TREASURE_ID), { treasure_block: 1 });
		expect(grantSoloTreasure(p, ON).changed).toBe(true);
		expect(p.treasure).toBeNull();
		expect(p.inventory).toEqual({ treasure_block: 1 });
		expect(p.hotbar).toEqual(bar(stone, TREASURE_ID));
	});

	it('an inventory that holds one but a bar that does not: nothing is moved, the words say bag', () => {
		const p = fresh(bar(stone), { treasure_block: 1 });
		const g = grantSoloTreasure(p, ON);
		expect(p.hotbar).toEqual(bar(stone));
		expect(g.text).toBe(bagText('I'));
	});

	it('a full bar keeps every block (the held one too): the block stays in the inventory and the bag words are built from the live key', () => {
		const p = fresh([...FULL]);
		const g = grantSoloTreasure(p, { packOn: true, inventoryKey: 'B' });
		expect(p.hotbar).toEqual(FULL);
		expect(p.inventory).toEqual({ treasure_block: 1 });
		expect(p.treasure).toBeNull();
		expect(g.text).toBe('Your Treasure Block is in your bag. Open it with B and put it on your bar.');
	});

	it('puts the block on an empty slot even when it is the selected one, and never on a held slot', () => {
		const p = fresh([AIR, stone, dirt, glass, tnt, 6, 7, 8, 9]);
		grantSoloTreasure(p, ON);
		expect(p.hotbar).toEqual([TREASURE_ID, stone, dirt, glass, tnt, 6, 7, 8, 9]);
	});
});

describe('treasure: null survives save → load, and a reload grants nothing', () => {
	const BASE: PlayerSave = { x: 0, y: 60, z: 0, yaw: 0, pitch: 0, hotbar: bar(stone), selected: 0 };

	it('granted, not placed: null is saved, loads as null, and the next load grants no second block', () => {
		const p = new Player([0, 60, 0]);
		p.hotbar = bar(stone);
		const g = grantSoloTreasure(p, { packOn: true, inventoryKey: 'I' });
		expect(g.changed).toBe(true);
		const saved = playerSave(p, 0, 0);
		expect(saved.treasure).toBeNull();
		// The player places it and has none left; a reload must not give another.
		saved.inventory = { treasure_block: 0 };
		const extras = resolvePlayerExtras(JSON.parse(JSON.stringify(saved)) as PlayerSave, false);
		expect(extras.treasure).toBeNull();
		const q = new Player([0, 60, 0]);
		q.inventory = extras.inventory;
		q.hotbar = bar(stone);
		q.treasure = extras.treasure;
		expect(grantSoloTreasure(q, { packOn: true, inventoryKey: 'I' }).changed).toBe(false);
		expect(q.inventory.treasure_block).toBe(0);
		expect(q.hotbar).toEqual(bar(stone));
	});

	it('a world that was never granted loads undefined and is granted at load when a pack is on', () => {
		const extras = resolvePlayerExtras(BASE, false);
		expect(extras.treasure).toBeUndefined();
		const q = new Player([0, 60, 0]);
		q.treasure = extras.treasure;
		q.hotbar = bar(stone);
		expect(grantSoloTreasure(q, { packOn: true, inventoryKey: 'I' }).changed).toBe(true);
	});
});

// ---- the loop ----------------------------------------------------------------------------------------------------

type Harness = ReturnType<typeof makeLoop>;
type Rig = Harness & { st: SoloTreasure; toasts: string[]; enabled: string[]; bindings: Record<Action, string>; changed: () => number; events: string[] };

/**
 * A solo world: chunk (16,16) of air, the player flying at (264.5, 40, 270.5) looking −z (the ray hits (264, 41, 267) first), the loop
 * wired the way main.ts wires it. `bar` is the hotbar; `enabled` the packs on.
 */
function rig(opts: { hotbar?: number[]; enabled?: string[]; treasure?: Player['treasure']; packs?: readonly PackDef[]; inventory?: Record<string, number> } = {}): Rig {
	const h = makeLoop();
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	h.player.hotbar = opts.hotbar ?? bar(TREASURE_ID);
	h.player.selected = 0;
	h.player.inventory = opts.inventory ?? { treasure_block: 1 };
	h.player.treasure = 'treasure' in opts ? opts.treasure : null;
	const toasts: string[] = [], events: string[] = [];
	const enabled = [...(opts.enabled ?? ['with_treasure'])];
	const bindings = { ...DEFAULT_KEYBINDINGS } as Record<Action, string>;
	let changed = 0;
	const st = createSoloTreasure({
		player: h.player,
		enabledPacks: () => enabled,
		packs: opts.packs ?? [withTreasure, without],
		inventoryKey: () => inventoryKeyText(bindings),
		toast: (t) => { toasts.push(t); },
		changed: () => { changed++; },
		loseCells: (cells) => h.loop.loseTreasure(cells),
	});
	h.loop.onTreasure = (ev) => { events.push(ev); st.onEvent(ev); };
	h.loop.onBlockBroken = (ev) => { applyRemoved(h.player, [ev.blockId], false); st.settle(); };
	return Object.assign(h, { st, toasts, enabled, bindings, changed: () => changed, events });
}
const place = (h: Rig, at: VoxelHit, shift = false) => {
	const r = tryPlace({ loop: h.loop, world: h.world, player: h.player, hit: at, shift, mustMine: false, lampColor: '#ffffff' });
	h.st.settle();
	return r;
};
/** Hold the button until the aimed cell (264, 41, 267) is gone (a treasure takes about a second with the hand). */
function mineOut(h: Rig, x = 264, y = 41, z = 267) {
	h.loop.setLeftMouseDown(true);
	for (let i = 0; i < 400 && h.world.getBlock(x, y, z) !== AIR; i++) h.tick(0.05);
	h.loop.setLeftMouseDown(false);
}

describe('kingdomRefuses in solo (spec §8, Place)', () => {
	it('lets 1009 through only when player.treasure is not undefined; any other block is never refused', () => {
		for (const [t, refused] of [[undefined, true], [null, false], [{ x: 1, y: 2, z: 3 }, false]] as const) {
			const h = rig({ treasure: t });
			expect(h.loop.kingdomRefuses(264, 41, 268, TREASURE_ID), String(t)).toBe(refused);
			expect(h.loop.kingdomRefuses(264, 41, 268, stone)).toBe(false);
		}
	});

	it('an undefined treasure keeps the placement refused exactly as before: reason kingdom, nothing written, nothing spent', () => {
		const h = rig({ treasure: undefined });
		h.world.setBlock(264, 41, 267, stone);
		expect(place(h, hit(264, 41, 267, 'pz'))).toEqual({ ok: false, reason: 'kingdom' });
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR);
		expect(h.player.inventory).toEqual({ treasure_block: 1 });
		expect(h.player.treasure).toBeUndefined();
	});
});

describe('place (spec §8, Place)', () => {
	it('saves the position (canonical), spends the block, and says where to go next (no research learned yet)', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, stone);
		expect(place(h, hit(264, 41, 267, 'pz'))).toEqual({ ok: true });
		expect(h.world.getBlock(264, 41, 268)).toBe(TREASURE_ID);
		expect(h.player.treasure).toEqual({ x: 264, y: 41, z: 268 });
		expect(h.player.inventory.treasure_block).toBe(0);
		expect(h.toasts).toEqual(['Your treasure is here. Open I, then Craft, to make shooters.']);
		expect(h.st.treasure()).toEqual({ x: 264, y: 41, z: 268 });
	});

	it('the next step names the LIVE inventory key, says "your bag" when unbound, and is short enough for a toast', () => {
		const a = rig();
		a.bindings.inventory = 'KeyB';
		a.world.setBlock(264, 41, 267, stone);
		place(a, hit(264, 41, 267, 'pz'));
		expect(a.toasts).toEqual(['Your treasure is here. Open B, then Craft, to make shooters.']);
		const b = rig();
		b.bindings.inventory = '';
		b.world.setBlock(264, 41, 267, stone);
		place(b, hit(264, 41, 267, 'pz'));
		expect(b.toasts).toEqual(['Your treasure is here. Open your bag, then Craft, to make shooters.']);
		for (const t of [...a.toasts, ...b.toasts]) expect(t.length).toBeLessThanOrEqual(120);
	});

	it('once he has learned any research, the toast is the short one; with the pack off it is the short one too', () => {
		const learned = rig();
		learned.player.research = new Set(['siege_shooters']);
		learned.world.setBlock(264, 41, 267, stone);
		place(learned, hit(264, 41, 267, 'pz'));
		expect(learned.toasts).toEqual([TREASURE_TEXT.placed]);
		const off = rig({ enabled: [] });
		off.world.setBlock(264, 41, 267, stone);
		place(off, hit(264, 41, 267, 'pz'));
		expect(off.toasts).toEqual([TREASURE_TEXT.placed]);
	});

	it('the position is saved with the player (a placed treasure survives save → load)', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, stone);
		place(h, hit(264, 41, 267, 'pz'));
		const saved = JSON.parse(JSON.stringify(playerSave(h.player, 0, 0))) as PlayerSave;
		expect(resolvePlayerExtras(saved, false).treasure).toEqual({ x: 264, y: 41, z: 268 });
	});

	it('works with the pack OFF (inert): same position, and no pack-only words', () => {
		const h = rig({ enabled: [] });
		h.world.setBlock(264, 41, 267, stone);
		expect(place(h, hit(264, 41, 267, 'pz'))).toEqual({ ok: true });
		expect(h.player.treasure).toEqual({ x: 264, y: 41, z: 268 });
	});

	it('a refused place (the player is in the way) does not set the position', () => {
		const h = rig();
		h.player.position = [264.5, 41, 268.5];
		h.world.setBlock(264, 41, 267, stone);
		expect(place(h, hit(264, 41, 267, 'pz')).ok).toBe(false);
		expect(h.player.treasure).toBeNull();
		expect(h.toasts).toEqual([]);
	});

	it('placing any other block leaves the treasure alone', () => {
		const h = rig({ hotbar: bar(stone), inventory: { treasure_block: 1, stone: 3 }, treasure: { x: 5, y: 6, z: 7 } });
		h.world.setBlock(264, 41, 267, dirt);
		expect(place(h, hit(264, 41, 267, 'pz')).ok).toBe(true);
		expect(h.player.treasure).toEqual({ x: 5, y: 6, z: 7 });
		expect(h.toasts).toEqual([]);
		expect(h.player.hotbar).toEqual(bar(stone)); // settle() with nothing to settle moves nothing
	});
});

describe('a treasure block the player was never granted (a stray one)', () => {
	it('mining it leaves treasure undefined (not "granted"), fires no event and shows no toast; it still comes into the count', () => {
		const h = rig({ treasure: undefined, hotbar: bar(stone), inventory: {} });
		h.world.setBlock(264, 41, 267, TREASURE_ID);
		mineOut(h);
		expect(h.world.getBlock(264, 41, 267)).toBe(AIR);
		expect(h.player.treasure).toBeUndefined();
		expect(h.events).toEqual([]);
		expect(h.toasts).toEqual([]);
	}, 30_000);
});

describe('shift-replace (spec §7.3)', () => {
	it('a shift-place of the treasure onto a block sets the position there', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, dirt);
		expect(place(h, hit(264, 41, 267, 'pz'), true)).toEqual({ ok: true });
		expect(h.world.getBlock(264, 41, 267)).toBe(TREASURE_ID);
		expect(h.player.treasure).toEqual({ x: 264, y: 41, z: 267 });
		expect(h.toasts).toEqual(['Your treasure is here. Open I, then Craft, to make shooters.']);
	});

	it('shift-replacing the treasure with another block clears the position, returns it to the count and the first empty slot', () => {
		const h = rig({ hotbar: bar(stone), treasure: { x: 264, y: 41, z: 267 }, inventory: { stone: 1 } });
		h.world.setBlock(264, 41, 267, TREASURE_ID);
		expect(place(h, hit(264, 41, 267, 'pz'), true)).toEqual({ ok: true });
		expect(h.world.getBlock(264, 41, 267)).toBe(stone);
		expect(h.player.treasure).toBeNull();
		expect(h.player.inventory.treasure_block).toBe(1);
		expect(h.player.hotbar).toEqual(bar(stone, TREASURE_ID));
		expect(h.toasts).toEqual(['Treasure picked up. Put it down to play again.']);
	});
});

describe('mine back (spec §8, Mine back)', () => {
	it('mining the treasure clears the position, gives count 1 and puts it on the first empty slot', () => {
		const h = rig({ hotbar: bar(stone), inventory: { stone: 1 }, treasure: { x: 264, y: 41, z: 267 } });
		h.world.setBlock(264, 41, 267, TREASURE_ID);
		mineOut(h);
		expect(h.world.getBlock(264, 41, 267)).toBe(AIR);
		expect(h.player.treasure).toBeNull();
		expect(h.player.inventory.treasure_block).toBe(1);
		expect(h.player.hotbar).toEqual(bar(stone, TREASURE_ID));
		expect(h.toasts).toEqual(['Treasure picked up. Put it down to play again.']);
	}, 30_000);

	it('a full bar: the block waits in the bag, nothing on the bar is overwritten', () => {
		const h = rig({ hotbar: [...FULL], inventory: {}, treasure: { x: 264, y: 41, z: 267 } });
		h.world.setBlock(264, 41, 267, TREASURE_ID);
		mineOut(h);
		expect(h.player.treasure).toBeNull();
		expect(h.player.inventory.treasure_block).toBe(1);
		expect(h.player.hotbar).toEqual(FULL);
	}, 30_000);

	it('with no pack that uses the treasure on, the words are just "Treasure picked up."', () => {
		for (const enabled of [[], ['without_treasure']]) {
			const h = rig({ enabled, hotbar: bar(stone), inventory: {}, treasure: { x: 264, y: 41, z: 267 } });
			h.world.setBlock(264, 41, 267, TREASURE_ID);
			mineOut(h);
			expect(h.toasts, enabled.join()).toEqual(['Treasure picked up.']);
			expect(h.player.treasure).toBeNull();
		}
	}, 30_000);

	it('a big pickaxe mines it alone: the blocks around it stay (kingdoms R3 holds in solo)', () => {
		const h = rig({ hotbar: bar(stone), inventory: {}, treasure: { x: 264, y: 41, z: 267 } });
		h.player.tools = { owned: [0, 4], equipped: 4 };
		for (let x = 263; x <= 265; x++) for (let y = 40; y <= 42; y++) h.world.setBlock(x, y, 267, glass);
		h.world.setBlock(264, 41, 267, TREASURE_ID);
		mineOut(h);
		expect(h.world.getBlock(264, 41, 267)).toBe(AIR);
		for (const [x, y] of [[263, 40], [265, 42], [264, 40], [264, 42], [263, 41], [265, 41]]) expect(h.world.getBlock(x, y, 267), `${x},${y}`).toBe(glass);
		expect(h.player.treasure).toBeNull();
	}, 30_000);

	it('an area removal and a TNT blast never remove it, and leave the position', () => {
		const h = rig({ treasure: { x: 264, y: 41, z: 267 } });
		h.world.setBlock(264, 41, 267, TREASURE_ID);
		h.world.setBlock(265, 41, 267, stone);
		h.loop.removeBlocks([{ x: 264, y: 41, z: 267 }, { x: 265, y: 41, z: 267 }], { x: 265, y: 41, z: 267 }, 'mine');
		expect(h.world.getBlock(264, 41, 267)).toBe(TREASURE_ID);
		expect(h.world.getBlock(265, 41, 267)).toBe(AIR);
		h.loop.removeBlocks([{ x: 264, y: 41, z: 267 }], { x: 264, y: 41, z: 267 });
		expect(h.world.getBlock(264, 41, 267)).toBe(TREASURE_ID);
		expect(h.player.treasure).toEqual({ x: 264, y: 41, z: 267 });
	});
});

describe('grant through the object (spec §8; the Mods panel calls grant at switch-on)', () => {
	it('grants once: the second call does nothing, toasts once, and marks the save changed once', () => {
		const h = rig({ hotbar: bar(stone), inventory: {}, treasure: undefined });
		expect(h.st.grant()).toBe(true);
		expect(h.toasts).toEqual([TREASURE_TEXT.onBar]);
		expect(h.changed()).toBe(1);
		expect(h.player.hotbar).toEqual(bar(stone, TREASURE_ID));
		expect(h.st.grant()).toBe(false);
		expect(h.toasts).toHaveLength(1);
		expect(h.changed()).toBe(1);
	});

	it('grants at switch-on: nothing while the pack is off, the grant the moment it is on, and once', () => {
		const h = rig({ hotbar: bar(stone), inventory: {}, treasure: undefined, enabled: [] });
		expect(h.st.grant()).toBe(false);
		expect(h.player.treasure).toBeUndefined();
		h.enabled.push('with_treasure');
		expect(h.st.grant()).toBe(true);
		expect(h.player.treasure).toBeNull();
		h.enabled.length = 0; // off and on again: no second block
		h.enabled.push('with_treasure');
		expect(h.st.grant()).toBe(false);
		expect(h.player.inventory.treasure_block).toBe(1);
	});

	it('a pack that does not use the treasure grants nothing', () => {
		const h = rig({ hotbar: bar(stone), inventory: {}, treasure: undefined, enabled: ['without_treasure'] });
		expect(h.st.grant()).toBe(false);
		expect(h.player.treasure).toBeUndefined();
		expect(h.toasts).toEqual([]);
		expect(h.changed()).toBe(0);
	});

	it('the bag message follows a rebound inventory key (read live, at the moment of the grant)', () => {
		const h = rig({ hotbar: [...FULL], inventory: {}, treasure: undefined });
		h.bindings.inventory = 'KeyB';
		expect(h.st.grant()).toBe(true);
		expect(h.toasts).toEqual(['Your Treasure Block is in your bag. Open it with B and put it on your bar.']);
		const d = rig({ hotbar: [...FULL], inventory: {}, treasure: undefined });
		d.st.grant();
		expect(d.toasts).toEqual(['Your Treasure Block is in your bag. Open it with I and put it on your bar.']);
	});

	it('never overwrites the held block when the bar is full', () => {
		const h = rig({ hotbar: [...FULL], inventory: {}, treasure: undefined });
		h.player.selected = 2;
		h.st.grant();
		expect(h.player.hotbar).toEqual(FULL);
		expect(h.player.inventory.treasure_block).toBe(1);
	});
});

describe('the sequence: pack on, place, pack off, mine back, pack on (spec §7.3)', () => {
	it('treasure() follows the world through every step', () => {
		const h = rig({ hotbar: bar(stone), inventory: {}, treasure: undefined, enabled: [] });
		h.enabled.push('with_treasure');
		h.st.grant();
		expect(h.st.treasure()).toBeNull();
		h.player.selected = h.player.hotbar.indexOf(TREASURE_ID);
		h.world.setBlock(264, 41, 267, stone);
		expect(place(h, hit(264, 41, 267, 'pz'))).toEqual({ ok: true });
		expect(h.st.treasure()).toEqual({ x: 264, y: 41, z: 268 });
		h.enabled.length = 0; // the pack goes off: the loop does not care
		expect(h.st.treasure()).toEqual({ x: 264, y: 41, z: 268 });
		h.world.setBlock(264, 41, 267, AIR);
		h.loop.setLeftMouseDown(true);
		for (let i = 0; i < 400 && h.world.getBlock(264, 41, 268) !== AIR; i++) h.tick(0.05);
		h.loop.setLeftMouseDown(false);
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR);
		expect(h.st.treasure()).toBeNull();
		expect(h.toasts.at(-1)).toBe('Treasure picked up.');
		h.enabled.push('with_treasure'); // on again: still null, no second grant
		expect(h.st.grant()).toBe(false);
		expect(h.st.treasure()).toBeNull();
		expect(h.player.inventory.treasure_block).toBe(1);
	}, 30_000);

	it('treasure() is a copy and null for a player that never had one', () => {
		const h = rig({ treasure: { x: 1, y: 2, z: 3 } });
		const t = h.st.treasure()!;
		t.x = 99;
		expect(h.player.treasure).toEqual({ x: 1, y: 2, z: 3 });
		expect(rig({ treasure: undefined }).st.treasure()).toBeNull();
	});
});

describe('loop.loseTreasure (spec §7.2): the only way a mod removes the treasure', () => {
	const T = { x: 264, y: 41, z: 267 };
	function placed(opts: Parameters<typeof rig>[0] = {}) {
		const h = rig({ hotbar: bar(stone), inventory: {}, treasure: T, ...opts });
		h.world.setBlock(T.x, T.y, T.z, TREASURE_ID);
		return h;
	}
	/** n cells inside the loaded chunk (16,16), 256 per layer from y 1 up: never the treasure's cell. */
	const row = (n: number) => Array.from({ length: n }, (_, i) => ({ x: 256 + (i & 15), y: 1 + (i >> 8), z: 256 + ((i >> 4) & 15) }));

	it('writes ONLY the given cells to air; a stone beside them stays; the treasure goes back to the player and the position is null', () => {
		const h = placed();
		h.world.setBlock(263, 41, 267, stone);
		h.world.setBlock(265, 41, 267, stone);
		h.world.setBlock(264, 42, 267, stone);
		const cells = [T, { x: 264, y: 40, z: 267 }];
		h.world.setBlock(264, 40, 267, glass);
		expect(h.st.lose(cells)).toBe(true);
		expect(h.world.getBlock(T.x, T.y, T.z)).toBe(AIR);
		expect(h.world.getBlock(264, 40, 267)).toBe(AIR);
		expect(h.world.getBlock(263, 41, 267)).toBe(stone);
		expect(h.world.getBlock(265, 41, 267)).toBe(stone);
		expect(h.world.getBlock(264, 42, 267)).toBe(stone);
		expect(h.player.treasure).toBeNull();
		expect(h.player.inventory.treasure_block).toBe(1);
		expect(h.player.hotbar).toEqual(bar(TREASURE_ID, stone));   // the SELECTED slot (the hand) gets it back, the held stone moves to the free slot
		expect(h.events).toEqual(['lost']);
		expect(h.toasts).toHaveLength(1);
		expect(h.toasts[0]).toBe('Your treasure fell! It is on your bar. Put it down again.');
		expect(h.changed()).toBe(1);
	});

	it('a full bar with a plain block in the hand: the treasure takes the selected slot, the block stays in the bag count', () => {
		const h = placed({ hotbar: [...FULL], inventory: { stone: 5 } });
		expect(h.st.lose([T])).toBe(true);
		expect(h.player.hotbar).toEqual([TREASURE_ID, ...FULL.slice(1)]);
		expect(h.player.inventory).toMatchObject({ treasure_block: 1, stone: 5 });
		expect(h.toasts[0]).toBe('Your treasure fell! It is on your bar. Put it down again.');
	});

	it('the selected slot is the one that is used, wherever it is; an empty selected slot just takes it', () => {
		const h = placed({ hotbar: bar(stone, dirt, glass) });
		h.player.selected = 1;
		expect(h.st.lose([T])).toBe(true);
		expect(h.player.hotbar).toEqual([stone, TREASURE_ID, glass, dirt, ...Array(5).fill(AIR)]);   // dirt moved to the first free slot
		const e = placed({ hotbar: bar(stone, dirt) });
		e.player.selected = 5;   // an empty slot
		expect(e.st.lose([T])).toBe(true);
		expect(e.player.hotbar).toEqual([stone, dirt, AIR, AIR, AIR, TREASURE_ID, AIR, AIR, AIR]);
	});

	it('a block that is already on the bar is not moved; a free slot lets even a turret in the hand step aside', () => {
		const h = placed({ hotbar: bar(stone, TREASURE_ID) });
		expect(h.st.lose([T])).toBe(true);
		expect(h.player.hotbar).toEqual(bar(stone, TREASURE_ID));
		const SHOOTER = 65000;   // a facing block of the test pack: not a plain block
		const t = placed({ hotbar: bar(SHOOTER) });
		expect(t.st.lose([T])).toBe(true);
		expect(t.player.hotbar).toEqual(bar(TREASURE_ID, SHOOTER));
	});

	it('with a full bar and a pack block in the hand the block waits in the bag and the toast says where, with the live key', () => {
		const SHOOTER = 65000;
		const hotbar = [SHOOTER, ...FULL.slice(1)];
		const h = placed({ hotbar: [...hotbar] });
		h.bindings.inventory = 'KeyB';
		expect(h.st.lose([T])).toBe(true);
		expect(h.player.hotbar).toEqual(hotbar);
		expect(h.player.inventory.treasure_block).toBe(1);
		expect(h.toasts[0]).toBe('Your treasure fell! It is in your bag. Open it with B and put it on your bar.');
	});

	it('the note of lose(cells, note) ends the one toast; the next call without a note has none, and a refused call leaves none behind', () => {
		const h = placed();
		expect(h.st.lose([T], 'Next time it can break blocks near it.')).toBe(true);
		expect(h.toasts).toEqual(['Your treasure fell! It is on your bar. Put it down again. Next time it can break blocks near it.']);
		// A refused call (no treasure placed any more) toasts nothing and must not leave its note for the next one.
		expect(h.st.lose([T], 'stale note')).toBe(false);
		h.world.setBlock(T.x, T.y, T.z, TREASURE_ID);
		h.player.treasure = { ...T };
		h.player.hotbar = bar(stone);
		expect(h.st.lose([T])).toBe(true);
		expect(h.toasts).toHaveLength(2);
		expect(h.toasts[1]).toBe('Your treasure fell! It is on your bar. Put it down again.');
	});

	it('a note of a refused call does not stay behind for a loss that reaches the loop another way', () => {
		const h = placed();
		expect(h.st.lose([{ x: 264, y: 40, z: 267 }], 'stale note')).toBe(false); // the treasure is not among the cells
		expect(h.toasts).toEqual([]);
		expect(h.loop.loseTreasure([T])).toBe(true); // 'lost' fires with no lose() call in progress
		expect(h.toasts).toEqual(['Your treasure fell! It is on your bar. Put it down again.']);
	});

	it('is false and writes nothing when the treasure cell is not among the cells', () => {
		const h = placed();
		h.world.setBlock(264, 40, 267, glass);
		expect(h.st.lose([{ x: 264, y: 40, z: 267 }])).toBe(false);
		expect(h.world.getBlock(264, 40, 267)).toBe(glass);
		expect(h.world.getBlock(T.x, T.y, T.z)).toBe(TREASURE_ID);
		expect(h.player.treasure).toEqual(T);
		expect(h.toasts).toEqual([]);
	});

	it('is false and writes nothing when the treasure\'s own chunk is not loaded (no half write)', () => {
		const h = placed({ treasure: { x: 2, y: 30, z: 2 } });
		h.world.setBlock(264, 40, 267, glass);
		expect(h.st.lose([{ x: 264, y: 40, z: 267 }, { x: 2, y: 30, z: 2 }])).toBe(false);
		expect(h.world.getBlock(264, 40, 267)).toBe(glass);
		expect(h.player.treasure).toEqual({ x: 2, y: 30, z: 2 });
		expect(h.toasts).toEqual([]);
	});

	it('is false for a player with no placed treasure (null, undefined), whatever the cells', () => {
		for (const t of [null, undefined]) {
			const h = rig({ treasure: t });
			h.world.setBlock(T.x, T.y, T.z, stone);
			expect(h.st.lose([T])).toBe(false);
			expect(h.world.getBlock(T.x, T.y, T.z)).toBe(stone);
		}
	});

	it('accepts exactly 4096 cells (a radius-8 TNT is about 2140) and refuses 4097 without writing', () => {
		const big = row(TREASURE_LOSE_MAX - 1);
		const ok = placed();
		for (const c of big) ok.world.setBlock(c.x, c.y, c.z, stone);
		expect(ok.st.lose([...big, T])).toBe(true);
		expect(big.every((c) => ok.world.getBlock(c.x, c.y, c.z) === AIR)).toBe(true); // all 4096, past the 2048 per-tick budget of setCells

		const over = placed();
		const more = row(TREASURE_LOSE_MAX);
		for (const c of more) over.world.setBlock(c.x, c.y, c.z, stone);
		expect(over.st.lose([...more, T])).toBe(false);
		expect(more.every((c) => over.world.getBlock(c.x, c.y, c.z) === stone)).toBe(true);
		expect(over.world.getBlock(T.x, T.y, T.z)).toBe(TREASURE_ID);
		expect(over.player.treasure).toEqual(T);
	});

	it('still refuses what a mod write refuses: bedrock, an unloaded chunk, a malformed cell; the rest is written', () => {
		const h = placed();
		const bedrock = BLOCK_BY_NAME['bedrock'].id;
		h.world.setBlock(264, 30, 267, bedrock);
		const junk = [null, 5, { x: 1.5, y: 2, z: 3 }, { x: 2, y: 30, z: 2 }] as unknown as { x: number; y: number; z: number }[];
		const chunks = [...h.world.allChunks()].length;
		expect(h.st.lose([...junk, { x: 264, y: 30, z: 267 }, T])).toBe(true);
		expect(h.world.getBlock(264, 30, 267)).toBe(bedrock);
		expect([...h.world.allChunks()].length).toBe(chunks); // the unloaded cell generated nothing
		expect(h.world.getBlock(T.x, T.y, T.z)).toBe(AIR);
	});

	it('a second call finds no treasure (false)', () => {
		const h = placed();
		expect(h.st.lose([T])).toBe(true);
		expect(h.st.lose([T])).toBe(false);
		expect(h.toasts).toHaveLength(1);
	});

	it('a mine in progress on the cell is cancelled (no dupe at the end of the mine)', () => {
		const h = placed();
		h.loop.setLeftMouseDown(true);
		for (let i = 0; i < 5; i++) h.tick(0.05);
		expect(h.loop.miningProgress()).toBeGreaterThan(0);
		expect(h.st.lose([T])).toBe(true);
		expect(h.loop.miningProgress()).toBe(0);
		h.loop.setLeftMouseDown(false);
	});

	it('marks the world mutated (the save is dirty)', () => {
		const h = placed();
		let mutated = 0;
		h.loop.onWorldMutated = () => { mutated++; };
		h.st.lose([T]);
		expect(mutated).toBeGreaterThan(0);
	});

	it('no budget side effect: a mod write in the same tick still has its 2048 cells', () => {
		const h = placed();
		const big = row(2200);
		for (const c of big) h.world.setBlock(c.x, c.y, c.z, stone);
		expect(h.st.lose([...big, T])).toBe(true);
		const layers = (y: number) => Array.from({ length: 512 }, (_, k) => ({ x: 256 + (k & 15), y: y + (k >> 8), z: 256 + ((k >> 4) & 15), id: stone }));
		let n = 0;
		for (let k = 0; k < 5; k++) n += h.loop.setCells(layers(50 + 2 * k));
		expect(n).toBe(2048);
	});
});

describe('multiplayer is unchanged (a kingdom store owns the treasure; the solo hooks are off)', () => {
	function mp() {
		const h = rig({ treasure: null });
		const store = new KingdomStore(64);
		store.reset([], 'me');
		h.loop.kingdoms = store;
		return h;
	}

	it('placing and mining the treasure under a store never touches player.treasure, never fires the hook, never toasts', () => {
		const h = mp();
		h.world.setBlock(264, 41, 267, stone);
		expect(place(h, hit(264, 41, 267, 'pz'))).toEqual({ ok: true }); // the store allows it (no overlap, none owned)
		expect(h.world.getBlock(264, 41, 268)).toBe(TREASURE_ID);
		expect(h.player.treasure).toBeNull();
		h.player.treasure = { x: 9, y: 9, z: 9 }; // a stale value must survive too
		mineOut(h, 264, 41, 268);
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR);
		expect(h.player.treasure).toEqual({ x: 9, y: 9, z: 9 });
		expect(h.events).toEqual([]);
		expect(h.toasts).toEqual([]);
	}, 30_000);

	it('a treasure with player.treasure undefined is decided by the store, not by the solo rule', () => {
		const h = rig({ treasure: undefined });
		const store = new KingdomStore(64);
		store.reset([], 'me');
		h.loop.kingdoms = store;
		expect(h.loop.kingdomRefuses(264, 41, 268, TREASURE_ID)).toBe(false);
	});

	it('loseTreasure is false under a store (a mod cannot touch a kingdom treasure)', () => {
		const h = mp();
		h.player.treasure = { x: 264, y: 41, z: 267 };
		h.world.setBlock(264, 41, 267, TREASURE_ID);
		expect(h.st.lose([{ x: 264, y: 41, z: 267 }])).toBe(false);
		expect(h.world.getBlock(264, 41, 267)).toBe(TREASURE_ID);
	});
});
