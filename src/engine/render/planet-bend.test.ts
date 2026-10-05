import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PLANET_BEND_GLSL, PLANET_UNIFORMS, bendMargin, bendPoint, installPlanetBend, wirePlanet } from './planet-bend';
import { curveFor, squashFor } from '../world/planet-view';

const f32 = Math.fround;
const o = () => ({ x: 0, y: 0, z: 0 });

/** The form spec §C2 forbids, evaluated in float32: C + (R + hp)(sinθ·ô, cosθ). */
function literal(p: { x: number; y: number; z: number }, cam: { x: number; y: number; z: number }, curve: number) {
	const R = f32(1 / curve), ox = f32(p.x - cam.x), oz = f32(p.z - cam.z), d = f32(Math.sqrt(f32(ox * ox + oz * oz)));
	const r = f32(R + f32(p.y - 120)), th = f32(d / r), k = d === 0 ? 0 : f32(f32(r * f32(Math.sin(th))) / d);
	return { x: f32(cam.x + f32(ox * k)), y: f32(f32(120 - R) + f32(r * f32(Math.cos(th)))), z: f32(cam.z + f32(oz * k)) };
}

// Whole-line matches: a substring test would pass on a misspelled `#define PLANET_BEND_ON`.
const DEFINE = /^#define PLANET_BEND[ \t]*$/m, IFDEF = /^#ifdef PLANET_BEND[ \t]*$/m;

