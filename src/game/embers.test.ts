import { describe, it, expect } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { EMBER_SAMPLE_S, EmberSpawner, lavaSurface, type BlockPeek } from './embers';

const lava = BLOCK_BY_NAME['lava'].id;
const stone = BLOCK_BY_NAME['stone'].id;
const water = BLOCK_BY_NAME['water'].id;

/** A world from a map of "x,y,z" → id; air elsewhere. */
function peekOf(cells: Record<string, number>): BlockPeek {
	return (x, y, z) => cells[`${x},${y},${z}`] ?? 0;
}

describe('lavaSurface', () => {
	it('finds the top of a lava column open to the air', () => {
		expect(lavaSurface(peekOf({ '0,5,0': lava, '0,4,0': lava, '0,3,0': stone }), 0, 0, 20, 0)).toBe(5);
	});
	it('ignores lava under a roof, and water', () => {
		expect(lavaSurface(peekOf({ '0,5,0': lava, '0,6,0': stone }), 0, 0, 20, 0)).toBeNull();
		expect(lavaSurface(peekOf({ '0,5,0': water }), 0, 0, 20, 0)).toBeNull();
	});
	it('only scans its range', () => {
		expect(lavaSurface(peekOf({ '0,30,0': lava }), 0, 0, 20, 0)).toBeNull();
	});
});

describe('EmberSpawner', () => {
	it('sparks above an open lava pool, never over plain ground', () => {
		const pool: Record<string, number> = {};
		for (let x = -20; x <= 20; x++) for (let z = -20; z <= 20; z++) pool[`${x},10,${z}`] = lava;
		const spawns: number[][] = [];
		const s = new EmberSpawner();
		for (let i = 0; i < 50; i++) s.tick(EMBER_SAMPLE_S, peekOf(pool), [0.5, 12.6, 0.5], (x, y, z) => spawns.push([x, y, z]));
		expect(spawns.length).toBeGreaterThan(50);
		for (const [, y] of spawns) expect(y).toBe(11);

		const none: number[][] = [];
		const ground: Record<string, number> = {};
		for (const k of Object.keys(pool)) ground[k] = stone;
		for (let i = 0; i < 50; i++) s.tick(EMBER_SAMPLE_S, peekOf(ground), [0.5, 12.6, 0.5], (x, y, z) => none.push([x, y, z]));
		expect(none).toHaveLength(0);
	});
	it('does nothing until a sample period has passed', () => {
		const spawns: number[][] = [];
		const s = new EmberSpawner();
		s.tick(EMBER_SAMPLE_S / 2, peekOf({ '0,10,0': lava }), [0.5, 12, 0.5], (x, y, z) => spawns.push([x, y, z]), () => 0.5);
		expect(spawns).toHaveLength(0);
	});
});
