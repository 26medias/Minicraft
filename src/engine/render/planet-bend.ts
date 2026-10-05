import * as THREE from 'three';
import { SEA_Y } from '../world/planet-view';

/**
 * Planet curvature (spec §C2). One global patch of three's project_vertex bends every built-in material's
 * vertices around the camera onto a sphere, between the model and the view matrix. Its uniforms are 0 =
 * identity: a material that is not wired (the sun quad), and every non-wrap world, stays flat. Wired
 * materials share these objects, so one write per frame (PlanetFrame) moves them all.
 */
export const PLANET_UNIFORMS = {
	/** 1/R (spec §C2); 0 = flat. */
	uCurve: { value: 0 },
	/** 1 − v, the vertical squash of heights above sea; 0 = none. */
	uSquash: { value: 0 },
	/** 0 = sky, 1 = space (sky.ts skyColor). */
	uSpace: { value: 0 },
	/** The planet's apparent radius seen from the camera, in radians from straight down (sky.ts halo). */
	uLimb: { value: Math.PI / 2 },
};

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/**
 * `planetBend(w)`: world position → bent world position. Stable form (spec §C2): the vertical drop is
 * 2r·sin²(θ/2) and the horizontal scale sinθ/θ, with series below θ = 0.1 (a GPU sin is not exact near 0),
 * so nothing cancels near sea level. `bendPoint` below is its twin; keep the two in step.
 */
export const PLANET_BEND_GLSL = /* glsl */ `
uniform float uCurve;
uniform float uSquash;
vec3 planetBend( vec3 w ) {
	float hRaw = w.y - ${SEA_Y.toFixed(1)};
	float y = w.y - hRaw * uSquash;
	if ( uCurve <= 0.0 ) return vec3( w.x, y, w.z );
	vec2 o = w.xz - cameraPosition.xz;
	float rk = max( 0.05, 1.0 + hRaw * ( 1.0 - uSquash ) * uCurve );
	float th = length( o ) * uCurve / rk;
	float s, sinc;
	if ( th < 0.1 ) {
		float x = 0.5 * th, x2 = x * x;
		s = x * ( 1.0 - x2 / 6.0 + x2 * x2 / 120.0 );
		float t2 = th * th;
		sinc = 1.0 - t2 / 6.0 + t2 * t2 / 120.0;
	} else {
		s = sin( 0.5 * th );
		sinc = sin( th ) / th;
	}
	y -= 2.0 * rk / uCurve * s * s;
	return vec3( cameraPosition.x + o.x * sinc, y, cameraPosition.z + o.y * sinc );
}
`;

const MARK = '// planet-bend';

/**
 * Patches the shared shader chunks; call before any material compiles (renderer.ts does, at import).
 * The declarations go in logdepthbuf_pars_vertex: it is in every built-in material's vertex shader (points
 * too, which has no batching chunk) and in no fragment shader. It also defines PLANET_BEND, which guards
 * the call: three's cube, equirect, backgroundCube and distanceRGBA (point-light shadow) vertex shaders
 * include project_vertex without logdepthbuf_pars_vertex, and must keep compiling, flat. Idempotent.
 */
export function installPlanetBend(): void {
	const C = THREE.ShaderChunk as unknown as Record<string, string>;
	if (C.project_vertex.includes(MARK)) return;
	const old = 'mvPosition = modelViewMatrix * mvPosition;';
	if (!C.project_vertex.includes(old)) throw new Error('installPlanetBend: three’s project_vertex changed');
	C.logdepthbuf_pars_vertex += `\n${MARK}\n#define PLANET_BEND\n${PLANET_BEND_GLSL}`;
	// Uniforms at 0 (every unwired material, every non-wrap world) keep three's own line exactly: viewMatrix ·
	// (modelMatrix · p) is not bit-identical to modelViewMatrix · p (gate 2 measured 1–2 px of 262 k).
	C.project_vertex = C.project_vertex.replace(old, `${MARK}
#ifdef PLANET_BEND
	if ( uCurve == 0.0 && uSquash == 0.0 ) mvPosition = modelViewMatrix * mvPosition;
	else mvPosition = viewMatrix * vec4( planetBend( ( modelMatrix * mvPosition ).xyz ), 1.0 );
#else
	${old}
#endif`);
}

