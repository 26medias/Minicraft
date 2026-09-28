import * as THREE from 'three';
import { SUN_DIR_RAW } from '../world/shadows';

const sun = new THREE.Vector3(...SUN_DIR_RAW).normalize();
const f = (n: number) => n.toFixed(5);

/**
 * Shared by the chunk materials. `uTime` drives the grass sway and the liquids (seconds, wrapped so
 * float precision holds); `uSway`, `uLiquidMotion` and `uSparkle` switch the effects; `uFogTint` is rgb + amount, the colour fog fades to instead of the sky
 * while the camera is under water or lava (0 amount: the sky, as before).
 */
export const MOTION_UNIFORMS = {
	uTime: { value: 0 },
	/** Graphics settings switches, 1 on and 0 off: uniforms, so a toggle recompiles nothing. */
	uSway: { value: 1 },
	uLiquidMotion: { value: 1 },
	uSparkle: { value: 1 },
	uFogTint: { value: new THREE.Vector4(0, 0, 0, 0) },
};

/** Wrap time every 10 minutes: the liquids and the sway jump once then, too little to notice. */
export const TIME_WRAP_S = 600;

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/**
 * Run `patch` after whatever onBeforeCompile the material already has (applyChunkShading), and give
 * it MOTION_UNIFORMS. `key` names the program: three keys its cache on onBeforeCompile's source,
 * which is this same closure for every chained material.
 */
function chain(material: THREE.Material, key: string, patch: (shader: Shader) => void): void {
	const prev = material.onBeforeCompile;
	material.onBeforeCompile = (shader, renderer) => {
		prev.call(material, shader, renderer);
		Object.assign(shader.uniforms, MOTION_UNIFORMS);
		patch(shader);
	};
	material.customProgramCacheKey = () => key;
}

/** A chunk material with no motion of its own (translucent blocks): it still takes the fog tint. */
export function applyMotionUniforms(material: THREE.Material): void {
	chain(material, 'chunk-plain', () => {});
}

/**
 * The opaque chunk material: grass tuft tips (normal.y = 2, see ChunkMesh.normals) sway in a slow
 * breeze, each tuft a little out of step with its neighbours. Every other vertex has normal.y ≤ 1.
 */
export function applyFoliageSway(material: THREE.Material): void {
	chain(material, 'chunk-foliage', (shader) => {
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uSway;')
			.replace(
				'#include <begin_vertex>',
				/* glsl */ `#include <begin_vertex>
	{
		float sway = max( normal.y - 1.0, 0.0 ) * uSway;
		if ( sway > 0.0 ) {
			vec3 wp = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
			float ph = wp.x * 0.35 + wp.z * 0.23;
			transformed.x += sway * ( 0.07 * sin( uTime * 1.9 + ph ) + 0.025 * sin( uTime * 4.3 + ph * 2.3 ) );
			transformed.z += sway * 0.05 * cos( uTime * 1.5 + ph * 1.3 );
		}
	}`,
			);
	});
}

/**
 * The liquid material. Water and lava are sampled by world position instead of by the face's UVs,
 * so the texture can slide within its atlas tile: tops drift slowly, sides pour downward, with a
 * gentle warp so it swirls rather than scrolls. Lava moves at a third of the speed and pulses. Water
 * tops catch a glint of the sun off small moving ripples, only where the sun reaches (the mesher's
 * sun factor, minus cloud shadow).
 *
 * `waterRect` / `lavaRect` are the tiles' [u0, v0, u1, v1]; a fragment inside the lava rect is lava.
 */
