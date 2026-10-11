// Spec C section 7.1, C20 (C2a.3): the node feed owns the tracked table and tags the kind of each edit.
import { describe, it, expect, beforeEach } from 'vitest';
import { EditQueue, type QueueItem } from '../../../src/mods/edit-queue';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import type { Op } from '../../../src/net/protocol';
import { ChunkWindows } from '../src/chunk-window';
import { createNodeFeed } from '../src/node-feed';
import { createTrackedIndex } from '../../../src/mods/tracked';
import { FakeWS } from './fixtures';
import { joinedSession } from './node-port.helpers';

beforeEach(() => { FakeWS.all.length = 0; });

const T = BLOCK_BY_NAME['berry_turret'].id;       // 1108: facing 0, full. 1109 faces east; 1112 is the empty one.
const AIR = 0;
const FULL_EAST = T + 1, EMPTY = T + 4;
const ten = (): Op[] => Array.from({ length: 10 }, (_, i) => [256 + i, 70, 260, T, 0, 0] as Op);

async function rig(cells: Op[] = ten(), opts: { cap?: number; attach?: boolean } = {}) {
	const { mc, ws, session } = await joinedSession(cells);
	const windows = new ChunkWindows(session.world, { budgetMs: 1e9 });
	windows.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
	windows.pump(0);                                              // the window around (256, 256) is built bare, from the overlay
	const feed = createNodeFeed(session, windows, { ownAuthor: 0 });
	const queue = new EditQueue(opts.cap);
	if (opts.attach !== false) {
		feed.binding.attach(queue);
		feed.binding.setRows(['berry_turret']);
	}
	let seq = 0;
	const remote = (by: number, ...ops: Op[]) => ws.recv({ t: 'edit', seq: ++seq, by, ops });
	const tracked = () => [...feed.binding.tracked(['berry_turret'])];
	return { mc, ws, session, windows, feed, queue, remote, tracked };
}

describe('createNodeFeed: the tracked table', () => {
	it('lists the defences of the snapshot (10 of 10) and queues nothing; a tracked index built from the same world sees 0', async () => {
		const { queue, tracked, session } = await rig();
		expect(tracked()).toHaveLength(10);
		expect(queue.drain()).toEqual([]);
		expect(tracked().map((c) => c.id)).toEqual(Array(10).fill(T));
		// The reason for the own table: a bare chunk built from the overlay is not "modified", so the world's index cannot see it.
		const idx = createTrackedIndex(session.world, new EditQueue(), ['berry_turret']);
		expect([...idx.tracked()]).toHaveLength(0);
	});

	it('lists a defence whose chunk is not built (the table does not depend on the windows)', async () => {
		const { tracked } = await rig([[10, 70, 10, T, 0, 0], [400, 70, 400, T, 0, 0]]);
		expect(tracked().map((c) => [c.x, c.z]).sort()).toEqual([[10, 10], [400, 400]]);
	});

	it('only the asked rows are listed, and an unknown row name is ignored', async () => {
		const { feed } = await rig();
		expect([...feed.binding.tracked(['pop_mine'])]).toEqual([]);
		feed.binding.setRows(['berry_turret', 'no_such_row', 'berry_turret']);
		expect([...feed.binding.tracked(['berry_turret'])]).toHaveLength(10);
	});

	it('setRows with other rows rescans the overlay; setRows([]) empties the table', async () => {
		const { feed, queue } = await rig([...ten(), [300, 70, 300, BLOCK_BY_NAME['pop_mine'].id, 0, 0]]);
		expect([...feed.binding.tracked(['pop_mine'])]).toEqual([]);
		feed.binding.setRows(['berry_turret', 'pop_mine']);
		expect([...feed.binding.tracked(['pop_mine'])]).toHaveLength(1);
		feed.binding.setRows([]);
		expect([...feed.binding.tracked(['berry_turret'])]).toEqual([]);
		expect(queue.drain()).toEqual([]);
	});

	it('a row includes its variants: the full and the empty id of a turret are both tracked', async () => {
		const { tracked } = await rig([[256, 70, 260, T, 0, 0], [257, 70, 260, EMPTY, 0, 0], [258, 70, 260, FULL_EAST, 0, 0]]);
		expect(tracked().map((c) => c.id).sort()).toEqual([T, FULL_EAST, EMPTY].sort());
	});
});

