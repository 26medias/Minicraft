// Mod system S5.5 (spec §7.3): the tracked index. Root project (the test pack is compiled in): rows probe_shooter (facing,
// ids 65000-65007) and probe_mine (empty-only, 65008-65009).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTrackedIndex, type TrackedCell } from './tracked';
import { EditQueue, EDIT_QUEUE_MAX, feedFromWorld, type QueueItem } from './edit-queue';
import { World } from '../engine/world/world';
import { Chunk } from '../engine/world/chunk';
import { applySave } from '../game/apply-save';
import { makeLoop } from '../game/test-loop';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import type { WorldSave } from '../persistence/adapter';

const shooter = BLOCK_BY_NAME['probe_shooter'].id, mine = BLOCK_BY_NAME['probe_mine'].id;
const stone = BLOCK_BY_NAME['stone'].id, tnt = BLOCK_BY_NAME['tnt'].id;
const ROWS = ['probe_shooter'];
const cellsOf = (idx: { tracked(): Iterable<TrackedCell> }) => [...idx.tracked()].map((c) => `${c.x},${c.y},${c.z}:${c.id}`).sort();
const tracked = (q: QueueItem[]) => q.filter((e) => e.kind === 'tracked');

function flat(): World {
	const w = new World(1);
	const c = w.ensureChunk(2, 2);
	c.blocks.fill(AIR);
	c.liquidFrontier.clear();
	return w;
}
afterEach(() => vi.restoreAllMocks());

describe('the facing and empty-only rows come from BlockDef.variantOf', () => {
	it('knows the shooter\'s 8 ids and not the mine\'s, and the other way round', () => {
		const w = flat(), q = new EditQueue();
		const idx = createTrackedIndex(w, q, ROWS);
		for (let i = 0; i < 8; i++) w.withKind('place', () => w.setBlock(32 + i, 5, 32, shooter + i));
		w.withKind('place', () => w.setBlock(32, 6, 32, mine));
		expect(idx.size).toBe(8);
		const both = createTrackedIndex(w, q, ['probe_shooter', 'probe_mine']);
		expect(both.size).toBe(9);
		expect(cellsOf(both)).toContain(`32,6,32:${mine}`);
	});
});

