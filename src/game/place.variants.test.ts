import { describe, it, expect } from 'vitest';
import { makeLoop } from './test-loop';
import { tryPlace } from './place';
import { AIR, BLOCK_BY_NAME, BLOCKS, faceTexture, type Face } from '../data/blocks.data';
import { meshChunk } from '../engine/world/mesher';
import type { VoxelHit } from '../engine/input/raycast';

// Mod system spec §4 "Place": a base id with variants places the variant the player's yaw picks; the count is spent on the base name.
const id = (n: string) => BLOCK_BY_NAME[n].id;
const SHOOTER = 65000, MINE = 65008, INGREDIENT = 65010;
const stone = id('stone'), dirt = id('dirt');
const HALF = Math.PI / 2;
/** yaw → the face the player looks toward: 0 looks −z (nz), −π/2 +x (px), π +z (pz), π/2 −x (nx). */
const YAWS: Array<[string, number, 0 | 1 | 2 | 3, 'nz' | 'px' | 'pz' | 'nx']> = [
	['north', 0, 0, 'nz'], ['east', -HALF, 1, 'px'], ['south', Math.PI, 2, 'pz'], ['west', HALF, 3, 'nx'],
];

function fixture() {
	const h = makeLoop();
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	h.world.setBlock(264, 38, 268, dirt); // the block we build on
	return h;
}
const base: VoxelHit = { x: 264, y: 38, z: 268, face: 'py', distance: 3 };
type Fx = ReturnType<typeof fixture>;
const place = (h: Fx, over: { shift?: boolean; mustMine?: boolean; yaw?: number; hit?: VoxelHit } = {}) =>
	tryPlace({ loop: h.loop, world: h.world, player: h.player, hit: over.hit ?? base, shift: over.shift ?? false, mustMine: over.mustMine ?? false, lampColor: '#ffffff', yaw: over.yaw });
