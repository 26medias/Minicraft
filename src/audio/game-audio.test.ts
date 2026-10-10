// Siege spec B §4: GameAudio.at (entity position, no +0.5 offset, wrap-aware, range), the gate-exempt boomNow, and the pack sounds.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const played: { name: string; gain: number }[] = [];
const synthed: { name: string; gain: number | undefined }[] = [];
vi.mock('./engine', async (orig) => ({
	...(await orig<typeof import('./engine')>()),
	playSound: (name: string, gain = 1) => { played.push({ name, gain }); },
}));
vi.mock('./synth', () => ({
	playSynth: (def: { name: string }, o: { gain?: number } = {}) => { synthed.push({ name: def.name, gain: o.gain }); return true; },
}));

import { GameAudio } from './game-audio';
import { distanceGain } from './rules';
import type { World } from '../engine/world/world';
import type { Player } from '../game/player';

function make(eye: [number, number, number], wraps = false) {
	const world = { genVersion: 3, wraps, height: 256, getChunk: () => undefined } as unknown as World;
	const player = { eyePosition: () => eye, position: eye, vy: 0, swimming: false } as unknown as Player;
	return new GameAudio(world, player);
}

beforeEach(() => { played.length = 0; synthed.length = 0; });

describe('GameAudio.at', () => {
	it('uses the entity position as given: no +0.5 offset (an entity 4 blocks east is exactly 4 away, gain by distanceGain)', () => {
		const a = make([10, 20, 30]);
		a.at('tnt', 14, 20, 30);
		expect(played).toHaveLength(1);
		expect(played[0].gain).toBeCloseTo(distanceGain(4, 32), 10);
		// the old block-centre rule would give hypot(4.5, 0.5, 0.5) here
		expect(played[0].gain).not.toBeCloseTo(distanceGain(Math.hypot(4.5, 0.5, 0.5), 32), 6);
	});

	it('is silent at the range and beyond, and the range is the 6th argument (default 32)', () => {
		const a = make([0, 0, 0]);
		a.at('tnt', 32, 0, 0);
		a.at('tnt', 40, 0, 0);
		expect(played).toEqual([]);
		a.at('tnt', 40, 0, 0, 64);
		expect(played).toHaveLength(1);
		expect(played[0].gain).toBeCloseTo(distanceGain(40, 64), 10);
	});

	it('is wrap-aware: x=510 and an ear at x=2 on a planet are 4 apart; on a flat world they are 508 apart', () => {
		const planet = make([2, 0, 0], true);
		planet.at('tnt', 510, 0, 0);
		expect(played[0].gain).toBeCloseTo(distanceGain(4, 32), 10);
		played.length = 0;
		const flat = make([2, 0, 0], false);
		flat.at('tnt', 510, 0, 0);
		expect(played).toEqual([]);
	});

	it('plays a registered pack sound through the synth with the distance gain times `gain`, and an engine file sound through playSound; unknown names are silent', () => {
		const a = make([0, 0, 0]);
		a.registerSynths([{ name: 'shot', segments: [{ wave: 'sine', f0: 400, dur: 0.1, gain: 1 }] }]);
		a.at('shot', 8, 0, 0, 32, 0.5);
		expect(synthed).toEqual([{ name: 'shot', gain: distanceGain(8, 32) * 0.5 }]);
		expect(played).toEqual([]);
		a.at('tnt', 8, 0, 0);
		expect(played.map((p) => p.name)).toEqual(['tnt']);
		a.at('nope', 8, 0, 0);
		a.at('toString', 8, 0, 0);
		expect(played).toHaveLength(1);
		expect(synthed).toHaveLength(1);
		a.clearSynths();
		a.at('shot', 8, 0, 0);
		expect(synthed).toHaveLength(1);
	});

	it('a pack sound wins over an engine file of the same name (the pack\'s own row is the one it meant)', () => {
		const a = make([0, 0, 0]);
		a.registerSynths([{ name: 'pickup', segments: [{ wave: 'sine', f0: 400, dur: 0.1, gain: 1 }] }]);
		a.at('pickup', 4, 0, 0);
		expect(synthed.map((s) => s.name)).toEqual(['pickup']);
		expect(played).toEqual([]);
	});

	it('is silent after silence()', () => {
		const a = make([0, 0, 0]);
		a.silence();
		a.at('tnt', 1, 0, 0);
		a.boomNow(1, 0, 0);
		expect(played).toEqual([]);
	});
});

describe('GameAudio.boomNow: the gate-exempt blast', () => {
	it('plays even when a mine cascade has filled the boom gate (catches a blast that goes through the gate)', () => {
		const a = make([0, 0, 0]);
		for (let i = 0; i < 6; i++) a.boom(1, 0, 0); // the gate lets 1 through in the same instant
		const cascade = played.length;
		expect(cascade).toBeLessThan(6);
		a.boomNow(1, 0, 0);
		a.boomNow(1, 0, 0);
		expect(played.length).toBe(cascade + 2);
		expect(played.slice(cascade).every((p) => p.name === 'tnt')).toBe(true);
	});

	it('does not use up a gate slot, uses the 64-block range, and takes the entity centre (no +0.5)', () => {
		const a = make([0, 0, 0]);
		a.boomNow(10, 0, 0);
		expect(played[0].gain).toBeCloseTo(distanceGain(10, 64), 10);
		played.length = 0;
		a.boomNow(70, 0, 0);
		expect(played).toEqual([]);
		a.boom(1, 0, 0);
		expect(played).toHaveLength(1); // the gate was still open
	});
});

describe('GameAudio.local', () => {
	it('plays a pack sound with no position at the given gain', () => {
		const a = make([0, 0, 0]);
		a.registerSynths([{ name: 'horn', segments: [{ wave: 'sawtooth', f0: 100, dur: 0.5, gain: 1 }] }]);
		a.local('horn', 0.7);
		expect(synthed).toEqual([{ name: 'horn', gain: 0.7 }]);
	});
});