describe('updates from the funnel', () => {
	it('a place is added: listed at once, and delivered through the queue with the row', () => {
		const w = flat(), q = new EditQueue();
		const idx = createTrackedIndex(w, q, ROWS);
		w.withKind('place', () => w.setBlock(40, 5, 40, shooter));
		expect(cellsOf(idx)).toEqual([`40,5,40:${shooter}`]);
		expect(q.drain()).toEqual([{ kind: 'tracked', row: 'probe_shooter', x: 40, y: 5, z: 40, id: shooter, added: true }]);
	});

	it('a mine is removed, with the id it had', () => {
		const w = flat(), q = new EditQueue();
		w.setBlock(40, 5, 40, shooter + 2);
		const idx = createTrackedIndex(w, q, ROWS);
		w.withKind('mine', () => w.setBlock(40, 5, 40, AIR));
		expect(cellsOf(idx)).toEqual([]);
		expect(q.drain()).toEqual([{ kind: 'tracked', row: 'probe_shooter', x: 40, y: 5, z: 40, id: shooter + 2, added: false }]);
	});

	it('a rotate is not an add or a remove: same position, new id, nothing queued', () => {
		const w = flat(), q = new EditQueue();
		w.setBlock(40, 5, 40, shooter);
		const idx = createTrackedIndex(w, q, ROWS);
		w.withKind('rotate', () => w.setBlock(40, 5, 40, shooter + 1));
		w.withKind('replace', () => w.setBlock(40, 5, 40, shooter + 5)); // another variant of the same row: still not an add
		expect(cellsOf(idx)).toEqual([`40,5,40:${shooter + 5}`]);
		expect(idx.size).toBe(1);
		expect(q.drain()).toEqual([]);
	});

	it('a change of row at one cell is a remove then an add', () => {
		const w = flat(), q = new EditQueue();
		w.setBlock(40, 5, 40, shooter);
		const idx = createTrackedIndex(w, q, ['probe_shooter', 'probe_mine']);
		w.withKind('replace', () => w.setBlock(40, 5, 40, mine));
		expect(cellsOf(idx)).toEqual([`40,5,40:${mine}`]);
		expect(q.drain()).toEqual([
			{ kind: 'tracked', row: 'probe_shooter', x: 40, y: 5, z: 40, id: shooter, added: false },
			{ kind: 'tracked', row: 'probe_mine', x: 40, y: 5, z: 40, id: mine, added: true },
		]);
	});

	it('other blocks are ignored', () => {
		const w = flat(), q = new EditQueue();
		const idx = createTrackedIndex(w, q, ROWS);
		w.withKind('place', () => { w.setBlock(40, 5, 40, stone); w.setBlock(41, 5, 40, mine); });
		expect(idx.size).toBe(0);
		expect(q.size).toBe(0);
	});

	it('a TNT blast that destroys a defence is a removed (GameLoop level)', () => {
		const h = makeLoop();
		const q = new EditQueue();
		h.world.setBlock(262, 40, 260, shooter + 1);
		const idx = createTrackedIndex(h.world, q, ROWS);
		expect(idx.size).toBe(1);
		h.world.setBlock(260, 40, 260, tnt);
		expect(h.loop.ignite({ x: 260, y: 40, z: 260, face: 'py', distance: 0 }, 0)).toBe(true);
		h.loop.simulate(3);
		expect(h.world.getBlock(262, 40, 260)).toBe(AIR);
		expect(idx.size).toBe(0);
		expect(tracked(q.drain())).toEqual([{ kind: 'tracked', row: 'probe_shooter', x: 262, y: 40, z: 260, id: shooter + 1, added: false }]);
	});

	it('mining a defence and placing one by the loop are seen (GameLoop level)', () => {
		const h = makeLoop();
		const q = new EditQueue();
		const idx = createTrackedIndex(h.world, q, ROWS);
		h.world.setBlock(262, 35, 262, stone);
		expect(h.loop.placeBlock({ x: 262, y: 35, z: 262, face: 'py', distance: 0 }, shooter, '#ffffff')).toBe(true);
		expect(cellsOf(idx)).toEqual([`262,36,262:${shooter}`]);
		expect(h.loop.replaceBlock({ x: 262, y: 36, z: 262, face: 'py', distance: 0 }, stone, '#ffffff')).toBe(true);
		expect(idx.size).toBe(0);
		expect(tracked(q.drain()).map((e) => e.kind === 'tracked' && e.added)).toEqual([true, false]);
	});

	it('a mod write (setCell) is seen too', () => {
		const h = makeLoop();
		const q = new EditQueue();
		const idx = createTrackedIndex(h.world, q, ROWS);
		expect(h.loop.setCell(264, 40, 264, shooter)).toBe(true);
		expect(idx.size).toBe(1);
		expect(h.loop.setCell(264, 40, 264, AIR)).toBe(true);
		expect(idx.size).toBe(0);
	});

	it('is not capped by the queue: 5000 defences are listed, the queue holds 4096 and one overflow', () => {
		const w = World.create(3);
		const c = w.ensureChunk(2, 2);
		c.blocks.fill(AIR);
		const q = new EditQueue();
		const idx = createTrackedIndex(w, q, ROWS);
		w.withKind('blast', () => {
			for (let i = 0; i < 5000; i++) w.setBlock(32 + (i & 15), 1 + (i >> 8), 32 + ((i >> 4) & 15), shooter);
		});
		expect(idx.size).toBe(5000);
		const out = q.drain();
		expect(out).toHaveLength(EDIT_QUEUE_MAX + 1);
		expect(out[EDIT_QUEUE_MAX]).toEqual({ kind: 'overflow' });
	});

	it('shares one queue with the block edits (feedFromWorld): the edit comes first, then the tracked item', () => {
		const w = flat(), q = new EditQueue();
		feedFromWorld(w, q);
		createTrackedIndex(w, q, ROWS);
		w.withKind('place', () => w.setBlock(40, 5, 40, shooter));
		expect(q.drain().map((e) => e.kind)).toEqual(['place', 'tracked']);
	});
});

