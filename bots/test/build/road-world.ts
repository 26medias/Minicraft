// Test helpers for the road builder: a world with a height function, facts from plain functions, and an op applier.
import { FakeWorld, id } from '../fake-port.js';
import type { Op } from '../../src/build/engine/ops.js';

/** A world whose ground height (grass over stone) and water surface (null: dry) are functions of the column; writes go to an overlay. */
export class HeightWorld extends FakeWorld {
	private readonly cells = new Map<string, number>();
	constructor(private readonly ground: (x: number, z: number) => number, private readonly water: (x: number, z: number) => number | null = () => null) {
		super();
	}
	override getBlock(x: number, y: number, z: number): number {
		return this.cells.get(`${x},${y},${z}`) ?? this.generatedBlock(x, y, z);
	}
	override generatedBlock(x: number, y: number, z: number): number {
		if (x < 0 || z < 0 || x >= 512 || z >= 512 || y < 0 || y >= 256) return 0;
		const g = this.ground(x, z);
		if (y > g) {
			const w = this.water(x, z);
			return w !== null && y <= w ? id('water') : 0;
		}
		return y === g ? id('grass_block') : id('stone');
	}
	override set(x: number, y: number, z: number, b: number | string): void {
		this.cells.set(`${x},${y},${z}`, typeof b === 'string' ? id(b) : b);
	}
}

/** What the engine does with an op list on a world: a clear empties a cell, a place fills an empty cell only. */
export function applyOps(world: HeightWorld, ops: readonly Op[]): void {
	for (const o of ops) {
		if (o.b === null) world.set(o.x, o.y, o.z, 0);
		else if (world.getBlock(o.x, o.y, o.z) === 0) world.set(o.x, o.y, o.z, o.b);
	}
}