/** A squash uniform that stays 0, for materials that bend but are not squashed (avatars). */
const NO_SQUASH = { value: 0 };

/**
 * Give a material the planet uniforms, after whatever onBeforeCompile it already has. `squash: false` for
 * things that are not attached to terrain (avatars), so a friend flying beside you is not drawn far below
 * you.
 *
 * The program cache key keeps what it was and adds '|planet'. three keys programs on onBeforeCompile's
 * source by default, which after this is the same closure for every wired material: without the old key,
 * two wired materials with different hooks (graded or not) would share one program. Without the suffix, a
 * wired and an unwired material could share one, and the unwired one, which never uploads uCurve, would
 * draw with the wired one's last value (GL uniforms live in the program). Call it after any helper that
 * sets its own customProgramCacheKey (motion.ts), or that helper drops the suffix.
 */
export function wirePlanet(m: THREE.Material, opts: { squash: boolean }): void {
	const prev = m.onBeforeCompile;
	const prevKey = m.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey
		? () => prev.toString()
		: m.customProgramCacheKey.bind(m);
	m.customProgramCacheKey = () => `${prevKey()}|planet`;
	m.onBeforeCompile = (shader: Shader, renderer: THREE.WebGLRenderer) => {
		prev.call(m, shader, renderer);
		shader.uniforms.uCurve = PLANET_UNIFORMS.uCurve;
		shader.uniforms.uSquash = opts.squash ? PLANET_UNIFORMS.uSquash : NO_SQUASH;
		shader.uniforms.uSpace = PLANET_UNIFORMS.uSpace;
		shader.uniforms.uLimb = PLANET_UNIFORMS.uLimb;
	};
}

export type V3 = { x: number; y: number; z: number };

/** TS twin of planetBend, same branches. `fr` = Math.fround emulates the GPU's float32 (tests). Writes and returns `out`. */
export function bendPoint(p: V3, cam: V3, curve: number, squash: number, out: V3, fr: (n: number) => number = (n) => n): V3 {
	const hRaw = fr(p.y - SEA_Y);
	let y = fr(p.y - fr(hRaw * squash));
	if (!(curve > 0)) { out.x = p.x; out.y = y; out.z = p.z; return out; }
	const ox = fr(p.x - cam.x), oz = fr(p.z - cam.z);
	const rk = Math.max(0.05, fr(1 + fr(fr(hRaw * fr(1 - squash)) * curve)));
	const th = fr(fr(fr(Math.sqrt(fr(fr(ox * ox) + fr(oz * oz)))) * curve) / rk);
	let s: number, sinc: number;
	if (th < 0.1) {
		const x = fr(0.5 * th), x2 = fr(x * x);
		s = fr(x * fr(1 - fr(x2 / 6) + fr(fr(x2 * x2) / 120)));
		const t2 = fr(th * th);
		sinc = fr(1 - fr(t2 / 6) + fr(fr(t2 * t2) / 120));
	} else {
		s = fr(Math.sin(fr(0.5 * th)));
		sinc = fr(fr(Math.sin(th)) / th);
	}
	y = fr(y - fr(fr(fr(2 * rk) / curve) * fr(s * s)));
	out.x = fr(cam.x + fr(ox * sinc));
	out.y = y;
	out.z = fr(cam.z + fr(oz * sinc));
	return out;
}

/** Upper bound of how far the bend moves a vertex `dist` blocks (horizontally) from the camera: drop + shrink + squash of the tallest column. */
export function bendMargin(dist: number, curve: number, squash: number): number {
	const squashPart = squash * 136; // y 256 is 136 above sea
	if (!(curve > 0)) return squashPart;
	// The deepest vertex (y 0) bends most: its sphere radius is R − 120·(1 − squash). Drop ≤ d²/2r, shrink ≤ d·θ²/6.
	const rMin = Math.max(0.05 / curve, 1 / curve - 120 * (1 - squash));
	const drop = (dist * dist) / (2 * rMin);
	const shrink = dist * Math.min(1, (dist / rMin) ** 2 / 6);
	return drop + shrink + squashPart + 1;
}