describe('createNodeFeed: edits of other authors', () => {
	it('infers the kind: a facing change is rotate, full to empty is replace, air to a defence is place (and tracked), a defence to air is mine (and untracked)', async () => {
		const { queue, remote, tracked } = await rig();
		remote(3, [256, 70, 260, FULL_EAST, 0, 0]);
		expect(queue.drain()).toEqual([{ x: 256, y: 70, z: 260, oldId: T, newId: FULL_EAST, kind: 'rotate' }]);
		expect(tracked()).toHaveLength(10);
		expect(tracked().find((c) => c.x === 256)?.id).toBe(FULL_EAST);

		remote(3, [257, 70, 260, EMPTY, 0, 0]);
		expect(queue.drain()).toEqual([{ x: 257, y: 70, z: 260, oldId: T, newId: EMPTY, kind: 'replace' }]);
		expect(tracked()).toHaveLength(10);

		remote(3, [270, 70, 261, T, 0, 0]);
		expect(queue.drain()).toEqual([
			{ x: 270, y: 70, z: 261, oldId: AIR, newId: T, kind: 'place' },
			{ kind: 'tracked', row: 'berry_turret', x: 270, y: 70, z: 261, id: T, added: true },
		]);
		expect(tracked()).toHaveLength(11);

		remote(3, [258, 70, 260, AIR, 0, 0]);
		expect(queue.drain()).toEqual([
			{ x: 258, y: 70, z: 260, oldId: T, newId: AIR, kind: 'mine' },
			{ kind: 'tracked', row: 'berry_turret', x: 258, y: 70, z: 260, id: T, added: false },
		]);
		expect(tracked()).toHaveLength(10);
	});

	it('a block that is not a tracked row inside a window is queued as an edit and changes no table', async () => {
		const { queue, remote, tracked } = await rig();
		remote(3, [260, 80, 260, BLOCK_BY_NAME['stone'].id, 0, 0]);
		expect(queue.drain()).toEqual([{ x: 260, y: 80, z: 260, oldId: AIR, newId: BLOCK_BY_NAME['stone'].id, kind: 'place' }]);
		expect(tracked()).toHaveLength(10);
	});

	it('5,000 ops far from every window queue nothing, but a tracked row far away is still tracked and queued', async () => {
		const { queue, remote, tracked } = await rig();
		const STONE = BLOCK_BY_NAME['stone'].id;
		const far: Op[] = Array.from({ length: 5000 }, (_, i) => [400 + (i % 100), 100 + Math.floor(i / 2500), 400 + Math.floor(i / 100) % 25, STONE, 0, 0]);
		remote(3, ...far);
		expect(queue.size).toBe(0);
		remote(3, [450, 70, 450, T, 0, 0]);
		expect(tracked()).toHaveLength(11);
		expect(queue.drain().map((i) => i.kind)).toEqual(['place', 'tracked']);
		remote(3, [450, 70, 450, AIR, 0, 0]);                       // the chunk is not built: the old id comes from the table
		expect(queue.drain()).toEqual([
			{ x: 450, y: 70, z: 450, oldId: T, newId: AIR, kind: 'mine' },
			{ kind: 'tracked', row: 'berry_turret', x: 450, y: 70, z: 450, id: T, added: false },
		]);
		expect(tracked()).toHaveLength(10);
	});

	it('an op in a chunk that is not built has an unknown old id: dropped unless it adds a tracked row', async () => {
		const { queue, remote, windows } = await rig();
		windows.setAnchors(new Map([['noah', { x: 256, z: 256 }], ['ben', { x: 100, z: 100 }]]));   // ben's window is not built yet
		expect(windows.covers(100, 100)).toBe(true);
		remote(3, [100, 70, 100, BLOCK_BY_NAME['stone'].id, 0, 0]);
		expect(queue.size).toBe(0);
		remote(3, [101, 70, 100, T, 0, 0]);
		expect(queue.drain().map((i) => i.kind)).toEqual(['place', 'tracked']);
	});

	it('works across the east-west seam: a window that crosses it covers the cells on both sides', async () => {
		const { ws, session } = await joinedSession([]);
		const windows = new ChunkWindows(session.world, { budgetMs: 1e9 });
		windows.setAnchors(new Map([['noah', { x: 505, z: 256 }]]));
		windows.pump(0);
		const feed = createNodeFeed(session, windows, { ownAuthor: 0 });
		const queue = new EditQueue();
		feed.binding.attach(queue);
		feed.binding.setRows(['berry_turret']);
		ws.recv({ t: 'edit', seq: 1, by: 3, ops: [[2, 200, 256, BLOCK_BY_NAME['stone'].id, 0, 0], [509, 200, 256, T, 0, 0]] });
		expect(queue.drain().map((i) => (i.kind === 'tracked' ? 'tracked' : `${(i as { x: number }).x}`))).toEqual(['2', '509', 'tracked']);
		expect([...feed.binding.tracked(['berry_turret'])].map((c) => c.x)).toEqual([509]);
	});
});

