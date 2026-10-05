import { describe, expect, it } from 'vitest';
import { makeLoop } from './test-loop';
import { STREAM_PAUSE_EYE_Y } from '../engine/world/planet-view';

describe('streaming on a planet world', () => {
	it('enqueues no new chunk while the eye is above STREAM_PAUSE_EYE_Y, and resumes below it', () => {
		const { player, tick, mounts } = makeLoop({ seed: 3, genVersion: 3 });
		player.flying = true;
		player.ceiling = 600;
		player.position = [256.5, 500, 256.5]; // before the first tick: nothing is mounted yet
		for (let i = 0; i < 60; i++) tick(1 / 60);
		expect(player.eyePosition()[1]).toBeGreaterThan(STREAM_PAUSE_EYE_Y);
		expect(mounts()).toBe(0);
		player.position = [256.5, 140, 256.5];
		for (let i = 0; i < 60; i++) tick(1 / 60);
		expect(mounts()).toBeGreaterThan(0);
	});

	it('streams again as soon as he dives, while the eye is still above STREAM_PAUSE_EYE_Y', () => {
		const { player, cam, keys, tick, mounts } = makeLoop({ seed: 3, genVersion: 3 });
		player.flying = true;
		player.ceiling = 600;
		player.position = [256.5, 500, 256.5];
		for (let i = 0; i < 30; i++) tick(1 / 60); // hovering: paused
		expect(mounts()).toBe(0);
		cam.pitch = -Math.PI / 2 + 0.02; // straight down
		keys.forward = true;
		for (let i = 0; i < 60; i++) tick(1 / 60);
		expect(player.vy).toBeLessThan(0);
		expect(player.eyePosition()[1]).toBeGreaterThan(STREAM_PAUSE_EYE_Y);
		expect(mounts()).toBeGreaterThan(0);
	});
});
