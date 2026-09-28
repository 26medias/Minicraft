import { describe, it, expect } from 'vitest';
import { Chunk } from './chunk';
import { meshChunk, tuftHash, TUFT_CHANCE_256, type ChunkMesh, type UvFn } from './mesher';
import { BLOCK_BY_NAME } from '../../data/blocks.data';

const grass = BLOCK_BY_NAME['grass_block'].id;
const dirt = BLOCK_BY_NAME['dirt'].id;
const stone = BLOCK_BY_NAME['stone'].id;
const water = BLOCK_BY_NAME['water'].id;

const TUFT_UV: [number, number, number, number] = [0.5, 0.5, 0.75, 0.75];
const withTuft: UvFn = Object.assign(() => [0, 0, 1, 1] as [number, number, number, number], { tuft: TUFT_UV });
const noTuft: UvFn = () => [0, 0, 1, 1];

/** A 16×16 floor of `id` at y = 10, in chunk (cx, cz). */
function floor(id: number, cx = 3, cz = 5): Chunk {
	const c = new Chunk(cx, cz);
	for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) c.set(x, 10, z, id);
	return c;
}

/** Tuft top vertices (normal.y = 2), 8 per tuft: 2 planes × 2 sides × 2 tips. */
function tuftTips(m: ChunkMesh): number[] {
	const out: number[] = [];
	for (let v = 0; v < m.normals.length / 3; v++) if (m.normals[v * 3 + 1] === 2) out.push(v);
	return out;
}

describe('grass tufts', () => {
	it('about 3 grass tops in 10 get one, from the hash of the world cell', () => {
		const c = floor(grass);
		const m = meshChunk(c, {}, withTuft).opaque;
		let expected = 0;
		for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) if ((tuftHash(3 * 16 + x, 10, 5 * 16 + z) & 0xff) < TUFT_CHANCE_256) expected++;
		expect(tuftTips(m).length).toBe(expected * 8);
		expect(expected).toBeGreaterThan(256 * 0.2);
		expect(expected).toBeLessThan(256 * 0.4);
	});

	it('the same cells get the same tufts on every mesh', () => {
		const a = meshChunk(floor(grass), {}, withTuft).opaque;
		const b = meshChunk(floor(grass), {}, withTuft).opaque;
		expect(Array.from(b.positions)).toEqual(Array.from(a.positions));
	});

	it('a different chunk gets a different pattern', () => {
		const a = meshChunk(floor(grass, 3, 5), {}, withTuft).opaque;
		const b = meshChunk(floor(grass, 4, 5), {}, withTuft).opaque;
		const xz = (m: ChunkMesh) => tuftTips(m).map((v) => `${Math.floor(m.positions[v * 3])},${Math.floor(m.positions[v * 3 + 2])}`).join(' ');
		expect(xz(b)).not.toBe(xz(a));
	});

	it('a block on top removes the tuft; water on top too', () => {
		const c = floor(grass);
		const before = tuftTips(meshChunk(c, {}, withTuft).opaque).length;
		const tufted: Array<[number, number]> = [];
		for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) if ((tuftHash(3 * 16 + x, 10, 5 * 16 + z) & 0xff) < TUFT_CHANCE_256) tufted.push([x, z]);
		c.set(tufted[0][0], 11, tufted[0][1], stone);
		c.set(tufted[1][0], 11, tufted[1][1], water);
		expect(tuftTips(meshChunk(c, {}, withTuft).opaque).length).toBe(before - 16);
	});

	it('only on grass, and only when the atlas has the sprite', () => {
		expect(tuftTips(meshChunk(floor(dirt), {}, withTuft).opaque)).toHaveLength(0);
		expect(tuftTips(meshChunk(floor(grass), {}, noTuft).opaque)).toHaveLength(0);
	});

	it('stands on its grass top, inside the cell, 0.5 to 0.85 tall, with the sprite UVs', () => {
		const m = meshChunk(floor(grass), {}, withTuft).opaque;
		const tips = tuftTips(m);
		expect(tips.length).toBeGreaterThan(0);
		for (const v of tips) {
			const y = m.positions[v * 3 + 1];
			expect(y).toBeGreaterThanOrEqual(11.5);
			expect(y).toBeLessThanOrEqual(11.85 + 1e-6);
			const x = m.positions[v * 3], z = m.positions[v * 3 + 2];
			expect(x).toBeGreaterThan(-0.1);
			expect(x).toBeLessThan(16.1);
			expect(z).toBeGreaterThan(-0.1);
			expect(z).toBeLessThan(16.1);
			expect(m.uvs[v * 2 + 1]).toBe(TUFT_UV[3]);
			expect([TUFT_UV[0], TUFT_UV[2]]).toContain(m.uvs[v * 2]);
		}
	});
});
