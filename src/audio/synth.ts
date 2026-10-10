import type { SoundDef, SoundSegment } from '../mods/types';
import { audioContext, bus } from './engine';

/**
 * Sounds made from data (siege spec B §4, ruling B3): a pack `SoundDef` is a few segments of tone, glide or noise, played
 * with Web Audio on the sounds bus. No files. Segment shapes:
 *  - `sine | square | sawtooth`: an oscillator at `f0` Hz, gliding to `f1` with an exponential ramp.
 *  - `noise`: a shared 1 s white-noise buffer through a band-pass filter centred on `f0` (gliding to `f1`): low is a rumble, high is a hiss.
 * Each segment has an attack of a few ms and an exponential decay to silence over `dur` seconds, starting `delay` seconds in.
 */

/** At most this many plays of one sound name in any one second; the rest are dropped. */
export const SYNTH_PER_SECOND = 8;
const WINDOW_MS = 1000;
const NOISE_SECONDS = 1;
const ATTACK_S = 0.008;
const FLOOR = 0.0001;
const NOISE_Q = 0.7;
const END_PAD_S = 0.03;

/** The part of the Web Audio API the synth touches, so a test can pass a recording fake (and Node never makes a sound). */
export type SynthContext = Pick<AudioContext, 'currentTime' | 'sampleRate' | 'createOscillator' | 'createGain' | 'createBufferSource' | 'createBuffer' | 'createBiquadFilter'>;

export type SynthOpts = {
	/** On top of the segments' own gains (distance falloff, `sound.play(..., { gain })`). Zero or less plays nothing. */
	gain?: number;
	/** Seconds to wait before the first segment. */
	delay?: number;
	/** Tests only: the context, the node to connect to, and the clock for the 8-per-second limit (ms). */
	ctx?: SynthContext | null;
	dest?: AudioNode | null;
	nowMs?: () => number;
};

const recent = new Map<string, number[]>();
let noise: { ctx: SynthContext; buffer: AudioBuffer } | null = null;

/** The 8-per-second limit: true (and counted) when `name` may play now. */
function allow(name: string, now: number): boolean {
	const times = recent.get(name) ?? [];
	while (times.length && now - times[0] >= WINDOW_MS) times.shift();
	if (times.length >= SYNTH_PER_SECOND) {
		recent.set(name, times);
		return false;
	}
	times.push(now);
	recent.set(name, times);
	return true;
}

/** Forget the rate limit (tests). */
export function resetSynth(): void {
	recent.clear();
	noise = null;
}

/** One second of white noise, built on the first noise segment and then reused (per context). */
function noiseBuffer(ctx: SynthContext): AudioBuffer {
	if (noise && noise.ctx === ctx) return noise.buffer;
	const length = Math.max(1, Math.round(ctx.sampleRate * NOISE_SECONDS));
	const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
	const data = buffer.getChannelData(0);
	for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
	noise = { ctx, buffer };
	return buffer;
}

function segment(ctx: SynthContext, dest: AudioNode, seg: SoundSegment, t0: number, gain: number): void {
	const dur = Math.max(0.01, seg.dur);
	const peak = Math.max(FLOOR * 2, seg.gain * gain);
	const env = ctx.createGain();
	env.gain.setValueAtTime(FLOOR, t0);
	env.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(ATTACK_S, dur / 4));
	env.gain.exponentialRampToValueAtTime(FLOOR, t0 + dur);
	const f0 = Math.max(1, seg.f0);
	const f1 = seg.f1 === undefined ? undefined : Math.max(1, seg.f1);
	if (seg.wave === 'noise') {
		const src = ctx.createBufferSource();
		src.buffer = noiseBuffer(ctx);
		src.loop = dur > NOISE_SECONDS;
		const filter = ctx.createBiquadFilter();
		filter.type = 'bandpass';
		filter.Q.value = NOISE_Q;
		filter.frequency.setValueAtTime(f0, t0);
		if (f1 !== undefined) filter.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
		src.connect(filter).connect(env).connect(dest);
		src.start(t0);
		src.stop(t0 + dur + END_PAD_S);
		return;
	}
	const osc = ctx.createOscillator();
	osc.type = seg.wave; // 'sine' | 'square' | 'sawtooth'
	osc.frequency.setValueAtTime(f0, t0);
	if (f1 !== undefined) osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
	osc.connect(env).connect(dest);
	osc.start(t0);
	osc.stop(t0 + dur + END_PAD_S);
}

/** Plays a sound now. Returns true when it started (a no-audio browser, a zero gain or the 8-per-second limit give false). */
export function playSynth(def: SoundDef, opts: SynthOpts = {}): boolean {
	const gain = opts.gain ?? 1;
	if (!(gain > 0)) return false;
	const ctx = opts.ctx === undefined ? audioContext() : opts.ctx;
	const dest = opts.dest === undefined ? bus('sfx') : opts.dest;
	if (!ctx || !dest) return false;
	if (!allow(def.name, (opts.nowMs ?? (() => performance.now()))())) return false;
	const t = ctx.currentTime + Math.max(0, opts.delay ?? 0);
	for (const seg of def.segments) segment(ctx, dest, seg, t + Math.max(0, seg.delay ?? 0), gain);
	if (typeof window !== 'undefined') window.__soundLog?.push(def.name);
	return true;
}