describe('createNodeFeed: the host\'s own writes', () => {
	it('a write inside withKind(mod) is queued as kind mod, and the ammo swap (full to empty) is not a replace', async () => {
		const { queue, session, tracked } = await rig();
		session.world.withKind('mod', () => session.world.setBlock(259, 70, 260, EMPTY));
		expect(queue.drain()).toEqual([{ x: 259, y: 70, z: 260, oldId: T, newId: EMPTY, kind: 'mod' }]);
		expect(tracked().find((c) => c.x === 259)?.id).toBe(EMPTY);
	});

	it('a labelled write that is not `mod` keeps its label (a test, or an engine write, labels its own)', async () => {
		const { queue, session } = await rig();
		session.world.withKind('blast', () => session.world.setBlock(260, 200, 260, BLOCK_BY_NAME['stone'].id));
		expect(queue.drain()).toEqual([{ x: 260, y: 200, z: 260, oldId: AIR, newId: BLOCK_BY_NAME['stone'].id, kind: 'blast' }]);
	});

	it('a server-made edit (by 0, no cid: the lost treasure) is queued as kind mod', async () => {
		const { queue, remote } = await rig();
		remote(0, [259, 70, 260, AIR, 0, 0]);
		expect(queue.drain()).toEqual([
			{ x: 259, y: 70, z: 260, oldId: T, newId: AIR, kind: 'mod' },
			{ kind: 'tracked', row: 'berry_turret', x: 259, y: 70, z: 260, id: T, added: false },
		]);
	});

	it('the echo of the host\'s own write adds nothing', async () => {
		const { mc, queue, session, ws, tracked } = await rig();
		session.world.withKind('mod', () => session.world.setBlock(259, 70, 260, EMPTY));
		expect(queue.drain()).toHaveLength(1);
		mc.flushEdits();
		const cid = (ws.sent.find((m) => m.t === 'edit') as { cid: number }).cid;
		ws.recv({ t: 'edit', seq: 5, by: 0, cid, ops: [[259, 70, 260, EMPTY, 0, 0]] });
		expect(queue.size).toBe(0);
		expect(tracked()).toHaveLength(10);
	});
});

describe('createNodeFeed: lifecycle and cost', () => {
	it('registers no listener until attach, and none after detach', async () => {
		const { session, windows } = await joinedSession([]).then((r) => ({ session: r.session, windows: new ChunkWindows(r.session.world) }));
		let added = 0;
		const real = session.world.addEditListener.bind(session.world);
		session.world.addEditListener = (fn) => { added++; return real(fn); };
		const feed = createNodeFeed(session, windows, { ownAuthor: 0 });
		expect(added).toBe(0);
		let on = 0;
		const realOn = session.on.bind(session);
		(session as { on: typeof session.on }).on = (ev, cb) => { on++; return realOn(ev, cb); };
		feed.binding.attach(new EditQueue());
		expect(added).toBe(1);
		expect(on).toBe(1);
	});

	it('after detach nothing is queued and the table is empty', async () => {
		const { feed, queue, remote, session } = await rig();
		feed.binding.detach();
		remote(3, [270, 70, 261, T, 0, 0]);
		session.world.withKind('mod', () => session.world.setBlock(259, 70, 260, EMPTY));
		expect(queue.size).toBe(0);
		expect([...feed.binding.tracked(['berry_turret'])]).toEqual([]);
	});

	it('a full queue is cut and the next drain ends with one overflow', async () => {
		const { queue, remote } = await rig(ten(), { cap: 2 });
		remote(3, [260, 80, 260, BLOCK_BY_NAME['stone'].id, 0, 0], [261, 80, 260, BLOCK_BY_NAME['stone'].id, 0, 0], [262, 80, 260, BLOCK_BY_NAME['stone'].id, 0, 0]);
		const items: QueueItem[] = queue.drain();
		expect(items.map((i) => i.kind)).toEqual(['place', 'place', 'overflow']);
	});

	it('an edit before attach queues nothing, and the next setRows scan sees it through the overlay', async () => {
		const { feed, queue, remote } = await rig(ten(), { attach: false });
		remote(3, [270, 70, 261, T, 0, 0]);
		feed.binding.attach(queue);
		feed.binding.setRows(['berry_turret']);
		expect(queue.size).toBe(0);
		expect([...feed.binding.tracked(['berry_turret'])]).toHaveLength(11);
	});
});