const hold = (h: Fx, blockId: number, inv: Record<string, number> = {}) => {
	h.player.hotbar = [blockId, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
	h.player.selected = 0;
	h.player.inventory = inv;
};

describe('tryPlace with a yaw (spec §4)', () => {
	for (const [label, yaw, facing] of YAWS) {
		it(`a player looking ${label} places the base facing ${facing}, and the count is spent on the base name`, () => {
			// Catches a yaw table off by a quarter turn, a base id placed regardless of the yaw, and a count taken from the variant's key.
			const h = fixture();
			hold(h, SHOOTER, { probe_shooter: 2 });
			expect(place(h, { yaw })).toEqual({ ok: true });
			expect(h.world.getBlock(264, 39, 268)).toBe(SHOOTER + facing);
			expect(h.player.inventory).toEqual({ probe_shooter: 1 });
			expect(h.player.hotbar[0]).toBe(SHOOTER); // the bar still holds the item
		});
	}

	it('with no yaw it places north, the base id (a caller that does not pass the camera is unchanged)', () => {
		const h = fixture();
		hold(h, SHOOTER, { probe_shooter: 1 });
		expect(place(h)).toEqual({ ok: true });
		expect(h.world.getBlock(264, 39, 268)).toBe(SHOOTER);
	});

	it('shift-replace follows the same rule: the aimed block becomes the facing variant, the replaced block is refunded', () => {
		for (const [label, yaw, facing] of YAWS) {
			const h = fixture();
			hold(h, SHOOTER, { probe_shooter: 1 });
			expect(place(h, { shift: true, yaw }), label).toEqual({ ok: true });
			expect(h.world.getBlock(264, 38, 268), label).toBe(SHOOTER + facing);
			expect(h.player.inventory, label).toEqual({ probe_shooter: 0, dirt: 1 });
		}
	});

	it('replacing a placed variant refunds the BASE item (the old block is a variant id)', () => {
		const h = fixture();
		h.world.setBlock(264, 38, 268, SHOOTER + 6);
		hold(h, stone, {});
		expect(place(h, { shift: true, yaw: 0 })).toEqual({ ok: true });
		expect(h.player.inventory).toEqual({ probe_shooter: 1 });
	});

	it('a facing block at count 0 is refused whatever the yaw, and nothing is written', () => {
		for (const [, yaw] of YAWS) {
			const h = fixture();
			hold(h, SHOOTER, { probe_shooter: 0 });
			expect(place(h, { yaw })).toEqual({ ok: false, reason: 'no-count' });
			expect(h.world.getBlock(264, 39, 268)).toBe(AIR);
		}
	});

	it('an empty-only block places its full id whatever the yaw; a core block and a plain pack block are unchanged by the yaw', () => {
		for (const [, yaw] of YAWS) {
			const h = fixture();
			hold(h, MINE, { probe_mine: 4 });
			expect(place(h, { yaw })).toEqual({ ok: true });
			expect(h.world.getBlock(264, 39, 268)).toBe(MINE);
			const g = fixture();
			hold(g, stone);
			expect(place(g, { yaw })).toEqual({ ok: true });
			expect(g.world.getBlock(264, 39, 268)).toBe(stone);
		}
	});

	it('an itemOnly block is refused (blocked), nothing is written and nothing is spent', () => {
		// Catches a mob drop that can be built with: it is an item for recipes only.
		for (const shift of [false, true]) {
			const h = fixture();
			hold(h, INGREDIENT, { probe_ingredient: 5 });
			expect(place(h, { shift, yaw: 0 })).toEqual({ ok: false, reason: 'blocked' });
			expect(h.world.getBlock(264, 39, 268)).toBe(AIR);
			expect(h.world.getBlock(264, 38, 268)).toBe(dirt);
			expect(h.player.inventory).toEqual({ probe_ingredient: 5 });
		}
	});
});

describe('which face carries the front tile (the real mesher, spec §4)', () => {
	/** The tile name on the face whose normal points `dir`, read from the mesh of the chunk the block was placed in. */
	function frontFace(h: Fx, placedId: number): Record<'px' | 'nx' | 'pz' | 'nz', string> {
		const names: string[] = [];
		const uvFor = (blockId: number, face: Face): [number, number, number, number] => {
			const n = faceTexture(blockId, face) ?? '';
			if (!names.includes(n)) names.push(n);
			const u = names.indexOf(n) / 100;
			return [u, 0, u + 0.005, 1];
		};
		const chunk = h.world.ensureChunk(16, 16);
		const mesh = meshChunk(chunk, {}, uvFor).opaque;
		const lx = 264 - 256, ly = 39, lz = 268 - 256;
		const out: Record<string, string> = {};
		for (let q = 0; q < mesh.positions.length / 12; q++) {
			const v = q * 4;
			const px = mesh.positions[v * 3], py = mesh.positions[v * 3 + 1], pz = mesh.positions[v * 3 + 2];
			if (px < lx - 1 || px > lx + 1 || py < ly - 1 || py > ly + 1 || pz < lz - 1 || pz > lz + 1) continue;
			const nx = mesh.normals[v * 3], nz = mesh.normals[v * 3 + 2];
			const face = nx > 0 ? 'px' : nx < 0 ? 'nx' : nz > 0 ? 'pz' : nz < 0 ? 'nz' : 'vertical';
			// Only the quads of the placed block: its plane is on the block's own cell boundary.
			const onBlock = face === 'px' ? px === lx + 1 : face === 'nx' ? px === lx : face === 'pz' ? pz === lz + 1 : face === 'nz' ? pz === lz : false;
			if (!onBlock) continue;
			out[face] = names[Math.round(mesh.uvs[v * 2] * 100)];
		}
		expect(h.world.getBlock(264, 39, 268)).toBe(placedId);
		return out as Record<'px' | 'nx' | 'pz' | 'nz', string>;
	}

	for (const [label, yaw, facing, face] of YAWS) {
		it(`a block placed looking ${label} has its front tile on ${face} and the side tile on the other three`, () => {
			// Catches a front on the wrong side: the shooter would face the player or sideways. Read from the mesh, not from the data row.
			const h = fixture();
			hold(h, SHOOTER, { probe_shooter: 1 });
			expect(place(h, { yaw })).toEqual({ ok: true });
			const tiles = frontFace(h, SHOOTER + facing);
			for (const f of ['px', 'nx', 'pz', 'nz'] as const) expect(tiles[f], `${label} ${f}`).toBe(f === face ? 'probe_shooter_front' : 'probe_shooter_side');
		});
	}

	it('the four placed ids are four different ids, and BLOCKS knows all of them', () => {
		const seen = new Set<number>();
		for (const [, yaw] of YAWS) {
			const h = fixture();
			hold(h, SHOOTER, { probe_shooter: 1 });
			place(h, { yaw });
			const placed = h.world.getBlock(264, 39, 268);
			expect(BLOCKS[placed]).toBeDefined();
			seen.add(placed);
		}
		expect(seen.size).toBe(4);
	});
});
