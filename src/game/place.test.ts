import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { makeLoop } from './test-loop';
import { tryPlace, applyRemoved } from './place';
import { AIR, BLOCK_BY_NAME, LAVA, WATER } from '../data/blocks.data';
import { emptyStats } from './stats';
import { LightRegistry } from '../engine/render/light-registry';
import { TNT_PRIME_FUSE } from './tnt';
import type { VoxelHit } from '../engine/input/raycast';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const stone = id('stone'), dirt = id('dirt'), cobble = id('cobblestone'), lamp = id('lamp'), coal = id('coal_ore'), tnt = id('tnt');
const sand = id('sand'), planks = id('oak_planks'), glass = id('glass'), oak = id('oak_log');

/** Player inside the cleared chunk (16,16), off block boundaries, flying so it stays put; yaw 0 looks −z. */
function fixture(opts: { lights?: LightRegistry } = {}) {
	const h = makeLoop({ lights: opts.lights ?? null });
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	h.world.setBlock(264, 38, 268, dirt); // the block we build on
	return h;
}
/** Top face of the dirt: a plain place writes (264, 39, 268); a replace overwrites the dirt. */
const base: VoxelHit = { x: 264, y: 38, z: 268, face: 'py', distance: 3 };

describe('tryPlace (spec §2, §3)', () => {
	it('must-mine: refuses place and replace at count 0; mining one makes it placeable; placing takes the count back to 0 (catches a refusal that only guards the plain place)', () => {
		const { loop, world, player, tick } = fixture();
		player.hotbar = [stone, cobble, dirt, sand, AIR, planks, glass, lamp, oak];
		player.selected = 0;
		const place = (shift: boolean) => tryPlace({ loop, world, player, hit: base, shift, mustMine: true, lampColor: '#ffffff' });

		expect(place(false)).toEqual({ ok: false, reason: 'no-count' });
		expect(world.getBlock(264, 39, 268)).toBe(AIR);
		expect(place(true)).toEqual({ ok: false, reason: 'no-count' });
		expect(world.getBlock(264, 38, 268)).toBe(dirt);

		loop.onBlockBroken = (ev) => { applyRemoved(player, [ev.blockId], true); };
		world.setBlock(264, 41, 267, stone); // under the crosshair
		loop.setLeftMouseDown(true);
		for (let i = 0; i < 60 && world.getBlock(264, 41, 267) !== AIR; i++) tick(0.05);
		loop.setLeftMouseDown(false);
		expect(world.getBlock(264, 41, 267)).toBe(AIR);
		expect(player.inventory).toEqual({ stone: 1 });

		expect(place(false)).toEqual({ ok: true });
		expect(world.getBlock(264, 39, 268)).toBe(stone);
		expect(player.inventory).toEqual({ stone: 0 });
	}, 30_000);

	it('free placements never touch counts: stone in an unlimited world, cobblestone in a must-mine world (catches an unconditional −1 writing zero keys)', () => {
		const { loop, world, player } = fixture();
		player.hotbar = [stone, cobble, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: false, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(player.inventory).toEqual({});
		player.selected = 1;
		const up: VoxelHit = { x: 264, y: 39, z: 268, face: 'py', distance: 3 };
		expect(tryPlace({ loop, world, player, hit: up, shift: false, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(world.getBlock(264, 40, 268)).toBe(cobble);
		expect(player.inventory).toEqual({});
	});

	it('replace: −1 placed under the rule, +1 replaced always (catches a replace path that skips the counts)', () => {
		const { loop, world, player } = fixture();
		player.hotbar = [stone, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		player.inventory = { stone: 1 };
		expect(tryPlace({ loop, world, player, hit: base, shift: true, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(world.getBlock(264, 38, 268)).toBe(stone);
		expect(player.inventory).toEqual({ stone: 0, dirt: 1 });
	});

	it('a refused world write changes no count (catches −1 applied before the write is known to succeed)', () => {
		const { loop, world, player } = fixture();
		player.hotbar = [stone, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		player.inventory = { stone: 2 };
		world.setBlock(264, 39, 268, glass); // target cell occupied
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: false, reason: 'blocked' });
		expect(player.inventory).toEqual({ stone: 2 });
	});

	it('keeps the old handler\'s side effects: lamp colour registered, onWorldMutated fired once (catches the extraction dropping lights.add or markDirty)', () => {
		const lights = new LightRegistry(new THREE.Scene());
		const { loop, world, player } = fixture({ lights });
		let mutations = 0;
		loop.onWorldMutated = () => { mutations++; };
		player.hotbar = [lamp, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: false, lampColor: '#ff8800' })).toEqual({ ok: true });
		expect(world.getBlock(264, 39, 268)).toBe(lamp);
		expect(lights.getColor(264, 39, 268)).toBe('#ff8800');
		expect(mutations).toBe(1);
	});
});

describe('applyRemoved through a TNT blast (spec §3 auto-hotbar)', () => {
	it('a blast taking coal 0 → 5 counts 5 and puts coal on the first empty slot; the TNT itself is not counted (catches a trigger keyed to === 1)', () => {
		const { loop, world, player } = fixture();
		player.hotbar = [stone, cobble, dirt, sand, AIR, planks, glass, lamp, oak];
		player.selected = 0;
		loop.onBlocksRemoved = (removed) => { applyRemoved(player, removed.map((r) => r.blockId), true); };
		world.setBlock(264, 41, 262, tnt);
		for (const [x, y, z] of [[265, 41, 262], [263, 41, 262], [264, 42, 262], [264, 40, 262], [264, 41, 261]]) world.setBlock(x, y, z, coal);
		expect(loop.ignite({ x: 264, y: 41, z: 262, face: 'py', distance: 1 }, 0)).toBe(true);
		loop.simulate(TNT_PRIME_FUSE + 0.1);
		expect(world.getBlock(265, 41, 262)).toBe(AIR);
		expect(player.inventory.coal_ore).toBe(5);
		expect(player.inventory.tnt).toBeUndefined();
		expect(player.hotbar[4]).toBe(coal);
	});
});
describe('crafted-only blocks with their real ids (spec §3, §6)', () => {
	it('Big TNT at 0 is refused even in an unlimited world; with 1 it places and spends it; plain TNT stays free', () => {
		// Catches a crafted-only rule that only exists in must-mine worlds (Big TNT would be free), and
		// an unconditional count check that also refused or spent plain TNT in an unlimited world.
		const { loop, world, player } = fixture();
		const big = id('big_tnt');
		player.hotbar = [big, tnt, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		player.inventory = {};
		const place = (hit: VoxelHit) => tryPlace({ loop, world, player, hit, shift: false, mustMine: false, lampColor: '#ffffff' });

		expect(place(base)).toEqual({ ok: false, reason: 'no-count' });
		expect(world.getBlock(264, 39, 268)).toBe(AIR);

		player.inventory = { big_tnt: 1 };
		expect(place(base)).toEqual({ ok: true });
		expect(world.getBlock(264, 39, 268)).toBe(big);
		expect(player.inventory).toEqual({ big_tnt: 0 });

		player.selected = 1;
		const onBig: VoxelHit = { x: 264, y: 39, z: 268, face: 'py', distance: 3 };
		expect(place(onBig)).toEqual({ ok: true });
		expect(world.getBlock(264, 40, 268)).toBe(tnt);
		expect(player.inventory).toEqual({ big_tnt: 0 });
	});
});

describe('the R2 counters in applyRemoved and tryPlace (earn plan 6, Task 2)', () => {
	const bar = [stone, cobble, dirt, sand, AIR, planks, glass, lamp, oak];
	/** A bare player shape: applyRemoved reads only these fields. */
	const bare = (stats?: ReturnType<typeof emptyStats>) => ({ inventory: {}, hotbar: [...bar], selected: 0, ...(stats ? { stats } : {}) });

	it('applyRemoved counts the named, non-air, non-liquid ids in stats.mined', () => {
		// Catches (Review Focus 2): a counter that counts air or a liquid.
		const p = bare(emptyStats());
		applyRemoved(p, [stone, stone, AIR, WATER, LAVA, oak], true);
		expect(p.stats!.mined).toBe(3);
		expect(p.stats!.placed).toBe(0);
	});
	it('a removed liquid alone counts 0', () => {
		const p = bare(emptyStats());
		applyRemoved(p, [WATER, LAVA], true);
		expect(p.stats!.mined).toBe(0);
	});
	it('it counts even when the hotbar does not change (the function returns early then)', () => {
		// Catches (gate 2): the bump placed after autoHotbar, which returns early when the bar is the same.
		const p = bare(emptyStats());
		expect(applyRemoved(p, [stone, dirt], false)).toBe(false); // an unlimited world never moves the bar
		expect(p.stats!.mined).toBe(2);
	});
	it('with no stats it changes nothing and adds no stats key (Review Focus 7)', () => {
		// Catches: a world that is not an R2 world saving a stats key.
		const p = bare();
		applyRemoved(p, [stone, stone], true);
		expect('stats' in p).toBe(false);
		const { player } = fixture();
		applyRemoved(player, [stone], true);
		expect(player.stats).toBeUndefined();
	});
	it('stats are a new object each time (the sticker step compares references)', () => {
		const p = bare(emptyStats());
		const before = p.stats;
		applyRemoved(p, [stone], true);
		expect(p.stats).not.toBe(before);
	});

	it('a plain place bumps placed by 1 and not mined', () => {
		const { loop, world, player } = fixture();
		player.stats = emptyStats();
		player.hotbar = [stone, ...Array(8).fill(AIR)];
		player.selected = 0;
		player.inventory = { stone: 3 };
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(player.stats).toMatchObject({ placed: 1, mined: 0, crafted: 0 });
	});
	it('a free block placed in an unlimited world still counts as placed', () => {
		// Catches: counting in onPlaced, which ignores free blocks.
		const { loop, world, player } = fixture();
		player.stats = emptyStats();
		player.hotbar = [stone, ...Array(8).fill(AIR)];
		player.selected = 0;
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: false, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(player.stats!.placed).toBe(1);
	});
	it('a shift-replace counts 0 for placed and for mined (Review Focus 2)', () => {
		// Catches: a replace counted as a place, or the replaced block counted as mined.
		const { loop, world, player } = fixture();
		player.stats = emptyStats();
		player.hotbar = [stone, ...Array(8).fill(AIR)];
		player.selected = 0;
		player.inventory = { stone: 1 };
		expect(tryPlace({ loop, world, player, hit: base, shift: true, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(world.getBlock(264, 38, 268)).toBe(stone); // the dirt was replaced
		expect(player.stats).toMatchObject({ placed: 0, mined: 0 });
	});
	it('a refused place (no count, or the cell is taken) counts 0', () => {
		const { loop, world, player } = fixture();
		player.stats = emptyStats();
		player.hotbar = [stone, ...Array(8).fill(AIR)];
		player.selected = 0;
		player.inventory = { stone: 0 };
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: false, reason: 'no-count' });
		player.inventory = { stone: 2 };
		world.setBlock(264, 39, 268, glass);
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: false, reason: 'blocked' });
		expect(player.stats!.placed).toBe(0);
	});
	it('with no stats a place adds no stats key (Review Focus 7)', () => {
		const { loop, world, player } = fixture();
		player.hotbar = [stone, ...Array(8).fill(AIR)];
		player.selected = 0;
		player.inventory = { stone: 3 };
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(player.stats).toBeUndefined();
	});
});
