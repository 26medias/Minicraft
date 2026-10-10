// Siege spec B §4 / ruling B3: pack sounds are synthesized from data. A fake context records the graph; nothing is ever played.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SoundDef } from '../mods/types';
import { playSynth, resetSynth, SYNTH_PER_SECOND, type SynthContext } from './synth';

type Call = [string, ...unknown[]];

class FakeParam {
	constructor(readonly name: string, private log: Call[]) {}
	value = 0;
	setValueAtTime(v: number, t: number) { this.log.push([`${this.name}.set`, v, t]); return this; }
	exponentialRampToValueAtTime(v: number, t: number) { this.log.push([`${this.name}.ramp`, v, t]); return this; }
}

class FakeNode {
	connected: unknown = null;
	type = '';
	loop = false;
	buffer: unknown = null;
	frequency: FakeParam;
	gain: FakeParam;
	Q = { value: 0 };
	constructor(readonly kind: string, readonly log: Call[]) {
		this.frequency = new FakeParam(`${kind}.freq`, log);
		this.gain = new FakeParam(`${kind}.gain`, log);
	}
	connect(n: FakeNode) { this.connected = n; this.log.push([`${this.kind}.connect`, n.kind]); return n; }
	start(t: number) { this.log.push([`${this.kind}.start`, t]); }
	stop(t: number) { this.log.push([`${this.kind}.stop`, t]); }
}

function fakeCtx(now = 10) {
	const log: Call[] = [];
	let buffersMade = 0;
	const ctx = {
		currentTime: now,
		sampleRate: 1000,
		createOscillator: () => new FakeNode('osc', log),
		createGain: () => new FakeNode('env', log),
		createBufferSource: () => new FakeNode('noise', log),
		createBiquadFilter: () => new FakeNode('filter', log),
		createBuffer: (ch: number, len: number, rate: number) => {
			buffersMade++;
			const data = new Float32Array(len);
			return { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: () => data };
		},
	};
	const dest = new FakeNode('dest', log);
	return { ctx: ctx as unknown as SynthContext, dest: dest as unknown as AudioNode, log, osc: () => log.filter((c) => c[0].startsWith('osc')), buffersMade: () => buffersMade };
}

const def = (over: Partial<SoundDef['segments'][number]> = {}, name = 'blip'): SoundDef => ({ name, segments: [{ wave: 'sine', f0: 400, dur: 0.2, gain: 0.5, ...over }] });
const ofKind = (log: Call[], k: string) => log.filter((c) => c[0] === k);

beforeEach(() => resetSynth());
afterEach(() => { delete (globalThis as { window?: unknown }).window; });

describe('playSynth: the limit is pinned', () => {
	it('8 per second per name (the spec number)', () => {
		expect(SYNTH_PER_SECOND).toBe(8);
	});
});

describe('playSynth: tone and glide', () => {
	it('a plain tone sets the frequency once, with no ramp (catches a glide that is always added)', () => {
		const { ctx, dest, log } = fakeCtx();
		expect(playSynth(def(), { ctx, dest })).toBe(true);
		expect(ofKind(log, 'osc.freq.set')).toEqual([['osc.freq.set', 400, 10]]);
		expect(ofKind(log, 'osc.freq.ramp')).toEqual([]);
	});

	it('f1 glides the frequency with an EXPONENTIAL ramp from f0 at the start to f1 at the end (catches a linear or missing ramp)', () => {
		const { ctx, dest, log } = fakeCtx();
		playSynth(def({ f0: 800, f1: 200, dur: 0.4 }), { ctx, dest });
		expect(ofKind(log, 'osc.freq.set')).toEqual([['osc.freq.set', 800, 10]]);
		expect(ofKind(log, 'osc.freq.ramp')).toEqual([['osc.freq.ramp', 200, 10.4]]);
	});

	it('the frequency is never zero or negative (an exponential ramp throws on it)', () => {
		const { ctx, dest, log } = fakeCtx();
		playSynth(def({ f0: 0, f1: -5 }), { ctx, dest });
		for (const [, v] of [...ofKind(log, 'osc.freq.set'), ...ofKind(log, 'osc.freq.ramp')]) expect(v as number).toBeGreaterThan(0);
	});

	it("'sawtooth' is the oscillator type for a saw, and the other waves pass through", () => {
		const types: string[] = [];
		for (const wave of ['sine', 'square', 'sawtooth'] as const) {
			const { ctx, dest } = fakeCtx();
			const orig = ctx.createOscillator.bind(ctx);
			(ctx as { createOscillator: () => OscillatorNode }).createOscillator = () => { const o = orig(); types.push(''); return new Proxy(o, { set(t, p, v) { if (p === 'type') types[types.length - 1] = v as string; (t as unknown as Record<string, unknown>)[p as string] = v; return true; } }); };
			playSynth(def({ wave }, wave), { ctx, dest });
		}
		expect(types).toEqual(['sine', 'square', 'sawtooth']);
	});

	it('the envelope rises to the segment gain times the call gain and falls to silence at the end of dur (catches a gain that is ignored)', () => {
		const { ctx, dest, log } = fakeCtx();
		playSynth(def({ gain: 0.5, dur: 0.2 }), { ctx, dest, gain: 0.5 });
		const ramps = ofKind(log, 'env.gain.ramp');
		expect(ramps[0][1]).toBeCloseTo(0.25, 6);
		expect(ramps[ramps.length - 1][1]).toBeLessThan(0.001);
		expect(ramps[ramps.length - 1][2]).toBeCloseTo(10.2, 6);
	});

	it('stops the oscillator just after the segment ends', () => {
		const { ctx, dest, log } = fakeCtx();
		playSynth(def({ dur: 0.2 }), { ctx, dest });
		const stop = ofKind(log, 'osc.stop')[0][1] as number;
		expect(stop).toBeGreaterThan(10.2);
		expect(stop).toBeLessThan(10.3);
	});

	it('a zero or negative gain, or no context, plays nothing and is not logged', () => {
		const { ctx, dest, log } = fakeCtx();
		const w = { __soundLog: [] as string[] };
		(globalThis as { window?: unknown }).window = w;
		expect(playSynth(def(), { ctx, dest, gain: 0 })).toBe(false);
		expect(playSynth(def(), { ctx: null, dest })).toBe(false);
		expect(playSynth(def(), { ctx, dest: null })).toBe(false);
		expect(log).toEqual([]);
		expect(w.__soundLog).toEqual([]);
	});
});