const resolve = (s: string): string =>
	s.replace(/^[ \t]*#include +<([\w./]+)>/gm, (_, n: string) => resolve((THREE.ShaderChunk as unknown as Record<string, string>)[n]));

describe('planetBend twin', () => {
	it('is exactly the identity when curve and squash are 0', () => {
		expect(bendPoint({ x: 10.25, y: 50.5, z: 7 }, { x: 0, y: 130, z: 0 }, 0, 0, o())).toEqual({ x: 10.25, y: 50.5, z: 7 });
	});

	it('stays exact in float32 just above sea level, where the literal formula cancels (low-h case)', () => {
		const h = 0.05, cam = { x: 300.5, y: 120 + h, z: 200.5 }, k = curveFor(h);
		for (const [dx, dy, dz] of [[3, -1, 0], [5, -2, 3], [6, -1.2, 0]]) {
			const p = { x: cam.x + dx, y: cam.y + dy, z: cam.z + dz };
			const exact = bendPoint(p, cam, k, 0, o());
			const f = bendPoint(p, cam, k, 0, o(), f32);
			expect(Math.hypot(f.x - exact.x, f.y - exact.y, f.z - exact.z)).toBeLessThan(0.001);
		}
		// The instrument goes red on the forbidden form: 2.5e-2 block at h = 0.05.
		const p = { x: cam.x + 3, y: cam.y - 1, z: cam.z };
		const e = bendPoint(p, cam, k, 0, o()), l = literal(p, cam, k);
		expect(Math.hypot(l.x - e.x, l.y - e.y, l.z - e.z)).toBeGreaterThan(0.001);
	});

	it('moves nothing within reach (6 blocks) by 0.05 block or more, at any eye height 121–601', () => {
		let worst = 0;
		for (let ey = 121; ey <= 601; ey += 1) {
			const k = curveFor(ey - 120), sq = squashFor(ey, 256), cam = { x: 0, y: ey, z: 0 };
			for (let dx = -6; dx <= 6; dx += 0.5) for (let dy = -6; dy <= 6; dy += 0.5) for (let dz = -6; dz <= 6; dz += 0.5) {
				if (Math.hypot(dx, dy, dz) > 6) continue;
				const y = ey + dy;
				if (y < 0 || y > 256) continue; // only cells that can hold a block
				const q = bendPoint({ x: dx, y, z: dz }, cam, k, sq, o());
				worst = Math.max(worst, Math.hypot(q.x - dx, q.y - y, q.z - dz));
			}
		}
		expect(worst).toBeLessThan(0.05); // measured 0.0439 at eye y 256
	});

	it('reduces to y − d²/2R for a large radius', () => {
		const k = curveFor(10), q = bendPoint({ x: 88, y: 120, z: 0 }, { x: 0, y: 130, z: 0 }, k, 0, o());
		expect(120 - q.y).toBeCloseTo((88 * 88 * k) / 2, 2);
	});

	it('bendMargin bounds the displacement at a distance', () => {
		const k = curveFor(480), sq = squashFor(601.6, 256), cam = { x: 0, y: 601.6, z: 0 };
		for (const d of [50, 150, 240]) for (const y of [0, 120, 256]) {
			const q = bendPoint({ x: d, y, z: 0 }, cam, k, sq, o());
			expect(Math.hypot(q.x - d, q.y - y)).toBeLessThanOrEqual(bendMargin(d, k, sq) + 1e-9);
		}
		expect(bendMargin(100, 0, 0)).toBe(0);
	});
});

describe('PLANET_BEND_GLSL (the shader that ships; the twin cannot see it)', () => {
	it('is the stable form: no cos, the 2r·sin²(θ/2) drop, the small-angle series', () => {
		expect(PLANET_BEND_GLSL).not.toContain('cos(');
		expect(PLANET_BEND_GLSL).toContain('2.0 * rk / uCurve * s * s');
		expect(PLANET_BEND_GLSL).toContain('th < 0.1');
	});
});

describe('installPlanetBend', () => {
	it('declares planetBend once, before main, in every built-in vertex shader, never in a fragment shader', () => {
		installPlanetBend();
		installPlanetBend(); // idempotent
		for (const name of ['basic', 'points', 'lambert', 'standard', 'depth'] as const) {
			const lib = (THREE.ShaderLib as unknown as Record<string, { vertexShader: string; fragmentShader: string }>)[name];
			const v = resolve(lib.vertexShader), frag = resolve(lib.fragmentShader);
			expect(v.split('vec3 planetBend(').length - 1).toBe(1);
			expect(v.indexOf('vec3 planetBend(')).toBeLessThan(v.indexOf('void main()'));
			// Without the define every material takes the #else (flat) branch and the planet never bends.
			const def = v.search(DEFINE), guard = v.search(IFDEF);
			expect(def).toBeGreaterThan(-1);
			expect(guard).toBeGreaterThan(-1);
			expect(def).toBeLessThan(v.indexOf('void main()'));
			expect(def).toBeLessThan(guard);
			expect(v).toContain('planetBend( ( modelMatrix * mvPosition ).xyz )');
			expect(v).toContain('if ( uCurve == 0.0 && uSquash == 0.0 ) mvPosition = modelViewMatrix * mvPosition;');
			expect(v).toContain('mvPosition = instanceMatrix * mvPosition'); // instancing branch kept (area glow)
			expect(frag).not.toContain('uCurve');
		}
	});

	it('leaves the vertex shaders that include project_vertex without the declarations flat (they must still compile)', () => {
		installPlanetBend();
		// cube/equirect/backgroundCube (env and background) and distanceRGBA (point-light shadows) have no
		// logdepthbuf_pars_vertex: an unguarded planetBend call there is an undeclared identifier.
		for (const name of ['cube', 'equirect', 'backgroundCube', 'distanceRGBA'] as const) {
			const v = resolve((THREE.ShaderLib as unknown as Record<string, { vertexShader: string }>)[name].vertexShader);
			expect(v).not.toContain('#define PLANET_BEND');
			const call = v.indexOf('planetBend('), guard = v.search(IFDEF);
			expect(guard).toBeGreaterThan(-1);
			expect(call).toBeGreaterThan(guard);
			expect(v.slice(v.indexOf('#else', call), v.indexOf('#endif', call))).toContain('mvPosition = modelViewMatrix * mvPosition;');
		}
		const basic = resolve(THREE.ShaderLib.basic.vertexShader);
		const def = basic.search(DEFINE), guard = basic.search(IFDEF);
		expect(def).toBeGreaterThan(-1);
		expect(guard).toBeGreaterThan(-1);
		expect(def).toBeLessThan(guard);
	});
});

describe('wirePlanet', () => {
	it('chains after an existing hook and hands the shared uniforms over; squash false gets its own zero', () => {
		const m = new THREE.MeshBasicMaterial();
		let prevRan = false;
		m.onBeforeCompile = () => { prevRan = true; };
		wirePlanet(m, { squash: false });
		const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: '' };
		m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
		expect(prevRan).toBe(true);
		expect(shader.uniforms.uCurve).toBe(PLANET_UNIFORMS.uCurve);
		expect(shader.uniforms.uSpace).toBe(PLANET_UNIFORMS.uSpace);
		expect(shader.uniforms.uLimb).toBe(PLANET_UNIFORMS.uLimb);
		expect(shader.uniforms.uSquash).not.toBe(PLANET_UNIFORMS.uSquash);
		expect(shader.uniforms.uSquash.value).toBe(0);
		const t = new THREE.MeshBasicMaterial();
		wirePlanet(t, { squash: true });
		const s2 = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: '' };
		t.onBeforeCompile(s2 as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
		expect(s2.uniforms.uSquash).toBe(PLANET_UNIFORMS.uSquash);
	});

	it('keeps program cache keys apart: wired vs unwired, and wired materials with different hooks', () => {
		// three shares a program between materials whose keys match; GL uniforms live in the program, so an
		// unwired material sharing a wired one's program would draw with its uCurve.
		const plain = new THREE.MeshBasicMaterial(), wired = new THREE.MeshBasicMaterial();
		wirePlanet(wired, { squash: true });
		expect(wired.customProgramCacheKey()).not.toBe(plain.customProgramCacheKey());
		const graded = new THREE.MeshBasicMaterial();
		graded.onBeforeCompile = (sh) => { sh.fragmentShader += '\n// graded'; };
		wirePlanet(graded, { squash: true });
		expect(graded.customProgramCacheKey()).not.toBe(wired.customProgramCacheKey());
		// A helper's own key (motion.ts chain) is kept, with the planet suffix.
		const chunk = new THREE.MeshLambertMaterial();
		chunk.customProgramCacheKey = () => 'chunk-plain';
		wirePlanet(chunk, { squash: true });
		expect(chunk.customProgramCacheKey()).toBe('chunk-plain|planet');
	});
});
