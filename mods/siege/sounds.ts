/**
 * Synthesized sounds (spec B 5.4): rows of tone, glide and noise segments that the engine plays. No audio files.
 * `SOUND` holds the names the rules play. The blast of the treasure reuses the engine's `tnt` sound.
 */
import type { SoundDef } from '../../src/mods/types';

export const SOUND = {
	horn: 'siege_horn',
	fanfare: 'siege_fanfare',
	shot: 'shot',
	hit: 'mob_hit',
	pop: 'mob_pop',
	lost: 'treasure_lost',
} as const;

export function siegeSounds(): SoundDef[] {
	return [
		// Two low notes, 0.6 s in all: the wave is coming.
		{ name: SOUND.horn, segments: [
			{ wave: 'sawtooth', f0: 110, dur: 0.28, gain: 0.5 },
			{ wave: 'sawtooth', f0: 82, dur: 0.3, gain: 0.5, delay: 0.3 },
		] },
		// Four rising notes: the wave is won.
		{ name: SOUND.fanfare, segments: [
			{ wave: 'square', f0: 523, dur: 0.14, gain: 0.22 },
			{ wave: 'square', f0: 659, dur: 0.14, gain: 0.22, delay: 0.15 },
			{ wave: 'square', f0: 784, dur: 0.14, gain: 0.22, delay: 0.3 },
			{ wave: 'square', f0: 1047, dur: 0.3, gain: 0.25, delay: 0.45 },
		] },
		// A short noise puff and a falling tone.
		{ name: SOUND.shot, segments: [
			{ wave: 'noise', f0: 2400, dur: 0.05, gain: 0.25 },
			{ wave: 'sine', f0: 620, f1: 220, dur: 0.09, gain: 0.3 },
		] },
		// A quiet tick.
		{ name: SOUND.hit, segments: [
			{ wave: 'noise', f0: 1600, dur: 0.03, gain: 0.12 },
		] },
		// A rising chirp with a little noise: the mob turns to smoke.
		{ name: SOUND.pop, segments: [
			{ wave: 'sine', f0: 300, f1: 900, dur: 0.12, gain: 0.3 },
			{ wave: 'noise', f0: 3000, dur: 0.1, gain: 0.15, delay: 0.02 },
		] },
		// One short low note. Neutral on purpose: the treasure fell, nobody is in trouble.
		{ name: SOUND.lost, segments: [
			{ wave: 'sine', f0: 180, f1: 150, dur: 0.35, gain: 0.35 },
		] },
	];
}
