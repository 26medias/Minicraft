import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installRadialFog } from './radial-fog';
import { SKY_GLSL, SkyDome, applyGrade, installSkyFog } from './sky';
import { PLANET_UNIFORMS } from './planet-bend';

describe('sky fog', () => {
	it('fog fades to the sky colour along the view ray, not to the flat fog colour', () => {
		installRadialFog();
		installSkyFog();
		const C = THREE.ShaderChunk;
		expect(C.fog_fragment).toContain('skyColor( normalize( vFogDir ) )');
		expect(C.fog_fragment).not.toContain('fogColor, fogFactor');
		expect(C.fog_pars_fragment).toContain('vec3 skyColor( vec3 dir )');
		expect(C.fog_vertex).toContain('vFogDir = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz');
		expect(C.fog_vertex).toContain('length( mvPosition.xyz )'); // radial fog still in place
		installSkyFog(); // idempotent
		expect(C.fog_pars_fragment.match(/vec3 skyColor/g)).toHaveLength(1);
		expect(C.fog_vertex.match(/vFogDir =/g)).toHaveLength(1);
	});

	it('the dome paints the same skyColor, behind everything, around the camera', () => {
		const scene = new THREE.Scene();
		const dome = new SkyDome(scene);
		const m = dome.mesh.material as THREE.ShaderMaterial;
		expect(m.fragmentShader).toContain('skyColor( normalize( vDir ) )');
		expect(m.depthTest).toBe(false);
		expect(m.depthWrite).toBe(false);
		expect(m.side).toBe(THREE.BackSide);
		expect(dome.mesh.renderOrder).toBeLessThan(0);
		const cam = new THREE.PerspectiveCamera();
		cam.position.set(10, 80, -3);
		dome.update(cam);
		expect(dome.mesh.position.toArray()).toEqual([10, 80, -3]);
	});

	it('the grade runs before fog, so fogged terrain still meets the sky exactly', () => {
		const m = new THREE.MeshBasicMaterial();
		applyGrade(m);
		const shader = { fragmentShader: THREE.ShaderLib.basic.fragmentShader } as THREE.WebGLProgramParametersWithUniforms;
		m.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
		const src = shader.fragmentShader;
		expect(src.indexOf('mix( vec3( l ), c, 1.18 )')).toBeGreaterThan(-1);
		expect(src.indexOf('mix( vec3( l ), c, 1.18 )')).toBeLessThan(src.indexOf('#include <fog_fragment>'));
	});
});

describe('space (planet worlds)', () => {
	it('skyColor fades to space with uSpace and keeps today’s sky at 0', () => {
		expect(SKY_GLSL).toContain('uniform float uSpace;');
		expect(SKY_GLSL).toContain('uniform float uLimb;');
		expect(SKY_GLSL).toMatch(/if \( uSpace > 0\.0 \)/);
		// The space mix comes after the sky and haze, and before the sun's glow (which still shows in space).
		const at = (t: string) => SKY_GLSL.indexOf(t);
		expect(at('if ( uSpace > 0.0 )')).toBeGreaterThan(at('SKY_SUN_FLAT ), 0.0 )'));
		expect(at('if ( uSpace > 0.0 )')).toBeLessThan(at('float toSun'));
		expect(SKY_GLSL).toContain('col = mix( col, space, uSpace );');
	});

	it('the dome shares the planet uniforms', () => {
		const dome = new SkyDome(new THREE.Scene());
		const m = dome.mesh.material as THREE.ShaderMaterial;
		// The same objects, so PlanetFrame's one write per frame reaches the dome (a copy would stay 0).
		expect(m.uniforms.uSpace).toBe(PLANET_UNIFORMS.uSpace);
		expect(m.uniforms.uLimb).toBe(PLANET_UNIFORMS.uLimb);
		// Declared once in the dome's shader (a second declaration does not compile).
		expect(m.fragmentShader.match(/uniform float uSpace;/g)).toHaveLength(1);
	});

	it('every fogged material declares the space uniforms once, through the fog chunk', () => {
		installSkyFog();
		expect(THREE.ShaderChunk.fog_pars_fragment.match(/uniform float uSpace;/g)).toHaveLength(1);
		expect(THREE.ShaderChunk.fog_pars_fragment.match(/uniform float uLimb;/g)).toHaveLength(1);
	});
});
