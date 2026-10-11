// Spec C section 7.1 (C2a.4): the third ApiPort. Writes keep the GameLoop.setCell refusals and go through the one edit path (C38).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodePort, NODE_MOD_WRITE_CALL_MAX, NODE_MOD_WRITE_TICK_MAX, NODE_TREASURE_LOSE_MAX, PUFF_COLOUR, PUFF_DEFAULT_N } from '../src/node-port';
import { MOD_WRITE_CALL_MAX, MOD_WRITE_TICK_MAX, TREASURE_LOSE_MAX } from '../../../src/game/loop';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { kingdomBox } from '../../../src/net/kingdom-box';
import { decodeEvents } from '../../../src/net/mod-wire';
import { packByName } from '../../../src/mods/registry';
import { makePortDeps } from './node-port.helpers';

const STONE = BLOCK_BY_NAME['stone'].id, WATER = BLOCK_BY_NAME['water'].id, BEDROCK = BLOCK_BY_NAME['bedrock'].id, TREASURE = BLOCK_BY_NAME['treasure_block'].id;
const AIR = 0;

const rig = (over = {}) => {
	const r = makePortDeps(over);
	const port = new NodePort(r.deps);
	port.beginTick();
	return { ...r, port };
};
const evs = (frames: { ev: unknown[] }[]) => decodeEvents(frames.flatMap((f) => f.ev));

describe('NodePort: the constants are copies of the game loop\'s', () => {
	it('MOD_WRITE_CALL_MAX, MOD_WRITE_TICK_MAX and TREASURE_LOSE_MAX equal src/game/loop.ts', () => {
		expect(NODE_MOD_WRITE_CALL_MAX).toBe(MOD_WRITE_CALL_MAX);
		expect(NODE_MOD_WRITE_TICK_MAX).toBe(MOD_WRITE_TICK_MAX);
		expect(NODE_TREASURE_LOSE_MAX).toBe(TREASURE_LOSE_MAX);
	});

	it('the puff defaults equal the renderer\'s (src/engine/render/particles.ts)', () => {
		const src = readFileSync(join(__dirname, '../../../src/engine/render/particles.ts'), 'utf8');
		expect(Number(/const PUFF_COLOUR = (0x[0-9a-f]+)/.exec(src)?.[1])).toBe(PUFF_COLOUR);
		expect(Number(/const PUFF_DEFAULT_N = (\d+)/.exec(src)?.[1])).toBe(PUFF_DEFAULT_N);
	});
});

describe('NodePort: write refusals (the same as GameLoop.setCell)', () => {
	const at = { x: 100, y: 70, z: 100 };
	it('writes a loaded air cell and says true; the same id again is true and writes nothing', () => {
		const { port, world } = rig();
		expect(port.setCell(at.x, at.y, at.z, STONE)).toBe(true);
		expect(world.getChunk(6, 6)!.get(4, at.y, 4)).toBe(STONE);
		expect(port.setCell(at.x, at.y, at.z, STONE)).toBe(true);
	});

	const refusals: Array<[string, (p: NodePort) => boolean]> = [
		['an unloaded chunk', (p) => p.setCell(300, 70, 300, STONE)],
		['below the world', (p) => p.setCell(at.x, -1, at.z, STONE)],
		['above the world', (p) => p.setCell(at.x, 256, at.z, STONE)],
		['z outside the world', (p) => p.setCell(at.x, at.y, -1, STONE)],
		['onto bedrock (old id)', (p) => p.setCell(at.x, 0, at.z, AIR)],
		['bedrock placed (new id)', (p) => p.setCell(at.x, at.y, at.z, BEDROCK)],
		['the treasure placed', (p) => p.setCell(at.x, at.y, at.z, TREASURE)],
		['an unknown id', (p) => p.setCell(at.x, at.y, at.z, 65500)],
		['a fraction id', (p) => p.setCell(at.x, at.y, at.z, 1.5)],
		['a NaN cell', (p) => p.setCell(NaN, at.y, at.z, STONE)],
		['a fraction cell', (p) => p.setCell(at.x + 0.5, at.y, at.z, STONE)],
	];
	for (const [what, call] of refusals) {
		it(`refuses ${what}`, () => {
			const { port, world } = rig();
			const before = world.chunkCount;
			expect(call(port)).toBe(false);
			expect(world.chunkCount).toBe(before);
		});
	}

	it('refuses to write over a treasure (old id 1009) and keeps it', () => {
		const { port, world } = rig();
		world.setBlock(at.x, at.y, at.z, TREASURE);
		expect(port.setCell(at.x, at.y, at.z, AIR)).toBe(false);
		expect(world.getChunk(6, 6)!.get(4, at.y, 4)).toBe(TREASURE);
	});

	it('refuses a solid block inside a player (any roster player), allows water there and a solid block next to him', () => {
		const { port } = rig();
		expect(port.setCell(110, 64, 110, STONE)).toBe(false);          // noah at 110.5, 64, 110.5
		expect(port.setCell(110, 65, 110, STONE)).toBe(false);          // his head
		expect(port.setCell(120, 64, 100, STONE)).toBe(false);          // ben, the second player
		expect(port.setCell(110, 64, 110, WATER)).toBe(true);
		expect(port.setCell(112, 64, 110, STONE)).toBe(true);
	});

	it('a write in a chunk that is not built never builds it', () => {
		const { port, world } = rig();
		const n = world.chunkCount;
		expect(port.setCells([{ x: 300, y: 70, z: 300, id: STONE }, { x: 301, y: 70, z: 300, id: STONE }])).toBe(0);
		expect(world.chunkCount).toBe(n);
	});
});

