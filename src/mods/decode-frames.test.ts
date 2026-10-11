// Spec C section 8: the browser's decode path with a recorder as the draw target.
import { describe, it, expect } from 'vitest';
import { encodeFrames, type ModEvent } from '../net/mod-wire';
import { decodeFrames } from './decode-frames';
import { fixturePack } from './pack-fixture';
import type { MobModelDef } from './types';

const zed: MobModelDef = { name: 'zed', scale: 1, boxes: [{ role: 'body', size: [8, 12, 4], pos: [0, 12, 0], color: 0x40a040 }] };
const pack = fixturePack({
	mobModels: [zed],
	projectiles: [{ name: 'pebble', size: 0.12, color: 0x888888 }],
	sounds: [{ name: 'pop', segments: [{ wave: 'sine', f0: 200, dur: 0.1, gain: 0.2 }] }],
});

/** The frames `encodeFrames` makes for one tick, parsed back as the link would hand them over. */
const frames = (n: number, evs: ModEvent[], to?: number) => encodeFrames('fix', n, evs, to).map((s) => JSON.parse(s) as { n: number; to?: number; ev: unknown[] });

const ms: ModEvent = { c: 'ms', id: 7, model: 'zed', x: 1, y: 2, z: 3, yaw: 0.5, tint: '#ff8a00' };
const mm: ModEvent = { c: 'mm', id: 7, x: 2, y: 2, z: 3, yaw: 1 };
const mh: ModEvent = { c: 'mh', id: 7 };
const mr: ModEvent = { c: 'mr', id: 7, how: 1 };

describe('decodeFrames: mobs', () => {
	it('spawn, move, hurt, remove: the recorder holds the calls in order, with a recorder id for the host id and the tint', () => {
		const r = decodeFrames(frames(1, [ms, mm, mh, mr]), pack);
		expect(r.rec.mobs).toEqual([
			{ op: 'spawn', id: 0, pack: 'fix', model: 'zed', x: 1, y: 2, z: 3, yaw: 0.5, tint: '#ff8a00' },
			{ op: 'move', id: 0, x: 2, y: 2, z: 3, yaw: 1 },
			{ op: 'hurt', id: 0 },
			{ op: 'remove', id: 0, how: 'puff' },
		]);
		expect(r.liveMobs.size).toBe(0);
	});

	it('an mm before its ms records nothing for that mob, and so does an mh or mr of an unknown id', () => {
		const r = decodeFrames(frames(1, [mm, mh, mr, ms]), pack);
		expect(r.rec.mobs.map((c) => c.op)).toEqual(['spawn']);
	});

	it('a host id that is not mapped is never taken for a recorder id that happens to be alive (host id 0 after host id 7 got recorder id 0)', () => {
		const r = decodeFrames(frames(1, [ms, { ...mm, id: 0 }, { ...mh, id: 0 }, { ...mr, id: 0 }]), pack);
		expect(r.rec.mobs.map((c) => c.op)).toEqual(['spawn']);
		expect(r.liveMobs.size).toBe(1);
	});

	it('a model the pack lacks is skipped, and the ids of later mobs still map to their own spawn', () => {
		const r = decodeFrames(frames(1, [{ ...ms, id: 1, model: 'ghost' }, { ...ms, id: 2 }, { ...mm, id: 2 }, { ...mm, id: 1 }]), pack);
		expect(r.rec.mobs.map((c) => c.op)).toEqual(['spawn', 'move']);
		expect([...r.liveMobs.values()].map((m) => m.model)).toEqual(['zed']);
	});

	it('mc clears every mob of the pack and forgets the ids; a move after it records nothing', () => {
		const r = decodeFrames(frames(1, [ms, { c: 'mc' }, mm]), pack);
		expect(r.rec.mobs.map((c) => c.op)).toEqual(['spawn', 'clear']);
		expect(r.liveMobs.size).toBe(0);
	});

	it('a frame list over several ticks keeps the id map: spawn in tick 1, move in tick 2', () => {
		const r = decodeFrames([...frames(1, [ms]), ...frames(2, [mm])], pack);
		expect(r.rec.mobs.map((c) => c.op)).toEqual(['spawn', 'move']);
	});

	it('a tint of null spawns with no tint', () => {
		const r = decodeFrames(frames(1, [{ ...ms, tint: null }]), pack);
		expect(r.rec.mobs[0]).not.toHaveProperty('tint');
	});
});