describe('built from the modified chunks (a reloaded world lists its defences)', () => {
	function saveOf(w: World): WorldSave {
		return {
			version: 2, height: 64, genVersion: 1, id: '11111111-1111-4111-8111-111111111111', seed: 1, name: 'w', createdAt: 0, updatedAt: 0,
			player: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hotbar: [], selected: 0 },
			chunks: w.modifiedChunks().map((c) => ({ cx: c.cx, cz: c.cz, blocks: c.blocks.slice() })),
		};
	}
	function withDefences(): World {
		const w = new World(1);
		w.setBlock(100, 20, 100, shooter);
		w.setBlock(101, 20, 100, shooter + 6);
		w.setBlock(300, 20, 40, shooter + 3);
		w.setBlock(300, 21, 40, mine);
		w.setBlock(15, 3, 15, shooter); // corner of chunk (0,0)
		return w;
	}

	it('an index created after applySave lists them all, in every chunk', () => {
		const saved = saveOf(withDefences());
		const w = new World(1);
		applySave(w, saved);
		const idx = createTrackedIndex(w, new EditQueue(), ROWS);
		expect(cellsOf(idx)).toEqual([`100,20,100:${shooter}`, `101,20,100:${shooter + 6}`, `15,3,15:${shooter}`, `300,20,40:${shooter + 3}`].sort());
	});

	it('creating it emits no event: the mod reads tracked() at init', () => {
		const w = new World(1);
		applySave(w, saveOf(withDefences()));
		const q = new EditQueue();
		createTrackedIndex(w, q, ROWS);
		expect(q.size).toBe(0);
	});

	it('an index created before applySave is rebuilt by the applySave hook', () => {
		const saved = saveOf(withDefences());
		const w = new World(1);
		const idx = createTrackedIndex(w, new EditQueue(), ROWS);
		expect(idx.size).toBe(0);
		applySave(w, saved, () => idx.rebuild());
		expect(idx.size).toBe(4);
	});

	it('rebuild replaces the set: a stale entry goes, a new block appears', () => {
		const w = withDefences();
		const idx = createTrackedIndex(w, new EditQueue(), ROWS);
		w.getChunk(6, 6)!.blocks.fill(AIR); // 100,20,100 and 101,20,100 vanish without a funnel event (a save swapped in)
		w.getChunk(18, 2)!.set(12, 5, 12, shooter);
		idx.rebuild();
		expect(cellsOf(idx)).toEqual([`15,3,15:${shooter}`, `300,20,40:${shooter + 3}`, `300,5,44:${shooter}`].sort());
	});

	it('a chunk holding an unknown id (65500) is scanned without trouble', () => {
		const w = new World(1);
		w.setBlock(100, 20, 100, shooter);
		w.getChunk(6, 6)!.set(1, 2, 3, 65500);
		expect(cellsOf(createTrackedIndex(w, new EditQueue(), ROWS))).toEqual([`100,20,100:${shooter}`]);
	});

	it('scans only modified chunks (generated terrain holds no defence)', () => {
		const w = new World(1);
		const gen = w.ensureChunk(1, 1);
		expect(gen.modified).toBe(false);
		gen.blocks[0] = shooter; // would be found by a full scan
		expect(createTrackedIndex(w, new EditQueue(), ROWS).size).toBe(0);
	});
});

