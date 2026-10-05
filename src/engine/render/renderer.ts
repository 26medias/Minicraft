import * as THREE from 'three';
import type { Chunk } from '../world/chunk';
import type { ChunkMesh, ChunkMeshResult } from '../world/mesher';
import type { LoadedAtlas } from './atlas';
import { MESH_RADIUS } from '../world/radii';
import { installRadialFog } from './radial-fog';
import { Sun } from './sun';
import { SkyDome, installSkyFog } from './sky';
import { CLOUD_UNIFORMS, Clouds, applyChunkShading } from './clouds';
import type { GraphicsSettings } from '../../persistence/graphics-settings';
import { BLOCK_BY_NAME } from '../../data/blocks.data';
import { PLANET_UNIFORMS, bendMargin, installPlanetBend, wirePlanet } from './planet-bend';
import { RENDER_SPACE } from './render-space';
import { PlanetFrame } from './planet-frame';
import { FarLand, type FarLandEdits } from './far-land';
import { colorTableFromAtlas } from './block-colors';
import {
	MOTION_UNIFORMS,
	SUBMERGED_LOOK,
	TIME_WRAP_S,
	applyFoliageSway,
	applyLiquidMotion,
	applyMotionUniforms,
	installFogTint,
	type Submerged,
} from './motion';

// Before any material compiles: fog by distance, not by view depth (a mountain must not fade as you turn to it),
// fading to the sky's colour along the view ray.
installRadialFog();
installSkyFog();
installFogTint();
installPlanetBend();

/**
 * Fog from the mesh ring (spec §3.E): far sits inside the mesh frontier (≥ MESH_RADIUS × 16 blocks) so the
 * unload edge is never visible. Near is 40: a 48-block progressive fade. The earlier 8-block band kept a
 * distant summit crisp but read as a wall of fog appearing (parent play-test); distant hills now read hazy.
 */
export const FOG_FAR = MESH_RADIUS * 16 - 8;
export const FOG_NEAR = 40;

export class Renderer {
	readonly scene: THREE.Scene;
	readonly camera: THREE.PerspectiveCamera;
	readonly gl: THREE.WebGLRenderer;
	private chunkGroup: THREE.Group;
	private chunkMeshes = new Map<string, THREE.Mesh>();
	private liquidMeshes = new Map<string, THREE.Mesh>();
	private translucentMeshes = new Map<string, THREE.Mesh>();
	readonly material: THREE.Material;
	readonly liquidMaterial: THREE.Material;
	readonly translucentMaterial: THREE.Material;
	private tickFn: ((dt: number) => void) | null = null;
	private last = performance.now();
	private gpuString: string | null = null;
	private sun: Sun;
	private sky: SkyDome;
	private clouds: Clouds;
	private submerged: Submerged = null;
	private cloudsOn = true;
	private resolutionScale = 1;
	readonly planet = new PlanetFrame();
	readonly farLand: FarLand;
	/** Mounted chunks (cx * 32 + cz): the far land is never drawn under them. */
	private mounted = new Set<number>();
	private mountedVersion = 0;
	private colorTable: Uint8Array | null = null;
	private atlas: LoadedAtlas;
	/** The screen tint while the camera is in water or lava, drawn over the world (not the HUD); hidden otherwise. */
	private submergedOverlay: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