export function applyLiquidMotion(
	material: THREE.Material,
	waterRect: [number, number, number, number],
	lavaRect: [number, number, number, number],
): void {
	const rects = {
		uWaterRect: { value: new THREE.Vector4(...waterRect) },
		uLavaRect: { value: new THREE.Vector4(...lavaRect) },
	};
	chain(material, 'chunk-liquid', (shader) => {
		Object.assign(shader.uniforms, rects);
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nvarying vec3 vLiqN;')
			.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvLiqN = normal;');
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uLiquidMotion;\nuniform float uSparkle;\nuniform vec4 uWaterRect;\nuniform vec4 uLavaRect;\nvarying vec3 vLiqN;')
			.replace(
				'#include <map_fragment>',
				/* glsl */ `
	vec4 liqRect = uWaterRect;
	float lava = 0.0;
	if ( all( greaterThanEqual( vMapUv, uLavaRect.xy ) ) && all( lessThanEqual( vMapUv, uLavaRect.zw ) ) ) {
		liqRect = uLavaRect;
		lava = 1.0;
	}
	vec3 liqPos = vCloudPos;
	if ( uLiquidMotion < 0.5 ) diffuseColor *= texture2D( map, vMapUv );
	else {
		float liqT = uTime * mix( 1.0, 0.33, lava );
		vec2 st;
		if ( abs( vLiqN.y ) > 0.5 ) st = liqPos.xz + vec2( 0.11, 0.07 ) * liqT;
		else st = vec2( abs( vLiqN.x ) > 0.5 ? liqPos.z : liqPos.x, liqPos.y + 0.9 * liqT );
		st += 0.06 * vec2( sin( st.y * 2.1 + liqT * 1.3 ), sin( st.x * 1.9 - liqT * 1.1 ) );
		vec2 span = liqRect.zw - liqRect.xy;
		// Gradients of the unwrapped coordinate: fract() would otherwise pick the smallest mip along the seam.
		diffuseColor *= textureGrad( map, liqRect.xy + fract( st ) * span, dFdx( st ) * span, dFdy( st ) * span );
		if ( lava > 0.5 ) diffuseColor.rgb *= 1.0 + 0.15 * sin( uTime * 1.7 + liqPos.x * 0.9 + liqPos.z * 1.3 );
	}
`,
			)
			.replace(
				'#include <opaque_fragment>',
				/* glsl */ `#include <opaque_fragment>
	if ( uSparkle > 0.5 && lava < 0.5 && vLiqN.y > 0.5 ) {
		// Ripples per texture pixel (16 a block), so the glint is a scatter of sparkling pixels, not a smooth highlight.
		vec2 cell = floor( liqPos.xz * 16.0 );
		vec2 q = ( cell + 0.5 ) / 16.0 * 3.1;
		// Each pixel twinkles on its own beat, which breaks the ripple's contour lines into loose glitter.
		float cellRand = fract( sin( dot( cell, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
		vec3 rn = normalize( vec3(
			0.3 * sin( q.x + uTime * 1.3 ) + 0.2 * sin( q.y * 1.7 - uTime * 0.9 + q.x * 0.6 ),
			1.0,
			0.3 * cos( q.y + uTime * 1.1 ) + 0.2 * cos( q.x * 1.4 + uTime * 1.7 ) ) );
		vec3 R = reflect( -vec3( ${f(sun.x)}, ${f(sun.y)}, ${f(sun.z)} ), rn );
		float glint = step( 0.985 - 0.04 * cellRand, dot( R, normalize( cameraPosition - liqPos ) ) );
		glint *= step( 0.5, fract( cellRand * 7.0 + uTime * 0.7 ) );
		glint *= 0.75 * smoothstep( 0.05, 0.3, vShade.x ) * ( 1.0 - cloudShadow( liqPos ) );
		gl_FragColor.rgb += vec3( glint );
		gl_FragColor.a = min( 1.0, gl_FragColor.a + glint );
	}`,
			);
	});
}

/**
 * Fog fades to `uFogTint` instead of the sky by its amount. Patches the fog chunk after
 * installSkyFog; a material that never receives the uniform reads 0 there, so it keeps the sky.
 * Idempotent.
 */
export function installFogTint(): void {
	const C = THREE.ShaderChunk;
	if (C.fog_fragment.includes('uFogTint')) return;
	C.fog_pars_fragment += '\n#ifdef USE_FOG\n\tuniform vec4 uFogTint;\n#endif\n';
	C.fog_fragment = C.fog_fragment.replace('skyColor( normalize( vFogDir ) )', 'mix( skyColor( normalize( vFogDir ) ), uFogTint.rgb, uFogTint.a )');
	if (!C.fog_fragment.includes('uFogTint')) throw new Error('installFogTint: run installSkyFog first');
}

export type Submerged = 'water' | 'lava' | null;

/** Per medium: fog colour (sRGB), fog near/far in blocks, and the screen tint over the world (sRGB rgb, alpha). */
export const SUBMERGED_LOOK: Record<'water' | 'lava', { fog: number; near: number; far: number; overlay: [number, number, number, number] }> = {
	water: { fog: 0x2a5f9e, near: 1, far: 20, overlay: [0.09, 0.27, 0.55, 0.28] },
	lava: { fog: 0xd9480f, near: 0, far: 3, overlay: [1, 0.35, 0.04, 0.5] },
};
