/**
 * Planet worlds (docs/planet.md, spec §C): the numbers behind the picture. Pure and three-free, so the
 * renderer, the player and the tests share one definition. Gameplay never reads these except the
 * ceiling and the vertical fly boost.
 */

/** Sea level of every wrap world (gens 3 and 4). */
export const SEA_Y = 120;
/** Horizon budget: from any height the visible arc is at most this many blocks (< 256, half the world). ≥ 205 keeps the reach invariant. */
export const PLANET_L = 230;
/** Feet ceiling on a wrap world with far land on (otherwise height + 56). */
export const PLANET_CEILING = 600;
/** Mining reach from the eye (loop.ts REACH). Squash waits until nothing is within it. */
export const PLANET_REACH = 6;
/** The far land flattens to the sea top between these horizontal distances, so its edge never shows above the limb. */
export const FLATTEN_FROM = PLANET_L - 40;
export const FLATTEN_TO = 240;
/** Fog at walking height: today's values (renderer.ts FOG_NEAR / FOG_FAR). */
export const FOG_GROUND = { near: 40, far: 88 } as const;
/** Vertical fly boost: ×1 up to BOOST_FROM, then +1 per BOOST_SCALE blocks, at most BOOST_MAX. */
export const BOOST_FROM = 150;
export const BOOST_SCALE = 40;
export const BOOST_MAX = 8;
/** Above this eye height a wrap world stops enqueuing new chunks: the far land covers the ground (gate-2 engine N4). */
export const STREAM_PAUSE_EYE_Y = 450;

const smooth = (a: number, b: number, x: number) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/** The radius whose horizon arc from height h above sea is PLANET_L: R·acos(R/(R+h)) = L. Infinity at or below sea level. */
export function radiusFor(h: number): number {
	if (!(h > 0)) return Infinity;
	// The arc grows with R (→ √(2Rh) for large R), so bisect on a log scale.
	const f = (R: number) => R * Math.acos(R / (R + h)) - PLANET_L;
	let lo = 1e-3, hi = 1e12;
	if (f(hi) < 0) return Infinity;
	for (let i = 0; i < 100; i++) {
		const m = Math.sqrt(lo * hi);
		if (f(m) > 0) hi = m;
		else lo = m;
	}
	return hi;
}

/** 1/R: the bend's uniform. 0 means flat (spec §C2: 0 is the identity). */
export function curveFor(h: number): number {
	const R = radiusFor(h);
	return Number.isFinite(R) ? 1 / R : 0;
}

/** 1 − v: 0 while any block (y < height) can be within reach of the eye, rising smoothly to 0.75 at the ceiling eye. */
export function squashFor(eyeY: number, worldHeight: number): number {
	const start = worldHeight + PLANET_REACH + 2;
	if (!(eyeY > start)) return 0;
	const t = Math.min(1, (eyeY - start) / (PLANET_CEILING + 1.6 - start));
	return 0.75 * t * t * (3 - 2 * t);
}

/** Low-pass of the camera height (τ 0.5 s) so a jump does not make the horizon breathe; a move of more than 32 blocks snaps. */
export function smoothHeight(prev: number, y: number, dt: number): number {
	if (!Number.isFinite(prev) || Math.abs(y - prev) > 32) return y;
	return prev + (y - prev) * (1 - Math.exp(-dt / 0.5));
}

/** Straight-line distance from height h to the sea-level limb. Infinity when flat. */
export function limbDistance(h: number): number {
	const R = radiusFor(h);
	return Number.isFinite(R) ? Math.sqrt((R + h) * (R + h) - R * R) : Infinity;
}

/** Angle between straight down and the limb (the planet's apparent radius); π/2 when flat. */
export function limbAngle(h: number): number {
	const R = radiusFor(h);
	return Number.isFinite(R) ? Math.asin(R / (R + h)) : Math.PI / 2;
}

/**
 * The pinned fog curve (spec §C3): today's 40/88 up to h = 40 (y 160). By h = 120, near is 0.75 × and far is
 * 1.5 × the limb distance + 64, so the globe is clear and only its rim hazes.
 */
export function fogFor(h: number): { near: number; far: number } {
	const t = smooth(40, 120, h);
	if (t === 0) return { near: FOG_GROUND.near, far: FOG_GROUND.far };
	const limb = limbDistance(h);
	return {
		near: FOG_GROUND.near + (0.75 * limb - FOG_GROUND.near) * t,
		far: FOG_GROUND.far + (1.5 * limb + 64 - FOG_GROUND.far) * t,
	};
}

/** Camera far plane: today's 500, or just past the fog when that is further. */
export function farPlaneFor(h: number): number {
	return Math.max(500, fogFor(h).far * 1.15);
}

/** Camera near plane: 0.1 while anything can be within reach, 0.5 above (better depth precision for the globe). */
export function nearPlaneFor(eyeY: number, worldHeight: number): number {
	return eyeY > worldHeight + PLANET_REACH + 2 ? 0.5 : 0.1;
}

/** 0 = sky, 1 = space: the sky fades between y 270 and 520. */
export function spaceFor(eyeY: number): number {
	return smooth(270, 520, eyeY);
}

/** Feet ceiling: PLANET_CEILING on a wrap world with far land on, else today's height + 56. */
export function ceilingFor(wraps: boolean, farLand: boolean, height: number): number {
	return wraps && farLand ? PLANET_CEILING : height + 56;
}

/** Vertical fly-speed multiplier on planet worlds, flying straight up or down (horizontal speed is never boosted). */
export function verticalBoost(y: number): number {
	if (!(y > BOOST_FROM)) return 1;
	return Math.min(BOOST_MAX, 1 + (y - BOOST_FROM) / BOOST_SCALE);
}

/**
 * The boost for a flight direction whose (unit) vertical part is `iy`: all of verticalBoost straight up or down,
 * almost none on a shallow glide (weighted by iy⁴), so a diagonal flight lands where he aims (gate-2 kid N2).
 * Measured from y 600 at tier 2 to the ground (y 140): a 20° glide lands at 94 % of the aimed distance (iy² gave
 * 67 %); straight up still takes 11.5 s.
 */
export function flyBoost(y: number, iy: number): number {
	const b = verticalBoost(y);
	if (b === 1) return 1;
	const s = iy * iy;
	return 1 + (b - 1) * s * s;
}