	constructor(container: HTMLElement, atlas: LoadedAtlas) {
		this.atlas = atlas;
		this.scene = new THREE.Scene();
		// The SkyDome paints the sky; fog's colour is unused (installSkyFog fades to the sky along each ray).
		this.scene.fog = new THREE.Fog(0x87ceeb, FOG_NEAR, FOG_FAR);

		this.camera = new THREE.PerspectiveCamera(75, 1, 0.1, 500);
		this.camera.position.set(8, 70, 8);
		this.sky = new SkyDome(this.scene);
		this.sun = new Sun(this.scene);
		this.clouds = new Clouds(this.scene);

		this.gl = new THREE.WebGLRenderer({
			antialias: false,
			powerPreference: 'high-performance',
		});
		this.gl.outputColorSpace = THREE.SRGBColorSpace;
		container.appendChild(this.gl.domElement);

		this.chunkGroup = new THREE.Group();
		this.scene.add(this.chunkGroup);

		this.material = new THREE.MeshBasicMaterial({
			map: atlas.texture,
			alphaTest: 0.5,
			vertexColors: true,
			side: THREE.FrontSide,
		});

		this.liquidMaterial = new THREE.MeshBasicMaterial({
			map: atlas.texture,
			vertexColors: true,
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			alphaTest: 0.01,
		});

		// Full-cube translucent blocks (stained glass, ice). FrontSide + depthWrite so a
		// cube's inner faces are not drawn through its outer ones (the liquid material
		// is DoubleSide/no-depth-write and double-blends a closed cube).
		this.translucentMaterial = new THREE.MeshBasicMaterial({
			map: atlas.texture,
			vertexColors: true,
			transparent: true,
			depthWrite: true,
			side: THREE.FrontSide,
			alphaTest: 0.01,
		});

		for (const m of [this.material, this.liquidMaterial, this.translucentMaterial]) applyChunkShading(m);
		applyFoliageSway(this.material);
		applyLiquidMotion(
			this.liquidMaterial,
			atlas.uvFor(BLOCK_BY_NAME['water'].id, 'py'),
			atlas.uvFor(BLOCK_BY_NAME['lava'].id, 'py'),
		);
		applyMotionUniforms(this.translucentMaterial);
		for (const m of [this.material, this.liquidMaterial, this.translucentMaterial]) wirePlanet(m, { squash: true });
		this.farLand = new FarLand(
			() => new Worker(new URL('../world/world-map.worker.ts', import.meta.url), { type: 'module' }),
		);
		this.scene.add(this.farLand.group);

		this.submergedOverlay = submergedOverlay();
		this.scene.add(this.submergedOverlay);

		this.resize();
		window.addEventListener('resize', () => this.resize());
		this.precompileChunkMaterials();
		requestAnimationFrame(this.frame);
	}

