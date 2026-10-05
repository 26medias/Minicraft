import { WRAP_X, nearImageX } from '../world/coords';

/**
 * Render space (spec §C1): the renderer's continuous, unwrapped x. The player's x is canonical (0..512) and wraps at
 * the seam; the camera's render x is that plus 512 × lap, and the lap changes as the player crosses, so the camera
 * never jumps and clouds never pop. Everything placed in the world is drawn at its image nearest the camera.
 * On a non-wrap world it is the identity.
 */
export class RenderSpace {
	wraps = false;
	lap = 0;
	/** The camera's render x, as of the last track(). */
	camX = 0;

	/** A new world: no laps yet. */
	reset(wraps: boolean): void {
		this.wraps = wraps;
		this.lap = 0;
		this.camX = 0;
	}

	/** After the player's canonical x went from `prevX` to `nextX` in one tick: a jump of more than half the world is a seam crossing. */
	track(prevX: number, nextX: number): void {
		if (this.wraps) {
			const d = nextX - prevX;
			if (d < -WRAP_X / 2) this.lap++;
			else if (d > WRAP_X / 2) this.lap--;
		}
		this.camX = nextX + this.offset();
	}

	offset(): number {
		return this.lap * WRAP_X;
	}

	/** Where a game-space x is drawn: its image closest to the camera. */
	renderX(gameX: number): number {
		return nearImageX(gameX, this.camX, this.wraps); // A1: x + WRAP_X · round((ref − x) / WRAP_X), exact
	}

	/** Render x of chunk `cx`'s west edge, the image chosen by the chunk's centre. */
	chunkX(cx: number): number {
		return this.renderX(cx * 16 + 8) - 8;
	}
}

/** The one render space (the renderer, the overlays and the loop share it, like MOTION_UNIFORMS). */
export const RENDER_SPACE = new RenderSpace();