describe('playSynth: segments and delay', () => {
	it('each segment starts at its own delay on top of the call delay (catches a segment delay that is dropped)', () => {
		const { ctx, dest, log } = fakeCtx();
		const two: SoundDef = { name: 'two', segments: [{ wave: 'sine', f0: 300, dur: 0.1, gain: 1 }, { wave: 'square', f0: 200, dur: 0.1, gain: 1, delay: 0.3 }] };
		playSynth(two, { ctx, dest, delay: 1 });
		expect(ofKind(log, 'osc.start').map((c) => c[1])).toEqual([11, 11.3]);
	});
});

describe('playSynth: noise', () => {
	it('builds ONE 1 s white-noise buffer lazily and shares it, band-passed at f0 and gliding to f1', () => {
		const { ctx, dest, log, buffersMade } = fakeCtx();
		expect(buffersMade()).toBe(0);
		const n: SoundDef = { name: 'hiss', segments: [{ wave: 'noise', f0: 2000, f1: 500, dur: 0.1, gain: 0.5 }] };
		playSynth(n, { ctx, dest });
		playSynth(n, { ctx, dest });
		expect(buffersMade()).toBe(1);
		expect(ofKind(log, 'filter.freq.set')[0]).toEqual(['filter.freq.set', 2000, 10]);
		expect(ofKind(log, 'filter.freq.ramp')[0]).toEqual(['filter.freq.ramp', 500, 10.1]);
		expect(ofKind(log, 'osc.start')).toEqual([]);
	});

	it('the buffer is one second long (sampleRate samples) and really is random (catches a silent or constant buffer)', () => {
		const made: { length: number; data: Float32Array }[] = [];
		const { ctx, dest } = fakeCtx();
		const orig = ctx.createBuffer.bind(ctx);
		(ctx as { createBuffer: unknown }).createBuffer = (c: number, l: number, r: number) => { const b = orig(c, l, r); made.push({ length: l, data: b.getChannelData(0) }); return b; };
		playSynth({ name: 'n', segments: [{ wave: 'noise', f0: 1000, dur: 0.05, gain: 1 }] }, { ctx, dest });
		expect(made[0].length).toBe(1000);
		expect(new Set(made[0].data).size).toBeGreaterThan(500);
		expect(Math.max(...made[0].data)).toBeLessThanOrEqual(1);
		expect(Math.min(...made[0].data)).toBeGreaterThanOrEqual(-1);
	});

	it('a noise longer than the buffer loops', () => {
		const { ctx, dest, log } = fakeCtx();
		const loops: boolean[] = [];
		const orig = ctx.createBufferSource.bind(ctx);
		(ctx as { createBufferSource: unknown }).createBufferSource = () => { const s = orig(); return new Proxy(s, { set(t, p, v) { if (p === 'loop') loops.push(v as boolean); (t as unknown as Record<string, unknown>)[p as string] = v; return true; } }); };
		playSynth({ name: 'long', segments: [{ wave: 'noise', f0: 500, dur: 1.5, gain: 1 }] }, { ctx, dest });
		playSynth({ name: 'short', segments: [{ wave: 'noise', f0: 500, dur: 0.5, gain: 1 }] }, { ctx, dest });
		expect(loops).toEqual([true, false]);
		expect(log.length).toBeGreaterThan(0);
	});
});

describe('playSynth: the 8-per-second limit and the log', () => {
	it('allows 8 per second per name, drops the 9th, allows again a second later, and counts names apart (catches no limit, a global limit, a limit that never reopens)', () => {
		let now = 0;
		const nowMs = () => now;
		const { ctx, dest, osc } = fakeCtx();
		let played = 0;
		for (let i = 0; i < 20; i++) { now = i * 10; if (playSynth(def({}, 'a'), { ctx, dest, nowMs })) played++; }
		expect(played).toBe(SYNTH_PER_SECOND);
		expect(playSynth(def({}, 'b'), { ctx, dest, nowMs })).toBe(true);
		now = 1005;
		expect(playSynth(def({}, 'a'), { ctx, dest, nowMs })).toBe(true);
		expect(osc().length).toBeGreaterThan(0);
	});

	it('pushes the name to window.__soundLog only when the sound really started', () => {
		const w = { __soundLog: [] as string[] };
		(globalThis as { window?: unknown }).window = w;
		let now = 0;
		const { ctx, dest } = fakeCtx();
		for (let i = 0; i < 10; i++) playSynth(def({}, 'pew'), { ctx, dest, nowMs: () => now++ });
		expect(w.__soundLog).toHaveLength(SYNTH_PER_SECOND);
		expect(new Set(w.__soundLog)).toEqual(new Set(['pew']));
	});

	it('works with no window at all (Node)', () => {
		const { ctx, dest } = fakeCtx();
		expect(() => playSynth(def(), { ctx, dest })).not.toThrow();
	});
});
