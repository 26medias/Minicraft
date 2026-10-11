// Spec C section 7 (C38): the in-memory ModLink. One edit path: a write inside withKind('mod') reaches `frames.edits` once, through flushEdits.
import { describe, it, expect } from 'vitest';
import { World } from '../engine/world/world';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { createLoopback } from './loopback';

const STONE = BLOCK_BY_NAME['stone'].id, DIRT = BLOCK_BY_NAME['dirt'].id;
const flatWorld = () => {
	const world = new World(1);
	world.ensureChunk(16, 16);
	return world;
};

describe('createLoopback: the edit path', () => {
	it('a write inside withKind(mod) shows in frames.edits after one flushEdits, and never twice', () => {
		const world = flatWorld();
		const { link, server } = createLoopback(world);
		world.withKind('mod', () => world.setBlock(264, 22, 264, STONE));
		expect(server.frames.edits).toEqual([]);                 // nothing before the flush
		link.flushEdits();
		expect(server.frames.edits).toEqual([[[264, 22, 264, STONE, 0, 0]]]);
		link.flushEdits();                                        // a second flush sends nothing
		expect(server.frames.edits).toHaveLength(1);
		world.withKind('mod', () => world.setBlock(264, 22, 264, DIRT));
		link.flushEdits();
		expect(server.frames.edits).toEqual([[[264, 22, 264, STONE, 0, 0]], [[264, 22, 264, DIRT, 0, 0]]]);
	});

	it('a batch holds at most 2,000 ops: 4,500 cells go out as 2,000 + 2,000 + 500, each cell once', () => {
		const world = flatWorld();
		const { link, server } = createLoopback(world);
		world.withKind('mod', () => {
			for (let i = 0; i < 4500; i++) world.setBlock(256 + (i % 16), 20 + Math.floor(i / 256), 256 + Math.floor((i % 256) / 16), STONE);
		});
		link.flushEdits();
		expect(server.frames.edits.map((b) => b.length)).toEqual([2000, 2000, 500]);
		const cells = new Set(server.frames.edits.flat().map((o) => `${o[0]},${o[1]},${o[2]}`));
		expect(cells.size).toBe(4500);
	});

	it('without a world, edits stay empty and flushEdits does nothing', () => {
		const { link, server } = createLoopback();
		link.flushEdits();
		expect(server.frames.edits).toEqual([]);
	});

	it('the link has no raw edit(ops) verb: the only way to an edit frame is the world', () => {
		const { link } = createLoopback(flatWorld());
		expect(Object.keys(link).sort()).toEqual(['flushEdits', 'lose', 'mod', 'set']);
	});
});

describe('createLoopback: mod, set and lose frames', () => {
	it('mod frames keep their order, and `to` is left out when absent', () => {
		const { link, server } = createLoopback();
		link.mod(1, [['mc']]);
		link.mod(2, [['hl', 'wave', 'Wave 1', null, false]], 3);
		expect(server.frames.mods).toEqual([{ n: 1, ev: [['mc']] }, { n: 2, to: 3, ev: [['hl', 'wave', 'Wave 1', null, false]] }]);
		expect(server.frames.mods[0]).not.toHaveProperty('to');
	});

	it('set frames are kept in order', () => {
		const { link, server } = createLoopback();
		link.set('noah', 'director', { v: 1 });
		link.set('', 'ammo', 5);
		expect(server.frames.sets).toEqual([{ scope: 'noah', key: 'director', value: { v: 1 } }, { scope: '', key: 'ammo', value: 5 }]);
	});

	it('lose keeps the callback until ackNext, answers the oldest first, and a second ack with none open throws', () => {
		const { link, server } = createLoopback();
		const got: string[] = [];
		link.lose('noah', [[1, 2, 3]], 'It fell.', (r) => got.push(`a:${r.ok}`));
		link.lose('ben', [[4, 5, 6]], undefined, (r) => got.push(`b:${r.ok}:${r.err ?? ''}`));
		expect(server.frames.loses).toEqual([{ owner: 'noah', cells: [[1, 2, 3]], note: 'It fell.' }, { owner: 'ben', cells: [[4, 5, 6]] }]);
		expect(server.frames.loses[1]).not.toHaveProperty('note');
		expect(got).toEqual([]);
		server.ackNext({ ok: true });
		expect(got).toEqual(['a:true']);
		server.ackNext({ ok: false, err: 'rate' });
		expect(got).toEqual(['a:true', 'b:false:rate']);
		expect(() => server.ackNext({ ok: true })).toThrow(/no mod-lose/);
	});
});