describe('no row, no cost', () => {
	const GETS = 7; // markLiquidFrontier's reads around one write
	function gets(f: () => void): number {
		const spy = vi.spyOn(Chunk.prototype, 'get');
		f();
		const n = spy.mock.calls.length;
		spy.mockRestore();
		return n;
	}

	it('with no rows nothing is built and no listener is registered', () => {
		const w = flat();
		w.setBlock(40, 5, 40, shooter);
		const idx = createTrackedIndex(w, new EditQueue(), []);
		expect(idx.active).toBe(false);
		expect(idx.size).toBe(0);
		expect([...idx.tracked()]).toEqual([]);
		expect(gets(() => w.withKind('place', () => w.setBlock(41, 5, 40, shooter)))).toBe(GETS);
	});

	it('with rows a listener is registered (the funnel reads the old id once)', () => {
		const w = flat();
		const idx = createTrackedIndex(w, new EditQueue(), ROWS);
		expect(idx.active).toBe(true);
		expect(gets(() => w.withKind('place', () => w.setBlock(41, 5, 40, shooter)))).toBe(GETS + 1);
	});

	it('setRows([]) drops the listener and the set; setRows(rows) builds again from the modified chunks', () => {
		const w = flat();
		w.setBlock(40, 5, 40, shooter);
		const idx = createTrackedIndex(w, new EditQueue(), ROWS);
		expect(idx.size).toBe(1);
		idx.setRows([]);
		expect(idx.active).toBe(false);
		expect(idx.size).toBe(0);
		expect(gets(() => w.withKind('place', () => w.setBlock(41, 5, 40, shooter)))).toBe(GETS);
		idx.setRows(ROWS);
		expect(idx.active).toBe(true);
		expect(cellsOf(idx)).toEqual([`40,5,40:${shooter}`, `41,5,40:${shooter}`]);
	});

	it('setRows with a second row adds its cells; a repeated setRows registers one listener, not two', () => {
		const w = flat();
		w.setBlock(40, 5, 40, shooter);
		w.setBlock(42, 5, 40, mine);
		const q = new EditQueue();
		const idx = createTrackedIndex(w, q, ROWS);
		idx.setRows(['probe_shooter', 'probe_mine']);
		idx.setRows(['probe_shooter', 'probe_mine']);
		expect(idx.size).toBe(2);
		w.withKind('place', () => w.setBlock(44, 5, 40, mine));
		expect(q.drain()).toHaveLength(1); // not duplicated by a second listener
	});

	it('dispose unregisters and clears', () => {
		const w = flat();
		const q = new EditQueue();
		const idx = createTrackedIndex(w, q, ROWS);
		idx.dispose();
		w.withKind('place', () => w.setBlock(40, 5, 40, shooter));
		expect(idx.active).toBe(false);
		expect(idx.size).toBe(0);
		expect(q.size).toBe(0);
	});

	it('an unknown row name is ignored, not thrown', () => {
		const w = flat();
		expect(() => createTrackedIndex(w, new EditQueue(), ['no_such_block'])).not.toThrow();
		expect(createTrackedIndex(w, new EditQueue(), ['no_such_block']).active).toBe(false);
	});
});

describe('tracked(rows)', () => {
	it('can be limited to some rows (a pack sees only its own)', () => {
		const w = flat();
		w.setBlock(40, 5, 40, shooter);
		w.setBlock(42, 5, 40, mine);
		const idx = createTrackedIndex(w, new EditQueue(), ['probe_shooter', 'probe_mine']);
		expect(idx.size).toBe(2);
		expect([...idx.tracked(['probe_mine'])].map((c) => c.id)).toEqual([mine]);
		expect([...idx.tracked([])]).toEqual([]);
	});

	it('gives read-only cells: a mod cannot change the index through them', () => {
		const w = flat();
		w.setBlock(40, 5, 40, shooter);
		const idx = createTrackedIndex(w, new EditQueue(), ROWS);
		const [c] = [...idx.tracked()];
		expect(() => { (c as { x: number }).x = 1; }).toThrow();
		expect(cellsOf(idx)).toEqual([`40,5,40:${shooter}`]);
	});

	it('on a wrap world the listed position is canonical', () => {
		const w = World.create(5);
		const idx = createTrackedIndex(w, new EditQueue(), ROWS);
		w.withKind('place', () => w.setBlock(-2, 250, 130, shooter));
		const [c] = [...idx.tracked()];
		expect(c.x).toBe(w.canonX(-2));
	});
});
