import { describe, it, expect } from 'vitest';
import { BROADCAST_CODES, decodeEvents, encodeEvent, encodeFrames, MOD_EVENT_CODES, PER_PLAYER_CODES, splitEvents, type ModEvent } from './mod-wire';

const SAMPLES: ModEvent[] = [
	{ c: 'ms', id: 3, model: 'zombie', x: 12.5, y: 64, z: 30.25, yaw: 1.57, tint: '#ff8a00' },
	{ c: 'mm', id: 3, x: 12.55, y: 64, z: 30.3, yaw: 1.6 },
	{ c: 'mh', id: 3 },
	{ c: 'mr', id: 3, how: 1 },
	{ c: 'mc' },
	{ c: 'fs', look: 'pebble', speed: 14, arc: 0.5, from: [1, 2, 3], to: [4, 5, 6] },
	{ c: 'fp', x: 1, y: 2, z: 3, color: 0x88aa44, n: 8 },
	{ c: 'fb', x: 1, y: 2, z: 3, radius: 3 },
	{ c: 'fc', key: 'treasure:noah', cells: [[505, 64, 100]], stage: 4 },
	{ c: 'fk', prefix: 'mod:siege:' },
	{ c: 'sd', name: 'pop', at: [1, 2, 3], gain: 0.6 },
	{ c: 'sd', name: 'horn', at: null, gain: 1 },
	{ c: 'mk', key: 'gate:noah:0', marker: { x: 10, z: 20, label: 'Gate', color: '#ff0000' } },
	{ c: 'hl', row: 'wave', text: 'Wave 2: 5 left', color: '#ffffff', big: false },
	{ c: 'hb', row: 'wave', fraction: 0.5, color: null },
	{ c: 'hc' },
	{ c: 'to', text: 'Got a bone!', merge: 'drop' },
	{ c: 'gv', item: 'bone', count: 2, hotbar: false },
	{ c: 'lo', note: 'Your treasure fell!' },
];