	/**
	 * Compile the three chunk shader programs now, with this scene's fog, instead of on the first frame a
	 * liquid or translucent chunk becomes visible (measured: one ~35 ms shader compile mid-walk).
	 */
	private precompileChunkMaterials(): void {
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
		geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
		geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
		geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9), 3));
		geo.setAttribute('shade', new THREE.BufferAttribute(new Uint8Array(6), 2, true));
		// The far land too: its program would otherwise compile the first time he climbs (a one-off hitch, gate 2).
		const probes = [this.material, this.liquidMaterial, this.translucentMaterial, this.farLand.material].map((m) => new THREE.Mesh(geo, m));
		for (const p of probes) this.chunkGroup.add(p);
		this.gl.compile(this.scene, this.camera);
		for (const p of probes) this.chunkGroup.remove(p);
		geo.dispose();
		// First GPU upload of the atlas (measured 9 ms texSubImage2D + up to 16 ms getExtension on the first
		// frame that drew a chunk) happens now instead of mid-load.
		this.gl.initTexture(this.material instanceof THREE.MeshBasicMaterial && this.material.map ? this.material.map : new THREE.Texture());
	}


	/**
	 * The camera is in water, lava, or neither: fog pulls in and turns the medium's colour, and the
	 * screen takes its tint. A no-op when nothing changed; call it every frame.
	 */
	setSubmerged(kind: Submerged): void {
		if (kind === this.submerged) return;
		this.submerged = kind;
		const fog = this.scene.fog as THREE.Fog;
		const tint = MOTION_UNIFORMS.uFogTint.value;
		if (kind) {
			const look = SUBMERGED_LOOK[kind];
			// sRGB as-is: fog mixes in output space, like the sky colours.
			tint.set(((look.fog >> 16) & 255) / 255, ((look.fog >> 8) & 255) / 255, (look.fog & 255) / 255, 1);
			fog.near = look.near;
			fog.far = look.far;
			this.submergedOverlay.material.uniforms.tint.value.set(...look.overlay);
			this.submergedOverlay.visible = true;
		} else {
			tint.set(0, 0, 0, 0);
			fog.near = this.planet.fog.near;
			fog.far = this.planet.fog.far;
			this.submergedOverlay.visible = false;
		}
	}

	/**
	 * The Graphics settings the renderer owns: the shader switches, clouds (with their shadows), and
	 * the render resolution. Grass tufts and embers belong to the loop. Live; call again on change.
	 */
	applyGraphics(s: GraphicsSettings): void {
		MOTION_UNIFORMS.uSway.value = s.sway ? 1 : 0;
		MOTION_UNIFORMS.uLiquidMotion.value = s.liquidMotion ? 1 : 0;
		MOTION_UNIFORMS.uSparkle.value = s.sparkle ? 1 : 0;
		this.planet.farLandOn = s.farLand;
		this.cloudsOn = s.clouds;
		this.clouds.mesh.visible = s.clouds;
		CLOUD_UNIFORMS.cloudShadowScale.value = s.clouds ? 1 : 0;
		const scale = s.resolution === 'half' ? 0.5 : 1;
		if (scale !== this.resolutionScale) {
			this.resolutionScale = scale;
			// Half: the browser scales the canvas up; pixelated keeps it blocky instead of blurred.
			this.gl.domElement.style.imageRendering = scale < 1 ? 'pixelated' : '';
			this.resize();
		}
	}

	/** Put the cloud layer at `y` (cloudAltitude of the world being played). */
	setCloudAltitude(y: number): void {
		this.clouds.setAltitude(y);
	}

	/**
	 * A world starts: a wrap world (gens 3+) gets the planet; v1/v2 worlds get today's flat picture. `edits`: the
	 * world's saved edited chunks (solo) or overlay cells (multiplayer), so old builds show on the globe at once.
	 */
	setPlanetWorld(w: { seed: number; gen: number; height: number } | null, edits: FarLandEdits = {}): void {
		RENDER_SPACE.reset(w !== null);
		this.planet.setWorld(w !== null, w?.height ?? 64);
		this.colorTable ??= colorTableFromAtlas(this.atlas);
		const water = BLOCK_BY_NAME['water'].id;
		this.farLand.setSeaColor([this.colorTable[water * 3], this.colorTable[water * 3 + 1], this.colorTable[water * 3 + 2]]);
		this.farLand.setWorld(w ? { seed: w.seed, gen: w.gen === 4 ? 4 : 3 } : null, this.colorTable, edits);
	}

	isMounted(i: number): boolean {
		return this.mounted.has(i);
	}

	/**
	 * Every frame: each chunk mesh at its image nearest the camera (cheap, and a teleport needs nothing special), and
	 * its bounding sphere grown by how far the bend can move it, so frustum culling never drops a bent chunk.
	 */
	private reimage(): void {
		const k = PLANET_UNIFORMS.uCurve.value, sq = PLANET_UNIFORMS.uSquash.value, cam = this.camera.position;
		for (const map of [this.chunkMeshes, this.liquidMeshes, this.translucentMeshes]) {
			for (const m of map.values()) {
				m.position.x = RENDER_SPACE.chunkX(m.userData.cx as number);
				const s = m.geometry.boundingSphere;
				if (!s) continue;
				const base = m.userData.baseRadius as number;
				const d = Math.hypot(m.position.x + s.center.x - cam.x, m.position.z + s.center.z - cam.z) + base;
				s.radius = base + bendMargin(d, k, sq);
			}
		}
	}

	onTick(fn: (dt: number) => void) {
		this.tickFn = fn;
	}

	mountChunkMesh(chunk: Chunk, meshResult: ChunkMeshResult): void {
		const k = `${chunk.cx},${chunk.cz}`;

		// Opaque
		const existingOpaque = this.chunkMeshes.get(k);
		if (existingOpaque) {
			this.chunkGroup.remove(existingOpaque);
			(existingOpaque.geometry as THREE.BufferGeometry).dispose();
			this.chunkMeshes.delete(k);
		}
		if (meshResult.opaque.indices.length > 0) {
			const m = new THREE.Mesh(this.buildGeometry(meshResult.opaque), this.material);
			m.userData.cx = chunk.cx;
			m.userData.baseRadius = m.geometry.boundingSphere?.radius ?? 0;
			m.position.set(RENDER_SPACE.chunkX(chunk.cx), 0, chunk.cz * 16);
			this.chunkGroup.add(m);
			this.chunkMeshes.set(k, m);
		}

		// Liquid
		const existingLiquid = this.liquidMeshes.get(k);
		if (existingLiquid) {
			this.chunkGroup.remove(existingLiquid);
			(existingLiquid.geometry as THREE.BufferGeometry).dispose();
			this.liquidMeshes.delete(k);
		}
		if (meshResult.liquid && meshResult.liquid.indices.length > 0) {
			const m = new THREE.Mesh(this.buildGeometry(meshResult.liquid), this.liquidMaterial);
			m.userData.cx = chunk.cx;
			m.userData.baseRadius = m.geometry.boundingSphere?.radius ?? 0;
			m.position.set(RENDER_SPACE.chunkX(chunk.cx), 0, chunk.cz * 16);
			// three sorts transparent meshes by chunk centroid, so without this a water
			// mesh from one chunk can draw before a glass mesh from another. Glass writes
			// depth, so drawing every glass mesh before every water mesh is correct.
			m.renderOrder = 1;
			this.chunkGroup.add(m);
			this.liquidMeshes.set(k, m);
		}

		// Translucent (stained glass, ice)
		const existingTranslucent = this.translucentMeshes.get(k);
		if (existingTranslucent) {
			this.chunkGroup.remove(existingTranslucent);
			(existingTranslucent.geometry as THREE.BufferGeometry).dispose();
			this.translucentMeshes.delete(k);
		}
		if (meshResult.translucent && meshResult.translucent.indices.length > 0) {
			const m = new THREE.Mesh(
				this.buildGeometry(meshResult.translucent),
				this.translucentMaterial,
			);
			m.userData.cx = chunk.cx;
			m.userData.baseRadius = m.geometry.boundingSphere?.radius ?? 0;
			m.position.set(RENDER_SPACE.chunkX(chunk.cx), 0, chunk.cz * 16);
			this.chunkGroup.add(m);
			this.translucentMeshes.set(k, m);
		}
		const i = chunk.cx * 32 + chunk.cz;
		if (!this.mounted.has(i)) { this.mounted.add(i); this.mountedVersion++; }
		this.farLand.patch(chunk);
	}

	/** A multiplayer edit was received (loaded chunk or not): a friend's build far away shows on the globe at once. */
	noteRemoteEdit(x: number, y: number, z: number, id: number): void {
		this.farLand.editCell(x, y, z, id);
	}

	/** Eviction (spec §3.E): remove and dispose the chunk's three meshes; a no-op when nothing is mounted. */
	unmountChunk(cx: number, cz: number): void {
		const k = `${cx},${cz}`;
		for (const map of [this.chunkMeshes, this.liquidMeshes, this.translucentMeshes]) {
			const m = map.get(k);
			if (!m) continue;
			this.chunkGroup.remove(m);
			(m.geometry as THREE.BufferGeometry).dispose();
			map.delete(k);
		}
		if (this.mounted.delete(cx * 32 + cz)) this.mountedVersion++;
	}

	private buildGeometry(mesh: ChunkMesh): THREE.BufferGeometry {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
		g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
		g.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));
		g.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
		g.setAttribute('shade', new THREE.BufferAttribute(mesh.shade, 2, true));
		g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
		g.computeBoundingSphere();
		return g;
	}

	private resize() {
		const w = window.innerWidth,
			h = window.innerHeight;
		this.gl.setPixelRatio(window.devicePixelRatio * this.resolutionScale);
		this.gl.setSize(w, h);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	}

	/** Read by the F3 overlay (spec §3.F). Draw calls and triangles are last frame's `gl.info`. */
	info(): { calls: number; triangles: number; pixelRatio: number; width: number; height: number; gpu: string } {
		if (this.gpuString === null) {
			const ctx = this.gl.getContext();
			const ext = ctx.getExtension('WEBGL_debug_renderer_info');
			this.gpuString = ext ? String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'n/a';
		}
		return {
			calls: this.gl.info.render.calls,
			triangles: this.gl.info.render.triangles,
			pixelRatio: this.gl.getPixelRatio(),
			width: this.gl.domElement.width,
			height: this.gl.domElement.height,
			gpu: this.gpuString,
		};
	}

	private frame = () => {
		const now = performance.now();
		const dt = Math.min(0.1, (now - this.last) / 1000);
		this.last = now;
		this.tickFn?.(dt);
		this.planet.update(dt, this.camera, this.submerged !== null, this.scene.fog as THREE.Fog);
		this.reimage();
		this.farLand.update(this.camera.position, (i) => this.mounted.has(i), this.mountedVersion, this.planet.farLandVisible, this.planet.farLandOn);
		this.sky.update(this.camera);
		this.sun.update(this.camera);
		if (this.cloudsOn) this.clouds.update(this.camera, Date.now());
		MOTION_UNIFORMS.uTime.value = (now / 1000) % TIME_WRAP_S;
		this.gl.render(this.scene, this.camera);
		requestAnimationFrame(this.frame);
	};
}

/** A full-screen quad in clip space, drawn last over the world; `tint` is sRGB rgb + alpha. */
function submergedOverlay(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
	const material = new THREE.ShaderMaterial({
		uniforms: { tint: { value: new THREE.Vector4() } },
		vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
		fragmentShader: 'uniform vec4 tint; void main() { gl_FragColor = tint; }',
		transparent: true,
		depthTest: false,
		depthWrite: false,
		fog: false,
	});
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
	mesh.frustumCulled = false;
	mesh.renderOrder = 1000;
	mesh.visible = false;
	return mesh;
}