describe('decodeFrames: the other events', () => {
	it('shots, puffs, blasts, cracks, markers and sounds reach the recorder with pack-scoped keys', () => {
		const r = decodeFrames(frames(1, [
			{ c: 'fs', look: 'pebble', speed: 8, arc: 0, from: [0, 1, 2], to: [3, 4, 5] },
			{ c: 'fp', x: 1, y: 2, z: 3, color: 0xff0000, n: 4 },
			{ c: 'fb', x: 1, y: 2, z: 3, radius: 2.5 },
			{ c: 'fc', key: 'wave', cells: [[1, 2, 3]], stage: 3 },
			{ c: 'fk', prefix: 'wave' },
			{ c: 'mk', key: 'gate', marker: { x: 5, z: 6, label: 'Gate', color: '#ff8a00' } },
			{ c: 'sd', name: 'pop', at: [1, 2, 3], gain: 0.5 },
		]), pack);
		expect(r.rec.fx).toEqual([
			{ op: 'shot', pack: 'fix', from: { x: 0, y: 1, z: 2 }, to: { x: 3, y: 4, z: 5 }, speed: 8, look: 'pebble' },
			{ op: 'puff', x: 1, y: 2, z: 3, color: 0xff0000, n: 4 },
			{ op: 'blast', x: 1, y: 2, z: 3, radius: 2.5 },
			{ op: 'cracks', key: 'mod:fix:wave', cells: [{ x: 1, y: 2, z: 3 }], stage: 3 },
			{ op: 'clearCracks', prefix: 'mod:fix:wave' },
		]);
		expect([...r.rec.markers]).toEqual([['fix:gate', { x: 5, z: 6, label: 'Gate', color: '#ff8a00' }]]);
		expect(r.rec.sounds).toEqual([{ pack: 'fix', name: 'pop', at: { x: 1, y: 2, z: 3 }, gain: 0.5 }]);
	});

	it('a shot with an arc keeps it; cracks with null cells clear; a marker of null removes', () => {
		const r = decodeFrames(frames(1, [
			{ c: 'fs', look: 'pebble', speed: 8, arc: 2, from: [0, 1, 2], to: [3, 4, 5] },
			{ c: 'fc', key: 'wave', cells: null, stage: 0 },
			{ c: 'mk', key: 'gate', marker: { x: 5, z: 6, label: 'Gate', color: '#ff8a00' } },
			{ c: 'mk', key: 'gate', marker: null },
		]), pack);
		expect(r.rec.fx[0]).toMatchObject({ op: 'shot', arc: 2 });
		expect(r.rec.fx[1]).toMatchObject({ op: 'cracks', key: 'mod:fix:wave', cells: null });
		expect(r.rec.markers.size).toBe(0);
	});

	it('a bad event is skipped and the good ones around it still decode (the strict decoder)', () => {
		const r = decodeFrames([{ n: 1, ev: [['zz', 1], ['ms', 'x'], ['fp', 1, 2, 3, 4, 5]] }], pack);
		expect(r.rec.fx).toEqual([{ op: 'puff', x: 1, y: 2, z: 3, color: 4, n: 5 }]);
	});

	it('HUD, toasts, gives and the lost note are recorded for the viewer', () => {
		const r = decodeFrames(frames(1, [
			{ c: 'hl', row: 'wave', text: 'Wave 1', color: '#ff8a00', big: true },
			{ c: 'hb', row: 'wave', fraction: 0.5, color: null },
			{ c: 'to', text: 'Hello', merge: 'w' },
			{ c: 'gv', item: 'dirt', count: 2, hotbar: false },
			{ c: 'lo', note: 'It fell.' },
		], 4), pack, 4);
		expect(r.hudOf(0).get('fix:wave')).toEqual({ text: 'Wave 1', bar: 0.5, color: '#ff8a00', big: true });
		expect(r.extras.toasts).toEqual([{ text: 'Hello', merge: 'w' }]);
		expect(r.extras.gives).toEqual([{ item: 'dirt', count: 2, hotbar: false }]);
		expect(r.extras.lost).toEqual(['It fell.']);
	});

	it('hc clears the HUD rows of the pack for the viewer only', () => {
		const r = decodeFrames([
			...frames(1, [{ c: 'hl', row: 'wave', text: 'A', color: null, big: false }], 4),
			...frames(1, [{ c: 'hl', row: 'wave', text: 'B', color: null, big: false }], 5),
			...frames(2, [{ c: 'hc' }], 4),
		], pack);
		expect(r.hudOf(4).size).toBe(0);
		expect(r.hudOf(5).get('fix:wave')?.text).toBe('B');
	});
});

describe('decodeFrames: who a frame is for', () => {
	const mixed = [
		...frames(1, [ms]),                                                    // everybody
		...frames(1, [{ c: 'hl', row: 'a', text: 'for 4', color: null, big: false }], 4),
		...frames(1, [{ c: 'hl', row: 'b', text: 'for 5', color: null, big: false }], 5),
		...frames(1, [{ c: 'sd', name: 'pop', at: null, gain: 1 }], 5),
		...frames(1, [{ c: 'sd', name: 'pop', at: null, gain: 0.5 }]),       // a sound with no target: everybody
	];

	it('a per-player event whose `to` is not `forPlayer` is ignored; broadcast events and untargeted sounds are kept', () => {
		const r = decodeFrames(mixed, pack, 4);
		expect(r.rec.mobs.map((c) => c.op)).toEqual(['spawn']);
		expect([...r.hudOf(0).keys()]).toEqual(['fix:a']);
		expect(r.rec.sounds).toEqual([{ pack: 'fix', name: 'pop', at: null, gain: 0.5 }]);
	});

	it('without forPlayer nothing is filtered, and each player\'s HUD is kept under his id', () => {
		const r = decodeFrames(mixed, pack);
		expect([...r.hudOf(4).keys()]).toEqual(['fix:a']);
		expect([...r.hudOf(5).keys()]).toEqual(['fix:b']);
		expect(r.rec.sounds).toEqual([{ pack: 'fix', name: 'pop', at: null, to: 5, gain: 1 }, { pack: 'fix', name: 'pop', at: null, gain: 0.5 }]);
	});
});