describe('mod-wire', () => {
	it('has a sample for every event code', () => {
		expect(SAMPLES.map((e) => e.c).filter((c, i, a) => a.indexOf(c) === i).sort()).toEqual([...MOD_EVENT_CODES].sort());
	});
	it('every event round-trips through JSON', () => {
		for (const e of SAMPLES) expect(decodeEvents(JSON.parse(JSON.stringify([encodeEvent(e)]))), e.c).toEqual([e]);
	});
	it('null-able fields round-trip as null too', () => {
		const more: ModEvent[] = [
			{ c: 'ms', id: 1, model: 'beetle', x: 1, y: 2, z: 3, yaw: 0, tint: null },
			{ c: 'fc', key: 'a', cells: null, stage: 0 },
			{ c: 'mk', key: 'gate:noah:0', marker: null },
			{ c: 'hl', row: 'wave', text: null, color: null, big: true },
			{ c: 'hb', row: 'wave', fraction: null, color: '#00e5ff' },
			{ c: 'to', text: 'Hi', merge: null },
		];
		for (const e of more) expect(decodeEvents(JSON.parse(JSON.stringify([encodeEvent(e)]))), e.c).toEqual([e]);
	});
	it('rounds numbers to 0.01', () => {
		expect(encodeEvent({ c: 'mm', id: 1, x: 1.23456, y: 2, z: 3, yaw: 0.004 })).toEqual(['mm', 1, 1.23, 2, 3, 0]);
	});
	it('a negative number that rounds to zero is written as 0, not -0', () => {
		expect(Object.is((encodeEvent({ c: 'mm', id: 1, x: -0.001, y: 2, z: 3, yaw: 0 })[2]), 0)).toBe(true);
	});
	it('an mm event is at most 40 bytes at the largest legal values', () => {
		const worst = JSON.stringify(encodeEvent({ c: 'mm', id: 99999, x: 511.99, y: 255.99, z: 511.99, yaw: -3.14 }));
		expect(worst.length).toBeLessThanOrEqual(40);
	});
	it('decode skips NaN, Infinity, null numbers, long strings, unknown codes and bad shapes, and never throws', () => {
		const raw = JSON.parse('[["mm",1,1e999,0,0,0],["mm",2,null,0,0,0],["zz",1],["mh"],"x",null,["mh",7]]') as unknown[];
		raw.push(['mm', NaN, 0, 0, 0, 0], ['to', 'x'.repeat(5000), null]);
		const got = decodeEvents(raw);
		expect(got.filter((e) => e.c === 'mm')).toEqual([]);
		expect(got.find((e) => e.c === 'mh')).toEqual({ c: 'mh', id: 7 });
		for (const e of got) if (e.c === 'to') expect(e.text.length).toBeLessThanOrEqual(120);
	});
	it('decode checks each shape by code: arity, integers, enums, row names, colours, cells', () => {
		const bad: unknown[] = [
			['mm', 1, 0, 0, 0],                          // too few
			['mm', 1, 0, 0, 0, 0, 0],                    // too many
			['mm', 1.5, 0, 0, 0, 0],                     // id is not an integer
			['mm', -1, 0, 0, 0, 0],                      // id is negative
			['mr', 1, 2],                                // how is 0 or 1
			['hl', 'bad row!', 'x', null, false],        // row name pattern
			['hl', 'wave', 'x', null, 1],                // big is a boolean
			['mk', 'k', [1, 2, 'Gate', 'red']],          // marker colour must be #rrggbb
			['fc', 'k', [[1, 2]], 0],                    // a cell is a triple
			['fc', 'k', [[1, 2, 3.5]], 0],               // a cell is integers
			['sd', 'pop', [1, 2], 1],                    // at is a triple or null
			['gv', 'bone', 2.5, false],                  // count is an integer
		];
		expect(decodeEvents(bad)).toEqual([]);
		// A bad colour on a nullable field becomes null; the event stays.
		expect(decodeEvents([['hl', 'wave', 'x', 'red', false]])).toEqual([{ c: 'hl', row: 'wave', text: 'x', color: null, big: false }]);
		expect(decodeEvents([['ms', 1, 'zombie', 0, 0, 0, 0, 'orange']])).toMatchObject([{ c: 'ms', tint: null }]);
	});
	it('cuts long strings: names to 64, a fk prefix to 64, a lo note to 120', () => {
		const got = decodeEvents([['ms', 1, 'm'.repeat(200), 0, 0, 0, 0, null], ['fk', 'p'.repeat(200)], ['lo', 'n'.repeat(500)]]);
		expect((got[0] as { model: string }).model).toHaveLength(64);
		expect((got[1] as { prefix: string }).prefix).toHaveLength(64);
		expect((got[2] as { note: string }).note).toHaveLength(120);
	});
	it('keeps at most 4096 cells of a fc event', () => {
		const cells = Array.from({ length: 5000 }, (_, i) => [i % 500, 64, 7]);
		const got = decodeEvents([['fc', 'k', cells, 1]]);
		expect((got[0] as { cells: unknown[] }).cells).toHaveLength(4096);
	});
	it('keeps at most 512 events and returns [] for a non-array', () => {
		expect(decodeEvents(Array.from({ length: 513 }, (_, i) => ['mh', i]))).toHaveLength(512);
		expect(decodeEvents({ not: 'an array' })).toEqual([]);
	});
	it('encodeFrames sends nothing for no events and splits a big batch under 60,000 bytes', () => {
		expect(encodeFrames('siege', 1, [])).toEqual([]);
		const cells: [number, number, number][] = Array.from({ length: 4096 }, (_, i) => [i % 400, 64, 100]);
		const frames = encodeFrames('siege', 2, [{ c: 'fc', key: 'a', cells, stage: 1 }, { c: 'fc', key: 'b', cells, stage: 1 }]);
		expect(frames.length).toBeGreaterThan(1);
		for (const f of frames) expect(f.length).toBeLessThanOrEqual(60_000);
	});
	it('a split keeps every event, in order, and a frame holds at most 512 events', () => {
		const evs: ModEvent[] = Array.from({ length: 1300 }, (_, i) => ({ c: 'mh', id: i }));
		const groups = splitEvents(evs);
		expect(groups).toHaveLength(3);
		expect(groups.map((g) => g.length)).toEqual([512, 512, 276]);
		expect(groups.flatMap((g) => decodeEvents(g))).toEqual(evs);
		expect(splitEvents([])).toEqual([]);
	});
	it('a frame is the JSON of {t, mod, n, to?, ev}; `to` is left out when absent', () => {
		const [a] = encodeFrames('siege', 7, [{ c: 'mh', id: 3 }]);
		expect(JSON.parse(a)).toEqual({ t: 'mod', mod: 'siege', n: 7, ev: [['mh', 3]] });
		const [b] = encodeFrames('siege', 7, [{ c: 'mh', id: 3 }], 2);
		expect(JSON.parse(b)).toEqual({ t: 'mod', mod: 'siege', n: 7, to: 2, ev: [['mh', 3]] });
	});
	it('broadcast and per-player codes are disjoint and together are every code', () => {
		for (const c of BROADCAST_CODES) expect(PER_PLAYER_CODES.has(c), c).toBe(false);
		expect([...BROADCAST_CODES, ...PER_PLAYER_CODES].sort()).toEqual([...MOD_EVENT_CODES].sort());
	});
});