describe('NodePort: the caps', () => {
	const cells = (n: number, y0: number, id: number) => Array.from({ length: n }, (_, k) => ({ x: 96 + (k & 15), y: y0 + (k >> 8), z: 96 + ((k >> 4) & 15), id }));
	it('setCells stops at 512 cells per call', () => {
		const { port, world } = rig();
		expect(port.setCells(cells(600, 70, STONE))).toBe(512);
		expect(world.getChunk(6, 6)!.get(0, 70, 0)).toBe(STONE);
		expect(world.getChunk(6, 6)!.get(15, 71, 15)).toBe(STONE);       // the 512th cell (index 511)
		expect(world.getChunk(6, 6)!.get(0, 72, 0)).toBe(AIR);           // the 513th was never tried
	});

	it('at most 2,048 written cells per tick; beginTick starts a new budget', () => {
		const { port } = rig();
		let total = 0;
		for (let k = 0; k < 4; k++) total += port.setCells(cells(512, 70 + 2 * k, STONE));
		expect(total).toBe(2048);
		expect(port.setCells(cells(512, 80, STONE))).toBe(0);
		expect(port.setCell(100, 90, 100, STONE)).toBe(false);
		port.beginTick();
		expect(port.setCells(cells(512, 80, STONE))).toBe(512);
	});

	it('a write that changes nothing is not counted against the tick budget', () => {
		const { port } = rig();
		for (let i = 0; i < 3000; i++) expect(port.setCell(100, 70, 100, STONE)).toBe(true);
		expect(port.setCell(101, 70, 100, STONE)).toBe(true);
	});
});

