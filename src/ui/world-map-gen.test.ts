import { describe, expect, it } from 'vitest';
import { Chunk } from '../engine/world/chunk';
import { generateChunk, NEWEST_GEN_VERSION, worldProfile } from '../engine/world/generation';
import { AIR } from '../data/blocks.data';
import { buildColumns } from './minimap-model';
import { drawOrder, generatedColumns } from './world-map-gen';

describe('world-map-gen', () => {
	it('gives the same columns as the game generating that chunk', () => {
		const { height } = worldProfile(NEWEST_GEN_VERSION);
		const g = generatedColumns(4242, NEWEST_GEN_VERSION, height, 7, 9);
		const c = new Chunk(7, 9, height);
		generateChunk(c, 4242, NEWEST_GEN_VERSION);
		const e = buildColumns(c);
		expect(Array.from(g.top)).toEqual(Array.from(e.top));
		expect(Array.from(g.topY)).toEqual(Array.from(e.topY));
		expect(Array.from(g.floor)).toEqual(Array.from(e.floor));
		expect(g.top.some((id) => id !== AIR)).toBe(true);
	});

	it('draws every chunk once, nearest to the player first', () => {
		const o = drawOrder(100, 300);
		expect(o).toHaveLength(1024);
		expect(new Set(o.map(([x, z]) => `${x},${z}`)).size).toBe(1024);
		expect(o[0]).toEqual([6, 18]);
	});
});
