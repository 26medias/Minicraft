import { beforeEach, describe, expect, it } from 'vitest';
import { RENDER_SPACE } from './render-space';

describe('RenderSpace', () => {
	beforeEach(() => RENDER_SPACE.reset(true));

	it('counts a lap when the player crosses the seam, so the camera never jumps', () => {
		RENDER_SPACE.track(511.5, 511.9);
		const before = 511.9 + RENDER_SPACE.offset();
		RENDER_SPACE.track(511.9, 0.1); // walked east across x = 0
		const after = 0.1 + RENDER_SPACE.offset();
		expect(RENDER_SPACE.lap).toBe(1);
		expect(Math.abs(after - before)).toBeLessThan(0.5);
		RENDER_SPACE.track(0.1, 511.8); // and back west
		expect(RENDER_SPACE.lap).toBe(0);
	});

	it('draws a game-space x at the image nearest the camera', () => {
		RENDER_SPACE.track(511.5, 511.5);
		expect(RENDER_SPACE.renderX(0)).toBe(512); // chunk 0 seen from x 511.5 is just east
		expect(RENDER_SPACE.renderX(500)).toBe(500);
		expect(RENDER_SPACE.chunkX(0)).toBe(512);
		expect(RENDER_SPACE.chunkX(31)).toBe(496);
		RENDER_SPACE.track(511.5, 0.5); // crossed: lap 1, camera render x 512.5
		expect(RENDER_SPACE.renderX(0)).toBe(512);
		expect(RENDER_SPACE.renderX(511)).toBe(511);
	});

	it('is the identity on a non-wrap world, even across a 300-block teleport', () => {
		RENDER_SPACE.reset(false);
		RENDER_SPACE.track(400, 100);
		expect(RENDER_SPACE.lap).toBe(0);
		expect(RENDER_SPACE.offset()).toBe(0);
		expect(RENDER_SPACE.renderX(0)).toBe(0);
		expect(RENDER_SPACE.chunkX(31)).toBe(496);
	});
});