describe('NodePort: one edit path (C38)', () => {
	it('a kept write reaches server.frames.edits once, through flush, and a second flush sends nothing', () => {
		const { port, server } = rig();
		port.setCell(100, 70, 100, STONE);
		expect(server.frames.edits).toEqual([]);
		port.flush(1);
		port.flush(2);
		expect(server.frames.edits).toEqual([[[100, 70, 100, STONE, 0, 0]]]);
	});

	it('a write is labelled mod (the world tells its listeners kind mod)', () => {
		const { port, world } = rig();
		const seen: string[] = [];
		world.addEditListener((_x, _y, _z, _o, _n, kind) => { seen.push(kind); });
		port.setCell(100, 70, 100, STONE);
		expect(seen).toEqual(['mod']);
	});

	it('NodePort has no method that builds an edit frame', () => {
		const names = Object.getOwnPropertyNames(NodePort.prototype);
		expect(names.filter((n) => /edit/i.test(n))).toEqual([]);
	});

	it('the edits go out before the mod frames, and the sets between them', () => {
		const { port, link } = rig();
		const order: string[] = [];
		const wrap = <K extends 'flushEdits' | 'set' | 'mod'>(k: K) => { const f = link[k] as (...a: unknown[]) => void; (link as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => { order.push(k); f.apply(link, a); }; };
		wrap('flushEdits'); wrap('set'); wrap('mod');
		port.mobs!.spawn('siege', 'zombie', 1, 2, 3, 0);
		port.queueSet('noah', 'director', { v: 1 });
		port.flush(1);
		expect(order).toEqual(['flushEdits', 'set', 'mod']);
	});
});

describe('NodePort: events and their audience (spec section 5)', () => {
	it('mob, fx and marker events are broadcast frames (no to); hud, toast and give go to one player', () => {
		const { port, server } = rig();
		const id = port.mobs!.spawn('siege', 'zombie', 1, 2, 3, 0.5, '#ff8a00');
		port.mobs!.move(id, 2, 2, 3, 0.5);
		port.mobs!.hurt(id);
		port.fx!.shot('siege', { x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, { speed: 18, look: 'pebble' });
		port.fx!.cracks('mod:siege:treasure.1', [{ x: 1, y: 2, z: 3 }], 4);
		port.markers!.set('siege:gate.1', { x: 5, z: 6, label: 'Gate', color: '#ff8a00' });
		port.hud(1, { c: 'hl', row: 'wave', text: 'Wave 1', color: null, big: false });
		port.toast(2, 'hi', 'k');
		expect(port.give(2, 'bone', 3, true)).toBe(true);
		port.flush(7);
		const [broadcast, ...per] = server.frames.mods;
		expect(broadcast).toMatchObject({ n: 7 });
		expect(broadcast).not.toHaveProperty('to');
		expect(decodeEvents(broadcast.ev).map((e) => e.c)).toEqual(['ms', 'mm', 'mh', 'fs', 'fc', 'mk']);
		expect(per.map((f) => [f.to, decodeEvents(f.ev).map((e) => e.c)])).toEqual([[1, ['hl']], [2, ['to', 'gv']]]);
	});

	it('an untargeted sound goes to all; a targeted sound goes to that player only; a sound for nobody on the roster is dropped', () => {
		const { port, server } = rig();
		port.sound!.play('siege', 'pop', null, 0.5);
		port.sound!.play('siege', 'pop', { x: 1, y: 2, z: 3 }, 1, 2);
		port.sound!.play('siege', 'pop', null, 1, 99);
		port.flush(1);
		expect(server.frames.mods.map((f) => [f.to, decodeEvents(f.ev).map((e) => e.c)])).toEqual([[undefined, ['sd']], [2, ['sd']]]);
	});

	it('the server id, not the roster id, is the `to` of a frame; a player with no server id gets no frame', () => {
		const { port, server } = rig({ serverId: (id: number) => (id === 1 ? 41 : null) });
		port.toast(1, 'a');
		port.toast(2, 'b');
		port.flush(1);
		expect(server.frames.mods.map((f) => f.to)).toEqual([41]);
	});

	it('a tick with no events sends nothing', () => {
		const { port, server } = rig();
		port.flush(1);
		port.flush(2);
		expect(server.frames.mods).toEqual([]);
	});

	it('one broadcast frame per tick and one per player: 600 events split at 512, in order', () => {
		const { port, server } = rig();
		for (let i = 0; i < 600; i++) port.fx!.puff(i % 400, 2, 3, {});
		port.flush(1);
		expect(server.frames.mods.map((f) => f.ev.length)).toEqual([512, 88]);
	});

	it('give of an unknown player is false and sends nothing', () => {
		const { port, server } = rig();
		expect(port.give(99, 'bone', 1, false)).toBe(false);
		port.flush(1);
		expect(server.frames.mods).toEqual([]);
	});

	it('a toast, hud line or give for a player with no server id is not sent, but a hud line stays in the baseline', () => {
		const { port, server, drawn } = rig({ serverId: () => null });
		port.hud(1, { c: 'hl', row: 'wave', text: 'W', color: null, big: false });
		port.flush(1);
		expect(server.frames.mods).toEqual([]);
		expect(drawn.baseline(1).some((e) => e.c === 'hl')).toBe(true);
	});

	it('the box cap: spawn is -1 over it, takes no id, and works again after a remove', () => {
		const boxes = packByName('siege').mobModels.find((m) => m.name === 'zombie')!.boxes.length;
		const { port } = rig({ boxCap: boxes * 2 + 1 });                // two zombies fit, a third does not
		const a = port.mobs!.spawn('siege', 'zombie', 1, 2, 3, 0);
		const b = port.mobs!.spawn('siege', 'zombie', 2, 2, 3, 0);
		expect([a, b]).toEqual([0, 1]);
		expect(port.mobs!.spawn('siege', 'zombie', 3, 2, 3, 0)).toBe(-1);
		expect(port.mobs!.spawn('siege', 'zombie', 3, 2, 3, 0)).toBe(-1);
		port.mobs!.remove(a, 'silent');
		expect(port.mobs!.spawn('siege', 'zombie', 3, 2, 3, 0)).toBe(2);   // the refused spawns took no id
	});
});

describe('NodePort: a frozen mob sends no mm', () => {
	it('an unchanged rounded pose sends nothing; a changed one sends one mm with the new pose', () => {
		const { port, server } = rig();
		const id = port.mobs!.spawn('siege', 'zombie', 10, 20, 30, 1);
		port.flush(1);
		port.beginTick();
		port.mobs!.move(id, 10, 20, 30, 1);
		port.mobs!.move(id, 10.004, 20, 30, 1);
		port.flush(2);
		expect(server.frames.mods).toHaveLength(1);              // only the spawn of tick 1
		port.beginTick();
		port.mobs!.move(id, 10.5, 20, 30, 1);
		port.mobs!.move(id, 10.5, 20, 30, 1);
		port.flush(3);
		expect(evs(server.frames.mods.slice(1))).toEqual([{ c: 'mm', id, x: 10.5, y: 20, z: 30, yaw: 1 }]);
	});

	it('a move of an unknown mob and a hurt of a removed mob send nothing', () => {
		const { port, server } = rig();
		const id = port.mobs!.spawn('siege', 'zombie', 10, 20, 30, 1);
		port.mobs!.remove(id, 'puff');
		port.flush(1);
		port.beginTick();
		port.mobs!.move(id, 99, 20, 30, 1);
		port.mobs!.hurt(id);
		port.mobs!.remove(id, 'puff');
		port.flush(2);
		expect(evs(server.frames.mods).map((e) => e.c)).toEqual(['ms', 'mr']);
	});
});

describe('NodePort: the wire form of the effects', () => {
	it('cracks lose the mod:<pack>: prefix on the wire, the same group again sends nothing, a clear sends fc null', () => {
		const { port, server } = rig();
		port.fx!.cracks('mod:siege:treasure.1', [{ x: 1, y: 2, z: 3 }], 4);
		port.fx!.cracks('mod:siege:treasure.1', [{ x: 1, y: 2, z: 3 }], 4);
		port.fx!.cracks('mod:siege:treasure.1', null, 0);
		port.fx!.clearCracks('mod:siege:');
		port.flush(1);
		expect(evs(server.frames.mods)).toEqual([
			{ c: 'fc', key: 'treasure.1', cells: [[1, 2, 3]], stage: 4 },
			{ c: 'fc', key: 'treasure.1', cells: null, stage: 0 },
			{ c: 'fk', prefix: '' },
		]);
	});

	it('markers lose the <pack>: prefix; the host list follows set and remove; a stop clears them all with mk null', () => {
		const { port, server } = rig();
		port.markers!.set('siege:gate.1', { x: 5, z: 6, label: 'Gate', color: '#ff8a00' });
		expect(port.markerList()).toEqual([{ x: 5, z: 6, label: 'Gate', color: '#ff8a00' }]);
		port.markers!.set('siege:gate.2', { x: 7, z: 6, label: 'Gate', color: '#3a5bff' });
		port.markers!.set('siege:gate.2', null);
		expect(port.markerList()).toHaveLength(1);
		port.markerPort.clear('siege');
		expect(port.markerList()).toEqual([]);
		port.flush(1);
		expect(evs(server.frames.mods).map((e) => (e.c === 'mk' ? `${e.key}:${e.marker === null ? 'null' : 'set'}` : e.c))).toEqual(['gate.1:set', 'gate.2:set', 'gate.2:null', 'gate.1:null']);
	});

	it('puff and blast carry the renderer defaults when options are left out; shot carries arc 0 when there is none', () => {
		const { port, server } = rig();
		port.fx!.puff(1, 2, 3, {});
		port.fx!.puff(1, 2, 3, { color: 0xff0000, n: 6.4 });
		port.fx!.blast(1, 2, 3, undefined);
		port.fx!.blast(1, 2, 3, 2);
		port.fx!.shot('siege', { x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, { speed: 18, look: 'pebble' });
		port.flush(1);
		expect(evs(server.frames.mods)).toEqual([
			{ c: 'fp', x: 1, y: 2, z: 3, color: PUFF_COLOUR, n: PUFF_DEFAULT_N },
			{ c: 'fp', x: 1, y: 2, z: 3, color: 0xff0000, n: 6 },
			{ c: 'fb', x: 1, y: 2, z: 3, radius: 3 },
			{ c: 'fb', x: 1, y: 2, z: 3, radius: 2 },
			{ c: 'fs', look: 'pebble', speed: 18, arc: 0, from: [1, 2, 3], to: [4, 5, 6] },
		]);
	});

	it('mobs.clear sends mc and forgets the mobs; remove carries how; spawn carries the tint', () => {
		const { port, server, drawn } = rig();
		const a = port.mobs!.spawn('siege', 'zombie', 1, 2, 3, 0, '#3a5bff');
		port.mobs!.remove(a, 'puff');
		const b = port.mobs!.spawn('siege', 'zombie', 1, 2, 3, 0);
		port.mobs!.remove(b, 'silent');
		port.mobs!.spawn('siege', 'zombie', 1, 2, 3, 0);
		port.mobs!.clear('siege');
		port.flush(1);
		expect(drawn.liveMobCount()).toBe(0);
		expect(evs(server.frames.mods).map((e) => (e.c === 'ms' ? `ms:${e.tint}` : e.c === 'mr' ? `mr:${e.how}` : e.c))).toEqual(['ms:#3a5bff', 'mr:1', 'ms:null', 'mr:0', 'ms:null', 'mc']);
	});

	it('hud events update the drawn state, so a baseline holds the row', () => {
		const { port, drawn } = rig();
		port.hud(1, { c: 'hl', row: 'wave', text: 'Wave 1', color: '#ffffff', big: true });
		port.hud(1, { c: 'hb', row: 'wave', fraction: 0.5, color: null });
		expect(drawn.baseline(1).filter((e) => e.c === 'hl' || e.c === 'hb')).toHaveLength(2);
		expect(drawn.baseline(2).filter((e) => e.c === 'hl' || e.c === 'hb')).toHaveLength(0);
	});
});

describe('NodePort: the roster verbs', () => {
	it('players() has canonical positions and colours; away() and research() come from the state', () => {
		const { port, players, setState } = rig();
		players[0].x = 515.5;
		expect(port.players().map((p) => [p.id, p.x, p.color])).toEqual([[1, 515.5 % 512, '#ff8a00'], [2, 120.5, '#3a5bff']]);
		setState(1, { away: true, research: ['siege_shooters'] });
		expect(port.away(1)).toBe(true);
		expect(port.away(2)).toBe(false);
		expect(port.away(99)).toBe(false);
		expect([...port.research(1)]).toEqual(['siege_shooters']);
		expect([...port.research(99)]).toEqual([]);
	});

	it('count and aim read nothing: the siege does not use them', () => {
		const { port } = rig();
		expect(port.count(1, 'bone')).toBe(0);
		expect(port.aim(1)).toBeNull();
	});

	it('me() is the host itself and is nobody', () => {
		const { port } = rig();
		expect(port.me()).toMatchObject({ id: 0, key: '', name: 'siege' });
	});

	it('zones() and treasure() follow the deps', () => {
		const { port } = rig();
		expect(port.zones().map((z) => z.ownerKey)).toEqual(['noah']);
		expect(port.treasure(1)).toEqual({ x: 100, y: 64, z: 100 });
		expect(port.treasure(2)).toBeNull();
		expect(port.treasure(99)).toBeNull();
	});
});

describe('NodePort.loseTreasure: the host\'s own check', () => {
	const T = { x: 100, y: 64, z: 100 };
	it('is false for an unknown player, a player with no kingdom, a call without the treasure cell, a cell outside the box, a non-integer cell and too many cells', () => {
		const { port, server } = rig();
		expect(port.loseTreasure(99, [T])).toBe(false);
		expect(port.loseTreasure(2, [T])).toBe(false);
		expect(port.loseTreasure(1, [{ x: 101, y: 64, z: 100 }])).toBe(false);                     // the treasure is not among the cells
		expect(port.loseTreasure(1, [T, { x: 100 + 16, y: 64, z: 100 }])).toBe(false);            // 16 away: outside the 31 cube
		expect(port.loseTreasure(1, [T, { x: 100.5, y: 64, z: 100 }])).toBe(false);
		expect(port.loseTreasure(1, [T, null as never])).toBe(false);
		expect(port.loseTreasure(1, Array.from({ length: 4097 }, () => T))).toBe(false);
		expect(server.frames.loses).toEqual([]);
	});

	it('sends the owner key, the cells and the note', () => {
		const { port, server } = rig();
		expect(port.loseTreasure(1, [T, { x: 101, y: 64, z: 100 }, { x: 102, y: 49, z: 100 }, { x: 104, y: 70, z: 100 }, T], 'It fell.')).toBe(true);
		expect(server.frames.loses[0]).toEqual({ owner: 'noah', cells: [[100, 64, 100], [101, 64, 100], [102, 49, 100], [104, 70, 100]], note: 'It fell.' });
	});

	it('cuts the cells the server would refuse for the whole call: y 0 and loaded bedrock', () => {
		const low = { x: 100, y: 5, z: 100 };
		const { port, server, world } = rig({ treasure: () => low, zones: () => [{ ownerKey: 'noah', ownerId: 1, box: kingdomBox(100, 5, 100, 256) }] });
		world.setBlock(101, 3, 100, BEDROCK);
		// (100, 0, 113) lies in a chunk that is not built: only the y 0 rule can cut it.
		expect(port.loseTreasure(1, [low, { x: 100, y: 0, z: 100 }, { x: 100, y: 0, z: 113 }, { x: 101, y: 3, z: 100 }, { x: 102, y: 3, z: 100 }])).toBe(true);
		expect(server.frames.loses[0].cells).toEqual([[100, 5, 100], [102, 3, 100]]);
	});

	it('accepts 4,096 cells', () => {
		const { port, server } = rig();
		const cells = Array.from({ length: 4096 }, (_, i) => ({ x: 85 + (i % 31), y: 50 + (Math.floor(i / 31) % 29), z: 85 + Math.floor(i / 899) }));
		cells[0] = T;
		expect(port.loseTreasure(1, cells)).toBe(true);
		expect(server.frames.loses[0].cells).toHaveLength(4096);
	});

	it('works across the east-west seam (a treasure at x 506 has a box 491 to 9)', () => {
		const { port, server } = rig({
			roster: () => [{ id: 1, key: 'noah', name: 'Noah', x: 506.5, y: 64, z: 260.5 }],
			zones: () => [{ ownerKey: 'noah', ownerId: 1, box: [491, 49, 245, 9, 79, 275] }],
			treasure: () => ({ x: 506, y: 64, z: 260 }),
		});
		expect(port.loseTreasure(1, [{ x: 506, y: 64, z: 260 }, { x: 3, y: 64, z: 260 }, { x: -2, y: 64, z: 260 }])).toBe(true);
		expect(port.loseTreasure(1, [{ x: 506, y: 64, z: 260 }, { x: 20, y: 64, z: 260 }])).toBe(false);
		expect(server.frames.loses).toHaveLength(1);
	});

	it('does not write the world: the server writes the air and the edit comes back as a frame', () => {
		const { port, world, server } = rig();
		world.setBlock(100, 64, 100, TREASURE);
		world.setBlock(101, 64, 100, STONE);
		port.flush(0);                                                 // the two setup writes above go out here
		const sentBefore = server.frames.edits.length;
		port.loseTreasure(1, [T, { x: 101, y: 64, z: 100 }]);
		port.flush(1);
		expect(world.getChunk(6, 6)!.get(4, 64, 4)).toBe(TREASURE);
		expect(world.getChunk(6, 6)!.get(5, 64, 4)).toBe(STONE);
		expect(server.frames.edits).toHaveLength(sentBefore);          // no edit frame of ours: the server makes them
	});
});

describe('NodePort: mute and the sets', () => {
	it('mute drops the outbox and sends nothing, not even the edits', () => {
		const { port, server } = rig();
		port.setCell(100, 70, 100, STONE);
		port.mobs!.spawn('siege', 'zombie', 1, 2, 3, 0);
		port.queueSet('', 'ammo', 1);
		port.mute();
		port.flush(1);
		expect(server.frames.edits).toEqual([]);
		expect(server.frames.mods).toEqual([]);
		expect(server.frames.sets).toEqual([]);
	});

	it('queueSet keeps the last value per key in one tick; flushSets sends them now', () => {
		const { port, server } = rig();
		port.queueSet('noah', 'director', { v: 1 });
		port.queueSet('noah', 'director', { v: 2 });
		port.queueSet('', 'ammo', null);
		port.flushSets();
		expect(server.frames.sets).toEqual([{ scope: 'noah', key: 'director', value: { v: 2 } }, { scope: '', key: 'ammo', value: null }]);
		port.flush(1);
		expect(server.frames.sets).toHaveLength(2);
	});

	it('a baseline holds the live markers (a reload or a late join must get the gate and the treasure on the map)', () => {
		const { port, server } = rig();
		port.markers!.set('siege:treasure.1', { x: 3, z: 4, label: 'Treasure', color: '#ff8a00' });
		port.markers!.set('siege:gate.1', { x: 5, z: 6, label: 'Gate', color: '#ff8a00' });
		port.markers!.set('siege:gate.1', null);
		port.flush(5);
		server.frames.mods.length = 0;
		port.sendBaseline(2);
		const mk = evs(server.frames.mods).filter((e) => e.c === 'mk');
		expect(mk).toHaveLength(1);
		expect(mk[0]).toMatchObject({ key: 'treasure.1', marker: { x: 3, z: 4, label: 'Treasure', color: '#ff8a00' } });
	});

	it('baseline sends the drawn state to one player at once, as one frame with to', () => {
		const { port, server } = rig();
		port.mobs!.spawn('siege', 'zombie', 1, 2, 3, 0);
		port.hud(1, { c: 'hl', row: 'wave', text: 'W', color: null, big: false });
		port.hud(2, { c: 'hl', row: 'wave', text: 'B', color: null, big: false });
		port.flush(5);
		server.frames.mods.length = 0;
		port.sendBaseline(2);
		expect(server.frames.mods).toHaveLength(1);
		expect(server.frames.mods[0]).toMatchObject({ n: 5, to: 2 });
		expect(evs(server.frames.mods).map((e) => e.c)).toEqual(['mc', 'hc', 'ms', 'hl']);
		expect(evs(server.frames.mods).find((e) => e.c === 'hl')).toMatchObject({ text: 'B' });
	});
});

// ---- createNodeHost: HostCore over NodePort, with a real ModClient (FakeWS) as the link ----
import { beforeEach } from 'vitest';
import { createNodeHost, type HostPlayer } from '../src/node-host';
import type { ModApi, PackDef } from '../../../src/mods/types';
import { kingdomBox as boxOf } from '../../../src/net/kingdom-box';
import { FakeWS } from './fixtures';
import { joinedSession } from './node-port.helpers';

beforeEach(() => { FakeWS.all.length = 0; });

const packWith = (rules: (api: ModApi) => Record<string, unknown> | void): PackDef => ({ ...packByName('siege'), rules: () => ({ init: (api: ModApi) => rules(api) ?? {} }) });
const player = (id: number, key: string, over: Partial<HostPlayer> = {}): HostPlayer => ({ id, key, name: key[0].toUpperCase() + key.slice(1), x: 260.5, y: 70, z: 260.5, research: [], away: false, serverId: id + 40, ...over });
const sent = (ws: FakeWS, t: string) => ws.sent.filter((m) => m.t === t);

async function hostRig(rules: (api: ModApi) => Record<string, unknown> | void, over: { cells?: Op[]; welcome?: Parameters<typeof joinedSession>[1]; tuning?: unknown; pages?: Array<[string, Record<string, unknown>]> } = {}) {
	const { mc, ws, session } = await joinedSession(over.cells ?? [], over.welcome ?? {});
	for (const [scope, data] of over.pages ?? []) ws.recv({ t: 'mod-store', mod: 'siege', scope, data });
	const logged: string[] = [];
	const clock = { t: 0 };
	let api!: ModApi;
	const host = createNodeHost(session, mc, { mod: 'siege', packs: [packWith((a) => { api = a; return rules(a); })], nowMs: () => clock.t, log: (l) => logged.push(l), ...(over.tuning !== undefined ? { tuning: over.tuning } : {}) });
	return { host, ws, session, mc, api: () => api, logged, clock };
}
import type { Op } from '../../../src/net/protocol';

describe('createNodeHost: the roster', () => {
	it('starts the pack, joins players with palette colours by roster order, and gives a freed colour to the next one', async () => {
		const { host, api } = await hostRig(() => {});
		expect(host.core.enabledPacks()).toEqual(['siege']);
		host.join(player(1, 'noah')); host.join(player(2, 'ben'));
		expect(api().players().map((p) => [p.id, p.key, p.color])).toEqual([[1, 'noah', '#ff8a00'], [2, 'ben', '#3a5bff']]);
		host.leave(1, 'exit');
		host.join(player(3, 'cleo'));
		expect(api().players().map((p) => [p.key, p.color])).toEqual([['ben', '#3a5bff'], ['cleo', '#ff8a00']]);
	});

	it('a fifth player wraps to the first colour', async () => {
		const { host, api } = await hostRig(() => {});
		for (let i = 1; i <= 5; i++) host.join(player(i, `p${i}`));
		expect(api().players().map((p) => p.color)).toEqual(['#ff8a00', '#3a5bff', '#ff2fd0', '#00e5ff', '#ff8a00']);
	});

	it('a pack that starts later finds the players on the roster before its init (an init-time HUD line reaches them)', async () => {
		const { host, ws } = await hostRig((api) => { for (const p of api.players()) api.hud.line(p.id, `hello ${p.name}`); });
		host.join(player(1, 'noah')); host.join(player(2, 'ben'));
		host.core.setPackEnabled('siege', false);
		host.core.setPackEnabled('siege', true);
		host.after(0);
		const lines = sent(ws, 'mod').filter((m) => m.to !== undefined).flatMap((m) => (m.ev as unknown[][]).filter((e) => e[0] === 'hl').map((e) => [m.to, e[2]]));
		expect(lines).toEqual([[41, 'hello Noah'], [42, 'hello Ben']]);
	});

	it('update moves a player, flags him away, and sets his research; the API follows', async () => {
		const { host, api } = await hostRig(() => {});
		host.join(player(1, 'noah'));
		host.update(1, { x: 300.5, y: 71, z: 301.5, away: true, research: ['siege_shooters'] });
		expect(api().players()[0]).toMatchObject({ x: 300.5, y: 71, z: 301.5, away: true });
		expect(api().hasResearch(1, 'siege_shooters')).toBe(true);
		expect(api().hasResearch(1, 'nothing')).toBe(false);
		expect(host.core.roster()[0].away).toBe(true);
		host.update(1, { away: false });
		expect(api().players()[0].away).toBeUndefined();
		expect(host.core.roster()[0].away).toBeFalsy();
		host.update(99, { away: true });            // an unknown id is ignored
	});

	it('join twice with the same id replaces the record and keeps its colour', async () => {
		const { host, api } = await hostRig(() => {});
		host.join(player(1, 'noah')); host.join(player(2, 'ben'));
		host.join(player(1, 'noah', { x: 5 }));
		expect(api().players().map((p) => [p.id, p.color, p.x])).toEqual([[1, '#ff8a00', 5], [2, '#3a5bff', 260.5]]);
		host.leave(1, 'exit');
		host.join(player(2, 'ben', { x: 6 }));                   // he comes back: his colour stays Blue, though Orange is free
		expect(api().players().map((p) => [p.id, p.color, p.x])).toEqual([[2, '#3a5bff', 6]]);
	});

	it('onJoin and onLeave run with the reason; the leaving player is still readable inside onLeave', async () => {
		const log: string[] = [];
		const { host, api } = await hostRig(() => ({
			onJoin: (p: { name: string }) => { log.push(`join:${p.name}`); },
			onLeave: (p: { id: number; name: string }, why: string) => { log.push(`leave:${p.name}:${why}:${api().players().length}`); },
		}));
		host.join(player(1, 'noah')); host.join(player(2, 'ben'));
		host.leave(1, 'off');
		expect(log).toEqual(['join:Noah', 'join:Ben', 'leave:Noah:off:2']);
		host.leave(1, 'off');                     // twice: nothing
		expect(log).toHaveLength(3);
	});
});

describe('createNodeHost: frames', () => {
	it('a HUD line goes to the player\'s SERVER id; a toast too; a mob goes to everyone, one frame per tick, stamped with the tick number', async () => {
		const { host, ws, api } = await hostRig(() => {});
		host.join(player(1, 'noah')); host.join(player(2, 'ben'));
		api().hud.line(1, 'Wave 1');
		api().toast(2, 'hi', { merge: 'bone' });
		api().mobs.spawn('zombie', 10, 70, 10, { tint: '#ff8a00' });
		host.after(0);
		const mods = sent(ws, 'mod');
		expect(mods.map((m) => [m.n, m.to])).toEqual([[1, undefined], [1, 41], [1, 42]]);
		expect(mods[2].ev).toEqual([['to', 'hi', 'siege:bone']]);
		host.after(0);
		expect(sent(ws, 'mod')).toHaveLength(3);        // an empty tick sends nothing
		api().mobs.hurt(0);
		host.after(0);
		expect(sent(ws, 'mod').at(-1)).toMatchObject({ n: 3, ev: [['mh', 0]] });
	});

	it('a late player gets a baseline at once: mc, hc, then the live mob and his own HUD rows', async () => {
		const { host, ws, api } = await hostRig(() => {});
		host.join(player(1, 'noah'));
		api().mobs.spawn('zombie', 10, 70, 10);
		api().hud.line(1, 'Wave 1', { row: 'wave' });
		host.after(0);
		const before = sent(ws, 'mod').length;
		host.join(player(2, 'ben'));
		host.baseline(2);
		const frames = sent(ws, 'mod').slice(before);
		expect(frames).toHaveLength(1);
		expect(frames[0]).toMatchObject({ to: 42 });
		expect((frames[0].ev as unknown[][]).map((e) => e[0])).toEqual(['mc', 'hc', 'ms']);
	});

	it('a player who left gets nothing; the server id can change (a rebind) and frames follow', async () => {
		const { host, ws, api } = await hostRig(() => {});
		host.join(player(1, 'noah'));
		host.update(1, { serverId: 77 });
		api().toast(1, 'a');
		host.after(0);
		expect(sent(ws, 'mod').map((m) => m.to)).toEqual([77]);
		host.update(1, { serverId: null });
		api().toast(1, 'b');
		host.after(0);
		expect(sent(ws, 'mod')).toHaveLength(1);
	});

	it('a solid block is refused inside any human the server shows, on the roster or not', async () => {
		const { host, api } = await hostRig(() => {}, { welcome: { players: [{ id: 9, key: 'visitor', name: 'Visitor', skin: 'sky', x: 260.5, y: 150, z: 260.5, yaw: 0, pitch: 0, hasPos: true }] } });
		host.session.world.ensureChunk(16, 16);
		expect(api().setBlock(260, 150, 260, 1)).toBe(false);
		expect(api().setBlock(262, 150, 260, 1)).toBe(true);
	});

	it('edit frames go out once per tick, before the mod frames', async () => {
		const { host, ws, api } = await hostRig(() => {});
		host.join(player(1, 'noah'));
		host.session.world.ensureChunk(16, 16);
		expect(api().setBlock(300, 70, 300, 1)).toBe(false);      // chunk (18,18) is not built
		expect(api().setBlock(260, 150, 260, 1)).toBe(true);
		api().toast(1, 'x');
		host.after(0);
		expect(ws.sent.map((m) => m.t).filter((t) => t === 'edit' || t === 'mod')).toEqual(['edit', 'mod']);
		expect(sent(ws, 'edit')).toHaveLength(1);
	});
});

describe('createNodeHost: storage', () => {
	it('reads the pages the server sent, per scope', async () => {
		let got: unknown[] = [];
		const { host, api } = await hostRig((a) => { got = [a.storage.get('ammo')]; }, { pages: [['', { ammo: { n: 3 } }], ['noah', { director: { v: 9 } }]] });
		host.join(player(1, 'noah'));
		expect(got).toEqual([{ n: 3 }]);
		expect(api().playerStorage(1).get('director')).toEqual({ v: 9 });
		expect(api().playerStorage(2).get('director')).toBeUndefined();       // not on the roster: reads empty
	});

	it('a storage write is a mod-set of the changed key, once per tick, and a removed key is a null', async () => {
		const { host, ws, api } = await hostRig(() => {}, { pages: [['', { ammo: 1, old: 2 }]] });
		host.join(player(1, 'noah'));
		const st = api().playerStorage(1);
		st.set('director', { v: 1 });
		st.set('director', { v: 2 });
		api().storage.set('ammo', 5);
		api().storage.set('old', undefined);
		api().storage.set('same', 1);
		host.after(0);
		expect(sent(ws, 'mod-set').map((m) => [m.scope, m.key, m.value])).toEqual([['noah', 'director', { v: 2 }], ['', 'ammo', 5], ['', 'old', null], ['', 'same', 1]]);
		host.after(0);
		api().storage.set('ammo', 5);                                          // no change
		host.after(0);
		expect(sent(ws, 'mod-set')).toHaveLength(4);
	});

	it('the tuning override is read-only: the rules read it, the server never gets it', async () => {
		let seen: unknown;
		const { host, ws, api } = await hostRig((a) => { seen = a.storage.get('tuning'); }, { tuning: { mp: { blastRadius: 1 } } });
		expect(seen).toEqual({ mp: { blastRadius: 1 } });
		api().storage.set('ammo', 1);
		host.after(0);
		expect(sent(ws, 'mod-set').map((m) => m.key)).toEqual(['ammo']);
	});

	it('a refusal from the server (mod-ack with ok false) makes storage.set on that scope false from then on', async () => {
		const { host, ws, api, logged } = await hostRig(() => {});
		host.join(player(1, 'noah')); host.join(player(2, 'ben'));
		expect(api().playerStorage(1).set('director', { v: 1 })).toBe(true);
		host.after(0);
		const rid = (sent(ws, 'mod-set')[0] as { rid: number }).rid;
		ws.recv({ t: 'mod-ack', rid, ok: false, err: 'scope-full' });
		expect(api().playerStorage(1).set('director', { v: 2 })).toBe(false);
		expect(api().playerStorage(2).set('director', { v: 2 })).toBe(true);        // another scope is fine
		expect(logged.join('\n')).toMatch(/scope-full/);
	});

	it('refuses a 65th scope locally', async () => {
		const { host, api } = await hostRig(() => {});
		const results: boolean[] = [];
		for (let i = 1; i <= 65; i++) { host.join(player(i, `p${i}`)); results.push(api().playerStorage(i).set('director', 1)); }
		expect(results.filter(Boolean)).toHaveLength(64);
		expect(results[64]).toBe(false);
	});

	it('onLeave\'s storage write is on the wire before leave returns', async () => {
		const { host, ws } = await hostRig((a) => ({ onLeave: (p: { id: number }) => { a.playerStorage(p.id).set('director', { v: 1 }); } }));
		host.join(player(1, 'noah'));
		host.leave(1, 'exit');
		expect(sent(ws, 'mod-set').map((m) => [m.scope, m.key])).toEqual([['noah', 'director']]);
	});
});

describe('createNodeHost: kingdoms, windows and the fall', () => {
	const K = { owner: 'noah', name: 'Noah', skin: 'sky', x: 260, y: 70, z: 260, box: boxOf(260, 70, 260, 256), created: 1 };

	it('zones() and treasure() follow the kingdom store; ownerId is the roster id while the owner is on the roster', async () => {
		const { host, api, ws } = await hostRig(() => {}, { welcome: { kingdoms: [K] } });
		expect(api().zones()).toEqual([{ ownerKey: 'noah', ownerId: null, box: K.box }]);
		host.join(player(1, 'noah'));
		expect(api().zones()[0].ownerId).toBe(1);
		expect(api().treasure(1)).toEqual({ x: 260, y: 70, z: 260 });
		ws.recv({ t: 'kingdom-gone', owner: 'noah' });
		expect(api().treasure(1)).toBeNull();
		expect(api().zones()).toEqual([]);
	});

	it('the chunk window of a roster owner is built from his treasure, a little each tick, and the rules read it', async () => {
		const { host, api } = await hostRig(() => {}, { welcome: { kingdoms: [K] } });
		expect(api().block(260, 70, 260)).toBe(-1);
		host.join(player(1, 'noah'));
		host.after(0);
		expect(host.session.world.chunkCount).toBeGreaterThanOrEqual(1);
		for (let i = 0; i < 400 && !host.windows.complete('noah'); i++) host.after(i * 1000);
		expect(host.windows.complete('noah')).toBe(true);
		expect(api().block(260, 70, 260)).toBeGreaterThanOrEqual(0);
		expect(api().isLoaded(260, 260)).toBe(true);
	});

	it('loseTreasure sends mod-lose for the owner key; the ack opens the way for the held effects', async () => {
		const { host, ws, api } = await hostRig(() => {}, { welcome: { kingdoms: [K] } });
		host.join(player(1, 'noah')); host.join(player(2, 'ben'));
		expect(api().loseTreasure(1, [{ x: 260, y: 70, z: 260 }], { note: 'Too bad.' })).toBe(true);
		api().fx.blast(260, 70, 260, { radius: 2 });
		api().toast(2, "Noah's treasure fell.");
		host.after(0);
		const lose = sent(ws, 'mod-lose')[0] as { rid: number; owner: string; note: string };
		expect(lose).toMatchObject({ owner: 'noah', note: 'Too bad.' });
		expect(sent(ws, 'mod')).toEqual([]);
		ws.recv({ t: 'mod-ack', rid: lose.rid, ok: true });
		host.after(0);
		expect(sent(ws, 'mod').map((m) => [m.to, (m.ev as unknown[][]).map((e) => e[0])])).toEqual([[undefined, ['fb']], [42, ['to']]]);
	});
});

describe('createNodeHost: the end', () => {
	it('dispose(exit) runs onLeave with exit for the players there, takes down what was drawn, and sends it', async () => {
		const log: string[] = [];
		const { host, ws, api } = await hostRig(() => ({ onLeave: (p: { name: string }, why: string) => { log.push(`${p.name}:${why}`); } }));
		host.join(player(1, 'noah'));
		api().mobs.spawn('zombie', 10, 70, 10);
		api().markers.set('gate.1', { x: 1, z: 2, label: 'Gate', color: '#ff8a00' });
		host.after(0);
		const before = sent(ws, 'mod').length;
		host.dispose('exit');
		expect(log).toEqual(['Noah:exit']);
		const evs = sent(ws, 'mod').slice(before).flatMap((m) => (m.ev as unknown[][]).map((e) => e[0]));
		expect(evs).toEqual(expect.arrayContaining(['mc', 'mk', 'fk', 'hc']));
		expect(host.core.enabledPacks()).toEqual([]);
	});

	it('dispose(off) runs onLeave with off', async () => {
		const log: string[] = [];
		const { host } = await hostRig(() => ({ onLeave: (p: { name: string }, why: string) => { log.push(`${p.name}:${why}`); } }));
		host.join(player(1, 'noah'));
		host.dispose('off');
		expect(log).toEqual(['Noah:off']);
	});

	it('a muted dispose sends nothing: no mod frame, no mod-set, no edit', async () => {
		const { host, ws, api } = await hostRig(() => ({ onLeave: (p: { id: number }) => { api().playerStorage(p.id).set('director', { v: 1 }); } }));
		host.join(player(1, 'noah'));
		api().mobs.spawn('zombie', 10, 70, 10);
		host.mute();
		host.dispose('exit');
		expect(ws.sent.filter((m) => m.t !== 'hello')).toEqual([]);
	});

	it('a pack that throws five times in a row is stopped: stopped() says so and onStopped fires once', async () => {
		let stopped = 0;
		const { mc, session } = await joinedSession();
		const host = createNodeHost(session, mc, { mod: 'siege', packs: [packWith(() => ({ tick: () => { throw new Error('boom'); } }))], nowMs: () => 0, log: () => {}, onStopped: () => { stopped++; } });
		const err = console.error;
		console.error = () => {};
		try { for (let i = 0; i < 8; i++) host.step(0.1); } finally { console.error = err; }
		expect(host.stopped()).toBe(true);
		expect(stopped).toBe(1);
	});
});
