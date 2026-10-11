/**
 * The world caps that the sieges of one world share (spec C section 9, C22): at most `wavesMax` waves at once, and `gateMax` gate models in
 * all. The live-mob cap (20) is not here: it reads the world total of the `MobBook`.
 *
 * A siege asks `canStart` when its countdown ends, `start` when its warning begins, and `end` when its wave ends in any way (won, lost,
 * dropped, released, left). A siege that already holds a slot may always ask again. A second wave gets the gates that are free, and at
 * least one. A single siege (solo) is never limited: `wavesMax` is at least 1 and no other wave holds a gate.
 *
 * Rules code: plain numbers, no clock.
 */
export type CapLimits = { wavesMax: number; gateMax: number };

export class Caps {
	/** Owner id -> gate models the wave holds. */
	private readonly waves = new Map<number, number>();

	constructor(private readonly limits: CapLimits) {}

	/** May this owner's wave begin now? */
	canStart(owner: number): boolean {
		return this.waves.has(owner) || this.waves.size < this.limits.wavesMax;
	}

	start(owner: number): void {
		if (!this.waves.has(owner)) this.waves.set(owner, 0);
	}

	/** Gate models this owner may use: the free ones, and at least one. */
	gatesFree(owner: number): number {
		let used = 0;
		for (const [id, n] of this.waves) if (id !== owner) used += n;
		return Math.max(1, this.limits.gateMax - used);
	}

	setGates(owner: number, n: number): void {
		if (this.waves.has(owner)) this.waves.set(owner, n);
	}

	end(owner: number): void {
		this.waves.delete(owner);
	}

	/** Waves that hold a slot now (for tests). */
	running(): number {
		return this.waves.size;
	}
}
